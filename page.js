/* ======================================================================
   page.js - draws the page and handles the controls
   Uses the list kept by shared.js ("table"). Nothing here talks to GitHub.
   ====================================================================== */
let app = load('app', 'stremio');        // which app links open in (per device)
let shots = load('shots', true);         // screenshots on or off (per device)
let nuvioReady = load('nuvio', false);   // has this page been added to Nuvio as an add-on? (per device)
let info = new Map();                     // id -> { Aired, Rating, Votes, Runtime, Genres }, from the two facts files
let eps = [], seen = new Set(), pick = null, undoOp = null, toastTimer = 0;

/* ---------- List row -> episode ---------- */
const isId = v => /^tt\d+$/.test(v || '');
function toEpisode(r, i) {
  const own = r.StremioSeason && r.StremioEpisode;   // use Stremio's numbers as a pair
  const type = r['Title Type'] || '', more = info.get(r.Const) || {};
  return {
    aired: more.Aired || r.Year || '', rating: +more.Rating || 0, votes: +more.Votes || 0, mins: +more.Runtime || 0,
    id: r.Const, rank: +r.Position || i + 1, title: r.Title || r.Const, show: r.Show || '', year: r.Year || '', about: r.Description || '',
    showId: r.ShowConst, s: own ? r.StremioSeason : r.Season, e: own ? r.StremioEpisode : r.Episode,
    genres: ((info.get(r.ShowConst || r.Const) || {}).Genres || '').split('|').filter(Boolean),   // a show's genres count for all its episodes
    image: r.Image || '', movie: /movie/i.test(type), kind: /tv/i.test(type) ? 'TV special' : /short/i.test(type) ? 'Short' : 'Movie'
  };
}

/* ---------- Ratings, air dates, runtimes and genres ----------
   Two files sit beside this page, both a snapshot of IMDb's public data files:
     ratings.csv     Const, Aired, Rating, Votes, Runtime in minutes
     more-facts.csv  the same plus Genres (split by |). It holds the genres of each show
                     and film, and everything about titles added later.
   Anything missing still works; it just shows less and sorts last. */
async function loadInfo() {
  const read = name => fetch(name, { cache: 'no-cache' }).then(r => r.ok ? r.text() : '').catch(() => '');
  const all = new Map();
  for (const text of await Promise.all(['ratings.csv', 'more-facts.csv'].map(read))) {
    if (!text) continue;
    for (const x of parseCSV(text).rows) {
      const filled = Object.fromEntries(Object.entries(x).filter(([, v]) => v));   // a blank never overwrites a known value
      all.set(x.Const, { ...all.get(x.Const), ...filled });
    }
  }
  info = all; if (table.rows.length) render();
}
function dateOf(x) {                      // "Dec 9, 2010", or just the year if that's all we know
  const [y, m, d] = x.aired.split('-').map(Number); if (!d) return x.aired;
  const day = new Date(y, m - 1, d);      // built from parts so the time zone can't shift it
  return (day > new Date() ? 'Airs ' : '') + day.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
}
const length = x => !x.mins ? '' : x.mins < 60 ? `${x.mins} min` : `${Math.floor(x.mins / 60)} h${x.mins % 60 ? ` ${x.mins % 60} min` : ''}`;   // 97 -> "1 h 37 min"

/* ---------- Links ----------
   Stremio: stremio:///detail/series/SHOW/SHOW:SEASON:EPISODE  (exact episode)
   Nuvio:   nuvio://meta?type=series&id=SHOW                   (opens the show at S1 E1)
            nuvio://meta?type=series&id=xmas-SHOW-SEASON-EPISODE  (exact episode)
            Nuvio links can't name an episode, so this site doubles as a small Nuvio
            add-on. manifest.json introduces it, and meta/series/xmas-....json
            describes a "show" holding only that one episode. Every episode in
            episodes.csv needs its own file there, or the link won't open.
   Anything without a usable show id falls back to its IMDb page. */
