import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ImageResponse } from "next/og"

// Social cards, 1200 x 630, on the app's warm paper (src/styles/app.css),
// like the app's own og.png. Satori can't read CSS variables or woff2, so the
// values are copied here and the fonts are the static woff cuts.
const PAPER = "#fdfbf7" // page
const INK = "#1c1917" // text
const DIM = "#6f6a63" // dim text
const RULE = "#e8e4dc" // line

export const ogSize = { width: 1200, height: 630 }

// @fontsource/inter and @fontsource/jetbrains-mono 6 ship only woff2, so the
// woff cuts from their 5.x releases live in lib/og-fonts (OFL, see the OFL-*.txt
// files there).
async function font(file: string) {
  return readFile(join(process.cwd(), "lib/og-fonts", file))
}

export async function ogImage({ title, description, kicker }: { title: string; description: string; kicker: string }) {
  const [regular, medium, semibold, mono] = await Promise.all([
    font("inter-latin-400-normal.woff"),
    font("inter-latin-500-normal.woff"),
    font("inter-latin-600-normal.woff"),
    font("jetbrains-mono-latin-400-normal.woff"),
  ])
  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", padding: 72, background: PAPER, color: INK, fontFamily: "Inter" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <svg width="64" height="64" viewBox="0 0 32 32">
          <rect width="32" height="32" rx="8" fill="#111111" />
          <circle cx="16" cy="16" r="6.5" fill="#f4b942" />
        </svg>
        <div style={{ display: "flex", fontSize: 40, fontWeight: 600, letterSpacing: "-0.02em" }}>Todo</div>
        <div style={{ display: "flex", fontSize: 32, color: DIM, marginLeft: 8 }}>{kicker}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24, marginTop: "auto" }}>
        <div
          style={{
            display: "flex",
            fontSize: title.length > 40 ? 64 : 76,
            fontWeight: 500,
            letterSpacing: "-0.022em",
            lineHeight: 1.05,
            maxWidth: 1000,
          }}
        >
          {title}
        </div>
        <div style={{ display: "block", fontSize: 32, color: DIM, lineHeight: 1.35, maxWidth: 1000, lineClamp: 1 }}>{description}</div>
      </div>
      <div style={{ display: "flex", marginTop: 48, paddingTop: 28, borderTop: `2px solid ${RULE}`, fontFamily: "JetBrains Mono", fontSize: 28, color: DIM }}>
        todo.zakiego.com
      </div>
    </div>,
    {
      ...ogSize,
      fonts: [
        { name: "Inter", data: regular, weight: 400, style: "normal" },
        { name: "Inter", data: medium, weight: 500, style: "normal" },
        { name: "Inter", data: semibold, weight: 600, style: "normal" },
        { name: "JetBrains Mono", data: mono, weight: 400, style: "normal" },
      ],
    },
  )
}
