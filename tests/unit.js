// Checks of the app's parts, run in a browser by tests/unit.html.

import { COLORS, SEASONS, TYPES } from '../js/catalog.js';
import { APP_VERSION } from '../js/config.js';
import { makePictures, picturesOfFile } from '../js/pictures.js';
import { IdbBackend, MemoryBackend, Store } from '../js/store.js';
import { actionSheet, chips, formatSize, h, show } from '../js/ui.js';
import { versionNumber } from '../js/update.js';
import { fails, report, same, test, until, yes } from './check.js';

const blob = (content) => new Blob([content], { type: 'image/png' });
const pictures = (name = 'a', mask = true) => ({ photo: blob(`photo ${name}`), mask: mask ? blob(`mask ${name}`) : null, thumb: blob(`thumb ${name}`) });
const part = (item, layer = 0) => ({ itemId: item.id, x: 0.5, y: 0.5, scale: 1, layer });

await test('version: the app and its offline copy have the same version', async () => {
  const sw = await (await fetch('../sw.js', { cache: 'no-store' })).text();
  same(sw.match(/const VERSION = '([^']+)'/)?.[1], APP_VERSION);
  yes(versionNumber(APP_VERSION) > 0, 'the version has a number');
  same(versionNumber('fashionscan-models-7'), 0, 'the models are not a version');
});

await test('catalog: ids are unique', () => {
  for (const choices of [TYPES, COLORS, SEASONS]) same(new Set(choices.map((c) => c.id)).size, choices.length);
});

// The same checks for both ways of storing.
const databases = [];
const backends = {
  memory: async () => {
    const backend = new MemoryBackend();
    return { backend, reopen: async () => backend };
  },
  indexeddb: async () => {
    const name = `fashionscan-unit-${crypto.randomUUID()}`;
    const backend = await IdbBackend.open(name);
    databases.push({ name, backend });
    return {
      backend,
      reopen: async () => {
        const again = await IdbBackend.open(name);
        databases.push({ name, backend: again });
        return again;
      },
    };
  },
};

