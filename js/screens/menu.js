// Storage, version and updates.

import { APP_VERSION } from '../config.js';
import { formatSize, h, icon, iconButton, show, topBar } from '../ui.js';
import { updateApp, versionNumber } from '../update.js';

export function showMenu({ go, store }) {
  const used = h('dd', {}, '…');
  const kept = h('dd', {}, '…');
  const row = (label, value) => h('div', {}, h('dt', {}, label), value);

  show(h('div', { class: 'screen', id: 'menu' },
    topBar('Menu', iconButton('back', 'Back', () => go('wardrobe'))),
    h('main', { class: 'content' },
      h('dl', { class: 'facts' },
        row('Clothes', h('dd', {}, store.items.size)),
        row('Outfits', h('dd', {}, store.outfits.size)),
        row('Storage used', used),
        row('Protected from clean-up', kept),
        row('Version', h('dd', { id: 'version' }, versionNumber(APP_VERSION)))),
      h('p', { class: 'note' }, 'Your wardrobe is kept only on this device. If it isn’t protected, the browser may delete it when space runs low.'),
      h('button', { class: 'wide', onclick: updateApp }, icon('update'), 'Check for an update'))));

  Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]).then(([estimate, persisted]) => {
    used.textContent = estimate?.usage == null ? 'Unknown' : formatSize(estimate.usage);
    kept.textContent = persisted ? 'Yes' : 'No';
  }).catch(() => {
    used.textContent = kept.textContent = 'Unknown';
  });
}
