/** The full-screen shell: range chips, one tab per Console account, and the footer. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { createSignal, For, Show } from "solid-js"
import { RANGES, usesConsole, type Account, type Billed, type LocalUsage, type Range } from "./data"
import { AccountPanel } from "./panel"
import { ModelsTable, ValuePanel } from "./inference-panel"
import { HelpPanel } from "./help"
import { PLANS, type InferenceModel, type Plan } from "./inference"
import type { LocalModelUsage } from "./local"
import type { Samples } from "./pace"

export function CcusagePage(props: {
  context: Plugin.Context
  sessionID?: string
  accounts: readonly Account[]
  billed?: Record<string, Record<Range, Billed>>
  local?: LocalUsage
  localModels?: Record<Range, LocalModelUsage[]>
  inference?: ReadonlyArray<InferenceModel>
  plans: Record<string, Plan>
  onPlan: (credentialID: string, plan: Plan) => void
  samples: Samples
  range: Range
  /** Initial section, so a screenshot harness can open Models or Value directly. */
  section?: "usage" | "models" | "value" | "help"
  onRange: (value: Range) => void
  stale: boolean
  onClose: () => void
}) {
  const theme = props.context.theme
  const [selected, setSelected] = createSignal<string>()
  const [section, setSection] = createSignal<"usage" | "models" | "value" | "help">(props.section ?? "usage")
  const account = () =>
    props.accounts.find((item) => item.credential.id === selected()) ??
    props.accounts.find((item) => item.active) ??
    props.accounts[0]
  const sessionUsesConsole = () => usesConsole(props.context.data.session.get(props.sessionID ?? "")?.model)
  const plan = (): Plan => props.plans[account()?.credential.id ?? ""] ?? "go"
  const sectionChip = (value: "usage" | "models" | "value" | "help") => (
    <box
      flexDirection="row"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={section() === value ? theme.background.raised.max : theme.background.raised.base}
      onMouseDown={() => setSection(value)}
    >
      <text fg={section() === value ? theme.text.base : theme.text.muted}>
        {section() === value ? <b>{value}</b> : value}
      </text>
    </box>
  )
  const chip = (value: Range, index: number) => {
    const active = () => value === props.range
    return (
      <box
        flexDirection="row"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={active() ? theme.background.raised.max : theme.background.raised.base}
        onMouseDown={() => props.onRange(value)}
      >
        <text fg={active() ? theme.text.base : theme.text.muted}>
          {active() ? <b>{`${index + 1} ${value}`}</b> : `${index + 1} ${value}`}
        </text>
      </box>
    )
  }
  return (
    <box width="100%" height="100%" backgroundColor={theme.background.base}>
      <scrollbox flexGrow={1} contentOptions={{ alignItems: "center", paddingTop: 1, paddingBottom: 1 }}>
        <box width="100%" maxWidth={110} flexDirection="column" gap={1} paddingLeft={2} paddingRight={2}>
          <box width="100%" flexDirection="row" justifyContent="space-between">
            <box flexDirection="row" gap={1}>
              <box
                flexDirection="row"
                paddingRight={1}
                backgroundColor={theme.background.raised.base}
                onMouseDown={props.onClose}
              >
                <text fg={theme.text.muted}>{"‹ back"}</text>
              </box>
              <text fg={theme.text.base}>
                <b>opencode / ccusage</b>
              </text>
            </box>
            <box flexDirection="row" gap={1}>
              <For each={RANGES}>{(value, index) => chip(value, index())}</For>
            </box>
          </box>
          <box flexDirection="row" gap={1}>
            {sectionChip("usage")}
            {sectionChip("models")}
            {sectionChip("value")}
            {sectionChip("help")}
          </box>
          <box flexDirection="row" gap={1}>
            <For each={props.accounts}>
              {(item) => (
                <box
                  flexDirection="row"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={
                    item.credential.id === account()?.credential.id
                      ? theme.background.raised.max
                      : theme.background.raised.base
                  }
                  onMouseDown={() => setSelected(item.credential.id)}
                >
                  <text fg={item.credential.id === account()?.credential.id ? theme.text.base : theme.text.muted}>
                    <Show when={item.active && sessionUsesConsole()}>
                      <span style={{ fg: theme.text.feedback.success.base }}>{"★ "}</span>
                    </Show>
                    {item.label}
                  </text>
                </box>
              )}
            </For>
          </box>
          <Show when={section() === "value"}>
            <box flexDirection="row" gap={1}>
              <text fg={theme.text.muted}>{"assumed plan"}</text>
              <For each={PLANS}>
                {(value) => (
                  <box
                    flexDirection="row"
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={plan() === value ? theme.background.raised.max : theme.background.raised.base}
                    onMouseDown={() => {
                      const current = account()
                      if (current !== undefined) props.onPlan(current.credential.id, value)
                    }}
                  >
                    <text fg={plan() === value ? theme.text.base : theme.text.muted}>{value}</text>
                  </box>
                )}
              </For>
            </box>
            <ValuePanel
              context={props.context}
              models={props.inference ?? []}
              plan={plan()}
              localModels={props.localModels}
              range={props.range}
              usage={account()?.usage}
            />
          </Show>
          <Show when={section() === "help"}>
            <HelpPanel context={props.context} onSection={setSection} />
          </Show>
          <Show when={section() === "models"}>
            <Show when={props.inference} fallback={<text fg={theme.text.muted}>Loading model catalog…</text>}>
              {(models) => <ModelsTable context={props.context} models={models()} plan={plan()} />}
            </Show>
          </Show>
          <Show when={section() === "usage" && account()}>
            {(current) => (
              <AccountPanel
                context={props.context}
                account={current()}
                billed={props.billed?.[current().credential.id]}
                local={props.local}
                localModels={props.localModels}
                samples={props.samples}
                range={props.range}
                stale={props.stale}
                sessionID={props.sessionID}
              />
            )}
          </Show>
          <box flexDirection="row" justifyContent="space-between">
            <text fg={theme.text.muted}>{"1 24h · 2 7d · 3 30d · esc or q back"}</text>
            <box
              flexDirection="row"
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={theme.background.raised.base}
              onMouseDown={props.onClose}
            >
              <text fg={theme.text.muted}>{"‹ back"}</text>
            </box>
          </box>
        </box>
      </scrollbox>
    </box>
  )
}
