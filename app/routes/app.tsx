import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { Link, Outlet, useLoaderData, useRouteError } from "@remix-run/react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { AppProvider } from "@shopify/shopify-app-remix/react";
import { NavMenu } from "@shopify/app-bridge-react";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { authenticate } from "../shopify.server";
import { attributeShop, refCookie } from "../models/affiliate.server";
import { syncSchemaPlan } from "../models/schema.server";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  // The schema embed reads the plan from a shop metafield.
  await syncSchemaPlan(admin);

  // Came through an affiliate link (/r/CODE)? Credit the store once.
  try {
    const code = await refCookie.parse(request.headers.get("Cookie"));
    if (code) await attributeShop(session.shop, String(code), "link");
  } catch (error) {
    console.warn("Easy SEO affiliate: link attribution failed:", (error as Error)?.message || error);
  }

  return { apiKey: process.env.SHOPIFY_API_KEY?.trim() || "" };
};

// The layout's data (API key, plan sync) only needs loading once per page
// load, not on every in-app navigation.
export const shouldRevalidate = () => false;

const SUPPORT_EMAIL = "abdullahseo33@gmail.com";
const SUPPORT_HREF = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Easy SEO & Meta support")}`;

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider isEmbeddedApp apiKey={apiKey}>
      <NavMenu>
        <Link to="/app" rel="home">
          Home
        </Link>
        <Link to="/app/meta">Meta tags</Link>
        <Link to="/app/alt">Image alt text</Link>
        <Link to="/app/images">Image compression</Link>
        <Link to="/app/schema">Rich results (schema)</Link>
        <Link to="/app/redirects">Redirects &amp; links</Link>
        <Link to="/app/speed">Speed test</Link>
        <Link to="/app/llms">llms.txt</Link>
        <Link to="/app/settings">Settings</Link>
        <Link to="/app/plans">Plans</Link>
        {/* External mailto: plain anchor with target _top so it opens the
            merchant's mail client from inside the Shopify admin iframe. */}
        <a href={SUPPORT_HREF} target="_top">
          Support
        </a>
      </NavMenu>
      <Outlet />
      <footer
        style={{
          padding: "1rem 1.5rem 1.5rem",
          textAlign: "center",
          fontSize: "0.875rem",
          color: "#616a75",
        }}
      >
        Need help with Easy SEO &amp; Meta? Email support at{" "}
        <a href={SUPPORT_HREF} target="_top" style={{ color: "#0d9488", fontWeight: 600 }}>
          {SUPPORT_EMAIL}
        </a>{" "}
        — we reply to every message.
      </footer>
    </AppProvider>
  );
}

// Shopify needs Remix to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
