import { readXlsx } from './xlsx'

/** File types the import buttons accept. */
export const SPREADSHEET_ACCEPT =
  '.csv,.tsv,.txt,.xlsx,.xlsm,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const MAX_FILE_BYTES = 10 * 1024 * 1024

/**
 * Reads a CSV/TSV or Excel (.xlsx) file into a grid of trimmed strings.
 * Blank rows are kept (trailing ones dropped) so grid[i] is row i + 1 of the
 * file and row numbers in messages match the spreadsheet. The format is
 * detected from the file's bytes rather than its name, so a renamed file
 * still works. Throws an Error with a user-facing message when the file
 * cannot be read.
 */
export async function readSpreadsheet(file: File): Promise<string[][]> {
  if (file.size === 0) throw new Error('The file is empty.')
  if (file.size > MAX_FILE_BYTES) throw new Error('The file is larger than 10 MB. Split it into smaller files.')

  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf, 0, Math.min(8, buf.byteLength))

  // Zip container ("PK\x03\x04") → .xlsx
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    return readXlsx(buf)
  }
  // OLE container → legacy .xls (Excel 97–2003), which we don't parse.
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
    throw new Error('Old .xls files are not supported. In Excel, use File → Save As → Excel Workbook (.xlsx) or CSV, then import that.')
  }
  return parseDelimited(decodeText(buf))
}

/** Handles UTF-8 (with or without BOM) and the UTF-16 that Excel's "Unicode Text" export writes. */
function decodeText(buf: ArrayBuffer) {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf)
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf)
  const utf8 = new TextDecoder('utf-8').decode(buf)
  // Not valid UTF-8 (e.g. an ANSI export with ₹ or accented names) → fall back.
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8
}

/** Picks the separator that occurs most often, outside quotes, in the first lines. */
function detectDelimiter(text: string) {
  const sample = text.slice(0, 4000)
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const ch of sample) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && ch in counts) counts[ch]++
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return n > 0 ? best : ','
}

/** RFC 4180-style parser: quoted cells may contain the separator, newlines and "" escapes. */
export function parseDelimited(input: string): string[][] {
  const text = input.replace(/^﻿/, '')
  const sep = detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  const grid = rows.map((r) => r.map((c) => c.trim()))
  while (grid.length > 0 && isBlankRow(grid[grid.length - 1])) grid.pop()
  return grid
}

export function isBlankRow(row: string[] | undefined) {
  return !row || row.every((c) => c === '')
}

/** "Phone No." → "phone no", "Full_Name" → "full name", "E-mail" → "e mail". */
export function normalizeHeader(h: string) {
  return h
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Exports often start with a title or a date line above the real headers.
 * Returns the index of the first row (among the first 15) that contains one
 * of `required`, or -1.
 */
export function findHeaderRow(grid: string[][], required: string[]) {
  const wanted = new Set(required.map(normalizeHeader))
  const limit = Math.min(grid.length, 15)
  for (let i = 0; i < limit; i++) {
    if (grid[i].some((c) => wanted.has(normalizeHeader(c)))) return i
  }
  return -1
}

/**
 * Turns the grid into one object per non-blank data row, keyed by normalized
 * header, with its 1-based row number in the file. Returns null when no
 * header row with one of `required` columns is found.
 */
export function toRecords(grid: string[][], required: string[]) {
  const headerIndex = findHeaderRow(grid, required)
  if (headerIndex < 0) return null
  const headers = grid[headerIndex].map(normalizeHeader)
  const records: { row: number; data: Record<string, string> }[] = []
  grid.forEach((r, i) => {
    if (i <= headerIndex || isBlankRow(r)) return
    const data: Record<string, string> = {}
    headers.forEach((h, c) => {
      if (h && !data[h]) data[h] = r[c] ?? ''
    })
    records.push({ row: i + 1, data })
  })
  return { headerRow: headerIndex + 1, headers: grid[headerIndex], records }
}

/** First non-empty value among several possible column names (normalized). */
export function pick(row: Record<string, string>, ...keys: string[]) {
  for (const k of keys) {
    const v = row[normalizeHeader(k)]
    if (v) return v
  }
  return ''
}

/**
 * Parses amounts as people type them in India: "50,00,000", "₹ 75L",
 * "1.2 Cr", "80 lakhs", "45k". Returns null when it isn't a number.
 */
export function parseAmount(raw: string): number | null {
  const s = raw.toLowerCase().replace(/[₹,\s]|rs\.?|inr/g, '')
  const m = s.match(/^(\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lacs|lakh|lakhs|k|thousand)?$/)
  if (!m) return null
  const n = Number(m[1])
  const unit = m[2] ?? ''
  if (unit.startsWith('c')) return Math.round(n * 1e7)
  if (unit.startsWith('l')) return Math.round(n * 1e5)
  if (unit === 'k' || unit === 'thousand') return Math.round(n * 1e3)
  return n
}

/** Last 10 digits, the app's rule for "same phone number". */
export function phoneKey(phone: string | null | undefined) {
  return (phone ?? '').replace(/\D/g, '').slice(-10)
}
