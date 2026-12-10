/* ======================================================================
   add.js - the "Add episodes" window
   ----------------------------------------------------------------------
   Searches Stremio's own catalogue (Cinemeta), so the season and episode
   numbers always match what Stremio expects.
   ====================================================================== */
{
const CATALOGUE = 'https://v3-cinemeta.strem.io';
const FESTIVE = /christmas|x-?mas|santa|festivus|holiday|hanukkah|chanukah|noel|yule|nativity|reindeer|mistletoe|sleigh/i;
let turn = 0, timer = 0;         // "turn" makes slow answers to old searches get ignored
let show = null, found = [];     // the opened show, and the list rows its buttons refer to

const getJSON = async url => { const r = await fetch(url); if (!r.ok) throw Error(r.status); return r.json() };
const kind = () => document.querySelector('[name=kind]:checked').value;      // 'series' or 'movie'
const onList = row => table.rows.find(r => same(r, row) && !oldRemoved.has(r.Const));
const note = text => { $('addnote').textContent = text };

/* ---------- Step 1: find a show or film ---------- */
async function search() {
  const q = $('addq').value.trim(), mine = ++turn;
  show = null; $('addback').hidden = true; $('addlist').innerHTML = '';
  if (q.length < 2) return note(kind() === 'series' ? 'Type the name of a show, then choose its episodes.' : 'Type the name of a film.');
  note('Searching…');
  try {
    const metas = (await getJSON(`${CATALOGUE}/catalog/${kind()}/top/search=${encodeURIComponent(q)}.json`)).metas || [];
    if (mine !== turn) return;
    const hits = metas.filter(m => /^tt\d+$/.test(m.id)).slice(0, 12);
    note(hits.length ? '' : 'Nothing found. Check the spelling, or try fewer words.');
    if (kind() === 'series') {
      $('addlist').innerHTML = hits.map(m => `<li><button type="button" class="hit" data-open="${esc(m.id)}">${poster(m)}<span><b>${esc(m.name)}</b><br>${esc(m.releaseInfo || '')}</span></button></li>`).join('');
    } else {
      found = hits.map(m => ({ Position: '', Const: m.id, Title: m.name, Show: '', Year: String(m.releaseInfo || '').slice(0, 4), 'Title Type': 'Movie' }));
      $('addlist').innerHTML = hits.map((m, i) => `<li class="hit">${poster(m)}<span><b>${esc(m.name)}</b><br>${esc(m.releaseInfo || '')}</span>${button(i)}</li>`).join('');
    }
  } catch { if (mine === turn) note("Stremio's catalogue didn't answer. Try again in a moment.") }
}
const poster = m => `<img src="https://images.metahub.space/poster/small/${esc(m.id)}/img" alt="" width="40" height="58" loading="lazy">`;

/* ---------- Step 2: choose episodes ---------- */
async function open(id) {
  const mine = ++turn; $('addlist').innerHTML = ''; note('Getting the episodes…');
  try {
    show = (await getJSON(`${CATALOGUE}/meta/series/${id}.json`)).meta;
    if (mine !== turn) return;
    // Keep the name already used on the list, e.g. "The Office (US)"
    const name = table.rows.find(r => r.ShowConst === id)?.Show || show.name;
    found = (show.videos || []).filter(v => v.season != null && (v.episode ?? v.number) != null).map(v => {
      const s = String(v.season), e = String(v.episode ?? v.number), title = v.name || v.title || `Episode ${e}`;
      return { Position: '', Const: `${id}:${s}:${e}`, Title: title, Show: name, Year: (v.released || '').slice(0, 4), 'Title Type': 'TV Episode',
        ShowConst: id, Season: s, Episode: e, StremioSeason: s, StremioEpisode: e, december: (v.released || '').slice(5, 7) === '12' };
    });
    $('addback').hidden = false; listEpisodes(name);
  } catch { if (mine === turn) note("Couldn't get the episodes. Try again in a moment.") }
}
function listEpisodes(name) {
  if (!found.length) return note(`Stremio has no episode list for ${name}.`);
  const line = (r, i) => `<li class="ep"><span><b>${esc(r.Title)}</b><br>${r.Season === '0' ? `Special ${esc(r.Episode)}` : `S${esc(r.Season)} E${esc(r.Episode)}`}${r.Year ? ', ' + esc(r.Year) : ''}</span>${button(i)}</li>`;
  const all = found.map((r, i) => [r, i]);
  const likely = [...all.filter(([r]) => FESTIVE.test(r.Title)), ...all.filter(([r]) => r.december && !FESTIVE.test(r.Title))];
  const seasons = [...new Set(found.map(r => r.Season))].sort((a, b) => (+a || 1e9) - (+b || 1e9));   // specials last
  note(likely.length ? `${name}: the first group has a festive title or first aired in December, so check before adding.` : `${name}: no obvious Christmas episodes, so here is every season.`);
  $('addlist').innerHTML = (likely.length ? `<li class="grp">Might be Christmas episodes</li>${likely.map(([r, i]) => line(r, i)).join('')}` : '')
    + seasons.map(s => `<li><details><summary>${s === '0' ? 'Specials' : 'Season ' + esc(s)}</summary><ul>${all.filter(([r]) => r.Season === s).map(([r, i]) => line(r, i)).join('')}</ul></details></li>`).join('');
}

/* ---------- Add / remove buttons ---------- */
const button = i => `<button type="button" class="pickep" data-i="${i}" aria-pressed="${!!onList(found[i])}">${onList(found[i]) ? 'On the list' : 'Add'}</button>`;
function refreshButtons() {
  document.querySelectorAll('.pickep').forEach(b => { const on = !!onList(found[b.dataset.i]); b.setAttribute('aria-pressed', on); b.textContent = on ? 'On the list' : 'Add' });
}
$('addlist').addEventListener('click', e => {
  const hit = e.target.closest('[data-open]'); if (hit) return open(hit.dataset.open);
  const b = e.target.closest('.pickep'); if (!b) return;
  const { december, ...row } = found[b.dataset.i], there = onList(row);
  if (there) change({ do: 'remove', id: there.Const });
  else {
    const hidden = table.rows.find(r => same(r, row));        // on the shared list, but hidden in this browser from before
    if (hidden) { oldRemoved.delete(hidden.Const); save('removed', [...oldRemoved]); render() } else change({ do: 'add', row });
  }
  refreshButtons();
});

/* ---------- Opening, closing, typing ---------- */
$('add').addEventListener('click', () => needKey(() => { $('addbox').showModal(); search(); $('addq').select() }));
$('addclose').addEventListener('click', () => $('addbox').close());
$('addback').addEventListener('click', search);
$('addform').addEventListener('submit', e => { e.preventDefault(); clearTimeout(timer); search() });
$('addq').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 350) });
document.querySelectorAll('[name=kind]').forEach(r => r.addEventListener('change', search));
}
