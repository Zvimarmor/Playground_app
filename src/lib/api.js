import { photoUploader, supabase } from './supabase'

/** errcode the staff functions raise for a wrong or changed PIN. */
export const WRONG_PIN = '28000'

const unwrap = ({ data, error }) => {
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
  return data
}

export const fetchConfig = async () =>
  unwrap(
    await supabase
      .from('events_config_public')
      .select('*')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
  )

export const fetchTiers = async () =>
  unwrap(await supabase.from('tiers').select('*').order('sort_order', { ascending: true }))

/**
 * Public tickets sold in each round, as { [round name]: count } - excludes
 * cancelled orders and staff/helper tickets. Counts only, nothing personal.
 */
export const fetchTierSales = async () => {
  const rows = unwrap(await supabase.rpc('tier_sales')) ?? []
  return Object.fromEntries(rows.map((row) => [row.tier_name, row.sold]))
}

/**
 * Tickets that count toward the sales cap: site orders and "שולם ידנית" (not
 * helpers, not cancelled). A number only.
 */
export const fetchSoldCount = async () => unwrap(await supabase.rpc('sold_count'))

/**
 * Joins the waitlist (sales paused), or updates the entry for the same phone
 * and keeps its place. @returns {Promise<{position: number, tickets: number, updated: boolean}>}
 */
export const joinWaitlist = async ({ name, phone, email, tickets }) =>
  unwrap(await supabase.rpc('join_waitlist', { p_name: name, p_phone: phone, p_email: email, p_tickets: tickets }))

/**
 * "נמכר" in the waitlist: a "שולם ידנית" order for the entry (counted, with a
 * ticket per person) and the entry marked sold, in one go. The receipt is
 * issued after, like any paid order. @returns {Promise<object>} the order
 */
export async function sellFromWaitlist(pin, id, { tickets, amount, paymentMethod, email, idNumber, guestNames = [] }) {
  const { order } = unwrap(
    await supabase.rpc('admin_sell_from_waitlist', {
      p_pin: pin,
      p_id: id,
      p_tickets: tickets,
      p_amount: amount,
      p_payment_method: paymentMethod,
      p_buyer_email: email || null,
      p_buyer_id_number: idNumber || null,
      p_guest_names: guestNames,
    })
  )
  return order
}

/**
 * A personal offer link for a waitlist entry, valid for `hours`. Any older
 * link of theirs stops working. @returns {Promise<object>} the entry, with offer_token
 */
export const offerWaitlist = async (pin, id, hours) =>
  unwrap(await supabase.rpc('admin_offer_waitlist', { p_pin: pin, p_id: id, p_hours: hours }))

/**
 * What an offer link shows. state: 'open' | 'expired' | 'used' | 'invalid';
 * when open also name, email, tickets (the most they may order), expires_at
 * and quote {tier_name, price_small, price_group, group_from, max_tickets}.
 */
export const fetchWaitlistOffer = async (token) => unwrap(await supabase.rpc('get_waitlist_offer', { p_token: token }))

/** Orders through an offer link: a pending site order, paid in PayBox. */
export async function claimWaitlistOffer(token, { tickets, buyerName, buyerIdNumber, buyerEmail, guestNames, guestPhones }) {
  const { order, tier_name: tierName } = unwrap(
    await supabase.rpc('claim_waitlist_offer', {
      p_token: token,
      p_tickets: tickets,
      p_buyer_name: buyerName,
      p_buyer_id_number: buyerIdNumber,
      p_buyer_email: buyerEmail,
      p_guest_names: guestNames,
      p_guest_phones: guestPhones,
    })
  )
  return { order, tierName }
}

/** The whole waitlist for /admin, in the order people joined. */
export const fetchWaitlist = async (pin) => unwrap(await supabase.rpc('admin_waitlist', { p_pin: pin }))

/** 'waiting' | 'contacted' | 'sold' | 'removed' */
export const setWaitlistStatus = async (pin, id, status) =>
  unwrap(await supabase.rpc('admin_set_waitlist_status', { p_pin: pin, p_id: id, p_status: status }))

