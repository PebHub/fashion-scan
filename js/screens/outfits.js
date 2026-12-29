// Outfits: all of them, and putting one together. Clothes lie on a board, three wide by four high.
// A part has its middle at x and y, from 0 to 1, and is [scale] times as long as the board is wide.

import { TYPES, labelOf } from '../catalog.js';
import { Shown, canvasOf } from '../pictures.js';
import { actionSheet, chips, h, icon, iconButton, mainBar, modal, problem, show, toast, topBar } from '../ui.js';

/** Where a garment goes first, and what covers what: a higher layer lies on top. */
const PLACES = {
  accessory: { x: 0.17, y: 0.13, scale: 0.26, layer: 6 },
  bag: { x: 0.84, y: 0.6, scale: 0.32, layer: 5 },
  jacket: { x: 0.68, y: 0.3, scale: 0.62, layer: 4 },
  knitwear: { x: 0.42, y: 0.29, scale: 0.6, layer: 3 },
  top: { x: 0.42, y: 0.27, scale: 0.55, layer: 2 },
  shirt: { x: 0.42, y: 0.27, scale: 0.58, layer: 2 },
  dress: { x: 0.45, y: 0.42, scale: 0.95, layer: 2 },
  skirt: { x: 0.45, y: 0.63, scale: 0.5, layer: 1 },
  trousers: { x: 0.45, y: 0.65, scale: 0.75, layer: 1 },
  shoes: { x: 0.78, y: 0.88, scale: 0.32, layer: 3 },
  other: { x: 0.5, y: 0.5, scale: 0.4, layer: 6 },
};
const SMALLEST = 0.1;
const LARGEST = 1.6;
const between = (low, value, high) => Math.min(high, Math.max(low, value));

const outfitName = (outfit) => outfit.name || 'Outfit';
const byLayer = (parts) => [...parts].sort((a, b) => a.layer - b.layer);

