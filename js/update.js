// Fetching a new version of the app. sw.js does the work; this asks for it.

import { APP_VERSION } from './config.js';
import { toast } from './ui.js';

export const versionNumber = (name) => Number(name.match(/^fashionscan-(\d+)$/)?.[1] ?? 0);

/** Offline use needs https with a certificate the browser trusts; without it the app still works. */
export function registerWorker() {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline use not available', e));
}

/** The highest version kept on this device, which can be newer than the one running. */
async function newestDownloaded() {
  return Math.max(versionNumber(APP_VERSION), ...(await caches.keys()).map(versionNumber));
}

/** Asks the website for a newer version; if there is one, installs it and restarts in it. */
export async function updateApp() {
  const running = versionNumber(APP_VERSION);
  const registration = await navigator.serviceWorker?.getRegistration();
  if (!registration) return toast('Updates come with the next reload here.');
  toast('Checking for an update…');
  try {
    await registration.update();
    const worker = registration.installing || registration.waiting;
    if (worker) {
      await new Promise((done) => {
        const check = () => (worker.state === 'activated' || worker.state === 'redundant') && done();
        worker.addEventListener('statechange', check);
        check();
        setTimeout(done, 120_000);
      });
    }
    if ((await newestDownloaded()) > running) location.reload();
    else toast(`FashionScan is up to date (version ${running}).`);
  } catch (e) {
    console.warn('Update check', e);
    toast(navigator.onLine ? 'The update check did not work. Try again later.' : 'No connection, so no update check.');
  }
}
