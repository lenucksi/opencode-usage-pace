/** The row, heading and link building blocks shared by the sidebar block and the full page. */
// aislop-ignore-next-line ai-slop/hallucinated-import -- provided by the OpenCode host at runtime, never installed
import type { Plugin } from "@opencode/plugin/tui"
import { RGBA } from "@opentui/core"
import { For, Show } from "solid-js"
import type { Run } from "./chart"
import { tokens } from "./format"

export function Row(props: { label: string; value: string; color?: RGBA; context: Plugin.Context }) {
  return (
    <text fg={props.context.theme.text.muted}>
      {props.label.padEnd(9)}
      <span style={{ fg: props.color ?? props.context.theme.text.base }}>{props.value}</span>
    </text>
  )
}

/** A row whose second number carries its own colour, for comparing two sources of the same measurement. */
export function DualRow(props: {
  context: Plugin.Context
  label: string
  value: string
  color?: RGBA
  second?: string
  secondColor?: RGBA
}) {
  const theme = props.context.theme
  return (
    <text fg={theme.text.muted}>
      {props.label.padEnd(9)}
      <span style={{ fg: props.color ?? theme.text.base }}>{props.value}</span>
      <Show when={props.second}>
        <span style={{ fg: props.secondColor ?? theme.text.muted }}>{` · ${props.second}`}</span>
      </Show>
    </text>
  )
}

/**
 * Local tokens per provider. Shares of the exact headline, so the rows add up to the block above instead of quoting a
 * second, slightly different total from another table.
 */
export function ProviderRows(props: {
  context: Plugin.Context
  rows: ReadonlyArray<{ provider: string; share: number }>
  total: number
  compact?: boolean
}) {
  const theme = props.context.theme
  const width = props.compact ? 12 : 20
  return (
    <Show when={props.rows.length > 0}>
      <text fg={theme.text.muted}>{"  provider".padEnd(9)}</text>
      <For each={props.rows}>
        {(row) => (
          <text fg={theme.text.muted}>
            {`  ${row.provider.slice(0, width).padEnd(width)}`}
            <span style={{ fg: theme.text.base }}>{`${Math.round(row.share * 100)}%`}</span>
            <span style={{ fg: theme.text.muted }}>{` · ${tokens.format(Math.round(row.share * props.total))}`}</span>
          </text>
        )}
      </For>
    </Show>
  )
}

/** A small clickable chip, used by the filters and the help section. */
export function Chip(props: { context: Plugin.Context; label: string; active?: boolean; onClick: () => void }) {
  const theme = props.context.theme
  return (
    <box
      flexDirection="row"
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={props.active ? theme.background.raised.max : theme.background.raised.base}
      onMouseDown={props.onClick}
    >
      <text fg={props.active ? theme.text.base : theme.text.muted}>{props.label}</text>
    </box>
  )
}

/** A row whose parts carry their own colours, so the percentage and the pace can be told apart. */
export function SplitRow(props: {
  context: Plugin.Context
  label: string
  parts: ReadonlyArray<{ readonly text: string; readonly color?: RGBA }>
}) {
  const theme = props.context.theme
  return (
    <text fg={theme.text.muted}>
      {props.label.padEnd(9)}
      <For each={props.parts}>
        {(part, index) => (
          <>
            <Show when={index() > 0}>
              <span style={{ fg: theme.text.muted }}>{" · "}</span>
            </Show>
            <span style={{ fg: part.color ?? theme.text.base }}>{part.text}</span>
          </>
        )}
      </For>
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
  /** Marks the section whose account is in use right now. */
  active?: boolean
  onToggle: () => void
}) {
  const theme = props.context.theme
  return (
    <box flexDirection="row" gap={1} onMouseDown={props.onToggle}>
      <text fg={theme.text.base}>{props.open ? "▼" : "▶"}</text>
      <text fg={theme.text.base}>
        <b>{props.label}</b>
        <Show when={props.active}>
          <span style={{ fg: theme.text.feedback.success.base }}>{" ★"}</span>
        </Show>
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

/** The way into the full page, and into the account picker, since a sidebar can only show headlines. */
export function Details(props: { context: Plugin.Context; onOpen: () => void; onSwitch?: () => void }) {
  const theme = props.context.theme
  return (
    <box flexDirection="row" gap={2}>
      <box onMouseDown={props.onOpen}>
        <text fg={theme.text.muted}>details ›</text>
      </box>
      <Show when={props.onSwitch}>
        {/* onMouseUp, not onMouseDown: the dialog backdrop closes on the mouseup that would follow a mousedown opener. */}
        <box onMouseUp={() => props.onSwitch?.()}>
          <text fg={theme.text.muted}>switch account ›</text>
        </box>
      </Show>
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
