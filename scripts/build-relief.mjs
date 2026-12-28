// Builds src/data/relief.bin: how steep the ground is, for the whole world, one byte per cell of half a degree. roads.mjs
// uses it to slow a drive down in the mountains.
//
// A byte is the mean slope of the land in its cell in metres up or down per kilometre (0 for the sea), in rows from 75 N to
// 60 S, west to east, gzipped. The heights are the Terrain Tiles on AWS (registry.opendata.aws/terrain-tiles) at zoom 5,
// about 5 km a pixel: at that size they come from ETOPO1, GMTED2010 and SRTM, which are in the public domain.
// The tiles are kept in .cache/relief/. The ground does not change, so this only runs again for another cell size.
// Run: node scripts/build-relief.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { inflateSync, gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), cache = join(root, '.cache/relief');
mkdirSync(cache, { recursive: true });
const ZOOM = 5, TILES = 2 ** ZOOM, SIZE = 256, WIDTH = TILES * SIZE;
const NORTH = 75, SOUTH = -60, CELL = 0.5, ROWS = (NORTH - SOUTH) / CELL, COLS = 360 / CELL;
const rad = (d) => (d * Math.PI) / 180;
// Where a latitude lies on the tiles (Web Mercator), in pixels from the top, and back
const yOf = (lat) => ((1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2) * WIDTH;
const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WIDTH))) * 180) / Math.PI;

async function tile(x, y) {
  const file = join(cache, `${ZOOM}-${x}-${y}.png`);
  if (!existsSync(file)) {
    const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${ZOOM}/${x}/${y}.png`);
    if (!res.ok) throw new Error(`tile ${x}/${y} answered ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return pixels(readFileSync(file));
}
// The bytes of an 8-bit RGB PNG without interlacing, which is what the tiles are
function pixels(png) {
  const parts = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8);
    if (type === 'IHDR' && (png[at + 16] !== 8 || png[at + 17] !== 2 || png[at + 20])) throw new Error('not an 8-bit RGB tile');
    if (type === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts)), line = SIZE * 3, out = new Uint8Array(line * SIZE);
  for (let y = 0; y < SIZE; y++) {
    const filter = raw[y * (line + 1)];
    for (let i = 0; i < line; i++) {
      const left = i >= 3 ? out[y * line + i - 3] : 0, up = y ? out[(y - 1) * line + i] : 0, corner = y && i >= 3 ? out[(y - 1) * line + i - 3] : 0;
      const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
      out[y * line + i] = raw[y * (line + 1) + 1 + i] + [0, left, up, (left + up) >> 1, a <= b && a <= c ? left : b <= c ? up : corner][filter];
    }
  }
  return out;
}

const top = Math.floor(yOf(NORTH) / SIZE), bottom = Math.floor(yOf(SOUTH) / SIZE), H = (bottom - top + 1) * SIZE;
const height = new Float32Array(WIDTH * H), wanted = [];
for (let y = top; y <= bottom; y++) for (let x = 0; x < TILES; x++) wanted.push([x, y]);
console.log(`${wanted.length} tiles`);
await Promise.all(Array.from({ length: 24 }, async () => {
  for (let next = wanted.pop(); next; next = wanted.pop()) {
    const [x, y] = next, rgb = await tile(x, y);
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
      const i = (r * SIZE + c) * 3;
      height[((y - top) * SIZE + r) * WIDTH + x * SIZE + c] = Math.max(0, rgb[i] * 256 + rgb[i + 1] + rgb[i + 2] / 256 - 32768);   // the sea floor counts as flat
    }
  }
}));

const sum = new Float64Array(ROWS * COLS), land = new Uint32Array(ROWS * COLS);
for (let y = 1; y < H - 1; y++) {
  const lat = latOf(y + 0.5 + top * SIZE), row = Math.floor((NORTH - lat) / CELL), pixel = (40075 / WIDTH) * Math.cos(rad(lat));   // km
  if (row < 0 || row >= ROWS) continue;
  for (let x = 0; x < WIDTH; x++) {
    if (height[y * WIDTH + x] <= 0) continue;
    const east = height[y * WIDTH + ((x + 1) % WIDTH)] - height[y * WIDTH + ((x + WIDTH - 1) % WIDTH)], south = height[(y + 1) * WIDTH + x] - height[(y - 1) * WIDTH + x];
    const cell = row * COLS + Math.floor((x / WIDTH) * COLS);
    sum[cell] += Math.hypot(east, south) / (2 * pixel); land[cell] += 1;
  }
}
const relief = Uint8Array.from(sum, (s, i) => (land[i] ? Math.min(255, Math.round(s / land[i])) : 0));
const file = join(root, 'src/data/relief.bin'), packed = gzipSync(relief, { level: 9 });
writeFileSync(file, packed);
console.log(`${ROWS} rows of ${COLS} cells, ${land.filter(Boolean).length} with land, steepest ${relief.reduce((m, v) => Math.max(m, v), 0)} m a km, ${packed.length} bytes`);
