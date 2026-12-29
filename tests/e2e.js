// Drives the real app in a frame, as a user would: take and import photos, describe, find, edit
// and delete them. It uses a database of its own, and needs a browser with a (fake) camera.

import { APP_VERSION } from '../js/config.js';
import { FakeDropbox } from './fake-dropbox.js';
import { report, same, test, until, yes } from './check.js';

const frame = document.getElementById('app');
const $ = (selector) => frame.contentDocument.querySelector(selector);
const $$ = (selector) => [...frame.contentDocument.querySelectorAll(selector)];
const button = (text, scope = '') => $$(`${scope} button`).find((b) => b.textContent.trim() === text);
const labelled = (label) => $(`[aria-label="${label}"]`);
const names = () => $$('.tile').map((t) => t.querySelector('.tile-name').textContent);
const pressed = () => $$('[aria-pressed="true"]').map((b) => b.textContent);
let answer = true; // to "Are you sure?"
let asked = [];

function type(selector, value) {
  const input = $(selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function open() {
  await new Promise((resolve) => {
    frame.onload = resolve;
    frame.src = `../index.html?test&${Math.random()}`;
  });
  frame.contentWindow.confirm = (text) => {
    asked.push(text);
    return answer;
  };
  frame.contentWindow.alert = (text) => asked.push(text);
  await until(() => $('#wardrobe'), 'the wardrobe');
}

async function openCamera() {
  button('Add clothes').click();
  await until(() => $('.shutter') && !$('.shutter').disabled && $('video').videoWidth, 'the camera');
}

/** A picture file: a garment in one colour before a grey wall, or with [garment] false only that colour. */
async function picture(color, garment = true) {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 800;
  const context = canvas.getContext('2d');
  context.fillStyle = garment ? '#808080' : color;
  context.fillRect(0, 0, 600, 800);
  context.fillStyle = color;
  if (garment) context.fillRect(150, 200, 300, 400);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg'));
  return new File([blob], `${color}.jpg`, { type: 'image/jpeg' });
}

function choose(files) {
  const list = new DataTransfer();
  files.forEach((f) => list.items.add(f));
  const input = $('#camera input[type=file]');
  input.files = list.files;
  input.dispatchEvent(new Event('change'));
}

/** Moves a finger over the photo in the editor; points are from 0 to 1. One point is a tap. */
function finger(...points) {
  const box = $('.cut-view').getBoundingClientRect();
  const send = (type, [x, y]) => $('.cut-stage').dispatchEvent(new frame.contentWindow.PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 7, clientX: box.left + x * box.width, clientY: box.top + y * box.height,
  }));
  send('pointerdown', points[0]);
  points.slice(1).forEach((p) => send('pointermove', p));
  send('pointerup', points.at(-1));
}

/** Whether the editor shows a spot as left out: it is tinted red there. */
function isOut(x, y) {
  const view = $('.cut-view');
  const [r, g] = view.getContext('2d').getImageData(Math.round(x * view.width), Math.round(y * view.height), 1, 1).data;
  return r - g > 90 && r < 230; // the red shirt itself is brighter
}

const cutDone = () => until(() => button('Adjust cut-out')?.hidden === false && $('.details-photo').naturalWidth, 'the cut-out');
const editorReady = () => until(() => $('#cutout') && !button('Done', '#cutout').disabled, 'the editor');

await test('the wardrobe opens empty', async () => {
  Object.keys(localStorage).filter((k) => k.startsWith('fashionscan-test.')).forEach((k) => localStorage.removeItem(k));
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('fashionscan-test');
    request.onsuccess = resolve;
    request.onerror = reject;
  });
  await open();
  yes($('.empty').textContent.includes('No clothes yet'), 'it is empty');
});

await test('photos from the camera are described one by one', async () => {
  await openCamera();
  yes(button('Done').disabled, 'nothing to finish yet');
  $('.shutter').click();
  $('.shutter').click();
  await until(() => button('Done · 2'), 'both photos');
  const track = $('video').srcObject.getTracks()[0];
  button('Done · 2').click();
  await until(() => $('#add'), 'the details');
  same([$('h1').textContent, track.readyState], ['New · 1 of 2', 'ended'], 'the camera is off:');
  await until(() => $('.details-photo').naturalWidth, 'the photo');

  button('Save').click();
  same($('.error').textContent, 'Choose a type first.');
  button('Jacket').click();
  button('Blue').click();
  button('Winter').click();
  type('#add input', 'Acme');
  button('Save').click();
  await until(() => $('h1').textContent === 'New · 2 of 2', 'the second photo');
  yes(!pressed().includes('Jacket') && !pressed().includes('Winter') && !$('#add input').value, 'an empty form');
  button('Skip').click();
  await until(() => $('#wardrobe'), 'the wardrobe');
  same(names(), ['Jacket']);
});

