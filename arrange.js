/* ======================================================================
   arrange.js - the Cards / List switch, and changing the order of the list
   ----------------------------------------------------------------------
   List view shows the same entries as page.js draws, only restyled
   (arrange.css) with two extras per row:
     - a number box: type a new place and press Enter
     - a grip: drag it, or focus it and use the up and down arrow keys
   A new order is saved as a "move" instruction (see applyOp in shared.js),
   so it reaches every device and merges with edits made elsewhere.
   Grips only show when the page is sorted by "List order", because in any
   other sorting the row's place on screen isn't its place in the list.
   ====================================================================== */
const wall = $('wall');
const inOrder = () => [...eps].sort((a, b) => a.rank - b.rank);   // everything, in list order

/* ---------- Cards or List (remembered per device) ---------- */
function setView(v) {
  document.body.classList.toggle('list', v === 'list');
  document.querySelector(`[name=view][value="${v}"]`).checked = true;
  save('view', v); dress();
}
document.querySelectorAll('[name=view]').forEach(r => r.addEventListener('change', () => setView(r.value)));

/* ---------- Add the number box and grip to each row ----------
   page.js rebuilds the rows on every change; the observer below then runs this again. */
function dress() {
  const list = document.body.classList.contains('list'), ranked = $('sort').value === 'rank';
  document.body.classList.toggle('ranked', ranked);
  $('how').hidden = !list || !eps.length;
  $('howtext').textContent = ranked ? 'Drag the dots to reorder, or type a new number and press Enter.' : 'Dragging works when the list is sorted by List order.';
  $('toranked').hidden = ranked;
  if (!list) return;
  const place = new Map(inOrder().map((x, i) => [x.id, i + 1]));
  for (const li of wall.children) {
    const id = li.querySelector('.seen')?.dataset.id; if (!id || li.querySelector('.grip')) continue;
    const name = esc(li.querySelector('h3').textContent);
    li.dataset.id = id;
    li.insertAdjacentHTML('afterbegin', `<button class="grip" type="button" aria-label="Move ${name}. Use the up and down arrow keys." title="Drag to reorder"><svg viewBox="0 0 12 20" aria-hidden="true"><path d="M3 4h.01M9 4h.01M3 10h.01M9 10h.01M3 16h.01M9 16h.01"/></svg></button>
      <input class="pos" inputmode="numeric" autocomplete="off" value="${place.get(id)}" aria-label="Place of ${name} in the list">`);
  }
}
new MutationObserver(dress).observe(wall, { childList: true });
$('toranked').addEventListener('click', () => { $('sort').value = 'rank'; save('sort', 'rank'); drawWall() });

/* ---------- Moving ---------- */
// Put entry "id" right before or after entry "to", and offer to undo it
function move(id, to, after) {
  const all = inOrder(), at = all.findIndex(x => x.id === id), rest = all.filter(x => x.id !== id);
  const goal = rest.findIndex(x => x.id === to) + (after ? 1 : 0);
  if (at < 0 || goal === at || !rest.some(x => x.id === to)) return false;   // nothing to do
  const back = at ? { do: 'move', id, to: rest[at - 1].id, after: true } : { do: 'move', id, to: rest[0].id, after: false };
  needKey(() => {                          // asks for the key first if this device can't edit yet
    undoOp = back;                         // the Undo button itself lives in page.js
    change({ do: 'move', id, to, after });
    $('toasttext').textContent = `${all[at].title} is now number ${goal + 1}`; $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true }, 6000);
  });
  return true;
}
const rowOf = id => [...wall.children].find(li => li.dataset.id === id);

// Typing a number
wall.addEventListener('focusin', e => { if (e.target.matches('.pos')) e.target.select() });
wall.addEventListener('keydown', e => { if (e.target.matches('.pos') && e.key === 'Enter') e.target.blur() });
wall.addEventListener('change', e => {
  if (!e.target.matches('.pos')) return;
  const id = e.target.closest('li').dataset.id, rest = inOrder().filter(x => x.id !== id);
  const n = Math.min(rest.length + 1, Math.max(1, parseInt(e.target.value, 10) || 0)), valid = /^\s*\d+\s*$/.test(e.target.value);
  const old = inOrder().findIndex(x => x.id === id) + 1;
  e.target.value = old;                    // shows the real place until the move has gone through
  if (valid && rest.length) n === 1 ? move(id, rest[0].id, false) : move(id, rest[n - 2].id, true);
});

