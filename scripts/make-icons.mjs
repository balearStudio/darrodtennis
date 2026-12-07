/**
 * Builds the site icons from the "RR" monogram of public/darrod-logo.png, in
 * cream on the site's ink background, into src/app/ (Next's icon conventions):
 *   favicon.ico     16/32/48 px (Google shows favicons at multiples of 48 px)
 *   icon.png        192 px
 *   apple-icon.png  180 px (square: iOS rounds the corners itself)
 * plus preview.png at 512 px in the out dir, to check the crop.
 *
 *   node scripts/make-icons.mjs            # writes into src/app/
 *   node scripts/make-icons.mjs <outDir>   # writes elsewhere to compare
 *
 * The crop box frames the monogram in darrod-logo.png; only connected pieces
 * as tall as a letter are kept, which drops the "Da"/"oD" script flourishes.
 */
import sharp from "sharp";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = process.argv[2] ?? path.join(repo, "src/app");
const [left, top, width, height] = [280, 4, 250, 282];
const INK = { r: 0x14, g: 0x17, b: 0x0f };
const CREAM = { r: 0xf4, g: 0xf2, b: 0xea };

// Monogram as an alpha mask: dark logo pixels -> opaque.
const crop = await sharp(path.join(repo, "public/darrod-logo.png"))
  .flatten({ background: "#ffffff" })
  .extract({ left: +left, top: +top, width: +width, height: +height })
  .greyscale()
  .negate()
  .toColourspace("b-w")
  .raw()
  .toBuffer({ resolveWithObject: true });

const { data, info } = crop;
const W = info.width;
const H = info.height;

// Keep only the connected pieces as tall as a letter: the script flourishes
// ("Da", "oD") that poke into the crop are separate, short strokes.
const label = new Int32Array(W * H).fill(-1);
const keep = new Set();
let next = 0;
for (let start = 0; start < W * H; start++) {
  if (data[start] < 40 || label[start] !== -1) continue;
  const stack = [start];
  label[start] = next;
  let minY = H;
  let maxY = 0;
  while (stack.length) {
    const p = stack.pop();
    const x = p % W;
    const y = (p - x) / W;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const q = ny * W + nx;
      if (data[q] >= 40 && label[q] === -1) {
        label[q] = next;
        stack.push(q);
      }
    }
  }
  if (maxY - minY > H * 0.6) keep.add(next);
  next++;
}

const rgba = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) {
  // Anti-aliased edge pixels below the threshold follow their neighbour.
  let l = label[i];
  if (l === -1) {
    const x = i % W;
    for (const q of [i - 1, i + 1, i - W, i + W]) {
      if (q >= 0 && q < W * H && Math.abs((q % W) - x) <= 1 && label[q] !== -1) {
        l = label[q];
        break;
      }
    }
  }
  rgba[i * 4] = CREAM.r;
  rgba[i * 4 + 1] = CREAM.g;
  rgba[i * 4 + 2] = CREAM.b;
  rgba[i * 4 + 3] = l !== -1 && keep.has(l) ? data[i] : 0;
}
console.log(`components: ${next}, kept: ${keep.size}`);
// Trim to the monogram's own outline so it centres properly.
const mark = await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
  .png()
  .trim({ threshold: 10 })
  .toBuffer();

/** Square icon: monogram fits `fill` of the side, centred on ink. */
async function icon(size, fill = 0.72) {
  const inner = Math.round(size * fill);
  const scaled = await sharp(mark)
    .resize(inner, inner, { fit: "inside", kernel: "lanczos3" })
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: { ...INK, alpha: 1 } } })
    .composite([{ input: scaled, gravity: "center" }])
    .png()
    .toBuffer();
}

if (process.argv[2]) writeFileSync(path.join(out, "preview.png"), await icon(512));
writeFileSync(path.join(out, "icon.png"), await icon(192));
writeFileSync(path.join(out, "apple-icon.png"), await icon(180));

// favicon.ico with PNG-compressed entries (supported by every current browser).
const sizes = [16, 32, 48];
const pngs = await Promise.all(sizes.map((s) => icon(s, s <= 16 ? 0.86 : 0.8)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s, 0);
  e.writeUInt8(s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[i].length;
  return e;
});
writeFileSync(path.join(out, "favicon.ico"), Buffer.concat([header, ...dir, ...pngs]));
console.log("icons written to", out);
