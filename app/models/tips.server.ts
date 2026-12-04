// Home "Recommended" list: things worth doing even when the audit score is
// already good, so a store that scores 90+ still sees what the app can add.
// Each tip is worked out from the store's own data and settings; a tip the
// merchant dismisses stays hidden (ShopSettings.dismissedTips).

import { eligibleImages } from "./images.server";
import { getSettings, updateSettings } from "./settings.server";
import { can, FEATURE_MIN_PLAN, type PlanName } from "../lib/plans";

export type Tip = {
  id: string;
  title: string;
  body: string;
  action: string;
  url: string;
  /** Plan needed, when the store's plan doesn't include it. */
  needsPlan?: string;
};

export const TIP_IDS = ["llms", "schema", "images", "redirects", "autometa"] as const;

function dismissedList(raw: string): string[] {
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export async function buildTips(shop: string, plan: PlanName) {
  const settings = await getSettings(shop);
  const dismissed = new Set(dismissedList(settings.dismissedTips));
  const bigImages = await eligibleImages(shop, 200);
  const tips: Tip[] = [];

  if (!settings.llmsEnabled) {
    tips.push({
      id: "llms",
      title: "Let AI search tools read your store",
      body: "Turn on llms.txt so ChatGPT, Perplexity and other AI search tools can understand your products and recommend them.",
      action: "Turn on llms.txt",
      url: "/app/llms",
    });
  }
  tips.push({
    id: "schema",
    title: "Show price, stock and ratings in Google",
    body: "Add rich results schema with one switch in your theme. Google can then show more than a plain blue link for your products.",
    action: "Set up rich results",
    url: "/app/schema",
  });
  if (bigImages.length > 0) {
    tips.push({
      id: "images",
      title: `Compress ${bigImages.length >= 200 ? "200+" : bigImages.length} large image${bigImages.length === 1 ? "" : "s"}`,
      body: "Heavy images slow your pages down, and Google ranks slow pages lower. Every original is backed up and can be restored.",
      action: "Compress images",
      url: "/app/images",
    });
  }
  if (!settings.autoRedirectDeleted || !settings.autoRedirectHandleChange) {
    tips.push({
      id: "redirects",
      title: "Keep traffic when products change",
      body: "Turn on automatic 301 redirects, so visitors and Google never land on a 404 when you delete a product or change its URL.",
      action: "Open settings",
      url: "/app/settings",
    });
  }
  if (!settings.autoMetaNewProducts) {
    tips.push({
      id: "autometa",
      title: "Write SEO for new products automatically",
      body: "Every product you add gets an SEO title, meta description and image alt text without you doing anything.",
      action: "Open settings",
      url: "/app/settings",
      needsPlan: can(plan, "autoMeta") ? undefined : FEATURE_MIN_PLAN.autoMeta,
    });
  }

  return {
    tips: tips.filter((t) => !dismissed.has(t.id)),
    llmsEnabled: settings.llmsEnabled,
  };
}

export async function dismissTip(shop: string, id: string) {
  if (!(TIP_IDS as readonly string[]).includes(id)) return;
  const settings = await getSettings(shop);
  const list = dismissedList(settings.dismissedTips);
  if (!list.includes(id)) list.push(id);
  await updateSettings(shop, { dismissedTips: list.join(",") });
}
