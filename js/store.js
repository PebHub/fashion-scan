// The wardrobe: items, the outfits made of them, and their pictures. PLAN.md, section 3, describes
// the records. Items and outfits are held in memory; pictures are read when they are needed.

import { TYPES, COLORS, SEASONS, labelOf } from './catalog.js';

const KEYS = { items: 'id', outfits: 'id', images: 'id', thumbs: 'itemId' };

const newId = () => crypto.randomUUID();
const text = (value) => String(value ?? '').trim();
const isId = (value) => typeof value === 'string' && /^[0-9a-z-]{1,64}$/.test(value);

const isPart = (p) => isId(p?.itemId) && [p.x, p.y, p.scale, p.layer].every(Number.isFinite);
const tidyPart = ({ itemId, x, y, scale, layer }) => ({ itemId, x, y, scale, layer });

/** The ids in [values] that are among [choices], each once, in the order of the choices. */
const pick = (values, choices) => choices.map((c) => c.id).filter((id) => values.includes(id));

const CLEAN = {
  type: (v) => {
    if (!TYPES.some((t) => t.id === v)) throw new Error('Choose a type');
    return v;
  },
  colors: (v) => pick(v ?? [], COLORS),
  seasons: (v) => pick(v ?? [], SEASONS),
  brand: text,
  size: text,
  notes: text,
};

/** The describing fields among [fields], tidied. Anything else is ignored. */
function clean(fields) {
  const result = {};
  for (const [key, tidy] of Object.entries(CLEAN)) if (key in fields) result[key] = tidy(fields[key]);
  return result;
}

/**
 * Keeps the records in IndexedDB. [apply] takes a list of {store, put: record} and
 * {store, remove: key}: all of them are stored, or none.
 */
export class IdbBackend {
  static open(name) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        for (const [store, keyPath] of Object.entries(KEYS)) request.result.createObjectStore(store, { keyPath });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close(); // a newer version of the app, in another tab, needs it
        resolve(new IdbBackend(db));
      };
      request.onerror = () => reject(request.error);
    });
  }

  constructor(db) {
    this.db = db;
  }

  read(store, ask) {
    return new Promise((resolve, reject) => {
      const request = ask(this.db.transaction(store).objectStore(store));
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  }

  all(store) {
    return this.read(store, (s) => s.getAll());
  }

  get(store, key) {
    return this.read(store, (s) => s.get(key));
  }

  apply(changes) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction([...new Set(changes.map((c) => c.store))], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Not saved'));
      try {
        for (const { store, put, remove } of changes) {
          if (put) tx.objectStore(store).put(put);
          else tx.objectStore(store).delete(remove);
        }
      } catch (e) {
        tx.onabort = () => reject(e);
        tx.abort();
      }
    });
  }
}

/** The same as [IdbBackend], in memory, for tests. */
export class MemoryBackend {
  constructor() {
    this.stores = Object.fromEntries(Object.keys(KEYS).map((store) => [store, new Map()]));
  }
  async all(store) {
    return structuredClone([...this.stores[store].values()]);
  }
  async get(store, key) {
    return structuredClone(this.stores[store].get(key) ?? null);
  }
  async apply(changes) {
    const copies = structuredClone(changes); // fails before anything is stored
    for (const { store, put, remove } of copies) {
      if (put) this.stores[store].set(put[KEYS[store]], put);
      else this.stores[store].delete(remove);
    }
  }
}

export class Store {
  static async open(backend) {
    const store = new Store(backend);
    for (const item of await backend.all('items')) store.items.set(item.id, item);
    for (const outfit of await backend.all('outfits')) store.outfits.set(outfit.id, outfit);
    return store;
  }

  constructor(backend) {
    this.backend = backend;
    this.items = new Map();
    this.outfits = new Map();
    this.queue = Promise.resolve();
    this.onChange = null; // called after every change, but not for those that sync makes
    this.index = null; // the SyncIndex, if sync is on; it is told what the user deletes
  }

  /** Runs changes one after another, so none works with outdated records. */
  serial(work, { quiet = false } = {}) {
    const result = this.queue.then(work).then((value) => {
      if (!quiet) this.onChange?.();
      return value;
    });
    this.queue = result.catch(() => {});
    return result;
  }

  /** Stores [changes], then takes the items and outfits among them over into memory. */
  async commit(changes) {
    await this.backend.apply(changes);
    for (const { store, put, remove } of changes) {
      if (store !== 'items' && store !== 'outfits') continue;
      if (put) this[store].set(put.id, put);
      else this[store].delete(remove);
    }
  }

