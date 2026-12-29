// Storage, version and updates.

import { lastBackup } from '../backup.js';
import { APP_VERSION } from '../config.js';
import { formatSize, h, icon, iconButton, show, topBar } from '../ui.js';
import { updateApp, versionNumber } from '../update.js';

export function showMenu({ go, store }) {
  const used = h('dd', {}, '…');
  const kept = h('dd', {}, '…');
  const row = (label, value) => h('div', {}, h('dt', {}, label), value);

  const last = lastBackup();
  const files = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true, onchange: () => files.files[0] && go('restore', { file: files.files[0] }) });

  show(h('div', { class: 'screen', id: 'menu' },
    topBar('Menu', iconButton('back', 'Back', () => go('wardrobe'))),
    h('main', { class: 'content' },
      h('dl', { class: 'facts' },
        row('Clothes', h('dd', {}, store.items.size)),
        row('Outfits', h('dd', {}, store.outfits.size)),
        row('Storage used', used),
        row('Protected from clean-up', kept),
        row('Last backup', h('dd', {}, last ? last.toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'Never')),
        row('Version', h('dd', { id: 'version' }, versionNumber(APP_VERSION)))),
      h('p', { class: 'note' }, 'Your wardrobe is kept only on this device. If it isn’t protected, the browser may delete it when space runs low. Back up now and then, and keep the file elsewhere.'),
      h('button', { class: 'wide', disabled: !store.items.size, onclick: () => go('backup') }, icon('save'), 'Back up'),
      h('button', { class: 'wide', onclick: () => files.click() }, icon('restore'), 'Restore from a backup'), files,
      h('button', { class: 'wide', onclick: updateApp }, icon('update'), 'Check for an update'))));

  Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]).then(([estimate, persisted]) => {
    used.textContent = estimate?.usage == null ? 'Unknown' : formatSize(estimate.usage);
    kept.textContent = persisted ? 'Yes' : 'No';
  }).catch(() => {
    used.textContent = kept.textContent = 'Unknown';
  });
}
