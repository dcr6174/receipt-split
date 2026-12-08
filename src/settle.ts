/**
 * Settle-up: turn "who paid" and "who owes" into the fewest practical transfers.
 */

export interface Transfer {
  from: string;
  to: string;
  amount: number;
}

/** paid - owed per person (positive = should receive money). */
export function balances(owed: Record<string, number>, paid: Record<string, number>): Record<string, number> {
  const ids = new Set([...Object.keys(owed), ...Object.keys(paid)]);
  const out: Record<string, number> = {};
  for (const id of ids) out[id] = (paid[id] ?? 0) - (owed[id] ?? 0);
  return out;
}

/**
 * Greedy debt simplification: repeatedly settle the largest debtor against the
 * largest creditor. Produces at most n-1 transfers and every transfer is between
 * someone who owes and someone who is owed. Deterministic (ties by id order of input).
 */
export function settleUp(balance: Record<string, number>): Transfer[] {
  const creditors = Object.entries(balance)
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ id, v }));
  const debtors = Object.entries(balance)
    .filter(([, v]) => v < 0)
    .map(([id, v]) => ({ id, v: -v }));
  const transfers: Transfer[] = [];
  const byLargest = (a: { v: number }, b: { v: number }) => b.v - a.v;
  while (creditors.length && debtors.length) {
    creditors.sort(byLargest);
    debtors.sort(byLargest);
    const c = creditors[0];
    const d = debtors[0];
    const amount = Math.min(c.v, d.v);
    if (amount > 0) transfers.push({ from: d.id, to: c.id, amount });
    c.v -= amount;
    d.v -= amount;
    if (c.v === 0) creditors.shift();
    if (d.v === 0) debtors.shift();
  }
  return transfers;
}

/**
 * Split a bill total between payers. If explicit amounts are given and add up to
 * the total they are used as-is; otherwise the total is shared equally (exactly, to the paisa).
 */
export function payerAmounts(total: number, payers: string[], explicit?: Record<string, number>): Record<string, number> {
  if (!payers.length) return {};
  if (explicit) {
    const sum = payers.reduce((s, p) => s + (explicit[p] ?? 0), 0);
    if (sum === total) return Object.fromEntries(payers.map((p) => [p, explicit[p] ?? 0]));
  }
  const base = Math.trunc(total / payers.length);
  let rem = total - base * payers.length;
  return Object.fromEntries(
    payers.map((p) => {
      const extra = rem > 0 ? 1 : rem < 0 ? -1 : 0;
      rem -= extra;
      return [p, base + extra];
    }),
  );
}
