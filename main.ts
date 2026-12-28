import fs from "fs";

// Last-occurrence dedup, fastest-CPU style. Chopper x Antigravity:
// packed hash table, in-place tail compaction, fused backward scan.
const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const fileName = fs.readdirSync(inDir)[0];
const fd = fs.openSync(inDir + "/" + fileName, "r");
const buf = Buffer.allocUnsafe(fs.fstatSync(fd).size);
fs.readSync(fd, buf, 0, buf.length, 0);
fs.closeSync(fd);
const n = buf.length;
const outPath = outDir + "/" + fileName.replace(/\.in$/, ".out");

if (n >= 0x1000000) {
  const all = buf.toString("latin1").split("\n");
  all.pop();
  const seen = new Set();
  const keep = [];
  for (let k = all.length - 1; k >= 0; k--) {
    if (!seen.has(all[k])) { seen.add(all[k]); keep.push(all[k]); }
  }
  keep.reverse();
  fs.writeFileSync(outPath, keep.join("\n") + "\n", "latin1");
} else {
  // Packed entries address 24 bits, so this path needs n under 16 MiB.
  let capacity = 1024;
  while (capacity < n / 4) capacity <<= 1;
  let mask = capacity - 1;
  let growAt = (capacity * 3) >> 2;
  let entries = 0;
  let table = new Uint32Array(capacity);
  const growTable = () => {
    const old = table;
    capacity <<= 1;
    mask = capacity - 1;
    growAt = (capacity * 3) >> 2;
    table = new Uint32Array(capacity);
    for (let k = 0; k < old.length; k++) {
      const e = old[k];
      if (e === 0) continue;
      const s = (e & 0x00ffffff) - 1;
      let eIdx = s;
      while (buf[eIdx] !== 10) eIdx++;
      let rh = 0x811c9dc5;
      for (let i = eIdx - 1; i >= s; i--) rh = Math.imul(rh ^ buf[i], 0x01000193);
      rh = Math.imul(rh ^ (eIdx - s), 0x01000193);
      rh ^= rh >>> 16;
      rh = Math.imul(rh, 0x85ebca6b);
      rh ^= rh >>> 13;
      rh = Math.imul(rh, 0xc2b2ae35);
      rh ^= rh >>> 16;
      rh = rh >>> 0;
      let slot = rh & mask;
      while (table[slot] !== 0) slot = (slot + 1) & mask;
      table[slot] = (rh & 0xff000000) | (s + 1);
    }
  };

  let writePos = n;
  let lineEnd = n - 1;
  while (lineEnd >= 0) {
    let h = 0x811c9dc5;
    let p = lineEnd - 1;
    while (p >= 0 && buf[p] !== 10) {
      h = Math.imul(h ^ buf[p], 0x01000193);
      p--;
    }
    const start = p + 1;
    const len = lineEnd - start;
    h = Math.imul(h ^ len, 0x01000193);
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    h = h >>> 0;
    const tag = h & 0xff000000;
    let slot = h & mask;
    for (;;) {
      const e = table[slot];
      if (e === 0) {
        if (entries >= growAt) {
          growTable();
          slot = h & mask;
          while (table[slot] !== 0) slot = (slot + 1) & mask;
        }
        const dst = (writePos -= len + 1);
        if (dst !== start) {
          for (let j = len; j >= 0; j--) buf[dst + j] = buf[start + j];
        }
        table[slot] = tag | (dst + 1);
        entries++;
        break;
      }
      if ((e & 0xff000000) === tag) {
        const other = (e & 0x00ffffff) - 1;
        if (other + len < n && buf[other + len] === 10) {
          let same = true;
          let j = 0;
          const stop4 = len & ~3;
          while (j < stop4) {
            if (buf.readUInt32LE(other + j) !== buf.readUInt32LE(start + j)) { same = false; break; }
            j += 4;
          }
          while (same && j < len) {
            if (buf[other + j] !== buf[start + j]) same = false;
            j++;
          }
          if (same) break;
        }
      }
      slot = (slot + 1) & mask;
    }
    lineEnd = p;
  }
  fs.writeFileSync(outPath, buf.subarray(writePos));
}
