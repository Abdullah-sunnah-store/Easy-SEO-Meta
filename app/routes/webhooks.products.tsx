import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticateWebhook, verifyWebhookHmac } from "../lib/webhook.server";
import {
  cachedHandle,
  forgetProduct,
  isDuplicateProductUpdate,
  markProductProcessed,
  productFingerprint,
  rememberHandle,
} from "../lib/product-webhook-guard.server";
import prisma from "../db.server";
import { getActivePlanCached } from "../models/billing.server";
import { can } from "../lib/plans";
import { createRedirect } from "../models/redirects.server";
import { autoFillNewProduct } from "../models/newProduct.server";
import { syncItems } from "../models/scan.server";

// products/create, products/update, products/delete.
//
//  create  -> remember the handle; on Basic+, fill empty SEO fields and image
//            alt text (templates, or AI when switched on) - see newProduct.server.
//  update  -> if the handle changed, 301 the old URL to the new one (Basic+).
//  delete  -> 301 the old URL to the chosen target (all plans). The delete
//            payload carries only the id, which is why handles are stored.
//
// Neon compute guard (Dec 2026): products/update fires for inventory and
// other churn every few seconds on busy stores. Answering each one with
// Prisma queries kept Neon awake 24/7 and burned the free compute quota.
// Now the HMAC is verified first (no DB), and an update whose relevant
// fields are unchanged inside the dedupe window is acknowledged before
// authenticate.webhook() loads the session from Postgres - zero DB queries.
// Settings/plan are fetched lazily, only on the paths that use them, and
// the stored handle is read/written only when it actually changed (or is
// unknown to this warm instance). See lib/product-webhook-guard.server.ts.
//
// Webhooks must answer fast and never fail on a merchant-side problem, so
// everything after authentication is best-effort and logged.
export const action = async ({ request }: ActionFunctionArgs) => {
  // Signature first, database never - for deliveries we can ignore.
  const rawBody = await verifyWebhookHmac(request);
  let shop = request.headers.get("x-shopify-shop-domain") || "";
  const topicHeader = (request.headers.get("x-shopify-topic") || "").toLowerCase();
  let p: any = {};
  try {
    p = JSON.parse(rawBody || "{}");
  } catch {
    p = {};
  }
  const productId: string = p?.admin_graphql_api_id ?? (p?.id ? `gid://shopify/Product/${p.id}` : "");
  if (!productId) return new Response();

  const isUpdate = topicHeader.endsWith("update");
  const isCreate = topicHeader.endsWith("create");
  const fingerprint = isUpdate || isCreate ? productFingerprint(p) : "";

  // Unchanged product, already processed recently -> 200 now, Neon stays
  // asleep. Handle/title/price/alt changes alter the fingerprint and fall
  // through immediately.
  if (isUpdate && shop && isDuplicateProductUpdate(shop, productId, fingerprint)) {
    return new Response();
  }

  const { topic, admin, shop: authShop } = await authenticateWebhook(request, rawBody);
  if (!shop && authShop) shop = authShop;
  const t = String(topic).toLowerCase().replace("_", "/");

  try {
    if (t.endsWith("delete")) {
      const knownHandle = cachedHandle(shop, productId);
      const stored =
        knownHandle !== undefined
          ? { handle: knownHandle }
          : await prisma.productHandle.findUnique({ where: { shop_productId: { shop, productId } } });
      if (stored && admin) {
        const settings = await prisma.shopSettings.findUnique({ where: { shop } });
        if (settings?.autoRedirectDeleted ?? true) {
          await createRedirect(admin, shop, `/products/${stored.handle}`, settings?.deletedRedirectTarget || "/collections/all", "deleted", true);
        }
      }
      await prisma.productHandle.deleteMany({ where: { shop, productId } });
      await prisma.auditItem.deleteMany({ where: { shop, resourceId: productId } });
      await prisma.auditImage.deleteMany({ where: { shop, productId } });
      forgetProduct(shop, productId);
      return new Response();
    }

    const handle: string = p?.handle ?? "";
    if (!handle) return new Response();

    // Stored handle: memory first, one DB read only when this instance
    // doesn't know it yet. Write only on first sight or an actual change -
    // the old unconditional upsert was a Neon write on every delivery.
    let storedHandle = cachedHandle(shop, productId);
    if (storedHandle === undefined) {
      const stored = await prisma.productHandle.findUnique({ where: { shop_productId: { shop, productId } } });
      storedHandle = stored?.handle;
    }
    if (storedHandle !== handle) {
      await prisma.productHandle.upsert({
        where: { shop_productId: { shop, productId } },
        create: { shop, productId, handle },
        update: { handle },
      });
    }
    rememberHandle(shop, productId, handle);
    if (!admin) {
      if (fingerprint) markProductProcessed(shop, productId, fingerprint);
      return new Response();
    }

    const handleChanged = Boolean(storedHandle && storedHandle !== handle);

    // Keep the audit row in step with Shopify. Reached only when the
    // fingerprint changed or the dedupe window expired.
    if (t.endsWith("update")) await syncItems(admin, shop, [productId]);

    // Settings and plan only when a branch below can use them - a plain
    // update needs neither, so it no longer queries shopSettings at all.
    if (handleChanged || t.endsWith("create")) {
      const settings = await prisma.shopSettings.findUnique({ where: { shop } });
      const needsPlan =
        (handleChanged && (settings?.autoRedirectHandleChange ?? true)) ||
        (t.endsWith("create") && settings?.autoMetaNewProducts);
      const plan = needsPlan ? await getActivePlanCached(shop, admin) : null;

      if (handleChanged && plan && (settings?.autoRedirectHandleChange ?? true) && can(plan, "handleRedirects")) {
        await createRedirect(admin, shop, `/products/${storedHandle}`, `/products/${handle}`, "handle_change", true);
      }

      if (t.endsWith("create") && plan && settings?.autoMetaNewProducts && can(plan, "autoMeta")) {
        await autoFillNewProduct({ admin, shop, plan, settings, productId, payload: p });
      }
    }

    // Mark after success (create included: autoFill's own SEO write fires a
    // products/update with this same fingerprint, which then dedupes away
    // instead of looping back into the database).
    if (fingerprint) markProductProcessed(shop, productId, fingerprint);
  } catch (error) {
    // Not marked processed: Shopify's retry (or the next update) re-runs.
    console.error(`Easy SEO ${topic} for ${shop}:`, error);
  }
  return new Response();
};
