// Checks of the sync with several devices and a fake Dropbox, run in a browser by tests/sync.html.

import { DropboxAuth, DropboxClient, DropboxError, dropboxHash } from '../js/dropbox.js';
import { makePictures } from '../js/pictures.js';
import { MemoryBackend, Store } from '../js/store.js';
import { Sync, SyncIndex, merge } from '../js/sync.js';
import { fails, report, same, test, yes } from './check.js';
import { FakeDropbox } from './fake-dropbox.js';

class MapStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.get(key) ?? null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
}

/** A picture in one colour; as a mask, white keeps everything. */
async function picture(color, type = 'image/jpeg') {
  const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 30 });
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, 40, 30);
  return new Promise((resolve) => canvas.toBlob(resolve, type));
}
const mask = () => picture('#fff', 'image/png');
async function pictures(color = '#c00', cut = true) {
  const canvas = await createImageBitmap(await picture(color));
  return { ...await makePictures(canvas), mask: cut ? await mask() : null };
}

/** A device with its own wardrobe, in sync with [box]. */
async function device(box, version = 'v1') {
  const storage = new MapStorage();
  const store = await Store.open(new MemoryBackend());
  store.index = new SyncIndex(storage, 'index', version);
  const engine = () => new Sync(store, store.index, new DropboxClient(async () => 'good', box.fetch));
  return {
    store, storage, engine, sync: () => engine().run(),
    add: async (fields = {}, now = 1000) => store.addItem({ type: 'shirt', ...fields }, await pictures(), now),
    restart: () => (store.index = new SyncIndex(storage, 'index', version)),
  };
}
const part = (item) => ({ itemId: item.id, x: 0.5, y: 0.5, scale: 1, layer: 0 });
const stateOf = ({ store }) => [...store.items.values(), ...store.outfits.values()].map((r) => JSON.stringify(r)).sort();
const nothing = { pulled: 0, removed: 0, waiting: 0, unreadable: 0 };

await test('merge: fields changed on one side are kept, for both sides', () => {
  const base = { id: '1', type: 'shirt', colors: ['red'], seasons: [], brand: '', size: '', notes: '', created: 1, modified: 1, photoId: 'p', maskId: 'm' };
  const local = { ...base, brand: 'Acme', size: 'M', modified: 5 };
  const remote = { ...base, colors: ['blue'], size: 'L', modified: 9 };
  same(merge('items', base, local, remote), { ...base, brand: 'Acme', colors: ['blue'], size: 'L', modified: 9 });
  same(merge('items', base, { ...local, modified: 10 }, remote).size, 'M', 'the later one wins:');
  same(merge('items', base, base, remote), remote);
  same(merge('items', null, local, remote), remote, 'nothing agreed on, the later one wins:');
});

await test('sync: a second device gets everything, and nothing is sent twice', async () => {
  const box = new FakeDropbox();
  const a = await device(box);
  const shirt = await a.add({ colors: ['red'], brand: 'Müller', notes: 'a\nb' });
  await a.store.saveOutfit({ name: 'Büro', parts: [part(shirt)] }, 2000);
  same(await a.sync(), nothing);
  same(box.list(), [`/images/${shirt.maskId}.png`, `/images/${shirt.photoId}.jpg`, `/items/${shirt.id}.json`, `/outfits/${[...a.store.outfits.keys()][0]}.json`].sort());
  yes(box.calls.indexOf(`upload /items/${shirt.id}.json`) > box.calls.indexOf(`upload /images/${shirt.maskId}.png`), 'images first');
  const b = await device(box);
  same((await b.sync()).pulled, 2);
  same(stateOf(b), stateOf(a));
  same(await dropboxHash(await b.store.image(shirt.photoId)), await dropboxHash(await a.store.image(shirt.photoId)), 'the same photo:');
  yes((await b.store.thumb(shirt.id)).type === 'image/png', 'a small cut-out is made');
  a.restart();
  same([await a.sync(), await b.sync(), box.times('upload'), box.times('list_folder ')], [nothing, nothing, 4, 2], 'nothing more:');
});