await test('photos are imported, and a file that is no picture is left out', async () => {
  asked = [];
  await openCamera();
  choose([await picture('red'), new File(['x'], 'notes.jpg'), await picture('white')]);
  await until(() => $('#add'), 'the details');
  same([$('h1').textContent, asked.length], ['New · 1 of 2', 1], asked.join());
  await cutDone();
  yes($('.details-photo').classList.contains('cut'), 'it is cut out');
  same(pressed(), ['Red'], 'the colour is suggested:');
  button('Shirt').click();
  button('Save').click();
  await until(() => $('h1').textContent === 'New · 2 of 2', 'the second photo');
  await cutDone();
  same(pressed(), ['White']);
  button('Shirt').click();
  const save = button('Save');
  save.click();
  save.click(); // a double tap must not store it twice
  await until(() => $('#wardrobe'), 'the wardrobe');
  same(names(), ['Shirt', 'Shirt', 'Jacket'], 'newest first:');
});

await test('everything is there after a restart, with pictures', async () => {
  await open();
  same(names(), ['Shirt', 'Shirt', 'Jacket']);
  await until(() => $$('.tile img').every((i) => i.naturalWidth), 'the pictures');
});

await test('search and filters narrow the grid, and last while an item is open', async () => {
  type('[type=search]', 'acm');
  same(names(), ['Jacket']);
  type('[type=search]', 'zebra');
  yes(!$('.content .empty').hidden, 'it says that nothing fits');
  type('[type=search]', '');
  labelled('Filters').click();
  yes(!button('Dress', '.sheet'), 'only types that are there');
  button('Shirt', '.sheet').click();
  button('Red', '.sheet').click();
  button('Show 1 item', '.sheet').click();
  yes(!$('.sheet'), 'the sheet is closed');
  same(names(), ['Shirt']);
  $('.tile').click();
  await until(() => $('canvas.item-photo.drawn'), 'the large cut-out');
  labelled('Back').click();
  same(names(), ['Shirt']);
  labelled('Remove filter Shirt').click();
  labelled('Remove filter Red').click();
  same(names().length, 3);
});

await test('a cut-out is corrected by tapping, drawing and undoing', async () => {
  $$('.tile')[1].click(); // the red shirt
  labelled('More').click();
  button('Adjust cut-out').click();
  await editorReady();
  yes(isOut(0.1, 0.1) && !isOut(0.5, 0.5), 'it starts with the stored cut-out');
  yes(labelled('Undo').disabled, 'nothing to undo');

  button('Keep').click();
  finger([0.1, 0.12]); // a tap: the test model keeps a disc there
  await until(() => !isOut(0.1, 0.12), 'the tapped part');
  yes(isOut(0.9, 0.9), 'the rest is still out');
  finger([0.1, 0.9], [0.5, 0.9], [0.9, 0.9]);
  yes(!isOut(0.5, 0.9) && isOut(0.5, 0.97), 'exactly the line is kept');
  labelled('Undo').click();
  yes(isOut(0.5, 0.9) && !isOut(0.1, 0.12), 'only the line is undone');
  labelled('Undo').click();
  yes(isOut(0.1, 0.12) && labelled('Undo').disabled, 'the tap too');

  finger([0.02, 0.02]);
  await until(() => !button('Done', '#cutout').disabled, 'the answer');
  labelled('Undo').click();
  button('Erase').click();
  finger([0.02, 0.98]); // nothing to erase there
  await until(() => $('.cut-status').textContent.startsWith('Nothing more to erase'), 'the message');

  // The lower half of the garment goes, so the picture becomes wider.
  const old = $('canvas.item-photo');
  for (let y = 0.52; y < 0.8; y += 0.03) finger([0.2, y], [0.5, y], [0.8, y]);
  button('Done', '#cutout').click();
  await until(() => $('canvas.item-photo.drawn') !== old && $('canvas.item-photo.drawn'), 'the changed item');
  yes($('.item-photo').width > $('.item-photo').height, 'the new shape');
  labelled('Back').click();
  await until(() => $$('.tile img')[1].naturalWidth, 'the new small picture');
  yes($$('.tile img')[1].naturalWidth > $$('.tile img')[1].naturalHeight, 'the grid has it too');
});

