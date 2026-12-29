// The few Dropbox calls that sync needs, and signing in. Carried over from pdfScan.

const API = 'https://api.dropboxapi.com/2';
const CONTENT = 'https://content.dropboxapi.com/2';
const NOTIFY = 'https://notify.dropboxapi.com/2';
const AUTHORIZE = 'https://www.dropbox.com/oauth2/authorize';
const TOKEN = 'https://api.dropboxapi.com/oauth2/token';

export class DropboxError extends Error {
  constructor(status, summary, message = summary) {
    super(message);
    this.status = status;
    this.summary = summary;
  }
  /** Worth trying again later: no connection, too many requests, or trouble at Dropbox. */
  get isTemporary() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

const noConnection = () => new DropboxError(0, 'network', 'No connection to Dropbox');

const hexOf = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Dropbox's content hash: SHA-256 over the SHA-256 of each 4 MiB block. */
export async function dropboxHash(blob) {
  const BLOCK = 4 * 1024 * 1024;
  const parts = [];
  for (let i = 0; i < blob.size; i += BLOCK) parts.push(await crypto.subtle.digest('SHA-256', await blob.slice(i, i + BLOCK).arrayBuffer()));
  return hexOf(await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer()));
}

const entryOf = (e) => ({ tag: e['.tag'] ?? 'file', path: e.path_lower, rev: e.rev ?? null, hash: e.content_hash ?? null });

/** [token] gives an access token; with true it asks for a new one. */
export class DropboxClient {
  constructor(token, fetchFn = (...a) => fetch(...a)) {
    this.token = token;
    this.fetch = fetchFn;
  }

  /** The answer, or null if Dropbox refused for a reason that begins with one of [allow]. */
  async call(url, { arg, body = null, isContent = false, allow = [] }) {
    for (let attempt = 0; ; attempt++) {
      const headers = { Authorization: `Bearer ${await this.token(attempt > 0)}` };
      // Paths are made of ids, so this header has only plain letters, as it must.
      if (isContent) headers['Dropbox-API-Arg'] = JSON.stringify(arg);
      if (!isContent) headers['Content-Type'] = 'application/json';
      else if (body) headers['Content-Type'] = 'application/octet-stream';
      let response;
      try {
        response = await this.fetch(url, { method: 'POST', headers, body: isContent ? body ?? undefined : JSON.stringify(arg) });
        if (response.ok) return isContent && !body ? await response.blob() : await response.json();
      } catch {
        throw noConnection();
      }
      if (response.status === 401 && attempt === 0) continue;
      const answer = await response.text().catch(() => '');
      let summary = answer;
      try {
        summary = JSON.parse(answer).error_summary || '';
      } catch {
        // Not every refusal is JSON.
      }
      if (response.status === 409 && allow.some((prefix) => summary.startsWith(prefix))) return null;
      if (response.status === 401) throw new DropboxError(401, 'signin', 'Dropbox sign-in needed');
      if (summary.includes('insufficient_space')) throw new DropboxError(409, summary, 'Your Dropbox is full');
      throw new DropboxError(response.status, summary, summary ? `Dropbox: ${summary}` : `Dropbox error ${response.status}`);
    }
  }

  /** Everything in the app's folder: {entries, cursor}, the cursor for later changes. */
  async listFolder() {
    return this.collect(await this.call(`${API}/files/list_folder`, { arg: { path: '', recursive: true, limit: 2000 } }));
  }

  /** What changed since [cursor], or null if Dropbox no longer knows it. */
  async listChanges(cursor) {
    const answer = await this.call(`${API}/files/list_folder/continue`, { arg: { cursor }, allow: ['reset'] });
    return answer && this.collect(answer);
  }

  async collect(answer) {
    const entries = [];
    for (;;) {
      entries.push(...answer.entries.map(entryOf));
      if (!answer.has_more) return { entries, cursor: answer.cursor };
      answer = await this.call(`${API}/files/list_folder/continue`, { arg: { cursor: answer.cursor } });
    }
  }

