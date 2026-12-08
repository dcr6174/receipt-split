import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { renderForOcr, type Crop, type RenderOptions } from './image';
import { CURRENCIES, formatMoney, inputToMinor, localeFor, minorToInput, type Currency } from './money';
import { parseReceipt } from './parser';
import { balances, payerAmounts, settleUp } from './settle';
import { shareText, upiNote } from './share';
import { computeSplit, type Assignment, type BillCharge, type ChargeKind, type Person } from './split';
import { draftFromParsed, emptyDraft, nextColor, storage, uid, type Draft } from './state';
import sampleText from './sample/sample-receipt.txt?raw';

type Step = 'receipt' | 'items' | 'people' | 'settle';
const STEPS: { id: Step; label: string }[] = [
  { id: 'receipt', label: 'Receipt' },
  { id: 'items', label: 'Items' },
  { id: 'people', label: 'People' },
  { id: 'settle', label: 'Settle' },
];

const KIND_LABEL: Record<ChargeKind, string> = { tax: 'Tax', service: 'Service', tip: 'Tip', discount: 'Discount', rounding: 'Round off', other: 'Other' };

// ---------------------------------------------------------------- small pieces

function MoneyInput(props: { value: number; onChange: (minor: number) => void; label: string; class?: string; allowNegative?: boolean }) {
  const [text, setText] = useState(minorToInput(props.value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(minorToInput(props.value));
  }, [props.value]);
  return (
    <input
      class={`input money ${props.class ?? ''}`}
      inputMode="decimal"
      aria-label={props.label}
      value={text}
      onFocus={(e) => {
        focused.current = true;
        (e.currentTarget as HTMLInputElement).select();
      }}
      onBlur={() => {
        focused.current = false;
        setText(minorToInput(props.value));
      }}
      onInput={(e) => {
        const t = (e.currentTarget as HTMLInputElement).value;
        setText(t);
        const v = inputToMinor(t);
        if (v !== null) props.onChange(props.allowNegative ? v : Math.abs(v));
        else if (!t.trim()) props.onChange(0);
      }}
    />
  );
}

function Chip(props: { person: Person; on?: boolean; onClick?: () => void; children?: ComponentChildren; small?: boolean }) {
  const { person, on = true } = props;
  const cls = `chip ${on ? 'on' : ''} ${props.small ? 'small' : ''}`;
  const style = { '--c': person.color } as Record<string, string>;
  const inner = (
    <>
      <span class="dot" aria-hidden="true">{person.name.slice(0, 1).toUpperCase()}</span>
      <span class="chip-name">{person.name}</span>
    </>
  );
  if (!props.onClick) {
    return (
      <span class={cls} style={style}>
        {inner}
        {props.children}
      </span>
    );
  }
  return (
    <button type="button" class={cls} style={style} aria-pressed={on} onClick={props.onClick}>
      {inner}
      {props.children}
    </button>
  );
}

const ICONS = {
  receipt: 'M5 3h14v18l-2.3-1.5L14.3 21 12 19.5 9.7 21l-2.4-1.5L5 21zM9 8h6M9 12h6M9 16h3',
  users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.15a3.5 3.5 0 0 1 0 6.7',
  wallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v4M4 7.5v10A2.5 2.5 0 0 0 6.5 20H20V9H6.5A2.5 2.5 0 0 1 4 7.5M16 14.5h.01',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  x: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  camera: 'M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  rotl: 'M3 4v5h5M3.5 9A8.5 8.5 0 1 1 5 15.5',
  rotr: 'M21 4v5h-5M20.5 9A8.5 8.5 0 1 0 19 15.5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  shield: 'M12 3 5 6v5.5c0 4.3 3 7.8 7 9.5 4-1.7 7-5.2 7-9.5V6z',
} as const;

