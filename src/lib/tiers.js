import { TICKET_TYPES } from './format'

/** True once a round's date has passed. A round with no `ends_at` never expires. */
export const tierExpired = (tier, now = Date.now()) =>
  Boolean(tier?.ends_at) && now >= Date.parse(tier.ends_at)

/**
 * The round on sale now: the first, in `sort_order`, that has neither passed
 * its date (`ends_at`) nor sold its own quota (`capacity`). `soldByTier` maps a
 * round's name to the public tickets sold in it - the same rule the database
 * applies in _create_order().
 *
 * Business rule: a group ticket is always priced entirely at the active tier,
 * even when the tier has fewer remaining spots than the group size. Its sold
 * count simply overflows, which moves the next buyer on to the next tier.
 */
export function resolveActiveTier(tiers, soldByTier = {}, now = Date.now()) {
  for (const tier of sortTiers(tiers)) {
    if (tierExpired(tier, now)) continue
    const sold = soldByTier[tier.name] ?? 0
    if (sold < tier.capacity) {
      return { tier, remainingInTier: tier.capacity - sold, totalCapacity: totalCapacity(tiers) }
    }
  }
  return { tier: null, remainingInTier: 0, totalCapacity: totalCapacity(tiers) }
}

export const sortTiers = (tiers) => [...tiers].sort((a, b) => a.sort_order - b.sort_order)

/** Public tickets per round name, from order rows (staff/helper and cancelled left out). */
export function soldByTierFromOrders(orders) {
  const sold = {}
  for (const order of orders) {
    if (order.payment_status === 'cancelled' || order.is_manual || !order.tier_name) continue
    sold[order.tier_name] = (sold[order.tier_name] ?? 0) + order.tickets_count
  }
  return sold
}

/** Milliseconds until the next round's date passes, or null if none is ahead. */
export function msUntilNextTierChange(tiers, now = Date.now()) {
  const ahead = tiers
    .map((tier) => (tier.ends_at ? Date.parse(tier.ends_at) - now : NaN))
    .filter((ms) => ms > 0)
  return ahead.length ? Math.min(...ahead) : null
}

/**
 * A tier this big has no real limit - the last round, which keeps selling
 * (online and on the night) for as long as people come. The database needs a
 * number, so it holds this one.
 */
export const OPEN_ENDED_CAPACITY = 100000

/**
 * The capped rounds before the open-ended one (60 + 90 + 70). Staff see sales
 * against this number; past it, tickets keep selling at the last price.
 */
export const ADVERTISED_CAPACITY = 220

export const totalCapacity = (tiers) =>
  tiers.reduce((sum, tier) => sum + (tier.capacity || 0), 0)

/**
 * A tier with no price for a ticket type does not sell it at all - that is how
 * the last round ("רגע אחרון") drops the group ticket.
 */
export function isTypeAvailable(tier, type) {
  const meta = TICKET_TYPES[type]
  if (!tier || !meta) return false
  const price = tier[meta.priceField]
  return price !== null && price !== undefined && price !== ''
}

/** The ticket types the given tier actually sells, in display order. */
export const availableTypes = (tier) =>
  Object.values(TICKET_TYPES).filter((meta) => isTypeAvailable(tier, meta.key))

/** Price of a whole order of `type` at `tier`, plus the "full price" reference. */
export function priceFor(tier, type) {
  const meta = TICKET_TYPES[type]
  if (!tier || !meta || !isTypeAvailable(tier, type)) {
    return { total: 0, fullPrice: 0, discount: 0, perPerson: 0, available: false }
  }
  const total = Number(tier[meta.priceField]) || 0
  const fullPrice = (Number(tier.price_single) || 0) * meta.count
  return {
    total,
    fullPrice,
    discount: Math.max(fullPrice - total, 0),
    perPerson: total / meta.count,
    available: true,
  }
}