  /** Waits up to [seconds] for a change after [cursor]: {changes, backoff}. */
  async longpoll(cursor, seconds) {
    let response;
    try {
      response = await this.fetch(`${NOTIFY}/files/list_folder/longpoll`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor, timeout: seconds }),
      });
    } catch {
      throw noConnection();
    }
    if (!response.ok) throw new DropboxError(response.status, 'longpoll');
    const { changes = false, backoff = 0 } = await response.json();
    return { changes, backoff };
  }

  /**
   * Stores a file, as a new one or in place of revision [rev]. Null if there is another one
   * already, or if the revision there is a different one by now.
   */
  async upload(path, blob, rev = null) {
    const mode = rev ? { '.tag': 'update', update: rev } : 'add';
    const answer = await this.call(`${CONTENT}/files/upload`, {
      isContent: true, body: blob, arg: { path, mode, autorename: false, mute: true }, allow: ['path/conflict'],
    });
    return answer && { rev: answer.rev };
  }

  /** The contents of a file, or null if it isn't there. */
  download(path) {
    return this.call(`${CONTENT}/files/download`, { isContent: true, arg: { path }, allow: ['path/not_found'] });
  }

  /** What is known about a file, or null if it isn't there. */
  async file(path) {
    const answer = await this.call(`${API}/files/get_metadata`, { arg: { path }, allow: ['path/not_found'] });
    return answer && entryOf(answer);
  }

  /** Moves a file to Dropbox's deleted files, where it can be restored for a while. */
  async remove(path) {
    await this.call(`${API}/files/delete_v2`, { arg: { path }, allow: ['path_lookup/not_found'] });
  }
}

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Signs in by going to Dropbox's page and back (OAuth code flow with PKCE, which needs no secret).
 * Dropbox then gives a lasting token, so this happens only once. [name] begins the storage keys.
 */
export class DropboxAuth {
  constructor({ appKey, name, redirectUri, storage = localStorage, navigate = (url) => location.assign(url), fetchFn = (...a) => fetch(...a) }) {
    Object.assign(this, { appKey, name, redirectUri, storage, navigate, fetch: fetchFn });
  }

  read(what) {
    return JSON.parse(this.storage.getItem(`${this.name}.${what}`) || 'null');
  }

  write(what, value) {
    if (value === null) this.storage.removeItem(`${this.name}.${what}`);
    else this.storage.setItem(`${this.name}.${what}`, JSON.stringify(value));
  }

  /** Whether the user wants sync. It stays so if Dropbox asks for a new sign-in. */
  get connected() {
    return this.read('connected') === true;
  }

  get signedIn() {
    return !!this.read('token')?.refresh;
  }

  async signIn() {
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    this.write('state', { state, verifier });
    this.navigate(`${AUTHORIZE}?${new URLSearchParams({
      client_id: this.appKey, response_type: 'code', redirect_uri: this.redirectUri, code_challenge: challenge,
      code_challenge_method: 'S256', token_access_type: 'offline', state,
    })}`);
  }

  /** Reads Dropbox's answer from the address. Null if there is none, otherwise {ok, error}. */
  async takeRedirect(search, now = Date.now()) {
    const params = new URLSearchParams(search);
    if (!params.has('state') || !(params.has('code') || params.has('error'))) return null;
    const sent = this.read('state');
    this.write('state', null);
    if (!sent || params.get('state') !== sent.state) return { ok: false, error: 'state' };
    if (params.has('error')) return { ok: false, error: params.get('error') };
    const answer = await this.post({
      grant_type: 'authorization_code', code: params.get('code'), code_verifier: sent.verifier, client_id: this.appKey, redirect_uri: this.redirectUri,
    });
    if (answer.error) return { ok: false, error: answer.error };
    this.write('token', { access: answer.access_token, expires: now + answer.expires_in * 1000, refresh: answer.refresh_token });
    this.write('connected', true);
    return { ok: true, error: null };
  }

  /** Dropbox's answer; if it refused, {error}. */
  async post(form) {
    let response;
    try {
      response = await this.fetch(TOKEN, { method: 'POST', body: new URLSearchParams(form) });
    } catch {
      throw noConnection();
    }
    if (response.status >= 500 || response.status === 429) throw new DropboxError(response.status, 'busy', 'Dropbox is busy');
    const answer = await response.json().catch(() => ({}));
    return response.ok ? answer : { error: answer.error || `error ${response.status}` };
  }

  /** A valid access token, renewed when needed or with [force]. */
  async token(force = false, now = Date.now()) {
    const token = this.read('token');
    if (!token?.refresh) throw new DropboxError(401, 'signin', 'Dropbox sign-in needed');
    if (!force && token.expires - 60_000 > now) return token.access;
    const answer = await this.post({ grant_type: 'refresh_token', refresh_token: token.refresh, client_id: this.appKey });
    if (answer.error) {
      if (answer.error !== 'invalid_grant') throw new DropboxError(400, answer.error, `Dropbox: ${answer.error}`);
      this.write('token', null); // access was withdrawn, for example in Dropbox's settings
      throw new DropboxError(401, 'signin', 'Dropbox sign-in needed');
    }
    this.write('token', { ...token, access: answer.access_token, expires: now + answer.expires_in * 1000 });
    return answer.access_token;
  }

  disconnect() {
    const token = this.read('token');
    if (token) this.fetch(`${API}/auth/token/revoke`, { method: 'POST', headers: { Authorization: `Bearer ${token.access}` } }).catch(() => {});
    ['token', 'connected', 'state', 'synced'].forEach((what) => this.write(what, null));
  }
}
