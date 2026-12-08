/**
 * Image clean-up before OCR. The pixel functions are pure (RGBA arrays in, out)
 * so they can be unit-tested without a canvas.
 */

export interface PreprocessOptions {
  /** Extra contrast on top of auto-levels, 1 = none, 2 = strong. */
  contrast: number;
  /** Convert to pure black/white using Otsu's threshold. */
  binarize: boolean;
}

/** In-place: RGBA -> luminance gray (Rec. 601), alpha kept. Returns the gray channel. */
export function toGray(data: Uint8ClampedArray): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(data.length / 4);
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    gray[j] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }
  return gray;
}

/** Percentile-based auto-levels plus a contrast boost around mid-gray. */
export function stretchContrast(gray: Uint8ClampedArray, contrast = 1, clip = 0.01): Uint8ClampedArray {
  const hist = new Array<number>(256).fill(0);
  for (const v of gray) hist[v]++;
  const n = gray.length;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255; lo++) if ((acc += hist[lo]) > n * clip) break;
  for (let acc = 0; hi > 0; hi--) if ((acc += hist[hi]) > n * clip) break;
  const out = new Uint8ClampedArray(n);
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < n; i++) {
    const norm = (gray[i] - lo) / range; // 0..1
    out[i] = Math.round(((norm - 0.5) * contrast + 0.5) * 255);
  }
  return out;
}

/** Otsu's method: threshold maximising between-class variance. */
export function otsuThreshold(gray: Uint8ClampedArray): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of gray) hist[v]++;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Full pipeline on an RGBA buffer, writing gray (or B/W) back into it. */
export function preprocessPixels(data: Uint8ClampedArray, opts: PreprocessOptions): void {
  let gray = stretchContrast(toGray(data), opts.contrast);
  if (opts.binarize) {
    const t = otsuThreshold(gray);
    gray = gray.map((v) => (v > t ? 255 : 0));
  }
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    data[i] = data[i + 1] = data[i + 2] = gray[j];
  }
}

export interface Crop {
  /** Fractions of width/height trimmed from each side, 0..0.45. */
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface RenderOptions extends PreprocessOptions {
  rotation: 0 | 90 | 180 | 270;
  crop: Crop;
  /** Apply grayscale/contrast (off = original colours, for the preview toggle). */
  enhance: boolean;
}

/** Draw the source image rotated + cropped + cleaned into a canvas sized for OCR. */
export function renderForOcr(img: CanvasImageSource & { width: number; height: number }, opts: RenderOptions, maxSide = 2000): HTMLCanvasElement {
  const { width: w0, height: h0 } = img;
  const sx = Math.round(w0 * opts.crop.left);
  const sy = Math.round(h0 * opts.crop.top);
  const sw = Math.max(1, Math.round(w0 * (1 - opts.crop.left - opts.crop.right)));
  const sh = Math.max(1, Math.round(h0 * (1 - opts.crop.top - opts.crop.bottom)));
  const rotated = opts.rotation === 90 || opts.rotation === 270;
  const outW0 = rotated ? sh : sw;
  const outH0 = rotated ? sw : sh;
  // Downscale huge phone photos; upscale tiny ones so glyphs are ~30px tall.
  const scale = Math.min(maxSide / Math.max(outW0, outH0), Math.max(1, 1000 / Math.min(outW0, outH0)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(outW0 * scale);
  canvas.height = Math.round(outH0 * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((opts.rotation * Math.PI) / 180);
  const dw = (rotated ? canvas.height : canvas.width);
  const dh = (rotated ? canvas.width : canvas.height);
  ctx.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (opts.enhance) {
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    preprocessPixels(imageData.data, opts);
    ctx.putImageData(imageData, 0, 0);
  }
  return canvas;
}
