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
  // Requires n < 0x1000000 (16 MiB); fall back to 2-array layout otherwise.
  let cap = 1024;
  while (cap < (n >> 2)) cap <<= 1;
  let mask = cap - 1;
  let limit = (cap * 3) >> 2;
  let used = 0;
  let table = new Uint32Array(cap); // bits 24..31: tag, bits 0..23: outStart + 1
  function grow() {
    const old = table;
    cap <<= 1;
    mask = cap - 1;
    limit = (cap * 3) >> 2;
    table = new Uint32Array(cap);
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
  }

  let outPos = n;
  let end = n - 1;
  while (end >= 0) {
    let h = 0x811c9dc5;
    let i = end - 1;
    while (i >= 0) {
      const b = buf[i];
      if (b === 10) break;
      h = Math.imul(h ^ b, 0x01000193);
      i--;
    }
    const start = i + 1;
    const len = end - start;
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
        if (used >= limit) {
          grow();
          slot = h & mask;
          while (table[slot] !== 0) slot = (slot + 1) & mask;
        }
        const dst = (outPos -= len + 1);
        if (dst !== start) {
          for (let j = len; j >= 0; j--) buf[dst + j] = buf[start + j];
        }
        table[slot] = tag | (dst + 1);
        used++;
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
    end = i;
  }
  fs.writeFileSync(outPath, buf.subarray(outPos));
}
