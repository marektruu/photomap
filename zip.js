"use strict";

const PhotoMapZip = (() => {
  const LIMIT = 0xffffffff;
  const CHUNK = 1024 * 1024;
  const table = new Uint32Array(256).map((_, index) => {
    for (let bit = 0; bit < 8; bit++) index = (index >>> 1) ^ (index & 1 ? 0xedb88320 : 0);
    return index;
  });
  function updateCrc(state, bytes) {
    for (const byte of bytes) state = table[(state ^ byte) & 0xff] ^ (state >>> 8);
    return state;
  }
  const crc32 = bytes => (updateCrc(0xffffffff, bytes) ^ 0xffffffff) >>> 0;

  function header(fields) {
    const bytes = new Uint8Array(fields.reduce((size, [width]) => size + width, 0));
    const view = new DataView(bytes.buffer);
    let offset = 0;
    for (const [width, value] of fields) {
      if (width === 2) view.setUint16(offset, value, true);
      else view.setUint32(offset, value, true);
      offset += width;
    }
    return bytes;
  }

  // Append sequentially. Only a slice of each Blob is read into an ArrayBuffer for CRC.
  class Writer {
    constructor() {
      this.parts = [];
      this.directory = [];
      this.offset = 0;
      this.directorySize = 0;
      this.encoder = new TextEncoder();
    }

    async add(path, blob, date = new Date()) {
      const name = this.encoder.encode(path);
      const localSize = 30 + name.length + blob.size;
      const centralSize = 46 + name.length;
      if (!name.length || name.length > 0xffff || this.directory.length / 2 >= 0xffff) {
        throw new Error("ZIP-i failide arvu või nimepikkuse piir on ületatud");
      }
      if (this.offset + localSize + this.directorySize + centralSize + 22 > LIMIT) {
        throw new Error("ZIP ületaks 4 GB");
      }
      let state = 0xffffffff;
      for (let offset = 0; offset < blob.size; offset += CHUNK) {
        const bytes = await blob.slice(offset, offset + CHUNK).arrayBuffer();
        state = updateCrc(state, new Uint8Array(bytes));
      }
      if (Number.isNaN(date.getTime())) date = new Date();
      const year = Math.max(1980, Math.min(2107, date.getFullYear()));
      const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
      const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
      const common = [
        [2, 20], [2, 0x0800], [2, 0], [2, time], [2, day], [4, (state ^ 0xffffffff) >>> 0],
        [4, blob.size], [4, blob.size], [2, name.length], [2, 0],
      ];
      this.parts.push(header([[4, 0x04034b50], ...common]), name, blob);
      this.directory.push(header([
        [4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, this.offset],
      ]), name);
      this.offset += localSize;
      this.directorySize += centralSize;
    }

    finish() {
      const count = this.directory.length / 2;
      const end = header([
        [4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count],
        [4, this.directorySize], [4, this.offset], [2, 0],
      ]);
      return new Blob([...this.parts, ...this.directory, end], { type: "application/zip" });
    }
  }

  return { crc32, Writer };
})();

if (typeof module !== "undefined") module.exports = PhotoMapZip;
