/** How urgent a limit is, and when the current pace reaches it. */
import { RGBA } from "@opentui/core"
import type { Meter, Window } from "./data"

/** How far back a pace reads, per window: short windows answer faster but noisier. */
export const HORIZON: Record<Window, number> = {
  rolling: 3 * 60 * 60_000,
  weekly: 36 * 60 * 60_000,
  monthly: 7 * 24 * 60 * 60_000,
}

/** A pace needs a baseline older than this, otherwise one burst would project a limit that a pause avoids. */
export const PACE_FLOOR = 5 * 60_000

/** Percent per window over time, recorded so a pace has a baseline older than the current refresh. */
export type Samples = {
  readonly at: readonly number[]
  /** The reset each window was on when the sample was taken; a new window invalidates the samples before it. */
  readonly resets: Readonly<Record<Window, readonly number[]>>
  readonly rolling: readonly number[]
  readonly weekly: readonly number[]
  readonly monthly: readonly number[]
}

/**
 * How much pressure a window is under, as a five-step scale: untouched, working, noticeable, close, and out. A pace that
 * reaches the cap before the reset outranks the percentage, since being at 20% and burning out in two hours is worse
 * than sitting at 80% with a reset tonight.
 */
export type Pressure = "plenty" | "steady" | "watching" | "close" | "critical"

export function pressure(percent: number, limited: boolean, eta: number | undefined): Pressure {
  if (limited || percent >= 100) return "critical"
  // Only a pace that lands within the day is a warning of its own; anything further out is judged by the meter.
  if (eta !== undefined && eta < 60 * 60_000) return "critical"
  if (eta !== undefined && eta < 24 * 60 * 60_000) return "close"
  if (percent >= 85) return "critical"
  if (percent >= 70) return "close"
  if (percent >= 50) return "watching"
  if (percent >= 30) return "steady"
  return "plenty"
}

/** Usage alone, ignoring the projection: the colour of the percentage itself. */
export function usagePressure(percent: number, limited: boolean) {
  return pressure(percent, limited, undefined)
}

/** True when the pace, not the percentage, is what makes the row urgent. */
export function paceDriven(percent: number, limited: boolean, eta: number | undefined) {
  return eta !== undefined && pressure(percent, limited, eta) !== pressure(percent, limited, undefined)
}

const PRESSURE_ORDER: ReadonlyArray<Pressure> = ["plenty", "steady", "watching", "close", "critical"]

export function pressureRank(value: Pressure) {
  return PRESSURE_ORDER.indexOf(value)
}

/** The meter a folded heading should name: the most urgent one, then the higher percentage. */
export function mostUrgent<Entry extends { readonly percent: number; readonly pressure: Pressure }>(
  entries: ReadonlyArray<Entry>,
) {
  return [...entries].toSorted(
    (a, b) => pressureRank(b.pressure) - pressureRank(a.pressure) || b.percent - a.percent,
  )[0]
}

export function blend(from: RGBA, to: RGBA, amount: number) {
  const [r1, g1, b1] = from.toInts()
  const [r2, g2, b2] = to.toInts()
  const mix = (a: number, b: number) => Math.round(a + (b - a) * amount)
  return RGBA.fromInts(mix(r1, r2), mix(g1, g2), mix(b1, b2))
}

/** Only the tokens this scale reads, so the module stays testable without the host's theme type. */
export type ThemeColors = {
  readonly text: {
    readonly muted: RGBA
    readonly feedback: Readonly<Record<"success" | "warning" | "error", { readonly base: RGBA }>>
  }
}

/**
 * The scale sits between the theme's feedback hues: green and red are the states, amber is the warning, and orange is
 * mixed from warning and error so it stays distinct without hardcoding a palette.
 */
export function pressureColor(theme: ThemeColors, value: Pressure) {
  const feedback = theme.text.feedback
  if (value === "plenty") return feedback.success.base
  if (value === "steady") return blend(feedback.success.base, feedback.warning.base, 0.55)
  if (value === "watching") return feedback.warning.base
  if (value === "close") return blend(feedback.warning.base, feedback.error.base, 0.5)
  return feedback.error.base
}

/**
 * When a window reaches its cap at the pace of the samples we kept. Nothing is projected from a short baseline, from a
 * flat window, or when the cap lands after the reset that would clear it anyway.
 */
export function pace(window: Window, meter: Meter, samples: Samples) {
  const values = samples[window]
  if (values.length < 2) return undefined
  const now = Date.now()
  const resets = samples.resets[window]
  if (resets.length !== values.length) return undefined
  let start = samples.at.findIndex((at) => at >= now - HORIZON[window])
  if (start === -1) return undefined
  while (start < samples.at.length - 1 && resets[start] !== meter.resetsAt) start++
  const span = samples.at[samples.at.length - 1] - samples.at[start]
  if (span < PACE_FLOOR) return undefined
  const delta = values[values.length - 1] - values[start]
  if (delta <= 0) return undefined
  const left = 100 - meter.percent
  if (left <= 0) return undefined
  const eta = left / (delta / span)
  if (!Number.isFinite(eta) || now + eta >= meter.resetsAt) return undefined
  return eta
}
