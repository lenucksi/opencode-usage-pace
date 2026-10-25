/** Formats shared by the sidebar and the full page. */
export const tokens = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

export const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/**
 * Dates and times follow the runtime's locale, so a German system reads 24-hour times and day-first dates while an
 * American one reads AM/PM. Numbers and money deliberately stay `en-US` above: a column of `$1.78` lines up, a column
 * of `1,78 $` does not. The `locale` parameter exists for tests, not for configuration.
 */
function clock(date: Date, locale?: string) {
  // A locale may put a narrow no-break space before AM/PM, which terminals draw one cell too wide.
  return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }).replace(/\u202f/g, " ")
}

function monthDay(date: Date, locale?: string) {
  return date.toLocaleDateString(locale, { month: "short", day: "numeric" })
}

/** A reset today reads as a clock time, a midnight one as its day, and anything else as both. */
export function reset(at: number, locale?: string) {
  const date = new Date(at)
  const day = monthDay(date, locale)
  if (date.toDateString() === new Date().toDateString()) return clock(date, locale)
  if (date.getHours() === 0 && date.getMinutes() === 0) return day
  return `${day} ${clock(date, locale)}`
}

export function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.round(hours / 24)}d`
}
