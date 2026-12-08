import { formatMoney, localeFor, type Currency } from './money';
import type { Transfer } from './settle';
import type { Person, SplitResult } from './split';

export interface ShareInput {
  title: string;
  date?: string;
  currency: Currency;
  people: Person[];
  split: SplitResult;
  transfers: Transfer[];
  payers: string[];
}

/** UPI-style note for a transfer: "Pay Asha ₹612.00". Text only, never a payment link. */
export function upiNote(toName: string, amount: number, currency: Currency): string {
  return `Pay ${toName} ${formatMoney(amount, currency, localeFor(currency))}`;
}

/** Plain-text summary suitable for WhatsApp / Signal / SMS. */
export function shareText(input: ShareInput): string {
  const { currency, people, split, transfers } = input;
  const fmt = (m: number) => formatMoney(m, currency, localeFor(currency));
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? '?';
  const lines: string[] = [];
  lines.push(`*${input.title || 'Bill split'}*${input.date ? ` (${input.date})` : ''}`);
  lines.push(`Total ${fmt(split.billTotal)} · ${people.length} ${people.length === 1 ? 'person' : 'people'}`);
  if (input.payers.length) lines.push(`Paid by ${input.payers.map(name).join(', ')}`);
  lines.push('');
  for (const share of split.people) lines.push(`${name(share.personId)}: ${fmt(share.total)}`);
  if (transfers.length) {
    lines.push('');
    lines.push('Settle up:');
    for (const t of transfers) lines.push(`${name(t.from)} → ${name(t.to)}: ${fmt(t.amount)}  (UPI note: "${upiNote(name(t.to), t.amount, currency)}")`);
  } else if (split.people.length) {
    lines.push('');
    lines.push('All settled.');
  }
  lines.push('');
  lines.push('Split with Receipt Split (runs on your phone, nothing uploaded)');
  return lines.join('\n');
}
