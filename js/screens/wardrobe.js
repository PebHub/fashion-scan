// The start screen: all clothes, with search and filters.

import { COLORS, SEASONS, TYPES, labelOf } from '../catalog.js';
import { Shown } from '../pictures.js';
import { chips, h, icon, iconButton, modal, show, topBar } from '../ui.js';

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;

const GROUPS = [
  { key: 'types', label: 'Type', choices: TYPES, of: (item) => [item.type] },
  { key: 'colors', label: 'Colour', choices: COLORS, of: (item) => item.colors },
  { key: 'seasons', label: 'Season', choices: SEASONS, of: (item) => item.seasons },
];

// Kept while the app runs, so coming back from an item leads to the same place.
const query = { search: '', types: [], colors: [], seasons: [] };
let scroll = 0;

export function showWardrobe({ go, store }) {
  const empty = store.items.size === 0;
  if (empty) Object.assign(query, { search: '', types: [], colors: [], seasons: [] });
  const shown = new Shown();
  const tiles = new Map(); // item id -> its tile, made once
  // Photos are read only when their tile comes near the screen.
  const near = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      near.unobserve(target);
      shown.put(target.querySelector('img'), store.thumb(target.dataset.id));
    }
  }, { rootMargin: '600px' });

  function tileOf(item) {
    if (!tiles.has(item.id)) {
      const tile = h('button', { class: 'tile', 'data-id': item.id, onclick: () => go('item', { id: item.id }) },
        h('img', { alt: '', class: item.maskId ? 'cut' : null }), h('span', { class: 'tile-name' }, labelOf(TYPES, item.type)), h('span', { class: 'tile-brand' }, item.brand));
      tiles.set(item.id, tile);
      near.observe(tile);
    }
    return tiles.get(item.id);
  }

  const grid = h('div', { class: 'grid' });
  const active = h('div', { class: 'chips active-filters' });
  const none = h('p', { class: 'empty' }, 'Nothing fits. Change the search or the filters.');
  const content = h('main', { class: 'content' }, active, grid, none);
  const search = h('input', {
    type: 'search', value: query.search, placeholder: 'Search', 'aria-label': 'Search', autocomplete: 'off', enterkeyhint: 'search',
    oninput: () => {
      query.search = search.value;
      render();
    },
  });

  /** Shows what fits, and returns how many that are. */
  function render() {
    const found = store.find(query);
    grid.replaceChildren(...found.map(tileOf));
    none.hidden = found.length > 0;
    active.replaceChildren(...GROUPS.flatMap(({ key, choices }) => query[key].map((id) => {
      const name = labelOf(choices, id);
      const remove = () => {
        query[key] = query[key].filter((x) => x !== id);
        render();
      };
      return h('button', { class: 'chip', 'aria-label': `Remove filter ${name}`, onclick: remove }, name, icon('close'));
    })));
    active.hidden = !active.children.length;
    return found.length;
  }

  function openFilters() {
    const items = [...store.items.values()];
    const showCount = (n) => (n === 1 ? 'Show 1 item' : `Show ${n} items`);
    let close = null;
    const ready = h('button', { class: 'primary', onclick: () => close() }, showCount(render()));
    // Only what the wardrobe has, and what is already chosen.
    const groups = GROUPS.map(({ key, label, choices, of }) => {
      const used = new Set([...items.flatMap(of), ...query[key]]);
      return chips(label, choices.filter((c) => used.has(c.id)), query[key], {
        onChange: (ids) => {
          query[key] = ids;
          ready.textContent = showCount(render());
        },
      });
    });
    const sheet = h('div', { class: 'sheet-box', role: 'dialog', 'aria-label': 'Filters' },
      h('div', { class: 'sheet-scroll' }, groups.map((g) => g.element)),
      h('div', { class: 'footer-buttons' }, h('button', { onclick: () => groups.forEach((g) => g.clear()) }, 'Clear'), ready));
    close = modal(sheet, 'sheet');
    sheet.parentElement.addEventListener('click', (e) => e.target === sheet.parentElement && close());
  }

  show(h('div', { class: 'screen', id: 'wardrobe' },
    topBar('Wardrobe', null, iconButton('menu', 'Menu', () => go('menu'))),
    isIos && !isInstalled() ? h('p', { class: 'install-hint' }, 'To install: tap Share, then “Add to Home Screen”.') : null,
    empty ? null : h('div', { class: 'search-bar' }, search, iconButton('filter', 'Filters', openFilters)),
    empty
      ? h('main', { class: 'content' }, h('div', { class: 'empty' }, icon('hanger'), h('h2', {}, 'No clothes yet'),
          h('p', {}, 'Lay or hang one piece at a time, in good light, and take its photo.')))
      : content,
    h('footer', { class: 'footer' }, h('div', { class: 'footer-buttons' },
      h('button', { class: 'primary', onclick: () => go('camera') }, icon('plus'), 'Add clothes')))),
  () => {
    scroll = content.scrollTop;
    near.disconnect();
    shown.leave();
  });
  if (!empty) {
    render();
    content.scrollTop = scroll;
  }
}