await test('sync: changes travel both ways, and different ones to the same item both survive', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const { id } = await a.add();
  await a.sync();
  await b.sync();
  await a.store.updateItem(id, { brand: 'Acme', notes: 'from a' }, 2000);
  await b.store.updateItem(id, { size: 'M', notes: 'from b' }, 3000);
  await a.sync();
  same((await b.sync()).pulled, 1);
  await a.sync();
  same(stateOf(a), stateOf(b));
  const item = a.store.items.get(id);
  same([item.brand, item.size, item.notes], ['Acme', 'M', 'from b']);
  same(a.engine().pending() + b.engine().pending(), 0);
});

await test('sync: a change that arrives between looking and sending is merged, not overwritten', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const { id } = await a.add();
  await a.sync();
  await b.sync();
  await a.store.updateItem(id, { brand: 'Acme' }, 2000);
  await b.store.updateItem(id, { size: 'M' }, 3000);
  box.before = async (action, path) => {
    if (action !== 'upload' || path !== `/items/${id}.json`) return;
    box.before = null;
    await b.sync(); // just before a's upload
  };
  same((await a.sync()).waiting, 0);
  await b.sync();
  same(stateOf(a), stateOf(b));
  same([b.store.items.get(id).brand, b.store.items.get(id).size], ['Acme', 'M']);
});

await test('sync: a new cut-out replaces the old one everywhere', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const old = await a.add();
  await a.sync();
  await b.sync();
  const { photo, thumb } = await pictures();
  const now = await a.store.setMask(old.id, await mask(), photo, 2000);
  await a.sync();
  same(box.list('images'), [`/images/${now.maskId}.png`, `/images/${old.photoId}.jpg`].sort());
  await b.sync();
  same(stateOf(b), stateOf(a));
  same([await b.store.image(old.maskId), !!await b.store.image(now.maskId)], [null, true]);
  // Both at once: the later one wins, and the other mask goes.
  await a.store.setMask(old.id, await mask(), thumb, 3000);
  const winner = await b.store.setMask(old.id, null, thumb, 4000);
  await a.sync();
  await b.sync();
  await a.sync();
  same([a.store.items.get(old.id).maskId, stateOf(a), box.list('images')], [winner.maskId, stateOf(b), [`/images/${old.photoId}.jpg`]]);
});

await test('sync: what is deleted on one device goes on the other, with its images and its place in outfits', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const [one, two] = [await a.add(), await a.add()];
  const outfit = await a.store.saveOutfit({ name: 'x', parts: [part(one), part(two)] }, 2000);
  await a.sync();
  await b.sync();
  await a.store.deleteItem(one.id, 3000);
  same(a.engine().pending(), 2, 'item and outfit:');
  a.restart(); // the deletion is remembered
  await a.sync();
  same(box.list(), [`/images/${two.maskId}.png`, `/images/${two.photoId}.jpg`, `/items/${two.id}.json`, `/outfits/${outfit.id}.json`].sort());
  same(await b.sync(), { ...nothing, pulled: 1, removed: 1 });
  same(stateOf(b), stateOf(a));
  same([await b.store.image(one.photoId), await b.store.thumb(one.id)], [null, null]);
  same([b.engine().pending(), await a.sync()], [0, nothing], 'and it stays gone:');
});

await test('sync: deleted on one device but changed on the other: the change wins', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const { id } = await a.add();
  await a.sync();
  await b.sync();
  await a.store.deleteItem(id);
  await b.store.updateItem(id, { brand: 'Acme' }, 2000);
  await b.sync(); // first the change arrives ...
  await a.sync();
  same(a.store.items.get(id)?.brand, 'Acme');
  await b.sync();
  await a.store.deleteItem(id);
  await b.store.updateItem(id, { brand: 'Other' }, 3000);
  await a.sync(); // ... then the deletion
  await b.sync();
  await a.sync();
  same([a.store.items.get(id)?.brand, stateOf(a).length, box.list().length], ['Other', 1, 3]);
  same(stateOf(a), stateOf(b));
});

await test('sync: many deletions at once wait for a decision', async () => {
  for (const deleteHere of [true, false]) {
    const box = new FakeDropbox();
    const a = await device(box);
    for (let i = 0; i < 4; i++) await a.add();
    await a.sync();
    box.delete('/items'); // the whole folder, on dropbox.com
    box.delete('/images');
    same(await a.sync(), nothing);
    same([a.store.items.size, a.store.index.brake.size, a.engine().pending()], [4, 4, 0]);
    a.restart();
    await a.engine().release(deleteHere);
    await a.sync();
    same([a.store.items.size, box.list('items').length, box.list('images').length], deleteHere ? [0, 0, 0] : [4, 4, 8]);
  }
});

