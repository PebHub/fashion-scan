// Checks of the app's parts, run in a browser by tests/unit.html.

import { COLORS, SEASONS, TYPES } from '../js/catalog.js';
import { backupName, makeBackup, newsIn, openBackup, restoreBackup } from '../js/backup.js';
import { mainColors, nameOf } from '../js/colors.js';
import { APP_VERSION } from '../js/config.js';
import { drawCut, finishCut, openForCutting, readMask } from '../js/cut.js';
import { applyMark, boundsOf, softEdge, tidy } from '../js/mask.js';
import { makePictures, picturesOfFile } from '../js/pictures.js';
import { IdbBackend, MemoryBackend, Store } from '../js/store.js';
import { actionSheet, chips, formatSize, h, show } from '../js/ui.js';
import { versionNumber } from '../js/update.js';
import { ZipReader, ZipWriter, crc32 } from '../js/zip.js';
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

// --- Masks and colours ---

/** A mask from rows of digits: 0 nothing, 9 garment, others in between. */
const drawn = (...rows) => Uint8ClampedArray.from(rows.join(''), (c) => (c === '9' ? 255 : c * 25));
const rowsOf = (alpha, width) => [...alpha].map((a) => (a === 255 ? 9 : a / 25)).join('').match(new RegExp(`.{${width}}`, 'g'));

await test('mask: uncertain edges become soft, the rest clear', () => {
  same([...softEdge([0, 0.3, 0.5, 0.7, 1])], [0, 0, 128, 255, 255]);
});

await test('mask: loose bits go, a second shoe and the soft edge stay', () => {
  const alpha = drawn('9930000000', '9920000990', '9910000990', '9900000990', '9900000000', '9900000030', '9900000390', '9900000000');
  tidy(alpha, 10);
  same(rowsOf(alpha, 10), ['9930000000', '9920000990', '9910000990', '9900000990', '9900000000', '9900000000', '9900000000', '9900000000']);
  same([...tidy(new Uint8ClampedArray(6).fill(90), 3)], [0, 0, 0, 0, 0, 0], 'nothing certain at all:');
});

await test('mask: tiny holes are closed, real ones stay open', () => {
  const alpha = new Uint8ClampedArray(100 * 100).fill(255);
  alpha[50 * 100 + 50] = 0;
  for (let y = 20; y < 30; y++) alpha.fill(0, y * 100 + 20, y * 100 + 30);
  tidy(alpha, 100);
  same([alpha[50 * 100 + 50], alpha[25 * 100 + 25]], [255, 0]);
});

await test('mask: the box around a garment', () => {
  same(boundsOf(drawn('00000', '00990', '09000', '00000'), 5), { x: 1, y: 1, width: 3, height: 2 });
  same(boundsOf(drawn('00', '00'), 2), null);
});

await test('mask: a mark changes only what it is about', () => {
  const byHand = drawn('9900', '0009');
  const before = drawn('9000', '0000');
  same(rowsOf(applyMark(byHand, before, drawn('0090', '0000'), true, 4), 4), ['9990', '0009'], 'keep only adds:');
  same(rowsOf(applyMark(byHand, before, drawn('0090', '0000'), false, 4), 4), ['0900', '0009'], 'erase only removes:');
  same(applyMark(byHand, before, before, true, 4), null, 'no difference:');
  const sure = drawn('9999999999');
  same(rowsOf(applyMark(sure, sure, drawn('0369999997'), false, 10), 10), ['0369999997'.replace('7', '9')], 'erase leaves no faint spots elsewhere:');
});

await test('colours: every colour of the catalogue is recognised, also darker and lighter', () => {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (const { id, hex } of COLORS) {
    for (const light of [0.93, 1, 1.05]) same(nameOf(...rgb(hex).map((v) => Math.min(255, Math.round(v * light)))), id, `${id} × ${light}:`);
  }
});