export const verifyPin = async (pin) => unwrap(await supabase.rpc('verify_pin', { p_pin: pin })) // 'admin' | 'helper' | null

/*
 * orders and tickets are not readable or writable with the anon key. Every
 * call below goes through a SECURITY DEFINER function in schema.sql, and the
 * staff ones take the PIN, which the database checks on every call.
 */

export const fetchOrdersWithTickets = async (pin) =>
  unwrap(await supabase.rpc('admin_orders', { p_pin: pin }))

export const fetchPaidTickets = async (pin) =>
  unwrap(await supabase.rpc('door_tickets', { p_pin: pin }))

export const setOrderStatus = async (pin, orderId, status) =>
  unwrap(await supabase.rpc('set_order_status', { p_pin: pin, p_order_id: orderId, p_status: status }))

export const setCheckIn = async (pin, ticketId, checkedIn) =>
  unwrap(
    await supabase.rpc('set_check_in', { p_pin: pin, p_ticket_id: ticketId, p_checked_in: checkedIn })
  )

/**
 * "שולם ידנית" from /admin: someone who paid outside the site. Counted like a
 * public order (in the 220 and the money) and gets a receipt; `amount` is any
 * sum they paid, `paymentMethod` one of paybox / bit / cash / transfer. Email
 * and ID number are optional here.
 */
export async function createPaidOrder({
  buyerName, buyerPhone, buyerIdNumber, buyerEmail, ticketType, guestNames = [], guestPhones = [], amount, paymentMethod, pin,
}) {
  const { order } = unwrap(
    await supabase.rpc('admin_create_paid_order', {
      p_pin: pin,
      p_buyer_name: buyerName,
      p_buyer_phone: buyerPhone,
      p_ticket_type: ticketType,
      p_guest_names: guestNames,
      p_guest_phones: guestPhones,
      p_amount: amount,
      p_payment_method: paymentMethod,
      p_buyer_id_number: buyerIdNumber || null,
      p_buyer_email: buyerEmail || null,
    })
  )
  return order
}

/**
 * Creates an order plus one ticket row per attendee (the buyer first, then
 * `guestNames`). `guestPhones` lines up with `guestNames`; a blank entry gives
 * that guest the buyer's phone. The database picks the tier and the price under a row lock,
 * so the page's own price is only a preview - the returned order is what was
 * actually charged.
 *
 * With `pin` it is the admin's staff/helper entry: free, already paid, flagged
 * `is_manual`, and outside the public capacity.
 */
export async function createOrder({
  buyerName, buyerPhone, buyerIdNumber, buyerEmail, ticketType, guestNames = [], guestPhones = [], pin,
}) {
  const args = {
    p_buyer_name: buyerName,
    p_buyer_phone: buyerPhone,
    p_ticket_type: ticketType,
    p_guest_names: guestNames,
    p_guest_phones: guestPhones,
  }
  const { order, tier_name: tierName } = pin
    ? unwrap(await supabase.rpc('admin_create_order', { p_pin: pin, ...args }))
    : unwrap(
        await supabase.rpc('create_order', {
          ...args,
          p_buyer_id_number: buyerIdNumber,
          p_buyer_email: buyerEmail?.trim() || null,
        })
      )
  return { order, tierName }
}

/** How long /admin waits for the receipt function before calling it a failure. */
export const RECEIPT_TIMEOUT_MS = 60_000

/**
 * Issues the SUMIT receipt for a paid order, which SUMIT emails to the buyer -
 * or, if it was issued already, only re-sends the email. Never SMS. Runs in the issue-receipt Edge
 * Function, which holds the SUMIT keys; the database checks the PIN and makes
 * sure an order never gets two receipts.
 *
 * Every way this can go wrong - function not deployed, network down, HTTP
 * error, SUMIT error, no answer within RECEIPT_TIMEOUT_MS - rejects with an
 * Error whose message is a Hebrew reason fit to show on the order. `status`
 * is the HTTP status when there was one (409 = already being issued).
 *
 * With `credit: true` it issues instead the credit receipt (קבלת זיכוי) for
 * a cancelled order's receipt and emails it - or with `redeliver` re-sends it.
 * The database makes sure an order is never credited twice.
 *
 * @returns {Promise<object>} the order's receipts row
 */
