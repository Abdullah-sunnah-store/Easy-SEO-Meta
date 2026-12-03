// "Fix it for me" on Home: fills every missing SEO title, meta description and
// image alt text in one go, so a new merchant sees a better score within a
// couple of minutes of installing.
//
// It runs as a chain of phases. Each phase reuses the bulk helpers the Meta
// tags and Image alt text pages already use: AI first, then the templates for
// whatever the month's AI allowance didn't cover. The browser calls one step
// at a time (each step stays well inside the function time limit) and passes
// back the phase and cursor it was given, until the phase is "done".

import prisma from "../db.server";
import { refreshItem } from "./scan.server";
import { aiConfigured } from "./ai.server";
import { applyAiAltBatch, applyAiBatch, applyAltBatch, applyTemplateBatch } from "./meta.server";
import { addUsage, remaining } from "./usage.server";
import { can, type PlanName } from "../lib/plans";
import { RESOURCES, type Resource } from "../lib/templates";

type AdminClient = { graphql: (q: string, o?: any) => Promise<Response> };

export type FixPhase = "meta-ai" | "meta-template" | "alt-ai" | "alt-template" | "done";

export type FixStep = {
  phase: FixPhase;
  resource: Resource;
  afterId: string;
};

export type FixStepResult = FixStep & {
  metaFixed: number;
  altFixed: number;
  aiUsed: number;
  note: string;
};

/** Which resources the plan may edit: products on Free, everything on paid plans. */
export function fixResources(plan: PlanName): Resource[] {
  return can(plan, "allResources") ? [...RESOURCES] : ["product"];
}

/** What "Fix it for me" would fill right now. */
export async function fixableCounts(shop: string, plan: PlanName) {
  const resources = fixResources(plan);
  const [meta, alt] = await Promise.all([
    prisma.auditItem.count({
      where: { shop, resource: { in: resources }, OR: [{ seoTitle: "" }, { seoDescription: "" }] },
    }),
    prisma.auditImage.count({ where: { shop, alt: "" } }),
  ]);
  return { meta, alt, total: meta + alt };
}

function nextResource(plan: PlanName, current: Resource): Resource | null {
  const list = fixResources(plan);
  const i = list.indexOf(current);
  return i >= 0 && i < list.length - 1 ? list[i + 1] : null;
}

/** The step after a finished phase. Meta phases walk every allowed resource. */
function after(plan: PlanName, step: FixStep): FixStep {
  const first = fixResources(plan)[0];
  switch (step.phase) {
    case "meta-ai":
      return { phase: "meta-template", resource: step.resource, afterId: "" };
    case "meta-template": {
      const next = nextResource(plan, step.resource);
      return next ? { phase: "meta-ai", resource: next, afterId: "" } : { phase: "alt-ai", resource: first, afterId: "" };
    }
    case "alt-ai":
      return { phase: "alt-template", resource: first, afterId: "" };
    default:
      return { phase: "done", resource: first, afterId: "" };
  }
}

export function firstStep(plan: PlanName): FixStep {
  return { phase: "meta-ai", resource: fixResources(plan)[0], afterId: "" };
}

export function parseStep(plan: PlanName, form: FormData): FixStep {
  const phases: FixPhase[] = ["meta-ai", "meta-template", "alt-ai", "alt-template", "done"];
  const phase = String(form.get("phase") ?? "");
  const resource = String(form.get("resource") ?? "") as Resource;
  if (!phases.includes(phase as FixPhase) || !fixResources(plan).includes(resource)) return firstStep(plan);
  return { phase: phase as FixPhase, resource, afterId: String(form.get("afterId") ?? "") };
}

