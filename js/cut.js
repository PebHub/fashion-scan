// Cutting a garment out of its photo: finding it, keeping the mask as a picture, drawing the result.
// A mask picture is grey, white where the garment is, so it stays the same however it is stored.

import { mainColors } from './colors.js';
import { boundsOf } from './mask.js';
import { THUMB_SIDE, canvasOf, canvasToBlob, openPicture, picturesOfFile, release, scaled } from './pictures.js';
import { findGarment } from './segment.js';

const WORK_SIDE = 1024;
const MARK = 0.06; // the model wants short lines, so a tap becomes one

/** A mark for the model at one point, from 0 to 1. */
export function markAt(x, y, keep) {
  const from = Math.min(1 - MARK, Math.max(0, x - MARK / 2));
  return { keep, points: Array.from({ length: 7 }, (_, i) => ({ x: from + (MARK * i) / 6, y })) };
}

/** Where the garment is expected before anyone says more. */
export const MIDDLE = markAt(0.5, 0.5, true);

/** The photo in the size that cutting works with: {canvas, pixels}. */
export async function openForCutting(photo) {
  const bitmap = await openPicture(photo);
  try {
    const canvas = scaled(bitmap, WORK_SIDE);
    return { canvas, pixels: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height) };
  } finally {
    bitmap.close();
  }
}

/** [alpha] as the transparency of an empty picture. */
export function alphaCanvas(alpha, width, height, canvas = canvasOf(width, height)) {
  const data = new ImageData(width, height);
  for (let i = 0; i < alpha.length; i++) data.data[i * 4 + 3] = alpha[i];
  canvas.getContext('2d').putImageData(data, 0, 0);
  return canvas;
}

async function maskPicture(alpha, width, height) {
  const data = new ImageData(width, height);
  for (let i = 0; i < alpha.length; i++) {
    data.data.fill(alpha[i], i * 4, i * 4 + 3);
    data.data[i * 4 + 3] = 255;
  }
  const canvas = canvasOf(width, height);
  canvas.getContext('2d').putImageData(data, 0, 0);
  try {
    return await canvasToBlob(canvas, 'image/png');
  } finally {
    release(canvas);
  }
}

/** The mask in a stored picture, in the given size. */
export async function readMask(blob, width, height) {
  const bitmap = await openPicture(blob);
  const canvas = canvasOf(width, height);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const { data } = context.getImageData(0, 0, width, height);
  release(canvas);
  return Uint8ClampedArray.from({ length: width * height }, (_, i) => data[i * 4]);
}

/**
 * Draws the garment alone into [target], cut to its outline with a little room, at most [side]
 * long. [photo] can be larger than the mask.
 */
function drawGarment(target, photo, alpha, width, height, side) {
  const box = boundsOf(alpha, width);
  const room = Math.round(Math.max(box.width, box.height) * 0.02) + 1;
  const x = Math.max(0, box.x - room);
  const y = Math.max(0, box.y - room);
  const w = Math.min(width, box.x + box.width + room) - x;
  const h = Math.min(height, box.y + box.height + room) - y;
  const larger = photo.width / width;
  const scale = Math.min(larger, side / Math.max(w, h));
  target.width = Math.max(1, Math.round(w * scale));
  target.height = Math.max(1, Math.round(h * scale));
  const context = target.getContext('2d');
  context.imageSmoothingQuality = 'high';
  const mask = alphaCanvas(alpha, width, height);
  context.drawImage(mask, x, y, w, h, 0, 0, target.width, target.height);
  context.globalCompositeOperation = 'source-in';
  context.drawImage(photo, x * larger, y * larger, w * larger, h * larger, 0, 0, target.width, target.height);
  release(mask);
}

/** What the wardrobe keeps of a cut-out, and its colours. Null if [alpha] keeps nothing. */
export async function finishCut({ canvas, pixels }, alpha) {
  const { width, height } = canvas;
  if (!boundsOf(alpha, width)) return null;
  const small = canvasOf(1, 1);
  drawGarment(small, canvas, alpha, width, height, THUMB_SIDE);
  try {
    return {
      mask: await maskPicture(alpha, width, height),
      thumb: await canvasToBlob(small, 'image/png'),
      colors: mainColors(pixels.data, alpha),
    };
  } finally {
    release(small);
  }
}

/** Finds the garment in the middle of [photo]: {mask, thumb, colors}, or null if there is none. */
export async function cutOut(photo) {
  const opened = await openForCutting(photo);
  try {
    return await finishCut(opened, await findGarment(opened.pixels, [MIDDLE], { clean: true }));
  } finally {
    release(opened.canvas);
  }
}

/** The small picture for the grid, made from stored pictures; [mask] can be null. */
export async function smallPicture(photo, mask) {
  if (!mask) return (await picturesOfFile(photo)).thumb;
  const small = canvasOf(1, 1);
  try {
    await drawCut(small, photo, mask, THUMB_SIDE);
    return await canvasToBlob(small, 'image/png');
  } finally {
    release(small);
  }
}

/** Draws a stored garment, without its background, into the canvas [target], at most [side] long. */
export async function drawCut(target, photo, mask, side = 1600) {
  const [bitmap, small] = await Promise.all([openPicture(photo), openPicture(mask)]);
  const { width, height } = small;
  small.close();
  try {
    const alpha = await readMask(mask, width, height);
    if (!boundsOf(alpha, width)) throw new Error('The cut-out is empty');
    drawGarment(target, bitmap, alpha, width, height, side);
  } finally {
    bitmap.close();
  }
}
