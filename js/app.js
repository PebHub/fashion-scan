// Start-up and moving between screens.

import { DATABASE } from './config.js';
import { IdbBackend, Store } from './store.js';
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

/** What every screen gets. [go] opens a screen; [about] says which item, for example. */
const context = { store: null, go: (name, about = {}) => SCREENS[name](context, about) };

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
  context.go('wardrobe');
}

main();
