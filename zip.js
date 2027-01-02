// A plain zip file, written while it is being sent. Nothing is squeezed: pictures and recordings wouldn't get any smaller.
import fs from 'node:fs';
import { crc32 } from 'node:zlib';
import { once } from 'node:events';

/** files: [{ name, body }] or [{ name, path, size }]. */
export async function* zip(files) {
  const list = []; let at = 0;
  for (const f of files) {
    let crc = 0, size = 0;
    if (f.path) for await (const b of fs.createReadStream(f.path)) { crc = crc32(b, crc); size += b.length; } else { crc = crc32(f.body); size = f.body.length; }
    const name = Buffer.from(f.name), head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(size, 18); head.writeUInt32LE(size, 22); head.writeUInt16LE(name.length, 26);
    list.push({ name, crc, size, at }); yield head; yield name; if (f.path) yield* fs.createReadStream(f.path); else yield f.body; at += 30 + name.length + size;
  }
  const from = at;
  for (const f of list) { const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(0x800, 8); e.writeUInt16LE(0x21, 14); e.writeUInt32LE(f.crc, 16); e.writeUInt32LE(f.size, 20); e.writeUInt32LE(f.size, 24); e.writeUInt16LE(f.name.length, 28); e.writeUInt32LE(f.at, 42); yield e; yield f.name; at += 46 + f.name.length; }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10); end.writeUInt32LE(at - from, 12); end.writeUInt32LE(from, 16); yield end;
}
export async function sendZip(res, files) { for await (const b of zip(files)) { if (res.destroyed) return; if (!res.write(b)) await Promise.race([once(res, 'drain'), once(res, 'close')]); } res.end(); }
