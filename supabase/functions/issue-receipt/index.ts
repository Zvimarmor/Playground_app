/*
 * issue-receipt - issues the SUMIT receipt (קבלה) for a paid order and sends
 * its link to the buyer's phone.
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
 * Delivery: WhatsApp (Meta Cloud API template) when configured, otherwise or
 * on failure an SMS through SUMIT. When the buyer left an email, SUMIT also
 * emails the receipt as part of creating it.
 *
 * Secrets (supabase secrets set ...):
 *   SUMIT_COMPANY_ID, SUMIT_API_KEY          required
 *   SUMIT_SMS_SENDER                          optional verified sender number/name
 *   SUMIT_DRAFT=true                          optional: create drafts, for testing
 *   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID  optional; both needed for WhatsApp
 *   WHATSAPP_TEMPLATE                         approved template name (default "receipt_link")
 *   WHATSAPP_TEMPLATE_LANG                    template language (default "he")
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUMIT_API = 'https://api.sumit.co.il'
const RECEIPT = 2 // SUMIT Accounting_Typed_DocumentType.Receipt
const PAYMENT_DIGITAL = 6 // SUMIT Accounting_Typed_DocumentPaymentType.Digital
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
}

type Receipt = {
  order_id: string
  status: 'issuing' | 'issued' | 'failed' | 'manual'
  first_claimed_at: string
  sumit_document_id: number | null
  document_number: number | null
  download_url: string | null
  delivery_status: 'pending' | 'sent' | 'failed'
}

type Claim =
  | { action: 'busy'; receipt: Receipt }
  | { action: 'done'; receipt: Receipt }
  | { action: 'issue'; lookup: boolean; order: Order; receipt: Receipt; event_name: string }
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
    const { pin, orderId, redeliver } = await req.json().catch(() => ({}))
    if (typeof pin !== 'string' || typeof orderId !== 'string') throw new HttpError(400, 'בקשה לא תקינה')
    if (!env('SUMIT_COMPANY_ID') || !env('SUMIT_API_KEY')) {
      throw new HttpError(500, 'SUMIT לא הוגדר בשרת (SUMIT_COMPANY_ID / SUMIT_API_KEY)')
    }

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

    let receipt = claim.receipt
    if (claim.action === 'issue') {
      receipt = await issue(claim.order, claim.event_name, claim.lookup, receipt)
    }
    receipt = await deliver(claim.order, claim.event_name, receipt)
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
    return await update(order.id, {
      status: 'issued',
      sumit_document_id: doc.DocumentID,
      document_number: doc.DocumentNumber ?? null,
      download_url: doc.DocumentDownloadURL ?? null,
      email_status: order.buyer_email && !existing ? 'queued' : undefined,
      error: null,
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
    Payments: [
      {
        Amount: amount,
        Type: PAYMENT_DIGITAL,
        Details_Digital: { Type: 'PayBox', Description: 'תשלום באפליקציית PayBox' },
      },
    ],
  })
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

/* -------------------------------- delivery --------------------------------- */

async function deliver(order: Order, eventName: string, receipt: Receipt): Promise<Receipt> {
  if (!receipt.download_url) {
    return update(order.id, { delivery_status: 'failed', delivery_error: 'אין קישור לקבלה' })
  }
  const text = messageText(order, eventName, receipt)
  const errors: string[] = []

  if (env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID')) {
    try {
      await sendWhatsApp(order, receipt)
      return update(order.id, sent('whatsapp'))
    } catch (err) {
      errors.push(`WhatsApp: ${message(err)}`)
    }
  }

  try {
    await sumit('/sms/sms/send/', {
      Recipient: localPhone(order.buyer_phone),
      Text: escapeHtml(text),
      Sender: env('SUMIT_SMS_SENDER') ?? null,
    })
    return update(order.id, sent('sms'))
  } catch (err) {
    errors.push(`SMS: ${message(err)}`)
  }

  return update(order.id, { delivery_status: 'failed', delivery_channel: null, delivery_error: errors.join(' | ') })
}

const sent = (channel: 'whatsapp' | 'sms') => ({
  delivery_status: 'sent',
  delivery_channel: channel,
  delivery_error: null,
  delivered_at: new Date().toISOString(),
})

function messageText(order: Order, eventName: string, receipt: Receipt) {
  const firstName = order.buyer_name.trim().split(/\s+/)[0]
  const number = receipt.document_number ? ` מס' ${receipt.document_number}` : ''
  return `היי ${firstName}, תודה שקנית כרטיס ל-${eventName}! הקבלה שלך${number}: ${receipt.download_url}`
}

/**
 * A business-initiated WhatsApp message must use a template approved in Meta
 * Business Manager. Expected body: {{1}} = first name, {{2}} = receipt link.
 */
async function sendWhatsApp(order: Order, receipt: Receipt) {
  const to = internationalPhone(order.buyer_phone)
  if (!to) throw new Error('מספר טלפון לא תקין לוואטסאפ')
  const res = await fetchWithTimeout(
    `https://graph.facebook.com/v21.0/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: env('WHATSAPP_TEMPLATE') ?? 'receipt_link',
          language: { code: env('WHATSAPP_TEMPLATE_LANG') ?? 'he' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: order.buyer_name.trim().split(/\s+/)[0] },
                { type: 'text', text: receipt.download_url },
              ],
            },
          ],
        },
      }),
    },
  )
  const body = await res.json().catch(() => ({}))
  if (!res.ok || !body?.messages?.length) {
    throw new Error(body?.error?.message ?? `HTTP ${res.status}`)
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

/** 0521234567 for an Israeli number (SUMIT SMS takes local numbers), else as typed. */
function localPhone(value: string) {
  let digits = digitsOnly(value)
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('972')) digits = `0${digits.slice(3)}`
  return digits.startsWith('0') ? digits : value.trim()
}

/** 972521234567 for WhatsApp; null when the number cannot be placed. */
function internationalPhone(value: string) {
  let digits = digitsOnly(value)
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('0')) digits = `972${digits.slice(1)}`
  return digits.length >= 11 && digits.length <= 15 ? digits : null
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
