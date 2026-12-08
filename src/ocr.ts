/**
 * On-device OCR with tesseract.js. The worker, WASM core and English model are
 * served from this site (copied into /ocr at build time) — no CDN, no upload.
 */
import type { Worker } from 'tesseract.js';

export interface OcrProgress {
  status: string;
  /** 0..1 */
  progress: number;
}

let workerPromise: Promise<Worker> | null = null;
let progressListener: ((p: OcrProgress) => void) | null = null;

function assetUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = await import('tesseract.js');
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: assetUrl('ocr/worker.min.js'),
        corePath: assetUrl('ocr/'),
        langPath: assetUrl('ocr/'),
        workerBlobURL: false,
        logger: (m: { status: string; progress: number }) => progressListener?.({ status: m.status, progress: m.progress }),
      });
      await worker.setParameters({ preserve_interword_spaces: '1' });
      return worker;
    })();
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }
  return workerPromise;
}

export async function recognize(canvas: HTMLCanvasElement, onProgress: (p: OcrProgress) => void): Promise<string> {
  progressListener = onProgress;
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas);
    return data.text;
  } finally {
    progressListener = null;
  }
}

export function friendlyStatus(status: string): string {
  if (/loading tesseract core/.test(status)) return 'Loading OCR engine';
  if (/language|traineddata/.test(status)) return 'Loading English model';
  if (/initializ/.test(status)) return 'Starting up';
  if (/recognizing/.test(status)) return 'Reading text';
  return status.charAt(0).toUpperCase() + status.slice(1);
}
