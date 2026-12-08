import type { Currency } from './money';
import type { ParsedReceipt } from './parser';
import type { Assignment, BillCharge, BillItem, ChargeMode, Person } from './split';

export interface Draft {
  id: string;
  title: string;
  /** yyyy-mm-dd */
  date: string;
  currency: Currency;
  items: BillItem[];
  charges: BillCharge[];
  printedSubtotal?: number;
  printedTotal?: number;
  people: Person[];
  assignments: Record<string, Assignment>;
  chargeMode: ChargeMode;
  payers: string[];
  /** Custom amounts per payer; null = split the bill equally between payers. */
  paid: Record<string, number> | null;
  receiptText: string;
  savedAt?: number;
}

export const PERSON_COLORS = ['#e4572e', '#2e86ab', '#7a9e3a', '#9b5de5', '#f2a541', '#1b998b', '#d81159', '#5f6caf', '#8f5b34', '#3a7d44'];

export function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function emptyDraft(currency: Currency = 'INR'): Draft {
  return { id: uid(), title: '', date: today(), currency, items: [], charges: [], people: [], assignments: {}, chargeMode: 'proportional', payers: [], paid: null, receiptText: '' };
}

export function draftFromParsed(base: Draft, parsed: ParsedReceipt, text: string): Draft {
  return {
    ...base,
    title: base.title || parsed.merchant?.replace(/\b([A-Z])([A-Z]+)\b/g, (_, a: string, b: string) => a + b.toLowerCase()) || '',
    items: parsed.items.map((it) => ({ ...it, id: uid() })),
    charges: parsed.charges.map((c) => ({ ...c, id: uid() })),
    printedSubtotal: parsed.subtotal,
    printedTotal: parsed.total,
    assignments: {},
    receiptText: text,
  };
}

export function nextColor(people: Person[]): string {
  const used = new Set(people.map((p) => p.color));
  return PERSON_COLORS.find((c) => !used.has(c)) ?? PERSON_COLORS[people.length % PERSON_COLORS.length];
}

// ---------- local persistence (this device only) ----------

const DRAFT_KEY = 'receipt-split:draft';
const HISTORY_KEY = 'receipt-split:history';
const MAX_HISTORY = 50;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: the app still works, it just won't remember */
  }
}

export const storage = {
  loadDraft: (): Draft | null => read<Draft | null>(DRAFT_KEY, null),
  saveDraft: (d: Draft) => write(DRAFT_KEY, d),
  history: (): Draft[] => read<Draft[]>(HISTORY_KEY, []),
  saveToHistory(d: Draft): Draft[] {
    const list = [{ ...d, savedAt: Date.now() }, ...this.history().filter((h) => h.id !== d.id)].slice(0, MAX_HISTORY);
    write(HISTORY_KEY, list);
    return list;
  },
  deleteFromHistory(id: string): Draft[] {
    const list = this.history().filter((h) => h.id !== id);
    write(HISTORY_KEY, list);
    return list;
  },
  clearAll() {
    localStorage.removeItem(DRAFT_KEY);
    localStorage.removeItem(HISTORY_KEY);
  },
};
