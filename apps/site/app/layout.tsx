import type { Metadata, Viewport } from "next"
import { Provider } from "@/components/provider"
import { appName, headline, siteDescription, siteImage, siteUrl } from "@/lib/shared"
import "./global.css"

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${appName}: ${headline.toLowerCase()}`, template: `%s · ${appName}` },
  description: siteDescription,
  applicationName: appName,
  authors: [{ name: "Zakiego", url: "https://zakiego.com" }],
  // The app's icons and manifest, served from the same host.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  manifest: "/manifest.webmanifest",
  openGraph: { type: "website", siteName: appName, locale: "en_US", images: [siteImage] },
  twitter: { card: "summary_large_image", images: [siteImage] },
}

// The app's page colors (src/lib/theme.ts THEME_COLOR).
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fdfbf7" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0c0a" },
  ],
  colorScheme: "light dark",
}

// The home page used to be the app. An icon added to the Home Screen before
// the move, or an old notification link (?task=, ?new=), still opens "/", so
// send those on to the app before anything paints.
const toApp = `(function(){try{
if(location.pathname!=='/')return;
var q=new URLSearchParams(location.search);
if(matchMedia('(display-mode: standalone)').matches||navigator.standalone||q.has('task')||q.has('new'))location.replace('/app'+location.search);
}catch(e){}})();`

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script data-cfasync="false" dangerouslySetInnerHTML={{ __html: toApp }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        <Provider>{children}</Provider>
      </body>
    </html>
  )
}
