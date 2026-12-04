'use strict';
// ساخت سایت نهایی در پوشه dist: فایل‌های سایت + داده‌های ادغام‌شده (sync + دست‌نویس‌های manual.json)
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib');
const ROOT = path.join(__dirname, '..'), OUT = process.env.DIST_DIR || path.join(ROOT, 'dist');

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'site'), OUT, { recursive: true });
fs.mkdirSync(path.join(OUT, 'data', 'a'), { recursive: true });

const db = L.loadAll(), manual = L.loadManual();
const byId = new Map(), byEn = new Map();
for (const o of manual) {
  const mt = o.match || {};
  if (mt.id) byId.set(+mt.id, o);
  if (mt.en) byEn.set(L.norm(mt.en), o);
}
const index = [];
for (const r of [...db.values()].sort((a, b) => (b.pop || 0) - (a.pop || 0))) {
  if (!r.en && !r.ja) continue;
  const o = byId.get(r.id) || byEn.get(L.norm(r.en)) || {};
  const alt = [...new Set([...(r.alt || []), ...(o.alt || [])])];
  const fa = o.fa || r.en || r.ja;
  const g = o.genres || r.genres || [];
  const m = o.mal || r.mal || null, im = o.imdb || r.imdb || null, st = o.studio || r.studio || '';
  const img = o.img || r.img || '';
  const detail = { i: r.id, f: fa, e: r.en, j: r.ja, alt, g, ep: o.episodes || r.ep, y: o.years || r.years, st, v: o.voice || r.voice || [],
    m, r: im, syn: o.synopsis || '', c: img, pend: !o.fa, ml: r.mal_id || 0, im: r.imdb_id || '' };
  fs.writeFileSync(path.join(OUT, 'data', 'a', r.id + '.json'), JSON.stringify(detail));
  index.push({ i: r.id, f: fa, e: r.en, j: r.ja, g, m, r: im, p: r.pop || 0, c: img, s: st, k: L.norm([fa, r.en, r.ja, r.ro, ...alt].join(' ')) });
}
let last = {};
try { last = JSON.parse(fs.readFileSync(path.join(L.DATA, 'last_sync.json'), 'utf8')); } catch {}
fs.writeFileSync(path.join(OUT, 'data', 'index.json'), JSON.stringify(index));
fs.writeFileSync(path.join(OUT, 'data', 'meta.json'), JSON.stringify({ updated: last.at || new Date().toISOString(), count: index.length }));
console.log(`ساخته شد: ${index.length} انیمه`);
