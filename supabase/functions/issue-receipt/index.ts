/*
 * issue-receipt - issues the SUMIT receipt (קבלה) for a paid order and has
 * SUMIT email it to the buyer.
 *
 *   POST { pin, orderId, redeliver? }  ->  { receipt }
 *
 * Called by /admin right after "אשר תשלום", and again by its retry button.
 * The admin PIN is checked by receipt_claim() in the database, which is also
 * what makes this idempotent: under a lock on the order it hands out at most
 * one "issue" at a time, and once a receipt is recorded it only ever allows
 * re-delivery. SUMIT itself does not deduplicate (ExternalReference is not a
 * key), so a retry after an attempt that may have reached SUMIT first looks
 * the receipt up there by the order id it was tagged with, and creates one
 * only if none is found. No receipt is ever created without that lookup
 * succeeding.
 *
 * Delivery is email only, and free: SUMIT emails the receipt as part of
 * creating it (Details.SendByEmail). Nothing here sends SMS or calls a
 * WhatsApp API - /admin has a WhatsApp button that opens a chat with the
 * link typed in, for the admin to send by hand. An order with no email (only
 * ones placed before email became required) is marked delivery 'manual'.
 * "Send again" re-sends the email through SUMIT's document send.
 *
 *   POST { pin, orderId, kind: 'credit', redeliver? }  ->  { receipt }
 *
 * Credit (קבלת זיכוי): called by /admin right after it cancels a paid order
 * whose receipt was issued. credit_claim() in the database plays the part
 * receipt_claim() plays for receipts - only orders it marked as due when they
 * were cancelled, and at most one attempt at a time. SUMIT's documents/cancel
 * creates the cancellation document for the original receipt; it is then
 * emailed to the buyer. It does not refund the PayBox payment.
 *
 * Secrets (supabase secrets set ...):
 *   SUMIT_COMPANY_ID, SUMIT_API_KEY   required
 *   SUMIT_DRAFT=true                   optional: create drafts, for testing
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUMIT_API = 'https://api.sumit.co.il'
const RECEIPT = 2 // SUMIT Accounting_Typed_DocumentType.Receipt
const CREDIT_RECEIPT = 7 // SUMIT Accounting_Typed_DocumentType.CreditReceipt
const PAYMENT_CASH = 2 // SUMIT Accounting_Typed_DocumentPaymentType.Cash
const PAYMENT_BANK_TRANSFER = 3 // .BankTransfer
const PAYMENT_DIGITAL = 6 // .Digital
const HEBREW = 0
const TIMEOUT_MS = 30_000

const env = (name: string) => Deno.env.get(name)?.trim() || undefined

const db = createClient(env('SUPABASE_URL')!, env('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

type Order = {
  id: string
  buyer_name: string
  buyer_phone: string
  buyer_id_number: string | null
  buyer_email: string | null
  ticket_type: 'single' | 'quad'
  tickets_count: number
  total_amount: number
  // How a "שולם ידנית" order was paid; null on public orders (PayBox).
  payment_method: 'paybox' | 'bit' | 'cash' | 'transfer' | null
}

type Receipt = {
  order_id: string
  status: 'issuing' | 'issued' | 'failed' | 'manual'
  first_claimed_at: string
  sumit_document_id: number | null
  document_number: number | null
  download_url: string | null
  delivery_status: 'pending' | 'sent' | 'failed' | 'manual'
  credit_status: 'pending' | 'issuing' | 'issued' | 'failed' | 'manual' | 'none' | null
  credit_first_claimed_at: string | null
  credit_document_id: number | null
}

type Claim =
  | { action: 'busy'; receipt: Receipt }
  | { action: 'done'; receipt: Receipt }
  | { action: 'issue'; lookup: boolean; order: Order; receipt: Receipt; event_name: string }
  | { action: 'deliver'; order: Order; receipt: Receipt; event_name: string }

type CreditClaim =
  | { action: 'busy'; receipt: Receipt }
  | { action: 'done'; receipt: Receipt }
  | { action: 'credit'; lookup: boolean; order: Order; receipt: Receipt; event_name: string }
  | { action: 'deliver'; order: Order; receipt: Receipt; event_name: string }

class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message)
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  try {
    const { pin, orderId, redeliver, kind } = await req.json().catch(() => ({}))
    if (typeof pin !== 'string' || typeof orderId !== 'string') throw new HttpError(400, 'בקשה לא תקינה')
    if (!env('SUMIT_COMPANY_ID') || !env('SUMIT_API_KEY')) {
      throw new HttpError(500, 'SUMIT לא הוגדר בשרת (SUMIT_COMPANY_ID / SUMIT_API_KEY)')
    }
    if (kind === 'credit') return json({ receipt: await handleCredit(pin, orderId, redeliver === true) })

    const { data, error } = await db.rpc('receipt_claim', {
      p_pin: pin,
      p_order_id: orderId,
      p_redeliver: redeliver === true,
    })
    if (error) {
      // 28000 is a wrong PIN - the page drops back to its PIN screen on it.
      throw new HttpError(error.code === '28000' ? 401 : 400, error.message, error.code)
    }
    const claim = data as Claim

    if (claim.action === 'busy') throw new HttpError(409, 'הקבלה כבר בהפקה - נסו שוב בעוד רגע')
    if (claim.action === 'done') return json({ receipt: claim.receipt })

    const receipt =
      claim.action === 'issue'
        ? await issue(claim.order, claim.event_name, claim.lookup, claim.receipt)
        : await resend(claim.order, claim.receipt)
    return json({ receipt })
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, code: err.code }, err.status)
    console.error(err)
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})

/* --------------------------------- issuing --------------------------------- */