await test('colours: large parts count, small ones and the background do not', () => {
  const paint = [[200, 38, 44], [47, 111, 196], [60, 138, 71], [250, 250, 250]]; // red, blue, green, white
  const share = [0.5, 0.35, 0.05, 0.1];
  const n = 40000;
  const pixels = new Uint8ClampedArray(n * 4);
  const alpha = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    let part = 0;
    for (let sum = share[0]; i / n >= sum; sum += share[++part]);
    pixels.set([...paint[part], 255], i * 4);
    alpha[i] = part === 3 ? 0 : 255;
  }
  same(mainColors(pixels, alpha), ['red', 'blue']);
  same(mainColors(pixels, alpha.fill(0)), []);
});

await test('cut-out: the mask survives storing, and the pictures are cut to the garment', async () => {
  const { photo } = await makePictures(painted(1600, 1200)); // red on the left half
  const opened = await openForCutting(photo);
  const { width, height } = opened.canvas;
  same([width, height], [1024, 768]);
  const alpha = Uint8ClampedArray.from({ length: width * height }, (_, i) => (i % width >= 100 && i % width < 300 ? 255 : i % width === 300 ? 90 : 0));
  const cut = await finishCut(opened, alpha);
  same([cut.colors, cut.mask.type, cut.thumb.type], [['red'], 'image/png', 'image/png']);
  const back = await readMask(cut.mask, width, height);
  same(back.findIndex((a, i) => Math.abs(a - alpha[i]) > 1), -1, 'the mask is the same:');
  const [w, h] = await sizeOf(cut.thumb);
  yes(h === 480 && Math.abs(w - (480 * 234) / 768) < 3, `the small one is ${w} × ${h}`);
  const target = document.createElement('canvas');
  await drawCut(target, photo, cut.mask);
  yes(target.height === 1200 && Math.abs(target.width - 366) < 4, `the large one is ${target.width} × ${target.height}`);
  const at = (x) => [...target.getContext('2d').getImageData(x, 600, 1, 1).data];
  yes(at(5)[3] === 0 && at(180)[3] === 255 && at(180)[0] > 180 && at(180)[1] < 80, `edge ${at(5)}, middle ${at(180)}`);
  same(await finishCut(opened, new Uint8ClampedArray(width * height)), null, 'nothing kept:');
});

// --- Backup ---

const file = (content) => new Blob([content]);

