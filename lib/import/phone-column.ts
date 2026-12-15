import { isBlankRow, normalizeHeader } from './spreadsheet'

/**
 * Finding the phone number column in sheets people actually have.
 *
 * Exports from Google Contacts ("Phone 1 - Value"), iPhone/Outlook
 * ("Mobile Phone", "Primary Phone") and ad platforms ("phone_number") don't
 * use the plain "Phone"/"Mobile" headers the importers match, and an
 * unmatched column used to be dropped silently, importing names with no
 * numbers. We match phone-ish headers loosely, fall back to the column whose
 * cells look like phone numbers, and rename it to "Phone" so every importer
 * (including the import-leads-csv edge function) picks it up.
 */

/** Words that make a header a phone column... */
const PHONE_WORDS = /\b(phone|phones|mobile|mob|cell|cellphone|whatsapp|wa|tel|telephone|contact|number|no|num)\b/
/** ...unless it is someone else's number or not a number at all. */
const NOT_LEAD_PHONE =
  /\b(reference|referrer|referral|ref|referred|cp|broker|partner|firm|agent|label|type|email|mail|fax|ext|extension|sr|serial|s|id|pin|pincode|zip|postal|flat|unit|plot|house|room|floor|account|pan|aadhar|aadhaar|gst|order|invoice)\b/
/** Secondary numbers lose to a primary one when both exist. */
const SECONDARY = /\b(alt|alternate|alternative|secondary|other|home|work|business|office|landline|2|3)\b/

/** Excel writes long numbers into CSV as "9.87654E+11", losing digits. */
export const EXPONENT_NUMBER = /^\d(\.\d+)?e\+?\d+$/i

/** Google Contacts joins several numbers in one cell with " ::: ". */
function firstNumber(cell: string) {
  return cell.split(/\s*:::\s*|\s*\/\s*|\s*;\s*|\s*\|\s*|\s*,\s*(?=\+?\d)/)[0].trim()
}

/** 10–13 digits written with only digits, spaces, +, -, ., (, ). */
export function looksLikePhone(cell: string) {
  const v = firstNumber(cell)
  if (!v || !/^[\d\s+\-.()]+$/.test(v)) return false
  const digits = v.replace(/\D/g, '').length
  return digits >= 10 && digits <= 13
}

function phoneShare(grid: string[][], headerIndex: number, col: number) {
  let filled = 0
  let phones = 0
  for (let i = headerIndex + 1; i < grid.length; i++) {
    const cell = grid[i]?.[col] ?? ''
    if (!cell) continue
    filled++
    if (looksLikePhone(cell) || EXPONENT_NUMBER.test(cell)) phones++
  }
  return { filled, share: filled ? phones / filled : 0 }
}

export interface PhoneColumnInfo {
  /** Header of the column used for phone numbers, as written in the file; null when none was found. */
  header: string | null
  /** Data rows (1-based file row numbers) that have no phone number. */
  missingRows: number[]
  /** Rows whose number Excel stored as "9.87654E+11"; those digits are gone, so the cell is cleared. */
  exponentRows: number[]
}

/**
 * Picks the lead's own phone column in `grid` (header at `headerIndex`),
 * renames its header to "Phone" and cleans its cells in place: multi-number
 * cells keep the first number, Excel exponent values are cleared. Other
 * phone-like columns (reference, CP) are left alone.
 */
