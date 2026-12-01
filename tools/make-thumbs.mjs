// Offline, 160-pixel field plates drawn from the mature turtle trace.
// Dense plates use packed PNG inside
// the same SVG frame to keep the bound independent of the submitted grammar.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { buildAllGenerations, PALETTE, UNIT } from '../src/engine.js';
import { studies, sketchNotes } from './desk-check/bed-studies.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const W = 160, H = 144;
const paper = '#f1eddf';
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${paper}"/>${body}</svg>\n`;

function chunk(type, bytes) {
  const data = Buffer.concat([Buffer.from(type), bytes]);
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const out = Buffer.alloc(data.length + 8);
  out.writeUInt32BE(bytes.length);
  data.copy(out, 4);
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, out.length - 4);
  return out;
}

function packedImage(pixels, palette) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(W); header.writeUInt32BE(H, 4);
  header[8] = 2; header[9] = 3;
  const rows = Buffer.alloc(H * (1 + W / 4));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    rows[y * (1 + W / 4) + 1 + (x >> 2)] |= pixels[y * W + x] << (6 - 2 * (x % 4));
  }
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('PLTE', Buffer.from(palette.map(c => c.slice(1)).join(''), 'hex')),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  return `<image width="${W}" height="${H}" href="data:image/png;base64,${png.toString('base64')}"/>`;
}

