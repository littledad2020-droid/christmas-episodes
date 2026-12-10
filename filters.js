/* ======================================================================
   filters.js - the Filters panel, and deciding which titles are shown
   ----------------------------------------------------------------------
   Each group below is one question. Inside a group any ticked answer is
   enough (Movies OR Shorts); between groups all must fit (Movies AND 1980s).
   A group with nothing ticked doesn't filter at all.
   To add a filter: add a group here. The panel, counts and labels follow.
   page.js calls matching() for the titles to draw and drawFilters() after.
   ====================================================================== */
const decade = x => +x.aired.slice(0, 4) < 1970 ? 'Before 1970' : `${x.aired.slice(0, 3)}0s`;
const has = (...names) => x => names.some(n => x.genres.includes(n));
const GROUPS = [   // one: only one answer at a time. options: [label, test]
  { id: 'place', name: 'Your ranking', one: true, options: [25, 50, 100].map(n => [`Top ${n}`, x => x.place <= n]) },
  { id: 'type', name: 'Type', options: [['TV episodes', x => !x.movie], ['Movies', x => x.kind === 'Movie' && x.movie], ['TV specials', x => x.movie && x.kind === 'TV special'], ['Shorts', x => x.movie && x.kind === 'Short']] },
  { id: 'look', name: 'Look', genres: true, options: [['Cartoons', has('Animation')], ['Live action', x => !has('Animation')(x)]] },
  { id: 'length', name: 'Length', options: [['Under 20 min', x => x.mins && x.mins < 20], ['20 to 30 min', x => x.mins >= 20 && x.mins <= 30], ['31 to 60 min', x => x.mins > 30 && x.mins <= 60], ['Over an hour', x => x.mins > 60]] },
  { id: 'rating', name: 'IMDb rating', one: true, options: [7, 8, 9].map(n => [`${n} and up`, x => x.rating >= n]) },
  { id: 'decade', name: 'Decade', options: ['Before 1970', '1970s', '1980s', '1990s', '2000s', '2010s', '2020s'].map(d => [d, x => decade(x) === d]) },
  { id: 'genre', name: 'Genre', genres: true, options: [['Comedy', has('Comedy')], ['Sketch', has('Sketch')], ['Family', has('Family')], ['Drama', has('Drama')], ['Adventure', has('Adventure')],
    ['Fantasy and sci-fi', has('Fantasy', 'Sci-Fi')], ['Action and crime', has('Action', 'Crime')], ['Horror and thriller', has('Horror', 'Thriller', 'Mystery')], ['Music', has('Music', 'Musical')], ['Romance', has('Romance')]] }
];
const picked = Object.fromEntries([...GROUPS.map(g => g.id), 'shows'].map(id => [id, new Set()]));   // what is ticked, per group
let except = false;   // shows: false = only the ticked ones, true = everything except them

/* ---------- Which titles fit ---------- */
const fitsShow = x => !picked.shows.size || picked.shows.has(x.show) !== except;
const fitsGroup = (g, x) => !picked[g.id].size || g.options.some(([label, test]) => picked[g.id].has(label) && test(x));
function matching(skip) {              // skip: leave one group out, used for the counts beside its answers
  const q = $('q').value.trim().toLowerCase(), hide = $('hide').checked;
  return eps.filter(x => (!q || `${x.title} ${x.show} ${x.about}`.toLowerCase().includes(q)) && !(hide && seen.has(x.id))
    && (skip === 'shows' || fitsShow(x)) && GROUPS.every(g => g.id === skip || fitsGroup(g, x)));
}
function clearFilters() {
  Object.values(picked).forEach(s => s.clear()); except = false;
  $('q').value = ''; $('hide').checked = false; $('findshow').value = ''; drawWall();
}