async function issue(order: Order, eventName: string, lookup: boolean, claimed: Receipt): Promise<Receipt> {
  try {
    const existing = lookup ? await findReceipt(order.id, claimed.first_claimed_at) : null
    const doc = existing ?? (await createReceipt(order, eventName))
    // SendByEmail queued the email as part of creating the document - also
    // when the document is one an earlier, lost attempt created.
    return await update(order.id, {
      status: 'issued',
      sumit_document_id: doc.DocumentID,
      document_number: doc.DocumentNumber ?? null,
      download_url: doc.DocumentDownloadURL ?? null,
      error: null,
      ...(order.buyer_email ? emailed() : noEmail),
    })
  } catch (err) {
    // The receipt may or may not exist in SUMIT now; the next attempt looks.
    await update(order.id, { status: 'failed', error: message(err) })
    throw new HttpError(502, `הפקת הקבלה נכשלה: ${message(err)}`)
  }
}

type SumitDocument = {
  DocumentID: number
  DocumentNumber?: number | null
  DocumentDownloadURL?: string | null
  ExternalReference?: string | null
}

type SumitListDocument = SumitDocument & {
  Description?: string | null
  CustomerName?: string | null
  DocumentValue?: number | null
}

async function createReceipt(order: Order, eventName: string): Promise<SumitDocument> {
  const amount = Number(order.total_amount)
  const tickets = order.tickets_count === 1 ? 'כרטיס אחד' : `${order.tickets_count} כרטיסים`
  return await sumit<SumitDocument>('/accounting/documents/create/', {
    Details: {
      Type: RECEIPT,
      IsDraft: env('SUMIT_DRAFT') === 'true' ? true : null,
      Language: HEBREW,
      Customer: {
        Name: order.buyer_name,
        Phone: localPhone(order.buyer_phone),
        EmailAddress: order.buyer_email,
        CompanyNumber: order.buyer_id_number, // ת"ז of a private buyer
      },
      Description: `${eventName} - ${tickets}`,
      // Lets a retry find this receipt again. Not a uniqueness key in SUMIT.
      ExternalReference: order.id,
      SendByEmail: order.buyer_email
        ? { EmailAddress: order.buyer_email, Original: true, SendAsPaymentRequest: false }
        : null,
    },
    Payments: [{ Amount: amount, ...paymentLine(order.payment_method) }],
  })
}