export function preparePhoneColumn(grid: string[][], headerIndex: number): PhoneColumnInfo {
  const header = grid[headerIndex] ?? []
  const names = header.map(normalizeHeader)

  // 1. Header says "phone" (loosely), and the cells agree or are empty.
  const byHeader = names
    .map((h, col) => ({ h, col, ...phoneShare(grid, headerIndex, col) }))
    .filter(({ h }) => h && PHONE_WORDS.test(h) && !NOT_LEAD_PHONE.test(h))
    // "Number"/"No" alone are only trusted when the cells look like phones.
    .filter(({ h, share, filled }) => /\b(phone|phones|mobile|mob|cell|cellphone|whatsapp|wa|tel|telephone|contact)\b/.test(h) ? filled === 0 || share >= 0.3 : share >= 0.6)
    .sort((a, b) => Number(SECONDARY.test(a.h)) - Number(SECONDARY.test(b.h)) || b.share - a.share || a.col - b.col)

  let col = byHeader[0]?.col ?? -1

  // 2. No usable header: the column whose cells are mostly phone numbers.
  if (col < 0) {
    const byContent = names
      .map((h, c) => ({ h, c, ...phoneShare(grid, headerIndex, c) }))
      .filter(({ h, share, filled }) => filled > 0 && share >= 0.6 && !NOT_LEAD_PHONE.test(h))
      .sort((a, b) => b.share - a.share || a.c - b.c)
    col = byContent[0]?.c ?? -1
  }

  const info: PhoneColumnInfo = { header: col >= 0 ? header[col] || `Column ${col + 1}` : null, missingRows: [], exponentRows: [] }

  if (col >= 0) {
    // Another column already called exactly "Phone" would win in the importers; free the name.
    header.forEach((h, c) => {
      if (c !== col && normalizeHeader(h) === 'phone') header[c] = `${h} (other)`
    })
    header[col] = 'Phone'
  }

  for (let i = headerIndex + 1; i < grid.length; i++) {
    const row = grid[i]
    if (isBlankRow(row)) continue
    const raw = col >= 0 ? (row[col] ?? '') : ''
    if (raw && EXPONENT_NUMBER.test(raw)) {
      info.exponentRows.push(i + 1)
      row[col] = ''
      continue
    }
    if (col >= 0 && raw) row[col] = firstNumber(raw)
    if (!raw) info.missingRows.push(i + 1)
  }
  return info
}

const EMAIL_HEADERS = new Set(['email', 'e mail', 'email address', 'e mail address', 'email id', 'e mail id', 'mail id', 'mail'])

/**
 * Same idea for email: contact exports call it "E-mail 1 - Value". When no
 * column already has a plain email header, the first mail-ish column whose
 * cells contain addresses is renamed "Email"; multi-address cells keep the first.
 */
export function prepareEmailColumn(grid: string[][], headerIndex: number) {
  const header = grid[headerIndex] ?? []
  const names = header.map(normalizeHeader)
  if (names.some((h) => EMAIL_HEADERS.has(h))) return
  const col = names.findIndex((h, c) => {
    if (!/\b(e ?mail|mail)\b/.test(h) || /\b(label|type)\b/.test(h)) return false
    return grid.slice(headerIndex + 1).some((r) => (r[c] ?? '').includes('@'))
  })
  if (col < 0) return
  header[col] = 'Email'
  for (let i = headerIndex + 1; i < grid.length; i++) {
    const cell = grid[i]?.[col]
    if (cell) grid[i][col] = cell.split(/\s*:::\s*|\s*[,;]\s*/)[0]
  }
}

/** Banner/confirm lines describing phone problems, empty when there are none. */
export function phoneColumnNotes(info: PhoneColumnInfo, totalRows: number, noun: string): string[] {
  const rows = (list: number[]) =>
    (list.length === 1 ? 'row ' : 'rows ') + (list.length > 8 ? `${list.slice(0, 8).join(', ')} and ${list.length - 8} more` : list.join(', '))
  if (!info.header) {
    return [`No phone number column was found, so these ${noun} would have no numbers. Name the column "Phone" or "Mobile" and import again.`]
  }
  const notes: string[] = []
  if (info.exponentRows.length > 0) {
    notes.push(
      `${info.exponentRows.length} number${info.exponentRows.length === 1 ? '' : 's'} (${rows(info.exponentRows)}) ${info.exponentRows.length === 1 ? 'was' : 'were'} saved by Excel as "9.87E+11" and lost digits. Save the file as Excel (.xlsx) instead of CSV, or format the phone column as Text, and import again.`,
    )
  }
  const missing = info.missingRows.length
  if (missing > 0 && missing === totalRows) notes.push(`The "${info.header}" column is empty, so these ${noun} would have no numbers.`)
  else if (missing > 0) notes.push(`${missing} row${missing === 1 ? ' has' : 's have'} no phone number (${rows(info.missingRows)}).`)
  return notes
}
