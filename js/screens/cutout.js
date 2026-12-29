// Correcting a cut-out by hand. It lies over the screen that asks for it, so nothing entered there
// gets lost. A tap asks the model about a whole part; drawing changes exactly what is drawn over.

import { MIDDLE, alphaCanvas, finishCut, markAt, openForCutting, readMask } from '../cut.js';
import { applyMark } from '../mask.js';
import { canvasOf, release } from '../pictures.js';
import { findGarment } from '../segment.js';
import { h, iconButton, modal, problem, topBar } from '../ui.js';

const BRUSH = 30; // on the screen, whatever the zoom
const TAP = 8; // a finger that moves less than this only taps
const ZOOM = 8;
const UNDOS = 20;
const HINT = 'Red is left out. Tap a part, or draw over it. Zoom with two fingers.';

/**
 * Opens the editor for [photo], starting from [mask] or, without one, from a new cut-out. Gives
 * {mask, thumb, colors}, with no mask if the whole photo is wanted, or null if it was closed.
 */
export function adjustCut(photo, mask = null) {
  return new Promise((resolve) => open(photo, mask, resolve));
}

function open(photo, storedMask, resolve) {
  let opened = null; // {canvas, pixels} of the photo
  let state = null; // {alpha, strokes, answer}: the mask, the taps so far, the model's last answer
  const history = [];
  let keep = false;
  let busy = true;
  let closed = false;

  const view = h('canvas', { class: 'cut-view' });
  const cover = canvasOf(1, 1); // what is left out, in red
  const live = canvasOf(1, 1); // the mask, with the line being drawn
  const stage = h('main', { class: 'cut-stage' }, view);
  const status = h('p', { class: 'cut-status', role: 'status' });
  const undo = iconButton('undo', 'Undo', () => {
    state = history.pop();
    changed();
    say(HINT);
  });
  const tool = (label, value) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(keep === value), onclick: () => {
      keep = value;
      tools.forEach((t, i) => t.setAttribute('aria-pressed', String(keep === !!i)));
    },
  }, label);
  const tools = [tool('Erase', false), tool('Keep', true)];
  const whole = h('button', { type: 'button', onclick: () => finish({ mask: null, thumb: null, colors: [] }) }, 'Use whole photo');
  const done = h('button', { type: 'button', class: 'primary', onclick: accept }, 'Done');

  const app = document.getElementById('app');
  app.inert = true;
  const closeLayer = modal(h('div', { class: 'screen', id: 'cutout', role: 'dialog', 'aria-label': 'Cut-out' },
    topBar('Cut-out', iconButton('close', 'Close', close), undo),
    stage,
    h('footer', { class: 'footer' }, status,
      h('div', { class: 'chips cut-tools', role: 'group', 'aria-label': 'Tool' }, tools),
      h('div', { class: 'footer-buttons' }, whole, done))), 'full');

  const say = (text) => (status.textContent = text);
  function setBusy(on) {
    busy = on;
    undo.disabled = on || !history.length;
    done.disabled = on || !state;
    tools.forEach((t) => (t.disabled = on));
  }
  setBusy(true);
  start();

  async function start() {
    say('Cutting out…');
    try {
      const loaded = await openForCutting(photo);
      if (closed) return release(loaded.canvas);
      opened = loaded;
    } catch (e) {
      if (closed) return;
      finish(null);
      return problem('The photo could not be opened.', e);
    }
    const { width, height } = opened.canvas;
    for (const canvas of [view, cover, live]) Object.assign(canvas, { width, height });
    view.getContext('2d').drawImage(opened.canvas, 0, 0);
    fit();
    let alpha = null;
    let hint = HINT;
    try {
      alpha = storedMask ? await readMask(storedMask, width, height) : await findGarment(opened.pixels, [MIDDLE], { clean: true });
      if (!alpha.some((a) => a > 127)) throw new Error('Nothing found');
    } catch (e) {
      console.warn('No cut-out to start from', e);
      alpha = new Uint8ClampedArray(width * height).fill(255);
      hint = 'No garment was found. Draw over what should go. Zoom with two fingers.';
    }
    if (closed) return;
    state = { alpha, strokes: [MIDDLE], answer: null };
    changed();
    say(hint);
  }

  function change(next) {
    history.push(state);
    if (history.length > UNDOS) history.shift();
    state = next;
    changed();
  }

  function changed() {
    alphaCanvas(state.alpha, live.width, live.height, live);
    draw();
    setBusy(false);
  }

  function draw() {
    const red = cover.getContext('2d');
    red.globalCompositeOperation = 'copy';
    red.fillStyle = '#d0103a';
    red.fillRect(0, 0, cover.width, cover.height);
    red.globalCompositeOperation = 'destination-out';
    red.drawImage(live, 0, 0);
    const context = view.getContext('2d');
    context.globalAlpha = 1;
    context.drawImage(opened.canvas, 0, 0);
    context.globalAlpha = 0.6;
    context.drawImage(cover, 0, 0);
  }

  // --- Taps ---

  async function tapped({ x, y }) {
    const isKeep = keep;
    setBusy(true);
    say('Looking at this part…');
    const strokes = [...state.strokes, markAt(x, y, isKeep)];
    try {
      const before = state.answer ?? await findGarment(opened.pixels, state.strokes);
      const answer = await findGarment(opened.pixels, strokes);
      if (closed) return;
      const alpha = applyMark(state.alpha, before, answer, isKeep, view.width);
      if (alpha) change({ alpha, strokes, answer });
      say(alpha ? HINT : `Nothing more to ${isKeep ? 'keep' : 'erase'} was found there. Draw over it instead.`);
    } catch (e) {
      if (closed) return;
      console.warn('Tap not answered', e);
      say('Tapping does not work right now. Draw over the part instead.');
    }
    setBusy(false);
  }

  // --- Fingers: one draws, two move and zoom ---

  const fingers = new Map();
  let line = null; // {points, moved}
  let zoom = { scale: 1, x: 0, y: 0 };

  /** Makes the photo as large as fits; zooming comes on top. */
  function fit() {
    const scale = Math.min(stage.clientWidth / view.width, stage.clientHeight / view.height);
    view.style.width = `${view.width * scale}px`;
    view.style.height = `${view.height * scale}px`;
    place({ scale: 1, x: 0, y: 0 });
  }
  function place(wanted) {
    const scale = Math.min(ZOOM, Math.max(1, wanted.scale));
    // Never so far that the photo leaves the middle of the screen.
    const limit = (value, length, room) => {
      const spare = Math.max(0, (length * scale - room) / 2);
      return Math.min(spare, Math.max(-spare, value));
    };
    zoom = { scale, x: limit(wanted.x, view.offsetWidth, stage.clientWidth), y: limit(wanted.y, view.offsetHeight, stage.clientHeight) };
    view.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${scale})`;
  }
  const refit = new ResizeObserver(() => opened && fit());
  refit.observe(stage);

  function spot(event) {
    const box = view.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  }
  const within = ({ x, y }) => x >= 0 && x <= 1 && y >= 0 && y <= 1;

  /** Where two fingers are, from the middle of the stage: their centre and distance. */
  function pinch() {
    const [a, b] = [...fingers.values()];
    const box = stage.getBoundingClientRect();
    return {
      x: (a.clientX + b.clientX) / 2 - box.left - box.width / 2,
      y: (a.clientY + b.clientY) / 2 - box.top - box.height / 2,
      apart: Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    };
  }

  function drawLine() {
    const context = live.getContext('2d');
    context.globalCompositeOperation = line.keep ? 'source-over' : 'destination-out';
    context.lineWidth = (BRUSH * view.width) / view.getBoundingClientRect().width;
    context.lineCap = context.lineJoin = 'round';
    context.beginPath();
    line.points.slice(-3).forEach((p, i) => context[i ? 'lineTo' : 'moveTo'](p.x * live.width, p.y * live.height));
    context.stroke();
    context.globalCompositeOperation = 'source-over';
    draw();
  }

  function takeBack() {
    if (line?.moved) changed();
    line = null;
  }

  stage.addEventListener('pointerdown', (event) => {
    if (!opened || fingers.size === 2 || event.button) return;
    event.preventDefault();
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // The finger is gone already.
    }
    fingers.set(event.pointerId, event);
    if (fingers.size === 2) return takeBack();
    if (!busy) line = { keep, points: [spot(event)], from: event, moved: false };
  });

  stage.addEventListener('pointermove', (event) => {
    if (!fingers.has(event.pointerId)) return;
    if (fingers.size === 2) {
      const before = pinch();
      fingers.set(event.pointerId, event);
      const now = pinch();
      const scale = Math.min(ZOOM, Math.max(1, (zoom.scale * now.apart) / before.apart));
      const grown = scale / zoom.scale;
      return place({ scale, x: now.x - (before.x - zoom.x) * grown, y: now.y - (before.y - zoom.y) * grown });
    }
    fingers.set(event.pointerId, event);
    if (!line) return;
    if (!line.moved && Math.hypot(event.clientX - line.from.clientX, event.clientY - line.from.clientY) < TAP) return;
    line.moved = true;
    line.points.push(spot(event));
    drawLine();
  });

  stage.addEventListener('pointerup', (event) => {
    if (!fingers.delete(event.pointerId) || !line) return;
    const { moved, points } = line;
    line = null;
    if (!moved) {
      if (within(points[0])) tapped(points[0]);
      return;
    }
    const { data } = live.getContext('2d').getImageData(0, 0, live.width, live.height);
    change({ ...state, alpha: Uint8ClampedArray.from({ length: live.width * live.height }, (_, i) => data[i * 4 + 3]) });
    say(HINT);
  });

  stage.addEventListener('pointercancel', (event) => {
    fingers.delete(event.pointerId);
    takeBack();
  });

  // --- Leaving ---

  async function accept() {
    setBusy(true);
    try {
      const cut = await finishCut(opened, state.alpha);
      if (cut) return finish(cut);
      say('Nothing is left. Keep a part, or use the whole photo.');
    } catch (e) {
      problem('The cut-out could not be made.', e);
    }
    setBusy(false);
  }

  function close() {
    if (!history.length || confirm('Discard your changes to the cut-out?')) finish(null);
  }

  function finish(result) {
    if (closed) return;
    closed = true;
    refit.disconnect();
    [view, cover, live, opened?.canvas].filter(Boolean).forEach(release);
    app.inert = false;
    closeLayer();
    resolve(result);
  }
}
