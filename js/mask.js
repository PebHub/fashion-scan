// Work on masks: one byte per pixel, 0 for background to 255 for the garment. Nothing here needs
// a page, so the worker uses it too.

const KEPT = 128; // from here on a pixel counts as garment
const PART = 0.15; // a separate shape this big, compared to the largest, belongs too: a second shoe
const HOLE = 0.003; // holes smaller than this part of the garment are closed
const SPECK = 0.00005; // changes smaller than this part of the photo are ignored
const EDGE = 4; // how many pixels wide a soft edge can be

/** The model's certainty, 0 to 1, as a mask with a narrow soft edge. */
export function softEdge(certainty) {
  const alpha = new Uint8ClampedArray(certainty.length);
  for (let i = 0; i < certainty.length; i++) {
    const t = Math.min(1, Math.max(0, (certainty[i] - 0.3) / 0.4));
    alpha[i] = 255 * t * t * (3 - 2 * t);
  }
  return alpha;
}

/** Calls [visit] for the up to four pixels next to [i]. */
function around(i, width, size, visit) {
  const x = i % width;
  if (x > 0) visit(i - 1);
  if (x < width - 1) visit(i + 1);
  if (i >= width) visit(i - width);
  if (i < size - width) visit(i + width);
}

/** Numbers the connected shapes, garment and background, from 1. */
function shapesOf(alpha, width) {
  const size = alpha.length;
  const label = new Int32Array(size);
  const stack = new Int32Array(size);
  const shapes = [null];
  for (let from = 0; from < size; from++) {
    if (label[from]) continue;
    const inside = alpha[from] >= KEPT;
    const shape = { inside, area: 0, edge: false };
    const number = shapes.push(shape) - 1;
    let top = 0;
    stack[top++] = from;
    label[from] = number;
    while (top) {
      const i = stack[--top];
      const x = i % width;
      shape.area++;
      if (x === 0 || x === width - 1 || i < width || i >= size - width) shape.edge = true;
      around(i, width, size, (n) => {
        if (label[n] || alpha[n] >= KEPT !== inside) return;
        label[n] = number;
        stack[top++] = n;
      });
    }
  }
  return { label, shapes };
}

/** Takes loose bits out of [alpha] and closes tiny holes, in place. */
export function tidy(alpha, width) {
  const { label, shapes } = shapesOf(alpha, width);
  const garments = shapes.filter((s) => s?.inside);
  if (!garments.length) return alpha.fill(0);
  const largest = Math.max(...garments.map((s) => s.area));
  const stays = shapes.map((s) => !!s && (s.inside ? s.area >= largest * PART : !s.edge && s.area < largest * HOLE));
  const size = alpha.length;
  const done = new Uint8Array(size);
  const stack = new Int32Array(size);
  let top = 0;
  for (let i = 0; i < size; i++) {
    if (!stays[label[i]]) continue;
    if (!shapes[label[i]].inside) alpha[i] = 255;
    done[i] = 1;
    stack[top++] = i;
  }
  // The soft edge belongs too: from the garment outwards, as long as it keeps fading.
  while (top) {
    const i = stack[--top];
    around(i, width, size, (n) => {
      if (done[n] || !alpha[n] || alpha[n] >= KEPT || alpha[n] > alpha[i]) return;
      done[n] = 1;
      stack[top++] = n;
    });
  }
  for (let i = 0; i < size; i++) if (!done[i]) alpha[i] = 0;
  return alpha;
}

/** The box around the garment, or null if there is none. */
export function boundsOf(alpha, width) {
  let [left, right, top, bottom] = [width, -1, -1, -1];
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < KEPT) continue;
    const x = i % width;
    if (x < left) left = x;
    if (x > right) right = x;
    bottom = Math.floor(i / width);
    if (top < 0) top = bottom;
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Takes over into [alpha] what a mark changed in the model's answer, from [before] to [after].
 * A mark to keep only adds, one to erase only removes, so nothing drawn by hand gets lost
 * elsewhere. Returns the new mask, or null if the mark made no visible difference.
 */
export function applyMark(alpha, before, after, keep, width) {
  const size = alpha.length;
  // Where garment became background or the other way round. The model also gets a little less
  // certain all over, which would leave faint holes, so only these shapes and their edges count.
  const turned = new Uint8Array(size);
  for (let i = 0; i < size; i++) turned[i] = after[i] >= KEPT === keep && before[i] >= KEPT !== keep ? 255 : 0;
  const { label, shapes } = shapesOf(turned, width);
  let near = [];
  const done = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const shape = shapes[label[i]];
    if (!shape.inside || shape.area <= size * SPECK) continue;
    done[i] = 1;
    near.push(i);
  }
  const result = alpha.slice();
  let changed = 0;
  for (let step = 0; step <= EDGE; step++) {
    const next = [];
    for (const i of near) {
      if (keep ? after[i] > before[i] && after[i] > result[i] : after[i] < before[i] && after[i] < result[i]) {
        if (after[i] >= KEPT !== result[i] >= KEPT) changed++;
        result[i] = after[i];
      }
      around(i, width, size, (n) => {
        if (done[n]) return;
        done[n] = 1;
        next.push(n);
      });
    }
    near = next;
  }
  return changed > size * SPECK ? result : null;
}
