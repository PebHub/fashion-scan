// Two-way sync with the app's folder in Dropbox. PLAN.md, section 4, has the rules.
//   items/<id>.json, outfits/<id>.json   one file per record; these change
//   images/<id>.jpg or .png              photos and masks; these never change
// Paths are made of ids, so nothing is ever renamed.

import { smallPicture } from './cut.js';
import { dropboxHash } from './dropbox.js';

const FIELDS = {
  items: ['type', 'colors', 'seasons', 'brand', 'size', 'notes', 'photoId', 'maskId'],
  outfits: ['name', 'parts'],
};

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const pathOf = (key) => `/${key}.json`;
const keyIn = (path) => path.match(/^\/((?:items|outfits)\/[0-9a-z-]+)\.json$/)?.[1] ?? null;
const imageIn = (path) => path.match(/^\/images\/([0-9a-z-]+\.(?:jpg|png))$/)?.[1] ?? null;
const isWithin = (path, folder) => path === folder || path.startsWith(`${folder}/`);
/** The names in images/ that an item needs. */
const imagesOf = (record) => [record?.photoId && `${record.photoId}.jpg`, record?.maskId && `${record.maskId}.png`].filter(Boolean);

/**
 * One record from three: [base] is what both sides last agreed on, or null. A field changed on one
 * side only is taken from there; if both changed it, the side that was modified later wins.
 */
export function merge(kind, base, local, remote) {
  const localIsNewer = local.modified > remote.modified;
  const result = { ...remote };
  for (const field of FIELDS[kind]) {
    const [here, there] = [!base || !same(local[field], base[field]), !base || !same(remote[field], base[field])];
    if (here && (!there || localIsNewer)) result[field] = local[field];
  }
  if (FIELDS[kind].every((f) => same(result[f], remote[f]))) return remote;
  return { ...result, modified: Math.max(local.modified, remote.modified) };
}

/**
 * What this device knows about Dropbox, kept as JSON in [storage]: for each record the revision
 * and contents last seen there, the images that are there, what was deleted here and must still be
 * deleted there, records held by the deletion brake, and the bookmark for "changes since".
 */
export class SyncIndex {
  constructor(storage, key, version = '') {
    this.storage = storage;
    this.key = key;
    this.version = version;
    const saved = JSON.parse(storage.getItem(key) || '{}');
    this.entries = new Map(Object.entries(saved.entries || {})); // key -> {rev, base}
    this.images = new Set(saved.images || []);
    this.trash = new Map(Object.entries(saved.trash || {})); // key -> its images
    this.brake = new Set(saved.brake || []);
    // A new version of the app may understand files that the old one had to leave out.
    this.cursor = saved.version === version ? saved.cursor ?? null : null;
  }

  save() {
    this.storage.setItem(this.key, JSON.stringify({
      version: this.version, cursor: this.cursor, entries: Object.fromEntries(this.entries),
      images: [...this.images], trash: Object.fromEntries(this.trash), brake: [...this.brake],
    }));
  }

  /** Called when the user deletes a record, so that it is deleted in Dropbox too. */
  deleted(key, record) {
    const images = imagesOf(record).filter((name) => this.images.has(name));
    if (!this.entries.has(key) && !images.length) return; // never got there
    this.trash.set(key, images);
    this.brake.delete(key);
    this.save();
  }

  clear() {
    [this.entries, this.images, this.trash, this.brake].forEach((c) => c.clear());
    this.cursor = null;
    this.storage.removeItem(this.key);
  }
}

export class Sync {
  /** [progress] hears a short text now and then. */
  constructor(store, index, client, progress = () => {}) {
    Object.assign(this, { store, index, client, progress });
  }

