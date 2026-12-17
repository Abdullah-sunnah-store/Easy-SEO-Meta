// Neon compute guard for products/* webhooks.
//
// Shopify fires products/update for almost anything — every inventory
// adjustment, price sync from another app, metafield write (including our
// own SEO writes). A busy store can send one every few seconds. The old
// handler answered every delivery with several Prisma queries (session load
// inside authenticate.webhook, shopSettings, productHandle read + upsert,
// then a full audit sync), so Neon never reached its 5-minute idle suspend
// and the free 100 CU-hour/month burned at ~4.7 CU-hour/day (80.2 used by
// 17 Dec 2026 — suspend risk around 21-22 Dec).
//
// Fix: fingerprint only the fields the audit/redirect/auto-meta logic cares
// about. Inventory quantities and updated_at are deliberately excluded —
// they change constantly and nothing in this app reads them. If the same
// product arrives with the same fingerprint inside the dedupe window, the
// delivery is acknowledged with 200 BEFORE authenticate.webhook() runs, so
// no session load and no Prisma query touches Neon at all.
//
// Trade-off, stated plainly: an edit that changes nothing in the fingerprint
// (e.g. only the SEO title/description metafields in Shopify admin) is not
// synced until the window expires and another update arrives, or the
// merchant rescans. Handle changes, title/body/price/image-alt changes all
// change the fingerprint and process immediately. Create/delete always
// process immediately.
//
// The cache is per warm serverless instance (same pattern as the plan cache
// in billing.server.ts). A cold start processes the first delivery and
// re-warms; that is one DB wake, not a stream of them.

import { createHash } from "node:crypto";

const DEFAULT_DEDUPE_MINUTES = 15;
const MAX_ENTRIES = 5000;

function dedupeMs(): number {
  const raw = Number(process.env.PRODUCT_WEBHOOK_DEDUPE_MINUTES);
  const minutes = Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_DEDUPE_MINUTES;
  return minutes * 60_000;
}

/** Fields the webhook logic actually depends on. Nothing else. */
export function productFingerprint(p: any): string {
  const relevant = {
    handle: p?.handle ?? "",
    title: p?.title ?? "",
    body_html: p?.body_html ?? "",
    vendor: p?.vendor ?? "",
    product_type: p?.product_type ?? "",
    tags: p?.tags ?? "",
    status: p?.status ?? "",
    template_suffix: p?.template_suffix ?? "",
    // Price feeds the audit row's extra data. Inventory does not — exclude
    // inventory_quantity / old_inventory_quantity, the usual churn source.
    variants: (Array.isArray(p?.variants) ? p.variants : []).map((v: any) => ({
      id: v?.id ?? "",
      price: v?.price ?? "",
      compare_at_price: v?.compare_at_price ?? "",
      sku: v?.sku ?? "",
      title: v?.title ?? "",
    })),
    images: (Array.isArray(p?.images) ? p.images : []).map((i: any) => ({
      id: i?.id ?? "",
      alt: i?.alt ?? "",
      src: i?.src ?? "",
      position: i?.position ?? "",
    })),
    options: (Array.isArray(p?.options) ? p.options : []).map((o: any) => ({
      name: o?.name ?? "",
      values: o?.values ?? [],
    })),
  };
  return createHash("sha256").update(JSON.stringify(relevant)).digest("hex");
}

type Seen = { fingerprint: string; at: number };
const seen = new Map<string, Seen>();
const handles = new Map<string, string>();

const keyOf = (shop: string, productId: string) => `${shop}\n${productId}`;

function trim(map: Map<string, unknown>) {
  while (map.size > MAX_ENTRIES) {
    const oldest = map.keys().next().value as string;
    map.delete(oldest);
  }
}

/**
 * True when this exact product state was already processed inside the
 * dedupe window — the caller should acknowledge and do nothing (no DB).
 */
export function isDuplicateProductUpdate(
  shop: string,
  productId: string,
  fingerprint: string,
  now = Date.now(),
): boolean {
  const window = dedupeMs();
  if (window === 0) return false; // dedupe disabled by env
  const hit = seen.get(keyOf(shop, productId));
  return Boolean(hit && hit.fingerprint === fingerprint && now - hit.at < window);
}

/** Record a successfully processed product state. */
export function markProductProcessed(
  shop: string,
  productId: string,
  fingerprint: string,
  now = Date.now(),
) {
  seen.set(keyOf(shop, productId), { fingerprint, at: now });
  trim(seen);
}

/** Forget a product (delete, or processing failed and a retry should run). */
export function forgetProduct(shop: string, productId: string) {
  seen.delete(keyOf(shop, productId));
  handles.delete(keyOf(shop, productId));
}

/**
 * Last known handle from memory, so an unchanged handle needs no
 * productHandle read and — critically — no upsert write on every update.
 * Returns undefined when unknown (cold instance): caller reads DB once.
 */
export function cachedHandle(shop: string, productId: string): string | undefined {
  return handles.get(keyOf(shop, productId));
}

export function rememberHandle(shop: string, productId: string, handle: string) {
  if (!handle) return;
  handles.set(keyOf(shop, productId), handle);
  trim(handles);
}