function link(x) {
  const type = x.movie ? 'movie' : 'series', main = x.movie ? x.id : x.showId;
  const ok = isId(main) && (x.movie || (/^\d+$/.test(x.s) && /^\d+$/.test(x.e)));
  if (app === 'nuvio' && isId(main)) return `nuvio://meta?type=${type}&id=${nuvioReady && ok && !x.movie ? `xmas-${main}-${x.s}-${x.e}` : main}`;
  if (!ok) return 'https://www.imdb.com/title/' + encodeURIComponent(x.id) + '/';
  const video = x.movie ? main : `${main}:${x.s}:${x.e}`;
  return app === 'web'
    ? `https://web.stremio.com/#/detail/${type}/${main}/${encodeURIComponent(video)}`
    : `stremio:///detail/${type}/${main}/${video}`;
}
// https links open a new tab; app links must not, or they leave an empty tab behind
const attrs = x => { const h = link(x); return `href="${esc(h)}"` + (h.startsWith('https') ? ' target="_blank" rel="noopener"' : '') };
const where = x => x.movie ? x.kind : x.s === '0' ? `Special ${x.e}` : x.s ? `S${x.s} E${x.e}` : 'Episode';

/* ---------- Screenshots ----------
   Loaded live from the image server Stremio itself uses (metahub.space).
   If one is missing, the present simply stays wrapped. */
function still(x, size) {        // size: w780 for cards, w1280 for the big picture at the top
  if (!shots) return '';
  const u = x.image || (x.movie ? isId(x.id) && `https://images.metahub.space/background/${size === 'w1280' ? 'big' : 'medium'}/${x.id}/img`
    : isId(x.showId) && /^\d+$/.test(x.s) && /^\d+$/.test(x.e) && `https://episodes.metahub.space/${x.showId}/${x.s}/${x.e}/${size}.jpg`);
  return u ? `<img src="${esc(u)}" alt="" ${size === 'w1280' ? '' : 'loading="lazy" '}decoding="async" referrerpolicy="no-referrer">` : '';
}
// load/error don't bubble, so listen in the capture phase for all pictures at once
document.addEventListener('load', e => { if (e.target.matches?.('.paper img')) e.target.parentNode.classList.add('open') }, true);
document.addEventListener('error', e => { if (e.target.matches?.('.paper img')) e.target.remove() }, true);

/* ---------- Wrapping paper: shown when there's no screenshot. Each show always gets the same one ---------- */
const COLOURS = [ // paper, motif, ribbon
  ['#b3202e','#f7d9c9','#f4c14e'], ['#a9d3e8','#ffffff','#c8273a'], ['#eab33c','#8a2a1c','#1c5e4a'], ['#f2a7b5','#b3202e','#fff3e0'],
  ['#1f7a7a','#cdeee0','#f26d5b'], ['#f6ead2','#c8273a','#1f6b4e'], ['#2c4684','#f3d27a','#f6ead2'], ['#e2582f','#ffe3b8','#19594a']];
const flake = (x, y) => `<g transform="translate(${x} ${y})" stroke="M" stroke-width="2.4" stroke-linecap="round">${[0,60,120].map(a => `<path transform="rotate(${a})" d="M0-10V10M-3.5-8 0-5 3.5-8M-3.5 8 0 5 3.5 8" fill="none"/>`).join('')}</g>`;
const tree = (x, y) => `<path fill="M" d="M${x} ${y-12}l8 10h-4l6 8h-8v5h-4v-5h-8l6-8h-4z"/>`;
const PATTERNS = [ // 56x56 repeating tiles; M = motif colour
  tree(14,15) + tree(42,43), flake(14,14) + flake(42,42), '<path stroke="M" stroke-width="9" d="M-14 14 14-14M-14 70 70-14M42 70 70 42"/>',
  '<g fill="M"><circle cx="14" cy="14" r="6"/><circle cx="42" cy="42" r="6"/><circle cx="42" cy="14" r="2.5"/><circle cx="14" cy="42" r="2.5"/></g>'];
