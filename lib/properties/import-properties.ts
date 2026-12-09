'use client'

import type { ImportResult } from '@/components/import/import-result-banner'
import { createClient } from '@/lib/supabase/client'
import type { Database } from '@/lib/supabase/types'
import { currentMember, insertWithRowErrors } from '@/lib/import/context'
import { normalizeHeader, parseAmount, pick, readSpreadsheet, toRecords } from '@/lib/import/spreadsheet'

type PropertyInsert = Database['public']['Tables']['properties']['Insert']
type PropertyType = Database['public']['Enums']['property_type']
type PropertyStatus = Database['public']['Enums']['property_status']

const TITLE_COLUMNS = ['title', 'property', 'property name', 'name', 'unit', 'unit no', 'unit name', 'flat no']

const TYPE_WORDS: [RegExp, PropertyType][] = [
  [/apartment|flat|bhk|studio|penthouse/, 'apartment'],
  [/villa|bungalow|row ?house|independent house/, 'villa'],
  [/plot|land/, 'plot'],
  [/office/, 'office'],
  [/commercial|shop|retail|showroom/, 'commercial'],
]

const STATUS_WORDS: [RegExp, PropertyStatus][] = [
  [/hold|block|reserv/, 'on_hold'],
  [/sold|booked/, 'sold'],
  [/rent|lease/, 'rented'],
  [/avail|open|vacant/, 'available'],
]

function matchWord<T>(raw: string, table: [RegExp, T][], fallback: T): T {
  const s = raw.toLowerCase()
  return table.find(([re]) => re.test(s))?.[1] ?? fallback
}

/** "3 BHK" → 3, "1,250 sq ft" → 1250. */
function firstNumber(raw: string): number | null {
  const m = raw.replace(/,/g, '').match(/\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}

/** Reads a CSV/Excel file of properties and inserts them. `projects` lets a "Project" column link by name. */
export async function importProperties(file: File, projects: { id: string; name: string }[]): Promise<ImportResult> {
  const table = toRecords(await readSpreadsheet(file), TITLE_COLUMNS)
  if (!table) throw new Error('Couldn\'t find a title column. Add a column called "Title" (or "Property", "Unit").')
  if (table.records.length === 0) throw new Error('The file has headers but no rows.')

  const supabase = createClient()
  const me = await currentMember(supabase)
  const projectByName = new Map(projects.map((p) => [normalizeHeader(p.name), p.id]))

  const details: string[] = []
  const rows: { row: number; label: string; data: PropertyInsert }[] = []
  table.records.forEach(({ row: rowNumber, data: r }) => {
    const title = pick(r, ...TITLE_COLUMNS)
    if (!title) {
      details.push(`Row ${rowNumber}: title is empty`)
      return
    }
    const typeText = pick(r, 'type', 'property type', 'category', 'configuration')
    const statusText = pick(r, 'status', 'availability')
    const projectText = pick(r, 'project', 'project name')
    const projectId = projectText ? projectByName.get(normalizeHeader(projectText)) : undefined
    if (projectText && !projectId) details.push(`Row ${rowNumber} · ${title}: project "${projectText}" not found, left unlinked`)

    const num = (...keys: string[]) => {
      const v = pick(r, ...keys)
      return v ? firstNumber(v) : null
    }
    const priceText = pick(r, 'price', 'amount', 'cost', 'rate', 'value')
    // "Area" means size ("1200 sqft") in some sheets and locality ("Andheri") in others.
    const areaText = pick(r, 'area')
    const areaIsSize = /\d/.test(areaText)
    rows.push({
      row: rowNumber,
      label: title,
      data: {
        org_id: me.orgId,
        owner_id: me.id,
        title,
        property_type: typeText ? matchWord(typeText, TYPE_WORDS, 'other') : 'other',
        status: statusText ? matchWord(statusText, STATUS_WORDS, 'available') : 'available',
        address: pick(r, 'address') || null,
        city: pick(r, 'city', 'location', 'locality') || (areaIsSize ? '' : areaText) || null,
        size_sqft:
          num('size sqft', 'size', 'area sqft', 'sqft', 'carpet area', 'built up area', 'super area') ??
          (areaIsSize ? firstNumber(areaText) : null),
        bedrooms: num('bedrooms', 'beds', 'bhk', 'bedroom'),
        bathrooms: num('bathrooms', 'baths', 'bathroom'),
        price: priceText ? parseAmount(priceText) : null,
        floor: pick(r, 'floor') || null,
        notes: pick(r, 'notes', 'remarks', 'description') || null,
        project_id: projectId ?? null,
      },
    })
  })

  const { inserted, errors } = await insertWithRowErrors((batch) => supabase.from('properties').insert(batch), rows)
  const skipped = table.records.length - inserted
  return {
    tone: inserted === 0 ? 'error' : skipped > 0 || details.length > 0 ? 'warning' : 'success',
    title: `Imported ${inserted} propert${inserted === 1 ? 'y' : 'ies'} of ${table.records.length}.`,
    details: [...errors, ...details],
  }
}