await test('zip: files come back as they were, and damage is noticed', async () => {
  same(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const zip = new ZipWriter();
  await zip.add('a.txt', file('hello'));
  await zip.add('images/ü.bin', file(new Uint8Array([0, 255, 7])));
  const packed = zip.finish();
  const reader = await ZipReader.open(packed);
  same([[...reader.files.keys()], [...await reader.read('images/ü.bin')]], [['a.txt', 'images/ü.bin'], [0, 255, 7]]);
  await fails(reader.read('b'), 'b is missing in the backup');
  const bytes = new Uint8Array(await packed.arrayBuffer());
  bytes[36] ^= 1; // in "hello"
  await fails((await ZipReader.open(file(bytes))).read('a.txt'), 'a.txt is damaged in the backup');
  for (const bad of [file(''), file('hello'), packed.slice(0, packed.size - 30)]) await fails(ZipReader.open(bad), 'This file is damaged or not a backup');
});

/** A wardrobe with a cut-out shirt, whole shoes and an outfit of both. */
async function smallWardrobe() {
  const store = await Store.open(new MemoryBackend());
  const { photo, thumb } = await makePictures(painted(400, 300));
  const opened = await openForCutting(photo);
  const cut = await finishCut(opened, Uint8ClampedArray.from({ length: 400 * 300 }, (_, i) => (i % 400 < 150 ? 255 : 0)));
  const shirt = await store.addItem({ type: 'shirt', colors: ['red'], seasons: ['summer'], brand: 'Müller', size: 'M', notes: 'a\nb' }, { photo, mask: cut.mask, thumb: cut.thumb }, 1000);
  const shoes = await store.addItem({ type: 'shoes' }, { photo, thumb }, 2000);
  const outfit = await store.saveOutfit({ name: 'Work', parts: [part(shirt, 1), part(shoes)] }, 3000);
  return { store, shirt, shoes, outfit };
}
const bytesOf = async (picture) => [...new Uint8Array(await picture.arrayBuffer())].join();

await test('backup: restores everything into an empty wardrobe', async () => {
  const { store, shirt, shoes, outfit } = await smallWardrobe();
  const steps = [];
  const packed = await makeBackup(store, (done, of) => steps.push(`${done}/${of}`));
  same(steps, ['0/2', '1/2', '2/2']);
  const backup = await openBackup(packed);
  const backend = new MemoryBackend();
  const other = await Store.open(backend);
  same(newsIn(other, backup), { items: 2, outfits: 1 });
  same(await restoreBackup(other, backup), { items: 2, outfits: 1, failed: 0 });
  const again = await Store.open(backend);
  same([again.items.get(shirt.id), again.items.get(shoes.id), again.outfits.get(outfit.id)], [shirt, shoes, outfit]);
  for (const id of [shirt.photoId, shirt.maskId, shoes.photoId]) same(await bytesOf(await again.image(id)) === await bytesOf(await store.image(id)), true, 'the same picture:');
  same([await sizeOf(await again.thumb(shirt.id)), await sizeOf(await again.thumb(shoes.id))], [await sizeOf(await store.thumb(shirt.id)), await sizeOf(await store.thumb(shoes.id))]);
  same(newsIn(again, backup), { items: 0, outfits: 0 }, 'a second time:');
});

await test('backup: brings back older and deleted things, but keeps what is newer here', async () => {
  const { store, shirt, shoes, outfit } = await smallWardrobe();
  const backup = await openBackup(await makeBackup(store));
  await store.updateItem(shirt.id, { brand: 'Newer' }, 5000);
  await store.deleteItem(shoes.id, 6000);
  same(await restoreBackup(store, backup), { items: 1, outfits: 0, failed: 0 });
  same([store.items.get(shirt.id).brand, store.items.get(shoes.id), store.outfits.get(outfit.id).parts.length], ['Newer', shoes, 1]);

  // The other way round: the backup has the newer mask, and the old one goes.
  const { store: newer, shirt: same_ } = await smallWardrobe();
  const old = await openBackup(await makeBackup(newer));
  const target = await Store.open(new MemoryBackend());
  await restoreBackup(target, old);
  await newer.setMask(same_.id, null, blob('t'), 9000);
  await restoreBackup(target, await openBackup(await makeBackup(newer)));
  same([target.items.get(same_.id).maskId, await target.image(same_.maskId)], [null, null]);
});

await test('backup: a damaged picture costs only its own item, and strange files are refused', async () => {
  const { store, shirt } = await smallWardrobe();
  const backup = await openBackup(await makeBackup(store));
  backup.zip.files.get(`images/${shirt.photoId}.jpg`).crc ^= 1;
  const other = await Store.open(new MemoryBackend());
  same(await restoreBackup(other, backup), { items: 1, outfits: 1, failed: 1 });
  same([...other.outfits.values()][0].parts.length, 1, 'the outfit has the rest:');
  same(await makeBackup(store, () => false), null, 'stopped:');

  const packed = async (records) => {
    const zip = new ZipWriter();
    await zip.add('wardrobe.json', file(JSON.stringify(records)));
    return zip.finish();
  };
  await fails(openBackup(await packed({ hello: 1 })), 'This file is not a FashionScan backup');
  await fails(openBackup(await packed({ app: 'fashionscan', format: 2, items: [], outfits: [] })), 'This backup was made by a newer version. Update the app first');
  same(backupName(new Date(2026, 0, 5)), 'fashionscan-2026-01-05.zip');
});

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
  many.set(['red', 'white']);
  same(many.chosen(), ['white', 'red']);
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
