/** The Help section: the sidebar's anatomy on the left, what each part means on the right, then About, keys and docs. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { For } from "solid-js"
import { Chip } from "./rows"

type HelpRow = {
  readonly left: string
  readonly description: string
  /** A block heading (Tokens/Billed/Go) rather than a row inside one. */
  readonly header?: boolean
}

const ROWS: ReadonlyArray<HelpRow> = [
  {
    left: "▼ Tokens · local",
    description: "Local tokens for every provider on this machine",
    header: true,
  },
  { left: "  today ▶ <tokens>", description: "Calendar day; ▶ expands the token categories" },
  { left: "  7 days ▶ <tokens>", description: "The last seven local days" },
  { left: "  30 days ▶ <tokens>", description: "The last thirty local days" },
  { left: "  cache   <read> · <write>", description: "Cache traffic over the last thirty days" },
  { left: "  14 days <sparkline>", description: "Daily token weight" },
  { left: "▼ Billed · <account>", description: "What the Console billed this account", header: true },
  { left: "  24h / 7d / 30d", description: "Summary ranges; ~ is the catalog list price" },
  { left: "  cache   <share> of input", description: "Cache reads as a share of input tokens" },
  { left: "  14 days <sparkline>", description: "Console cost per day" },
  { left: "▼ Go · <account> ★", description: "One block per account; ★ marks the one in use", header: true },
  { left: "  rolling / weekly / monthly", description: "Share of the allowance and when it resets" },
  { left: "  today <console> · <local>", description: "Console tokens next to this machine's tokens" },
  { left: "details ›", description: "Opens this page" },
  { left: "switch account ›", description: "Picks another Console credential" },
]

const DOCS: ReadonlyArray<{ label: string; url: string }> = [
  { label: "README", url: "https://github.com/lenucksi/opencode-usage-pace#readme" },
  { label: "Console models", url: "https://opencode.ai/docs/console/models/" },
  { label: "Console Go", url: "https://opencode.ai/console/go" },
  { label: "Usage export API", url: "https://opencode.ai/docs/console/api/usage-export/" },
]

/** The plugin runtime exposes no URL opener, so the system browser is started by the host process. */
function openExternal(url: string, onError: (message: string) => void) {
  const command =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : ["xdg-open", url]
  try {
    const proc = Bun.spawn(command, { stdout: "ignore", stderr: "ignore" })
    void proc.exited.then((code) => {
      if (code !== 0) onError(`Could not open ${url}`)
    })
  } catch {
    onError(`Could not open ${url}`)
  }
}

export function HelpPanel(props: {
  context: Plugin.Context
  onSection: (section: "usage" | "models" | "value") => void
}) {
  const theme = props.context.theme
  return (
    <box flexDirection="column" gap={1}>
      <text fg={theme.text.base}>
        <b>Help</b>
        <span style={{ fg: theme.text.muted }}>{" · what each part of the sidebar shows"}</span>
      </text>
      <box flexDirection="column">
        <For each={ROWS}>
          {(row) => (
            <box flexDirection="row" gap={2}>
              <box width={40}>
                <text fg={row.header === true ? theme.text.base : theme.text.muted}>{row.left}</text>
              </box>
              <box flexGrow={1}>
                <text fg={theme.text.muted}>{row.description}</text>
              </box>
            </box>
          )}
        </For>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base}>
          <b>About</b>
        </text>
        <text fg={theme.text.muted}>{`opencode-usage-pace · OpenCode ${props.context.app.version}`}</text>
        <text fg={theme.text.muted}>
          {
            "Local tokens, billed cost and the Go pace. It reads the local session database, the Console summary and CSV export, and the public model catalog."
          }
        </text>
        <text fg={theme.text.muted}>
          {"No telemetry: the only network calls are the Console and Go requests your own credentials allow."}
        </text>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base}>
          <b>Sections</b>
        </text>
        <box flexDirection="row" gap={1}>
          <Chip context={props.context} label="usage" onClick={() => props.onSection("usage")} />
          <Chip context={props.context} label="models" onClick={() => props.onSection("models")} />
          <Chip context={props.context} label="value" onClick={() => props.onSection("value")} />
        </box>
        <text fg={theme.text.muted}>
          {"usage  · billed totals, burn chart, models, requests, projects and the session split per account"}
        </text>
        <text fg={theme.text.muted}>
          {"models · Go catalog with prices, context, retention, peak factor and the monthly plan allowance"}
        </text>
        <text fg={theme.text.muted}>
          {"value  · your token mix priced per coding model, with the formula, inputs and assumptions"}
        </text>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base}>
          <b>Keys and mouse</b>
        </text>
        <text fg={theme.text.muted}>
          {"1 2 3 switch the range · click a column header to sort · click a row to highlight it across its columns"}
        </text>
        <text fg={theme.text.muted}>{"esc or q goes back · details › opens this page from the sidebar"}</text>
      </box>

      <box flexDirection="column">
        <text fg={theme.text.base}>
          <b>Docs</b>
          <span style={{ fg: theme.text.muted }}>{" · click to open"}</span>
        </text>
        <For each={DOCS}>
          {(item) => (
            <box
              onMouseDown={() =>
                openExternal(item.url, (message) => props.context.ui.toast.show({ message, variant: "error" }))
              }
            >
              <text fg={theme.text.muted}>{`${item.label.padEnd(18)}${item.url}  ↗`}</text>
            </box>
          )}
        </For>
      </box>
    </box>
  )
}
