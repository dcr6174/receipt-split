import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseAmount } from '../src/money';
import { parseReceipt } from '../src/parser';
import expected from './fixtures/sample-receipt.expected.json';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('parseAmount', () => {
  it('reads plain, Indian-grouped and Western-grouped amounts', () => {
    expect(parseAmount('320.00')).toBe(32000);
    expect(parseAmount('1,23,456.50')).toBe(12345650);
    expect(parseAmount('12,345.67')).toBe(1234567);
    expect(parseAmount('1,865')).toBe(186500);
    expect(parseAmount('45')).toBe(4500);
  });

  it('treats a comma as a decimal separator when followed by two digits', () => {
    expect(parseAmount('12,50')).toBe(1250);
    expect(parseAmount('1.234,56')).toBe(123456);
    expect(parseAmount('€8,90')).toBe(890);
  });

  it('strips currency symbols and codes', () => {
    expect(parseAmount('₹1,865.00')).toBe(186500);
    expect(parseAmount('Rs.240')).toBe(24000);
    expect(parseAmount('INR99.50')).toBe(9950);
    expect(parseAmount('$4.25')).toBe(425);
    expect(parseAmount('£12.00')).toBe(1200);
  });

  it('fixes OCR letter/digit confusion', () => {
    expect(parseAmount('1O0.0O')).toBe(10000);
    expect(parseAmount('l20.00')).toBe(12000);
    expect(parseAmount('3S0.00')).toBe(35000);
  });

  it('understands negatives, brackets and trailing minus', () => {
    expect(parseAmount('-188.00')).toBe(-18800);
    expect(parseAmount('(50.00)')).toBe(-5000);
    expect(parseAmount('25.00-')).toBe(-2500);
  });

  it('rejects things that are not amounts', () => {
    expect(parseAmount('Naan')).toBeNull();
    expect(parseAmount('x2')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('12/06')).toBeNull();
  });
});

describe('parseReceipt: bundled sample', () => {
  it('parses the clean sample text exactly', () => {
    const r = parseReceipt(readFileSync(new URL('../src/sample/sample-receipt.txt', import.meta.url), 'utf8'));
    expect(r.merchant).toBe(expected.merchant);
    expect(r.items).toEqual(expected.items);
    expect(r.subtotal).toBe(expected.subtotal);
    expect(r.charges).toEqual(expected.charges);
    expect(r.total).toBe(expected.total);
    expect(r.mismatches).toEqual([]);
  });

  it('parses real tesseract output of the sample image to the same result', () => {
    const r = parseReceipt(fixture('sample-receipt.ocr.txt'));
    expect(r.items).toEqual(expected.items);
    expect(r.subtotal).toBe(expected.subtotal);
    expect(r.total).toBe(expected.total);
    expect(r.charges.map((c) => [c.kind, c.amount])).toEqual(expected.charges.map((c) => [c.kind, c.amount]));
    expect(r.mismatches).toEqual([]);
  });

  it('survives heavy OCR noise (O/0, spaced decimals, symbols, misspelt keywords)', () => {
    const noisy = `SAFFRON TABLE
Paneer Tikka   1  32O.00   320 .00
Butter Naan    4   6O.0O   24O.00
Dal Makhani    l  280.00   280. 00
Veg Biryani    2  310.00   620.00
Masala Chaas   3   80,00   240,00
Gulab Jamun    2   90.00   18O.00
SUBT0TAL                  1.880.00
Discount 10%              -188.00
Service Chrg 5%              84.60
C GST @2.5%                  44.42
S GST @2.5%                  44.42
R/Off                        -0.44
T0TAL               ₹ 1,865.00`;
    const r = parseReceipt(noisy);
    expect(r.items).toEqual(expected.items);
    expect(r.subtotal).toBe(188000);
    expect(r.total).toBe(186500);
    expect(r.charges.map((c) => c.kind)).toEqual(['discount', 'service', 'tax', 'tax', 'rounding']);
    expect(r.mismatches).toEqual([]);
  });
});

