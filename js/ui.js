// Building blocks for the screens: elements, icons, dialogs and messages.

const app = document.getElementById('app');

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'value' || key === 'disabled' || key === 'hidden') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  hanger: '<path d="M10 7a2 2 0 1 1 3 1.7c-.7.4-1 .9-1 1.6v.7l-8.2 5c-1 .7-.6 2 .6 2h15.2c1.2 0 1.6-1.3.6-2L12 11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  photos: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.5"/>',
  light: '<path d="M13 2L5 14h6l-1 8 8-12h-6z"/>',
  filter: '<path d="M4 7h16M7 12h10M10 17h4"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.6L20 17M8.5 16.4L20 7"/>',
  smaller: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21M8 11h6"/>',
  larger: '<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21M8 11h6M11 8v6"/>',
  toFront: '<path d="M12 20V9M7 13l5-5 5 5M5 4h14"/>',
  toBack: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  save: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 01-.6-8.96A6 6 0 0118 10.1 4 4 0 0117.5 18z"/>',
  restore: '<path d="M12 15V4M7 8l5-5 5 5M5 14v6h14v-6"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  update: '<path d="M20 12a8 8 0 01-14.3 4.9M4 12A8 8 0 0118.3 7.1M18 3v4.5h-4.5M6 21v-4.5h4.5"/>',
};

export function icon(name) {
  const el = h('span', { class: 'icon', 'aria-hidden': 'true' });
  el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return el;
}

export const iconButton = (name, label, onClick) =>
  h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onclick: onClick }, icon(name));

/** The bar at the top of a screen. [left] and [right] are buttons, or null. */
export const topBar = (title, left = null, right = null) =>
  h('header', { class: 'bar' }, left ?? h('span', { class: 'bar-spacer' }), h('h1', {}, title), right ?? h('span', { class: 'bar-spacer' }));

/** The bar of the two main screens, which leads from one to the other and to the menu. */
export const mainBar = (current, go) => {
  const tab = (name, label) => h('button', { type: 'button', class: 'tab', 'aria-current': current === name ? 'page' : null, onclick: () => current !== name && go(name) }, label);
  return h('header', { class: 'bar' }, h('span', { class: 'bar-spacer' }),
    h('nav', { class: 'tabs' }, tab('wardrobe', 'Clothes'), tab('outfits', 'Outfits')),
    iconButton('menu', 'Menu', () => go('menu')));
};

/** A dot in the colour of [color], one of COLORS. */
export function swatch(color) {
  const el = h('span', { class: 'swatch', 'aria-hidden': 'true' });
  el.style.background = color.hex;
  return el;
}

/**
 * Buttons to choose any of [choices], or with [single] one. [chosen] gives the chosen ids, in
 * the order of the choices; [onChange] gets them after each tap. [set] chooses others, unheard.
 */
export function chips(label, choices, initial = [], { single = false, onChange = null } = {}) {
  const ids = new Set(initial);
  const chosen = () => choices.map((c) => c.id).filter((id) => ids.has(id));
  const paint = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', ids.has(choices[i].id)));
  const changed = () => {
    paint();
    onChange?.(chosen());
  };
  const tap = (id) => {
    const had = ids.has(id);
    if (single) ids.clear();
    if (had) ids.delete(id);
    else ids.add(id);
    changed();
  };
  const buttons = choices.map((c) =>
    h('button', { type: 'button', class: 'chip', 'aria-pressed': String(ids.has(c.id)), onclick: () => tap(c.id) }, c.hex ? swatch(c) : null, c.label));
  const element = h('div', { class: 'choice', role: 'group', 'aria-label': label, hidden: !choices.length },
    h('h2', {}, label), h('div', { class: 'chips' }, buttons));
  const clear = () => {
    ids.clear();
    changed();
  };
  const set = (wanted) => {
    ids.clear();
    wanted.forEach((id) => ids.add(id));
    paint();
  };
  return { element, chosen, clear, set };
}

let leaveScreen = null;

/** Shows [screen]; [onLeave] runs when another screen replaces it. */
export function show(screen, onLeave = null) {
  const leave = leaveScreen;
  leaveScreen = onLeave;
  leave?.();
  app.replaceChildren(screen);
}

/** Puts [content] over everything; returns a function that takes it away. */
export function modal(content, kind = 'dialog') {
  const layer = h('div', { class: `modal ${kind}` }, content);
  document.body.append(layer);
  return () => layer.remove();
}

/** A list of actions sliding up from the bottom. Each closes the sheet, then runs. */
export function actionSheet(title, actions) {
  let close = null;
  const sheet = h('div', { class: 'sheet-box', role: 'dialog', 'aria-label': title },
    h('h2', {}, title),
    actions.filter(Boolean).map(({ label, icon: name, run, danger }) =>
      h('button', { class: `sheet-action${danger ? ' danger' : ''}`, onclick: () => { close(); run(); } }, icon(name), label)),
    h('button', { class: 'sheet-cancel', onclick: () => close() }, 'Cancel'));
  close = modal(sheet, 'sheet');
  sheet.parentElement.addEventListener('click', (e) => e.target === sheet.parentElement && close());
}

let toastTimer = 0;
export function toast(message) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'status' }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 3500);
}

/** Tells the user what did not work, and why. */
export function problem(message, error) {
  console.warn(message, error);
  alert(error?.message ? `${message}\n\n${error.message}` : message);
}

export function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}
