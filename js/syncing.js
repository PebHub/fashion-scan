// When to sync, and what the user hears about it: after every change, when the app is opened, and
// while it is open whenever Dropbox reports a change.

import { APP_VERSION, DATABASE, DROPBOX_APP_KEY } from './config.js';
import { DropboxAuth, DropboxClient, DropboxError } from './dropbox.js';
import { Sync, SyncIndex } from './sync.js';
import { toast } from './ui.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export class Syncing {
  /** [onNews] is called when Dropbox changed something here, [onStatus] when [status] changed. */
  constructor(store, { onNews, onStatus }) {
    Object.assign(this, { store, onNews, onStatus });
    this.auth = new DropboxAuth({ appKey: DROPBOX_APP_KEY, name: `${DATABASE}.dropbox`, redirectUri: new URL('.', location.href).href });
    this.index = new SyncIndex(localStorage, `${DATABASE}.dropbox.index`, APP_VERSION);
    this.client = new DropboxClient((force) => this.auth.token(force));
    this.status = 'idle'; // or running, waiting, signin, elsewhere, error
    this.message = '';
    this.running = null;
    this.again = false;
    this.timer = 0;
    this.watching = false;
  }

  get connected() {
    return this.auth.connected;
  }

  /** Takes the answer if Dropbox just sent the user back, then begins to sync. */
  async start() {
    const params = new URLSearchParams(location.search);
    let answer = null;
    try {
      answer = await this.auth.takeRedirect(location.search);
    } catch (e) {
      answer = { ok: false, error: e.message };
    }
    if (answer) {
      ['code', 'state', 'error', 'error_description'].forEach((name) => params.delete(name));
      history.replaceState(null, '', location.pathname + (params.size ? `?${params}` : ''));
      if (answer.ok) toast('Connected to Dropbox.');
      else if (answer.error !== 'access_denied') alert(`Connecting to Dropbox did not work (${answer.error}). Please try again.`);
    }
    // Two windows with the same storage would get in each other's way, so only the first one syncs.
    if (!await this.isFirstWindow()) return this.set('elsewhere');
    this.store.index = this.index;
    this.store.onChange = () => this.soon(1500);
    addEventListener('online', () => this.soon(500));
    document.addEventListener('visibilitychange', () => document.hidden || this.soon(500));
    this.soon(500);
  }

  isFirstWindow() {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      navigator.locks.request(`${DATABASE}.sync`, { ifAvailable: true }, (lock) => {
        resolve(!!lock);
        return lock && new Promise(() => {}); // kept until the window closes
      }).catch(() => resolve(true));
    });
  }

  set(status, message = '') {
    this.status = status;
    this.message = message;
    this.onStatus();
  }

  soon(delay) {
    if (!this.connected || this.status === 'elsewhere') return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.now(), delay);
  }

  /** Syncs. If it is running already, it goes round once more afterwards. */
  now() {
    if (!this.connected || this.status === 'elsewhere') return Promise.resolve();
    if (!this.auth.signedIn) return Promise.resolve(this.set('signin'));
    if (this.running) {
      this.again = true;
      return this.running;
    }
    clearTimeout(this.timer);
    this.running = this.work().finally(() => (this.running = null));
    return this.running;
  }

  async work() {
    const engine = new Sync(this.store, this.index, this.client, (text) => this.set('running', text));
    const news = { pulled: 0, removed: 0 };
    this.set('running');
    try {
      let report;
      do {
        this.again = false;
        report = await engine.run();
        news.pulled += report.pulled;
        news.removed += report.removed;
      } while (this.again && this.connected);
      if (!this.connected) return;
      this.auth.write('synced', Date.now());
      const left = report.waiting + report.unreadable;
      if (left) this.set('error', `${plural(left, 'item', 'items')} could not be synced yet`);
      else this.set('idle');
      if (report.waiting) this.soon(5 * 60_000);
      if (this.index.brake.size) await this.askBrake(engine);
      else this.watch();
    } catch (e) {
      if (!this.connected) return;
      console.warn('Sync stopped', e);
      if (e instanceof DropboxError && e.status === 401) {
        this.set('signin');
      } else if (e instanceof DropboxError && e.isTemporary) {
        this.set('waiting', navigator.onLine ? 'Dropbox can’t be reached' : 'Offline');
        this.soon(60_000);
      } else {
        this.set('error', e.message || String(e));
      }
    } finally {
      if (news.pulled || news.removed) this.onNews();
      if (news.pulled || news.removed) toast(`${plural(news.pulled + news.removed, 'change', 'changes')} from Dropbox.`);
    }
  }

  /** Many things vanished from Dropbox at once: only the user knows whether that was meant. */
  async askBrake(engine) {
    const n = this.index.brake.size;
    const deleteHere = confirm(`${n} clothes and outfits were deleted in Dropbox or on another device.\n\nDelete them here too? Cancel keeps them and puts them back in Dropbox.`);
    await engine.release(deleteHere);
    if (deleteHere) this.onNews();
    this.soon(200);
  }

  /** While the app is open, Dropbox tells it about changes made elsewhere within seconds. */
  async watch() {
    if (this.watching || !this.index.cursor || document.hidden) return;
    this.watching = true;
    let wait = 0;
    let changes = false;
    try {
      const answer = await this.client.longpoll(this.index.cursor, 90);
      changes = answer.changes;
      wait = answer.backoff * 1000;
    } catch {
      wait = 30_000;
    }
    this.watching = false;
    if (!this.connected) return;
    if (changes) this.soon(wait + 200);
    else setTimeout(() => this.running || this.watch(), wait + 100);
  }

  /** One line for the menu. */
  describe() {
    if (!this.connected) return 'Not connected';
    if (this.status === 'elsewhere') return 'Syncing in another window';
    if (this.status === 'running') return this.message ? `${this.message}…` : 'Syncing…';
    if (this.status === 'signin' || !this.auth.signedIn) return 'Sign-in needed';
    if (this.status === 'waiting') return `${this.message}, will try again`;
    if (this.status === 'error') return this.message;
    const pending = new Sync(this.store, this.index, null).pending();
    if (pending) return `${plural(pending, 'change', 'changes')} to send`;
    const synced = this.auth.read('synced');
    return synced ? `Synced ${new Date(synced).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}` : 'Connected';
  }

  connect() {
    return this.auth.signIn();
  }

  /** Stops syncing. Everything stays, here and in Dropbox. */
  async disconnect() {
    clearTimeout(this.timer);
    this.auth.disconnect();
    await this.running?.catch(() => {});
    this.index.clear();
    this.set('idle');
  }
}
