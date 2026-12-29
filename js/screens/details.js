// Describing clothes: new ones, photo by photo, and changing one that is in the wardrobe.

import { COLORS, SEASONS, TYPES } from '../catalog.js';
import { cutOut } from '../cut.js';
import { Shown } from '../pictures.js';
import { isModelHere } from '../segment.js';
import { chips, h, icon, iconButton, problem, show, toast, topBar } from '../ui.js';
import { adjustCut } from './cutout.js';

/**
 * The form for [item]'s fields, or empty ones. [read] gives what was entered; [suggest] fills in
 * colours, unless some were chosen by hand.
 */
function detailsForm(store, item = {}) {
  const type = chips('Type', TYPES, item.type ? [item.type] : [], { single: true });
  let colorsChosen = false;
  const colors = chips('Colours', COLORS, item.colors, { onChange: () => (colorsChosen = true) });
  const seasons = chips('Seasons', SEASONS, item.seasons);
  const brands = [...new Set([...store.items.values()].map((i) => i.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const brand = h('input', { value: item.brand ?? '', list: 'brands', autocomplete: 'off', autocapitalize: 'words' });
  const size = h('input', { value: item.size ?? '', autocomplete: 'off', autocapitalize: 'characters' });
  const notes = h('textarea', { value: item.notes ?? '', rows: 3 });
  const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
  return {
    parts: [
      type.element, colors.element, seasons.element,
      h('div', { class: 'field-pair' }, field('Brand', brand), field('Size', size)),
      field('Notes', notes),
      h('datalist', { id: 'brands' }, brands.map((b) => h('option', { value: b }))),
    ],
    suggest: (ids) => colorsChosen || colors.set(ids),
    read: () => ({ type: type.chosen()[0], colors: colors.chosen(), seasons: seasons.chosen(), brand: brand.value, size: size.value, notes: notes.value }),
  };
}

/** One screen with [picture] and the form. [save] gets the fields; while it runs, buttons are off. */
function detailsScreen({ id, title, picture, form, onClose, onLeave, second = null, save }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'primary' }, 'Save');
  const buttons = [second, submit].filter(Boolean);
  const onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const fields = form.read();
    if (!fields.type) {
      error.textContent = 'Choose a type first.';
      return;
    }
    error.textContent = '';
    buttons.forEach((b) => (b.disabled = true));
    submit.textContent = 'Saving…';
    try {
      await save(fields);
    } catch (e) {
      problem('It could not be saved.', e);
      buttons.forEach((b) => (b.disabled = false));
      submit.textContent = 'Save';
    }
  };
  show(h('form', { class: 'screen', id, onsubmit },
    topBar(title, iconButton('close', 'Close', onClose)),
    h('main', { class: 'content' }, picture, form.parts),
    h('footer', { class: 'footer' }, error, h('div', { class: 'footer-buttons' }, buttons))), onLeave);
}

/** The cut-out of one of the new pictures, begun only once unless it fails. */
function cutOf(picture) {
  picture.cut ??= cutOut(picture.photo).catch((e) => {
    picture.cut = null;
    throw e;
  });
  return picture.cut;
}

/**
 * The picture on top of a new item: the photo, then its cut-out, which can be adjusted. [settled]
 * promises {mask, thumb} to store, once it is clear; [suggest] hears the colours that were found.
 */
function newPicture(picture, suggest) {
  const shown = new Shown();
  const img = h('img', { alt: 'The photo' });
  const status = h('p', { class: 'cut-note', role: 'status' });
  const adjust = h('button', { type: 'button', hidden: true, onclick: change }, icon('cut'), 'Adjust cut-out');
  const whole = h('button', { type: 'button', onclick: () => use(null) }, 'Use whole photo');
  let result = null;
  let settle = null;
  const settled = new Promise((resolve) => (settle = resolve));

  /** Takes [cut], or without one the whole photo. */
  function use(cut, note = '') {
    result = cut?.mask ? cut : { mask: null, thumb: picture.thumb, colors: [] };
    img.className = `details-photo${result.mask ? ' cut' : ''}`;
    shown.put(img, result.mask ? result.thumb : picture.photo);
    suggest(result.colors);
    status.textContent = note;
    status.hidden = !note;
    whole.hidden = true;
    adjust.hidden = false;
    settle();
  }

  async function change() {
    const cut = await adjustCut(picture.photo, result.mask);
    if (cut && !shown.left) use(cut);
  }

  async function start() {
    img.className = 'details-photo';
    shown.put(img, picture.photo);
    const cutting = cutOf(picture);
    status.textContent = 'Cutting out…';
    isModelHere().then((here) => {
      if (!here && !result) status.textContent = 'Getting the cut-out ready. This downloads about 45 MB, only this once.';
    });
    try {
      const cut = await cutting;
      if (!result) use(cut, cut ? '' : 'No garment was found, so the whole photo is used.');
    } catch (e) {
      console.warn('No cut-out', e);
      if (!result) use(null, navigator.onLine ? 'The cut-out did not work, so the whole photo is used.' : 'The first cut-out needs the internet, so the whole photo is used.');
    }
  }
  start();

  return {
    element: h('div', { class: 'new-picture' }, img, status, adjust, whole),
    settled: settled.then(() => result),
    stored: () => result,
    shown,
  };
}

/** Asks about [pictures] one by one. Each is stored as soon as it is saved. */
export function showAdd({ go, store }, { pictures, at = 0, saved = 0 }) {
  const next = (nowSaved) => {
    if (at + 1 < pictures.length) return go('add', { pictures, at: at + 1, saved: nowSaved });
    go('wardrobe');
    if (nowSaved) toast(nowSaved === 1 ? 'Added to your wardrobe.' : `${nowSaved} added to your wardrobe.`);
  };
  const left = pictures.length - at;
  const several = pictures.length > 1;
  const form = detailsForm(store);
  const picture = newPicture(pictures[at], form.suggest);
  // The next one is cut out while this one is described.
  picture.settled.then(() => !picture.shown.left && at + 1 < pictures.length && cutOf(pictures[at + 1]).catch(() => {}));
  detailsScreen({
    id: 'add',
    title: several ? `New · ${at + 1} of ${pictures.length}` : 'New',
    picture: picture.element,
    form,
    onLeave: () => picture.shown.leave(),
    onClose: () => confirm(left === 1 ? 'Discard this photo?' : `Discard the remaining ${left} photos?`) && go('wardrobe'),
    second: several && h('button', { type: 'button', onclick: () => next(saved) }, 'Skip'),
    save: async (fields) => {
      await picture.settled;
      if (picture.shown.left) return;
      // The form is read once more: colours may have been suggested in the meantime.
      const { mask, thumb } = picture.stored();
      await store.addItem({ ...fields, colors: form.read().colors }, { photo: pictures[at].photo, mask, thumb });
      pictures[at] = null; // its memory is needed for the others
      next(saved + 1);
    },
  });
}

export function showEdit({ go, store }, { id }) {
  const item = store.items.get(id);
  const shown = new Shown();
  const img = h('img', { class: `details-photo${item.maskId ? ' cut' : ''}`, alt: 'The photo' });
  shown.put(img, item.maskId ? store.thumb(id) : store.image(item.photoId));
  detailsScreen({
    id: 'edit',
    title: 'Edit',
    picture: img,
    form: detailsForm(store, item),
    onLeave: () => shown.leave(),
    onClose: () => go('item', { id }),
    save: async (fields) => {
      await store.updateItem(id, fields);
      go('item', { id });
    },
  });
}
