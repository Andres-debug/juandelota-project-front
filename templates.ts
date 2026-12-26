/** [x, y, width, height] as fractions of the collage. */
export type Cell = [number, number, number, number];
export type Slots = (string | null)[];

export type Graphic = {
  /** Full-size PNG used for the export. */
  uri: string;
  /** Small PNG for the screen. */
  preview: string;
  /** Width / height. */
  aspect: number;
  cell: Cell;
  behind: boolean;
};

export type Template = {
  id: string;
  name: string;
  /** Width / height. */
  aspect: number;
  background: string;
  /** Space around photos and corner radius, as fractions of the collage width. */
  gap: number;
  radius: number;
  cells: Cell[];
  graphics: Graphic[];
};

export const FORMATS = [
  { name: 'Horizontal 4:3', aspect: 4 / 3 },
  { name: 'Vertical 3:4', aspect: 3 / 4 },
  { name: 'Cuadrado', aspect: 1 },
  { name: 'Historia 9:16', aspect: 9 / 16 },
];

export const DISTRIBUTIONS: { name: string; cells: Cell[] }[] = [
  { name: '1 foto', cells: grid(1, 1) },
  { name: '2 fotos', cells: grid(2, 1) },
  { name: '3 fotos', cells: [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1 / 2], [2 / 3, 1 / 2, 1 / 3, 1 / 2]] },
  { name: '4 fotos', cells: grid(2, 2) },
  { name: '6 fotos', cells: grid(3, 2) },
];

export const BASIC_TEMPLATES: Template[] = DISTRIBUTIONS.slice(1).map(({ name, cells }) => ({
  id: name,
  name,
  aspect: 4 / 3,
  background: '#FFFFFF',
  gap: 0,
  radius: 0,
  cells,
  graphics: [],
}));

const EXPORT_LONG_SIDE = 3600;
// Divisible by 2, 3 and 4, so halves, thirds and quarters line up by hand.
const GRID = 48;
const MIN_SIZE = 4 / GRID;
const EDGE = 1e-6;

function grid(columns: number, rows: number): Cell[] {
  return Array.from({ length: columns * rows }, (_, i) => [
    (i % columns) / columns,
    Math.floor(i / columns) / rows,
    1 / columns,
    1 / rows,
  ]);
}

const snap = (value: number) => Math.round(value * GRID) / GRID;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export function moveCell([x, y, w, h]: Cell, dx: number, dy: number): Cell {
  return [clamp(snap(x + dx), 0, 1 - w), clamp(snap(y + dy), 0, 1 - h), w, h];
}

export function resizeCell([x, y, w, h]: Cell, dx: number, dy: number): Cell {
  return [x, y, clamp(snap(w + dx), MIN_SIZE, 1 - x), clamp(snap(h + dy), MIN_SIZE, 1 - y)];
}

/** Resizes by width and keeps the graphic's proportions. */
export function resizeGraphic([x, y, w]: Cell, dx: number, graphicAspect: number, aspect: number): Cell {
  const width = Math.min(clamp(snap(w + dx), MIN_SIZE, 1 - x), ((1 - y) * graphicAspect) / aspect);
  return [x, y, width, (width * aspect) / graphicAspect];
}

/** The largest centered cell that keeps the graphic's proportions. */
export function fitGraphic(graphicAspect: number, aspect: number): Cell {
  const w = Math.min(1, graphicAspect / aspect);
  const h = Math.min(1, aspect / graphicAspect);
  return [(1 - w) / 2, (1 - h) / 2, w, h];
}

export function withAspect(template: Template, aspect: number): Template {
  const graphics = template.graphics.map((graphic) => {
    const fitted = fitGraphic(graphic.aspect, template.aspect).every((v, i) => Math.abs(v - graphic.cell[i]) < EDGE);
    return {
      ...graphic,
      cell: fitted ? fitGraphic(graphic.aspect, aspect) : resizeGraphic(graphic.cell, 0, graphic.aspect, aspect),
    };
  });
  return { ...template, aspect, graphics };
}

/** Where the photo is drawn: neighbours share one gap and the border gets a whole one. */
export function photoRect([x, y, w, h]: Cell, { gap, aspect }: Template): Cell {
  const gapY = gap * aspect;
  const left = x + (x < EDGE ? gap : gap / 2);
  const top = y + (y < EDGE ? gapY : gapY / 2);
  const right = x + w - (x + w > 1 - EDGE ? gap : gap / 2);
  const bottom = y + h - (y + h > 1 - EDGE ? gapY : gapY / 2);
  return [left, top, right - left, bottom - top];
}

/** The smallest element under the point, so a full-size frame does not hide the photos below it. */
export function hitTest(cells: Cell[], px: number, py: number): number {
  let best = -1;
  cells.forEach(([x, y, w, h], i) => {
    const inside = px >= x && px <= x + w && py >= y && py <= y + h;
    if (inside && (best === -1 || w * h < cells[best][2] * cells[best][3])) best = i;
  });
  return best;
}

export function exportSpec(template: Template, photos: string[]) {
  const { aspect, background, radius, cells, graphics } = template;
  const layer = ({ uri, cell }: Graphic) => ({ uri, rect: cell, radius: 0 });
  return {
    width: Math.round(aspect >= 1 ? EXPORT_LONG_SIDE : EXPORT_LONG_SIDE * aspect),
    height: Math.round(aspect >= 1 ? EXPORT_LONG_SIDE / aspect : EXPORT_LONG_SIDE),
    background,
    layers: [
      ...graphics.filter((g) => g.behind).map(layer),
      ...photos.map((uri, i) => ({ uri, rect: photoRect(cells[i], template), radius })),
      ...graphics.filter((g) => !g.behind).map(layer),
    ],
  };
}

export function isHexColor(value: string) {
  return /^#[0-9a-f]{6}$/i.test(value);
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