export function plantPlate(plant) {
  const frame = buildAllGenerations(plant).at(-1);
  const palette = [paper, ...['stem','leaf','blossom'].map(role => PALETTE[plant.colours[role]])];
  const scale = Math.min(138 / Math.max(frame.maxX-frame.minX, UNIT), 120 / Math.max(frame.maxY-frame.minY, UNIT));
  const px = x => 80 + (x - (frame.maxX + frame.minX) / 2) * scale;
  const py = y => 133 - (y - frame.minY) * scale;
  const leaf = Math.min(6, Math.max(2.2, UNIT * scale * .85));
  const radius = Math.max(1.3, leaf*.48);
  const taper = depth => Math.max(.7, 1.45 * .78**depth);
  const groups = new Map();
  const point = (x,y) => `${Math.round(x*10)/10} ${Math.round(y*10)/10}`;
  function stroke(colour, width, command) {
    const key = `${colour}:${width.toFixed(1)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(command);
  }
  for (const {x1,y1,x2,y2,depth} of frame.segments) {
    stroke(palette[1], 2*taper(depth), `M${point(px(x1),py(y1))}L${point(px(x2),py(y2))}`);
  }
  for (const {x,y,h} of frame.leaves) {
    const a = h * Math.PI / 180;
    stroke(palette[2], 2, `M${point(px(x),py(y))}l${point(leaf*Math.sin(a),-leaf*Math.cos(a))}`);
  }
  for (const {x,y} of frame.blossoms) {
    stroke(palette[3], 2*radius, `M${point(px(x),py(y))}h0`);
  }
  const paths = [...groups].map(([key, parts]) => {
    const [colour, width] = key.split(':');
    return `<path stroke="${colour}" stroke-width="${width}" d="${parts.join('')}"/>`;
  });
  const vector = svg(`<g fill="none" stroke-linecap="round">${paths.join('')}</g>`);
  if (Buffer.byteLength(vector) < 20000) return vector;

  const pixels = new Uint8Array(W * H);
  function dot(x, y, radius, colour) {
    for (let j = Math.max(0, Math.ceil(y-radius)); j <= Math.min(H-1, Math.floor(y+radius)); j++) {
      for (let i = Math.max(0, Math.ceil(x-radius)); i <= Math.min(W-1, Math.floor(x+radius)); i++) {
        if ((i-x)**2 + (j-y)**2 <= radius**2) pixels[j*W+i] = colour;
      }
    }
  }
  function line(x, y, dx, dy, radius, colour) {
    const steps = Math.max(1, Math.ceil(2 * Math.hypot(dx, dy)));
    for (let i = 0; i <= steps; i++) dot(x + dx*i/steps, y + dy*i/steps, radius, colour);
  }
  for (const s of frame.segments) {
    line(px(s.x1), py(s.y1), (s.x2-s.x1)*scale, (s.y1-s.y2)*scale,
      taper(s.depth), 1);
  }
  for (const {x,y,h} of frame.leaves) {
    const a = h * Math.PI / 180;
    line(px(x), py(y), leaf*Math.sin(a), -leaf*Math.cos(a), 1, 2);
  }
  for (const {x,y} of frame.blossoms) dot(px(x), py(y), Math.max(1.3, leaf*.48), 3);
  return svg(packedImage(pixels, palette));
}

const marks = {
  bell: '<path d="M0 0q2 1 1 4q-2 0-3 4q2 2 5 0q-1-3-2-4"/>',
  blade: '<path d="M0 0q1-6 6-7q0 5-6 7z"/>',
  bead: '<path d="M0 0l3-3"/><circle cx="4" cy="-4" r="1.8"/>',
  flower: '<path d="M0 0q-6-1-3-4q2-2 3 2q1-5 4-3q3 2-1 5q2 3-1 3z"/>',
  fan: '<path d="M0 0l-3-4q4-4 8-2L0 0z"/><path d="M0 0l1-5"/>',
  needle: '<path d="m0 0 2-6m-1 3 4-2m-4 2-2-3" fill="none"/>',
  umbel: '<path d="M0 0l-4-3m4 3v-5m0 5 4-3" fill="none"/><path d="M-5-3h2m2-2h2m2 2h2"/>',
  cloud: '<circle r="1.6"/><circle cx="-2" cy="-2" r="1.3"/><circle cx="2" cy="-2" r="1.3"/>',
  grain: '<path d="M0 0q4 2 3 7q-4-1-3-7zm-1 0q-3 1-3 5q3-1 3-5z"/>',
  ribbon: '<path d="M-4-3q5 8 8 0m-5-1q-1 2 3 6" fill="none"/>',
  antler: '<path d="M0 0l1-5-3-3m3 3 4-3m-4 3 1-5" fill="none" stroke-width="1.4"/>',
  cone: '<path d="M0 0q4 2 0 7q-4-3 0-7z"/>',
  tassel: '<path d="M0 0q-3 6-2 13M2-2q-1 6 1 11" fill="none"/>',
};

// These sketches suggest the botanical brief. A fork, leaf or bell is placed
// at each growing tip; the six habits have different leaders and crown shapes.
export function slotPlate(item) {
  const n = Number(item.item_id.slice(1));
  const habit = studies[n-1]?.[1] ?? 'vase';
  const tier = item.detail.tier;
  const { mark = 'blade', clear, bend = 0, spread = 1, alternate, elbow } = sketchNotes[item.item_id] ?? {};
  const levels = {starter:4, standard:6, showcase:8}[tier];
  const parts = [];
  const round = x => Math.round(x*10)/10;
  function stem(x,y,xx,yy,width) {
    parts.push(`<path d="M${round(x)} ${round(y)}L${round(xx)} ${round(yy)}" stroke-width="${width}"/>`);
  }
  const lean = habit === 'arch' ? (mark === 'tassel' ? 5 : 25 + n%10) : n%9-4;
  const leader = t => [78 + lean*t*t, 116 - 88*t + (habit === 'arch' ? 28*t*t*t : 0)];
  for (let j=1; j<=levels; j++) {
    const t = j/levels;
    stem(...leader((j-1)/levels), ...leader(t), 1.9);
    for (const sign of [-1,1]) {
      if (alternate && (j % 2 === 0) !== (sign > 0)) continue;
      const start = clear ?? (habit === 'fan' ? .22 : habit === 'parasol' ? .43 : .04);
      const base = habit === 'fan' ? start + .08*t : start + (.90-start)*t;
      const [x,y] = leader(base);
      let dx,dy;
      switch(habit) {
        case 'fan': dx = 52*t; dy = -66*(1-.53*t); break;
        case 'arch': dx = (sign < 0 ? 32 : 19)*(1-.25*t); dy = -16 + 20*t; break;
        case 'parasol': dx = 58-22*t; dy = -52*(1-t)-7; break;
        case 'vase': dx = 39-11*t; dy = -30+4*t; break;
        case 'tiers': dx = 44-18*t; dy = -5; break;
        default: dx = 36*(1-.83*t); dy = -12+6*t;
      }
      if (mark === 'tassel') { dx = 46 - 15*t; dy = -12 + 10*t; }
      const endX = x + sign*(dx + 2*Math.sin(n+j))*spread, endY = y + dy;
      const midX = x + (endX-x)*(elbow ? 1 : .50);
      const midY = elbow ? y : (y+endY)/2 + bend;
      parts.push(`<path d="M${round(x)} ${round(y)}Q${round(midX)} ${round(midY)} ${round(endX)} ${round(endY)}" stroke-width="1.5"/>`);
      const twigs = 2 + Math.floor(levels/4);
      for (let k=1; k<=twigs; k++) {
        const f = k/twigs, g = 1-f;
        const tx = g*g*x + 2*g*f*midX + f*f*endX, ty = g*g*y + 2*g*f*midY + f*f*endY;
        const rise = ['bell','grain','tassel'].includes(mark) ? 4+k : -3-k;
        const tipX = tx+sign*(2+k), tipY = ty+rise;
        stem(tx,ty,tipX,tipY,1);
        parts.push(`<use href="#tip" transform="translate(${round(tipX)} ${round(tipY)}) scale(${sign} 1)"/>`);
      }
    }
  }
  return svg(`<defs><g id="tip" fill="#9ba98c" stroke="#627a62" stroke-width=".8">${marks[mark]}</g></defs><path d="M17 118h126M20 23v95m120-95v95" stroke="#b4b8a4" fill="none" stroke-dasharray="2 3"/><g transform="translate(12 15) scale(.85)" fill="none" stroke="#607967" stroke-linecap="round">${parts.join('')}</g><text x="80" y="136" fill="#334c3b" text-anchor="middle" font-family="monospace" font-size="11">${item.item_id.toUpperCase()} · ${tier.toUpperCase()}</text>`);
}

export function makeThumbs(root = ROOT) {
  const dir = join(root, 'thumbs');
  mkdirSync(dir, { recursive: true });
  const outputs = new Map();
  for (const name of readdirSync(join(root, 'plants')).filter(n => /^g\d{3}\.json$/.test(n)).sort()) {
    const plant = JSON.parse(readFileSync(join(root, 'plants', name)));
    outputs.set(name.replace('.json','.svg'), plantPlate(plant));
  }
  for (const name of readdirSync(join(root, 'desk/items')).filter(n => /^g\d{3}\.json$/.test(n)).sort()) {
    const item = JSON.parse(readFileSync(join(root, 'desk/items', name)));
    const mature = outputs.get(`${item.item_id}.svg`);
    const preview = item.detail.preview.split('/').at(-1);
    if (!mature) outputs.set(`slot-${item.item_id}.svg`, slotPlate(item));
    // Preserve the published item preview URL when a bed fills or reopens.
    if (!outputs.has(preview)) outputs.set(preview, mature ?? outputs.get(`slot-${item.item_id}.svg`));
  }
  for (const [name, content] of outputs) {
    if (Buffer.byteLength(content) >= 20000) throw new Error(`${name} exceeds the thumbnail size limit`);
    writeFileSync(join(dir, name), content);
  }
  for (const name of readdirSync(dir)) {
    if (/^(?:slot-)?g\d{3}\.svg$/.test(name) && !outputs.has(name)) unlinkSync(join(dir, name));
  }
  return outputs.size;
}

if (import.meta.main) console.log(`Wrote ${makeThumbs()} field plates`);
