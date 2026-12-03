/**
 * Turns a captured OpenTUI cell frame into a PNG.
 *
 * The frame JSON comes from scripts/readme-shots.tsx. Text is laid out as Pango markup and rasterised by ImageMagick,
 * so the image carries the real characters and colours of the component without a terminal in the loop.
 *
 *   bun scripts/render-frame.ts <frame.json> <out.png> [font-size] [--from <text>] [--to <text>]
 *
 * `--from`/`--to` keep only the lines between two markers, so a close-up of one section is generated from the same
 * frame instead of being cropped by hand.
 *
 * ImageMagick is expected on PATH; where it is not (the dev container), the script prints the exact host command.
 */
import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"

type Rgba = { r: number; g: number; b: number; a?: number } | { buffer: Record<string, number> }
type Span = { text: string; fg: string | Rgba }
type Frame = { cols: number; rows: number; lines: Array<{ spans: Span[] }> }

const argv = process.argv.slice(2)
const flags: { from?: string; to?: string } = {}
const positional: string[] = []
for (let index = 0; index < argv.length; index++) {
  const arg = argv[index]!
  if (arg === "--from" || arg === "--to") {
    flags[arg.slice(2) as "from" | "to"] = argv[++index]
    continue
  }
  positional.push(arg)
}
const [input, output, size = "20"] = positional
if (!input || !output) {
  console.error("usage: bun scripts/render-frame.ts <frame.json> <out.png> [font-size] [--from <text>] [--to <text>]")
  process.exit(1)
}

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

/** RGBA survives JSON as `{ buffer: { 0: r, 1: g, 2: b, 3: a } }`, so read both shapes. */
const channels = (value: Rgba) => {
  if ("buffer" in value) return [value.buffer["0"], value.buffer["1"], value.buffer["2"], value.buffer["3"] ?? 255]
  return [value.r, value.g, value.b, (value.a ?? 1) * 255]
}

const hex = (value: Span["fg"]) => {
  if (typeof value === "string") return value
  const [r, g, b] = channels(value)
  const part = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0")
  return `#${part(r)}${part(g)}${part(b)}`
}

const frame = JSON.parse(readFileSync(input, "utf8")) as Frame
const text = (line: Frame["lines"][number]) => line.spans.map((span) => span.text).join("")
let selected = frame.lines
if (flags.from !== undefined) {
  const start = selected.findIndex((line) => text(line).includes(flags.from!))
  if (start >= 0) selected = selected.slice(start)
}
if (flags.to !== undefined) {
  const end = selected.findIndex((line) => text(line).includes(flags.to!))
  if (end >= 0) selected = selected.slice(0, end)
}
const lines = selected.map(text)
const last = lines.reduce((end, line, index) => (line.trim() === "" ? end : index + 1), 0)
const markup = [
  `<span font_family="JetBrainsMono Nerd Font" font_size="${size}pt">`,
  selected
    .slice(0, last)
    .map((line) => line.spans.map((span) => `<span foreground="${hex(span.fg)}">${escape(span.text)}</span>`).join(""))
    .join("\n"),
  "</span>",
].join("")
const markupPath = output.endsWith(".png") ? `${output.slice(0, -4)}.pango` : `${output}.pango`
writeFileSync(markupPath, markup)

const magick = (binary: string) =>
  spawnSync(
    binary,
    [
      "-background",
      "#0e1013",
      "-fill",
      "#e6e9ee",
      `pango:@${markupPath}`,
      "-bordercolor",
      "#0e1013",
      "-border",
      "18",
      "-depth",
      "8",
      output,
    ],
    { stdio: "inherit" },
  )

const result = magick("magick")
if (result.error) {
  const fallback = magick("convert")
  if (fallback.error) {
    console.log(`markup written: ${markupPath}`)
    console.log(
      `ImageMagick not found. Run on the host:\n  magick -background '#0e1013' -fill '#e6e9ee' 'pango:@${markupPath}' -bordercolor '#0e1013' -border 18 -depth 8 '${output}'`,
    )
    process.exit(2)
  }
}
console.log(output)