await test('sync: in a large wardrobe, more than ten deletions wait, fewer do not', async () => {
  const box = new FakeDropbox();
  const a = await device(box);
  for (let i = 0; i < 60; i++) await a.store.saveOutfit({ name: `${i}`, parts: [] }, i + 1);
  await a.sync();
  box.list('outfits').slice(0, 10).forEach((path) => box.delete(path));
  same((await a.sync()).removed, 10);
  box.list('outfits').slice(0, 11).forEach((path) => box.delete(path));
  same([(await a.sync()).removed, a.store.index.brake.size, a.store.outfits.size], [0, 11, 50]);
});

await test('sync: a wardrobe lost by the browser is fetched again, not deleted in Dropbox', async () => {
  const box = new FakeDropbox();
  const a = await device(box);
  for (let i = 0; i < 3; i++) await a.add();
  await a.sync();
  const before = stateOf(a);
  const files = box.list();
  a.store.items.clear();
  a.store.backend = new MemoryBackend();
  same((await a.sync()).pulled, 3);
  same([stateOf(a), box.list()], [before, files]);
});

await test('sync: an interrupted run goes on where it stopped', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  for (let i = 0; i < 3; i++) await a.add();
  const breakAt = (action, n) => {
    box.before = (now) => {
      if (now === action && --n === 0) throw new Error('offline');
    };
  };
  for (const n of [2, 3, 5]) {
    breakAt('upload', n);
    const error = await a.sync().catch((e) => e);
    yes(error instanceof DropboxError && error.isTemporary, `${error}`);
    a.restart();
  }
  box.before = null;
  await a.sync();
  same([box.list('items').length, box.list('images').length], [3, 6]);
  for (const n of [2, 4]) {
    breakAt('download', n);
    await b.sync().catch(() => {});
    b.restart();
  }
  box.before = null;
  await b.sync();
  same(stateOf(b), stateOf(a));
  same(box.times('upload /items'), 3, 'no record sent twice:');
});

await test('sync: changes made while it runs are not lost', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const [one, two] = [await a.add(), await a.add()];
  box.before = async (action, path) => {
    if (action === 'upload' && path === `/items/${one.id}.json`) {
      box.before = null;
      await a.store.updateItem(one.id, { brand: 'Late' }, 2000);
      await a.store.deleteItem(two.id);
    }
  };
  await a.sync();
  await a.sync();
  same([a.engine().pending(), (await box.json(`/items/${one.id}.json`)).brand, box.list().length], [0, 'Late', 3]);
  await b.sync();
  await a.store.updateItem(one.id, { size: 'M' }, 3000);
  await a.sync();
  box.before = async (action) => {
    if (action !== 'download') return;
    box.before = null;
    await b.store.updateItem(one.id, { notes: 'now' }, 4000);
  };
  await b.sync();
  same([b.store.items.get(one.id).size, b.store.items.get(one.id).notes], ['M', 'now']);
  // The same while a new mask is being fetched.
  await b.sync();
  await a.sync();
  const { maskId } = await a.store.setMask(one.id, await mask(), (await pictures()).thumb, 5000);
  await a.sync();
  box.before = async (action, path) => {
    if (action !== 'download' || !path.startsWith('/images')) return;
    box.before = null;
    await b.store.updateItem(one.id, { notes: 'even later' }, 6000);
  };
  await b.sync();
  same([b.store.items.get(one.id).maskId, b.store.items.get(one.id).notes, box.before], [maskId, 'even later', null]);
});

await test('sync: the same wardrobe on two devices, for example from a backup, is not doubled', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const item = await a.add();
  await b.store.restoreItem(item, await pictures());
  await a.sync();
  const uploads = box.times('upload');
  same(await b.sync(), nothing);
  same([b.store.items.size, box.times('upload') - uploads], [1, 0]);
  await a.store.deleteItem(item.id);
  await a.store.restoreItem(item, await pictures()); // back from a backup before the next run
  await a.sync();
  same(box.list('items').length, 1);
});