export async function issueReceipt(pin, orderId, { redeliver = false, credit = false, timeoutMs = RECEIPT_TIMEOUT_MS } = {}) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error(`אין תשובה משרת הקבלות אחרי ${Math.round(timeoutMs / 1000)} שניות`), { status: 0 })),
      timeoutMs
    )
  })
  try {
    const call = (async () => {
      let result
      try {
        result = await supabase.functions.invoke('issue-receipt', {
          body: { pin, orderId, redeliver, ...(credit ? { kind: 'credit' } : {}) },
        })
      } catch (err) {
        throw Object.assign(new Error(`שרת הקבלות לא זמין: ${err?.message ?? err}`), { status: 0 })
      }
      const { data, error } = result
      if (error) {
        const response = error.context instanceof Response ? error.context : null
        const body = response ? await response.json().catch(() => null) : null
        if (!response) {
          // FunctionsFetchError / FunctionsRelayError: the request never reached the function.
          throw Object.assign(new Error('שרת הקבלות לא זמין (ה-Edge Function לא נפרסה או לא עונה)'), { status: 0 })
        }
        const reason =
          response.status === 404 && !body?.error
            ? 'ה-Edge Function issue-receipt לא נפרסה'
            : body?.error || body?.message || `שגיאת שרת ${response.status}`
        throw Object.assign(new Error(reason), { code: body?.code, status: response.status })
      }
      if (!data?.receipt) throw Object.assign(new Error('תשובה לא צפויה משרת הקבלות'), { status: 200 })
      return data.receipt
    })()
    return await Promise.race([call, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Notes on the order why its automatic receipt failed, when the Edge Function
 * could not do so itself. Never overwrites an issued, manual or in-progress
 * receipt.
 */
export const recordReceiptFailure = async (pin, orderId, reason) =>
  unwrap(await supabase.rpc('admin_record_receipt_failure', { p_pin: pin, p_order_id: orderId, p_error: reason }))

/** Notes why a cancelled order's credit receipt failed, when the Edge Function could not. */
export const recordCreditFailure = async (pin, orderId, reason) =>
  unwrap(await supabase.rpc('admin_record_credit_failure', { p_pin: pin, p_order_id: orderId, p_error: reason }))

/** "זיכוי הופק ידנית" (manual = true) and its undo (false). */
export const setCreditManual = async (pin, orderId, manual) =>
  unwrap(await supabase.rpc('admin_set_credit_manual', { p_pin: pin, p_order_id: orderId, p_manual: manual }))

/** "סמן שהופקה ידנית" (manual = true) and its undo (false). */
export const setReceiptManual = async (pin, orderId, manual, note = null) =>
  unwrap(
    await supabase.rpc('admin_set_receipt_manual', { p_pin: pin, p_order_id: orderId, p_manual: manual, p_note: note })
  )

/**
 * The database sends a content-free "changed" ping on this broadcast topic
 * after every write to orders/tickets. Polling covers a missed ping or a
 * project where Realtime is off.
 */
export function subscribeToChanges(onChange, pollMs = 20000) {
  const channel = supabase
    .channel('event-updates')
    .on('broadcast', { event: 'changed' }, onChange)
    .subscribe()
  const timer = setInterval(onChange, pollMs)
  return () => {
    clearInterval(timer)
    supabase.removeChannel(channel)
  }
}

/* ------------------------------ photo album ------------------------------ */

export const PHOTO_BUCKET = 'event-photos'

/**
 * @typedef {Object} MatchedPhoto
 * @property {string} id
 * @property {string} path        display copy (long side 2048px) in PHOTO_BUCKET
 * @property {string} thumb_path  grid thumbnail (long side 480px)
 * @property {number} width
 * @property {number} height
 * @property {number} similarity  best face match, always >= the threshold searched with
 */

/**
 * Album photos with a face matching `embedding` (unit length, 512-d) at
 * cosine similarity >= `threshold`. The database clamps the threshold to
 * 0.38-0.46.
 *
 * @param {Float32Array} embedding
 * @param {number} threshold
 * @returns {Promise<MatchedPhoto[]>}
 */
export const findMyPhotos = async (embedding, threshold) =>
  unwrap(
    await supabase.rpc('find_my_photos', {
      // pgvector reads a JSON number array as a vector; 6 decimals is plenty.
      p_embedding: Array.from(embedding, (value) => Number(value.toFixed(6))),
      p_threshold: threshold,
    })
  )

/** Photos per page of the "all photos" gallery. */
export const ALBUM_PAGE_SIZE = 24

/**
 * One page of the whole album, newest first - admin only, the database checks
 * the PIN. Guests never browse the album; they only get their own matches.
 *
 * @param {string} pin
 * @param {number} from  rows already fetched
 * @returns {Promise<{ photos: Omit<MatchedPhoto, 'similarity'>[], total: number }>}
 */
export const fetchAlbumPage = async (pin, from) =>
  unwrap(await supabase.rpc('admin_photo_page', { p_pin: pin, p_from: from, p_limit: ALBUM_PAGE_SIZE }))

/** @returns {Promise<{ source_keys: string[], faces: number }>} */
export const fetchAlbumIndex = async (pin) => unwrap(await supabase.rpc('admin_photos', { p_pin: pin }))

/** Uploads one JPEG to PHOTO_BUCKET. The storage policy checks the admin PIN. */
export async function uploadPhotoFile(pin, path, blob) {
  unwrap(
    await photoUploader(pin)
      .storage.from(PHOTO_BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })
  )
}

/**
 * Records an uploaded photo and its faces. Re-adding the same `sourceKey`
 * replaces the earlier row and faces.
 *
 * @param {string} pin
 * @param {{ sourceKey: string, path: string, thumbPath: string, width: number, height: number,
 *           faces: { embedding: Float32Array, box: number[], score: number }[] }} photo
 */
export const addAlbumPhoto = async (pin, { sourceKey, path, thumbPath, width, height, faces }) =>
  unwrap(
    await supabase.rpc('admin_add_photo', {
      p_pin: pin,
      p_source_key: sourceKey,
      p_path: path,
      p_thumb_path: thumbPath,
      p_width: width,
      p_height: height,
      p_faces: faces.map((face) => ({
        embedding: Array.from(face.embedding, (value) => Number(value.toFixed(6))),
        box: face.box.map(Math.round),
        score: Number(face.score.toFixed(3)),
      })),
    })
  )

/** Public URL of a bucket file; with `downloadName` the browser saves it instead of showing it. */
export function photoUrl(path, downloadName) {
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path, downloadName ? { download: downloadName } : undefined)
    .data.publicUrl
}

/* -------------------------------- expenses -------------------------------- */

export const EXPENSE_BUCKET = 'expense-receipts'

/**
 * @typedef {Object} Expense
 * @property {string} id
 * @property {string} purchased_on  YYYY-MM-DD
 * @property {string} vendor
 * @property {number|string} amount ILS
 * @property {string|null} description
 * @property {string|null} paid_by
 * @property {string|null} file_path  null = no receipt file yet
 * @property {string|null} file_name  the original file name
 * @property {string|null} file_type
 */

/** @returns {Promise<Expense[]>} newest purchase first */
export const fetchExpenses = async (pin) => unwrap(await supabase.rpc('admin_expenses', { p_pin: pin }))

/** Creates (no `id`) or updates an expense's details. @returns {Promise<Expense>} */
export const saveExpense = async (pin, { id = null, purchasedOn, vendor, amount, description, paidBy, confirmed }) =>
  unwrap(
    await supabase.rpc('admin_save_expense', {
      p_pin: pin,
      p_id: id,
      p_purchased_on: purchasedOn,
      p_vendor: vendor,
      p_amount: amount,
      p_description: description,
      p_paid_by: paidBy,
      p_confirmed: confirmed,
    })
  )

export const deleteExpense = async (pin, id) => unwrap(await supabase.rpc('admin_delete_expense', { p_pin: pin, p_id: id }))

const EXTENSIONS = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif',
  'application/pdf': 'pdf',
}

