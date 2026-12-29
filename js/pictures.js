// Turning photos into the pictures the wardrobe keeps.

const PHOTO_SIDE = 1600;
export const THUMB_SIDE = 480;

export function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), type, quality));
}

/** A copy of [source] whose longer side is at most [side]. */
export function scaled(source, side) {
  const scale = Math.min(1, side / Math.max(source.width, source.height));
  const canvas = canvasOf(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.fillStyle = '#fff'; // JPEG has no transparency, which would turn black
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Gives a canvas's memory back at once; the iPhone allows only so much for all of them. */
export function release(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

/** The photo and its small version for the grid, as JPEGs, from a canvas or bitmap. */
export async function makePictures(source) {
  const large = scaled(source, PHOTO_SIDE);
  const small = scaled(large, THUMB_SIDE);
  try {
    return { photo: await canvasToBlob(large, 'image/jpeg', 0.88), thumb: await canvasToBlob(small, 'image/jpeg', 0.82) };
  } finally {
    release(large);
    release(small);
  }
}

/** An image file or stored picture as a bitmap, the right way up. Close it after use. */
export async function openPicture(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This file is not a picture that can be read');
  }
}

/** The same as [makePictures], from an image file or stored picture. */
export async function picturesOfFile(file) {
  const bitmap = await openPicture(file);
  try {
    return await makePictures(bitmap);
  } finally {
    bitmap.close();
  }
}

/** Shows stored pictures in img elements, and frees them all when a screen is left. */
export class Shown {
  constructor() {
    this.urls = [];
    this.left = false;
  }

  /** Puts the picture that [blob] promises into [img], unless the screen was left by then. */
  async put(img, blob) {
    try {
      const picture = await blob;
      if (this.left) return;
      if (!picture) throw new Error('The picture is missing');
      const url = URL.createObjectURL(picture);
      this.urls.push(url);
      img.src = url;
    } catch (e) {
      console.warn('Picture not shown', e);
    }
  }

  leave() {
    this.left = true;
    this.urls.forEach((url) => URL.revokeObjectURL(url));
    this.urls = [];
  }
}
