import assert from 'node:assert/strict';
import { test } from 'node:test';

import { inShootingOrder, isJpeg, LAYOUTS, placePhoto } from './layouts.ts';

test('photos fill the first empty slot and never overwrite', () => {
  let slots = placePhoto([null, null, null], 'a');
  slots = placePhoto(slots, 'b');
  assert.deepEqual(slots, ['a', 'b', null]);
  assert.deepEqual(placePhoto([null, 'b', 'c'], 'd'), ['d', 'b', 'c']);
  assert.deepEqual(placePhoto(['a', 'b'], 'c'), ['a', 'b']);
});

test('every layout covers the whole collage and stays inside it', () => {
  for (const { name, cells } of LAYOUTS) {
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