/** The file's MIME type, from its name when the browser leaves it blank (some HEIC photos). */
export function receiptFileType(file) {
  if (EXTENSIONS[file.type]) return file.type
  const ext = file.name.split('.').pop()?.toLowerCase()
  return Object.keys(EXTENSIONS).find((type) => EXTENSIONS[type] === ext || (ext === 'jpeg' && type === 'image/jpeg')) ?? null
}

export const receiptExtension = (type) => EXTENSIONS[type] ?? 'bin'

/**
 * Uploads `file` as the receipt of expense `id` and points the expense at it;
 * a file it replaces is deleted. The path is random, inside the expense's own
 * folder, so the original file name never has to be a valid storage key.
 *
 * @returns {Promise<Expense>}
 */
export async function attachExpenseFile(pin, id, file) {
  const type = receiptFileType(file)
  const path = `${id}/${crypto.randomUUID()}.${receiptExtension(type)}`
  const storage = photoUploader(pin).storage.from(EXPENSE_BUCKET)
  unwrap(await storage.upload(path, file, { contentType: type, upsert: false }))
  const { expense, previous_path: previous } = unwrap(
    await supabase.rpc('admin_set_expense_file', {
      p_pin: pin, p_id: id, p_path: path, p_name: file.name, p_type: type, p_size: file.size,
    })
  )
  // Best effort: a leftover old file is harmless, the expense already points at the new one.
  if (previous) await storage.remove([previous]).catch(() => {})
  return expense
}

