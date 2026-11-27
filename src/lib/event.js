/**
 * Poster details. These are printed on the artwork rather than stored per-row
 * in Supabase, so they live here as plain constants; the event *name* still
 * comes from events_config so the admin can rename the event.
 */
export const EVENT = {
  title: 'PLAYGROUND',
  // Shown under the wordmark; null for none.
  edition: 'סילבסטר',
  emoji: '🎆',
  day: 'חמישי',
  date: '31.12.2026',
  // null shows "יפורסם בקרוב".
  time: '21:30 - 04:00',
  venue: 'הספרייה הלאומית הישנה',
  // Small line under the venue; null for none.
  venueNote: 'גבעת רם, ירושלים',
  venueEmoji: '🏛️',
  vibe: ['בייס', 'אלקטרוני', 'טראנס', 'עולם'],
  // Flip to true after the party: / then shows the thank-you page instead of sales.
  isOver: false,
  whatsappUrl: 'https://chat.whatsapp.com/DH741rXpzd1Fccjbw7v6p5?s=cl&p=i&mlu=4',
  // `names` holds more than one artist for a back-to-back set; `genres` is
  // optional, e.g. { names: ['KIMIDA'], genres: ['Dub', 'DownTempo'] }.
  // Empty shows "ליינאפ יפורסם בקרוב".
  lineup: [
    { names: ['VIVI'] },
    { names: ['HUNA'] },
    { names: ['FREYA'] },
    { names: ['SHO.VAV'] },
    { names: ['HECHA'] },
  ],
}
