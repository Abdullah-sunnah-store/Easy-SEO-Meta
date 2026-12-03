import { useEffect, useRef, useState } from "react";
import { useFetcher, useRevalidator } from "@remix-run/react";
import { Badge, Banner, BlockStack, Box, Button, Card, InlineStack, ProgressBar, Text } from "@shopify/polaris";

// Posts go to the Home route's action (an index route needs "?index").
const HOME_ACTION = "/app?index";

type FixStep = { phase: string; resource: string; afterId: string };
type FixResult = FixStep & { metaFixed: number; altFixed: number; aiUsed: number; note: string };
type HomeAction = { fix?: FixResult; fixError?: string; dismissed?: string };

// ---------------------------------------------------------------------------
// 1. Getting started: three steps with a progress bar
// ---------------------------------------------------------------------------

export function GettingStarted({
  audited,
  fixed,
  llmsOn,
  fixUrl,
}: {
  audited: boolean;
  fixed: boolean;
  llmsOn: boolean;
  /** Where to finish step 2 when the one-click fix has nothing left it can fill. */
  fixUrl?: string;
}) {
  const steps = [
    { label: "Run your SEO audit", detail: "See your score and what holds your store back.", done: audited },
    {
      label: "Fix missing titles, descriptions and alt text",
      detail: fixUrl ? "A few are left to finish on their own page." : "One click below: AI writes them for you.",
      done: audited && fixed,
      url: fixUrl,
      action: "Review",
    },
    { label: "Turn on llms.txt for AI search", detail: "Help ChatGPT and other AI tools recommend your products.", done: llmsOn, url: "/app/llms" },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;

  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center">
          <Text as="h2" variant="headingMd">Get started in 3 steps</Text>
          <Text as="span" tone="subdued">{`${doneCount} of ${steps.length} done`}</Text>
        </InlineStack>
        <ProgressBar progress={(doneCount / steps.length) * 100} tone="success" size="small" />
        <BlockStack gap="200">
          {steps.map((s, i) => (
            <InlineStack key={s.label} gap="300" blockAlign="center" wrap={false} align="space-between">
              <InlineStack gap="300" blockAlign="center" wrap={false}>
                <div
                  aria-hidden
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 12,
                    flex: "0 0 24px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 13,
                    fontWeight: 600,
                    color: s.done ? "#fff" : "#303030",
                    background: s.done ? "#29845a" : "#ebebeb",
                  }}
                >
                  {s.done ? "✓" : i + 1}
                </div>
                <BlockStack gap="050">
                  <Text as="span" fontWeight="semibold" tone={s.done ? "subdued" : undefined}>{s.label}</Text>
                  {!s.done && <Text as="span" variant="bodySm" tone="subdued">{s.detail}</Text>}
                </BlockStack>
              </InlineStack>
              {!s.done && s.url && <Button url={s.url}>{s.action ?? "Turn on"}</Button>}
            </InlineStack>
          ))}
        </BlockStack>
      </BlockStack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 2. Fix it for me: fills every missing title, description and alt text
// ---------------------------------------------------------------------------

type Run = { running: boolean; finished: boolean; metaFixed: number; altFixed: number; aiUsed: number; notes: string[]; scoreBefore: number | null };
const IDLE: Run = { running: false, finished: false, metaFixed: 0, altFixed: 0, aiUsed: 0, notes: [], scoreBefore: null };

