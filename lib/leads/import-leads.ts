'use client'

import { FunctionsHttpError } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { isBlankRow } from '@/lib/import/spreadsheet'

export interface LeadImportSummary {
  totalRows: number
  /** Rows that were inserted (or, in a dry run, would be). */
  imported: number
  skippedDuplicates: number
  failed: number
  ignoredColumns: string[]
  errors: { row: number; name: string; message: string }[]
  duplicates: { row: number; name: string; phone: string }[]
}

interface FunctionResult {
  header_row: number
  total_rows: number
  inserted: number
  ready: number
  skipped_duplicates: number
  failed: number
  ignored_columns: string[]
  errors: LeadImportSummary['errors']
  duplicates: LeadImportSummary['duplicates']
}

/** Human-readable lines for the result banner: failures first, then duplicates. */
export function leadImportDetails(s: LeadImportSummary): string[] {
  const lines = s.errors.map((e) => `Row ${e.row}${e.name ? ` · ${e.name}` : ''}: ${e.message}`)
  lines.push(...s.duplicates.map((d) => `Row ${d.row} · ${d.name}: skipped, ${d.phone} is already in the CRM or earlier in the file`))
  if (s.ignoredColumns.length > 0) lines.push(`Columns not used: ${s.ignoredColumns.join(', ')}`)
  return lines
}

/**
 * The function inserts row by row so auto-assignment stays balanced; chunks
 * keep each call well inside the edge function's time limit. A dry run
 * inserts nothing, so it sends the whole file at once (the function accepts
 * up to 5,000 rows then) and its duplicate count covers every row.
 */
const CHUNK_ROWS = 250
const DRY_RUN_CHUNK_ROWS = 5000

async function invoke(body: Record<string, unknown>): Promise<FunctionResult> {
  const { data, error } = await createClient().functions.invoke('import-leads-csv', { body })
  if (error) {
    // A non-2xx response lands here with the server's message in the body.
    let message = error.message
    if (error instanceof FunctionsHttpError) {
      try {
        const payload = await error.context.json()
        if (payload?.error) message = payload.error
      } catch {
        /* keep the generic message */
      }
    }
    throw new Error(message)
  }
  return data as FunctionResult
}

/**
 * Sends a parsed sheet (header row + data rows, any title rows above the
 * header are fine) to the import function in chunks and merges the results.
 * If a chunk fails after earlier chunks were imported, the thrown error's
 * message says how many leads already went in.
 */
export async function importLeadGrid(
  grid: string[][],
  { dryRun = false, onProgress }: { dryRun?: boolean; onProgress?: (done: number, total: number) => void } = {},
): Promise<LeadImportSummary> {
  const summary: LeadImportSummary = {
    totalRows: 0,
    imported: 0,
    skippedDuplicates: 0,
    failed: 0,
    ignoredColumns: [],
    errors: [],
    duplicates: [],
  }
  const merge = (r: FunctionResult) => {
    summary.totalRows += r.total_rows
    summary.imported += dryRun ? r.ready : r.inserted
    summary.skippedDuplicates += r.skipped_duplicates
    summary.failed += r.failed
    summary.errors.push(...r.errors)
    summary.duplicates.push(...r.duplicates)
  }

  const size = dryRun ? DRY_RUN_CHUNK_ROWS : CHUNK_ROWS
  // First chunk: the function finds the header row itself.
  const first = await invoke({ rows: grid.slice(0, size), dry_run: dryRun })
  merge(first)
  summary.ignoredColumns = first.ignored_columns
  const header = grid[first.header_row - 1]
  const dataTotal = grid.length - first.header_row
  onProgress?.(Math.min(size, grid.length) - first.header_row, dataTotal)

  for (let start = size; start < grid.length; start += size) {
    // Blank rows are kept for numbering; a chunk of only blank rows has nothing to send.
    if (grid.slice(start, start + size).every(isBlankRow)) continue
    try {
      merge(
        await invoke({
          rows: [header, ...grid.slice(start, start + size)],
          first_row_number: start + 1,
          dry_run: dryRun,
        }),
      )
    } catch (err) {
      const msg = (err as Error).message
      throw new Error(
        dryRun || summary.imported === 0
          ? msg
          : `${msg} (${summary.imported} lead${summary.imported === 1 ? ' was' : 's were'} imported before this, from rows above ${start + 1}.)`,
      )
    }
    onProgress?.(Math.min(start + size, grid.length) - first.header_row, dataTotal)
  }
  return summary
}
