/**
 * Calendar helpers in India time, whatever timezone the browser or server
 * runs in (Vercel runs in UTC). India has no daylight saving, so a fixed
 * +05:30 shift is exact.
 */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
const DAY_MS = 86_400_000

type DateInput = string | number | Date

/** Any instant → the "YYYY-MM-DDTHH:mm" value a datetime-local input expects, in India time. */
export function toIstInput(value: DateInput | null | undefined) {
  if (value === null || value === undefined || value === '') return ''
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? '' : new Date(t + IST_OFFSET_MS).toISOString().slice(0, 16)
}

/** A datetime-local value, read as India time → the instant. Invalid Date if malformed. */
export function fromIstInput(value: string) {
  return new Date(`${value.slice(0, 16)}:00+05:30`)
}

/** India calendar date as "YYYY-MM-DD" (sorts and compares as text). */
export function istDateKey(value: DateInput) {
  return toIstInput(value).slice(0, 10)
}

/** Whole calendar days from today (India) to `value`: 0 today, 1 tomorrow, -1 yesterday. */
export function istDayDiff(value: DateInput, now: DateInput = Date.now()) {
  return Math.round((Date.parse(istDateKey(value)) - Date.parse(istDateKey(now))) / DAY_MS)
}

/** `hour`:00 India time, `daysFromNow` calendar days from today. */
export function istAt(daysFromNow: number, hour: number) {
  const day = istDateKey(Date.now() + daysFromNow * DAY_MS)
  return fromIstInput(`${day}T${hour.toString().padStart(2, '0')}:00`)
}

/** "Today, 4:30 pm", "Tomorrow, …", "Fri, …" or "24 Dec, …". */
export function formatDueLabel(iso: string) {
  const d = new Date(iso)
  const diff = istDayDiff(iso)
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
  if (diff === 0) return `Today, ${time}`
  if (diff === 1) return `Tomorrow, ${time}`
  if (diff === -1) return `Yesterday, ${time}`
  if (diff > 1 && diff < 7) return `${d.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' })}, ${time}`
  return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' })}, ${time}`
}
