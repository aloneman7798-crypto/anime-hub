'use strict';
// واردکردن و به‌روزرسانی انیمه‌ها: AniList (اطلاعات) + Jikan (امتیاز MyAnimeList) + فایل‌های غیرتجاری IMDb
//   node scripts/sync.js --mode auto|full|daily --top 2000
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { Readable } = require('node:stream');
const L = require('./lib');

const ANILIST = process.env.ANILIST_URL || 'https://graphql.anilist.co';
const JIKAN = process.env.JIKAN_URL || 'https://api.jikan.moe/v4';
const IMDB = process.env.IMDB_BASE || 'https://datasets.imdbws.com';
const GAP = { al: +process.env.ANILIST_GAP_MS || 2200, jk: +process.env.JIKAN_GAP_MS || 1100 };

const GENRE_FA = { Action: 'اکشن', Adventure: 'ماجراجویی', Comedy: 'کمدی', Drama: 'درام', Ecchi: 'اکچی', Fantasy: 'فانتزی', Horror: 'ترسناک',
  'Mahou Shoujo': 'دختر جادویی', Mecha: 'مکا', Music: 'موسیقی', Mystery: 'معمایی', Psychological: 'روانشناختی', Romance: 'عاشقانه',
  'Sci-Fi': 'علمی‌تخیلی', 'Slice of Life': 'برشی از زندگی', Sports: 'ورزشی', Supernatural: 'ماوراءطبیعی', Thriller: 'تریلر' };
const FORMAT_FA = { MOVIE: 'فیلم سینمایی', OVA: 'OVA', ONA: 'ONA', SPECIAL: 'ویژه', TV_SHORT: 'کوتاه', MUSIC: 'موزیک ویدیو' };
const Q = `query($page:Int,$perPage:Int,$sort:[MediaSort],$status:MediaStatus){
 Page(page:$page,perPage:$perPage){ pageInfo{hasNextPage}
  media(type:ANIME,isAdult:false,sort:$sort,status:$status){
   id idMal title{romaji english native} synonyms genres episodes status format
   startDate{year} endDate{year} popularity
   coverImage{large} studios(isMain:true){nodes{name}}
   characters(sort:[ROLE,RELEVANCE],perPage:3){edges{node{name{full}} voiceActors(language:JAPANESE){name{full}}}}
  } } }`;

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i > -1 && args[i + 1] ? args[i + 1] : d; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fa = n => Number(n).toLocaleString('fa-IR', { useGrouping: false });
const next = {};
async function wait(key) { const now = Date.now(), t = Math.max(now, next[key] || 0); next[key] = t + GAP[key]; if (t > now) await sleep(t - now); }
async function fetchRetry(url, init, key) {
  for (let i = 1; i <= 4; i++) {
    await wait(key);
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
    if (res.status === 429) { await sleep(Math.min(+res.headers.get('retry-after') || 30, 120) * 1000); continue; }
    if (res.status >= 500) { await sleep(3000 * i); continue; }
    return res;
  }
  throw new Error('سرویس پاسخ نداد: ' + url);
}
async function gql(vars) {
  const res = await fetchRetry(ANILIST, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: Q, variables: vars }) }, 'al');
  if (!res.ok) throw new Error('AniList: ' + res.status);
  const j = await res.json();
  if (j.errors) throw new Error('AniList: ' + j.errors[0].message);
  return j.data;
}
async function jikanScore(id) {
  const res = await fetchRetry(`${JIKAN}/anime/${id}`, { headers: { Accept: 'application/json' } }, 'jk');
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Jikan: ' + res.status);
  const j = await res.json();
  return j.data && j.data.score > 0 ? j.data.score : null;
}

function mapMedia(m) {
  const t = m.title || {}, en = t.english || t.romaji || '', ja = t.native || '';
  if (!en && !ja) return null;
  const alt = [...new Set([t.romaji, ...(m.synonyms || [])].filter(x => x && x !== en && x !== ja))].slice(0, 12);
  const voice = [];
  for (const e of (m.characters && m.characters.edges) || []) {
    const va = e.voiceActors && e.voiceActors[0] && e.voiceActors[0].name && e.voiceActors[0].name.full;
    const ch = e.node && e.node.name && e.node.name.full;
    if (va) voice.push(ch ? `${va} (${ch})` : va);
  }
  let ep = m.episodes ? fa(m.episodes) : m.status === 'RELEASING' ? 'در حال پخش' : 'نامشخص';
  if (FORMAT_FA[m.format]) ep += ` (${FORMAT_FA[m.format]})`;
  const sy = (m.startDate && m.startDate.year) || null, ey = m.endDate && m.endDate.year;
  const years = !sy ? 'نامشخص' : m.status === 'RELEASING' ? `${fa(sy)} تا امروز (در حال پخش)` : m.status === 'NOT_YET_RELEASED' ? `${fa(sy)} (به‌زودی)`
    : ey && ey !== sy ? `${fa(sy)} تا ${fa(ey)}` : fa(sy);
  return { id: m.id, mal_id: m.idMal || null, en, ja, ro: t.romaji || '', alt, genres: (m.genres || []).map(g => GENRE_FA[g]).filter(Boolean),
    ep, years, studio: (m.studios && m.studios.nodes && m.studios.nodes[0] && m.studios.nodes[0].name) || '', voice,
    img: m.coverImage && /^https:\/\//.test(m.coverImage.large || '') ? m.coverImage.large : '',
    pop: m.popularity || 0, fmt: m.format || '', status: m.status || '', sy };
}
function merge(db, r, st) {
  const o = db.get(r.id);
  db.set(r.id, { ...(o || {}), ...r, mal: o && o.mal, mal_at: o && o.mal_at, imdb: o && o.imdb, imdb_id: o && o.imdb_id });
  o ? st.updated++ : st.added++;
}

