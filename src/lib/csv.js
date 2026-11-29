const escapeCell = (value) => {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** CSV text with a UTF-8 BOM, so Excel renders Hebrew correctly. */
export const toCsv = (headers, rows) =>
  '﻿' + [headers, ...rows].map((row) => row.map(escapeCell).join(',')).join('\r\n') + '\r\n'

/** Saves a Blob in the browser's downloads under `filename`. */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  // Revoked later: Safari can still be reading the blob when click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function downloadCsv(filename, headers, rows) {
  downloadBlob(filename, new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8;' }))
}
