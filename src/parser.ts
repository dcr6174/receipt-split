import { parseAmount } from './money';

/**
 * Receipt text parser. Pure: takes OCR or pasted text, returns structured data.
 * All amounts are integers in minor units (paise/cents).
 */

export type ChargeKind = 'tax' | 'service' | 'tip' | 'discount' | 'rounding' | 'other';

export interface ParsedItem {
  name: string;
  qty: number;
  /** Unit price in minor units. */
  unitPrice: number;
  /** Line total in minor units. */
  total: number;
}

export interface ParsedCharge {
  label: string;
  kind: ChargeKind;
  /** Signed: discounts are negative, rounding may be either. */
  amount: number;
}

export interface ReceiptCheck {
  /** What was compared, e.g. "items vs subtotal". */
  label: string;
  expected: number;
  actual: number;
  /** actual - expected */
  difference: number;
}

export interface ParsedReceipt {
  merchant?: string;
  items: ParsedItem[];
  subtotal?: number;
  charges: ParsedCharge[];
  total?: number;
  /** Sum of item line totals. */
  itemsSum: number;
  /** Mismatches between what was parsed and what the receipt printed. Empty = it adds up. */
  mismatches: ReceiptCheck[];
  /** Lines that had a number but could not be understood (shown to the user for manual fixing). */
  unparsed: string[];
}

// ---------- line normalisation ----------

