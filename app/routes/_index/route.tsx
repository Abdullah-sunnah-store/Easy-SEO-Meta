import type { LoaderFunctionArgs, MetaFunction } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { Form, useLoaderData } from "@remix-run/react";

import { login } from "../../shopify.server";
import { embeddedAppUrl, isEmbeddedRequest } from "../../lib/embedded.server";

import styles from "./styles.module.css";

const SUPPORT_EMAIL = "abdullahseo33@gmail.com";

export const meta: MetaFunction = () => [
  { title: "Easy SEO & Meta — SEO audit, meta tags & alt text for Shopify" },
  {
    name: "description",
    content:
      "Find and fix what keeps your Shopify store out of search results — SEO audit and score, bulk meta tags, image alt text, image compression, redirects, broken links and llms.txt.",
  },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  // Loaded inside the Shopify admin without `shop`: recover it from `host`, and
  // never offer the shop-domain form in the admin (App Store requirement 4.5.4).
  const resume = embeddedAppUrl(request);
  if (resume) throw redirect(resume);

  return { showForm: Boolean(login) && !isEmbeddedRequest(request) };
};

const FEATURES = [
  {
    title: "SEO audit and score",
    text: "Every product, collection, page and blog post checked for missing or overlong titles and descriptions, missing alt text, duplicates and thin content — with a clear score and a fix list.",
  },
  {
    title: "Bulk meta tags",
    text: "Write titles and descriptions one by one with a live Google preview, or fill every gap at once from templates with your product data.",
  },
  {
    title: "Image alt text",
    text: "See every image missing alt text and fix them in bulk, so your products can show up in image search too.",
  },
  {
    title: "Image compression",
    text: "Shrink oversized product images for a faster store, with a backup of every original so you can restore any time.",
  },
  {
    title: "Redirects & broken links",
    text: "Keep old URLs ranking with redirects, and find links pointing to deleted pages before they cost you visitors.",
  },
  {
    title: "Rich results & llms.txt",
    text: "Product schema for richer Google listings, plus an llms.txt that describes your store to AI search tools.",
  },
];

const PLANS = [
  {
    name: "Free",
    price: "$0",
    tagline: "Get the basics right",
    points: ["SEO audit and score", "Fix meta tags and alt text", "Broken-link check"],
  },
  {
    name: "Basic",
    price: "$9.99",
    tagline: "For growing stores",
    points: ["Everything in Free", "Bulk templates and AI help", "Image compression and redirects"],
    featured: true,
  },
  {
    name: "Advanced",
    price: "$24.99",
    tagline: "For catalogues that change a lot",
    points: ["Everything in Basic", "Higher bulk and AI limits", "Priority for large catalogues"],
  },
];

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
              <circle cx="10.5" cy="10.5" r="6.5" stroke="#ffffff" strokeWidth="2.4" />
              <path d="M15.5 15.5 21 21" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M7.5 10.5h6M10.5 7.5v6" stroke="#a7f3d0" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <span>Easy SEO &amp; Meta</span>
        </div>
        <a className={styles.supportLink} href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Easy SEO & Meta support")}`}>
          Support
        </a>
      </header>

      <main className={styles.content}>
        <section className={styles.hero}>
          <p className={styles.eyebrow}>For Shopify stores</p>
          <h1 className={styles.heading}>Get found on Google. Fix your SEO in bulk.</h1>
          <p className={styles.text}>
            Find and fix what keeps your Shopify store out of search results — meta tags, image alt text, heavy
            images, broken links and redirects — in bulk, without touching code.
          </p>
          {showForm && (
            <Form className={styles.form} method="post" action="/auth/login" target="_top">
              <label className={styles.label}>
                <span>Shop domain</span>
                <input className={styles.input} type="text" name="shop" placeholder="my-shop-domain.myshopify.com" />
                <span className={styles.hint}>e.g: my-shop-domain.myshopify.com</span>
              </label>
              <button className={styles.button} type="submit">
                Log in
              </button>
            </Form>
          )}
          <p className={styles.trialNote}>Start free — paid plans include a 7-day free trial. No code changes to your theme.</p>
        </section>

        <section className={styles.features} aria-label="Features">
          {FEATURES.map((feature) => (
            <article key={feature.title} className={styles.card}>
              <h2>{feature.title}</h2>
              <p>{feature.text}</p>
            </article>
          ))}
        </section>

        <section className={styles.pricing} aria-label="Pricing">
          <h2 className={styles.sectionHeading}>Simple pricing</h2>
          <p className={styles.sectionText}>Start on Free. Upgrade when your catalogue grows — every paid plan starts with a 7-day free trial.</p>
          <div className={styles.plans}>
            {PLANS.map((plan) => (
              <article key={plan.name} className={plan.featured ? `${styles.plan} ${styles.planFeatured}` : styles.plan}>
                {plan.featured && <span className={styles.badge}>Most popular</span>}
                <h3>{plan.name}</h3>
                <p className={styles.price}>
                  {plan.price}
                  <span> / month</span>
                </p>
                <p className={styles.tagline}>{plan.tagline}</p>
                <ul>
                  {plan.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <p>
          Questions or need a hand? Email support at{" "}
          <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Easy SEO & Meta support")}`}>{SUPPORT_EMAIL}</a>{" "}
          — we reply to every message.
        </p>
        <p className={styles.footerBrand}>Easy SEO &amp; Meta for Shopify</p>
      </footer>
    </div>
  );
}
