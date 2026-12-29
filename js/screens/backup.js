// Saving the wardrobe to a file, and bringing it back.

import { backupName, makeBackup, newsIn, noteBackup, openBackup, restoreBackup } from '../backup.js';
import { formatSize, h, iconButton, show, toast, topBar } from '../ui.js';

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const contents = ({ items, outfits }) => `${count(items, 'item', 'items')} and ${count(outfits, 'outfit', 'outfits')}`;

/** A screen that says how the work goes. [left] tells whether it was closed. */
function workScreen(id, title, onClose) {
  let left = false;
  const text = h('p', { role: 'status' });
  const bar = h('progress', { max: 1, value: 0 });
  const buttons = h('div', { class: 'footer-buttons' });
  show(h('div', { class: 'screen', id },
    topBar(title, iconButton('close', 'Close', onClose)),
    h('main', { class: 'content work' }, text, bar),
    h('footer', { class: 'footer' }, buttons)),
  () => (left = true));
  return {
    left: () => left,
    say(message, button = null) {
      text.textContent = message;
      buttons.replaceChildren(...(button ? [button] : []));
      buttons.parentElement.hidden = !button;
    },
    /** For the work: shows how far it is, and stops it once the screen is closed. */
    step: (verb) => (done, of) => {
      if (left) return false;
      bar.hidden = false;
      bar.max = Math.max(1, of);
      bar.value = done;
      text.textContent = `${verb} ${Math.min(done + 1, of)} of ${of}…`;
      return true;
    },
    noBar: () => (bar.hidden = true),
  };
}

export async function showBackup({ go, store }) {
  const screen = workScreen('backup', 'Back up', () => go('menu'));
  screen.say('Packing…');
  let file;
  try {
    const packed = await makeBackup(store, screen.step('Packing'));
    if (!packed || screen.left()) return;
    file = new File([packed], backupName(), { type: 'application/zip' });
  } catch (e) {
    console.warn('No backup', e);
    screen.noBar();
    return screen.say(`The backup could not be made. ${e.message}.`);
  }
  screen.noBar();
  // Sharing is allowed only right after a tap, so the file waits for one.
  const save = h('button', { class: 'primary', onclick: async () => {
    save.disabled = true;
    try {
      if (!await saveFile(file)) return;
      noteBackup();
      if (screen.left()) return;
      go('menu');
      toast('Backup saved.');
    } catch (e) {
      console.warn('Backup not saved', e);
      screen.say('The backup could not be saved. Try again.', save);
    } finally {
      save.disabled = false;
    }
  } }, 'Save backup');
  screen.say(`Ready: ${contents({ items: store.items.size, outfits: store.outfits.size })}, ${formatSize(file.size)}. Keep the file somewhere other than this device, such as iCloud Drive.`, save);
}

/** Offers the file to other apps, or downloads it. False if the user changed their mind. */
async function saveFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
      console.warn('Sharing did not work, so it is downloaded', e);
    }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export async function showRestore({ go, store }, { file }) {
  const screen = workScreen('restore', 'Restore', () => go('menu'));
  screen.noBar();
  screen.say('Reading the file…');
  let backup;
  try {
    backup = await openBackup(file);
  } catch (e) {
    return screen.left() || screen.say(`${e.message}.`);
  }
  if (screen.left()) return;
  const from = backup.created.toLocaleDateString(undefined, { dateStyle: 'medium' });
  const news = newsIn(store, backup);
  const all = { items: backup.items.length, outfits: backup.outfits.length };
  if (!news.items && !news.outfits) return screen.say(`This backup of ${from} has ${contents(all)}. Everything in it is already here.`);
  const start = h('button', { class: 'primary', onclick: async () => {
    screen.say('Restoring…');
    try {
      const done = await restoreBackup(store, backup, screen.step('Restoring'));
      if (!done || screen.left()) return;
      screen.noBar();
      const failed = done.failed ? ` ${count(done.failed, 'item was', 'items were')} damaged and left out.` : '';
      screen.say(`Restored ${contents(done)}.${failed}`, h('button', { class: 'primary', onclick: () => go('wardrobe') }, 'Show my clothes'));
    } catch (e) {
      console.warn('Restoring stopped', e);
      screen.noBar();
      if (!screen.left()) screen.say(`Restoring stopped, perhaps because storage is full. What was restored so far stays. ${e.message}`);
    }
  } }, 'Restore');
  screen.say(`This backup of ${from} has ${contents(all)}. ${news.items === all.items && news.outfits === all.outfits
    ? 'All of it will be added.' : `Of these, ${contents(news)} are new or newer and will be brought in.`} Nothing on this device is deleted.`, start);
}
