import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera, Download, Eye, FileArchive, FileText, Paperclip, Pencil, Receipt, Trash2, TriangleAlert, Wallet, X,
} from 'lucide-react'
import {
  WRONG_PIN, attachExpenseFile, deleteExpense, expenseFileUrl, fetchExpenses, receiptFileType, removeExpenseFile,
  saveExpense,
} from '../lib/api'
import { downloadBlob } from '../lib/csv'
import {
  AMIR, MISSING_FILE, buildExpensesZip, displayDate, expenseTotal, formatShekel, plainAmount, receiptFileNames,
} from '../lib/expenses'
import { usePinGate } from '../hooks/usePinGate'
import PinGate from '../components/PinGate'
import {
  BackButton, Badge, Button, Card, ConfirmDialog, ErrorBanner, Field, FullPageSpinner, Sky, inputClass,
} from '../components/ui'

/*
 * /admin/expenses - every event expense with its receipt, in one place, and
 * a one-click ZIP (CSV summary + all receipt files) to send to Amir at the
 * end. Admin PIN only: the table is closed to the anon key and the receipt
 * files sit in a private bucket that needs the PIN for every read and write.
 */

const MAX_FILE_BYTES = 20 * 1024 * 1024
const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD, local time

const EMPTY_FORM = { id: null, purchasedOn: '', vendor: '', amount: '', description: '', paidBy: '' }

export default function ExpensesView() {
  const gate = usePinGate('admin')
  if (!gate.unlocked) {
    return (
      <PinGate
        title="הוצאות וקבלות"
        subtitle="הזינו את קוד המנהל"
        checking={gate.checking}
        error={gate.error}
        onSubmit={gate.submit}
      />
    )
  }
  return <Expenses pin={gate.pin} onPinError={gate.handleError} />
}

