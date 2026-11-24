/** The row, heading and link building blocks shared by the sidebar block and the full page. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { RGBA } from "@opentui/core"
import { For, Show } from "solid-js"
import type { Run } from "./chart"

export function Row(props: { label: string; value: string; color?: RGBA; context: Plugin.Context }) {
  return (
    <text fg={props.context.theme.text.muted}>
      {props.label.padEnd(9)}
      <span style={{ fg: props.color ?? props.context.theme.text.base }}>{props.value}</span>
    </text>
  )
}

/** A section heading that folds its rows away and, folded, keeps the one number worth glancing at. */
export function Header(props: {
  context: Plugin.Context
  label: string
  open: boolean
  summary?: string
  summaryColor?: RGBA
  /** Set when the numbers behind this section could not be refreshed. */
  note?: string
  onToggle: () => void
}) {
  const theme = props.context.theme
  return (
    <box flexDirection="row" gap={1} onMouseDown={props.onToggle}>
      <text fg={theme.text.base}>{props.open ? "▼" : "▶"}</text>
      <text fg={theme.text.base}>
        <b>{props.label}</b>
        <Show when={!props.open && props.summary}>
          <span style={{ fg: props.summaryColor ?? theme.text.muted }}>{` (${props.summary})`}</span>
        </Show>
        <Show when={props.note}>
          <span style={{ fg: theme.text.muted }}>{` · ${props.note}`}</span>
        </Show>
      </text>
    </box>
  )
}

/** A value row that folds its own breakdown out directly underneath it. */
export function ExpandableRow(props: {
  context: Plugin.Context
  label: string
  value: string
  open: boolean
  onToggle: () => void
}) {
  return (
    <box flexDirection="row" onMouseDown={props.onToggle}>
      <text fg={props.context.theme.text.muted}>
        {`${props.label} ${props.open ? "▼" : "▶"}`.padEnd(9)}
        <span style={{ fg: props.context.theme.text.base }}>{props.value}</span>
      </text>
    </box>
  )
}

/** The way into the full page, since a sidebar can only ever show the headlines. */
export function Details(props: { context: Plugin.Context; onOpen: () => void }) {
  return (
    <box flexDirection="row" onMouseDown={props.onOpen}>
      <text fg={props.context.theme.text.muted}>details ›</text>
    </box>
  )
}

/** One styled line from stacked runs. */
export function runLine(runs: readonly Run[]) {
  return (
    <text>
      <For each={runs}>{(run) => <span style={{ fg: run.color }}>{run.text}</span>}</For>
    </text>
  )
}
