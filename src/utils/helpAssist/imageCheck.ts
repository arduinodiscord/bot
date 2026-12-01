/**
 * Image checks for help posts: tiny or cropped error screenshots, and photos
 * too blurry to read. The measurement and decision logic here is pure; the
 * Discord fetching lives in imageInspector.ts.
 */
import { Jimp, intToRGBA } from 'jimp';
import { decodeErrors } from './errorDecoder';

/** Side the blur metric is measured at: about the size Discord shows an image inline. */
export const BLUR_SIZE = 512;
/** Images smaller than this (longest side) are not judged for blur. */
export const MIN_BLUR_SIDE = 300;
/**
 * Below this greyscale standard deviation the image is too dark or flat for
 * the blur metric to mean anything (a sharp but dark photo also has a low
 * Laplacian variance), so it is never called blurry.
 */
export const MIN_CONTRAST_STD = 10;

/**
 * Whether an image's size looks like a cropped screenshot of an error: small
 * (longest side under 500 px), or a wide, short strip like a single line of
 * IDE output. Size alone never triggers the tip; OCR must also find error text.
 */
export function isSmallOrStrip(width: number | null, height: number | null): boolean {
  if (!width || !height) return false;
  if (Math.max(width, height) < 500) return true;
  return width >= 4 * height && height <= 200;
}

const IDE_ERROR_WORDS = /\berror:|exit status \d|\bavrdude\b|Compilation error|Error compiling|fatal error|was not declared|Guru Meditation/i;

/** Whether OCR text reads like compiler / IDE / upload error output. */
export function looksLikeErrorText(text: string): boolean {
  return IDE_ERROR_WORDS.test(text) || decodeErrors(text).length > 0;
}

export interface BlurMetric {
  /** Variance of the 4-neighbour Laplacian: higher means sharper. */
  laplacianVariance: number;
  /** Standard deviation of the greyscale values: contrast. */
  std: number;
}

/**
 * Variance of the Laplacian over a greyscale image (row-major, 0-255). The
 * classic focus measure: edges give large second derivatives, blur flattens
 * them.
 */
export function blurMetric(grey: ArrayLike<number>, width: number, height: number): BlurMetric {
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < width * height; i++) {
    sum += grey[i];
    sumSq += grey[i] * grey[i];
  }
  const n = width * height;
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));

  let lSum = 0;
  let lSumSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const l = grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width] - 4 * grey[i];
      lSum += l;
      lSumSq += l * l;
      count++;
    }
  if (count === 0) return { laplacianVariance: 0, std };
  const lMean = lSum / count;
  return { laplacianVariance: lSumSq / count - lMean * lMean, std };
}

/**
 * Blur metric of an encoded image, measured with its longest side scaled to
 * {@link BLUR_SIZE} (never upscaled). Null when the image is too small to judge.
 */
export async function blurMetricFromBuffer(buffer: Buffer): Promise<BlurMetric | null> {
  const image = await Jimp.read(buffer);
  const { width, height } = image.bitmap;
  if (Math.max(width, height) < MIN_BLUR_SIDE) return null;
  if (Math.max(width, height) > BLUR_SIZE)
    image.resize(width >= height ? { w: BLUR_SIZE } : { h: BLUR_SIZE });
  image.greyscale();
  const w = image.bitmap.width;
  const h = image.bitmap.height;
  const grey = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) grey[y * w + x] = intToRGBA(image.getPixelColor(x, y)).r;
  return blurMetric(grey, w, h);
}

/** Whether a measured image is clearly too blurry to read. Threshold 0 disables. */
export function isBlurry(metric: BlurMetric | null, threshold: number): boolean {
  if (!metric || threshold <= 0) return false;
  if (metric.std < MIN_CONTRAST_STD) return false;
  return metric.laplacianVariance < threshold;
}

export interface ImageFindings {
  /** A small/cropped screenshot whose text reads like an error. */
  errorScreenshot: boolean;
  /** A photo too blurry to read. */
  blurry: boolean;
}

/**
 * The tip text for whatever was found, or null when nothing applies. Short,
 * plain, and only the tips that apply.
 */
export function buildImageTips(findings: ImageFindings): string | null {
  const tips: string[] = [];
  if (findings.errorScreenshot)
    tips.push(
      "- Copy the error text from the IDE (the 'Copy error messages' button) and paste it in a code block instead of a screenshot."
    );
  if (findings.blurry)
    tips.push(
      '- The photo is hard to read. A sharper, well lit photo helps, and a wiring diagram (Wokwi, Fritzing or hand-drawn) is easier to follow than a photo of a breadboard.'
    );
  if (tips.length === 0) return null;
  return ['Some tips so helpers can read this:', ...tips].join('\n');
}
