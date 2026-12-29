// Just enough of the ZIP format for backups: files are stored as they are, since pictures don't get
// smaller. Pictures are read one at a time, so a large wardrobe doesn't fill the memory.

const LIMIT = 0xffffffff; // 4 GB, the most without the newer kind of ZIP
const TEXT = 0x0800; // names are in UTF-8

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

/** A header from [size, value] pairs, lowest byte first. */
function header(...fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return view.buffer;
}

export class ZipWriter {
  constructor(date = new Date()) {
    this.parts = [];
    this.list = []; // the table of contents, which comes last
    this.at = 0;
    this.time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    this.day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  }

  async add(name, blob) {
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const title = new TextEncoder().encode(name);
    const about = [[2, 20], [2, TEXT], [2, 0], [2, this.time], [2, this.day], [4, crc], [4, blob.size], [4, blob.size], [2, title.length], [2, 0]];
    this.list.push(header([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, this.at]), title);
    this.parts.push(header([4, 0x04034b50], ...about), title, blob);
    this.at += 30 + title.length + blob.size;
    if (this.at > LIMIT) throw new Error('The backup would be larger than 4 GB');
  }

  finish() {
    const count = this.list.length / 2;
    if (count > 0xffff) throw new Error('There are too many pictures for one backup');
    const size = this.list.reduce((sum, part) => sum + part.byteLength, 0);
    const end = header([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, size], [4, this.at], [2, 0]);
    return new Blob([...this.parts, ...this.list, end], { type: 'application/zip' });
  }
}

const broken = () => new Error('This file is damaged or not a backup');

/** Reads files that [ZipWriter] made, also if another program packed them again without compressing. */
export class ZipReader {
  static async open(file) {
    const bytesOf = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
    // The end record is last, but for a comment of up to 64 KB.
    const from = Math.max(0, file.size - 22 - 0xffff);
    const tail = await bytesOf(from, file.size);
    let at = tail.byteLength - 22;
    while (at >= 0 && tail.getUint32(at, true) !== 0x06054b50) at--;
    if (at < 0) throw broken();
    const count = tail.getUint16(at + 10, true);
    const start = tail.getUint32(at + 16, true);
    const list = await bytesOf(start, start + tail.getUint32(at + 12, true));
    const reader = new ZipReader(file);
    let p = 0;
    try {
      for (let i = 0; i < count; i++) {
        if (list.getUint32(p, true) !== 0x02014b50) throw broken();
        const length = list.getUint16(p + 28, true);
        const name = new TextDecoder().decode(new Uint8Array(list.buffer, p + 46, length));
        reader.files.set(name, {
          packed: list.getUint16(p + 10, true) !== 0, crc: list.getUint32(p + 16, true), size: list.getUint32(p + 24, true), at: list.getUint32(p + 42, true),
        });
        p += 46 + length + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
      }
    } catch {
      throw broken();
    }
    return reader;
  }

  constructor(file) {
    this.file = file;
    this.files = new Map();
  }

  /** The bytes of one file, checked. */
  async read(name) {
    const entry = this.files.get(name);
    if (!entry) throw new Error(`${name} is missing in the backup`);
    if (entry.packed) throw new Error('The backup was packed again. Use the original file');
    const start = await this.file.slice(entry.at, entry.at + 30).arrayBuffer();
    if (start.byteLength < 30) throw broken();
    const view = new DataView(start);
    const from = entry.at + 30 + view.getUint16(26, true) + view.getUint16(28, true);
    const bytes = new Uint8Array(await this.file.slice(from, from + entry.size).arrayBuffer());
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new Error(`${name} is damaged in the backup`);
    return bytes;
  }
}