await test('the editor asks before it drops changes, and can go back to the whole photo', async () => {
  $$('.tile')[1].click();
  labelled('More').click();
  button('Adjust cut-out').click();
  await editorReady();

  // Two fingers move apart: the photo grows and nothing is drawn.
  const width = () => $('.cut-view').getBoundingClientRect().width;
  const touch = (type, pointerId, x) => $('.cut-stage').dispatchEvent(new frame.contentWindow.PointerEvent(type, { bubbles: true, cancelable: true, pointerId, clientX: x, clientY: 300 }));
  const before = width();
  touch('pointerdown', 1, 150);
  touch('pointermove', 1, 170);
  touch('pointerdown', 2, 250);
  touch('pointermove', 2, 330);
  touch('pointerup', 1, 170);
  touch('pointerup', 2, 330);
  yes(Math.abs(width() / before - 2) < 0.05, `zoomed ${width() / before} times`);
  yes(labelled('Undo').disabled && !isOut(0.5, 0.4), 'nothing was drawn');

  button('Erase').click();
  finger([0.3, 0.3], [0.7, 0.3]);
  yes(isOut(0.5, 0.3) && !isOut(0.5, 0.36), 'drawing is finer when zoomed');
  answer = false;
  labelled('Close').click();
  yes($('#cutout'), 'still open');
  answer = true;
  const close = [...frame.contentDocument.querySelectorAll('#cutout [aria-label="Close"]')][0];
  close.click();
  yes(!$('#cutout') && $('#item') && !$('#app').inert, 'closed');
  labelled('More').click();
  button('Adjust cut-out').click();
  await editorReady();
  button('Use whole photo', '#cutout').click();
  await until(() => $('img.item-photo')?.naturalWidth === 600, 'the whole photo');
  labelled('More').click();
  yes(button('Cut out'), 'it can be cut out again');
  button('Cancel').click();
  labelled('Back').click();
});

await test('a photo without a garment is used whole, and colours chosen by hand stay', async () => {
  await openCamera();
  choose([await picture('green', false), await picture('blue')]);
  await until(() => $('#add'), 'the details');
  await cutDone();
  yes($('.cut-note').textContent.startsWith('No garment was found') && !$('.details-photo').classList.contains('cut'), $('.cut-note').textContent);
  same(pressed(), []);
  button('Skip').click();
  button('Yellow').click(); // before the cut-out is done, or after it
  await cutDone();
  yes(pressed().includes('Yellow'), pressed().join());
  button('Adjust cut-out').click();
  await editorReady();
  const before = pressed().filter((p) => p !== 'Erase' && p !== 'Keep').join();
  button('Done', '#cutout').click();
  await until(() => !$('#cutout'), 'the details again');
  same(pressed().join(), before, 'the form is as it was:');
  labelled('Close').click();
  await until(() => $('#wardrobe'), 'the wardrobe');
});

await test('when the cut-out fails, clothes can still be saved', async () => {
  await open(); // so that no worker is running yet
  frame.contentWindow.Worker = class {
    postMessage() {
      setTimeout(() => this.onerror({ message: 'No model', preventDefault() {} }), 20);
    }
    terminate() {}
  };
  await openCamera();
  choose([await picture('blue')]);
  await until(() => $('#add'), 'the details');
  await until(() => $('.cut-note').textContent.includes('did not work'), 'the message');
  yes(!$('.details-photo').classList.contains('cut'), 'the whole photo');
  button('Shirt').click();
  button('Save').click();
  await until(() => $('#wardrobe'), 'the wardrobe');
  $('.tile').click();
  labelled('More').click();
  button('Delete').click();
  await until(() => $('#wardrobe'), 'the wardrobe again');
  await open();
});

await test('an item can be edited', async () => {
  $$('.tile')[2].click();
  labelled('More').click();
  button('Edit').click();
  same(pressed(), ['Jacket', 'Blue', 'Winter']);
  button('Black').click();
  type('#edit textarea', 'From Anna');
  button('Save').click();
  await until(() => $('#item'), 'the item');
  const text = $('.facts').textContent;
  yes(/Black.*Blue/.test(text) && text.includes('Acme') && text.includes('From Anna'), text);
});

await test('an item is deleted only after a yes', async () => {
  answer = false;
  labelled('More').click();
  button('Delete').click();
  yes($('#item'), 'still there');
  answer = true;
  labelled('More').click();
  button('Delete').click();
  await until(() => $('#wardrobe'), 'the wardrobe');
  same(names(), ['Shirt', 'Shirt']);
});

