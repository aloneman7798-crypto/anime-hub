'use strict';
const fs = require('node:fs');
const path = require('node:path');
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const SH = path.join(DATA, 'shards');
// همان تابع نرمال‌سازی که در سایت برای جستجو استفاده می‌شود
const norm = s => String(s || '').toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[\u064B-\u065F\u0640]/g, '').replace(/[^\p{L}\p{N}]/gu, '');

function loadAll() {
  const m = new Map();
  if (fs.existsSync(SH)) for (const f of fs.readdirSync(SH)) {
    if (!f.endsWith('.json')) continue;
    const o = JSON.parse(fs.readFileSync(path.join(SH, f), 'utf8'));
    for (const [k, v] of Object.entries(o)) m.set(+k, v);
  }
  return m;
}
function saveAll(m) {
  fs.mkdirSync(SH, { recursive: true });
  const groups = new Map();
  for (const [id, rec] of [...m].sort((a, b) => a[0] - b[0])) {
    const b = Math.floor(id / 1000);
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b).push(`${JSON.stringify(String(id))}:${JSON.stringify(rec)}`);
  }
  for (const [b, lines] of groups) {
    const f = path.join(SH, b + '.json'), txt = '{\n' + lines.join(',\n') + '\n}\n';
    if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== txt) fs.writeFileSync(f, txt);
  }
}
function loadManual() {
  const f = path.join(DATA, 'manual.json');
  if (!fs.existsSync(f)) return [];
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!Array.isArray(j)) throw new Error('data/manual.json باید یک آرایه (لیست) باشد');
  return j;
}
module.exports = { DATA, norm, loadAll, saveAll, loadManual };
