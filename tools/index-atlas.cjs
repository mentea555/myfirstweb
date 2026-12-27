// Run with Node + Playwright (Chrome): node tools/index-atlas.cjs
// After tools/cache-previews.py, rebuild the color index using local public previews only.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'assets/reel.js'));
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const list = value => (Array.isArray(value) ? value : [value]).map(v => String(v ?? '').trim()).filter(Boolean);

function entries() {
  const tag = String(JSON.parse(read('content/gallery.json')).tag || '').trim().toLowerCase();
  const previews = JSON.parse(read('gallery/index.html').match(/const localPreviews = (\{[^;]+\});/)[1]);
  const items = [];
  for (const filename of fs.readdirSync(path.join(root, 'content/notes')).sort()) {
    if (!/\.mdx?$/i.test(filename)) continue;
    const { data } = MenteaReel.parseFrontmatter(read('content/notes/' + filename));
    if (String(data.draft).trim().toLowerCase() === 'true') continue;
    const tags = [...new Set(list(data.gallery_tags))];
    if (!tags.length && !(tag && list(data.tags).some(t => t.toLowerCase() === tag))) continue;
    const cover = String(data.thumbnail || data.cover || data.image || '').trim();
    if (!cover) continue;
    const src = previews[cover] || cover;
    if (!/^\/assets\/images\/(?:preview\/)?[^/\\]+\.webp$/i.test(src)) {
      throw new Error('Missing local preview for ' + filename + '. Refresh the gallery preview cache first.');
    }
    const id = filename.replace(/\.mdx?$/i, '');
    const date = String(data.date || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0] || '';
    items.push({ id, title: String(data.title || id), date, src, cover });
  }
  return items.sort((a, b) => b.date.localeCompare(a.date));
}

// Decode a small uniform sample entirely in the browser's memory.
async function sample(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 80;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
  const bins = new Map();
  for (let p = 0; p < rgba.length; p += 4) {
    const r = rgba[p], g = rgba[p+1], b = rgba[p+2];
    const key = (r >> 3) * 1024 + (g >> 3) * 32 + (b >> 3);
    if (!bins.has(key)) bins.set(key, [0,0,0,0]);
    const bin = bins.get(key);
    bin[0] += r; bin[1] += g; bin[2] += b; bin[3]++;
  }
  return { w:img.naturalWidth, h:img.naturalHeight, bins:[...bins.values()] };
}