function Expenses({ pin, onPinError }) {
  const [expenses, setExpenses] = useState(null)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(null) // null = new expense form, else the expense being edited
  const [formKey, setFormKey] = useState(0)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const formRef = useRef(null)

  const fail = useCallback((err) => {
    if (onPinError(err)) return
    // PGRST202: the API knows no such function - migration_expenses.sql has not run (or the cache is stale).
    setError(
      err?.code === 'PGRST202'
        ? new Error(
            'הוצאות וקבלות עוד לא הותקנו במסד הנתונים: יש להריץ ב-Supabase SQL Editor את supabase/migration_expenses.sql'
          )
        : err
    )
  }, [onPinError])

  const load = useCallback(async () => {
    try {
      setExpenses(await fetchExpenses(pin))
    } catch (err) {
      fail(err)
    }
  }, [pin, fail])

  useEffect(() => {
    load()
  }, [load])

  const startEdit = (expense) => {
    setEditing(expense)
    setFormKey((key) => key + 1)
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const closeForm = () => {
    setEditing(null)
    setFormKey((key) => key + 1)
  }

  const confirmDelete = async () => {
    setDeleting(true)
    try {
      const path = await deleteExpense(pin, deleteTarget.id)
      await removeExpenseFile(pin, path)
      if (editing?.id === deleteTarget.id) closeForm()
      setDeleteTarget(null)
      await load()
    } catch (err) {
      fail(err)
    } finally {
      setDeleting(false)
    }
  }

  if (!expenses) {
    return error ? (
      <Sky>
        <div className="p-6">
          <ErrorBanner error={error} />
        </div>
      </Sky>
    ) : (
      <FullPageSpinner />
    )
  }

  return (
    <Sky>
      <div className="mx-auto max-w-3xl space-y-5 p-4 pb-16 sm:p-6">
        <BackButton to="/admin" />

        <header className="rounded-3xl border-[3px] border-brand-black bg-brand-white p-4 shadow-brutal">
          <h1 className="flex items-center gap-2 text-2xl font-black">
            <Receipt className="h-6 w-6" />
            הוצאות וקבלות
          </h1>
          <p className="mt-1 text-sm font-bold text-brand-black/60">
            כל קבלות ההוצאות של האירוע במקום אחד. בסוף מורידים קובץ אחד ושולחים ל{AMIR}.
          </p>
        </header>

        <AmirBanner />
        <ErrorBanner error={error} onDismiss={() => setError(null)} />

        <Summary expenses={expenses} pin={pin} onError={fail} />

        <div ref={formRef} className="scroll-mt-4">
          <ExpenseForm
            key={formKey}
            pin={pin}
            expense={editing}
            onSaved={async () => {
              closeForm()
              await load()
            }}
            onCancel={editing ? closeForm : null}
            onError={fail}
          />
        </div>

        <ExpenseList
          expenses={expenses}
          pin={pin}
          onEdit={startEdit}
          onDelete={setDeleteTarget}
          onError={fail}
        />
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="למחוק את ההוצאה?"
        confirmLabel="כן, מחק"
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      >
        {deleteTarget && (
          <>
            {deleteTarget.vendor} · {formatShekel(deleteTarget.amount)} · {displayDate(deleteTarget.purchased_on)}
            <br />
            ההוצאה {deleteTarget.file_path ? 'וקובץ הקבלה שלה יימחקו' : 'תימחק'} לצמיתות.
          </>
        )}
      </ConfirmDialog>
    </Sky>
  )
}

function AmirBanner() {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-3xl border-[3px] border-brand-black bg-[#E11D2E] p-4 text-brand-white shadow-brutal"
    >
      <TriangleAlert className="mt-0.5 h-7 w-7 shrink-0" />
      <p className="text-lg font-black leading-snug">
        שימו לב: יש לוודא שכל קבלה / חשבונית רשומה על שם <span className="whitespace-nowrap">{AMIR}</span>
      </p>
    </div>
  )
}

/* -------------------------------- summary -------------------------------- */

function Summary({ expenses, pin, onError }) {
  const [progress, setProgress] = useState(null)
  const total = expenseTotal(expenses)
  const missing = expenses.filter((expense) => !expense.file_path).length

  const byPayer = useMemo(() => {
    const sums = new Map()
    for (const expense of expenses) {
      if (!expense.paid_by) continue
      sums.set(expense.paid_by, (sums.get(expense.paid_by) ?? 0) + Number(expense.amount))
    }
    return [...sums].sort((a, b) => b[1] - a[1])
  }, [expenses])

  const exportZip = async () => {
    setProgress({ done: 0, total: 0 })
    try {
      const { blob } = await buildExpensesZip(pin, expenses, (done, count) => setProgress({ done, total: count }))
      downloadBlob(`הוצאות-PLAYGROUND-${today()}.zip`, blob)
    } catch (err) {
      onError(err)
    } finally {
      setProgress(null)
    }
  }

  return (
    <Card className="space-y-4 bg-brand-lime">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-extrabold">
            <Wallet className="h-5 w-5" />
            סה״כ הוצאות
          </div>
          <div className="mt-1 text-4xl font-black">{formatShekel(total)}</div>
          <div className="mt-1 text-sm font-bold">
            {expenses.length} {expenses.length === 1 ? 'קבלה' : 'קבלות'}
            {missing > 0 && <span className="text-[#B00020]"> · {missing} בלי קובץ</span>}
          </div>
        </div>
        <Button onClick={exportZip} busy={Boolean(progress)} disabled={expenses.length === 0} className="py-3.5">
          <FileArchive className="h-5 w-5" />
          {progress
            ? progress.total
              ? `מוריד קבלות ${progress.done}/${progress.total}…`
              : 'מכין…'
            : 'ייצוא מרוכז לאמיר'}
        </Button>
      </div>

      {byPayer.length > 0 && (
        <div className="rounded-2xl border-2 border-brand-black bg-brand-white p-3">
          <div className="mb-1.5 text-xs font-extrabold text-brand-black/60">מי שילם מהכיס (להתחשבנות)</div>
          <ul className="flex flex-wrap gap-1.5">
            {byPayer.map(([name, sum]) => (
              <li key={name} className="rounded-lg border-2 border-brand-black bg-brand-yellow px-2.5 py-1 text-sm font-extrabold">
                {name}: {formatShekel(sum)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-xs font-bold text-brand-black/70">
        הייצוא מוריד קובץ ZIP אחד: טבלת סיכום (CSV) וכל קבצי הקבלות, בשמות כמו
        {' '}
        <bdi dir="ltr" className="whitespace-nowrap">{'2026-12-15_ספק\u200E_450NIS.pdf'}</bdi>.
        {missing > 0 && ` הוצאות בלי קובץ מסומנות בטבלה "${MISSING_FILE}".`}
      </p>
    </Card>
  )
}

/* ---------------------------------- form ---------------------------------- */

function ExpenseForm({ pin, expense, onSaved, onCancel, onError }) {
  const [form, setForm] = useState(() =>
    expense
      ? {
          id: expense.id,
          purchasedOn: expense.purchased_on,
          vendor: expense.vendor,
          amount: plainAmount(expense.amount),
          description: expense.description ?? '',
          paidBy: expense.paid_by ?? '',
        }
      : { ...EMPTY_FORM, purchasedOn: today() }
  )
  const [file, setFile] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState(null)
  const [notice, setNotice] = useState(null)
  const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }))

  const pickFile = (event) => {
    const picked = event.target.files?.[0]
    event.target.value = '' // picking the same file again still fires onChange
    if (!picked) return
    if (!receiptFileType(picked)) return setFormError('אפשר לצרף תמונה (JPG, PNG, HEIC) או PDF בלבד')
    if (picked.size > MAX_FILE_BYTES) return setFormError('הקובץ גדול מ-20MB')
    setFormError(null)
    setFile(picked)
  }

  const submit = async (event) => {
    event.preventDefault()
    setFormError(null)
    setNotice(null)
    const amount = Number(form.amount.replace(/[,\s₪]/g, ''))
    if (!form.vendor.trim()) return setFormError('נא למלא מאיפה נקנה / שם הספק')
    if (!form.purchasedOn) return setFormError('נא למלא תאריך')
    if (!Number.isFinite(amount) || amount <= 0) return setFormError('נא למלא מחיר תקין בש״ח')
    if (!confirmed) return setFormError(`יש לאשר שהקבלה רשומה על שם ${AMIR}`)

    setBusy(true)
    try {
      const saved = await saveExpense(pin, { ...form, amount, confirmed })
      if (file) {
        try {
          await attachExpenseFile(pin, saved.id, file)
        } catch (err) {
          // The details are saved; the row shows "חסר קובץ קבלה" until a file is attached.
          setNotice(`ההוצאה נשמרה, אבל העלאת הקובץ נכשלה (${err.message}). אפשר לצרף אותו שוב מהרשימה.`)
          setBusy(false)
          return
        }
      }
      await onSaved()
    } catch (err) {
      if (err.code === WRONG_PIN) onError(err)
      else setFormError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const currentFile = expense?.file_path ? expense.file_name || 'קובץ קבלה' : null

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-black">{expense ? 'עריכת הוצאה' : 'הוספת הוצאה'}</h2>
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel} className="px-3 py-2 text-xs">
              <X className="h-4 w-4" />
              ביטול
            </Button>
          )}
        </div>

        <AmirBanner />

        <Field label="מאיפה נקנה / שם הספק *">
          <input className={inputClass} value={form.vendor} onChange={set('vendor')} placeholder="למשל: רמי לוי, ACE" maxLength={120} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="תאריך *">
            <input className={inputClass} type="date" value={form.purchasedOn} onChange={set('purchasedOn')} max={today()} />
          </Field>
          <Field label="מחיר (בש״ח) *">
            <input
              className={inputClass}
              inputMode="decimal"
              value={form.amount}
              onChange={set('amount')}
              placeholder="450"
            />
          </Field>
        </div>
        <Field label="פירוט / הערות">
          <input className={inputClass} value={form.description} onChange={set('description')} placeholder="למשל: שתייה, תאורה, הגברה" maxLength={1000} />
        </Field>
        <Field label="מי שילם" hint="אם מישהו שילם מהכיס - להתחשבנות בסוף">
          <input className={inputClass} value={form.paidBy} onChange={set('paidBy')} placeholder="שם" maxLength={80} />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-extrabold">קובץ קבלה</span>
          <div className="flex flex-wrap gap-2">
            <FileButton icon={Camera} label="צילום קבלה" accept="image/*" capture="environment" onChange={pickFile} />
            <FileButton
              icon={Paperclip}
              label="בחירת קובץ / PDF"
              accept="image/*,application/pdf,.pdf,.heic,.heif"
              onChange={pickFile}
            />
          </div>
          <p className="mt-1.5 text-xs font-bold text-brand-black/60">
            {file
              ? `נבחר: ${file.name}`
              : currentFile
                ? `קובץ נוכחי: ${currentFile} (קובץ חדש יחליף אותו)`
                : 'אפשר לשמור גם בלי קובץ ולצרף אותו אחר כך.'}
          </p>
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border-[3px] border-brand-black bg-brand-yellow p-3 shadow-brutal-xs">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-brand-black"
          />
          <span className="text-sm font-extrabold">אני מאשר/ת שהקבלה רשומה על שם {AMIR}</span>
        </label>

        <ErrorBanner error={formError} onDismiss={() => setFormError(null)} />
        {notice && (
          <p className="rounded-2xl border-[3px] border-brand-black bg-brand-yellow px-4 py-3 text-sm font-extrabold">{notice}</p>
        )}

        <Button type="submit" busy={busy} disabled={!confirmed} className="w-full py-3.5">
          <Receipt className="h-5 w-5" />
          {expense ? 'שמירת שינויים' : 'שמירת הוצאה'}
        </Button>
      </form>
    </Card>
  )
}

function FileButton({ icon: Icon, label, accept, capture, onChange }) {
  return (
    <label
      className="inline-flex cursor-pointer items-center gap-2 rounded-2xl border-2 border-brand-black bg-brand-white px-4 py-2.5
        text-sm font-extrabold shadow-brutal-xs transition-all active:translate-x-[2px] active:translate-y-[2px]"
    >
      <Icon className="h-4 w-4" />
      {label}
      <input type="file" accept={accept} capture={capture} onChange={onChange} className="sr-only" />
    </label>
  )
}

/* ---------------------------------- list ---------------------------------- */

function ExpenseList({ expenses, pin, onEdit, onDelete, onError }) {
  const fileNames = useMemo(() => receiptFileNames(expenses), [expenses])

  const open = async (expense, download) => {
    // Opened before the await: Safari only allows a new tab straight from the tap.
    const tab = download ? null : window.open('', '_blank')
    try {
      const url = await expenseFileUrl(pin, expense.file_path, download ? fileNames.get(expense.id) : undefined)
      if (tab) tab.location.href = url
      else window.location.href = url // an attachment: the page stays put
    } catch (err) {
      tab?.close()
      onError(err)
    }
  }

  if (expenses.length === 0) {
    return <Card className="text-center text-sm font-extrabold text-brand-black/60">עוד אין הוצאות. הוסיפו את הראשונה למעלה.</Card>
  }

  return (
    <section className="space-y-3">
      <h2 className="text-lg font-black text-brand-white drop-shadow-[2px_2px_0_#000]">כל ההוצאות ({expenses.length})</h2>
      {expenses.map((expense) => (
        <Card key={expense.id} className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-lg font-black leading-tight">{expense.vendor}</div>
              <div className="mt-0.5 text-sm font-bold text-brand-black/60">
                {displayDate(expense.purchased_on)}
                {expense.paid_by && ` · שילם/ה: ${expense.paid_by}`}
              </div>
              {expense.description && <div className="mt-1 text-sm font-bold">{expense.description}</div>}
            </div>
            <div className="shrink-0 text-2xl font-black">{formatShekel(expense.amount)}</div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {expense.file_path ? (
              <>
                <Button variant="ghost" onClick={() => open(expense, false)} className="px-3 py-2 text-xs">
                  <Eye className="h-4 w-4" />
                  צפייה
                </Button>
                <Button variant="ghost" onClick={() => open(expense, true)} className="px-3 py-2 text-xs">
                  <Download className="h-4 w-4" />
                  הורדה
                </Button>
                <span className="inline-flex min-w-0 items-center gap-1 text-xs font-bold text-brand-black/50">
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{expense.file_name}</span>
                </span>
              </>
            ) : (
              <>
                <Badge tone="coral">{MISSING_FILE}</Badge>
                <Button variant="warning" onClick={() => onEdit(expense)} className="px-3 py-2 text-xs">
                  <Paperclip className="h-4 w-4" />
                  צירוף קובץ
                </Button>
              </>
            )}
            <span className="ms-auto flex gap-2">
              <Button variant="ghost" onClick={() => onEdit(expense)} aria-label="עריכה" className="px-3 py-2 text-xs">
                <Pencil className="h-4 w-4" />
                עריכה
              </Button>
              <Button variant="danger" onClick={() => onDelete(expense)} aria-label="מחיקה" className="px-3 py-2 text-xs">
                <Trash2 className="h-4 w-4" />
              </Button>
            </span>
          </div>
        </Card>
      ))}
    </section>
  )
}
