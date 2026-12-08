import { describe, expect, it } from 'vitest';
import { otsuThreshold, preprocessPixels, stretchContrast, toGray } from '../src/image';

const rgba = (pixels: [number, number, number][]) => new Uint8ClampedArray(pixels.flatMap(([r, g, b]) => [r, g, b, 255]));

describe('image preprocessing', () => {
  it('converts colour to luminance gray', () => {
    expect([...toGray(rgba([[255, 255, 255], [0, 0, 0], [255, 0, 0]]))]).toEqual([255, 0, 76]);
  });

  it('stretches a washed-out photo to the full range', () => {
    const gray = new Uint8ClampedArray([100, 110, 120, 130, 140, 150]);
    const out = stretchContrast(gray, 1, 0);
    expect(out[0]).toBe(0);
    expect(out[5]).toBe(255);
  });

  it('finds a threshold between ink and paper and binarises', () => {
    const data = rgba([...Array(50).fill([40, 40, 40]), ...Array(50).fill([200, 195, 190])]);
    const gray = toGray(data);
    const t = otsuThreshold(gray);
    expect(t).toBeGreaterThanOrEqual(40);
    expect(t).toBeLessThan(195);
    preprocessPixels(data, { contrast: 1.2, binarize: true });
    expect(new Set(data.filter((_, i) => i % 4 === 0))).toEqual(new Set([0, 255]));
    expect(data[3]).toBe(255); // alpha untouched
  });
});