function linear(c) {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function pixel([red, green, blue, n]) {
  const rgb = [red/n, green/n, blue/n];
  const [r, g, b] = rgb.map(linear);
  const l = Math.cbrt(.4122214708*r + .5363325363*g + .0514459929*b);
  const m = Math.cbrt(.2119034982*r + .6806995451*g + .1073969566*b);
  const s = Math.cbrt(.0883024619*r + .2817188376*g + .6299787005*b);
  const L = .2104542553*l + .793617785*m - .0040720468*s;
  const A = 1.9779984951*l - 2.428592205*m + .4505937099*s;
  const B = .0259040371*l + .7827717662*m - .808675766*s;
  const C = Math.hypot(A, B);
  // White paper should not dominate a partly colored illustration.
  const weight = n * (.045 + .955 * Math.min(1, (1-L)*6 + C*17));
  return { rgb, n, L, A, B, C, weight };
}

function distance(x, y) {
  return ((x.L-y.L)*.62)**2 + (x.A-y.A)**2 + (x.B-y.B)**2;
}
function centroid(group) {
  const weight = group.reduce((s,p) => s + p.weight, 0);
  const mean = fn => group.reduce((s,p) => s + p.weight*fn(p), 0) / weight;
  const rgb = [0,1,2].map(i => mean(p=>p.rgb[i]));
  return { ...pixel([...rgb, 1]), weight };
}
function palette(points) {
  // Deterministic farthest-point initialization, followed by weighted clustering.
  let centers = [centroid(points)];
  while (centers.length < 6) {
    let best, score = 0;
    for (const p of points) {
      const d = Math.min(...centers.map(c=>distance(c,p))) * Math.sqrt(p.weight);
      if (d > score) { best = p; score = d; }
    }
    if (!best) break;
    centers.push(best);
  }
  for (let i = 0; i < 8; i++) {
    const groups = centers.map(()=>[]);
    for (const p of points) {
      let best = 0;
      for (let j = 1; j < centers.length; j++) {
        if (distance(centers[j],p) < distance(centers[best],p)) best = j;
      }
      groups[best].push(p);
    }
    centers = groups.filter(g=>g.length).map(centroid);
  }
  const chosen = [];
  while (chosen.length < 3) {
    const score = p => {
      const contrast = chosen.length ? Math.min(...chosen.map(c=>distance(c,p))) ** .38 : 1;
      return contrast * Math.sqrt(p.weight) * (.022 + p.C) * (.25 + Math.sin(Math.PI*p.L));
    };
    centers.sort((a,b) => score(b)-score(a));
    chosen.push(centers[0]);
  }
  return chosen.map(p=>'#'+p.rgb.map(c=>Math.round(c).toString(16).padStart(2,'0')).join(''));
}

function describe({ bins, w, h }) {
  const points = bins.map(pixel);
  const mass = points.reduce((s,p)=>s+p.weight,0);
  const n = points.reduce((s,p)=>s+p.n,0);
  const mono = points.filter(p=>p.C > .025).reduce((s,p)=>s+p.n,0) / n < .008;
  const colors = palette(points);
  // Soft-binned hue and lightness histograms. Square roots make their
  // Euclidean distance reflect distribution overlap, even across the hue seam.
  const hue = Array(12).fill(0), light = Array(5).fill(0);
  function add(hist, x, weight) {
    const j = Math.floor(x), frac = x-j;
    hist[j % hist.length] += (1-frac)*weight;
    hist[(j+1) % hist.length] += frac*weight;
  }
  let A=0, B=0, C=0, L=0;
  for (const p of points) {
    const f = p.weight/mass;
    add(hue, 12 + Math.atan2(p.B,p.A)*6/Math.PI, f*Math.min(1, Math.max(0, (p.C-.01)*13)));
    add(light, p.L*4, f);
    A += f*p.A; B += f*p.B; C += f*p.C; L += f*p.L;
  }
  const vector = [...hue.map(Math.sqrt), ...light.map(v=>.46*Math.sqrt(v)),
    4*A, 4*B, 4*C, .53*L, mono ? .62 : 0].map(v=>+v.toFixed(5));
  return { w, h, color:colors[0], palette:colors, mono, vector };
}

async function main() {
  const items = entries();
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({offline:true});
    for (const item of items) {
      const bytes = fs.readFileSync(path.join(root, item.src));
      const raw = await page.evaluate(sample, 'data:image/webp;base64,'+bytes.toString('base64'));
      Object.assign(item, describe(raw));
    }
    const file = path.join(root, 'gallery/atlas/index.html');
    const html = fs.readFileSync(file, 'utf8');
    const slot = /(<script type="application\/json" id="catalog">)[\s\S]*?(<\/script>)/;
    if (!slot.test(html)) throw new Error('No #catalog in gallery/atlas/index.html');
    const rows = items.map(({cover,...it})=>JSON.stringify({...it,cover}).replaceAll('<','\\u003c'));
    const eol = html.includes('\r\n') ? '\r\n' : '\n';
    const json = '[' + eol + rows.join(',' + eol) + eol + ']';
    fs.writeFileSync(file, html.replace(slot, (_,open,close)=>open+json+close));
    console.log(items.length, 'images,', items.filter(it=>it.mono).length, 'monochrome');
  } finally {
    await browser.close();
  }
}
main().catch(e=>{ console.error(e); process.exitCode = 1; });
