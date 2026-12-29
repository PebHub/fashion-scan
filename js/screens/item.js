// One garment: its photo and description.

import { COLORS, SEASONS, TYPES, labelOf } from '../catalog.js';
import { Shown } from '../pictures.js';
import { actionSheet, h, iconButton, problem, show, swatch, toast, topBar } from '../ui.js';

export function showItem({ go, store }, { id }) {
  const item = store.items.get(id);
  const shown = new Shown();
  const name = labelOf(TYPES, item.type);
  const img = h('img', { class: 'item-photo', alt: name });
  shown.put(img, store.image(item.photoId));
  const outfits = store.outfitsWith(id);

  const row = (label, value) => (value?.length ? h('div', {}, h('dt', {}, label), h('dd', {}, value)) : null);
  const facts = [
    row('Colours', item.colors.map((c) => h('span', { class: 'color' }, swatch(COLORS.find((x) => x.id === c)), labelOf(COLORS, c)))),
    row('Seasons', item.seasons.map((s) => labelOf(SEASONS, s)).join(', ')),
    row('Brand', item.brand),
    row('Size', item.size),
    row('Notes', item.notes),
    row('Outfits', outfits.map((o) => o.name).join(', ')),
    row('Added', new Date(item.created).toLocaleDateString(undefined, { dateStyle: 'medium' })),
  ];

  async function remove() {
    const inOutfits = outfits.length === 1 ? 'one outfit' : `${outfits.length} outfits`;
    const also = outfits.length ? ` It is also taken out of ${inOutfits}.` : '';
    if (!confirm(`Delete this item and its photo?${also}`)) return;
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
      { label: 'Delete', icon: 'trash', danger: true, run: remove },
    ]))),
    h('main', { class: 'content' }, img, h('dl', { class: 'facts' }, facts))),
  () => shown.leave());
}