function Icon(props: { name: keyof typeof ICONS; size?: number }) {
  const n = props.size ?? 20;
  return (
    <svg class="ico" viewBox="0 0 24 24" width={n} height={n} aria-hidden="true">
      <path d={ICONS[props.name]} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

/** The one primary action of a step. Sticky at the bottom of the viewport. */
function ActionBar(props: { children: ComponentChildren }) {
  return <div class="actionbar">{props.children}</div>;
}

function Empty(props: { icon: keyof typeof ICONS; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <div class="empty-icon">
        <Icon name={props.icon} size={24} />
      </div>
      <h3>{props.title}</h3>
      {props.children}
    </div>
  );
}

// ---------------------------------------------------------------- receipt step

interface ImageState {
  img: HTMLImageElement;
  name: string;
}

function ReceiptStep(props: { draft: Draft; onParsed: (text: string) => void; onManual: () => void; next: () => void }) {
  const [image, setImage] = useState<ImageState | null>(null);
  const [mode, setMode] = useState<'start' | 'image' | 'text'>(props.draft.receiptText ? 'text' : 'start');
  const [text, setText] = useState(props.draft.receiptText);
  const [opts, setOpts] = useState<RenderOptions>({ rotation: 0, crop: { top: 0, right: 0, bottom: 0, left: 0 }, enhance: true, contrast: 1.3, binarize: false });
  const [showCrop, setShowCrop] = useState(false);
  const [ocr, setOcr] = useState<{ status: string; progress: number } | null>(null);
  const [error, setError] = useState('');
  const previewRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const loadImage = (src: string, name: string) => {
    const img = new Image();
    img.onload = () => {
      setImage({ img, name });
      setMode('image');
      setError('');
    };
    img.onerror = () => setError('Could not open that image. Try a JPG or PNG.');
    img.src = src;
  };

  const onFile = (e: Event) => {
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    loadImage(URL.createObjectURL(file), file.name);
    (e.currentTarget as HTMLInputElement).value = '';
  };

  // Live preview of exactly what OCR will see.
  useEffect(() => {
    if (!image || !previewRef.current) return;
    const canvas = renderForOcr(image.img, opts, 1400);
    canvas.className = 'preview-canvas';
    previewRef.current.replaceChildren(canvas);
  }, [image, opts]);

  const runOcr = async () => {
    if (!image) return;
    setError('');
    setOcr({ status: 'Preparing image', progress: 0 });
    try {
      const { recognize, friendlyStatus } = await import('./ocr');
      const canvas = renderForOcr(image.img, opts);
      const result = await recognize(canvas, (p) => setOcr({ status: friendlyStatus(p.status), progress: p.progress }));
      setText(result);
      setMode('text');
    } catch (err) {
      console.warn(err);
      setError('OCR could not run on this device. You can type or paste the receipt text instead.');
    } finally {
      setOcr(null);
    }
  };

  const setCrop = (side: keyof Crop, v: number) => setOpts({ ...opts, crop: { ...opts.crop, [side]: v } });

  return (
    <section class="step" aria-labelledby="receipt-h">
      <h2 id="receipt-h" class={mode === 'start' ? 'sr' : 'step-title'}>
        Add a receipt
      </h2>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      <input ref={galleryRef} type="file" accept="image/*" hidden onChange={onFile} data-testid="file-input" />

      {mode === 'start' && (
        <div class="hero-card">
          <div class="hero-illustration" aria-hidden="true">
            <div class="paper">
              <i />
              <i />
              <i class="short" />
              <i />
              <i class="short" />
            </div>
          </div>
          <div class="hero-text">
            <p class="hero-title">Scan or upload a receipt</p>
            <p class="hero-copy">Tap who had what and send everyone their share. The photo is read on this device and never uploaded.</p>
          </div>
          <button class="btn primary big" onClick={() => galleryRef.current?.click()}>
            <Icon name="upload" />
            Scan or upload a receipt
          </button>
          <div class="hero-alt">
            <button class="btn" onClick={() => setMode('text')}>
              Type it instead
            </button>
            <button class="btn" onClick={() => loadImage('./sample-receipt.jpg', 'sample-receipt.jpg')} data-testid="try-sample">
              Try the sample
            </button>
          </div>
          <div class="hero-links">
            <button class="link" onClick={() => cameraRef.current?.click()}>
              <Icon name="camera" size={18} />
              Open camera
            </button>
            <button class="link" onClick={props.onManual}>
              Enter items by hand
            </button>
          </div>
          <p class="privacy-note">
            <Icon name="shield" size={16} />
            No account, no upload. Nothing leaves your device.
          </p>
        </div>
      )}

      {mode === 'image' && image && (
        <div class="card">
          <div class="preview" ref={previewRef} aria-label="Receipt preview" />
          <div class="toolbar">
            <button class="btn icon" aria-label="Rotate left" onClick={() => setOpts({ ...opts, rotation: (((opts.rotation + 270) % 360) as RenderOptions['rotation']) })}>
              <Icon name="rotl" />
            </button>
            <button class="btn icon" aria-label="Rotate right" onClick={() => setOpts({ ...opts, rotation: (((opts.rotation + 90) % 360) as RenderOptions['rotation']) })}>
              <Icon name="rotr" />
            </button>
            <button class={`btn toggle ${opts.enhance ? 'on' : ''}`} aria-pressed={opts.enhance} onClick={() => setOpts({ ...opts, enhance: !opts.enhance })}>
              Enhance
            </button>
            <button class={`btn toggle ${opts.binarize ? 'on' : ''}`} aria-pressed={opts.binarize} disabled={!opts.enhance} onClick={() => setOpts({ ...opts, binarize: !opts.binarize })}>
              B/W
            </button>
            <button class={`btn toggle ${showCrop ? 'on' : ''}`} aria-pressed={showCrop} onClick={() => setShowCrop(!showCrop)}>
              Crop
            </button>
          </div>
          {opts.enhance && (
            <label class="slider">
              <span>Contrast</span>
              <input type="range" min="1" max="2.5" step="0.1" value={opts.contrast} onInput={(e) => setOpts({ ...opts, contrast: Number((e.currentTarget as HTMLInputElement).value) })} />
            </label>
          )}
          {showCrop && (
            <div class="crop-grid">
              {(['top', 'bottom', 'left', 'right'] as const).map((side) => (
                <label class="slider" key={side}>
                  <span>{side[0].toUpperCase() + side.slice(1)}</span>
                  <input type="range" min="0" max="0.4" step="0.01" value={opts.crop[side]} onInput={(e) => setCrop(side, Number((e.currentTarget as HTMLInputElement).value))} />
                </label>
              ))}
            </div>
          )}
          {ocr ? (
            <div class="progress" role="status" aria-live="polite">
              <div class="progress-label">
                <span>{ocr.status}</span>
                <span>{Math.round(ocr.progress * 100)}%</span>
              </div>
              <div class="bar">
                <div style={{ width: `${Math.round(ocr.progress * 100)}%` }} />
              </div>
            </div>
          ) : (
            <div class="row-actions">
              <button class="btn" onClick={() => setMode('start')}>
                Back
              </button>
              <button class="btn primary grow" onClick={runOcr} data-testid="run-ocr">
                Read receipt
              </button>
            </div>
          )}
          <p class="hint">Reading happens on this device. The first run downloads the 3 MB English model from this site and caches it.</p>
        </div>
      )}

      {mode === 'text' && (
        <div class="card">
          <label class="field-label" for="receipt-text">
            Receipt text
          </label>
          <textarea
            id="receipt-text"
            class="input textarea"
            rows={12}
            spellcheck={false}
            wrap="off"
            placeholder={'Paste or type the receipt, one item per line, e.g.\nButter Naan  2 x 60.00  120.00\nDal Makhani  280.00\nCGST 2.5%  10.00\nTotal  410.00'}
            value={text}
            onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
          />
          <div class="row-actions">
            <button class="btn" onClick={() => setMode(image ? 'image' : 'start')}>
              Back
            </button>
            {!text.trim() && (
              <button class="btn" onClick={() => setText(sampleText)}>
                Paste sample text
              </button>
            )}
            <button class="btn primary grow" disabled={!text.trim()} onClick={() => props.onParsed(text)} data-testid="parse-text">
              Find items
            </button>
          </div>
        </div>
      )}
      {error && (
        <p class="alert warn" role="alert">
          {error}
        </p>
      )}
      {mode === 'start' && props.draft.items.length > 0 && (
        <ActionBar>
          <button class="btn primary big" onClick={props.next}>
            Next: Items
            <Icon name="arrow" />
          </button>
        </ActionBar>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- items step

function ItemsStep(props: { draft: Draft; update: (fn: (d: Draft) => Draft) => void; fmt: (m: number) => string; next: () => void }) {
  const { draft, update, fmt } = props;
  const itemsSum = draft.items.reduce((s, i) => s + i.total, 0);
  const chargesSum = draft.charges.reduce((s, c) => s + c.amount, 0);
  const total = itemsSum + chargesSum;
  const subDiff = draft.printedSubtotal !== undefined ? itemsSum - draft.printedSubtotal : 0;
  const totalDiff = draft.printedTotal !== undefined ? total - draft.printedTotal : 0;

  const setItem = (id: string, patch: Partial<Draft['items'][number]>) =>
    update((d) => ({
      ...d,
      items: d.items.map((it) => {
        if (it.id !== id) return it;
        const next = { ...it, ...patch };
        if (patch.qty !== undefined && patch.total === undefined) next.total = Math.round(next.unitPrice * next.qty);
        if (patch.total !== undefined) next.unitPrice = Math.round(next.total / Math.max(1, next.qty));
        return next;
      }),
    }));
  const setCharge = (id: string, patch: Partial<BillCharge>) =>
    update((d) => ({
      ...d,
      charges: d.charges.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...patch };
        if (next.kind === 'discount') next.amount = -Math.abs(next.amount);
        else if (next.kind !== 'rounding' && next.kind !== 'other') next.amount = Math.abs(next.amount);
        return next;
      }),
    }));

  return (
    <section class="step" aria-labelledby="items-h">
      <h2 id="items-h" class="step-title">Check the items</h2>
      <div class="card meta-card">
        <label class="field">
          <span class="field-label">Place</span>
          <input class="input" placeholder="e.g. Saffron Table" value={draft.title} onInput={(e) => update((d) => ({ ...d, title: (e.currentTarget as HTMLInputElement).value }))} />
        </label>
        <label class="field narrow">
          <span class="field-label">Date</span>
          <input class="input" type="date" value={draft.date} onInput={(e) => update((d) => ({ ...d, date: (e.currentTarget as HTMLInputElement).value }))} />
        </label>
      </div>

      {draft.printedTotal !== undefined && draft.items.length > 0 && (
        totalDiff === 0 && subDiff === 0 ? (
          <p class="alert ok" data-testid="check-ok">
            Adds up: items and charges match the printed total of {fmt(draft.printedTotal)}.
          </p>
        ) : (
          <div class="alert warn" role="status" data-testid="check-warn">
            <strong>Doesn't add up yet.</strong>
            <ul>
              {draft.printedSubtotal !== undefined && subDiff !== 0 && (
                <li>
                  Items sum to {fmt(itemsSum)}, receipt subtotal says {fmt(draft.printedSubtotal)} ({subDiff > 0 ? '+' : ''}
                  {fmt(subDiff)}).
                </li>
              )}
              {totalDiff !== 0 && (
                <li>
                  Bill comes to {fmt(total)}, receipt total says {fmt(draft.printedTotal)} ({totalDiff > 0 ? '+' : ''}
                  {fmt(totalDiff)}).
                </li>
              )}
            </ul>
            <span class="hint">A line was probably misread. Fix or add it below.</span>
          </div>
        )
      )}

      {draft.items.length === 0 ? (
        <Empty icon="receipt" title="No items yet">
          <p>Add what was on the bill. Name and price are enough.</p>
        </Empty>
      ) : (
        <ul class="item-list">
          {draft.items.map((it) => (
            <li class="item-row" key={it.id}>
              <input class="input name" aria-label="Item name" value={it.name} placeholder="Item" onInput={(e) => setItem(it.id, { name: (e.currentTarget as HTMLInputElement).value })} />
              <div class="item-nums">
                <label class="qty">
                  <span class="sr">Quantity</span>
                  <button class="btn step-btn" aria-label={`Fewer ${it.name}`} onClick={() => setItem(it.id, { qty: Math.max(1, it.qty - 1) })}>
                    −
                  </button>
                  <span class="qty-val">{it.qty}</span>
                  <button class="btn step-btn" aria-label={`More ${it.name}`} onClick={() => setItem(it.id, { qty: it.qty + 1 })}>
                    +
                  </button>
                </label>
                <MoneyInput label={`${it.name} line total`} value={it.total} onChange={(v) => setItem(it.id, { total: v })} />
                <button class="btn icon danger" aria-label={`Remove ${it.name}`} onClick={() => update((d) => ({ ...d, items: d.items.filter((x) => x.id !== it.id) }))}>
                  <Icon name="x" />
                </button>
              </div>
              {it.qty > 1 && <span class="each">{fmt(it.unitPrice)} each</span>}
            </li>
          ))}
        </ul>
      )}
      <button class="btn dashed" data-testid="add-item" onClick={() => update((d) => ({ ...d, items: [...d.items, { id: uid(), name: '', qty: 1, unitPrice: 0, total: 0 }] }))}>
        <Icon name="plus" size={18} />
        Add item
      </button>

      <h3 class="sub-title">Tax, service, tip and discounts</h3>
      {draft.charges.length > 0 && (
        <ul class="item-list">
          {draft.charges.map((c) => (
            <li class="item-row charge" key={c.id}>
              <input class="input name" aria-label="Charge label" value={c.label} onInput={(e) => setCharge(c.id, { label: (e.currentTarget as HTMLInputElement).value })} />
              <div class="item-nums">
                <select class="input kind" aria-label="Charge type" value={c.kind} onChange={(e) => setCharge(c.id, { kind: (e.currentTarget as HTMLSelectElement).value as ChargeKind })}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => (
                    <option value={k} key={k}>
                      {l}
                    </option>
                  ))}
                </select>
                <MoneyInput label={`${c.label} amount`} value={c.amount} allowNegative={c.kind === 'rounding' || c.kind === 'other'} class={c.amount < 0 ? 'neg' : ''} onChange={(v) => setCharge(c.id, { amount: v })} />
                <button class="btn icon danger" aria-label={`Remove ${c.label}`} onClick={() => update((d) => ({ ...d, charges: d.charges.filter((x) => x.id !== c.id) }))}>
                  <Icon name="x" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div class="quick-charges">
        {(['tax', 'service', 'tip', 'discount'] as const).map((k) => (
          <button class="btn small" key={k} onClick={() => update((d) => ({ ...d, charges: [...d.charges, { id: uid(), label: KIND_LABEL[k], kind: k, amount: 0 }] }))}>
            + {KIND_LABEL[k]}
          </button>
        ))}
      </div>

      <div class="card totals">
        <div>
          <span>Items</span>
          <span>{fmt(itemsSum)}</span>
        </div>
        <div>
          <span>Tax & extras</span>
          <span>{fmt(chargesSum)}</span>
        </div>
        <div class="grand">
          <span>Bill total</span>
          <span data-testid="bill-total">{fmt(total)}</span>
        </div>
        <label class="field printed">
          <span class="field-label">Total printed on receipt (optional, for checking)</span>
          <MoneyInput label="Printed total" value={draft.printedTotal ?? 0} onChange={(v) => update((d) => ({ ...d, printedTotal: v || undefined }))} />
        </label>
      </div>
      <ActionBar>
        <button class="btn primary big" disabled={!draft.items.length} onClick={props.next}>
          Next: People
          <Icon name="arrow" />
        </button>
      </ActionBar>
    </section>
  );
}

// ---------------------------------------------------------------- people step

function PeopleStep(props: { draft: Draft; update: (fn: (d: Draft) => Draft) => void; fmt: (m: number) => string; next: () => void }) {
  const { draft, update, fmt } = props;
  const [name, setName] = useState('');
  const ids = draft.people.map((p) => p.id);

  const addPerson = (e?: Event) => {
    e?.preventDefault();
    const n = name.trim();
    if (!n) return;
    update((d) => ({ ...d, people: [...d.people, { id: uid(), name: n.slice(0, 24), color: nextColor(d.people) }] }));
    setName('');
  };
  const removePerson = (id: string) =>
    update((d) => {
      const assignments: Record<string, Assignment> = {};
      for (const [k, a] of Object.entries(d.assignments)) {
        assignments[k] = a.mode === 'equal' ? { mode: 'equal', people: a.people.filter((p) => p !== id) } : { mode: 'shares', shares: Object.fromEntries(Object.entries(a.shares).filter(([p]) => p !== id)) };
      }
      return { ...d, people: d.people.filter((p) => p.id !== id), assignments, payers: d.payers.filter((p) => p !== id), paid: null };
    });
  const setAssignment = (itemId: string, a: Assignment) => update((d) => ({ ...d, assignments: { ...d.assignments, [itemId]: a } }));
  const toggle = (itemId: string, personId: string) => {
    const a = draft.assignments[itemId];
    const current = a?.mode === 'equal' ? a.people : a?.mode === 'shares' ? Object.keys(a.shares).filter((k) => a.shares[k] > 0) : [];
    const people = current.includes(personId) ? current.filter((p) => p !== personId) : [...current, personId];
    setAssignment(itemId, { mode: 'equal', people });
  };
  const assignedCount = draft.items.filter((it) => {
    const a = draft.assignments[it.id];
    return a && (a.mode === 'equal' ? a.people.some((p) => ids.includes(p)) : Object.entries(a.shares).some(([p, s]) => s > 0 && ids.includes(p)));
  }).length;

  return (
    <section class="step" aria-labelledby="people-h">
      <h2 id="people-h" class="step-title">Who had what?</h2>
      <form class="card add-person" onSubmit={addPerson}>
        <input class="input" placeholder="Add a name" aria-label="Person name" value={name} maxLength={24} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} data-testid="person-name" />
        <button class="btn accent" type="submit" disabled={!name.trim()} data-testid="add-person">
          Add
        </button>
      </form>
      {draft.people.length > 0 ? (
        <div class="chips">
          {draft.people.map((p) => (
            <Chip person={p} key={p.id}>
              <button type="button" class="chip-x" aria-label={`Remove ${p.name}`} onClick={() => removePerson(p.id)}>
                <Icon name="x" size={16} />
              </button>
            </Chip>
          ))}
        </div>
      ) : (
        <Empty icon="users" title="Add the people at the table">
          <p>Then tap their names on each item. Shared dishes are split equally between everyone tapped.</p>
        </Empty>
      )}

      {draft.people.length > 0 && (
        <>
          <div class="assign-head">
            <span>
              {assignedCount}/{draft.items.length} items assigned
            </span>
            <button
              class="btn small"
              onClick={() => update((d) => ({ ...d, assignments: Object.fromEntries(d.items.map((it) => [it.id, d.assignments[it.id] && (d.assignments[it.id].mode === 'shares' || (d.assignments[it.id] as { people: string[] }).people.length) ? d.assignments[it.id] : { mode: 'equal', people: d.people.map((p) => p.id) }])) }))}
            >
              Share the rest with everyone
            </button>
          </div>
          <ul class="assign-list">
            {draft.items.map((it) => {
              const a = draft.assignments[it.id];
              const custom = a?.mode === 'shares';
              const selected = a?.mode === 'equal' ? a.people : custom ? Object.keys(a.shares).filter((k) => a.shares[k] > 0) : [];
              return (
                <li class={`assign-item ${selected.length ? '' : 'unassigned'}`} key={it.id} data-testid="assign-item">
                  <div class="assign-top">
                    <span class="assign-name">
                      {it.qty > 1 && <span class="qty-badge">{it.qty}×</span>}
                      {it.name || 'Untitled item'}
                    </span>
                    <span class="assign-price">{fmt(it.total)}</span>
                  </div>
                  <div class="chips">
                    {draft.people.map((p) => (
                      <Chip small person={p} key={p.id} on={selected.includes(p.id)} onClick={custom ? undefined : () => toggle(it.id, p.id)}>
                        {custom && (
                          <span class="shares">
                            <button
                              type="button"
                              class="share-btn"
                              aria-label={`Less of ${it.name} for ${p.name}`}
                              onClick={() => setAssignment(it.id, { mode: 'shares', shares: { ...a.shares, [p.id]: Math.max(0, (a.shares[p.id] ?? 0) - 1) } })}
                            >
                              −
                            </button>
                            <b>{a.shares[p.id] ?? 0}</b>
                            <button type="button" class="share-btn" aria-label={`More of ${it.name} for ${p.name}`} onClick={() => setAssignment(it.id, { mode: 'shares', shares: { ...a.shares, [p.id]: (a.shares[p.id] ?? 0) + 1 } })}>
                              +
                            </button>
                          </span>
                        )}
                      </Chip>
                    ))}
                  </div>
                  <div class="assign-actions">
                    {!custom && (
                      <button class="link" onClick={() => setAssignment(it.id, { mode: 'equal', people: selected.length === ids.length ? [] : ids })}>
                        {selected.length === ids.length ? 'Clear' : 'Everyone'}
                      </button>
                    )}
                    <button
                      class="link"
                      onClick={() =>
                        setAssignment(it.id, custom ? { mode: 'equal', people: selected } : { mode: 'shares', shares: Object.fromEntries(ids.map((id) => [id, selected.includes(id) ? 1 : 0])) })
                      }
                    >
                      {custom ? 'Split equally' : 'Custom shares'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {assignedCount < draft.items.length && <p class="hint center">Unassigned items will be shared equally by everyone.</p>}
        </>
      )}
      <ActionBar>
        <button class="btn primary big" disabled={!draft.people.length} onClick={props.next} data-testid="to-settle">
          Next: Settle
          <Icon name="arrow" />
        </button>
      </ActionBar>
    </section>
  );
}

// ---------------------------------------------------------------- settle step

function SettleStep(props: { draft: Draft; update: (fn: (d: Draft) => Draft) => void; fmt: (m: number) => string; onSave: () => void; saved: boolean }) {
  const { draft, update, fmt } = props;
  const [copied, setCopied] = useState('');
  const split = useMemo(() => computeSplit(draft.items, draft.charges, draft.people, draft.assignments, draft.chargeMode), [draft]);
  const payers = draft.payers.filter((p) => draft.people.some((x) => x.id === p));
  const paid = payerAmounts(split.billTotal, payers, draft.paid ?? undefined);
  const customPaidSum = draft.paid ? payers.reduce((s, p) => s + (draft.paid?.[p] ?? 0), 0) : split.billTotal;
  const owed = Object.fromEntries(split.people.map((p) => [p.personId, p.total]));
  const transfers = payers.length ? settleUp(balances(owed, paid)) : [];
  const person = (id: string) => draft.people.find((p) => p.id === id)!;
  const dateLabel = draft.date ? new Date(`${draft.date}T12:00:00`).toLocaleDateString(localeFor(draft.currency), { day: 'numeric', month: 'short' }) : undefined;
  const text = shareText({ title: draft.title, date: dateLabel, currency: draft.currency, people: draft.people, split, transfers, payers });

  const copy = async (value: string, what: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(what);
    setTimeout(() => setCopied(''), 1800);
  };

  if (!draft.people.length) {
    return (
      <section class="step">
        <h2 class="step-title">Settle up</h2>
        <Empty icon="wallet" title="Add people first">
          <p>Go to People, add everyone at the table and tap who had what.</p>
        </Empty>
      </section>
    );
  }

  return (
    <section class="step" aria-labelledby="settle-h">
      <h2 id="settle-h" class="step-title">Settle up</h2>
      <div class="card">
        <div class="seg-label">Tax, service, tip & discounts</div>
        <div class="segmented" role="radiogroup" aria-label="How to split tax and extras">
          {(
            [
              ['proportional', 'By what they had'],
              ['equal', 'Equally'],
            ] as const
          ).map(([m, l]) => (
            <button key={m} role="radio" aria-checked={draft.chargeMode === m} class={draft.chargeMode === m ? 'on' : ''} onClick={() => update((d) => ({ ...d, chargeMode: m }))}>
              {l}
            </button>
          ))}
        </div>
      </div>

      <ul class="person-totals" data-testid="person-totals">
        {split.people.map((s) => {
          const p = person(s.personId);
          return (
            <li key={s.personId} class="person-total" style={{ '--c': p.color } as Record<string, string>}>
              <span class="dot big" aria-hidden="true">
                {p.name.slice(0, 1).toUpperCase()}
              </span>
              <div class="pt-body">
                <strong>{p.name}</strong>
                <span class="pt-break">
                  Items {fmt(s.items)} · Extras {fmt(s.charges)}
                </span>
              </div>
              <span class="pt-amount" data-testid="person-amount">
                {fmt(s.total)}
              </span>
            </li>
          );
        })}
        <li class="person-total sum">
          <div class="pt-body">
            <strong>Total</strong>
            {split.unassignedAmount > 0 && <span class="pt-break">incl. {fmt(split.unassignedAmount)} unassigned, shared equally</span>}
          </div>
          <span class="pt-amount" data-testid="split-sum">
            {fmt(split.people.reduce((a, s) => a + s.total, 0))}
          </span>
        </li>
      </ul>

      <div class="card">
        <div class="seg-label">Who paid the bill?</div>
        <div class="chips">
          {draft.people.map((p) => (
            <Chip key={p.id} person={p} on={payers.includes(p.id)} onClick={() => update((d) => ({ ...d, payers: d.payers.includes(p.id) ? d.payers.filter((x) => x !== p.id) : [...d.payers, p.id], paid: null }))} />
          ))}
        </div>
        {payers.length > 1 && (
          <div class="payer-amounts">
            {payers.map((id) => (
              <label class="payer-row" key={id}>
                <span>{person(id).name} paid</span>
                <MoneyInput label={`${person(id).name} paid`} value={paid[id] ?? 0} onChange={(v) => update((d) => ({ ...d, paid: { ...paymentsOrEqual(d, split.billTotal), [id]: v } }))} />
              </label>
            ))}
            {customPaidSum !== split.billTotal && (
              <p class="alert warn small">
                Payments add up to {fmt(customPaidSum)}, not {fmt(split.billTotal)}. Using an equal split until they match.
              </p>
            )}
            {draft.paid && (
              <button class="link" onClick={() => update((d) => ({ ...d, paid: null }))}>
                Reset to equal
              </button>
            )}
          </div>
        )}
      </div>

      {payers.length === 0 ? (
        <p class="hint center">Tap who paid to see who owes whom.</p>
      ) : transfers.length === 0 ? (
        <p class="alert ok">Everyone is square.</p>
      ) : (
        <ul class="transfers" data-testid="transfers">
          {transfers.map((t, i) => (
            <li key={i} class="transfer">
              <div class="transfer-main">
                <Chip small person={person(t.from)} />
                <span class="arrow" role="img" aria-label="pays">
                  <Icon name="arrow" size={18} />
                </span>
                <Chip small person={person(t.to)} />
                <strong class="transfer-amt">{fmt(t.amount)}</strong>
              </div>
              <button class="upi-note" onClick={() => copy(upiNote(person(t.to).name, t.amount, draft.currency), `upi${i}`)} aria-label="Copy payment note">
                <span>UPI note: {upiNote(person(t.to).name, t.amount, draft.currency)}</span>
                <span class="copy-tag">{copied === `upi${i}` ? 'Copied' : 'Copy'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div class="card share">
        <div class="seg-label">Share summary</div>
        <pre class="share-text" data-testid="share-text">{text}</pre>
        <div class="row-actions">
          {typeof navigator !== 'undefined' && 'share' in navigator && (
            <button class="btn" onClick={() => navigator.share({ text }).catch(() => undefined)}>
              Share…
            </button>
          )}
          <button class="btn grow" onClick={props.onSave} aria-live="polite">
            {props.saved && <Icon name="check" size={18} />}
            {props.saved ? 'Saved on this device' : 'Save on this device'}
          </button>
        </div>
      </div>
      <ActionBar>
        <button class="btn primary big" onClick={() => copy(text, 'text')} data-testid="copy-text" aria-live="polite">
          {copied === 'text' && <Icon name="check" />}
          {copied === 'text' ? 'Copied' : 'Copy summary'}
        </button>
      </ActionBar>
    </section>
  );
}

function paymentsOrEqual(d: Draft, total: number): Record<string, number> {
  return d.paid ?? payerAmounts(total, d.payers);
}

// ---------------------------------------------------------------- history sheet

function HistorySheet(props: { onClose: () => void; onOpen: (d: Draft) => void }) {
  const [list, setList] = useState(storage.history());
  return (
    <div class="sheet-backdrop" onClick={props.onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="hist-h" onClick={(e) => e.stopPropagation()}>
        <div class="sheet-head">
          <h2 id="hist-h">Saved splits</h2>
          <button class="btn icon" aria-label="Close" onClick={props.onClose}>
            <Icon name="x" />
          </button>
        </div>
        {list.length === 0 ? (
          <Empty icon="folder" title="Nothing saved yet">
            <p>Splits you save stay in this browser only.</p>
          </Empty>
        ) : (
          <ul class="history">
            {list.map((h) => {
              const total = h.items.reduce((s, i) => s + i.total, 0) + h.charges.reduce((s, c) => s + c.amount, 0);
              return (
                <li key={h.id}>
                  <button class="history-open" onClick={() => props.onOpen(h)}>
                    <strong>{h.title || 'Untitled split'}</strong>
                    <span>
                      {h.date} · {h.people.length} people · {formatMoney(total, h.currency, localeFor(h.currency))}
                    </span>
                  </button>
                  <button class="btn icon danger" aria-label={`Delete ${h.title}`} onClick={() => setList(storage.deleteFromHistory(h.id))}>
                    <Icon name="x" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- app

export function App() {
  const [draft, setDraft] = useState<Draft>(() => storage.loadDraft() ?? emptyDraft());
  const [step, setStep] = useState<Step>(() => (draft.items.length ? 'items' : 'receipt'));
  const [history, setHistory] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [parseNote, setParseNote] = useState('');

  useEffect(() => storage.saveDraft(draft), [draft]);
  useEffect(() => window.scrollTo({ top: 0 }), [step]);

  const update = (fn: (d: Draft) => Draft) => {
    setDraft((d) => fn(d));
    setSavedId(null);
  };
  const fmt = (m: number) => formatMoney(m, draft.currency, localeFor(draft.currency));
  const split = useMemo(() => computeSplit(draft.items, draft.charges, draft.people, draft.assignments, draft.chargeMode), [draft]);

  const onParsed = (text: string) => {
    const parsed = parseReceipt(text);
    update((d) => draftFromParsed(d, parsed, text));
    setParseNote(parsed.items.length ? `Found ${parsed.items.length} item${parsed.items.length === 1 ? '' : 's'} and ${parsed.charges.length} charge${parsed.charges.length === 1 ? '' : 's'}.` : 'No items found in that text. Add them below.');
    setStep('items');
  };

  const newSplit = () => {
    setDraft((d) => ({ ...emptyDraft(d.currency), people: d.people }));
    setParseNote('');
    setStep('receipt');
  };

  const stepDone: Record<Step, boolean> = {
    receipt: draft.items.length > 0,
    items: draft.items.length > 0,
    people: draft.people.length > 0,
    settle: draft.payers.length > 0,
  };

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <span class="logo" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="28" height="28">
              <path d="M7 3h18v26l-3-2-3 2-3-2-3 2-3-2-3 2z" fill="currentColor" opacity=".18" />
              <path d="M7 3h18v26l-3-2-3 2-3-2-3 2-3-2-3 2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
              <path d="M16 8v16M11 12h10M11 20h10" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
          </span>
          <div>
            <h1>Receipt Split</h1>
            <p class="tagline">Private · on-device</p>
          </div>
        </div>
        <div class="top-actions">
          <select class="input currency" aria-label="Currency" value={draft.currency} onChange={(e) => update((d) => ({ ...d, currency: (e.currentTarget as HTMLSelectElement).value as Currency }))}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button class="btn icon" aria-label="Saved splits" title="Saved splits" onClick={() => setHistory(true)}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </div>
      </header>

      <nav class="steps" aria-label="Steps">
        <ol>
          {STEPS.map((s, i) => {
            const active = step === s.id;
            const done = stepDone[s.id] && !active;
            return (
              <li key={s.id} class={`step-item ${active ? 'active' : ''} ${done ? 'done' : ''}`}>
                <button class="step-tab" aria-current={active ? 'step' : undefined} onClick={() => setStep(s.id)} data-testid={`tab-${s.id}`}>
                  <span class="step-num" aria-hidden="true">
                    {done ? <Icon name="check" size={14} /> : i + 1}
                  </span>
                  <span class="step-label">
                    {s.label}
                    {done && <span class="sr"> (done)</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div class="layout">
        <main class="main">
          {parseNote && step === 'items' && (
            <p class="alert info" role="status">
              {parseNote}
            </p>
          )}
          {step === 'receipt' && (
            <ReceiptStep
              key={draft.id}
              draft={draft}
              onParsed={onParsed}
              next={() => setStep('items')}
              onManual={() => {
                if (!draft.items.length) update((d) => ({ ...d, items: [{ id: uid(), name: '', qty: 1, unitPrice: 0, total: 0 }] }));
                setStep('items');
              }}
            />
          )}
          {step === 'items' && <ItemsStep draft={draft} update={update} fmt={fmt} next={() => setStep('people')} />}
          {step === 'people' && <PeopleStep draft={draft} update={update} fmt={fmt} next={() => setStep('settle')} />}
          {step === 'settle' && (
            <SettleStep
              draft={draft}
              update={update}
              fmt={fmt}
              saved={savedId === draft.id}
              onSave={() => {
                storage.saveToHistory(draft);
                setSavedId(draft.id);
              }}
            />
          )}
        </main>

        <aside class="summary" aria-label="Summary">
          <div class="card">
            <div class="summary-head">
              <span>{draft.title || 'This bill'}</span>
              <strong>{fmt(split.billTotal)}</strong>
            </div>
            <div class="summary-sub">
              {draft.items.length} items · {draft.people.length} people
            </div>
            {split.people.length > 0 && (
              <ul class="summary-people">
                {split.people.map((s) => {
                  const p = draft.people.find((x) => x.id === s.personId)!;
                  return (
                    <li key={s.personId}>
                      <span class="dot" style={{ '--c': p.color } as Record<string, string>} aria-hidden="true">
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span class="grow">{p.name}</span>
                      <span>{fmt(s.total)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <button class="btn ghost" onClick={newSplit}>
            Start a new split
          </button>
        </aside>
      </div>

      <footer class="footer">
        <p>
          <strong>Private by design.</strong> Photos are read by OCR inside your browser; the receipt image, text and names never leave this device. Saved splits live in this browser's local storage and you can delete them anytime.
        </p>
        <p>
          <button class="link" onClick={newSplit}>
            New split
          </button>{' '}
          ·{' '}
          <button
            class="link"
            onClick={() => {
              if (confirm('Delete the current split and all saved splits from this browser?')) {
                storage.clearAll();
                setDraft(emptyDraft(draft.currency));
                setStep('receipt');
              }
            }}
          >
            Erase all data
          </button>{' '}
          · <a href="https://github.com/dcr6174/receipt-split">Source</a>
        </p>
      </footer>

      {history && (
        <HistorySheet
          onClose={() => setHistory(false)}
          onOpen={(d) => {
            setDraft(d);
            setHistory(false);
            setStep('settle');
          }}
        />
      )}
    </div>
  );
}