/** Fix spacing OCR inserts around decimal separators: "120 .00" / "120. 00" -> "120.00". */
function normaliseLine(line: string): string {
  return line
    .replace(/[ \t]/g, ' ')
    .replace(/[“”"`]/g, '')
    .replace(/(\d)\s+([.,])\s*(\d{2})(?!\d)/g, '$1$2$3')
    .replace(/(\d)([.,])\s+(\d{2})(?!\d)/g, '$1$2$3')
    .replace(/(₹|rs\.?|inr|\$|€|£)\s+(?=[\d(-])/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Letters-only view of a label for keyword matching, undoing digit-for-letter OCR swaps. */
function keywordView(label: string): string {
  return label
    .toLowerCase()
    .replace(/(?<=[a-z])0|0(?=[a-z])/g, 'o')
    .replace(/(?<=[a-z])1|1(?=[a-z])/g, 'l')
    .replace(/(?<=[a-z])5|5(?=[a-z])/g, 's')
    .replace(/\|/g, 'l');
}

const AMOUNT_TOKEN = /^\(?[-–—~]?(?:₹|rs\.?|inr|usd|eur|gbp|\$|€|£)?[-–]?[\dOolI|SB][\dOolI|SB.,']*\)?[-–]?$/i;

function isAmountToken(tok: string): boolean {
  if (!AMOUNT_TOKEN.test(tok) || !/\d/.test(tok)) return false;
  // Mostly digits: reject words like "10S" / "B12" only if letters outnumber digits.
  const digits = (tok.match(/\d/g) ?? []).length;
  const lookalikes = (tok.match(/[OolI|SB]/g) ?? []).length - (/(rs)/i.test(tok) ? 1 : 0);
  return digits >= lookalikes;
}

function hasDecimals(tok: string): boolean {
  return /[.,][\dOo]{2}\)?[-–]?$/.test(tok);
}

const RE = {
  totalQty: /total\s*(qty|quantity|items?|item count|no\.? of items)|items?\s*:|no\.?\s*of\s*items/,
  subtotal: /sub\s*-?\s*tota?l?|sous[\s-]*total|zwischensumme|sub\s*tot|food\s*total|item\s*total|gross\s*(amount|total)?|amount\s*before\s*tax|taxable\s*(amount|value)|basic\s*amount/,
  rounding: /round(ing|ed)?\s*(off|of|adj\w*)?|r\s*\/\s*off|rnd\s*off/,
  tip: /\b(tip|tips|gratuity)\b/,
  serviceTax: /service\s*tax/,
  service: /service\s*(charge|chrg|chg|fee)|\bsvc\b|\bs\.?\s*c(hg)?\b\.?/,
  tax: /\b(c\s*gst|s\s*gst|i\s*gst|ut\s*gst|gst|vat|tax|taxes|cess|hst|pst)\b/,
  discount: /discount|\bdisc\b|\bless\b|coupon|promo|voucher|saving|offer|\boff\b|loyalty|redeem/,
  total: /grand\s*tota?l?|\btota?l\b|net\s*(amount|amt|payable|total)|amount\s*(due|payable)|bill\s*(amount|amt)|balance\s*due|to\s*pay|payable/,
  payment: /\b(cash|card|visa|mastercard|master|amex|rupay|upi|paytm|gpay|phonepe|tender(ed)?|change|paid|refund|balance)\b/,
  meta: /\b(bill|invoice|inv|receipt|order|token|kot|table|tbl|cashier|server|steward|waiter|guest|pax|covers|counter|terminal|txn|ref|auth|batch|card)\s*(no\b|num|number|#|:|\.)|\b(gstin|fssai|phone|ph|tel|mob|mobile|date|time|hsn|sac|www|http|email|cin)\b|@\w+\.\w+|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2}:\d{2}/,
  header: /^(item|items|description|particulars|qty|rate|price|amount|amt)\b/,
};

interface Line {
  raw: string;
  label: string;
  /** Trailing amount tokens (raw). */
  nums: string[];
  key: string;
}

function splitLine(text: string): Line | null {
  const raw = normaliseLine(text);
  if (!raw) return null;
  const tokens = raw.split(' ');
  const nums: string[] = [];
  let i = tokens.length - 1;
  while (i >= 0) {
    const t = tokens[i];
    if (/%$/.test(t)) break;
    // "Rs." / "₹" / "INR" as a separate token before the amount
    if (nums.length && /^(₹|rs\.?|inr|\$|€|£)$/i.test(t)) {
      i--;
      continue;
    }
    if (isAmountToken(t)) {
      nums.unshift(t);
      i--;
      continue;
    }
    // "x2" / "2x" / "@" separators belong to the numeric tail
    if (/^(x\d{1,3}|\d{1,3}x)$/i.test(t) || (nums.length && /^(x|×|\*|@)$/i.test(t))) {
      nums.unshift(t);
      i--;
      continue;
    }
    // OCR reads a qty of "1" as "l" / "I" / "|" in a column before prices
    if (nums.length >= 2 && /^[lI|]$/.test(t)) {
      nums.unshift('1');
      i--;
      continue;
    }
    break;
  }
  const label = tokens.slice(0, i + 1).join(' ');
  return { raw, label, nums, key: keywordView(label) };
}

function cleanName(name: string): string {
  return name
    .replace(/^[\s\-–*•.:#]+/, '')
    .replace(/[\s\-–*•.:@x×]+$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isQtyToken(tok: string): boolean {
  return /^\d{1,3}(\.\d{1,3})?$/.test(tok) && Number(tok) > 0;
}

/** Parse an item line's label and numeric tail into qty / unit / total. */
function parseItem(line: Line, requireDecimals: boolean): ParsedItem | null {
  let label = line.label;
  let qty: number | null = null;
  let unit: number | null = null;
  let total: number | null = null;

  // Join the numeric tail and look for "2 x 120.00" / "2 @ 120.00" / "x2" forms.
  const tail = line.nums.join(' ');
  const amounts: string[] = [];
  const atMatch = tail.match(/^(\d{1,3}(?:\.\d+)?)\s*(?:x|×|\*|@)\s+(\S+)(?:\s+(\S+))?$/i);
  const glued = tail.match(/^(\d{1,3})(?:x|×|@)\s+(\S+)(?:\s+(\S+))?$/i);
  const m = atMatch ?? glued;
  if (m && parseAmount(m[2]) !== null) {
    qty = Number(m[1]);
    unit = parseAmount(m[2]);
    if (m[3]) total = parseAmount(m[3]);
  } else {
    for (const t of line.nums) {
      const xq = t.match(/^(?:x(\d+)|(\d+)x)$/i);
      if (xq) {
        qty = Number(xq[1] ?? xq[2]);
        continue;
      }
      if (/^(x|×|\*|@)$/i.test(t)) continue;
      amounts.push(t);
    }
  }

  // "Butter Naan x2 240.00" -> qty inside the label
  if (qty === null) {
    const lx = label.match(/^(.*?)\s*(?:\bx\s*(\d{1,3})|\b(\d{1,3})\s*x|\(\s*(\d{1,3})\s*\))\s*$/i);
    if (lx && lx[1]) {
      qty = Number(lx[2] ?? lx[3] ?? lx[4]);
      label = lx[1];
    }
  }
  // "2 Butter Naan 240.00" / "2x Butter Naan" -> leading qty
  if (qty === null) {
    const lq = label.match(/^(\d{1,2})\s*(?:x\s+|x(?=[a-z])|\s+)(?=[a-z])/i);
    if (lq) {
      qty = Number(lq[1]);
      label = label.slice(lq[0].length);
    }
  }

  if (unit === null && total === null) {
    const vals = amounts.map((t) => ({ t, v: parseAmount(t) })).filter((a): a is { t: string; v: number } => a.v !== null);
    if (!vals.length) return null;
    if (vals.length >= 3) {
      // Columns: [qty, rate, amount] (or with extra leading code columns)
      const [q, r, a] = vals.slice(-3);
      if (isQtyToken(q.t) && !hasDecimals(q.t)) {
        qty = qty ?? Number(q.t);
        unit = r.v;
        total = a.v;
      } else {
        unit = r.v;
        total = a.v;
      }
    } else if (vals.length === 2) {
      const [a, b] = vals;
      if (isQtyToken(a.t) && !hasDecimals(a.t) && hasDecimals(b.t)) {
        qty = qty ?? Number(a.t);
        total = b.v;
      } else {
        unit = a.v;
        total = b.v;
      }
    } else {
      total = vals[0].v;
      if (requireDecimals && !hasDecimals(vals[0].t)) return null;
    }
  }

  if (total === null && unit !== null) total = Math.round(unit * (qty ?? 1));
  if (total === null) return null;
  if (qty === null) {
    if (unit !== null && unit > 0 && total % unit === 0 && total / unit <= 99) qty = total / unit;
    else qty = 1;
  }
  if (unit === null || Math.abs(Math.round(unit * qty) - total) > Math.max(1, qty)) {
    // Trust the line total; derive the unit price.
    unit = Math.round(total / qty);
  }
  const name = cleanName(label);
  if (!name || !/[a-z]{2,}/i.test(name)) return null;
  return { name, qty, unitPrice: unit, total };
}

function chargeKind(key: string): ChargeKind | null {
  if (RE.rounding.test(key)) return 'rounding';
  if (RE.tip.test(key)) return 'tip';
  if (RE.serviceTax.test(key)) return 'tax';
  if (RE.service.test(key)) return 'service';
  if (RE.tax.test(key)) return 'tax';
  if (RE.discount.test(key)) return 'discount';
  return null;
}

function prettyLabel(label: string): string {
  return label.replace(/[:\s\-–=]+$/, '').replace(/\s{2,}/g, ' ').trim() || 'Charge';
}

export function parseReceipt(text: string): ParsedReceipt {
  const lines = text
    .split(/\r?\n/)
    .map(splitLine)
    .filter((l): l is Line => l !== null);

  // If most amount-bearing lines use decimals, single bare integers are probably not prices.
  const amountLines = lines.filter((l) => l.nums.length);
  const decimalLines = amountLines.filter((l) => hasDecimals(l.nums[l.nums.length - 1])).length;
  const requireDecimals = amountLines.length >= 3 && decimalLines / amountLines.length >= 0.6;

  const items: ParsedItem[] = [];
  const charges: ParsedCharge[] = [];
  const unparsed: string[] = [];
  let subtotal: number | undefined;
  let total: number | undefined;
  let merchant: string | undefined;
  let pendingName: string | null = null;
  let afterTotal = false;

  for (const line of lines) {
    const key = line.key;
    const lastTok = line.nums.filter((t) => !/^(x|×|\*|@|x\d+|\d+x)$/i.test(t)).pop();
    const amount = lastTok !== undefined ? parseAmount(lastTok) : null;

    if (amount === null) {
      // Text-only line: maybe the merchant, maybe an item name whose numbers are on the next line.
      const letters = line.raw.replace(/[^a-z]/gi, '');
      if (!merchant && !items.length && letters.length >= 3 && !/[\d:]/.test(line.raw)) {
        merchant = line.raw.replace(/\s{2,}/g, ' ');
      }
      const isNoise = RE.meta.test(key) || RE.header.test(key) || RE.payment.test(key) || /^[-=_*~.\s]+$/.test(line.raw);
      pendingName = !isNoise && letters.length >= 2 && !afterTotal ? line.raw : null;
      continue;
    }

    if (RE.totalQty.test(key)) {
      pendingName = null;
      continue;
    }

    if (RE.subtotal.test(key)) {
      subtotal = Math.abs(amount);
      pendingName = null;
      continue;
    }

    const kind = chargeKind(key);
    if (kind) {
      const taxSoFar = charges.filter((c) => c.kind === 'tax').reduce((sum, c) => sum + c.amount, 0);
      const isTaxSummary = kind === 'tax' && /tota?l/.test(key) && taxSoFar === Math.abs(amount);
      if (!afterTotal && !isTaxSummary) {
        const signed = kind === 'discount' ? -Math.abs(amount) : kind === 'rounding' ? amount : Math.abs(amount);
        if (signed !== 0) charges.push({ label: prettyLabel(line.label), kind, amount: signed });
      }
      pendingName = null;
      continue;
    }

    if (RE.total.test(key)) {
      // Keep the first total (later "total" lines are usually tender/change summaries).
      if (total === undefined) total = Math.abs(amount);
      afterTotal = true;
      pendingName = null;
      continue;
    }

    if (afterTotal || RE.payment.test(key) || RE.meta.test(key) || RE.header.test(key)) {
      pendingName = null;
      continue;
    }

    // Numbers-only line under a text-only line: "Paneer Tikka" / "1 320.00 320.00"
    const candidate: Line = !/[a-z]{2,}/i.test(line.label) && pendingName ? { ...line, label: `${pendingName} ${line.label}`.trim() } : line;
    const item = parseItem(candidate, requireDecimals);
    if (item) items.push(item);
    else if (/[a-z]{2,}/i.test(line.label)) unparsed.push(line.raw);
    pendingName = null;
  }

  const itemsSum = items.reduce((s, it) => s + it.total, 0);
  const chargesSum = charges.reduce((s, c) => s + c.amount, 0);
  const mismatches: ReceiptCheck[] = [];
  if (subtotal !== undefined && subtotal !== itemsSum) {
    mismatches.push({ label: 'Items vs printed subtotal', expected: subtotal, actual: itemsSum, difference: itemsSum - subtotal });
  }
  if (total !== undefined) {
    const computed = itemsSum + chargesSum;
    if (computed !== total) {
      mismatches.push({ label: 'Items + charges vs printed total', expected: total, actual: computed, difference: computed - total });
    }
  }

  return { merchant, items, subtotal, charges, total, itemsSum, mismatches, unparsed };
}
