// Storage, version and updates.

import { lastBackup } from '../backup.js';
import { APP_VERSION } from '../config.js';
import { formatSize, h, icon, iconButton, problem, show, toast, topBar } from '../ui.js';
import { updateApp, versionNumber } from '../update.js';

export function showMenu({ go, store, sync }) {
  const used = h('dd', {}, '…');
  const kept = h('dd', {}, '…');
  const row = (label, value) => h('div', {}, h('dt', {}, label), value);

  const last = lastBackup();
  const files = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true, onchange: () => files.files[0] && go('restore', { file: files.files[0] }) });

  const dropbox = h('dd', { id: 'dropbox' });
  const tellStatus = () => (dropbox.textContent = sync.describe());
  if (sync) {
    tellStatus();
    document.addEventListener('syncstatus', tellStatus);
  }

  async function connect() {
    if (!confirm('FashionScan keeps your clothes and outfits in step with its own folder in your Dropbox, and with your other devices, while the app is open. It can’t see anything else in your Dropbox.\n\nContinue to Dropbox?')) return;
    await sync.connect().catch((e) => problem('Dropbox could not be opened.', e));
  }

  async function disconnect() {
    if (!confirm('Stop syncing? Everything stays, here and in Dropbox.')) return;
    await sync.disconnect();
    go('menu');
    toast('Dropbox disconnected.');
  }

  const dropboxButtons = !sync ? [] : !sync.connected
    ? [h('button', { class: 'wide', onclick: connect }, icon('cloud'), 'Connect Dropbox')]
    : [
      h('button', { class: 'wide', onclick: () => (sync.auth.signedIn ? sync.now() : sync.connect()) }, icon('cloud'), sync.auth.signedIn ? 'Sync now' : 'Sign in to Dropbox'),
      h('button', { class: 'wide', onclick: disconnect }, icon('close'), 'Disconnect Dropbox'),
    ];

  show(h('div', { class: 'screen', id: 'menu' },
    topBar('Menu', iconButton('back', 'Back', () => go('wardrobe'))),
    h('main', { class: 'content' },
      h('dl', { class: 'facts' },
        row('Clothes', h('dd', {}, store.items.size)),
        row('Outfits', h('dd', {}, store.outfits.size)),
        row('Storage used', used),
        row('Protected from clean-up', kept),
        sync && row('Dropbox', dropbox),
        row('Last backup', h('dd', {}, last ? last.toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'Never')),
        row('Version', h('dd', { id: 'version' }, versionNumber(APP_VERSION)))),
      h('p', { class: 'note' }, sync?.connected
        ? 'Your wardrobe is on this device and in your Dropbox, under Apps. What you delete goes in both; Dropbox keeps deleted files for a while.'
        : 'Your wardrobe is kept only on this device. If it isn’t protected, the browser may delete it when space runs low. Back up now and then, and keep the file elsewhere.'),
      dropboxButtons,
      h('button', { class: 'wide', disabled: !store.items.size, onclick: () => go('backup') }, icon('save'), 'Back up'),
      h('button', { class: 'wide', onclick: () => files.click() }, icon('restore'), 'Restore from a backup'), files,
      h('button', { class: 'wide', onclick: updateApp }, icon('update'), 'Check for an update'))),
  () => document.removeEventListener('syncstatus', tellStatus));

  Promise.all([navigator.storage?.estimate?.(), navigator.storage?.persisted?.()]).then(([estimate, persisted]) => {
    used.textContent = estimate?.usage == null ? 'Unknown' : formatSize(estimate.usage);
    kept.textContent = persisted ? 'Yes' : 'No';
  }).catch(() => {
    used.textContent = kept.textContent = 'Unknown';
  });
}
