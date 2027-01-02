/** CSV export. Text cells are neutralised so a spreadsheet cannot read them as formulas. */

const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function csvCell(value: string | number) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  let text = String(value ?? '')
  if (FORMULA_PREFIX.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(headers: string[], rows: (string | number)[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

export function roundCents(value: number) {
  return Math.round(value * 100) / 100
}