/* ---------- Drawing the panel, the button and the labels above the list ---------- */
const chip = (group, value, label, count, on, one) => `<label class="chip${count || on ? '' : ' zero'}"><input type="checkbox" data-g="${group}" data-v="${esc(value)}"${one ? ' data-one' : ''}${on ? ' checked' : ''}><span>${esc(label)} <small>${count}</small></span></label>`;
function drawFilters() {
  const total = matching().length, active = [];
  for (const g of GROUPS) for (const v of picked[g.id]) active.push([g.id, v, g.id === 'rating' ? `Rated ${v}` : v]);
  for (const v of picked.shows) active.push(['shows', v, except ? `Not ${v}` : v]);
  // the button, and one removable label per active filter
  $('openfilters').classList.toggle('on', active.length > 0);
  $('filtercount').textContent = active.length || ''; $('filtercount').hidden = !active.length;
  $('active').hidden = !active.length;
  $('active').innerHTML = !active.length ? '' : `<b>${total} of ${eps.length}</b>` + active.map(([g, v, label]) => `<button type="button" class="tag" data-g="${g}" data-v="${esc(v)}" aria-label="Remove filter: ${esc(label)}">${esc(label)}<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg></button>`).join('') + '<button type="button" class="tag plain" data-g="all">Clear all</button>';
  $('donefilters').textContent = total === 1 ? 'Show 1 title' : `Show ${total} titles`;
  if (!$('filters').open) return;      // the rest is only needed while the panel is open
  const focus = document.activeElement?.dataset, known = eps.some(x => x.genres.length);
  $('groups').innerHTML = GROUPS.filter(g => known || !g.genres).map(g => {
    const pool = matching(g.id);
    return `<fieldset><legend>${g.name}</legend><div class="chips">${g.options.map(([label, test]) => chip(g.id, label, label, pool.filter(test).length, picked[g.id].has(label), g.one)).join('')}</div></fieldset>`;
  }).join('');
  const find = $('findshow').value.trim().toLowerCase(), pool = matching('shows'), count = new Map();
  for (const x of pool) count.set(x.show, (count.get(x.show) || 0) + 1);
  const shows = [...new Set(eps.map(x => x.show).filter(Boolean))].sort((a, b) => a.localeCompare(b)).filter(s => !find || s.toLowerCase().includes(find));
  $('showlist').innerHTML = shows.map(s => chip('shows', s, s, count.get(s) || 0, picked.shows.has(s))).join('') || '<p class="fine">No show by that name on the list.</p>';
  document.querySelector(`[name=showmode][value="${except ? 'except' : 'only'}"]`).checked = true;
  // everything above was just rebuilt, so put the keyboard focus back where it was
  if (focus?.v) [...$('filters').querySelectorAll('input')].find(i => i.dataset.g === focus.g && i.dataset.v === focus.v)?.focus({ preventScroll: true });
}

/* ---------- Controls ---------- */
$('openfilters').addEventListener('click', () => { $('filters').showModal(); drawFilters(); $('filterbody').scrollTop = 0 });
$('filters').addEventListener('change', e => {
  const { g, v, one } = e.target.dataset;
  if (e.target.name === 'showmode') except = e.target.value === 'except';
  else if (g) {
    if (one !== undefined) picked[g].clear();
    e.target.checked ? picked[g].add(v) : picked[g].delete(v);
  } else return;
  drawWall();
});
$('findshow').addEventListener('input', drawFilters);
$('active').addEventListener('click', e => {
  const b = e.target.closest('.tag'); if (!b) return;
  if (b.dataset.g === 'all') clearFilters(); else { picked[b.dataset.g].delete(b.dataset.v); drawWall() }
  ($('active').querySelector('.tag') || $('openfilters')).focus({ preventScroll: true });
});
$('resetfilters').addEventListener('click', clearFilters);
for (const id of ['donefilters', 'closefilters']) $(id).addEventListener('click', () => $('filters').close());
$('filters').addEventListener('click', e => { if (e.target === $('filters')) $('filters').close() });   // a click outside the panel