/** Runs one step and says what to run next. */
export async function runFixStep(admin: AdminClient, shop: string, plan: PlanName, step: FixStep): Promise<FixStepResult> {
  const result = (next: FixStep, counts: Partial<Pick<FixStepResult, "metaFixed" | "altFixed" | "aiUsed" | "note">> = {}): FixStepResult => ({
    ...next,
    metaFixed: counts.metaFixed ?? 0,
    altFixed: counts.altFixed ?? 0,
    aiUsed: counts.aiUsed ?? 0,
    note: counts.note ?? "",
  });
  const allowanceOf = (n: number) => (Number.isFinite(n) ? n : 10_000);

  switch (step.phase) {
    case "meta-ai": {
      const left = await remaining(shop, plan, "aiGenerations");
      if (!aiConfigured() || left <= 0) return result(after(plan, step));
      const out = await applyAiBatch({
        admin,
        shop,
        resource: step.resource,
        scope: "missing",
        ids: [],
        afterId: step.afterId,
        allowance: allowanceOf(left),
      });
      await addUsage(shop, "aiGenerations", out.applied);
      const finished = out.done || out.limited || Boolean(out.stopped);
      return result(finished ? after(plan, step) : { ...step, afterId: out.lastId }, {
        metaFixed: out.applied,
        aiUsed: out.applied,
        note: out.stopped ? "AI writing paused; the rest uses your templates." : "",
      });
    }
    case "meta-template": {
      const left = await remaining(shop, plan, "metaEdits");
      if (left <= 0) return result(after(plan, step));
      const out = await applyTemplateBatch({
        admin,
        shop,
        resource: step.resource,
        scope: "missing",
        ids: [],
        afterId: step.afterId,
        allowance: allowanceOf(left),
      });
      await addUsage(shop, "metaEdits", out.applied);
      const finished = out.done || out.limited;
      return result(finished ? after(plan, step) : { ...step, afterId: out.lastId }, { metaFixed: out.applied });
    }
    case "alt-ai": {
      const left = await remaining(shop, plan, "aiGenerations");
      if (!aiConfigured() || left <= 0) return result(after(plan, step));
      const out = await applyAiAltBatch({ admin, shop, afterId: step.afterId, allowance: allowanceOf(left) });
      await addUsage(shop, "aiGenerations", out.applied);
      const finished = out.done || out.limited || Boolean(out.stopped);
      return result(finished ? after(plan, step) : { ...step, afterId: out.lastId }, {
        altFixed: out.applied,
        aiUsed: out.applied,
        note: out.stopped ? "AI writing paused; the rest uses your alt text template." : "",
      });
    }
    case "alt-template": {
      const left = await remaining(shop, plan, "altEdits");
      if (left <= 0) {
        await reconcileProductAlt(shop);
        return result(after(plan, step));
      }
      const out = await applyAltBatch({ admin, shop, scope: "missing", afterId: step.afterId, allowance: allowanceOf(left) });
      await addUsage(shop, "altEdits", out.applied);
      const finished = out.done || out.limited;
      if (finished) await reconcileProductAlt(shop);
      return result(finished ? after(plan, step) : { ...step, afterId: out.lastId }, { altFixed: out.applied });
    }
    default:
      return result({ ...step, phase: "done" });
  }
}

/**
 * Products whose stored missing-alt count no longer matches their stored
 * images (the count only refreshes for products a batch touched) get it
 * recounted, so the score and the issue list match the Image alt text page.
 */
export async function reconcileProductAlt(shop: string) {
  const stale = await prisma.auditItem.findMany({
    where: { shop, resource: "product", missingAlt: { gt: 0 } },
    select: { resourceId: true, missingAlt: true },
    take: 2000,
  });
  if (!stale.length) return;
  const missing = await prisma.auditImage.groupBy({
    by: ["productId"],
    where: { shop, alt: "", productId: { in: stale.map((s) => s.resourceId) } },
    _count: { _all: true },
  });
  const byProduct = new Map(missing.map((m) => [m.productId, m._count._all]));
  for (const it of stale) {
    const now = byProduct.get(it.resourceId) ?? 0;
    if (now !== it.missingAlt) await refreshItem(shop, it.resourceId, { missingAlt: now });
  }
}
