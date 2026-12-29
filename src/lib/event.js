/**
 * Poster details. These are printed on the artwork rather than stored per-row
 * in Supabase, so they live here as plain constants; the event *name* still
 * comes from events_config so the admin can rename the event.
 */
export const EVENT = {
  title: 'PLAYGROUND',
  // The latin line under the wordmark on the poster.
  edition: 'New Years Edition',
  day: 'חמישי',
  date: '31.12.2026',
  // As printed on the poster.
  posterDate: '31.12.26',
  // null shows "יפורסם בקרוב".
  time: '21:30 - 04:30',
  // The Hebrew name, and the latin line under it.
  venue: 'תיאטרון הקרון',
  venueArea: 'TRAIN THEATER',
  // One line, for the small chips: venue + area in Hebrew.
  venueFull: 'תיאטרון הקרון, ירושלים',
  // The venue changed after tickets were sold (was הגג של מוסללה): every
  // buyer-facing page shows a "we moved" sticker. false hides it.
  venueMoved: true,
  // Opens Waze on the venue (a search, so it never points at a wrong address).
  venueWaze: `https://waze.com/ul?q=${encodeURIComponent('תיאטרון הקרון ירושלים')}&navigate=yes`,
  city: 'ירושלים',
  // Flip to true after the party: / then shows the thank-you page instead of sales.
  isOver: false,
  // When sales are paused (events_config.sales_cap reached) the site offers:
  //   'waitlist' - a waitlist form (name, phone, how many tickets); /admin lists it.
  //   'soldout'  - everything sold: a thank-you, no form (the waitlist is closed).
  //   'whatsapp' - a button that opens WhatsApp to contactPhone with pausedMessage.
  pausedMode: 'soldout',
  // Who to message in 'whatsapp' mode, and the message the button types in.
  contactPhone: '972549303004',
  pausedMessage: 'היי! אני רוצה כרטיס למסיבת הסילבסטר של הפלייגראונד 🎡 אשמח שתעדכנו אותי כשהמכירה חוזרת',
  // Who sells the tickets, for the terms, privacy and accessibility pages (/terms...).
  seller: {
    name: 'אמיר כהן-אליסף',
    businessId: '323806141',
    businessType: 'עוסק פטור',
    address: 'בלפור 15, ירושלים',
    email: 'zvimarmor@gmail.com',
    phone: '054-9303004',
  },
  // Prices through a waitlist link, for the WhatsApp message /admin types in.
  // The price charged comes from the database (_waitlist_quote) - keep the two the same.
  waitlistPrices: { small: 120, group: 115, groupFrom: 4 },
  // The last time /terms, /privacy and /accessibility changed.
  legalUpdated: '24.12.2026',
  whatsappUrl: 'https://chat.whatsapp.com/DH741rXpzd1Fccjbw7v6p5?s=cl&p=i&mlu=4',
  // In set order, names and genres as on the poster. `names` holds more than
  // one artist for a back-to-back set; `time` (the set) and `genre` are
  // optional. Empty shows "ליינאפ יפורסם בקרוב".
  lineup: [
    { names: ['VIVI'], genre: 'BASS', time: '21:30-23:00' },
    { names: ['HUNA'], genre: 'GLOBAL', time: '23:00-00:30' },
    { names: ['BXDGRL'], genre: 'BREAKBEAT', time: '00:30-01:30' },
    { names: ['FREYA'], genre: 'BASS', time: '01:30-03:00' },
    { names: ['SHO.VAV'], genre: 'DNB', time: '03:00-04:30' },
  ],
}
