import {
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
} from "@remix-run/react";

// One server function for the whole app. A route with its own config is
// built into a separate Vercel function, and with lazy route discovery the
// main function then can't tell the browser that route exists: clicking it in
// the app menu showed "404 Not Found" (Speed test). Every route inherits this,
// so they all share one bundle. 60 s covers a Google PageSpeed run.
export const config = { maxDuration: 60 };

export const loader = async () => {
  return { apiKey: process.env.SHOPIFY_API_KEY?.trim() || "" };
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();
  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <Meta />
        <Links />
        {/* App Bridge must load on every document, including the library's
            410 session-token bounce page and the bare application_url load
            after billing: without it window.shopify is undefined, no fresh
            id_token can be fetched, and the embedded flow dead-ends on the
            shop-domain login form inside the admin iframe. */}
        {apiKey ? <meta name="shopify-api-key" content={apiKey} /> : null}
        <script src="https://cdn.shopify.com/shopifycloud/app-bridge.js" />
      </head>
      <body>
        <Outlet />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}
