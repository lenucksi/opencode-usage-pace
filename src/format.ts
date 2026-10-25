/** Formats shared by the sidebar and the full page. */
export const tokens = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

export const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/**
 * The POSIX time locale, read from the environment.
 *
 * `Intl` cannot answer this on Bun: `Intl.DateTimeFormat().resolvedOptions().locale` reports `en-US` even with
 * `LC_ALL=de_DE.UTF-8`, so an undefined locale would give every host 12-hour times. POSIX itself says `LC_TIME`
 * decides time formatting, with `LC_ALL` overriding and `LANG` as the fallback, so that is the order used here.
 *
 * Numbers and money deliberately stay `en-US` above: a column of `$1.78` lines up, a column of `1,78 $` does not.
 */
export function timeLocale() {
  const raw = [process.env.LC_ALL, process.env.LC_TIME, process.env.LANG]
    .map((value) => value?.trim())
    .find((value) => value && value.length > 0)
  if (!raw) return undefined
  // "de_DE.UTF-8@euro" carries an encoding and a modifier that Intl neither needs nor accepts.
  const normalized = raw.replace(/[.@].*$/, "").replace(/_/g, "-")
  // "C" and "POSIX" mean "no locale", not a locale named C.
  if (/^(c|posix)$/i.test(normalized)) return undefined
  if (!/^[a-z]{2,3}(-[a-z0-9]+)*$/i.test(normalized)) return undefined
  return normalized
}

function clock(date: Date, locale?: string) {
  // A locale may put a narrow no-break space before AM/PM, which terminals draw one cell too wide.
  return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }).replace(/\u202f/g, " ")
}

function monthDay(date: Date, locale?: string) {
  return date.toLocaleDateString(locale, { month: "short", day: "numeric" })
}

/** A reset today reads as a clock time, a midnight one as its day, and anything else as both. */
export function reset(at: number, locale: string | undefined = timeLocale()) {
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