/** The receipt's payment line: PayBox for site orders, else how it was paid by hand. */
function paymentLine(method: Order['payment_method']) {
  switch (method) {
    case 'cash':
      return { Type: PAYMENT_CASH, Details_Cash: {} }
    case 'transfer':
      return { Type: PAYMENT_BANK_TRANSFER, Details_BankTransfer: {} }
    case 'bit':
      return { Type: PAYMENT_DIGITAL, Details_Digital: { Type: 'Bit', Description: 'תשלום בביט' } }
    default:
      return { Type: PAYMENT_DIGITAL, Details_Digital: { Type: 'PayBox', Description: 'תשלום באפליקציית PayBox' } }
  }
}

/** A receipt already made for this order, from an attempt whose outcome was lost. */
async function findReceipt(orderId: string, since: string): Promise<SumitDocument | null> {
  const from = new Date(new Date(since).getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10)
  for (let start = 0; start < 10_000; start += 1000) {
    const page = await sumit<{ Documents: SumitDocument[] | null; HasNextPage: boolean }>(
      '/accounting/documents/list/',
      {
        DocumentTypes: [RECEIPT],
        DateFrom: from,
        IncludeDrafts: env('SUMIT_DRAFT') === 'true',
        Paging: { StartIndex: start, PageSize: 1000 },
      },
    )
    const hit = (page.Documents ?? []).find((doc) => doc.ExternalReference === orderId)
    if (hit) return hit
    if (!page.HasNextPage) return null
  }
  throw new Error('חיפוש קבלה קיימת ב-SUMIT לא הסתיים')
}

/* --------------------------------- credits --------------------------------- */

async function handleCredit(pin: string, orderId: string, redeliver: boolean): Promise<Receipt> {
  const { data, error } = await db.rpc('credit_claim', { p_pin: pin, p_order_id: orderId, p_redeliver: redeliver })
  if (error) throw new HttpError(error.code === '28000' ? 401 : 400, error.message, error.code)
  const claim = data as CreditClaim
  if (claim.action === 'busy') throw new HttpError(409, 'הזיכוי כבר בהפקה - נסו שוב בעוד רגע')
  if (claim.action === 'done') return claim.receipt
  if (claim.action === 'deliver') return await sendCredit(claim.order, claim.receipt.credit_document_id!)
  return await issueCredit(claim.order, claim.event_name, claim.lookup, claim.receipt)
}

async function issueCredit(order: Order, eventName: string, lookup: boolean, receipt: Receipt): Promise<Receipt> {
  try {
    // The receipt to cancel. An order whose receipt attempt failed or got
    // stuck may still have one in SUMIT - look; nothing there, nothing to credit.
    let originalId = receipt.status === 'issued' ? receipt.sumit_document_id : null
    if (!originalId) {
      const found = await findReceipt(order.id, receipt.first_claimed_at)
      if (!found) return await update(order.id, { credit_status: 'none', credit_error: null })
      await update(order.id, {
        status: 'issued',
        sumit_document_id: found.DocumentID,
        document_number: found.DocumentNumber ?? null,
        download_url: found.DocumentDownloadURL ?? null,
        error: null,
      })
      originalId = found.DocumentID
    }

    const existing = lookup ? await findCredit(order, receipt.credit_first_claimed_at ?? new Date().toISOString()) : null
    const doc =
      existing ??
      (await sumit<SumitDocument>('/accounting/documents/cancel/', {
        DocumentID: originalId,
        Description: `ביטול כרטיס ל-${eventName} (הזמנה ${shortRef(order.id)})`,
      }))
    await update(order.id, {
      credit_status: 'issued',
      credit_document_id: doc.DocumentID,
      credit_document_number: doc.DocumentNumber ?? null,
      credit_download_url: doc.DocumentDownloadURL ?? null,
      credit_error: null,
    })
    return await sendCredit(order, doc.DocumentID)
  } catch (err) {
    await update(order.id, { credit_status: 'failed', credit_error: message(err) })
    throw new HttpError(502, `הפקת הזיכוי נכשלה: ${message(err)}`)
  }
}

const shortRef = (orderId: string) => orderId.slice(0, 8)

/**
 * A credit an earlier attempt already made, whose outcome was lost. SUMIT's
 * cancellation document has no ExternalReference of its own, so it is
 * matched by the order's short ref in its description, or else by buyer name
 * and amount.
 */