/** Removes an expense's file from storage (after its row is gone). Best effort. */
export async function removeExpenseFile(pin, path) {
  if (path) await photoUploader(pin).storage.from(EXPENSE_BUCKET).remove([path]).catch(() => {})
}

/**
 * A 10-minute link to a receipt file in the private bucket; creating it needs
 * the admin PIN. With `downloadName` the browser saves the file under that name.
 */
export async function expenseFileUrl(pin, path, downloadName) {
  const { signedUrl } = unwrap(
    await photoUploader(pin)
      .storage.from(EXPENSE_BUCKET)
      .createSignedUrl(path, 600, downloadName ? { download: downloadName } : undefined)
  )
  return signedUrl
}

/** The receipt file itself, for the export ZIP. @returns {Promise<Blob>} */
export const downloadExpenseFile = async (pin, path) =>
  unwrap(await photoUploader(pin).storage.from(EXPENSE_BUCKET).download(path))

/* ------------------------------ resale board ------------------------------ */

/** Live posts: { sell: [{id, name, tickets, price, created_at, expires_at}], buy: [...] }. No phones. */
export const fetchMarketBoard = async () => unwrap(await supabase.rpc('market_board'))

/** One live post's phone (digits), for its WhatsApp button; null once it's gone. */
export const fetchMarketContact = async (id) => unwrap(await supabase.rpc('market_contact', { p_id: id }))

/** The tickets the holder of (ID number, phone) can post: [{id, name, paid, listed}]. */
export const fetchSellerTickets = async (idNumber, phone) =>
  unwrap(await supabase.rpc('market_seller_tickets', { p_id_number: idNumber, p_phone: phone }))

/** Returns { id, token }: the token opens /market/:token to manage the post. */
export const createSellListing = async ({ idNumber, phone, ticketIds, price, name, contactPhone }) =>
  unwrap(
    await supabase.rpc('market_create_sell', {
      p_id_number: idNumber,
      p_phone: phone,
      p_ticket_ids: ticketIds,
      p_price: price,
      p_name: name,
      p_contact_phone: contactPhone,
    })
  )

export const createBuyListing = async ({ name, phone, tickets }) =>
  unwrap(await supabase.rpc('market_create_buy', { p_name: name, p_phone: phone, p_tickets: tickets }))

export const fetchListing = async (token) => unwrap(await supabase.rpc('market_get', { p_token: token }))

/** action: 'renew' (48 more hours) or 'remove'. */
export const updateListing = async (token, action) =>
  unwrap(await supabase.rpc('market_update', { p_token: token, p_action: action }))

