import fs from "fs";

// Last-occurrence dedup, fastest-CPU style, after an Antigravity review:
// one packed hash table, backward scan fused with hashing, kept lines
// compacted into the tail of the input buffer in place.
const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const fileName = fs.readdirSync(inDir)[0];
const fd = fs.openSync(inDir + "/" + fileName, "r");
const data = Buffer.allocUnsafe(fs.fstatSync(fd).size);
fs.readSync(fd, data, 0, data.length, 0);
fs.closeSync(fd);
const size = data.length;
const outPath = outDir + "/" + fileName.replace(/\.in$/, ".out");

if (size >= 0x1000000) {
  // Packed table below addresses 24 bits; huge inputs take the plain path.
  const all = data.toString("latin1").split("\n");
  all.pop();
  const seen = new Set();
  const keep = [];
  for (let k = all.length - 1; k >= 0; k--) {
    if (!seen.has(all[k])) { seen.add(all[k]); keep.push(all[k]); }
  }
  keep.reverse();
  fs.writeFileSync(outPath, keep.join("\n") + "\n", "latin1");
} else {
  // Table entry: high byte = hash tag, low 24 bits = kept-line start + 1.
  let capacity = size < 262144 ? 1024 : 65536;
  while (capacity < size / 16) capacity <<= 1;
  let table = new Uint32Array(capacity);
  let mask = capacity - 1;
  let growAt = (capacity * 3) >> 2;
  let entries = 0;
  let writePos = size;

  const finalize = (acc) => {
    acc ^= acc >>> 16;
    acc = Math.imul(acc, 0x85ebca6b);
    acc ^= acc >>> 13;
    acc = Math.imul(acc, 0xc2b2ae35);
    acc ^= acc >>> 16;
    return acc >>> 0;
  };
  const hashLine = (from, upto) => {
    let acc = 0x811c9dc5;
    for (let p = upto - 1; p >= from; p--) acc = Math.imul(acc ^ data[p], 0x01000193);
    acc = Math.imul(acc ^ (upto - from), 0x01000193);
    return finalize(acc);
  };

  const growTable = () => {
    const old = table;
    capacity <<= 1;
    mask = capacity - 1;
    growAt = (capacity * 3) >> 2;
    table = new Uint32Array(capacity);
    for (let k = 0; k < old.length; k++) {
      const entry = old[k];
      if (entry === 0) continue;
      const at = (entry & 0xffffff) - 1;
      let lfAt = at;
      while (data[lfAt] !== 10) lfAt++;
      const hashed = hashLine(at, lfAt);
      let slot = hashed & mask;
      while (table[slot] !== 0) slot = (slot + 1) & mask;
      table[slot] = (hashed & 0xff000000) | (at + 1);
    }
  };

  let lineEnd = size - 1;
  while (lineEnd >= 0) {
    let acc = 0x811c9dc5;
    let p = lineEnd - 1;
    while (p >= 0 && data[p] !== 10) {
      acc = Math.imul(acc ^ data[p], 0x01000193);
      p--;
    }
    const lineStart = p + 1;
    const lineLen = lineEnd - lineStart;
    acc = Math.imul(acc ^ lineLen, 0x01000193);
    const hashed = finalize(acc);
    const tag = hashed & 0xff000000;

    let slot = hashed & mask;
    for (;;) {
      const entry = table[slot];
      if (entry === 0) {
        if (entries >= growAt) {
          growTable();
          slot = hashed & mask;
          while (table[slot] !== 0) slot = (slot + 1) & mask;
        }
        writePos -= lineLen + 1;
        if (writePos !== lineStart) {
          for (let j = lineLen; j >= 0; j--) data[writePos + j] = data[lineStart + j];
        }
        table[slot] = tag | (writePos + 1);
        entries++;
        break;
      }
      if ((entry & 0xff000000) === tag) {
        const other = (entry & 0xffffff) - 1;
        if (other + lineLen < size && data[other + lineLen] === 10) {
          let equal = true;
          let j = 0;
          const stop4 = lineLen & ~3;
          while (j < stop4) {
            if (data.readUInt32LE(other + j) !== data.readUInt32LE(lineStart + j)) { equal = false; break; }
            j += 4;
          }
          while (equal && j < lineLen) {
            if (data[other + j] !== data[lineStart + j]) equal = false;
            j++;
          }
          if (equal) break;
        }
      }
      slot = (slot + 1) & mask;
    }
    lineEnd = p;
  }
  fs.writeFileSync(outPath, data.subarray(writePos));
}