/** Moves one finger over the outfit, or a second one with another [pointerId]. */
function onBoard(type, [x, y], pointerId = 1) {
  const box = $('.board-stage .board').getBoundingClientRect();
  $('.board-stage').dispatchEvent(new frame.contentWindow.PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId, clientX: box.left + x * box.width, clientY: box.top + y * box.height,
  }));
}
const boardParts = () => $$('#outfit .board img').map((i) => [parseFloat(i.style.left), parseFloat(i.style.top), parseFloat(i.style.width)].map(Math.round));

await test('an outfit is put together, moved, resized and saved', async () => {
  button('Outfits').click();
  yes($('.empty').textContent.includes('No outfits yet'), 'none yet');
  button('New outfit').click();
  await until(() => $('#pick'), 'the choice');
  $$('#pick .tile')[0].click();
  $$('#pick .tile')[1].click();
  button('Done · 2').click();
  await until(() => $$('#outfit .board img').length === 2 && $$('#outfit .board img').every((i) => i.naturalWidth), 'both on the board');
  same(boardParts(), [[42, 27, 58], [50, 32, 58]], 'the second a little aside:');
  yes(labelled('Larger').disabled, 'nothing is selected');

  onBoard('pointerdown', [0.5, 0.32]);
  onBoard('pointermove', [0.6, 0.62]);
  onBoard('pointerup', [0.6, 0.62]);
  same(boardParts()[1], [60, 62, 58], 'moved:');
  onBoard('pointerdown', [0.6, 0.62]);
  onBoard('pointerdown', [0.8, 0.62], 2);
  onBoard('pointermove', [0.7, 0.62], 2);
  onBoard('pointerup', [0.6, 0.62]);
  onBoard('pointerup', [0.7, 0.62], 2);
  same(boardParts()[1], [55, 62, 29], 'two fingers make it smaller:');
  labelled('To the back').click();
  same(boardParts()[0], [55, 62, 29], 'now the lowest:');
  onBoard('pointerdown', [0.02, 0.98]);
  onBoard('pointerup', [0.02, 0.98]);
  yes(labelled('Larger').disabled, 'a tap beside takes the selection away');

  type('#outfit input', ' Office ');
  button('Save').click();
  await until(() => $('#outfits'), 'the list');
  same(names(), ['Office']);
});

await test('an outfit survives a restart and leads to and from its clothes', async () => {
  await open();
  $('.tile').click();
  button('Office').click();
  same([$('#outfit input').value, boardParts()[0]], ['Office', [55, 62, 29]]);
  labelled('Close').click(); // unchanged, so it doesn't ask
  yes($('#outfits'), 'closed');
  $('.tile').click();
  onBoard('pointerdown', [0.55, 0.62]);
  onBoard('pointerup', [0.55, 0.62]);
  labelled('Take out').click();
  same(boardParts().length, 1);
  answer = false;
  labelled('Close').click();
  yes($('#outfit'), 'it asks');
  answer = true;
  labelled('Close').click();
  same($$('.board img').length, 2, 'unchanged:');
});

let backup = null;
await test('a backup is saved, and brings deleted things back', async () => {
  const { navigator } = frame.contentWindow;
  labelled('Menu').click();
  yes(/Last backupNever/.test($('.facts').textContent), 'no backup yet');
  button('Back up').click();
  await until(() => button('Save backup'), 'the file');
  navigator.canShare = () => true;
  navigator.share = () => Promise.reject(new DOMException('', 'AbortError'));
  button('Save backup').click();
  await until(() => !button('Save backup').disabled, 'the button again');
  yes($('#backup'), 'changing your mind saves nothing');
  navigator.share = async ({ files }) => ([backup] = files);
  button('Save backup').click();
  await until(() => $('#menu'), 'the menu');
  yes(!/Never/.test($('.facts').textContent) && /^fashionscan-.*\.zip$/.test(backup.name), backup.name);
  delete navigator.canShare;
  delete navigator.share;

  labelled('Back').click();
  $('.tile').click();
  labelled('More').click();
  button('Delete').click();
  await until(() => $('#wardrobe'), 'the wardrobe');
  button('Outfits').click();
  $('.tile').click();
  labelled('More').click();
  button('Delete').click();
  await until(() => $('.empty'), 'no outfits');

  const restore = (chosen) => {
    labelled('Menu').click();
    const list = new DataTransfer();
    list.items.add(chosen);
    const input = $('#menu input[type=file]');
    input.files = list.files;
    input.dispatchEvent(new Event('change'));
  };
  restore(new File(['x'], 'x.zip'));
  await until(() => $('#restore').textContent.includes('damaged or not a backup'), 'the refusal');
  labelled('Close').click();
  labelled('Back').click();
  restore(backup);
  await until(() => button('Restore'), 'the question');
  yes($('#restore').textContent.includes('Of these, 1 item and 1 outfit are new'), $('#restore').textContent);
  button('Restore').click();
  await until(() => button('Show my clothes'), 'the end');
  button('Show my clothes').click();
  same(names(), ['Shirt', 'Shirt']);
  await until(() => $$('.tile img').every((i) => i.naturalWidth), 'the pictures');
  button('Outfits').click();
  same([names(), $$('.board img').length], [['Office'], 2]);
  button('Clothes').click();
});

