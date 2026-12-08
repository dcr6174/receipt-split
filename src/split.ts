/**
 * Who owes what. Pure functions over integers in minor units.
 */

export interface Person {
  id: string;
  name: string;
  color: string;
}

export interface BillItem {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export type ChargeKind = 'tax' | 'service' | 'tip' | 'discount' | 'rounding' | 'other';

export interface BillCharge {
  id: string;
  label: string;
  kind: ChargeKind;
  /** Signed minor units; discounts negative. */
  amount: number;
}

/**
 * How an item is shared. `equal`: split equally among `people`.
 * `shares`: split by weights (e.g. 2 slices vs 1 slice). Empty = unassigned.
 */
export type Assignment = { mode: 'equal'; people: string[] } | { mode: 'shares'; shares: Record<string, number> };

export type ChargeMode = 'proportional' | 'equal';

export interface PersonShare {
  personId: string;
  /** Exact (fractional) share of items, before rounding. */
  itemsExact: number;
  /** Exact share of tax/service/tip/discount/rounding. */
  chargesExact: number;
  /** Items share rounded so that all people's items add up exactly to the items total. */
  items: number;
  /** total - items, so each row adds up. */
  charges: number;
  /** Final amount owed, in minor units. Sum over people === bill total. */
  total: number;
}

export interface SplitResult {
  billTotal: number;
  itemsTotal: number;
  chargesTotal: number;
  /** Items nobody was assigned to; they are split equally among everyone. */
  unassignedItemIds: string[];
  unassignedAmount: number;
  people: PersonShare[];
}

/**
 * Largest-remainder (Hamilton) apportionment: split integer `total` in proportion
 * to `weights` so the parts are integers that sum exactly to `total`.
 * Ties are broken by lower index so the result is deterministic.
 * Zero/empty weights fall back to an equal split.
 */
export function largestRemainder(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (!Number.isInteger(total)) throw new Error('total must be an integer (minor units)');
  if (total < 0) return largestRemainder(-total, weights).map((v) => (v === 0 ? 0 : -v));
  const w = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  let sum = w.reduce((a, b) => a + b, 0);
  const effective = sum > 0 ? w : w.map(() => 1);
  if (sum <= 0) sum = n;
  const quotas = effective.map((x) => (total * x) / sum);
  const floors = quotas.map((q) => Math.floor(q + 1e-9));
  let remaining = total - floors.reduce((a, b) => a + b, 0);
  const order = quotas
    .map((q, i) => ({ i, frac: q - floors[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remaining > 0 && k < order.length; k++, remaining--) floors[order[k].i] += 1;
  return floors;
}

/** Weight each person has in an item (fractions summing to 1), or null if unassigned. */
export function itemWeights(assignment: Assignment | undefined, personIds: string[]): Record<string, number> | null {
  if (!assignment) return null;
  const valid = new Set(personIds);
  if (assignment.mode === 'equal') {
    const people = [...new Set(assignment.people)].filter((p) => valid.has(p));
    if (!people.length) return null;
    return Object.fromEntries(people.map((p) => [p, 1 / people.length]));
  }
  const entries = Object.entries(assignment.shares).filter(([p, s]) => valid.has(p) && Number.isFinite(s) && s > 0);
  const sum = entries.reduce((a, [, s]) => a + s, 0);
  if (!entries.length || sum <= 0) return null;
  return Object.fromEntries(entries.map(([p, s]) => [p, s / sum]));
}

export function computeSplit(
  items: BillItem[],
  charges: BillCharge[],
  people: Person[],
  assignments: Record<string, Assignment>,
  chargeMode: ChargeMode = 'proportional',
): SplitResult {
  const ids = people.map((p) => p.id);
  const itemsTotal = items.reduce((s, it) => s + it.total, 0);
  const chargesTotal = charges.reduce((s, c) => s + c.amount, 0);
  const billTotal = itemsTotal + chargesTotal;
  const exactItems: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const unassignedItemIds: string[] = [];
  let unassignedAmount = 0;

  for (const it of items) {
    const weights = itemWeights(assignments[it.id], ids);
    if (!weights) {
      unassignedItemIds.push(it.id);
      unassignedAmount += it.total;
      for (const id of ids) exactItems[id] += it.total / (ids.length || 1);
      continue;
    }
    for (const [id, w] of Object.entries(weights)) exactItems[id] += it.total * w;
  }

  const exactCharges: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const positiveItemsSum = ids.reduce((s, id) => s + Math.max(0, exactItems[id]), 0);
  for (const id of ids) {
    const share = chargeMode === 'equal' || positiveItemsSum <= 0 ? 1 / ids.length : Math.max(0, exactItems[id]) / positiveItemsSum;
    exactCharges[id] = chargesTotal * share;
  }

  if (!ids.length) {
    return { billTotal, itemsTotal, chargesTotal, unassignedItemIds, unassignedAmount, people: [] };
  }

  const totals = largestRemainder(
    billTotal,
    ids.map((id) => exactItems[id] + exactCharges[id]),
  );
  const itemsRounded = largestRemainder(
    itemsTotal,
    ids.map((id) => exactItems[id]),
  );
  return {
    billTotal,
    itemsTotal,
    chargesTotal,
    unassignedItemIds,
    unassignedAmount,
    people: ids.map((id, i) => ({
      personId: id,
      itemsExact: exactItems[id],
      chargesExact: exactCharges[id],
      items: itemsRounded[i],
      charges: totals[i] - itemsRounded[i],
      total: totals[i],
    })),
  };
}
