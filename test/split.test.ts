import { describe, expect, it } from 'vitest';
import { computeSplit, itemWeights, largestRemainder, type BillCharge, type BillItem, type Person } from '../src/split';
import expected from './fixtures/sample-receipt.expected.json';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const people: Person[] = [
  { id: 'a', name: 'Asha', color: '#f00' },
  { id: 'r', name: 'Ravi', color: '#0f0' },
  { id: 'm', name: 'Meera', color: '#00f' },
];

describe('largestRemainder', () => {
  it('splits 100 three ways as 34/33/33 and always sums exactly', () => {
    expect(largestRemainder(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(sum(largestRemainder(100, [1, 1, 1]))).toBe(100);
  });

  it('gives leftover units to the largest fractional parts', () => {
    // quotas: 10*0.15=1.5, 10*0.25=2.5, 10*0.6=6 -> floors 1,2,6 rem 1 -> tie broken by index
    expect(largestRemainder(10, [15, 25, 60])).toEqual([2, 2, 6]);
    // quotas 3.33, 3.33, 3.34 -> extra unit goes to the biggest remainder (index 2)
    expect(largestRemainder(10, [333, 333, 334])).toEqual([3, 3, 4]);
  });

  it('falls back to equal parts for zero weights, handles negatives and empty input', () => {
    expect(largestRemainder(5, [0, 0])).toEqual([3, 2]);
    expect(largestRemainder(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(largestRemainder(7, [])).toEqual([]);
    expect(largestRemainder(0, [1, 2])).toEqual([0, 0]);
  });

  it('sums exactly for many random cases', () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let k = 0; k < 500; k++) {
      const total = Math.floor(rand() * 1_000_000);
      const weights = Array.from({ length: 1 + Math.floor(rand() * 8) }, () => rand() * 1000);
      const parts = largestRemainder(total, weights);
      expect(sum(parts)).toBe(total);
      parts.forEach((p, i) => expect(Math.abs(p - (total * weights[i]) / sum(weights))).toBeLessThan(1));
    }
  });
});

describe('itemWeights', () => {
  it('splits equally among assignees, ignoring unknown and duplicate people', () => {
    expect(itemWeights({ mode: 'equal', people: ['a', 'r', 'r', 'ghost'] }, ['a', 'r', 'm'])).toEqual({ a: 0.5, r: 0.5 });
  });

  it('normalises custom shares and treats empty assignments as unassigned', () => {
    expect(itemWeights({ mode: 'shares', shares: { a: 2, r: 1, m: 1 } }, ['a', 'r', 'm'])).toEqual({ a: 0.5, r: 0.25, m: 0.25 });
    expect(itemWeights({ mode: 'equal', people: [] }, ['a'])).toBeNull();
    expect(itemWeights({ mode: 'shares', shares: { a: 0 } }, ['a'])).toBeNull();
    expect(itemWeights(undefined, ['a'])).toBeNull();
  });
});

describe('computeSplit', () => {
  const items: BillItem[] = expected.items.map((it, i) => ({ ...it, id: `i${i}` }));
  const charges: BillCharge[] = expected.charges.map((c, i) => ({ ...c, id: `c${i}`, kind: c.kind as BillCharge['kind'] }));

  it('splits the sample bill with proportional charges and sums exactly to the total', () => {
    const r = computeSplit(items, charges, people, {
      i0: { mode: 'equal', people: ['a', 'r', 'm'] }, // Paneer Tikka 320
      i1: { mode: 'shares', shares: { a: 1, r: 2, m: 1 } }, // Naan 240
      i2: { mode: 'equal', people: ['a', 'm'] }, // Dal 280
      i3: { mode: 'equal', people: ['r'] }, // Biryani 620
      i4: { mode: 'equal', people: ['a', 'r', 'm'] }, // Chaas 240
      i5: { mode: 'equal', people: ['m'] }, // Jamun 180
    });
    expect(r.billTotal).toBe(186500);
    expect(r.unassignedItemIds).toEqual([]);
    // items: Asha 106.67+60+140+80 = 386.67, Ravi 106.67+120+620+80 = 926.67, Meera 106.67+60+140+80+180 = 566.67
    expect(r.people.map((p) => p.items)).toEqual([38667, 92667, 56666]);
    expect(sum(r.people.map((p) => p.total))).toBe(186500);
    // charges total -15.00 (discount -188 + 84.60 + 88.84 - 0.44), proportional to items
    expect(r.chargesTotal).toBe(-1500);
    const ravi = r.people[1];
    expect(ravi.total).toBe(Math.round(92666.67 * (186500 / 188000)));
    r.people.forEach((p) => expect(p.items + p.charges).toBe(p.total));
  });

  it('splits charges equally when asked', () => {
    const r = computeSplit(
      [{ id: 'x', name: 'Pizza', qty: 1, unitPrice: 90000, total: 90000 }],
      [{ id: 't', label: 'Tip', kind: 'tip', amount: 30000 }],
      people,
      { x: { mode: 'equal', people: ['a'] } },
      'equal',
    );
    expect(r.people.map((p) => p.total)).toEqual([100000, 10000, 10000]);
  });

  it('shares unassigned items equally among everyone and reports them', () => {
    const r = computeSplit(
      [
        { id: 'x', name: 'Fries', qty: 1, unitPrice: 10000, total: 10000 },
        { id: 'y', name: 'Water', qty: 1, unitPrice: 3000, total: 3000 },
      ],
      [],
      people,
      { x: { mode: 'equal', people: ['r'] } },
    );
    expect(r.unassignedItemIds).toEqual(['y']);
    expect(r.unassignedAmount).toBe(3000);
    expect(r.people.map((p) => p.total)).toEqual([1000, 11000, 1000]);
  });

  it('keeps per-person totals summing to the bill for awkward amounts', () => {
    const r = computeSplit(
      [{ id: 'x', name: 'Cake', qty: 1, unitPrice: 1001, total: 1001 }],
      [
        { id: 't', label: 'GST', kind: 'tax', amount: 51 },
        { id: 'd', label: 'Discount', kind: 'discount', amount: -17 },
      ],
      people,
      { x: { mode: 'equal', people: ['a', 'r', 'm'] } },
    );
    expect(sum(r.people.map((p) => p.total))).toBe(1035);
    expect(Math.max(...r.people.map((p) => p.total)) - Math.min(...r.people.map((p) => p.total))).toBeLessThanOrEqual(1);
  });

  it('returns no rows when there are no people', () => {
    const r = computeSplit(items, charges, [], {});
    expect(r.people).toEqual([]);
    expect(r.billTotal).toBe(186500);
  });
});
