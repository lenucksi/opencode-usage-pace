/** Formats shared by the sidebar and the full page. */
export const tokens = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })

export const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** A reset today reads as a clock time, a midnight one as its day, and anything else as both. */
export function reset(at: number) {
  const date = new Date(at)
  const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
  if (date.toDateString() === new Date().toDateString())
    return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }).replace(/\u202f/g, " ")
  if (date.getHours() === 0 && date.getMinutes() === 0) return day
  return `${day} ${date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }).replace(/\u202f/g, " ")}`
}

export function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.round(hours / 24)}d`
}
