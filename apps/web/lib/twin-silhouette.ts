/**
 * The "digital you": a right-facing head-and-shoulders profile, authored as a
 * single filled path in a 600x700 viewBox. Drawn with Path2D to an offscreen
 * canvas and sampled into points — same-origin by construction, so getImageData
 * never taints the canvas (an external photo would) and there's no extra request
 * before the effect can run.
 */
const VIEWBOX_W = 600;
const VIEWBOX_H = 700;

// Crown → forehead → brow → nose → lips → chin → front neck → shoulders →
// (bottom) → back shoulder → nape → back of skull → crown. Hand-tuned to read
// as a face profile at hero scale; refine coordinates if the features look off.
const PROFILE_PATH =
  'M290 70 ' +
  'C360 70 416 110 432 182 ' + // forehead / front of skull down to brow
  'C438 206 432 224 430 240 ' + // brow ridge → bridge dip
  'C452 252 486 276 500 298 ' + // nose ridge out to the tip
  'C504 310 478 314 460 316 ' + // tip back under to the nostril
  'C452 324 460 332 464 340 ' + // philtrum → upper lip
  'C450 345 442 345 436 348 ' + // mouth line
  'C448 355 460 360 460 372 ' + // lower lip
  'C460 390 444 398 446 412 ' + // chin point
  'C448 434 462 454 460 484 ' + // under chin → front of neck
  'C458 524 502 542 550 568 ' + // neck → front shoulder
  'C578 584 592 614 594 650 ' + // shoulder slope
  'L594 700 ' + // down to bottom-right
  'L10 700 ' + // bottom edge
  'L10 650 ' + // up the bottom-left
  'C12 614 34 586 94 566 ' + // back shoulder
  'C148 548 176 536 182 506 ' + // trapezius → back of neck
  'C188 482 170 470 160 450 ' + // nape → base of skull
  'C144 420 138 398 142 368 ' + // base of skull
  'C130 300 124 222 156 160 ' + // back of head curving up
  'C184 104 230 70 290 70 ' + // up to the crown
  'Z';

export interface SamplePoint {
  /** x in sampled-canvas CSS px */
  x: number;
  /** y in sampled-canvas CSS px */
  y: number;
  /** true when on the silhouette boundary — used for the teal edge ignition */
  edge: boolean;
}

/** Fractional box (0..1 of width/height) the face is fit into via "contain". */
export interface FaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SampleOptions {
  width: number;
  height: number;
  /** sampling stride in px — larger = sparser = more premium */
  gap: number;
  box?: FaceBox;
}

/** Draw the filled profile, contained (aspect-preserved) into the given px box. */
export function drawProfileSilhouette(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const path = new Path2D(PROFILE_PATH);
  const scale = Math.min(w / VIEWBOX_W, h / VIEWBOX_H);
  const offsetX = x + (w - VIEWBOX_W * scale) / 2;
  const offsetY = y + (h - VIEWBOX_H * scale) / 2;
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.fill(path);
  ctx.restore();
}

/** Sample the silhouette into a sparse point cloud, flagging boundary points. */
export function sampleSilhouette(opts: SampleOptions): SamplePoint[] {
  const { width, height, gap } = opts;
  if (width <= 0 || height <= 0 || gap <= 0) return [];

  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const ctx = off.getContext('2d');
  if (!ctx) return [];

  const box = opts.box ?? { x: 0, y: 0, w: 1, h: 1 };
  ctx.fillStyle = '#fff';
  drawProfileSilhouette(ctx, box.x * width, box.y * height, box.w * width, box.h * height);

  const data = ctx.getImageData(0, 0, width, height).data;
  const cols = Math.ceil(width / gap) + 1;
  const filled = new Set<number>();
  const cells: { gx: number; gy: number }[] = [];

  for (let y = 0; y < height; y += gap) {
    for (let x = 0; x < width; x += gap) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0;
      if (alpha > 128) {
        const gx = Math.round(x / gap);
        const gy = Math.round(y / gap);
        filled.add(gy * cols + gx);
        cells.push({ gx, gy });
      }
    }
  }

  const points: SamplePoint[] = [];
  for (const { gx, gy } of cells) {
    const edge =
      !filled.has(gy * cols + (gx - 1)) ||
      !filled.has(gy * cols + (gx + 1)) ||
      !filled.has((gy - 1) * cols + gx) ||
      !filled.has((gy + 1) * cols + gx);
    points.push({ x: gx * gap, y: gy * gap, edge });
  }
  return points;
}
