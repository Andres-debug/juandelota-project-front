import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BASIC_TEMPLATES,
  DISTRIBUTIONS,
  exportSpec,
  fitGraphic,
  hitTest,
  inShootingOrder,
  isJpeg,
  moveCell,
  photoRect,
  placePhoto,
  resizeCell,
  resizeGraphic,
  withAspect,
} from './templates.ts';

const near = (actual, expected) => actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `${actual} != ${expected}`));

test('photos fill the first empty slot and never overwrite', () => {
  let slots = placePhoto([null, null, null], 'a');
  slots = placePhoto(slots, 'b');
  assert.deepEqual(slots, ['a', 'b', null]);
  assert.deepEqual(placePhoto([null, 'b', 'c'], 'd'), ['d', 'b', 'c']);
  assert.deepEqual(placePhoto(['a', 'b'], 'c'), ['a', 'b']);
});

test('every distribution covers the whole collage and stays inside it', () => {
  for (const { name, cells } of DISTRIBUTIONS) {
    const area = cells.reduce((sum, [, , w, h]) => sum + w * h, 0);
    assert.ok(Math.abs(area - 1) < 1e-9, name);
    for (const [x, y, w, h] of cells) assert.ok(x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9, name);
  }
});

test('bursts keep shooting order and RAW files are not JPEGs', () => {
  const burst = [
    { name: 'DSC_0003.JPG', date: 1000 },
    { name: 'DSC_0001.JPG', date: 1000 },
    { name: 'DSC_0002.JPG', date: 0 },
  ];
  assert.deepEqual(inShootingOrder(burst).map((p) => p.name), ['DSC_0002.JPG', 'DSC_0001.JPG', 'DSC_0003.JPG']);
  assert.ok(isJpeg('DSC_0001.JPG'));
  assert.ok(!isJpeg('DSC_0001.NEF'));
});

test('gaps are the same between photos and at the border', () => {
  const template = { ...BASIC_TEMPLATES[2], gap: 0.02 };
  const [a, b, c] = template.cells.map((cell) => photoRect(cell, template));
  near([a[0], b[0] - (a[0] + a[2]), 1 - (b[0] + b[2])], [0.02, 0.02, 0.02]);
  near([a[1], c[1] - (a[1] + a[3])], [0.02 * (4 / 3), 0.02 * (4 / 3)]);
});

test('moving and resizing snap and stay inside the collage', () => {
  near(moveCell([0, 0, 0.5, 0.5], 0.34, 9), [16 / 48, 0.5, 0.5, 0.5]);
  near(resizeCell([0.5, 0.5, 0.25, 0.25], 9, -9), [0.5, 0.5, 0.5, 4 / 48]);
});

test('graphics keep their proportions', () => {
  near(fitGraphic(4 / 3, 4 / 3), [0, 0, 1, 1]);
  near(fitGraphic(1, 4 / 3), [0.125, 0, 0.75, 1]);
  const [, y, w, h] = resizeGraphic([0, 0.5, 0.25, 0.25], 9, 1, 4 / 3);
  assert.ok(y + h <= 1 + 1e-9);
  near([(w * (4 / 3)) / h], [1]);
  const framed = { ...BASIC_TEMPLATES[0], graphics: [{ aspect: 4 / 3, cell: [0, 0, 1, 1], behind: false }] };
  near(withAspect(framed, 1).graphics[0].cell, [0, 0.125, 1, 0.75]);
});

test('a tap selects the smallest element under it', () => {
  assert.equal(hitTest([[0, 0, 1, 1], [0, 0, 0.5, 0.5]], 0.2, 0.2), 1);
  assert.equal(hitTest([[0, 0, 1, 1], [0, 0, 0.5, 0.5]], 0.8, 0.8), 0);
  assert.equal(hitTest([[0, 0, 0.5, 0.5]], 0.8, 0.8), -1);
});

test('the export draws background graphics, photos and frames in that order', () => {
  const graphic = (uri, behind) => ({ uri, preview: '', aspect: 1, cell: [0, 0, 1, 1], behind });
  const template = { ...BASIC_TEMPLATES[0], aspect: 9 / 16, graphics: [graphic('frame', false), graphic('back', true)] };
  const spec = exportSpec(template, ['a', 'b']);
  assert.deepEqual([spec.width, spec.height], [2025, 3600]);
  assert.deepEqual(spec.layers.map((l) => l.uri), ['back', 'a', 'b', 'frame']);
});
