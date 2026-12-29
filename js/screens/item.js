// One garment: its photo and description.

import { COLORS, SEASONS, TYPES, labelOf } from '../catalog.js';
import { drawCut } from '../cut.js';
import { Shown, picturesOfFile, release } from '../pictures.js';
import { actionSheet, h, iconButton, problem, show, swatch, toast, topBar } from '../ui.js';
import { adjustCut } from './cutout.js';

export function showItem({ go, store, deletesInDropbox }, { id }) {
  const item = store.items.get(id);
  const shown = new Shown();
  const name = labelOf(TYPES, item.type);
  const picture = item.maskId
    ? h('canvas', { class: 'item-photo cut', role: 'img', 'aria-label': name, width: 3, height: 4 })
    : h('img', { class: 'item-photo', alt: name });
  if (item.maskId) drawGarment();
  else shown.put(picture, store.image(item.photoId));
  const outfits = store.outfitsWith(id);

  const row = (label, value) => (value?.length ? h('div', {}, h('dt', {}, label), h('dd', {}, value)) : null);
  const facts = [
    row('Colours', item.colors.map((c) => h('span', { class: 'color' }, swatch(COLORS.find((x) => x.id === c)), labelOf(COLORS, c)))),
    row('Seasons', item.seasons.map((s) => labelOf(SEASONS, s)).join(', ')),
    row('Brand', item.brand),
    row('Size', item.size),
    row('Notes', item.notes),
    row('Outfits', outfits.map((o) => h('button', { class: 'link', onclick: () => go('outfit', { id: o.id }) }, o.name || 'Outfit'))),
    row('Added', new Date(item.created).toLocaleDateString(undefined, { dateStyle: 'medium' })),
  ];

  async function drawGarment() {
    try {
      const [photo, mask] = await Promise.all([store.image(item.photoId), store.image(item.maskId)]);
      if (shown.left) return;
      await drawCut(picture, photo, mask);
      picture.classList.add('drawn');
      if (shown.left) release(picture);
    } catch (e) {
      console.warn('Cut-out not shown', e);
    }
  }

  async function adjust() {
    try {
      const photo = await store.image(item.photoId);
      const cut = await adjustCut(photo, item.maskId && await store.image(item.maskId));
      if (!cut) return;
      await store.setMask(id, cut.mask, cut.thumb ?? (await picturesOfFile(photo)).thumb);
      go('item', { id });
    } catch (e) {
      problem('The cut-out could not be changed.', e);
    }
  }

  async function remove() {
    const inOutfits = outfits.length === 1 ? 'one outfit' : `${outfits.length} outfits`;
    const also = outfits.length ? ` It is also taken out of ${inOutfits}.` : '';
    if (!confirm(`Delete this item and its photo?${also}${deletesInDropbox()}`)) return;
    try {
      await store.deleteItem(id);
      go('wardrobe');
      toast('Deleted.');
    } catch (e) {
      problem('It could not be deleted.', e);
    }
  }

  show(h('div', { class: 'screen', id: 'item' },
    topBar(name, iconButton('back', 'Back', () => go('wardrobe')), iconButton('more', 'More', () => actionSheet(name, [
      { label: 'Edit', icon: 'edit', run: () => go('edit', { id }) },
      { label: item.maskId ? 'Adjust cut-out' : 'Cut out', icon: 'cut', run: adjust },
      { label: 'Delete', icon: 'trash', danger: true, run: remove },
    ]))),
    h('main', { class: 'content' }, picture, h('dl', { class: 'facts' }, facts))),
  () => {
    shown.leave();
    if (item.maskId) release(picture);
  });
}