const look = new Map();   // show name -> {css background, ribbon colour}
function paperFor(x) {
  const name = x.show || x.title;
  if (!look.has(name)) {
    let n = 7; for (const c of name) n = (n * 31 + c.charCodeAt(0)) % 9973;   // the name decides, so every device matches
    const [p, m, r] = COLOURS[n % 8];
    const tile = PATTERNS[(n >> 3) % 4].replace(/"M"/g, `"${m}"`);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56"><path fill="${p}" d="M0 0h56v56H0z"/>${tile}</svg>`;
    look.set(name, { bg: `url('data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}')`, r });
  }
  return look.get(name);
}
function paper(x, size = 'w780') { // paper + ribbon + bow; the tall cross lines run past the edges so any box size works
  const { bg, r } = paperFor(x);
  return `<div class="paper" style="background-image:${esc(bg)}"><svg viewBox="-100 -60 200 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path d="M-9-400H9V400H-9zM-600-9H600V9H-600z" fill="${r}"/><path d="M5-400h4V400H5zM-600 5H600v4H-600z" opacity=".16"/>
    <path d="M-4 4-26 40l11-2 6 9L6 6zM4 4l22 36-11-2-6 9L-6 6z" fill="${r}"/><path d="M-4 4-26 40l11-2 6 9L6 6zM4 4l22 36-11-2-6 9L-6 6z" opacity=".2"/>
    <path d="M0 0C-12-30-46-34-46-12S-18 10 0 0zM0 0C12-30 46-34 46-12S18 10 0 0z" fill="${r}"/>
    <path d="M0 0C-14-15-34-21-35-11S-14 4 0 0zM0 0C14-15 34-21 35-11S14 4 0 0z" opacity=".24"/>
    <rect x="-9" y="-10" width="18" height="18" rx="6" fill="${r}"/><rect x="-9" y="-10" width="18" height="18" rx="6" opacity=".1"/></svg>${still(x, size)}</div>`;
}

/* ---------- String of lights: one bulb per episode, dark once it's seen ---------- */
function drawLights() {
  const s = $('lights'), W = s.clientWidth, H = s.clientHeight, n = eps.length || 100;
  const rows = W < 760 ? 2 : 1, per = Math.ceil(n / rows), C = ['#f26d5b','#f4c14e','#8fd3f0','#f2a7b5','#9fe0b8'];
  let o = '';
  for (let k = 0; k < rows; k++) {
    const swags = Math.max(2, Math.round(W / 260)), depth = H * (rows > 1 ? .26 : .5), y0 = 6 + k * H * .42;
    const y = x => y0 + depth * Math.sin(Math.PI * ((x / W * swags + k * .5) % 1));
    o += `<path fill="none" stroke="#3f7565" stroke-width="2" d="M${Array.from({ length: 121 }, (_, i) => { const x = i * W / 120; return `${x.toFixed(1)} ${y(x).toFixed(1)}` }).join('L')}"/>`;
    for (let i = 0; i < per && k * per + i < n; i++) {
      const j = k * per + i, x = (i + .5) * W / per, off = eps[j] && seen.has(eps[j].id), c = C[j % 5], cy = y(x) + 8;
      o += (off ? '' : `<circle cx="${x}" cy="${cy}" r="9" fill="${c}" opacity=".2"/>`) + `<ellipse cx="${x}" cy="${cy}" rx="3" ry="4.6" fill="${off ? '#2f5c50' : c}"/>`;
    }
  }
  s.innerHTML = o;
}

/* ---------- Random episode at the top, preferring episodes you haven't seen ---------- */
function newPick() {
  const shown = matching(), from = shown.length ? shown : eps;   // respects the filters, so "Try another" can stay within, say, movies
  const fresh = from.filter(x => !seen.has(x.id) && x.id !== pick?.id), pool = fresh.length ? fresh : from;
  pick = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null; drawPick();
}
function drawPick() {
  $('pick').hidden = !pick;
  if (!pick) return;
  $('pick').innerHTML = `${paper(pick, 'w1280')}<div class="wrap over"><span class="lab">Random ${pick.movie ? pick.kind.replace(/^[MS]/, c => c.toLowerCase()) : 'episode'}</span><h2>${esc(pick.title)}</h2>
    <p class="meta">${esc([pick.show, where(pick), dateOf(pick), length(pick), pick.rating && `★ ${pick.rating.toFixed(1)} on IMDb`].filter(Boolean).join(' · '))}</p>${pick.about ? `<p class="about">${esc(pick.about)}</p>` : ''}
    <div class="row"><a class="btn" ${attrs(pick)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3l12 7-12 7z"/></svg>Watch</a><button class="btn ghost" id="again" type="button">Try another</button></div></div>`;
}