  /**
   * One run: first what changed in Dropbox, then what changed here. It can be interrupted at any
   * point; the next run goes on from there. Gives {pulled, removed, waiting, unreadable}.
   */
  async run() {
    const { index, client, store } = this;
    this.report = { pulled: 0, removed: 0, waiting: 0, unreadable: 0 };
    // Records that vanished here without being deleted by the user, for example because the browser
    // cleared its storage, are fetched again. They are never deleted in Dropbox.
    const lost = [...index.entries.keys()].filter((key) => !store.record(key) && !index.trash.has(key));
    if (lost.length) {
      lost.forEach((key) => index.entries.delete(key));
      index.cursor = null;
    }

    let batch = index.cursor ? await client.listChanges(index.cursor) : null;
    const full = !batch;
    batch ??= await client.listFolder();
    const { files, gone } = this.sortOut(batch.entries, full);
    const records = [...files.values()].filter((e) => keyIn(e.path));
    records.sort((a, b) => a.path.localeCompare(b.path)); // items come before the outfits made of them
    const news = records.filter((e) => index.entries.get(keyIn(e.path))?.rev !== e.rev);
    records.forEach((e) => index.brake.delete(keyIn(e.path)));
    for (const [i, e] of news.entries()) {
      this.progress(`Fetching ${i + 1} of ${news.length}`);
      await this.pullRecord(e);
    }
    await this.pullDeletions(gone);
    // With something left out, the next run looks at everything again.
    index.cursor = this.report.waiting ? null : batch.cursor;
    index.save();
    await this.push();
    return this.report;
  }

  // --- From Dropbox ---

  /** The files there are now, by path, and a test for paths that are gone. Notes the images. */
  sortOut(entries, full) {
    const files = new Map();
    const deleted = [];
    if (full) this.index.images.clear();
    for (const e of entries) {
      if (e.tag === 'deleted') {
        deleted.push(e.path);
        for (const path of [...files.keys()]) if (isWithin(path, e.path)) files.delete(path);
        for (const name of [...this.index.images]) if (isWithin(`/images/${name}`, e.path)) this.index.images.delete(name);
      } else if (e.tag === 'file') {
        files.set(e.path, e);
        if (imageIn(e.path)) this.index.images.add(imageIn(e.path));
      }
    }
    return { files, gone: (path) => !files.has(path) && (full || deleted.some((d) => isWithin(path, d))) };
  }

  async pullRecord(e) {
    const { index, store, client, report } = this;
    const key = keyIn(e.path);
    const [kind] = key.split('/');
    const blob = await client.download(e.path);
    // Gone or changed again since it was listed: that comes with the next changes.
    if (!blob || (await dropboxHash(blob)) !== e.hash) return;
    let remote;
    try {
      remote = store.check(kind, JSON.parse(await blob.text()));
      if (`${kind}/${remote.id}` !== key) throw new Error('The id does not fit the file name');
    } catch (error) {
      console.warn(`${e.path} can't be read`, error);
      report.unreadable++;
      return;
    }
    for (;;) {
      const local = store.record(key);
      const merged = local ? merge(kind, index.entries.get(key)?.base, local, remote) : remote;
      const pictures = kind === 'items' ? await this.picturesFor(merged, local) : {};
      if (!pictures) {
        report.waiting++; // an image isn't there, perhaps not yet
        return;
      }
      // Not stored if the user changed the record in the meantime; then merge once more.
      if (!await store.putSynced(kind, merged, pictures, local)) continue;
      if (!same(merged, local)) report.pulled++;
      break;
    }
    index.trash.delete(key); // deleted here, but changed elsewhere since: the change wins
    index.entries.set(key, { rev: e.rev, base: remote });
    index.save();
  }

  /** The pictures that [item] needs and [local] lacks, or null if one is missing in Dropbox. */
  async picturesFor(item, local) {
    if (local && local.photoId === item.photoId && local.maskId === item.maskId) return {};
    const get = async (id, name, type) => {
      const here = await this.store.image(id);
      if (here) return here;
      const blob = await this.client.download(`/images/${name}`);
      return blob && new Blob([await blob.arrayBuffer()], { type });
    };
    const photo = await get(item.photoId, `${item.photoId}.jpg`, 'image/jpeg');
    const mask = item.maskId ? await get(item.maskId, `${item.maskId}.png`, 'image/png') : null;
    if (!photo || (item.maskId && !mask)) return null;
    return { photo, mask, thumb: await smallPicture(photo, mask) };
  }