  // --- Items ---

  /** Adds a garment and returns it. [fields] needs a type; [photo] and [thumb] are needed too. */
  addItem(fields, { photo, mask = null, thumb }, now = Date.now()) {
    return this.serial(async () => {
      if (!photo || !thumb) throw new Error('The picture is missing');
      const item = {
        id: newId(), type: null, colors: [], seasons: [], brand: '', size: '', notes: '',
        ...clean({ type: undefined, ...fields }), created: now, modified: now, photoId: newId(), maskId: mask && newId(),
      };
      await this.commit([
        { store: 'images', put: { id: item.photoId, blob: photo } },
        ...(mask ? [{ store: 'images', put: { id: item.maskId, blob: mask } }] : []),
        { store: 'thumbs', put: { itemId: item.id, blob: thumb } },
        { store: 'items', put: item },
      ]);
      return item;
    });
  }

  updateItem(id, fields, now = Date.now()) {
    return this.serial(async () => {
      const item = { ...this.need('items', id), ...clean(fields), modified: now };
      await this.commit([{ store: 'items', put: item }]);
      return item;
    });
  }

  /** Replaces the cut-out; without a [mask] the whole photo is shown. */
  setMask(id, mask, thumb, now = Date.now()) {
    return this.serial(async () => {
      const old = this.need('items', id);
      // Pictures never change, so that they can be synced simply: a new mask is a new picture.
      const item = { ...old, maskId: mask ? newId() : null, modified: now };
      await this.commit([
        ...(mask ? [{ store: 'images', put: { id: item.maskId, blob: mask } }] : []),
        { store: 'thumbs', put: { itemId: id, blob: thumb } },
        { store: 'items', put: item },
        ...(old.maskId ? [{ store: 'images', remove: old.maskId }] : []),
      ]);
      return item;
    });
  }

  /** Fails if [record], from a backup, is no item that can be kept. */
  checkItem(record) {
    if (![record.id, record.photoId, record.maskId ?? 'none'].every(isId)) throw new Error('No item');
    if (![record.created, record.modified].every(Number.isFinite)) throw new Error('No dates');
    const { type, colors, seasons, brand, size, notes } = record;
    return { id: record.id, ...clean({ type, colors, seasons, brand, size, notes }), created: record.created, modified: record.modified, photoId: record.photoId, maskId: record.maskId ?? null };
  }

  /** The same for an outfit. Its parts may be of garments that are not here yet. */
  checkOutfit({ id, name, parts, created, modified }) {
    if (!isId(id) || !Array.isArray(parts) || ![created, modified].every(Number.isFinite)) throw new Error('No outfit');
    return { id, name: text(name), parts: parts.filter(isPart).map(tidyPart), created, modified };
  }

  /** Stores an item from a backup under its own ids, in place of the one here. */
  restoreItem(record, { photo, mask, thumb }) {
    return this.serial(() => this.replaceItem(this.checkItem(record), { photo, mask, thumb }));
  }

  /** Stores [item] and those of its pictures that are given; pictures it no longer has go. */
  replaceItem(item, { photo, mask, thumb }) {
    const old = this.items.get(item.id);
    const kept = [item.photoId, item.maskId];
    return this.commit([
      ...(photo ? [{ store: 'images', put: { id: item.photoId, blob: photo } }] : []),
      ...(mask ? [{ store: 'images', put: { id: item.maskId, blob: mask } }] : []),
      ...(thumb ? [{ store: 'thumbs', put: { itemId: item.id, blob: thumb } }] : []),
      { store: 'items', put: item },
      ...[old?.photoId, old?.maskId].filter((id) => id && !kept.includes(id)).map((id) => ({ store: 'images', remove: id })),
    ]);
  }

  /** What removes [item] with its pictures. */
  removal(item) {
    return [
      { store: 'items', remove: item.id },
      { store: 'thumbs', remove: item.id },
      ...[item.photoId, item.maskId].filter(Boolean).map((image) => ({ store: 'images', remove: image })),
    ];
  }

  /** Deletes a garment with its pictures, and takes it out of its outfits. */
  deleteItem(id, now = Date.now()) {
    return this.serial(async () => {
      const item = this.need('items', id);
      await this.commit([
        ...this.outfitsWith(id).map((outfit) => (
          { store: 'outfits', put: { ...outfit, parts: outfit.parts.filter((p) => p.itemId !== id), modified: now } })),
        ...this.removal(item),
      ]);
      this.index?.deleted(`items/${id}`, item);
    });
  }