/* ---------- The wall ---------- */
const SITE = location.host + location.pathname.replace(/[^/]*$/, '');   // e.g. name.github.io/christmas-episodes/
function drawHint() {
  const button = (act, text) => `<button class="small" type="button" data-nuvio="${act}">${text}</button>`;
  $('hint').innerHTML = !eps.length ? '' : app === 'stremio' ? 'Episodes open in the Stremio app.' : app === 'web' ? 'Episodes open in Stremio Web, in a new tab.'
    : nuvioReady ? `Episodes open in Nuvio, using the add-on from this page. ${button('add', 'Add it again')} ${button('off', 'Open shows instead')}`
    : `To open exact episodes, Nuvio needs this page's add-on once. ${button('add', 'Add to Nuvio')} ${button('on', 'Already added')}`;
}
$('hint').addEventListener('click', e => {
  const act = e.target.dataset.nuvio; if (!act) return;
  if (act === 'add') location.href = `nuvio://${SITE}manifest.json`;   // Nuvio asks before adding anything
  nuvioReady = act !== 'off'; save('nuvio', nuvioReady); drawWall(); drawPick();
});
function drawWall() {
  const list = matching(), sort = $('sort').value;   // matching() lives in filters.js
  const order = (a, b) => a.rank - b.rank;   // the list's own order, also used to settle ties
  const by = { rank: order,
    rating: (a, b) => b.rating - a.rating || b.votes - a.votes || order(a, b),
    votes: (a, b) => b.votes - a.votes || order(a, b),
    short: (a, b) => (a.mins || 9999) - (b.mins || 9999) || order(a, b),   // unknown runtimes go last both ways
    long: (a, b) => b.mins - a.mins || order(a, b),
    old: (a, b) => a.aired.localeCompare(b.aired) || order(a, b),
    new: (a, b) => b.aired.localeCompare(a.aired) || order(a, b),
    show: (a, b) => (a.show || a.title).localeCompare(b.show || b.title) || a.aired.localeCompare(b.aired) || order(a, b),
    title: (a, b) => a.title.localeCompare(b.title) };
  $('wall').innerHTML = list.sort(by[sort]).map(x => { const d = seen.has(x.id); return `<li class="gift${d ? ' done' : ''}">
    <a ${attrs(x)}>${paper(x)}<h3>${esc(x.title)}</h3>
    <p class="meta">${esc([x.show, where(x), dateOf(x), length(x)].filter(Boolean).join(' · '))}</p>${x.about ? `<p class="about">${esc(x.about)}</p>` : ''}</a>${x.rating ? `<span class="n" title="IMDb rating from ${x.votes.toLocaleString()} votes">★ ${x.rating.toFixed(1)}</span>` : ''}
    <button class="seen" type="button" data-id="${esc(x.id)}" aria-pressed="${d}" aria-label="Seen: ${esc(x.title)}" title="Mark as seen"><i><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 11l5 5L17 5"/></svg></i></button>
    <button class="del" type="button" data-id="${esc(x.id)}" aria-label="Remove: ${esc(x.title)}" title="Remove from the list"><i><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16"/></svg></i></button></li>` }).join('');
  $('none').hidden = list.length > 0 || !eps.length;
  drawHint(); drawFilters();
}

/* ---------- Redraw everything from the list ---------- */
function render() {
  eps = table.rows.filter(r => !oldRemoved.has(r.Const)).map(toEpisode);
  [...eps].sort((a, b) => a.rank - b.rank).forEach((x, i) => { x.place = i + 1 });   // 1, 2, 3... even if numbers are missing in the file
  const ticked = table.rows.filter(r => /^yes$/i.test(r.Seen || '')).map(r => r.Const);
  seen = new Set([...ticked, ...oldSeen]);
  const left = eps.filter(x => !seen.has(x.id)).length;
  $('head').textContent = `${eps.length} Christmas episodes and movies`;
  $('count').textContent = !eps.length ? 'The list is empty.'
    : left === eps.length ? `${left} to watch` : left ? `${left} to watch, ${eps.length - left} seen` : 'All watched. Merry Christmas!';
  // Keep the same pick if it's still on the list
  pick = eps.find(x => x.id === pick?.id) || null;
  pick ? drawPick() : newPick();
  // Ticks and removals from before the list was shared: offer to move them over
  // (without a key, ticks simply stay in this browser, so there's nothing to offer)
  const gone = table.rows.filter(r => oldRemoved.has(r.Const)).length, marks = !key ? 0 : eps.filter(x => oldSeen.has(x.id) && !ticked.includes(x.id)).length;
  $('old').hidden = !gone && !marks;
  $('oldtext').textContent = `From before the list was shared, this browser has ${[gone && `${gone} removed`, marks && `${marks} ticked as seen`].filter(Boolean).join(' and ')}. Other devices don't have that yet.`;
  drawWall(); drawLights();
}

