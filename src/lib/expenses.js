/*
 * The "export all for Amir" bundle: one ZIP with a Hebrew CSV summary and
 * every receipt file, each named by date, vendor and amount
 * (2026-12-15_ספק_450NIS.pdf) so the CSV and the files match up at a glance.
 */
import { downloadExpenseFile, receiptExtension } from './api'
import { toCsv } from './csv'

export const AMIR = 'אמיר כהן-אליסף'

export const MISSING_FILE = 'חסר קובץ קבלה'

export const expenseTotal = (expenses) =>
  Math.round(expenses.reduce((sum, expense) => sum + Number(expense.amount), 0) * 100) / 100

/** 450 -> "450", 450.5 -> "450.50" */
export const plainAmount = (value) => {
  const amount = Number(value)
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

const shekelWhole = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 0 })
const shekelCents = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', minimumFractionDigits: 2 })

/** ₪450 / ₪549.90 - agorot only when there are any, and then always two digits. */
export const formatShekel = (value) => {
  const amount = Number(value) || 0
  return (Number.isInteger(amount) ? shekelWhole : shekelCents).format(amount)
}

/** 2026-12-15 -> 15.12.2026 */
export const displayDate = (iso) => (iso ? iso.split('-').reverse().join('.') : '')

/** A vendor name made safe for a file name on Windows, macOS and in a ZIP. */
const safePart = (text) =>
  (text || '')
    // Control characters and the characters Windows forbids in file names.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 40) || 'ספק'

/**
 * `date_vendor_amountNIS.ext` for every expense that has a file, made unique
 * with _2, _3... when two expenses would get the same name.
 *
 * @returns {Map<string, string>} expense id -> file name
 */
export function receiptFileNames(expenses) {
  const names = new Map()
  const taken = new Set()
  for (const expense of [...expenses].sort((a, b) => a.purchased_on.localeCompare(b.purchased_on))) {
    if (!expense.file_path) continue
    const stem = `${expense.purchased_on}_${safePart(expense.vendor)}_${plainAmount(expense.amount)}NIS`
    const ext = receiptExtension(expense.file_type)
    let name = `${stem}.${ext}`
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem}_${n}.${ext}`
    taken.add(name.toLowerCase())
    names.set(expense.id, name)
  }
  return names
}

/** The summary sheet: one row per expense (oldest first) and a total row. */
export function expensesCsv(expenses, fileNames) {
  const rows = [...expenses]
    .sort((a, b) => a.purchased_on.localeCompare(b.purchased_on))
    .map((expense) => [
      displayDate(expense.purchased_on),
      expense.vendor,
      plainAmount(expense.amount),
      expense.description ?? '',
      expense.paid_by ?? '',
      fileNames.get(expense.id) ?? MISSING_FILE,
    ])
  rows.push(['', 'סה״כ', plainAmount(expenseTotal(expenses)), `${expenses.length} הוצאות`, '', ''])
  return toCsv(['תאריך', 'ספק / מאיפה נקנה', 'סכום (₪)', 'פירוט / הערות', 'מי שילם', 'קובץ קבלה'], rows)
}

/**
 * Downloads every receipt file and zips them with the CSV. Receipts are
 * already compressed (JPEG / PDF), so they are stored, not deflated again.
 *
 * @param {(done: number, total: number) => void} onProgress
 * @returns {Promise<{ blob: Blob, missing: number }>}
 */
export async function buildExpensesZip(pin, expenses, onProgress) {
  const { zip } = await import('fflate')
  const fileNames = receiptFileNames(expenses)
  const withFiles = expenses.filter((expense) => fileNames.has(expense.id))
  const encoder = new TextEncoder()

  const entries = { 'סיכום-הוצאות.csv': [encoder.encode(expensesCsv(expenses, fileNames)), { level: 6 }] }
  let done = 0
  onProgress?.(0, withFiles.length)
  // A few at a time: fast on a good connection, gentle on a phone.
  const queue = [...withFiles]
  const worker = async () => {
    for (let expense = queue.shift(); expense; expense = queue.shift()) {
      const blob = await downloadExpenseFile(pin, expense.file_path)
      entries[`קבלות/${fileNames.get(expense.id)}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }]
      onProgress?.(++done, withFiles.length)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))

  const data = await new Promise((resolve, reject) =>
    zip(entries, (err, out) => (err ? reject(err) : resolve(out)))
  )
  return { blob: new Blob([data], { type: 'application/zip' }), missing: expenses.length - withFiles.length }
}
