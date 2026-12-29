// Dropbox in memory, answering the requests of js/dropbox.js as the real one does: revisions,
// conflicts, changes since a cursor. [fetch] takes the place of the browser's.

import { dropboxHash } from '../js/dropbox.js';

export class FakeDropbox {
  constructor() {
    this.files = new Map(); // path -> {blob, rev, hash}
    this.log = []; // paths in the order they changed
    this.calls = []; // "upload /items/…" and so on
    this.count = 0;
    this.before = null; // called with (action, path) before each request
    this.fetch = (url, options) => this.answer(String(url), options);
  }

  async put(path, content) {
    const blob = content instanceof Blob ? content : new Blob([content]);
    this.files.set(path, { blob, rev: `r${++this.count}`, hash: await dropboxHash(blob) });
    this.log.push(path);
    return this.files.get(path);
  }

  /** Deletes a file, or a folder with everything in it. */
  delete(path) {
    const gone = [...this.files.keys()].filter((p) => p === path || p.startsWith(`${path}/`));
    gone.forEach((p) => this.files.delete(p));
    if (gone.length) this.log.push(path);
    return gone.length > 0;
  }

  list(folder = '') {
    return [...this.files.keys()].filter((p) => p.startsWith(`/${folder}`)).sort();
  }
  async json(path) {
    return JSON.parse(await this.files.get(path).blob.text());
  }
  times(action) {
    return this.calls.filter((c) => c.startsWith(action)).length;
  }

  entry(path) {
    const file = this.files.get(path);
    if (!file) return { '.tag': 'deleted', path_lower: path };
    return { '.tag': 'file', path_lower: path, rev: file.rev, content_hash: file.hash };
  }

  async answer(url, { headers, body }) {
    const action = url.split('/').slice(-1)[0];
    const reply = (status, json) => new Response(JSON.stringify(json), { status });
    const refuse = (summary) => reply(409, { error_summary: `${summary}/..` });
    if (action === 'longpoll') return new Promise(() => {}); // nothing ever happens
    if (action === 'revoke') return reply(200, null);
    if (headers.Authorization !== 'Bearer good') return reply(401, { error_summary: 'expired_access_token/' });
    const arg = JSON.parse(headers['Dropbox-API-Arg'] ?? body);
    this.calls.push(`${action} ${arg.path ?? ''}`);
    await this.before?.(action, arg.path);
    const file = this.files.get(arg.path);
    switch (action) {
      case 'list_folder':
        return reply(200, { entries: [{ '.tag': 'folder', path_lower: '/items' }, ...[...this.files.keys()].map((p) => this.entry(p))], cursor: `c${this.log.length}`, has_more: false });
      case 'continue': {
        const from = Number(arg.cursor.slice(1));
        if (!(from <= this.log.length)) return refuse('reset');
        // In two pages, if there is enough.
        const changed = [...new Set(this.log.slice(from).reverse())].reverse();
        const more = changed.length > 3;
        const page = more ? this.log.slice(from, from + 2) : changed;
        return reply(200, { entries: page.map((p) => this.entry(p)), cursor: `c${more ? from + 2 : this.log.length}`, has_more: more });
      }
      case 'upload': {
        const hash = await dropboxHash(body);
        const wanted = arg.mode === 'add' ? null : arg.mode.update;
        if (file && file.hash === hash) return reply(200, { rev: file.rev });
        if ((file?.rev ?? null) !== wanted) return refuse('path/conflict/file');
        return reply(200, { rev: (await this.put(arg.path, body)).rev });
      }
      case 'download':
        return file ? new Response(file.blob) : refuse('path/not_found');
      case 'get_metadata':
        return file ? reply(200, this.entry(arg.path)) : refuse('path/not_found');
      case 'delete_v2':
        return this.delete(arg.path) ? reply(200, {}) : refuse('path_lookup/not_found');
      default:
        return reply(400, { error_summary: `unknown ${action}` });
    }
  }
}