/* ---------- Controls ---------- */
(document.querySelector(`[name=app][value="${app}"]`) || document.querySelector('[name=app]')).checked = true;
app = document.querySelector('[name=app]:checked').value;
document.querySelectorAll('[name=app]').forEach(r => r.addEventListener('change', () => { app = r.value; save('app', app); drawWall(); drawPick() }));
const setShots = on => { shots = on; document.body.classList.toggle('shots', on) };
$('shots').checked = shots; setShots(shots);
$('shots').addEventListener('change', e => { setShots(e.target.checked); save('shots', shots); drawWall(); drawPick() });
$('sort').value = load('sort', 'rank'); if ($('sort').selectedIndex < 0) $('sort').value = 'rank';   // remembered per device
$('sort').addEventListener('change', e => save('sort', e.target.value));
for (const id of ['q', 'sort', 'hide']) $(id).addEventListener('input', drawWall);
$('clear').addEventListener('click', clearFilters);
$('again2').addEventListener('click', () => { $('fail').hidden = true; refresh() });
$('pick').addEventListener('click', e => { if (e.target.id === 'again') { newPick(); $('again').focus() } });
$('edit').addEventListener('change', e => {
  const on = e.target.checked;
  if (!on) return document.body.classList.remove('editing');
  needKey(() => { $('edit').checked = true; document.body.classList.add('editing') }, () => { $('edit').checked = false });
});

/* ---------- Ticking and removing ---------- */
$('wall').addEventListener('click', e => {
  const tick = e.target.closest('.seen'), del = e.target.closest('.del'), id = (tick || del)?.dataset.id;
  if (tick) {
    const on = !seen.has(id);
    const shared = /^yes$/i.test(table.rows.find(r => r.Const === id)?.Seen || '');
    if (!key && !shared) { on ? oldSeen.add(id) : oldSeen.delete(id); save('seen', [...oldSeen]); render() }   // no key: tick for this browser only
    else needKey(() => { if (oldSeen.delete(id)) save('seen', [...oldSeen]); change({ do: 'seen', id, on }) });
    [...document.querySelectorAll('.seen')].find(b => b.dataset.id === id)?.focus({ preventScroll: true });
  }
  if (del) {
    const i = [...document.querySelectorAll('.del')].indexOf(del), row = table.rows.find(r => r.Const === id);
    undoOp = { do: 'add', row: { ...row } };
    change({ do: 'remove', id });
    $('toasttext').textContent = `Removed ${row.Title}`; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true }, 8000);
    const rest = document.querySelectorAll('.del'); rest[Math.min(i, rest.length - 1)]?.focus({ preventScroll: true });
  }
});
$('undo').addEventListener('click', () => { $('toast').hidden = true; change(undoOp) });

/* ---------- Moving this browser's old ticks and removals to the shared list ---------- */
const dropOld = () => { oldSeen = new Set(); oldRemoved = new Set(); save('seen', []); save('removed', []) };
$('oldsave').addEventListener('click', () => needKey(() => {
  const list = [...[...oldRemoved].map(id => ({ do: 'remove', id })), ...[...oldSeen].map(id => ({ do: 'seen', id, on: true }))]
    .filter(op => table.rows.some(r => r.Const === op.id));
  dropOld(); list.length ? change(...list) : render();
}));
$('olddrop').addEventListener('click', () => { dropOld(); render() });

/* ---------- Start, and stay up to date ---------- */
const lightsObserver = new ResizeObserver(drawLights); lightsObserver.observe($('lights'));
showLock(); refresh(); loadInfo();
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' ? refresh() : flush());
window.addEventListener('online', refresh);
setInterval(() => { if (document.visibilityState === 'visible') refresh() }, 180000);   // every 3 minutes
