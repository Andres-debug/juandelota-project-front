/** [x, y, width, height] as fractions of the 4:3 collage. */
export type Cell = [number, number, number, number];
export type Layout = { name: string; cells: Cell[] };
export type Slots = (string | null)[];

export const LAYOUTS: Layout[] = [
  { name: '2 fotos', cells: [[0, 0, 1 / 2, 1], [1 / 2, 0, 1 / 2, 1]] },
  { name: '3 fotos', cells: [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1 / 2], [2 / 3, 1 / 2, 1 / 3, 1 / 2]] },
  { name: '4 fotos', cells: grid(2, 2) },
  { name: '6 fotos', cells: grid(3, 2) },
];

function grid(columns: number, rows: number): Cell[] {
  return Array.from({ length: columns * rows }, (_, i) => [
    (i % columns) / columns,
    Math.floor(i / columns) / rows,
    1 / columns,
    1 / rows,
  ]);
}

/** Puts the photo in the first empty slot; a full collage stays as it is. */
export function placePhoto(slots: Slots, uri: string): Slots {
  const empty = slots.indexOf(null);
  return empty === -1 ? slots : slots.map((slot, i) => (i === empty ? uri : slot));
}

export function isJpeg(name: string) {
  return /\.jpe?g$/i.test(name);
}

/** The camera's clock has one-second resolution, so names break ties within a burst. */
export function inShootingOrder<T extends { name: string; date: number }>(photos: T[]): T[] {
  return [...photos].sort((a, b) => a.date - b.date || a.name.localeCompare(b.name));
}
