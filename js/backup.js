// The whole wardrobe in one ZIP file, and back. wardrobe.json holds the records as they are stored;
// the photos and masks lie beside it. The small pictures are not in it, they can be made again.

import { DATABASE } from './config.js';
import { smallPicture } from './cut.js';
import { ZipReader, ZipWriter } from './zip.js';

const FORMAT = 1; // raise it when an older app could no longer read the file
const RECORDS = 'wardrobe.json';
const LAST = `${DATABASE}.backup`;

const photoName = (item) => `images/${item.photoId}.jpg`;
const maskName = (item) => `images/${item.maskId}.png`;

export const backupName = (date = new Date()) =>
  `fashionscan-${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}.zip`;

/** When a backup was last saved, or null. */
export function lastBackup() {
  const time = Number(localStorage.getItem(LAST));
  return time ? new Date(time) : null;
}
export const noteBackup = () => localStorage.setItem(LAST, String(Date.now()));

/**
 * Packs everything into a file. [step] is told how many items are done and of how many; if it
 * returns false, the work stops and null is given.
 */
export async function makeBackup(store, step = () => true) {
  const items = [...store.items.values()];
  const outfits = [...store.outfits.values()];
  const zip = new ZipWriter();
  await zip.add(RECORDS, new Blob([JSON.stringify({ app: 'fashionscan', format: FORMAT, created: Date.now(), items, outfits }, null, 1)]));
  for (const [i, item] of items.entries()) {
    if (step(i, items.length) === false) return null;
    if (!store.items.has(item.id)) continue;
    const photo = await store.image(item.photoId);
    const mask = item.maskId && await store.image(item.maskId);
    if (!photo || (item.maskId && !mask)) throw new Error('A picture is missing. Restart the app and try again');
    await zip.add(photoName(item), photo);
    if (mask) await zip.add(maskName(item), mask);
  }
  step(items.length, items.length);
  return zip.finish();
}

/** Opens a backup file: {zip, items, outfits, created}. */
export async function openBackup(file) {
  const zip = await ZipReader.open(file);
  let records;
  try {
    records = JSON.parse(new TextDecoder().decode(await zip.read(RECORDS)));
  } catch {
    throw new Error('This file is not a FashionScan backup');
  }
  if (records?.app !== 'fashionscan' || !Array.isArray(records.items) || !Array.isArray(records.outfits)) throw new Error('This file is not a FashionScan backup');
  if (!(records.format <= FORMAT)) throw new Error('This backup was made by a newer version. Update the app first');
  return { zip, items: records.items, outfits: records.outfits, created: new Date(records.created) };
}

/** Whether a record of a backup is new here, or newer than the one here. */
const isNews = (records, record) => !records.has(record.id) || record.modified > records.get(record.id).modified;

/** What restoring would do: how many items and outfits would come in. */
export const newsIn = (store, { items, outfits }) => ({
  items: items.filter((i) => isNews(store.items, i)).length,
  outfits: outfits.filter((o) => isNews(store.outfits, o)).length,
});

/**
 * Brings in what is new or newer in a backup; nothing here is deleted. Each item is stored as soon
 * as it is read, so after an interruption the rest can follow. Items that can't be read are left
 * out. Gives {items, outfits, failed}, or null if [step] stopped it.
 */
export async function restoreBackup(store, { zip, items, outfits }, step = () => true) {
  const done = { items: 0, outfits: 0, failed: 0 };
  const wanted = items.filter((i) => isNews(store.items, i));
  for (const [i, item] of wanted.entries()) {
    if (step(i, wanted.length) === false) return null;
    let pictures;
    try {
      const photo = new Blob([await zip.read(photoName(item))], { type: 'image/jpeg' });
      const mask = item.maskId ? new Blob([await zip.read(maskName(item))], { type: 'image/png' }) : null;
      pictures = { photo, mask, thumb: await smallPicture(photo, mask) };
      store.checkItem(item);
    } catch (e) {
      console.warn('Not restored', e);
      done.failed++;
      continue;
    }
    await store.restoreItem(item, pictures); // if this fails, storage is full: stop
    done.items++;
  }
  for (const outfit of outfits.filter((o) => isNews(store.outfits, o))) {
    await store.restoreOutfit(outfit);
    done.outfits++;
  }
  step(wanted.length, wanted.length);
  return done;
}