await test('sync: images missing in Dropbox come back from a device that has them', async () => {
  const box = new FakeDropbox();
  const [a, b] = [await device(box), await device(box)];
  const item = await a.add();
  await a.sync();
  box.delete(`/images/${item.photoId}.jpg`);
  same((await b.sync()).waiting, 1);
  same(b.store.items.size, 0);
  await a.sync();
  same([(await b.sync()).waiting, stateOf(b)], [0, stateOf(a)]);
});

await test('sync: strange files are left alone, and tried again with a new version of the app', async () => {
  const box = new FakeDropbox();
  const a = await device(box);
  const item = await a.add();
  await box.put('/items/broken.json', 'hello');
  await box.put('/items/zzz.json', JSON.stringify({ ...item, id: 'zzz', type: 'spaceship' }));
  await box.put('/items/../evil.json', '{}');
  await box.put('/notes.txt', 'mine');
  same(await a.sync(), { ...nothing, unreadable: 2 });
  same(await a.sync(), nothing, 'only once:');
  same([a.store.items.size, box.files.has('/notes.txt'), box.files.has('/items/broken.json')], [1, true, true]);
  a.store.index = new SyncIndex(a.storage, 'index', 'v2');
  same((await a.sync()).unreadable, 2);
});

await test('sync: when Dropbox forgets the cursor, or the account is another one, nothing is doubled or lost', async () => {
  const box = new FakeDropbox();
  const a = await device(box);
  await a.add();
  await a.sync();
  a.store.index.cursor = 'c999';
  same(await a.sync(), nothing);
  a.store.index.clear();
  const other = new FakeDropbox();
  await new Sync(a.store, a.store.index, new DropboxClient(async () => 'good', other.fetch)).run();
  same([a.store.items.size, other.list().length], [1, 3]);
});

await test('dropbox: an expired token is renewed once, other refusals are told', async () => {
  const box = new FakeDropbox();
  const asked = [];
  const client = new DropboxClient(async (force) => (asked.push(force), force ? 'good' : 'old'), box.fetch);
  same((await client.listFolder()).cursor, 'c0');
  same(asked, [false, true]);
  await fails(new DropboxClient(async () => 'bad', box.fetch).listFolder(), 'Dropbox sign-in needed');
  const full = async () => new Response(JSON.stringify({ error_summary: 'path/insufficient_space/..' }), { status: 409 });
  await fails(new DropboxClient(async () => 'good', full).upload('/x', new Blob(['x'])), 'Your Dropbox is full');
  same(await dropboxHash(new Blob([])), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

await test('dropbox: signing in with PKCE, then renewing', async () => {
  const storage = new MapStorage();
  let went = null;
  const posts = [];
  const answer = async (url, { body }) => {
    const form = Object.fromEntries(body);
    posts.push(form);
    if (form.grant_type === 'authorization_code') return new Response(JSON.stringify({ access_token: 'A1', expires_in: 14400, refresh_token: 'R' }));
    if (form.refresh_token === 'R') return new Response(JSON.stringify({ access_token: 'A2', expires_in: 14400 }));
    return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
  };
  const auth = new DropboxAuth({ appKey: 'KEY', name: 'x', storage, redirectUri: 'https://x.test/app/', navigate: (url) => (went = new URL(url)), fetchFn: answer });
  same([await auth.takeRedirect('?test'), auth.connected], [null, false]);
  await auth.signIn();
  const sent = Object.fromEntries(went.searchParams);
  same([went.origin + went.pathname, sent.client_id, sent.token_access_type, sent.redirect_uri], ['https://www.dropbox.com/oauth2/authorize', 'KEY', 'offline', 'https://x.test/app/']);
  same((await auth.takeRedirect('?code=C&state=forged')).error, 'state');
  await auth.signIn();
  const now = 1_000_000;
  same(await auth.takeRedirect(`?code=C&state=${went.searchParams.get('state')}`, now), { ok: true, error: null });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(posts[0].code_verifier)));
  same(went.searchParams.get('code_challenge'), btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  same([await auth.token(false, now), await auth.token(false, now + 14_400_000)], ['A1', 'A2']);
  auth.write('token', { ...auth.read('token'), refresh: 'withdrawn' });
  await fails(auth.token(true, now), 'Dropbox sign-in needed');
  same([auth.connected, auth.signedIn], [true, false], 'still wanted:');
});

report();
