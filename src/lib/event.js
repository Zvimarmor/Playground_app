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
  time: '21:30 - 04:30',
  venue: 'הספרייה הלאומית הישנה בגבעת רם',
  // Small line under the venue; null for none.
  venueNote: 'ירושלים',
  venueEmoji: '🏛️',
  vibe: ['בייס', 'אלקטרוני', 'טראנס', 'עולם'],
  // Flip to true after the party: / then shows the thank-you page instead of sales.
  isOver: false,
  whatsappUrl: 'https://chat.whatsapp.com/DH741rXpzd1Fccjbw7v6p5?s=cl&p=i&mlu=4',
  // In set order. `names` holds more than one artist for a back-to-back set;
  // `time` (the set) and `genres` are optional, e.g.
  // { names: ['KIMIDA'], time: '21:30-23:00', genres: ['Dub', 'DownTempo'] }.
  // Empty shows "ליינאפ יפורסם בקרוב".
  lineup: [
    { names: ['VIVI'], time: '21:30-23:00' },
    { names: ['HUNA'], time: '23:00-00:30' },
    { names: ['BADGIRL'], time: '00:30-01:30' },
    { names: ['RONI'], time: '01:30-03:00' },
    { names: ['SHO.VAV'], time: '03:00-04:30' },
  ],
}
