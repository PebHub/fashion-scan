// Drives the real app in a frame, as a user would: take and import photos, describe, find, edit
// and delete them. It uses a database of its own, and needs a browser with a (fake) camera.

import { APP_VERSION } from '../js/config.js';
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

/** A picture file in one colour. */
async function picture(color) {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 800;
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, 600, 800);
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

await test('the wardrobe opens empty', async () => {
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
  same(pressed(), [], 'an empty form:');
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
  button('Shirt').click();
  button('Red').click();
  button('Save').click();
  await until(() => $('h1').textContent === 'New · 2 of 2', 'the second photo');
  button('Shirt').click();
  button('White').click();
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
  await until(() => $('.item-photo')?.naturalWidth, 'the large photo');
  labelled('Back').click();
  same(names(), ['Shirt']);
  labelled('Remove filter Shirt').click();
  labelled('Remove filter Red').click();
  same(names().length, 3);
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
  yes(/Clothes2/.test($('.facts').textContent), $('.facts').textContent);
  labelled('Back').click();
  const root = frame.contentDocument.documentElement;
  yes(root.scrollWidth <= root.clientWidth && $('.content').scrollWidth <= $('.content').clientWidth, 'no sideways scrolling');
});

report();
