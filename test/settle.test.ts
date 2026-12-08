import { describe, expect, it } from 'vitest';
import { balances, payerAmounts, settleUp, type Transfer } from '../src/settle';
import { shareText, upiNote } from '../src/share';
import type { Person, SplitResult } from '../src/split';

const net = (ts: Transfer[]) => {
  const out: Record<string, number> = {};
  for (const t of ts) {
    out[t.from] = (out[t.from] ?? 0) - t.amount;
    out[t.to] = (out[t.to] ?? 0) + t.amount;
  }
  return out;
};

describe('settleUp', () => {
  it('everyone pays the single payer what they owe', () => {
    const owed = { a: 50000, r: 30000, m: 20000 };
    const b = balances(owed, { a: 100000 });
    expect(b).toEqual({ a: 50000, r: -30000, m: -20000 });
    expect(settleUp(b)).toEqual([
      { from: 'r', to: 'a', amount: 30000 },
      { from: 'm', to: 'a', amount: 20000 },
    ]);
  });

  it('simplifies debts with multiple payers to at most n-1 transfers', () => {
    const owed = { a: 25000, r: 25000, m: 25000, k: 25000 };
    const b = balances(owed, { a: 60000, r: 40000 });
    const ts = settleUp(b);
    expect(ts.length).toBeLessThanOrEqual(3);
    expect(ts).toEqual([
      { from: 'm', to: 'a', amount: 25000 },
      { from: 'k', to: 'r', amount: 15000 },
      { from: 'k', to: 'a', amount: 10000 },
    ]);
    // Transfers exactly cancel every balance.
    const n = net(ts);
    for (const [id, v] of Object.entries(b)) expect(n[id] ?? 0).toBe(v);
  });

  it('returns no transfers when everyone paid their own share', () => {
    expect(settleUp(balances({ a: 100, r: 200 }, { a: 100, r: 200 }))).toEqual([]);
  });

  it('balances random groups exactly with at most n-1 transfers', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let k = 0; k < 200; k++) {
      const n = 2 + Math.floor(rand() * 7);
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const owed = Object.fromEntries(ids.map((id) => [id, Math.floor(rand() * 100000)]));
      const total = Object.values(owed).reduce((a, b) => a + b, 0);
      const payers = ids.filter(() => rand() < 0.4);
      if (!payers.length) payers.push(ids[0]);
      const paid = payerAmounts(total, payers);
      const b = balances(owed, paid);
      const ts = settleUp(b);
      expect(ts.length).toBeLessThanOrEqual(n - 1);
      ts.forEach((t) => expect(t.amount).toBeGreaterThan(0));
      const got = net(ts);
      for (const id of ids) expect(got[id] ?? 0).toBe(b[id]);
    }
  });
});

describe('payerAmounts', () => {
  it('splits the total equally between payers to the paisa', () => {
    expect(payerAmounts(100001, ['a', 'b'])).toEqual({ a: 50001, b: 50000 });
    expect(payerAmounts(100, ['a', 'b', 'c'])).toEqual({ a: 34, b: 33, c: 33 });
  });

  it('uses explicit amounts only when they add up to the total', () => {
    expect(payerAmounts(1000, ['a', 'b'], { a: 700, b: 300 })).toEqual({ a: 700, b: 300 });
    expect(payerAmounts(1000, ['a', 'b'], { a: 700, b: 200 })).toEqual({ a: 500, b: 500 });
    expect(payerAmounts(1000, [])).toEqual({});
  });
});

describe('share text', () => {
  const people: Person[] = [
    { id: 'a', name: 'Asha', color: '#f00' },
    { id: 'r', name: 'Ravi', color: '#0f0' },
  ];
  const split: SplitResult = {
    billTotal: 186500,
    itemsTotal: 188000,
    chargesTotal: -1500,
    unassignedItemIds: [],
    unassignedAmount: 0,
    people: [
      { personId: 'a', itemsExact: 0, chargesExact: 0, items: 0, charges: 0, total: 61200 },
      { personId: 'r', itemsExact: 0, chargesExact: 0, items: 0, charges: 0, total: 125300 },
    ],
  };

  it('formats UPI-style notes with the rupee sign and Indian grouping', () => {
    expect(upiNote('Asha', 125300, 'INR')).toBe('Pay Asha ₹1,253.00');
    expect(upiNote('Sam', 4250, 'USD')).toBe('Pay Sam $42.50');
  });

  it('builds a WhatsApp-ready summary with per-person totals and transfers', () => {
    const text = shareText({ title: 'Saffron Table', date: '6 Dec', currency: 'INR', people, split, payers: ['a'], transfers: [{ from: 'r', to: 'a', amount: 125300 }] });
    expect(text).toContain('*Saffron Table* (6 Dec)');
    expect(text).toContain('Total ₹1,865.00 · 2 people');
    expect(text).toContain('Paid by Asha');
    expect(text).toContain('Ravi: ₹1,253.00');
    expect(text).toContain('Ravi → Asha: ₹1,253.00  (UPI note: "Pay Asha ₹1,253.00")');
    expect(text).not.toMatch(/upi:\/\//i);
  });
});