  /**
   * The items that fit, newest first. [types], [colors] and [seasons] are lists of ids; an empty
   * one lets everything through, otherwise one match is enough. Every word of [search] must
   * begin a word of the item's description.
   */
  find({ types = [], colors = [], seasons = [], search = '' } = {}) {
    const fits = (wanted, has) => !wanted.length || wanted.some((id) => has.includes(id));
    const wordsOf = (s) => s.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const sought = wordsOf(search);
    return [...this.items.values()]
      .filter((item) => {
        if (!fits(types, [item.type]) || !fits(colors, item.colors) || !fits(seasons, item.seasons)) return false;
        if (!sought.length) return true;
        const words = wordsOf([
          labelOf(TYPES, item.type), ...item.colors.map((c) => labelOf(COLORS, c)),
          ...item.seasons.map((s) => labelOf(SEASONS, s)), item.brand, item.size, item.notes,
        ].join(' '));
        return sought.every((s) => words.some((w) => w.startsWith(s)));
      })
      .sort((a, b) => b.created - a.created);
  }

  // --- Outfits ---

  /** The parts, tidied, without those of garments that are not here. */
  cleanParts(parts) {
    return parts.filter((p) => isPart(p) && this.items.has(p.itemId)).map(tidyPart);
  }

  /** Stores an outfit from a backup under its own id, in place of the one here. */
  restoreOutfit(record) {
    return this.serial(async () => {
      const outfit = this.checkOutfit(record);
      await this.commit([{ store: 'outfits', put: { ...outfit, parts: this.cleanParts(outfit.parts) } }]);
    });
  }

  /** Adds an outfit, or replaces the one with [id]. Parts of deleted garments are left out. */
  saveOutfit({ id = null, name, parts }, now = Date.now()) {
    return this.serial(async () => {
      const outfit = {
        id: id ?? newId(),
        name: text(name),
        parts: this.cleanParts(parts),
        created: id ? this.need('outfits', id).created : now,
        modified: now,
      };
      await this.commit([{ store: 'outfits', put: outfit }]);
      return outfit;
    });
  }

  deleteOutfit(id) {
    return this.serial(async () => {
      const outfit = this.need('outfits', id);
      await this.commit([{ store: 'outfits', remove: id }]);
      this.index?.deleted(`outfits/${id}`, outfit);
    });
  }

  outfitsWith(itemId) {
    return [...this.outfits.values()].filter((o) => o.parts.some((p) => p.itemId === itemId));
  }

  // --- For sync: a key is items/<id> or outfits/<id> ---

  keys() {
    return [...[...this.items.keys()].map((id) => `items/${id}`), ...[...this.outfits.keys()].map((id) => `outfits/${id}`)];
  }

  record(key) {
    const [kind, id] = key.split('/');
    return this[kind].get(id) ?? null;
  }

  check(kind, record) {
    return kind === 'items' ? this.checkItem(record) : this.checkOutfit(record);
  }

  /** Stores a record from Dropbox. False, without storing it, if the one here is no longer [expected]. */
  putSynced(kind, record, pictures, expected) {
    return this.serial(async () => {
      if (JSON.stringify(this[kind].get(record.id) ?? null) !== JSON.stringify(expected)) return false;
      if (kind === 'items') await this.replaceItem(record, pictures);
      else await this.commit([{ store: 'outfits', put: record }]);
      return true;
    }, { quiet: true });
  }

  /** Removes a record that was deleted in Dropbox, unless it is no longer [expected]. */
  dropSynced(key, expected) {
    return this.serial(async () => {
      const record = this.record(key);
      if (!record || JSON.stringify(record) !== JSON.stringify(expected)) return;
      await this.commit(key.startsWith('items/') ? this.removal(record) : [{ store: 'outfits', remove: record.id }]);
    }, { quiet: true });
  }

  // --- Pictures ---

  async image(id) {
    return (await this.backend.get('images', id))?.blob ?? null;
  }

  async thumb(itemId) {
    return (await this.backend.get('thumbs', itemId))?.blob ?? null;
  }

  need(store, id) {
    const record = this[store].get(id);
    if (!record) throw new Error(store === 'items' ? 'This item no longer exists' : 'This outfit no longer exists');
    return record;
  }
}