for (const [kind, make] of Object.entries(backends)) {
  await test(`store (${kind}): an item survives a restart, with its pictures`, async () => {
    const { backend, reopen } = await make();
    const store = await Store.open(backend);
    const item = await store.addItem({ type: 'shirt', colors: ['blue', 'white', 'blue', 'nonsense'], brand: '  Acme ', size: 40, extra: 1 }, pictures(), 1000);
    same([item.type, item.colors, item.brand, item.size, item.extra], ['shirt', ['white', 'blue'], 'Acme', '40', undefined]);
    const again = await Store.open(await reopen());
    same(again.items.get(item.id), item);
    same(await (await again.image(item.photoId)).text(), 'photo a');
    same(await (await again.image(item.maskId)).text(), 'mask a');
    same(await (await again.thumb(item.id)).text(), 'thumb a');
    same(await again.image('unknown'), null);
  });

  await test(`store (${kind}): needs a known type and a picture`, async () => {
    const { backend } = await make();
    const store = await Store.open(backend);
    await fails(store.addItem({}, pictures()), 'Choose a type');
    await fails(store.addItem({ type: 'spaceship' }, pictures()), 'Choose a type');
    await fails(store.addItem({ type: 'shirt' }, { thumb: blob('x') }), 'The picture is missing');
    same([store.items.size, (await backend.all('images')).length], [0, 0]);
  });

  await test(`store (${kind}): editing keeps the other fields`, async () => {
    const { backend, reopen } = await make();
    const store = await Store.open(backend);
    const item = await store.addItem({ type: 'shirt', brand: 'Acme' }, pictures(), 1000);
    await store.updateItem(item.id, { notes: 'Wool', created: 5, id: 'x' }, 2000);
    same((await Store.open(await reopen())).items.get(item.id), { ...item, notes: 'Wool', modified: 2000 });
    await fails(store.updateItem(item.id, { type: 'x' }), 'Choose a type');
    await fails(store.updateItem('gone', {}), 'This item no longer exists');
  });

  await test(`store (${kind}): a new mask is a new picture and replaces the old one`, async () => {
    const { backend } = await make();
    const store = await Store.open(backend);
    const item = await store.addItem({ type: 'shirt' }, pictures());
    const changed = await store.setMask(item.id, blob('better'), blob('small'));
    yes(changed.maskId !== item.maskId, 'a new id');
    same([await store.image(item.maskId), await (await store.image(changed.maskId)).text(), await (await store.thumb(item.id)).text()], [null, 'better', 'small']);
    same((await store.setMask(item.id, null, blob('whole'))).maskId, null);
    same((await backend.all('images')).length, 1, 'only the photo is left:');
  });

  await test(`store (${kind}): deleting an item removes its pictures and its place in outfits`, async () => {
    const { backend, reopen } = await make();
    const store = await Store.open(backend);
    const a = await store.addItem({ type: 'shirt' }, pictures('a'));
    const b = await store.addItem({ type: 'shoes' }, pictures('b', false));
    const outfit = await store.saveOutfit({ name: ' Work ', parts: [part(a), part(b, 1), { itemId: 'gone' }] }, 1000);
    same([outfit.name, outfit.parts.length], ['Work', 2]);
    same(store.outfitsWith(a.id).map((o) => o.id), [outfit.id]);
    await store.deleteItem(a.id, 2000);
    const again = await Store.open(await reopen());
    same([...again.items.keys()], [b.id]);
    same(again.outfits.get(outfit.id), { ...outfit, parts: [part(b, 1)], modified: 2000 });
    same([(await backend.all('images')).map((i) => i.id), (await backend.all('thumbs')).map((t) => t.itemId)], [[b.photoId], [b.id]]);
    const renamed = await store.saveOutfit({ ...outfit, name: 'Party', parts: [part(b)] }, 3000);
    same([renamed.id, renamed.created, renamed.modified], [outfit.id, 1000, 3000]);
    await store.deleteOutfit(outfit.id);
    await fails(store.deleteOutfit(outfit.id), 'This outfit no longer exists');
  });

  await test(`store (${kind}): stores everything of a change or nothing`, async () => {
    const { backend } = await make();
    await fails(backend.apply([{ store: 'items', put: { id: '1' } }, { store: 'outfits', put: { id: '2', bad: () => {} } }]));
    same([await backend.all('items'), await backend.all('outfits')], [[], []]);
    const store = await Store.open(backend);
    backend.apply = async () => { throw new Error('Disk full'); };
    await fails(store.addItem({ type: 'shirt' }, pictures()), 'Disk full');
    same(store.items.size, 0, 'nothing in memory either:');
  });
}

await test('store: changes run one after another, and a failed one does not stop the next', async () => {
  const store = await Store.open(new MemoryBackend());
  let changes = 0;
  store.onChange = () => changes++;
  const item = await store.addItem({ type: 'shirt' }, pictures());
  const work = [store.updateItem(item.id, { brand: 'Acme' }), store.updateItem('gone', {}), store.updateItem(item.id, { size: 'M' })];
  await Promise.allSettled(work);
  same([store.items.get(item.id).brand, store.items.get(item.id).size, changes], ['Acme', 'M', 3]);
});

await test('store: finds by type, colour, season and words', async () => {
  const store = await Store.open(new MemoryBackend());
  const add = (n, fields) => store.addItem({ notes: n, ...fields }, pictures(), Number(n.at(-1)));
  await add('one1', { type: 'shirt', colors: ['blue', 'white'], seasons: ['summer'], brand: 'Müller' });
  await add('two2', { type: 'jacket', colors: ['blue'], seasons: ['winter', 'autumn'] });
  await add('three3', { type: 'shirt', colors: ['red'] });
  const found = (query) => store.find(query).map((i) => i.notes);
  same(found(), ['three3', 'two2', 'one1'], 'newest first:');
  same(found({ types: ['shirt'] }), ['three3', 'one1']);
  same(found({ types: ['shirt', 'jacket'], colors: ['blue'] }), ['two2', 'one1']);
  same(found({ colors: ['white', 'red'] }), ['three3', 'one1'], 'any of the colours:');
  same(found({ seasons: ['winter'] }), ['two2']);
  same(found({ search: 'MÜL blue' }), ['one1']);
  same(found({ search: 'blue red' }), []);
  same(found({ search: '  ' }).length, 3);
});

// --- Pictures ---

