"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crc32, Writer } = require("../zip.js");

test("CRC32 matches the reference check value", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test("produces STORE entries with UTF-8 names, valid offsets and CRCs", async () => {
  const writer = new Writer();
  const payloads = [Buffer.alloc(1024 * 1024 + 7, 0x61), Buffer.from('{"värv":"sinine"}'), Buffer.alloc(0)];
  const names = ["photos/päev_1.jpg", "andmed.json", "empty"];
  for (const [index, name] of names.entries()) await writer.add(name, new Blob([payloads[index]]));
  const bytes = Buffer.from(await writer.finish().arrayBuffer());
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  assert.equal(bytes.readUInt16LE(end + 10), names.length);
  const centralStart = bytes.readUInt32LE(end + 16);
  assert.equal(bytes.readUInt32LE(end + 12), end - centralStart);
  let pos = centralStart;
  for (const [index, name] of names.entries()) {
    const data = payloads[index];
    assert.equal(bytes.readUInt32LE(pos), 0x02014b50);
    assert.equal(bytes.readUInt16LE(pos + 8), 0x0800);
    assert.equal(bytes.readUInt16LE(pos + 10), 0);
    assert.equal(bytes.readUInt32LE(pos + 16), crc32(data));
    assert.equal(bytes.readUInt32LE(pos + 20), data.length);
    const nameSize = bytes.readUInt16LE(pos + 28);
    assert.equal(bytes.toString("utf8", pos + 46, pos + 46 + nameSize), name);
    const local = bytes.readUInt32LE(pos + 42);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    assert.equal(bytes.readUInt32LE(local + 14), crc32(data));
    assert.equal(bytes.toString("utf8", local + 30, local + 30 + nameSize), name);
    const start = local + 30 + nameSize;
    assert.deepEqual(bytes.subarray(start, start + data.length), data);
    pos += 46 + nameSize;
  }
  assert.equal(pos, end);
});