// Arrow keys on a focused grip: one step past the neighbouring row on screen
wall.addEventListener('keydown', e => {
  const step = { ArrowUp: -1, ArrowDown: 1 }[e.key], li = e.target.closest('.grip')?.parentNode; if (!step || !li) return;
  e.preventDefault();
  const other = step < 0 ? li.previousElementSibling : li.nextElementSibling;
  if (other && move(li.dataset.id, other.dataset.id, step > 0)) queueMicrotask(() => rowOf(li.dataset.id)?.querySelector('.grip')?.focus());
});

/* ---------- Dragging (mouse, finger or pen) ----------
   The row follows the pointer and a line shows where it will land.
   Nothing in the list changes until it is dropped. */
let drag = null, redrawLater = false;
// A save finishing (or news from another device) redraws the list, which would pull the row out
// from under the pointer. So while something is being dragged, redraws wait until it is dropped.
const redraw = render;
render = () => { if (drag) redrawLater = true; else { redrawLater = false; redraw() } };
const line = document.createElement('div'); line.className = 'dropline'; line.hidden = true; document.body.append(line);
wall.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.grip'); if (!grip || e.button || drag) return;
  e.preventDefault(); grip.focus({ preventScroll: true }); grip.setPointerCapture(e.pointerId);
  const li = grip.parentNode;
  drag = { li, grip, pid: e.pointerId, y: e.clientY, fromY: e.clientY + scrollY, to: null, after: false };
  li.classList.add('dragging'); document.body.classList.add('moving'); tick();
});
wall.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.pid) drag.y = e.clientY });
wall.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pid) { drag.y = e.clientY; aim(); endDrag(true) } });
wall.addEventListener('pointercancel', () => endDrag(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape') endDrag(false) });

function tick() {                          // runs every frame while dragging
  if (!drag) return;
  if (!drag.li.isConnected) return endDrag(false);   // a filter was changed mid-drag
  // near the top or bottom edge, scroll; the closer to the edge, the faster
  const bar = document.querySelector('.bar').getBoundingClientRect(), top = Math.max(0, bar.top <= 0 ? bar.bottom : 0) + 70, bottom = innerHeight - 70;
  const push = drag.y < top ? drag.y - top : drag.y > bottom ? drag.y - bottom : 0;
  if (push) scrollBy(0, Math.max(-28, Math.min(28, push / 3)));
  aim(); requestAnimationFrame(tick);
}
function aim() {                           // move the row with the pointer and find the gap it is over
  drag.li.style.transform = `translateY(${drag.y + scrollY - drag.fromY}px)`;
  const rows = [...wall.children].filter(li => li !== drag.li); if (!rows.length) return;
  const below = rows.find(li => { const b = li.getBoundingClientRect(); return drag.y < b.top + b.height / 2 });
  const near = below || rows[rows.length - 1], box = near.getBoundingClientRect();
  drag.to = near.dataset.id; drag.after = !below;
  line.hidden = false; line.style.cssText = `left:${box.left}px;width:${box.width}px;top:${(below ? box.top : box.bottom) - 2}px`;
}
function endDrag(drop) {
  if (!drag) return;
  const d = drag; drag = null; line.hidden = true;
  d.li.classList.remove('dragging'); d.li.style.transform = ''; document.body.classList.remove('moving');
  const moved = Math.abs(d.y + scrollY - d.fromY) > 5;   // a plain click on the grip isn't a move
  // With a filter on, "before this row" could jump past hidden entries, so dropping next to the old neighbour means staying put
  const prev = d.li.previousElementSibling?.dataset.id, next = d.li.nextElementSibling?.dataset.id;
  if (drop && moved && d.to && !(d.after ? d.to === prev : d.to === next)) move(d.li.dataset.id, d.to, d.after);
  if (redrawLater) render();
}

setView(load('view', 'cards') === 'list' ? 'list' : 'cards');
