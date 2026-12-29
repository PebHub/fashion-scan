// Start-up and moving between screens.

import { DATABASE, DROPBOX_APP_KEY } from './config.js';
import { IdbBackend, Store } from './store.js';
import { Syncing } from './syncing.js';
import { h, show } from './ui.js';
import { registerWorker } from './update.js';
import { showBackup, showRestore } from './screens/backup.js';
import { showCamera } from './screens/camera.js';
import { showAdd, showEdit } from './screens/details.js';
import { showItem } from './screens/item.js';
import { showMenu } from './screens/menu.js';
import { showOutfit, showOutfits } from './screens/outfits.js';
import { showWardrobe } from './screens/wardrobe.js';

const SCREENS = {
  wardrobe: showWardrobe, camera: showCamera, add: showAdd, item: showItem, edit: showEdit,
  outfits: showOutfits, outfit: showOutfit, menu: showMenu, backup: showBackup, restore: showRestore,
};

let current = 'wardrobe';

/** What every screen gets. [go] opens a screen; [about] says which item, for example. */
const context = {
  store: null,
  sync: null, // null without a Dropbox key
  go(name, about = {}) {
    // Sync may have removed what a screen is about.
    if (about.id && !context.store.items.has(about.id) && !context.store.outfits.has(about.id)) [name, about] = ['wardrobe', {}];
    current = name;
    SCREENS[name](context, about);
  },
  /** For the main screens: a line that leads to the menu if sync needs the user. */
  notice() {
    const { sync } = context;
    const needed = sync?.connected && ['signin', 'error'].includes(sync.status);
    return h('button', { class: 'notice', hidden: !needed, onclick: () => context.go('menu') }, needed ? `Dropbox: ${sync.describe()}` : '');
  },
  deletesInDropbox: () => (context.sync?.connected ? ' It is also deleted in Dropbox and on your other devices.' : ''),
};

/** Shows the main screens afresh after sync changed something, unless something lies over them. */
function onNews() {
  if (['wardrobe', 'outfits', 'menu'].includes(current) && !document.querySelector('.modal') && document.activeElement?.type !== 'search') context.go(current);
}

function onStatus() {
  document.querySelector('.notice')?.replaceWith(context.notice());
  document.dispatchEvent(new Event('syncstatus')); // for the menu
}

async function main() {
  registerWorker(); // first, so an update can still arrive if the rest fails
  try {
    context.store = await Store.open(await IdbBackend.open(DATABASE));
  } catch (e) {
    console.error(e);
    show(h('p', { class: 'empty' }, 'This browser does not allow storing your wardrobe. In Safari, turn off Private Browsing.'));
    return;
  }
  navigator.storage?.persist?.().catch(() => {}); // the menu shows whether the browser agreed
  if (DROPBOX_APP_KEY) context.sync = new Syncing(context.store, { onNews, onStatus });
  context.go('wardrobe');
  await context.sync?.start();
}

main();
