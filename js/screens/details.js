// Describing clothes: new ones, photo by photo, and changing one that is in the wardrobe.

import { COLORS, SEASONS, TYPES } from '../catalog.js';
import { Shown } from '../pictures.js';
import { chips, h, iconButton, problem, show, toast, topBar } from '../ui.js';

/** The form for [item]'s fields, or empty ones. [read] gives what was entered. */
function detailsForm(store, item = {}) {
  const type = chips('Type', TYPES, item.type ? [item.type] : [], { single: true });
  const colors = chips('Colours', COLORS, item.colors);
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
    read: () => ({ type: type.chosen()[0], colors: colors.chosen(), seasons: seasons.chosen(), brand: brand.value, size: size.value, notes: notes.value }),
  };
}

/** One screen with a photo and the form. [save] gets the fields; while it runs, buttons are off. */
function detailsScreen({ id, title, photo, form, onClose, second = null, save }) {
  const shown = new Shown();
  const img = h('img', { class: 'details-photo', alt: 'The photo' });
  shown.put(img, photo);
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
    try {
      await save(fields);
    } catch (e) {
      problem('It could not be saved.', e);
      buttons.forEach((b) => (b.disabled = false));
    }
  };
  show(h('form', { class: 'screen', id, onsubmit },
    topBar(title, iconButton('close', 'Close', onClose)),
    h('main', { class: 'content' }, img, form.parts),
    h('footer', { class: 'footer' }, error, h('div', { class: 'footer-buttons' }, buttons))),
  () => shown.leave());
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
  detailsScreen({
    id: 'add',
    title: several ? `New · ${at + 1} of ${pictures.length}` : 'New',
    photo: pictures[at].photo,
    form: detailsForm(store),
    onClose: () => confirm(left === 1 ? 'Discard this photo?' : `Discard the remaining ${left} photos?`) && go('wardrobe'),
    second: several && h('button', { type: 'button', onclick: () => next(saved) }, 'Skip'),
    save: async (fields) => {
      await store.addItem(fields, pictures[at]);
      next(saved + 1);
    },
  });
}

export function showEdit({ go, store }, { id }) {
  const item = store.items.get(id);
  detailsScreen({
    id: 'edit',
    title: 'Edit',
    photo: store.image(item.photoId),
    form: detailsForm(store, item),
    onClose: () => go('item', { id }),
    save: async (fields) => {
      await store.updateItem(id, fields);
      go('item', { id });
    },
  });
}
