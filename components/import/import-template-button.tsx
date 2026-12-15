'use client'

import { FileDown } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Blank import sheets with the column names each importer reads. Phone
 * numbers can be typed as 9876543210 or +91 98765 43210; save as Excel
 * (.xlsx) or CSV.
 */
const TEMPLATES = {
  leads: {
    file: 'leads-import-template.csv',
    columns: ['Name', 'Phone', 'Email', 'Source', 'Budget', 'Requirement', 'City', 'Category', 'Notes', 'Reference', 'Reference Phone', 'Channel Partner', 'CP Phone', 'CP Firm', 'Tags'],
  },
  members: {
    file: 'members-import-template.csv',
    columns: ['Name', 'Phone', 'Email', 'City', 'Address', 'Reference', 'Reference Number', 'Notes'],
  },
  properties: {
    file: 'properties-import-template.csv',
    columns: ['Title', 'Type', 'Status', 'Project', 'Address', 'City', 'Size Sqft', 'Bedrooms', 'Bathrooms', 'Price', 'Floor', 'Notes'],
  },
} as const

export type ImportTemplate = keyof typeof TEMPLATES

function download({ file, columns }: (typeof TEMPLATES)[ImportTemplate]) {
  // BOM so Excel opens it as UTF-8.
  const csv = '﻿' + columns.join(',') + '\r\n'
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = file
  a.click()
  URL.revokeObjectURL(url)
}

export function ImportTemplateButton({ template }: { template: ImportTemplate }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      title="Download a blank sheet with the columns the import reads"
      onClick={() => download(TEMPLATES[template])}
    >
      <FileDown data-icon="inline-start" />
      Template
    </Button>
  )
}