  async pullDeletions(gone) {
    const { index, store, report } = this;
    const leaving = [];
    for (const [key, { base }] of [...index.entries]) {
      if (index.brake.has(key) || !gone(pathOf(key))) continue;
      // Deleted here as well, or changed here since: then it goes up again.
      if (!store.record(key) || !same(store.record(key), base)) index.entries.delete(key);
      else leaving.push(key);
    }
    const total = store.items.size + store.outfits.size;
    if (index.brake.size || leaving.length > 10 || (leaving.length >= 3 && leaving.length * 4 > total)) {
      leaving.forEach((key) => index.brake.add(key));
      return;
    }
    for (const key of leaving) await this.dropHere(key);
    report.removed += leaving.length;
  }

  async dropHere(key) {
    const entry = this.index.entries.get(key);
    this.index.entries.delete(key);
    await this.store.dropSynced(key, entry.base); // stays if it was changed just now
  }

  // --- To Dropbox ---

  async push() {
    const { index, client, store } = this;
    for (const [key, images] of [...index.trash]) {
      if (!store.record(key)) { // unless it came back from a backup
        await client.remove(pathOf(key));
        for (const name of images) await this.removeImage(name);
        index.entries.delete(key);
      }
      index.trash.delete(key);
      index.save();
    }
    const waiting = this.changed();
    for (const [i, key] of waiting.entries()) {
      this.progress(`Sending ${i + 1} of ${waiting.length}`);
      if (!await this.pushRecord(key) && !await this.pushRecord(key)) this.report.waiting++;
    }
  }

  async removeImage(name) {
    await this.client.remove(`/images/${name}`);
    this.index.images.delete(name);
  }

  /** The records that Dropbox doesn't have as they are here. */
  changed() {
    const { index, store } = this;
    return store.keys().filter((key) => !index.brake.has(key)
      && (!same(store.record(key), index.entries.get(key)?.base) || imagesOf(store.record(key)).some((name) => !index.images.has(name))));
  }

  /** How many changes Dropbox doesn't know yet. */
  pending() {
    return this.changed().length + this.index.trash.size;
  }

  /** Sends one record, its images first, so that others never see it without them. False: try again. */
  async pushRecord(key) {
    const { index, client, store } = this;
    const record = store.record(key);
    if (!record) return true;
    for (const name of imagesOf(record)) {
      if (index.images.has(name)) continue;
      const blob = await store.image(name.slice(0, name.lastIndexOf('.')));
      if (!blob) {
        if (store.record(key) && same(store.record(key), record)) throw new Error('A picture is missing on this device');
        return !store.record(key);
      }
      await client.upload(`/images/${name}`, blob); // if it is there already, it is the same one
      index.images.add(name);
      index.save();
    }
    const entry = index.entries.get(key);
    if (same(record, entry?.base)) return true;
    const made = await client.upload(pathOf(key), new Blob([JSON.stringify(record, null, 1)]), entry?.rev);
    if (!made) {
      // Someone was faster. Take their version in; the second try sends the result.
      const there = await client.file(pathOf(key));
      if (there) await this.pullRecord(there);
      else index.entries.delete(key);
      return false;
    }
    index.entries.set(key, { rev: made.rev, base: record });
    index.save();
    const needed = imagesOf(record);
    for (const name of imagesOf(entry?.base)) if (!needed.includes(name)) await this.removeImage(name);
    if (!store.record(key)) index.deleted(key, record); // deleted during the upload
    index.save();
    return true;
  }

  // --- Brake ---

  /** Many deletions at once wait for the user: delete here too, or keep and send up again. */
  async release(deleteHere) {
    const { index } = this;
    const held = [...index.brake];
    index.brake.clear();
    for (const key of held) {
      if (deleteHere && index.entries.has(key)) await this.dropHere(key);
      else index.entries.delete(key);
    }
    index.save();
  }
}