export function FixItCard({
  fixable,
  firstStep,
  ai,
  score,
}: {
  fixable: { meta: number; alt: number; total: number };
  firstStep: FixStep;
  ai: { enabled: boolean; left: number };
  score: number | null;
}) {
  const fetcher = useFetcher<HomeAction>();
  const revalidator = useRevalidator();
  const [run, setRun] = useState<Run>(IDLE);
  const [error, setError] = useState("");
  const handled = useRef<unknown>(null);
  const total = useRef(fixable.total);

  // Each response: add up what was written, then run the next step or finish.
  useEffect(() => {
    const data = fetcher.data;
    if (fetcher.state !== "idle" || !data || handled.current === data || !run.running) return;
    handled.current = data;
    if (data.fixError) {
      setError(data.fixError);
      setRun((r) => ({ ...r, running: false, finished: r.metaFixed + r.altFixed > 0 }));
      revalidator.revalidate();
      return;
    }
    const f = data.fix;
    if (!f) return;
    setRun((r) => ({
      ...r,
      metaFixed: r.metaFixed + f.metaFixed,
      altFixed: r.altFixed + f.altFixed,
      aiUsed: r.aiUsed + f.aiUsed,
      notes: f.note && !r.notes.includes(f.note) ? [...r.notes, f.note] : r.notes,
    }));
    if (f.phase === "done") {
      setRun((r) => ({ ...r, running: false, finished: true }));
      revalidator.revalidate();
    } else {
      fetcher.submit({ intent: "fix", phase: f.phase, resource: f.resource, afterId: f.afterId }, { method: "POST", action: HOME_ACTION });
    }
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    setError("");
    total.current = fixable.total;
    setRun({ ...IDLE, running: true, scoreBefore: score });
    fetcher.submit({ intent: "fix", ...firstStep }, { method: "POST", action: HOME_ACTION });
  };

  const done = run.metaFixed + run.altFixed;

  if (run.finished) {
    const after = score;
    const rose = run.scoreBefore !== null && after !== null && after > run.scoreBefore;
    return (
      <Card>
        <BlockStack gap="300">
          <Banner tone="success" title={done > 0 ? `Done: ${done.toLocaleString()} fixes written to your store` : "Nothing more to fill right now"}>
            <BlockStack gap="100">
              {run.metaFixed > 0 && <Text as="p">{`${run.metaFixed.toLocaleString()} SEO titles and meta descriptions`}</Text>}
              {run.altFixed > 0 && <Text as="p">{`${run.altFixed.toLocaleString()} image alt texts`}</Text>}
              {rose && <Text as="p" fontWeight="semibold">{`Your SEO score went from ${run.scoreBefore} to ${after}.`}</Text>}
            </BlockStack>
          </Banner>
          {error && <Banner tone="warning">{`Stopped early: ${error}`}</Banner>}
          {fixable.total > 0 && (
            <Text as="p" tone="subdued">
              {`${fixable.total.toLocaleString()} still missing: this month's free AI writes and template edits are used up.`}{" "}
              <Button variant="plain" url="/app/plans">Upgrade for more</Button>
            </Text>
          )}
          <InlineStack gap="200">
            <Button url="/app/meta">Review titles and descriptions</Button>
            <Button url="/app/alt" variant="plain">Review alt text</Button>
          </InlineStack>
        </BlockStack>
      </Card>
    );
  }

  if (fixable.total === 0 && !run.running) return null;

  const parts = [
    fixable.meta > 0 ? `${fixable.meta.toLocaleString()} page${fixable.meta === 1 ? "" : "s"} without an SEO title or meta description` : "",
    fixable.alt > 0 ? `${fixable.alt.toLocaleString()} image${fixable.alt === 1 ? "" : "s"} without alt text` : "",
  ].filter(Boolean);

  return (
    <Card>
      <BlockStack gap="300">
        <InlineStack align="space-between" blockAlign="center" gap="300">
          <BlockStack gap="100">
            <InlineStack gap="200" blockAlign="center">
              <Text as="h2" variant="headingMd">Fix it for me</Text>
              {ai.enabled && <Badge tone="info">AI</Badge>}
            </InlineStack>
            <Text as="p">{`We found ${parts.join(" and ")}.`}</Text>
            <Text as="p" variant="bodySm" tone="subdued">
              {ai.enabled
                ? `AI writes them from each product and image${ai.left >= 0 ? ` (${ai.left} AI writes left this month)` : ""}; your templates cover anything past that. Text you wrote yourself is never replaced.`
                : "Your templates fill them in. Text you wrote yourself is never replaced."}
            </Text>
          </BlockStack>
          <Button variant="primary" size="large" onClick={start} loading={run.running} disabled={run.running}>
            {`Fix ${fixable.total.toLocaleString()} for me`}
          </Button>
        </InlineStack>
        {run.running && (
          <BlockStack gap="200">
            <ProgressBar progress={Math.min(98, total.current ? (done / total.current) * 100 : 50)} tone="primary" />
            <Text as="p" tone="subdued">{`Writing… ${done.toLocaleString()} done so far. Keep this page open; each item takes a few seconds.`}</Text>
          </BlockStack>
        )}
        {error && <Banner tone="critical">{error}</Banner>}
      </BlockStack>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 3. Recommended: what else to do, even when the score is good
// ---------------------------------------------------------------------------

type Tip = { id: string; title: string; body: string; action: string; url: string; needsPlan?: string };

export function RecommendedCard({ tips, score }: { tips: Tip[]; score: number | null }) {
  const fetcher = useFetcher<HomeAction>();
  const hiding = fetcher.state !== "idle" ? String(fetcher.formData?.get("id") ?? "") : "";
  const visible = tips.filter((t) => t.id !== hiding);
  if (visible.length === 0) return null;

  return (
    <Card>
      <BlockStack gap="300">
        <BlockStack gap="100">
          <Text as="h2" variant="headingMd">Recommended for your store</Text>
          <Text as="p" tone="subdued">
            {score !== null && score >= 80
              ? "Your score is good. These bring in more search traffic on top of it."
              : "Do these next to bring in more search traffic."}
          </Text>
        </BlockStack>
        <BlockStack gap="200">
          {visible.map((t) => (
            <Box key={t.id} padding="300" background="bg-surface-secondary" borderRadius="200">
              <InlineStack align="space-between" blockAlign="center" gap="300">
                <BlockStack gap="050">
                  <InlineStack gap="200" blockAlign="center">
                    <Text as="span" fontWeight="semibold">{t.title}</Text>
                    {t.needsPlan && <Badge tone="attention">{`${t.needsPlan} plan`}</Badge>}
                  </InlineStack>
                  <Text as="span" variant="bodySm" tone="subdued">{t.body}</Text>
                </BlockStack>
                <InlineStack gap="200" wrap={false} blockAlign="center">
                  <Button url={t.needsPlan ? "/app/plans" : t.url}>{t.needsPlan ? "See plans" : t.action}</Button>
                  <Button
                    variant="plain"
                    accessibilityLabel={`Dismiss: ${t.title}`}
                    onClick={() => fetcher.submit({ intent: "dismiss-tip", id: t.id }, { method: "POST", action: HOME_ACTION })}
                  >
                    Dismiss
                  </Button>
                </InlineStack>
              </InlineStack>
            </Box>
          ))}
        </BlockStack>
      </BlockStack>
    </Card>
  );
}
