/**
 * Minimal, dependency-free .xlsx reader for the browser.
 *
 * An .xlsx file is a zip of XML parts. We read the zip's central directory,
 * inflate only the parts we need with the built-in DecompressionStream, and
 * parse them with DOMParser. Returns the first sheet that has data as a grid
 * of strings (row-major, empty cells as '', blank rows kept so grid[i] is
 * sheet row i + 1). Formatting, formulas and dates
 * are not interpreted: a cell's stored value is returned as text.
 */

const EOCD_SIG = 0x06054b50
const CENTRAL_SIG = 0x02014b50
const LOCAL_SIG = 0x04034b50

interface ZipEntry {
  method: number
  compressedSize: number
  localOffset: number
}

function readCentralDirectory(buf: ArrayBuffer): Map<string, ZipEntry> {
  const view = new DataView(buf)
  // The end-of-central-directory record sits in the last 22 bytes plus an
  // optional comment of up to 64 KiB.
  let eocd = -1
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('This file is not a valid Excel workbook.')

  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const names = new TextDecoder()
  const entries = new Map<string, ZipEntry>()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== CENTRAL_SIG) break
    const method = view.getUint16(p + 10, true)
    const compressedSize = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const localOffset = view.getUint32(p + 42, true)
    const name = names.decode(new Uint8Array(buf, p + 46, nameLen))
    entries.set(name.replace(/^\//, ''), { method, compressedSize, localOffset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function readEntry(buf: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const view = new DataView(buf)
  const p = entry.localOffset
  if (view.getUint32(p, true) !== LOCAL_SIG) throw new Error('This Excel file looks damaged.')
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true)
  const data = new Uint8Array(buf, start, entry.compressedSize)

  if (entry.method === 0) return new TextDecoder().decode(data)
  if (entry.method !== 8) throw new Error('This Excel file uses an unsupported compression method.')
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return await new Response(stream).text()
}

function parseXml(text: string) {
  return new DOMParser().parseFromString(text, 'application/xml')
}

/** Elements by local name, whatever namespace prefix the writer used. */
function byTag(node: Document | Element, tag: string) {
  return Array.from(node.getElementsByTagNameNS('*', tag))
}

/** Text of an <si> or <is> node, joining rich-text runs and skipping phonetic hints. */
function richText(node: Element) {
  return byTag(node, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('')
}

/** "AB12" → 27 (0-based column index). */
function columnIndex(ref: string) {
  let col = 0
  for (const ch of ref.toUpperCase()) {
    const code = ch.charCodeAt(0)
    if (code < 65 || code > 90) break
    col = col * 26 + (code - 64)
  }
  return col - 1
}

/**
 * Stored numbers come back as text such as "9876543210", "9.87654321E+11" or
 * "0.30000000000000004". Phone numbers must not end up in exponent form, and
 * float noise is trimmed.
 */
function numberText(raw: string) {
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return n.toFixed(0)
  return String(Number(n.toPrecision(15)))
}

/**
 * Rows keep their sheet position (grid[0] is row 1, blank rows stay as []),
 * so row numbers in import messages match what the user sees in Excel.
 */
function sheetToGrid(doc: Document, shared: string[]): string[][] {
  const grid: string[][] = []
  for (const row of byTag(doc, 'row')) {
    const r = Number(row.getAttribute('r'))
    const index = Number.isInteger(r) && r > 0 ? r - 1 : grid.length
    const cells: string[] = []
    let next = 0
    for (const c of Array.from(row.children).filter((el) => el.localName === 'c')) {
      const ref = c.getAttribute('r')
      const col = ref ? columnIndex(ref) : next
      next = col + 1
      const type = c.getAttribute('t')
      const v = byTag(c, 'v')[0]?.textContent ?? ''
      let value: string
      if (type === 's') value = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') value = byTag(c, 'is')[0] ? richText(byTag(c, 'is')[0]) : ''
      else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : ''
      else if (type === 'e') value = ''
      else if (type === 'str') value = v
      else value = v === '' ? '' : numberText(v)
      while (cells.length < col) cells.push('')
      cells[col] = value.trim()
    }
    while (grid.length < index) grid.push([])
    grid[index] = cells
  }
  return trimBlankTail(grid)
}

function trimBlankTail(grid: string[][]) {
  let end = grid.length
  while (end > 0 && !grid[end - 1].some((c) => c !== '')) end--
  return grid.slice(0, end)
}

/** Sheet part paths in workbook order, e.g. ["xl/worksheets/sheet1.xml"]. */
async function sheetPaths(buf: ArrayBuffer, entries: Map<string, ZipEntry>): Promise<string[]> {
  const wb = entries.get('xl/workbook.xml')
  const rels = entries.get('xl/_rels/workbook.xml.rels')
  if (wb && rels) {
    const targets = new Map<string, string>()
    for (const rel of byTag(parseXml(await readEntry(buf, rels)), 'Relationship')) {
      const target = rel.getAttribute('Target') ?? ''
      targets.set(rel.getAttribute('Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`)
    }
    const paths = byTag(parseXml(await readEntry(buf, wb)), 'sheet')
      .map((s) => {
        const id = s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? s.getAttribute('r:id')
        return id ? targets.get(id) : undefined
      })
      .filter((p): p is string => !!p && entries.has(p))
    if (paths.length > 0) return paths
  }
  return Array.from(entries.keys())
    .filter((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
}

export async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const entries = readCentralDirectory(buf)

  const sharedEntry = entries.get('xl/sharedStrings.xml')
  const shared = sharedEntry ? byTag(parseXml(await readEntry(buf, sharedEntry)), 'si').map(richText) : []

  const paths = await sheetPaths(buf, entries)
  if (paths.length === 0) throw new Error('This Excel file has no sheets.')

  for (const path of paths) {
    const grid = sheetToGrid(parseXml(await readEntry(buf, entries.get(path)!)), shared)
    if (grid.some((r) => r.some((c) => c !== ''))) return grid
  }
  return []
}