function place(img, { x, y, scale }) {
  Object.assign(img.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${scale * 100}%` });
}

export function showOutfits({ go, store, notice }) {
  const shown = new Shown();
  const outfits = [...store.outfits.values()].sort((a, b) => b.created - a.created);
  const tile = (outfit) => h('button', { class: 'tile', onclick: () => go('outfit', { id: outfit.id }) },
    h('span', { class: 'board' }, byLayer(outfit.parts.filter((p) => store.items.has(p.itemId))).map((part) => {
      const img = h('img', { alt: '' });
      place(img, part);
      shown.put(img, store.thumb(part.itemId));
      return img;
    })),
    h('span', { class: 'tile-name' }, outfitName(outfit)));
  const none = store.items.size ? 'Put clothes from your wardrobe together and keep the combination.' : 'Add some clothes first, then put them together here.';
  show(h('div', { class: 'screen', id: 'outfits' },
    mainBar('outfits', go), notice(),
    h('main', { class: 'content' }, outfits.length
      ? h('div', { class: 'grid outfit-grid' }, outfits.map(tile))
      : h('div', { class: 'empty' }, icon('hanger'), h('h2', {}, 'No outfits yet'), h('p', {}, none))),
    h('footer', { class: 'footer' }, h('div', { class: 'footer-buttons' },
      h('button', { class: 'primary', disabled: !store.items.size, onclick: () => go('outfit') }, icon('plus'), 'New outfit')))),
  () => shown.leave());
}

/**
 * Lets the user choose clothes; gives the ids, or null if closed. [chosen] are chosen already.
 */
function pickClothes(store, chosen) {
  return new Promise((resolve) => {
    const ids = new Set(chosen);
    const shown = new Shown();
    const items = store.find();
    const finish = (result) => {
      shown.leave();
      close();
      document.getElementById('app').inert = false;
      resolve(result);
    };
    const done = h('button', { class: 'primary', onclick: () => finish([...ids]) });
    const count = () => (done.textContent = `Done · ${ids.size}`);
    const tiles = items.map((item) => {
      const img = h('img', { alt: '', class: item.maskId ? 'cut' : null, loading: 'lazy' });
      shown.put(img, store.thumb(item.id));
      const tile = h('button', { class: 'tile pick', 'aria-pressed': String(ids.has(item.id)), onclick: () => {
        if (!ids.delete(item.id)) ids.add(item.id);
        tile.setAttribute('aria-pressed', String(ids.has(item.id)));
        count();
      } }, img, h('span', { class: 'tile-name' }, labelOf(TYPES, item.type)), h('span', { class: 'tile-brand' }, item.brand));
      return tile;
    });
    const types = TYPES.filter((t) => items.some((i) => i.type === t.id));
    const filter = chips('Type', types, [], { onChange: (wanted) => tiles.forEach((tile, i) => (tile.hidden = wanted.length > 0 && !wanted.includes(items[i].type))) });
    count();
    document.getElementById('app').inert = true;
    const close = modal(h('div', { class: 'screen', id: 'pick', role: 'dialog', 'aria-label': 'Choose clothes' },
      topBar('Choose clothes', iconButton('close', 'Close', () => finish(null))),
      h('main', { class: 'content' }, types.length > 1 ? filter.element : null, h('div', { class: 'grid' }, tiles)),
      h('footer', { class: 'footer' }, h('div', { class: 'footer-buttons' }, done))), 'full');
  });
}

/** A small copy of a picture's transparency, to tell whether a finger is on the garment. */
function touchMap(img) {
  const size = 48;
  const canvas = canvasOf(size, size);
  const context = canvas.getContext('2d');
  const scale = size / Math.max(img.naturalWidth, img.naturalHeight);
  const [w, height] = [img.naturalWidth * scale, img.naturalHeight * scale];
  context.drawImage(img, (size - w) / 2, (size - height) / 2, w, height);
  const { data } = context.getImageData(0, 0, size, size);
  return (x, y) => data[(Math.floor(y * size) * size + Math.floor(x * size)) * 4 + 3] > 40;
}

/** Puts an outfit together: a new one, or the one with [id]. */
export function showOutfit({ go, store, deletesInDropbox }, { id = null }) {
  const outfit = id && store.outfits.get(id);
  const shown = new Shown();
  let parts = []; // {itemId, x, y, scale, img, touches}, the last on top
  let selected = null;

  const board = h('div', { class: 'board' });
  const hint = h('p', { class: 'board-hint' }, 'Add clothes, then drag them into place.');
  const stage = h('div', { class: 'board-stage' }, board, hint);
  const name = h('input', { value: outfit?.name ?? '', placeholder: 'Name, for example Office', 'aria-label': 'Name', autocomplete: 'off', enterkeyhint: 'done' });
  name.addEventListener('keydown', (e) => e.key === 'Enter' && name.blur());
  const resize = (factor) => () => {
    selected.scale = between(SMALLEST, selected.scale * factor, LARGEST);
    draw();
  };
  const tools = [
    iconButton('smaller', 'Smaller', resize(1 / 1.12)),
    iconButton('larger', 'Larger', resize(1.12)),
    iconButton('toBack', 'To the back', () => restack((others) => [selected, ...others])),
    iconButton('toFront', 'To the front', () => restack((others) => [...others, selected])),
    iconButton('trash', 'Take out', () => {
      selected.img.remove();
      restack((others) => others);
      select(null);
    }),
  ];
  const save = h('button', { class: 'primary', onclick: keep }, 'Save');
  const add = h('button', { onclick: choose }, icon('plus'), 'Clothes');

  /** What would be stored. */
  const result = () => ({
    name: name.value.trim(),
    parts: parts.map(({ itemId, x, y, scale }, layer) => ({ itemId, x, y, scale, layer })),
  });
  const draw = () => {
    parts.forEach((part) => place(part.img, part));
    save.disabled = !parts.length;
    hint.hidden = parts.length > 0;
  };
  function select(part) {
    selected = part;
    parts.forEach((p) => p.img.classList.toggle('selected', p === part));
    tools.forEach((t) => (t.disabled = !part));
  }
  function restack(order) {
    parts = order(parts.filter((p) => p !== selected));
    board.append(...parts.map((p) => p.img));
    draw();
  }
  function put({ itemId, x, y, scale }) {
    const img = h('img', { alt: labelOf(TYPES, store.items.get(itemId).type), draggable: 'false' });
    const part = { itemId, x, y, scale, img, touches: () => true };
    img.onload = () => (part.touches = touchMap(img));
    shown.put(img, store.thumb(itemId));
    return part;
  }

  async function choose() {
    const ids = await pickClothes(store, parts.map((p) => p.itemId));
    if (!ids) return;
    parts.filter((p) => !ids.includes(p.itemId)).forEach((p) => p.img.remove());
    parts = parts.filter((p) => ids.includes(p.itemId));
    const layerOf = (part) => PLACES[store.items.get(part.itemId).type].layer;
    for (const itemId of ids.filter((i) => !parts.some((p) => p.itemId === i))) {
      const { type } = store.items.get(itemId);
      const { x, y, scale } = PLACES[type];
      // A second one of a kind lies a little aside, so that both can be seen.
      const same = parts.filter((p) => store.items.get(p.itemId).type === type).length;
      const part = put({ itemId, x: between(0, x + same * 0.08, 1), y: between(0, y + same * 0.05, 1), scale });
      // Under the first one that belongs above it; the rest keeps the order it has.
      const above = parts.findIndex((p) => layerOf(p) > layerOf(part));
      parts.splice(above < 0 ? parts.length : above, 0, part);
    }
    board.append(...parts.map((p) => p.img));
    select(parts.includes(selected) ? selected : null);
    draw();
  }

  async function keep() {
    save.disabled = true;
    try {
      await store.saveOutfit({ id, ...result() });
      go('outfits');
      toast('Outfit saved.');
    } catch (e) {
      problem('The outfit could not be saved.', e);
      save.disabled = false;
    }
  }

  async function remove() {
    if (!confirm(`Delete this outfit? Your clothes stay.${deletesInDropbox()}`)) return;
    try {
      await store.deleteOutfit(id);
      go('outfits');
      toast('Deleted.');
    } catch (e) {
      problem('It could not be deleted.', e);
    }
  }

  function close() {
    if (JSON.stringify(result()) !== before && !confirm('Discard your changes?')) return;
    go('outfits');
  }

  // --- Fingers: one moves a garment, two also change its size ---

  const fingers = new Map();
  const spot = ({ clientX, clientY }) => {
    const box = board.getBoundingClientRect();
    return { x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height };
  };
  /** The garment under a finger; if none is, the one whose box is. */
  function partAt({ x, y }) {
    const inBox = parts.map((part) => {
      const { width, height } = board.getBoundingClientRect();
      return { part, x: (x - part.x) / part.scale + 0.5, y: ((y - part.y) * height) / width / part.scale + 0.5 };
    }).filter((p) => p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1);
    return (inBox.findLast((p) => p.part.touches(p.x, p.y)) ?? inBox.at(-1))?.part ?? null;
  }
  const gesture = () => {
    const spots = [...fingers.values()].map(spot);
    const [a, b = a] = spots;
    const box = board.getBoundingClientRect();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.max(20, Math.hypot((a.x - b.x) * box.width, (a.y - b.y) * box.height)), fingers: spots.length };
  };

  stage.addEventListener('pointerdown', (event) => {
    if (fingers.size === 2 || event.button) return;
    event.preventDefault();
    document.activeElement?.blur?.();
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // The finger is gone already.
    }
    // The second finger may lie beside a small garment and still mean it.
    if (!fingers.size) select(partAt(spot(event)));
    fingers.set(event.pointerId, event);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!fingers.has(event.pointerId)) return;
    const from = gesture();
    fingers.set(event.pointerId, event);
    if (!selected) return;
    const to = gesture();
    selected.x = between(0, selected.x + to.x - from.x, 1);
    selected.y = between(0, selected.y + to.y - from.y, 1);
    if (to.fingers === 2) selected.scale = between(SMALLEST, (selected.scale * to.apart) / from.apart, LARGEST);
    draw();
  });
  for (const end of ['pointerup', 'pointercancel']) stage.addEventListener(end, (event) => fingers.delete(event.pointerId));

  show(h('div', { class: 'screen', id: 'outfit' },
    topBar(outfit ? 'Outfit' : 'New outfit', iconButton('close', 'Close', close),
      outfit && iconButton('more', 'More', () => actionSheet(outfitName(outfit), [{ label: 'Delete', icon: 'trash', danger: true, run: remove }]))),
    h('div', { class: 'outfit-name' }, name),
    stage,
    h('footer', { class: 'footer' },
      h('div', { class: 'board-tools', role: 'group', 'aria-label': 'Selected garment' }, tools),
      h('div', { class: 'footer-buttons' }, add, save))),
  () => shown.leave());
  if (outfit) {
    parts = byLayer(outfit.parts.filter((p) => store.items.has(p.itemId))).map(put);
    board.append(...parts.map((p) => p.img));
  }
  select(null);
  draw();
  const before = JSON.stringify(result());
  if (!outfit) choose();
}