export const transferTicket = async (token, { idNumber, ticketId, toName, toPhone }) =>
  unwrap(
    await supabase.rpc('market_transfer', {
      p_token: token,
      p_id_number: idNumber,
      p_ticket_id: ticketId,
      p_to_name: toName,
      p_to_phone: toPhone,
    })
  )

/** How many paid tickets are in this exact name + phone: { tickets }. */
export const checkTicket = async (name, phone) =>
  unwrap(await supabase.rpc('market_check_ticket', { p_name: name, p_phone: phone }))

export const fetchAdminMarket = async (pin) => unwrap(await supabase.rpc('admin_market', { p_pin: pin }))

export const removeListingAsAdmin = async (pin, id) =>
  unwrap(await supabase.rpc('admin_remove_listing', { p_pin: pin, p_id: id }))

/*
 * Personal links (/admin/links): an admin makes a link for someone by name
 * and phone, open for `hours`, and sends it by hand. The person orders as
 * many tickets as they want (up to what is left under the total limit) at
 * the link's price, and pays in PayBox like any site order.
 */
export const fetchDirectLinks = async (pin) => unwrap(await supabase.rpc('admin_direct_links', { p_pin: pin }))

export const createDirectLink = async (pin, { name, phone, hours }) =>
  unwrap(await supabase.rpc('admin_create_direct_link', { p_pin: pin, p_name: name, p_phone: phone, p_hours: hours }))

export const removeDirectLink = async (pin, id) =>
  unwrap(await supabase.rpc('admin_remove_direct_link', { p_pin: pin, p_id: id }))

/** state: 'open' | 'expired' | 'used' | 'soldout' | 'invalid'; when open also name, expires_at, price, tickets_left. */
export const fetchDirectLink = async (token) => unwrap(await supabase.rpc('get_direct_link', { p_token: token }))

export async function claimDirectLink(token, { tickets, buyerName, buyerIdNumber, buyerEmail, guestNames, guestPhones }) {
  const { order, tier_name: tierName } = unwrap(
    await supabase.rpc('claim_direct_link', {
      p_token: token,
      p_tickets: tickets,
      p_buyer_name: buyerName,
      p_buyer_id_number: buyerIdNumber,
      p_buyer_email: buyerEmail,
      p_guest_names: guestNames,
      p_guest_phones: guestPhones,
    })
  )
  return { order, tierName }
}

/* Venue-change message (/admin/notify): which phones were sent to, shared between admins. */
export const fetchNotifySent = async (pin) => unwrap(await supabase.rpc('admin_notify_sent', { p_pin: pin }))

export const markNotified = async (pin, phoneDigits, sent) =>
  unwrap(await supabase.rpc('admin_mark_notified', { p_pin: pin, p_phone_digits: phoneDigits, p_sent: sent }))

/* --------------------------------- rides --------------------------------- */

/** The rides board: { offer: [...], seek: [...] }, first names only, no phones. */
export const fetchRidesBoard = async () => unwrap(await supabase.rpc('rides_board'))

/** One live post's phone (digits), for its WhatsApp button; null once it's gone. */
export const fetchRideContact = async (id) => unwrap(await supabase.rpc('ride_contact', { p_id: id }))

/** Returns { id, token }: the token lets this browser remove the post. */
export const createRide = async ({ kind, name, phone, city, direction, seats, rideTime, note }) =>
  unwrap(
    await supabase.rpc('ride_create', {
      p_kind: kind,
      p_name: name,
      p_phone: phone,
      p_city: city,
      p_direction: direction,
      p_seats: seats,
      p_ride_time: rideTime,
      p_note: note,
    })
  )

export const removeRide = async (token) => unwrap(await supabase.rpc('ride_remove', { p_token: token }))

export const fetchAdminRides = async (pin) => unwrap(await supabase.rpc('admin_rides', { p_pin: pin }))

export const removeRideAsAdmin = async (pin, id) =>
  unwrap(await supabase.rpc('admin_remove_ride', { p_pin: pin, p_id: id }))