describe('parseReceipt: item formats', () => {
  it('reads "2 @ 120.00" and "2 x 120.00" patterns', () => {
    const r = parseReceipt('Cold Coffee 2 @ 120.00 240.00\nFries 3 x 90.00 270.00\nTotal 510.00');
    expect(r.items).toEqual([
      { name: 'Cold Coffee', qty: 2, unitPrice: 12000, total: 24000 },
      { name: 'Fries', qty: 3, unitPrice: 9000, total: 27000 },
    ]);
    expect(r.mismatches).toEqual([]);
  });

  it('reads trailing "x2", leading quantities and qty-without-total', () => {
    const r = parseReceipt('Butter Naan x2 120.00\n3 Masala Dosa 330.00\nIdli 2 x 40.00');
    expect(r.items).toEqual([
      { name: 'Butter Naan', qty: 2, unitPrice: 6000, total: 12000 },
      { name: 'Masala Dosa', qty: 3, unitPrice: 11000, total: 33000 },
      { name: 'Idli', qty: 2, unitPrice: 4000, total: 8000 },
    ]);
  });

  it('reads "Name 240.00 x2" with qty after the amount (amount is the line total)', () => {
    const r = parseReceipt('Lassi 240.00 x2');
    expect(r.items).toEqual([{ name: 'Lassi', qty: 2, unitPrice: 12000, total: 24000 }]);
  });

  it('joins an item name with its numbers on the following line', () => {
    const r = parseReceipt('Chicken Chettinad Curry (Large)\n   1   450.00   450.00\nTotal 450.00');
    expect(r.items).toEqual([{ name: 'Chicken Chettinad Curry (Large)', qty: 1, unitPrice: 45000, total: 45000 }]);
  });

  it('handles a European receipt with comma decimals and VAT', () => {
    const r = parseReceipt(`Café Lumière
Croissant 2 x 2,40 4,80
Cappuccino 3,50
Sous-total 8,30
TVA / VAT 10% 0,83
Total EUR 9,13`);
    expect(r.items.map((i) => [i.name, i.total])).toEqual([
      ['Croissant', 480],
      ['Cappuccino', 350],
    ]);
    expect(r.subtotal).toBe(830);
    expect(r.charges).toEqual([{ label: 'TVA / VAT 10%', kind: 'tax', amount: 83 }]);
    expect(r.total).toBe(913);
  });

  it('handles a US diner receipt with tax and tip', () => {
    const r = parseReceipt(`JOE'S DINER
2 Pancakes $13.98
Coffee $2.50
Subtotal $16.48
Sales Tax $1.36
Tip $3.00
Total $20.84
VISA ****1234 $20.84`);
    expect(r.items).toEqual([
      { name: 'Pancakes', qty: 2, unitPrice: 699, total: 1398 },
      { name: 'Coffee', qty: 1, unitPrice: 250, total: 250 },
    ]);
    expect(r.charges.map((c) => [c.kind, c.amount])).toEqual([
      ['tax', 136],
      ['tip', 300],
    ]);
    expect(r.total).toBe(2084);
    expect(r.mismatches).toEqual([]);
  });
});

describe('parseReceipt: charges, noise and checks', () => {
  it('classifies GST, service charge, discounts and round-off', () => {
    const r = parseReceipt(`Thali 2 250.00 500.00
Sub Total 500.00
Less: Coupon SAVE50 50.00
Service Charge 22.50
CGST 9% 42.53
SGST 9% 42.53
Round Off 0.44
Grand Total 558.00`);
    expect(r.charges.map((c) => [c.kind, c.amount])).toEqual([
      ['discount', -5000],
      ['service', 2250],
      ['tax', 4253],
      ['tax', 4253],
      ['rounding', 44],
    ]);
    expect(r.total).toBe(55800);
    expect(r.mismatches).toEqual([]);
  });

  it('does not double count a "Total GST" summary line', () => {
    const r = parseReceipt('Thali 100.00\nCGST 2.50\nSGST 2.50\nTotal GST 5.00\nTotal 105.00');
    expect(r.charges.filter((c) => c.kind === 'tax')).toHaveLength(2);
    expect(r.mismatches).toEqual([]);
  });

  it('ignores header metadata, item-count lines and payment lines', () => {
    const r = parseReceipt(`Bill No: 4821   Table: 7
Date: 06/12/2026  20:41
GSTIN: 29ABCDE0000X1Z0
Ph: 080 4000 1234
Pan Fried Noodles 1 260.00 260.00
Total Qty: 1
Net Amount 260.00
Cash 500.00
Change 240.00`);
    expect(r.items).toEqual([{ name: 'Pan Fried Noodles', qty: 1, unitPrice: 26000, total: 26000 }]);
    expect(r.total).toBe(26000);
    expect(r.charges).toEqual([]);
  });

  it('flags when items do not add up to subtotal and total, with the difference', () => {
    // OCR dropped one item line (Gulab Jamun, 180.00).
    const r = parseReceipt(`Paneer Tikka 1 320.00 320.00
Veg Biryani 2 310.00 620.00
Sub Total 1,120.00
CGST 2.5% 28.00
SGST 2.5% 28.00
Total 1,176.00`);
    expect(r.mismatches).toEqual([
      { label: 'Items vs printed subtotal', expected: 112000, actual: 94000, difference: -18000 },
      { label: 'Items + charges vs printed total', expected: 117600, actual: 99600, difference: -18000 },
    ]);
  });

  it('returns an empty result for text with no prices', () => {
    const r = parseReceipt('Thank you!\nVisit again');
    expect(r.items).toEqual([]);
    expect(r.total).toBeUndefined();
    expect(r.mismatches).toEqual([]);
  });
});

it('reads subunit comma amounts and rounds fractional cents in decimal', () => {
  expect(parseAmount(',50')).toBe(50);
  expect(parseAmount('-,50')).toBe(-50);
  expect(parseAmount('10.0750')).toBe(1008);
  expect(parseAmount('12345678901234567890')).toBeNull();
});