await test('Dropbox: the wardrobe goes up, changes come down, and deleting reaches it', async () => {
  labelled('Menu').click();
  same($('#dropbox').textContent, 'Not connected');
  yes(button('Connect Dropbox'), 'it is offered');
  // As if the user had signed in.
  const set = (what, value) => localStorage.setItem(`fashionscan-test.dropbox.${what}`, JSON.stringify(value));
  set('token', { access: 'good', expires: Date.now() + 1e8, refresh: 'R' });
  set('connected', true);
  const box = new FakeDropbox();
  await open();
  frame.contentWindow.fetch = box.fetch;
  labelled('Menu').click();
  button('Sync now').click();
  await until(() => $('#dropbox').textContent.startsWith('Synced'), 'the first sync');
  same([box.list('items').length, box.list('outfits').length], [2, 1]);

  // Another device changes a shirt; this one hears of it with the next run and shows it.
  const [path] = box.list('items');
  const item = await box.json(path);
  await box.put(path, JSON.stringify({ ...item, type: 'dress', modified: Date.now() + 1000 }));
  labelled('Back').click();
  frame.contentWindow.dispatchEvent(new Event('online'));
  await until(() => names().includes('Dress'), 'the change on the screen');

  answer = false;
  asked = [];
  $$('.tile').find((t) => t.textContent.includes('Dress')).click();
  labelled('More').click();
  button('Delete').click();
  yes(asked[0].includes('also deleted in Dropbox'), asked[0]);
  answer = true;
  labelled('More').click();
  button('Delete').click();
  await until(() => box.list('items').length === 1 && !box.files.has(path), 'the deletion in Dropbox');

  frame.contentWindow.fetch = async () => new Response('{}', { status: 401 });
  localStorage.setItem('fashionscan-test.dropbox.token', 'null');
  frame.contentWindow.dispatchEvent(new Event('online'));
  await until(() => $('.notice')?.hidden === false, 'the notice');
  $('.notice').click();
  yes(button('Sign in to Dropbox') && $('#dropbox').textContent === 'Sign-in needed', 'it asks to sign in');
  button('Disconnect Dropbox').click();
  await until(() => button('Connect Dropbox'), 'disconnected');
  labelled('Back').click();
  same(names().length, 1, 'everything stays:');
});

await test('closing with photos asks first', async () => {
  await openCamera();
  $('.shutter').click();
  await until(() => button('Done · 1'), 'the photo');
  answer = false;
  labelled('Close').click();
  yes($('#camera'), 'still open');
  answer = true;
  labelled('Close').click();
  yes($('#wardrobe'), 'closed');
});

await test('without a camera, it says to use Photos', async () => {
  const devices = frame.contentWindow.navigator.mediaDevices;
  devices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  button('Add clothes').click();
  await until(() => $('.camera-message').textContent.includes('use Photos'), 'the message');
  yes($('.shutter').disabled, 'the shutter is off');
  labelled('Close').click();
  delete devices.getUserMedia;
});

await test('the menu shows counts and version, and nothing is wider than the screen', async () => {
  labelled('Menu').click();
  same(`fashionscan-${$('#version').textContent}`, APP_VERSION);
  await until(() => !$('.facts').textContent.includes('…'), 'the storage figures');
  yes(/Clothes1/.test($('.facts').textContent), $('.facts').textContent);
  labelled('Back').click();
  const root = frame.contentDocument.documentElement;
  yes(root.scrollWidth <= root.clientWidth && $('.content').scrollWidth <= $('.content').clientWidth, 'no sideways scrolling');
});

report();