/** Red on the left, transparent on the right. */
function painted(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#c8262c';
  context.fillRect(0, 0, width / 2, height);
  return canvas;
}
const sizeOf = async (picture) => {
  const bitmap = await createImageBitmap(picture);
  return [bitmap.width, bitmap.height];
};

await test('pictures: photo and small version have the right size and shape', async () => {
  const { photo, thumb } = await makePictures(painted(3000, 4000));
  same([await sizeOf(photo), await sizeOf(thumb), photo.type], [[1200, 1600], [360, 480], 'image/jpeg']);
  same(await sizeOf((await makePictures(painted(300, 200))).photo), [300, 200], 'a small one is not enlarged:');
});

await test('pictures: transparent parts become white, not black', async () => {
  const png = await new Promise((resolve) => painted(100, 100).toBlob(resolve, 'image/png'));
  const { photo } = await picturesOfFile(new File([png], 'x.png'));
  const context = painted(100, 100).getContext('2d');
  context.drawImage(await createImageBitmap(photo), 0, 0);
  const at = (x) => context.getImageData(x, 50, 1, 1).data;
  yes(at(90)[1] > 245 && at(10)[0] > 180 && at(10)[1] < 80, `right ${at(90)}, left ${at(10)}`);
});

await test('pictures: a photo turned by its camera is put upright', async () => {
  const jpeg = new Uint8Array(await (await makePictures(painted(200, 100))).photo.arrayBuffer());
  // An Exif note right after the start of the file: orientation 6, a quarter turn.
  const exif = new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
    0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const turned = new File([jpeg.slice(0, 2), exif, jpeg.slice(2)], 'x.jpg', { type: 'image/jpeg' });
  same(await sizeOf((await picturesOfFile(turned)).photo), [100, 200]);
});

await test('pictures: other files are refused', () =>
  fails(picturesOfFile(new File(['hello'], 'x.jpg')), 'This file is not a picture that can be read'));

await test('ui: chips choose one or several', () => {
  const heard = [];
  const tap = (c, label) => [...c.element.querySelectorAll('button')].find((b) => b.textContent === label).click();
  const one = chips('Type', TYPES, ['shirt'], { single: true });
  tap(one, 'Shoes');
  same(one.chosen(), ['shoes']);
  tap(one, 'Shoes');
  same(one.chosen(), [], 'a second tap takes it back:');
  const many = chips('Colours', COLORS, ['blue'], { onChange: (ids) => heard.push(ids) });
  tap(many, 'Black');
  many.clear();
  same([heard, many.element.querySelectorAll('[aria-pressed="true"]').length], [[['black', 'blue'], []], 0]);
});

await test('ui: leaving a screen runs its clean-up once', () => {
  let left = 0;
  show(h('p', {}, 'one'), () => left++);
  show(h('p', {}, 'two'));
  show(h('p', {}, 'three'));
  same([left, document.getElementById('app').textContent], [1, 'three']);
});

await test('ui: text is shown as text', () => {
  const el = h('p', { title: '"x"' }, '<b>bold</b>', null, false, 0);
  same([el.children.length, el.textContent, el.title], [0, '<b>bold</b>0', '"x"']);
});

await test('ui: an action sheet closes, then acts', () => {
  let openWhenRun = null;
  const sheet = () => document.querySelector('.sheet');
  actionSheet('Shirt', [{ label: 'Delete', icon: 'menu', danger: true, run: () => (openWhenRun = !!sheet()) }, null]);
  document.querySelector('.sheet-action').click();
  same([openWhenRun, sheet()], [false, null]);
  actionSheet('Shirt', []);
  sheet().click();
  same(sheet(), null, 'a tap outside closes it:');
});

await test('ui: sizes are readable', () => {
  same([0, 2048, 5 * 1024 ** 2, 3 * 1024 ** 3].map(formatSize), ['0 KB', '2 KB', '5.0 MB', '3.0 GB']);
});

databases.forEach(({ backend }) => backend.db.close());
for (const name of new Set(databases.map((d) => d.name))) indexedDB.deleteDatabase(name);
await until(async () => !(await indexedDB.databases()).some((d) => d.name.startsWith('fashionscan-unit-')), 'the test databases to go').catch(() => {});
report();
