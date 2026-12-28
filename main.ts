import fs from "fs";
const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = fs.readdirSync(inputDir)[0];
const buf = fs.readFileSync(inputDir + "/" + name);
const n = buf.length;

// Open-addressing table of lines already seen (walking from the end, so the
// first sighting of a line is its last occurrence). Entries store start+1
// (0 = empty), length and hash; collisions compare every byte.
let cap = 1024;
while (cap < n / 4) cap <<= 1;
const mask = cap - 1;
const starts = new Int32Array(cap);
const lens = new Int32Array(cap);
const hashes = new Uint32Array(cap);

const keptStarts = [];
const keptLens = [];

let end = n - 1; // index of the final LF; line is [start, end)
while (end >= 0) {
  const lf = end === 0 ? -1 : buf.lastIndexOf(10, end - 1);
  const start = lf + 1;
  const len = end - start;

  // Hash the line bytes, four at a time.
  let h = (0x811c9dc5 ^ len) >>> 0;
  let i = start;
  const stop4 = start + (len & ~3);
  while (i < stop4) {
    h = Math.imul(h ^ buf.readUInt32LE(i), 0x01000193);
    i += 4;
  }
  while (i < end) {
    h = Math.imul(h ^ buf[i], 0x01000193);
    i++;
  }
  h = (h ^ (h >>> 13)) >>> 0;

  let slot = h & mask;
  for (;;) {
    const s = starts[slot];
    if (s === 0) {
      starts[slot] = start + 1;
      lens[slot] = len;
      hashes[slot] = h;
      keptStarts.push(start);
      keptLens.push(len);
      break;
    }
    if (hashes[slot] === h && lens[slot] === len) {
      const other = s - 1;
      let same = true;
      for (let j = 0; j < len; j++) {
        if (buf[other + j] !== buf[start + j]) { same = false; break; }
      }
      if (same) break;
    }
    slot = (slot + 1) & mask;
  }
  end = lf;
}

// Kept lines were collected back to front; copy them out in order.
let total = 0;
for (let i = 0; i < keptLens.length; i++) total += keptLens[i] + 1;
const out = Buffer.allocUnsafe(total);
let pos = 0;
for (let i = keptStarts.length - 1; i >= 0; i--) {
  const len = keptLens[i];
  buf.copy(out, pos, keptStarts[i], keptStarts[i] + len);
  pos += len;
  out[pos++] = 10;
}
fs.writeFileSync(outputDir + "/" + name.replace(".in", ".out"), out);
