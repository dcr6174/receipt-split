# Receipt Split

Split a restaurant bill from a photo or typed text. Try it without a camera using **Type it instead → Paste sample text → Find items**. Check for six dishes and a **₹1,865.00** total. Add two people and leave all dishes unassigned. Each person should owe **₹932.50**.

For a fraction of a unit, both `,50` and `.50` mean fifty minor units. Check every scanned price before sharing.

Receipt Split reads a restaurant receipt with OCR **on your phone**, lets you assign each item to one or more people, spreads tax, service charge, tip and discounts fairly, and tells everyone who pays whom. The photo, the text and the names never leave your device.

<p align="center">
  <img src="docs/screenshot-mobile-start.png" alt="Start screen on a phone" width="260">
  <img src="docs/screenshot-mobile.png" alt="Settle-up screen on a phone" width="260">
  <img src="docs/screenshot-mobile-dark.png" alt="Assigning items on a phone, dark mode" width="260">
</p>

![Assigning items on desktop](docs/screenshot-desktop.png)

![Settle-up on desktop, dark mode](docs/screenshot-desktop-dark.png)

## How it works

1. **Receipt**: take a photo, pick an image, *try the sample*, paste the receipt text, or type items by hand. OCR is a helper, never required.
2. **Items**: check what was found. Every line is editable. If the items don't add up to the printed subtotal or total, it says so and shows the difference.
3. **People**: add names, then tap people on each item. Shared dishes split equally between everyone tapped, or switch to custom shares (2 slices vs 1).
4. **Settle**: per-person totals, who paid (one person or several), a suggested list of transfers, and a summary you can copy into WhatsApp.

## What's inside

| Part | How |
| --- | --- |
| OCR | [tesseract.js](https://github.com/naptha/tesseract.js) v5 in a Web Worker. The worker, WASM core and English model (3 MB) are served from this site, not a CDN |
| Image clean-up | Canvas: rotate, crop, grayscale, percentile auto-levels, contrast, optional Otsu black/white |
| Receipt parser | Pure TypeScript. Line items (name, qty, unit price, line total), subtotal, GST / CGST / SGST / VAT / cess, service charge, tip, discounts, round-off and total. Handles OCR noise: `O` for `0`, `l` for `1`, `120 .00`, `₹ / Rs / INR / $ / € / £`, Indian `1,23,456.00` and European `1.234,56` grouping, `2 @ 120.00`, `2 x 120.00`, `x2`, names and numbers split across lines, "Total GST" summary lines, payment and header lines |
| Fair shares | Tax, service, tip and discounts proportional to what each person ordered, or split equally |
| Exact rounding | Largest-remainder method, so per-person totals always add up to the bill to the paisa |
| Settle-up | Greedy debt simplification (largest debtor pays largest creditor), at most n-1 transfers |
| Sharing | Plain-text summary plus a note per transfer like `Pay Asha ₹919.27`. No payment links are generated |
| Currency | INR by default; USD, EUR, GBP, AED, SGD, AUD, CAD via `Intl.NumberFormat` |
| Storage | Current split and saved splits in `localStorage` on this device. "Erase all data" clears it |

All money is held as integers in minor units (paise / cents), so nothing drifts.

## Privacy

- No server, no account, no analytics, no third-party requests. A Content-Security-Policy restricts the page to its own origin.
- Receipt photos are processed in memory in your browser and are never stored or uploaded.
- The OCR model is downloaded once from the same site and cached by the browser.

## Develop

Use Node.js 22, as in CI, and npm. Open the local URL printed by Vite.

```bash
npm ci
npm run dev      # copies OCR assets into public/ocr, starts a local server
npm test         # unit tests covering parser (clean, real OCR output, noisy text), rounding, allocation, settle-up
npm run build    # static site in dist/
```

The logic lives in pure modules with no DOM access: [`src/parser.ts`](src/parser.ts), [`src/money.ts`](src/money.ts), [`src/split.ts`](src/split.ts), [`src/settle.ts`](src/settle.ts) and [`src/share.ts`](src/share.ts). The UI is [Preact](https://preactjs.com/) in [`src/app.tsx`](src/app.tsx).

The sample receipt ([`public/sample-receipt.jpg`](public/sample-receipt.jpg)) is for a fictional restaurant. It is rendered from [`src/sample/sample-receipt.txt`](src/sample/sample-receipt.txt) by `python3 scripts/make-sample.py` (Pillow + DejaVu Sans Mono), and [`test/fixtures`](test/fixtures) holds its expected parse and the real tesseract output for it.

## Ideas

- Hindi and other Indian-language OCR models as optional downloads
- Detect the receipt edges and straighten the photo automatically
- Running balances across several bills for trips and flatmates

## License

MIT
