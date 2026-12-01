import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Jimp } from 'jimp';
import {
  blurMetric,
  blurMetricFromBuffer,
  buildImageTips,
  isBlurry,
  isSmallOrStrip,
  looksLikeErrorText,
} from './imageCheck';
import { getDef } from '../settings/registry';

const DEFAULT_THRESHOLD = getDef('help.imageTips.blurThreshold').default as number;

function rng(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/** A breadboard-like scene: light board, a grid of holes, wires and parts. */
function scene(width: number, height: number, contrast = 1) {
  const r = rng(7);
  const img = new Jimp({ width, height, color: 0xd8d4c8ff });
  const level = (v: number) => Math.round(128 + (v - 128) * contrast);
  const set = (x: number, y: number, v: number) => {
    if (x >= 0 && y >= 0 && x < width && y < height)
      img.setPixelColor(((v << 24) | (v << 16) | (v << 8) | 0xff) >>> 0, x, y);
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) set(x, y, level(200 + Math.floor(r() * 10)));
  const pitch = Math.round(width / 60);
  for (let gy = pitch; gy < height; gy += pitch)
    for (let gx = pitch; gx < width; gx += pitch)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) set(gx + dx, gy + dy, level(60));
  for (let k = 0; k < 20; k++) {
    const [x0, y0, x1, y1] = [r() * width, r() * height, r() * width, r() * height];
    const c = level(Math.floor(r() * 120));
    for (let t = 0; t < 1; t += 0.001) {
      const x = Math.round(x0 + (x1 - x0) * t);
      const y = Math.round(y0 + (y1 - y0) * t);
      for (let d = -2; d <= 2; d++) {
        set(x + d, y, c);
        set(x, y + d, c);
      }
    }
  }
  return img;
}

async function metricOf(blurRadius: number, contrast = 1) {
  const img = scene(800, 600, contrast);
  if (blurRadius > 0) img.blur(blurRadius);
  return blurMetricFromBuffer(await img.getBuffer('image/png'));
}

test('blurMetric: a flat image has no Laplacian energy, a checkerboard has a lot', () => {
  const flat = new Array(100).fill(128);
  assert.equal(blurMetric(flat, 10, 10).laplacianVariance, 0);
  const checker = Array.from({ length: 100 }, (_, i) => ((i % 10) + Math.floor(i / 10)) % 2 ? 255 : 0);
  assert.ok(blurMetric(checker, 10, 10).laplacianVariance > 10_000);
  assert.ok(blurMetric(checker, 10, 10).std > 100);
});

test('the blur metric separates sharp, slightly soft and heavily blurred photos', async () => {
  const sharp = (await metricOf(0))!;
  const soft = (await metricOf(2))!; // ~1 px of softness at display size: normal phone photo
  const blurred = (await metricOf(10))!; // ~6 px at display size: unreadable
  assert.ok(sharp.laplacianVariance > soft.laplacianVariance);
  assert.ok(soft.laplacianVariance > blurred.laplacianVariance);
  assert.ok(sharp.laplacianVariance > 200, `sharp ${sharp.laplacianVariance}`);
  assert.equal(isBlurry(sharp, DEFAULT_THRESHOLD), false);
  assert.equal(isBlurry(soft, DEFAULT_THRESHOLD), false, `soft ${soft.laplacianVariance}`);
  assert.equal(isBlurry(blurred, DEFAULT_THRESHOLD), true, `blurred ${blurred.laplacianVariance}`);
});

test('a slightly soft, low-contrast photo is still not flagged', async () => {
  const m = (await metricOf(2, 0.5))!;
  assert.equal(isBlurry(m, DEFAULT_THRESHOLD), false, `${m.laplacianVariance}`);
});

test('dark or flat images, small images and a zero threshold are never called blurry', async () => {
  assert.equal(isBlurry({ laplacianVariance: 0.5, std: 4 }, DEFAULT_THRESHOLD), false);
  assert.equal(isBlurry({ laplacianVariance: 0.5, std: 50 }, 0), false);
  assert.equal(isBlurry(null, DEFAULT_THRESHOLD), false);
  const tiny = new Jimp({ width: 200, height: 150, color: 0x808080ff });
  assert.equal(await blurMetricFromBuffer(await tiny.getBuffer('image/png')), null);
});

test('isSmallOrStrip: small images and one-line crops, not normal photos or screenshots', () => {
  assert.equal(isSmallOrStrip(420, 300), true);
  assert.equal(isSmallOrStrip(1200, 80), true);
  assert.equal(isSmallOrStrip(900, 180), true);
  assert.equal(isSmallOrStrip(1920, 1080), false);
  assert.equal(isSmallOrStrip(4032, 3024), false);
  assert.equal(isSmallOrStrip(1200, 400), false);
  assert.equal(isSmallOrStrip(null, null), false);
});

test('looksLikeErrorText: compiler and upload output, not ordinary text', () => {
  assert.ok(looksLikeErrorText("sketch.ino:5:3: error: 'x' was not declared in this scope"));
  assert.ok(looksLikeErrorText('Compilation error: exit status 1'));
  assert.ok(looksLikeErrorText('avrdude: stk500_recv(): programmer is not responding'));
  assert.ok(!looksLikeErrorText('void setup() { pinMode(13, OUTPUT); }'));
  assert.ok(!looksLikeErrorText('Arduino Uno R3 with a breadboard'));
});

test('buildImageTips: only the tips that apply, plain wording', () => {
  assert.equal(buildImageTips({ errorScreenshot: false, blurry: false }), null);
  const one = buildImageTips({ errorScreenshot: true, blurry: false })!;
  assert.match(one, /Copy error messages/);
  assert.doesNotMatch(one, /wiring diagram/);
  const both = buildImageTips({ errorScreenshot: true, blurry: true })!;
  assert.match(both, /wiring diagram/);
  assert.ok(!both.includes('!') && !both.includes('—'));
});