async function findCredit(order: Order, since: string): Promise<SumitDocument | null> {
  const from = new Date(new Date(since).getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10)
  const amount = Math.abs(Number(order.total_amount))
  const matches: SumitDocument[] = []
  for (let start = 0; start < 10_000; start += 1000) {
    const page = await sumit<{ Documents: SumitListDocument[] | null; HasNextPage: boolean }>(
      '/accounting/documents/list/',
      { DocumentTypes: [CREDIT_RECEIPT], DateFrom: from, Paging: { StartIndex: start, PageSize: 1000 } },
    )
    for (const doc of page.Documents ?? []) {
      if (doc.ExternalReference === order.id || doc.Description?.includes(shortRef(order.id))) return doc
      if (doc.CustomerName?.trim() === order.buyer_name.trim() && Math.abs(Number(doc.DocumentValue)) === amount) {
        matches.push(doc)
      }
    }
    if (!page.HasNextPage) break
  }
  if (matches.length > 1) {
    throw new Error('נמצאו כמה זיכויים אפשריים ב-SUMIT ללקוח הזה - בדקו שם וסמנו "הופק ידנית"')
  }
  return matches[0] ?? null
}

/** Emails the credit receipt to the buyer. Never SMS. */
async function sendCredit(order: Order, documentId: number): Promise<Receipt> {
  if (!order.buyer_email) return update(order.id, { credit_delivery_status: 'manual', credit_delivery_error: null })
  try {
    await sumit('/accounting/documents/send/', { EntityID: documentId, EmailAddress: order.buyer_email, Original: true })
    return update(order.id, {
      credit_delivery_status: 'sent',
      credit_delivery_error: null,
      credit_delivered_at: new Date().toISOString(),
    })
  } catch (err) {
    return update(order.id, { credit_delivery_status: 'failed', credit_delivery_error: `מייל: ${message(err)}` })
  }
}

/* -------------------------------- delivery --------------------------------- */

const emailed = () => ({
  delivery_status: 'sent',
  delivery_channel: 'email',
  delivery_error: null,
  delivered_at: new Date().toISOString(),
  email_status: 'queued',
})

/** No email on file: the admin sends the link by WhatsApp from /admin. */
const noEmail = { delivery_status: 'manual', delivery_channel: null, delivery_error: null }

/** "Send again": SUMIT emails the existing receipt once more. Never SMS. */
async function resend(order: Order, receipt: Receipt): Promise<Receipt> {
  if (!order.buyer_email) return update(order.id, noEmail)
  try {
    await sumit('/accounting/documents/send/', {
      EntityID: receipt.sumit_document_id,
      EmailAddress: order.buyer_email,
      Original: false, // the original went out with the first email
    })
    return update(order.id, emailed())
  } catch (err) {
    return update(order.id, { delivery_status: 'failed', delivery_channel: 'email', delivery_error: `מייל: ${message(err)}` })
  }
}

/* --------------------------------- helpers --------------------------------- */

async function sumit<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const res = await fetchWithTimeout(`${SUMIT_API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      Credentials: { CompanyID: Number(env('SUMIT_COMPANY_ID')), APIKey: env('SUMIT_API_KEY') },
      ...payload,
    }),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body) throw new Error(`SUMIT HTTP ${res.status}`)
  if (body.Status !== 0) {
    throw new Error(body.UserErrorMessage || body.TechnicalErrorDetails || `SUMIT status ${body.Status}`)
  }
  return body.Data as T
}

async function fetchWithTimeout(url: string, init: RequestInit) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function update(orderId: string, fields: Record<string, unknown>): Promise<Receipt> {
  const clean = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
  const { data, error } = await db
    .from('receipts')
    .update({ ...clean, updated_at: new Date().toISOString() })
    .eq('order_id', orderId)
    .select()
    .single()
  if (error) throw new Error(`receipts update failed: ${error.message}`)
  return data as Receipt
}

const digitsOnly = (value: string) => value.replace(/\D/g, '')

/** 0521234567 for an Israeli number (how it is stored on the SUMIT customer), else as typed. */
function localPhone(value: string) {
  let digits = digitsOnly(value)
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('972')) digits = `0${digits.slice(3)}`
  return digits.startsWith('0') ? digits : value.trim()
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
