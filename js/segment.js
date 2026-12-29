// Starts segment-worker.js when a cut-out is needed, and stops it to give its memory back.

const IDLE = 60_000;
const MODEL = new URL('../vendor/magictouch/interactive_segmentation.task', import.meta.url).href;

let worker = null;
let ready = null;
let sent = null; // the picture the worker has
let lastId = 0;
let idle = 0;
let queue = Promise.resolve();
const waiting = new Map();

function stop(error = new Error('Stopped')) {
  worker?.terminate();
  worker = ready = sent = null;
  waiting.forEach(({ reject }) => reject(error));
  waiting.clear();
}

function ask(message) {
  return new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject });
    worker.postMessage({ id: lastId, ...message });
  });
}

function start() {
  if (ready) return ready;
  worker = new Worker(new URL('segment-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) reject(new Error(data.error));
    else resolve(data);
  };
  worker.onerror = (e) => {
    e.preventDefault();
    stop(new Error(e.message || 'The cut-out could not start'));
  };
  ready = ask({ load: true });
  return ready;
}

async function run(image, strokes, clean) {
  clearTimeout(idle);
  try {
    await start();
    const message = { strokes, clean };
    if (sent !== image) message.image = image;
    const result = await ask(message);
    sent = image;
    if (result.width !== image.width || result.height !== image.height) throw new Error('The cut-out has the wrong size');
    return result.alpha;
  } catch (e) {
    stop(); // the next try begins afresh
    throw e;
  } finally {
    idle = setTimeout(stop, IDLE);
  }
}

// In the background the iPhone may take the graphics chip away, and the model would find nothing.
document.addEventListener('visibilitychange', () => document.hidden && !waiting.size && stop());

/**
 * What of [image], an ImageData, belongs to the garment that [strokes] mark: 0 to 255 for each
 * pixel. With [clean], loose bits are left out. Calls are answered one after another.
 */
export function findGarment(image, strokes, { clean = false } = {}) {
  const result = queue.then(() => run(image, strokes, clean));
  queue = result.catch(() => {});
  return result;
}

/** Whether the model is on this device already. If that can't be told, it counts as there. */
export async function isModelHere() {
  try {
    if (!navigator.serviceWorker?.controller) return true;
    return !!(await caches.match(MODEL));
  } catch {
    return true;
  }
}