async function pull(db, mode, top, st) {
  const jobs = mode === 'full' ? [{ sort: ['POPULARITY_DESC'], pages: Math.min(100, Math.ceil(top / 50)) }]
    : [{ status: 'RELEASING', sort: ['POPULARITY_DESC'], pages: 2 }, { sort: ['ID_DESC'], pages: 2 }, { status: 'NOT_YET_RELEASED', sort: ['POPULARITY_DESC'], pages: 1 }];
  for (const job of jobs) for (let page = 1; page <= job.pages; page++) {
    const d = await gql({ page, perPage: 50, sort: job.sort, status: job.status || null });
    for (const m of d.Page.media) { const r = mapMedia(m); if (r) merge(db, r, st); }
    if (!d.Page.pageInfo.hasNextPage) break;
  }
}
async function refreshMal(db, budget, st) {
  const list = [...db.values()].filter(r => r.mal_id).sort((a, b) =>
    !a.mal_at && !b.mal_at ? b.pop - a.pop : !a.mal_at ? -1 : !b.mal_at ? 1 : a.mal_at < b.mal_at ? -1 : 1).slice(0, budget);
  let fails = 0, n = 0;
  for (const r of list) {
    try {
      const s = await jikanScore(r.mal_id);
      if (s) r.mal = s;
      r.mal_at = new Date().toISOString(); st.mal++; fails = 0;
      if (++n % 50 === 0) L.saveAll(db);
    } catch (e) { st.errors++; console.error('Jikan', r.mal_id, e.message); if (++fails >= 5) break; }
  }
}

async function lines(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20 * 60e3) });
  if (!res.ok) throw new Error('IMDb ' + res.status + ' ' + url);
  return readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
}
const OK_TYPES = new Set(['tvSeries', 'tvMiniSeries', 'tvMovie', 'movie', 'video', 'tvSpecial', 'tvShort', 'short']);
const SHORT_TYPES = ['video', 'tvSpecial', 'tvMovie', 'short', 'tvShort'];
const TYPES = { MOVIE: ['movie', 'tvMovie'], OVA: SHORT_TYPES, SPECIAL: SHORT_TYPES, MUSIC: SHORT_TYPES };
async function imdbPhase(db, st) {
  const mark = path.join(L.DATA, 'imdb_at.txt');
  if (!process.env.FORCE_IMDB && fs.existsSync(mark) && Date.now() - Date.parse(fs.readFileSync(mark, 'utf8')) < 6 * 864e5) { st.imdb = 'skipped'; return; }
  const ratings = new Map();
  let first = true;
  for await (const line of await lines(IMDB + '/title.ratings.tsv.gz')) {
    if (first) { first = false; continue; }
    const p = line.split('\t'); ratings.set(p[0], [+p[1], +p[2]]);
  }
  const titles = new Map();
  first = true;
  for await (const line of await lines(IMDB + '/title.basics.tsv.gz')) {
    if (first) { first = false; continue; }
    const p = line.split('\t'); // tconst type primary original isAdult start end runtime genres
    if (p[4] === '1' || !OK_TYPES.has(p[1]) || !/Animation/.test(p[8] || '')) continue;
    const y = +p[5], rt = ratings.get(p[0]);
    if (!y || !rt) continue;
    const ent = { t: p[0], type: p[1], y, r: rt[0], v: rt[1] };
    for (const k of new Set([L.norm(p[2]), L.norm(p[3])])) { if (!k) continue; if (!titles.has(k)) titles.set(k, []); titles.get(k).push(ent); }
  }
  let n = 0;
  for (const r of db.values()) {
    if (!r.sy) continue;
    const ok = TYPES[r.fmt] || ['tvSeries', 'tvMiniSeries', 'tvShort'];
    let best = null;
    for (const k of new Set([r.en, r.ro, r.ja].map(L.norm).filter(Boolean)))
      for (const c of titles.get(k) || []) if (c.y === r.sy && ok.includes(c.type) && (!best || c.v > best.v)) best = c;
    if (best) { r.imdb = best.r; r.imdb_id = best.t; n++; }
  }
  fs.writeFileSync(mark, new Date().toISOString());
  st.imdb = n;
}

(async () => {
  fs.mkdirSync(L.DATA, { recursive: true });
  const db = L.loadAll();
  let mode = arg('mode', 'auto');
  const top = +arg('top', 2000) || 2000;
  if (mode === 'auto') mode = db.size < 50 ? 'full' : 'daily';
  const st = { mode, at: new Date().toISOString(), added: 0, updated: 0, mal: 0, errors: 0 };
  for (const [name, fn] of [['AniList', () => pull(db, mode, top, st)], ['MAL', () => refreshMal(db, +process.env.MAL_BUDGET || (mode === 'full' ? 500 : 400), st)], ['IMDb', () => imdbPhase(db, st)]]) {
    try { await fn(); } catch (e) { st.errors++; st['error_' + name] = e.message; console.error(name, 'ناموفق:', e.message); }
    L.saveAll(db);
  }
  fs.writeFileSync(path.join(L.DATA, 'last_sync.json'), JSON.stringify(st, null, 1) + '\n');
  console.log(JSON.stringify(st));
  process.exit(db.size ? 0 : 1);
})();
