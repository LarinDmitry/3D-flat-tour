import { store, init, on, emit, change, select, undo, redo, getItem, getOpening, getRoom, isVisible, addItem, deleteSelection, duplicateSelection, resetToOriginal, loadApt, newId, saveUI, r2, snapV } from './store.js';
import { KINDS, CATS, resolve } from './kinds.js';
import { area, bbox, centroid, roomAt, projectOnSeg, pointInPoly, wallAxis } from './geom.js';
import { createPlan } from './plan2d.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FRAMES = window.__FRAMES__ || [];
const FRAME_DIR = 'frames/full/';

init(window.__APT__);

const UI_KEY = 'kvartira.view.v1';
const ui = Object.assign({ view: 'split', tab: 'objects', open: {} }, JSON.parse(localStorage.getItem(UI_KEY) || '{}'));
const saveView = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));

// ---------- виды ----------
const plan = createPlan($('#plan'));
let v3d = null;
async function ensure3D() {
  if (v3d) return v3d;
  try {
    const { createView3D } = await import('./view3d.js');
    v3d = createView3D($('#v3dHost'));
    $('#v3dHost').addEventListener('walk', e => $('#walkHint').hidden = !e.detail);
    $('#cutBtn').classList.toggle('on', v3d.cut);
  } catch (e) {
    console.error(e);
    $('#v3dHost').innerHTML = `<div class="err">Не удалось запустить 3D (WebGL): ${esc(e.message)}</div>`;
  }
  return v3d;
}

function setView(v) {
  ui.view = v; saveView();
  $('#views').className = 'views view-' + v;
  $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (v !== 'plan') ensure3D();
  requestAnimationFrame(() => plan.render());
}
$$('#viewSeg button').forEach(b => b.onclick = () => setView(b.dataset.view));

function setMode(m) {
  store.mode = m;
  $$('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  document.body.classList.toggle('walls-mode', m === 'walls');
  if (m === 'walls' && store.sel?.type === 'item') store.sel = null;
  emit({ type: 'select' }); emit({ type: 'mode' });
}
$$('#modeSeg button').forEach(b => b.onclick = () => setMode(b.dataset.mode));

$('#undo').onclick = undo; $('#redo').onclick = redo;

$('#preTop').onclick = () => v3d?.preset('top');
$('#pre34').onclick = () => v3d?.preset('34');
$('#preFront').onclick = () => v3d?.preset('front');
$('#cutBtn').onclick = () => { if (!v3d) return; v3d.setCut(!v3d.cut); $('#cutBtn').classList.toggle('on', v3d.cut); };
$('#walkBtn').onclick = () => v3d?.startWalk();
$('#fitBtn').onclick = () => plan.fit();
$('#labelsBtn').onclick = () => { const on = !$('#labelsBtn').classList.contains('on'); $('#labelsBtn').classList.toggle('on', on); plan.setLabels(on); };

// ---------- беспорядок ----------
function toggleCat(cat) {
  if (store.hiddenCats.has(cat)) store.hiddenCats.delete(cat); else store.hiddenCats.add(cat);
  saveUI(); emit({ type: 'visibility' }); emit({ type: 'plan' });
}
$('#clutterBtn').onclick = () => toggleCat('clutter');

// ---------- файл ----------
function download(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const menu = $('#fileMenu');
$('#fileBtn').onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
document.addEventListener('click', () => { menu.hidden = true; });
menu.addEventListener('click', async e => {
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  menu.hidden = true;
  if (act === 'json') download('apartment.json', new Blob([JSON.stringify(store.apt, null, 1)], { type: 'application/json' }));
  if (act === 'open') $('#fileInput').click();
  if (act === 'glb') { const v = await ensure3D(); if (!v) return; toast('Готовлю GLB…'); try { download('kvartira.glb', await v.exportGLB()); toast('GLB сохранён — его можно открыть в Blender: File → Import → glTF'); } catch (err) { toast('Ошибка экспорта: ' + err.message); } }
  if (act === 'png') { const v = await ensure3D(); if (!v) return; const u = v.screenshot(); const b = await (await fetch(u)).blob(); download('kvartira-3d.png', b); }
  if (act === 'svg') {
    const s = plan.svg.cloneNode(true); s.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const css = [...document.styleSheets].flatMap(ss => { try { return [...ss.cssRules].map(r => r.cssText); } catch { return []; } }).filter(t => /plan|\.wall|\.item|\.floor|\.opening|\.door|\.win|label|\.solid|scalebar|\.handle|\.sel/.test(t)).join('\n');
    s.insertAdjacentHTML('afterbegin', `<style>${css}</style>`);
    download('kvartira-plan.svg', new Blob([s.outerHTML], { type: 'image/svg+xml' }));
  }
  if (act === 'reset') confirmBox('Вернуть исходную модель, построенную по видео? Текущие правки можно будет вернуть через «Отменить».', 'Сбросить', () => resetToOriginal());
});
$('#fileInput').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { const a = JSON.parse(await f.text()); if (!a.rooms || !a.items) throw new Error('нет rooms/items'); loadApt(a); toast('Загружено: ' + f.name); }
  catch (err) { toast('Не удалось открыть файл: ' + err.message); }
  e.target.value = '';
};

// ---------- модальные окна ----------
function modal(html, cls = '') {
  const m = $('#modal'); m.className = 'modal ' + cls; m.innerHTML = `<div class="modal-box">${html}</div>`; m.hidden = false;
  m.onclick = e => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); };
  return m;
}
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }
function confirmBox(text, okText, ok) {
  const m = modal(`<p>${esc(text)}</p><div class="row end"><button data-close>Отмена</button><button class="danger" id="okBtn">${esc(okText)}</button></div>`);
  $('#okBtn', m).onclick = () => { closeModal(); ok(); };
}
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 3500); }

const frameAt = t => { if (!FRAMES.length || t == null) return null; let best = 0; for (let i = 0; i < FRAMES.length; i++) if (Math.abs(FRAMES[i][0] - t) < Math.abs(FRAMES[best][0] - t)) best = i; return best; };
function lightbox(t) {
  let i = frameAt(t); if (i == null) return;
  const m = modal(`<div class="lb"><img id="lbImg"><div class="row"><button id="lbPrev">◀ −1 с</button><span id="lbT"></span><button id="lbNext">+1 с ▶</button><span class="spacer"></span><button data-close>Закрыть</button></div></div>`, 'wide');
  const show = () => { $('#lbImg', m).src = FRAME_DIR + FRAMES[i][1]; $('#lbT', m).textContent = `кадр ${FRAMES[i][0].toFixed(0)} с из видео`; };
  $('#lbPrev', m).onclick = () => { i = Math.max(0, i - 1); show(); };
  $('#lbNext', m).onclick = () => { i = Math.min(FRAMES.length - 1, i + 1); show(); };
  m.onkeydown = null; show();
}
const thumb = (t, cls = '') => { const i = frameAt(t); return i == null ? '' : `<img class="thumb ${cls}" loading="lazy" src="${FRAME_DIR + FRAMES[i][1]}" data-frame="${FRAMES[i][0]}" title="Кадр ${FRAMES[i][0].toFixed(0)} с — нажмите, чтобы увеличить" onerror="this.classList.add('broken')">`; };
document.addEventListener('click', e => { const im = e.target.closest('[data-frame]'); if (im) lightbox(+im.dataset.frame); });

// ---------- левая панель ----------
$$('#tabs button').forEach(b => b.onclick = () => { ui.tab = b.dataset.tab; saveView(); renderLeft(); });
let search = '';

function itemRoomMap() {
  const m = new Map();
  for (const it of store.apt.items) { const r = roomAt(store.apt, it.x, it.y); m.set(it.id, r ? r.id : '_none'); }
  return m;
}

function renderLeft() {
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const el = $('#leftBody');
  if (ui.tab === 'objects') el.innerHTML = objectsTab();
  if (ui.tab === 'add') el.innerHTML = addTab();
  if (ui.tab === 'rooms') el.innerHTML = roomsTab();
  const s = $('#search'); if (s) { s.value = search; s.oninput = () => { search = s.value; const pos = s.selectionStart; renderLeft(); const n = $('#search'); n.focus(); n.setSelectionRange(pos, pos); }; }
}

function objectsTab() {
  const counts = {}; for (const it of store.apt.items) { const c = resolve(it).cat; counts[c] = (counts[c] || 0) + 1; }
  let h = `<input id="search" class="search" placeholder="Поиск предмета…">`;
  h += `<div class="chips">` + Object.entries(CATS).map(([k, v]) => `<button class="chip ${store.hiddenCats.has(k) ? 'off' : ''}" data-cat="${k}" title="Показать/скрыть"><i style="background:${v.color}"></i>${v.label} <b>${counts[k] || 0}</b></button>`).join('') + `</div>`;
  const nClutter = store.apt.items.filter(i => resolve(i).cat === 'clutter').length;
  if (nClutter) h += `<button class="wide danger-outline" data-act="clear-clutter">Убрать все вещи с пола (${nClutter})</button>`;
  const rm = itemRoomMap(), q = search.trim().toLowerCase();
  const groups = new Map();
  for (const r of store.apt.rooms.filter(r => !r.solid)) groups.set(r.id, { name: r.name, items: [] });
  groups.set('_none', { name: 'Вне комнат', items: [] });
  for (const it of store.apt.items) {
    if (q && !(it.name || '').toLowerCase().includes(q) && !(KINDS[it.kind]?.label || '').toLowerCase().includes(q)) continue;
    groups.get(rm.get(it.id))?.items.push(it);
  }
  for (const [rid, g] of groups) {
    if (!g.items.length) continue;
    const open = ui.open[rid] !== false || q;
    h += `<details class="grp" data-room="${rid}" ${open ? 'open' : ''}><summary>${esc(g.name)} <span>${g.items.length}</span></summary><ul class="list">`;
    for (const it of g.items.sort((a, b) => (CATS[resolve(a).cat] ? Object.keys(CATS).indexOf(resolve(a).cat) : 9) - Object.keys(CATS).indexOf(resolve(b).cat) || (a.name || '').localeCompare(b.name || ''))) {
      const o = resolve(it), sel = store.sel?.type === 'item' && store.sel.id === it.id;
      const vis = isVisible(it);
      h += `<li class="${sel ? 'sel' : ''} ${vis ? '' : 'dim'}" data-id="${esc(it.id)}"><i class="dot" style="background:${CATS[o.cat]?.color}"></i><span class="nm">${esc(it.name || o.kind)}</span>
        <button class="ic" data-act="eye" title="${it.hidden ? 'Показать' : 'Скрыть'}">${it.hidden ? '◌' : '◉'}</button><button class="ic del" data-act="del" title="Удалить">✕</button></li>`;
    }
    h += `</ul></details>`;
  }
  return h;
}

function addTab() {
  const byCat = {};
  for (const [k, v] of Object.entries(KINDS)) (byCat[v.cat] ||= []).push([k, v]);
  let h = `<p class="hint">Нажмите на предмет — он появится в центре плана (в выбранной комнате). Потом перетащите его мышью.</p>`;
  h += `<div class="addgrp"><h4>Проёмы</h4><div class="kinds"><button data-addop="door">Дверь</button><button data-addop="window">Окно</button><button data-addop="passage">Проём без двери</button></div></div>`;
  h += `<div class="addgrp"><h4>Помещения</h4><div class="kinds"><button data-act="add-room">Новая комната 3×3 м</button></div></div>`;
  for (const [cat, list] of Object.entries(byCat)) {
    h += `<div class="addgrp"><h4><i style="background:${CATS[cat]?.color}"></i>${CATS[cat]?.label || cat}</h4><div class="kinds">`;
    h += list.map(([k, v]) => `<button data-add="${k}" title="${(v.w * 100).toFixed(0)}×${(v.d * 100).toFixed(0)}×${(v.h * 100).toFixed(0)} см">${esc(v.label)}</button>`).join('');
    h += `</div></div>`;
  }
  return h;
}

function roomsTab() {
  const rooms = store.apt.rooms;
  const total = rooms.filter(r => !r.solid).reduce((s, r) => s + area(r.poly), 0);
  let h = `<p class="hint">Общая площадь по осям стен: <b>${total.toFixed(1)} м²</b>. Форму комнат меняйте в режиме «Стены»: тяните углы; двойной клик по стене добавляет угол.</p><ul class="list rooms">`;
  for (const r of rooms) {
    const sel = store.sel?.type === 'room' && store.sel.id === r.id;
    h += `<li class="${sel ? 'sel' : ''}" data-room-id="${esc(r.id)}"><i class="dot" style="background:${r.solid ? '#aaa' : (r.floor || 'wood').startsWith('tile') ? '#cfcac4' : '#b98a5a'}"></i><span class="nm">${esc(r.name)}</span><span class="num">${area(r.poly).toFixed(1)} м²</span></li>`;
  }
  return h + `</ul>`;
}

$('#leftBody').addEventListener('click', e => {
  const t = e.target;
  const chip = t.closest('[data-cat]'); if (chip) { toggleCat(chip.dataset.cat); return; }
  const act = t.closest('[data-act]')?.dataset.act;
  const li = t.closest('li[data-id]');
  if (act === 'clear-clutter') {
    const n = store.apt.items.filter(i => resolve(i).cat === 'clutter').length;
    confirmBox(`Удалить все предметы категории «Вещи / беспорядок» (${n} шт.)? Если нужно только спрятать — используйте кнопку «Беспорядок» сверху. Удаление можно отменить Ctrl+Z.`, 'Удалить', () => change(a => { a.items = a.items.filter(i => resolve(i).cat !== 'clutter'); }, { type: 'all' }));
    return;
  }
  if (act === 'add-room') {
    const [cx, cy] = plan.getCenter(), x = snapV(cx - 1.5), y = snapV(cy - 1.5);
    const id = newId('room');
    change(a => a.rooms.push({ id, name: 'Новая комната', floor: 'wood', wall: '#ebe9e5', poly: [[x, y], [x + 3, y], [x + 3, y + 3], [x, y + 3]] }), { type: 'all' });
    select({ type: 'room', id }); setMode('walls'); return;
  }
  if (li && act === 'eye') { const id = li.dataset.id; change(a => { const it = a.items.find(i => i.id === id); it.hidden = !it.hidden; }, { type: 'all' }); return; }
  if (li && act === 'del') { const id = li.dataset.id; change(a => { a.items = a.items.filter(i => i.id !== id); }, { type: 'all' }); if (store.sel?.id === id) select(null); return; }
  if (li) { if (store.mode !== 'items') setMode('items'); select({ type: 'item', id: li.dataset.id }); return; }
  const rli = t.closest('li[data-room-id]'); if (rli) { select({ type: 'room', id: rli.dataset.roomId }); const r = getRoom(rli.dataset.roomId); const c = centroid(r.poly); plan.centerOn(c[0], c[1]); return; }
  const add = t.closest('[data-add]')?.dataset.add;
  if (add) { if (store.mode !== 'items') setMode('items'); const [x, y] = placePoint(); addItem(add, snapV(x), snapV(y)); return; }
  const op = t.closest('[data-addop]')?.dataset.addop;
  if (op) addOpening(op);
});
$('#leftBody').addEventListener('dblclick', e => { const li = e.target.closest('li[data-id]'); if (li) focusItem(li.dataset.id); });
$('#leftBody').addEventListener('toggle', e => { const d = e.target.closest?.('details[data-room]'); if (d) { ui.open[d.dataset.room] = d.open; saveView(); } }, true);
$('#leftBody').addEventListener('mouseover', e => { const li = e.target.closest('li[data-id]'); v3d?.setHover(li ? li.dataset.id : null); });

function placePoint() {
  if (store.sel?.type === 'room') { const r = getRoom(store.sel.id); if (r) { const c = centroid(r.poly); if (pointInPoly(c[0], c[1], r.poly)) return c; } }
  const [cx, cy] = plan.getCenter();
  if (roomAt(store.apt, cx, cy)) return [cx, cy];
  const r = store.apt.rooms.find(q => !q.solid); return centroid(r.poly);
}

function addOpening(type) {
  const [cx, cy] = store.sel?.type === 'room' ? centroid(getRoom(store.sel.id).poly) : plan.getCenter();
  let best = null;
  for (const r of store.apt.rooms) for (let i = 0; i < r.poly.length; i++) {
    const A = r.poly[i], B = r.poly[(i + 1) % r.poly.length], pr = projectOnSeg(cx, cy, A, B);
    if (pr.t < 0.05 || pr.t > 0.95) continue;
    if (r.solid) continue;
    if (!best || pr.dist < best.pr.dist) best = { pr, A, B, r, i };
  }
  if (!best) return;
  const { A, B, pr } = best, L = Math.hypot(B[0] - A[0], B[1] - A[1]), ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L;
  const w = type === 'window' ? 1.2 : 0.8, s = Math.max(w / 2, Math.min(L - w / 2, snapV(pr.s)));
  const ax = wallAxis(store.apt, best.r, best.i, s), c = [ax.x, ax.y];
  const id = newId(type === 'window' ? 'w_' : 'd_');
  const o = { id, name: type === 'window' ? 'Окно' : type === 'door' ? 'Дверь' : 'Проём', type, a: [r2(c[0] - ux * w / 2), r2(c[1] - uy * w / 2)], b: [r2(c[0] + ux * w / 2), r2(c[1] + uy * w / 2)], h: type === 'window' ? 1.4 : 2.0, depth: r2(ax.depth) };
  if (type === 'window') o.sill = 0.85; if (type === 'door') { o.swing = 1; o.hinge = 'a'; o.angle = 80; }
  change(a => (a.openings ||= []).push(o), { type: 'all' });
  setMode('walls'); select({ type: 'opening', id });
  toast('Проём добавлен на ближайшую стену. Тяните ромбик, чтобы передвинуть.');
}

function focusItem(id) {
  const it = getItem(id); if (!it) return;
  select({ type: 'item', id }); plan.centerOn(it.x, it.y); v3d?.focusItem(id);
}

// ---------- правая панель: свойства ----------
const num = (label, key, val, step, unit = '', attrs = '') => `<label class="f"><span>${label}</span><input type="number" step="${step}" data-k="${key}" value="${val}" ${attrs}><em>${unit}</em></label>`;

function renderProps() {
  const el = $('#props'), s = store.sel;
  if (!s) { el.innerHTML = summaryPanel(); return; }
  if (s.type === 'item') { const it = getItem(s.id); if (!it) { el.innerHTML = summaryPanel(); return; } el.innerHTML = itemPanel(it); return; }
  if (s.type === 'opening') { const o = getOpening(s.id); if (o) { el.innerHTML = openingPanel(o); return; } }
  if (s.type === 'room') { const r = getRoom(s.id); if (r) { el.innerHTML = roomPanel(r); return; } }
  el.innerHTML = summaryPanel();
}

function summaryPanel() {
  const rooms = store.apt.rooms.filter(r => !r.solid);
  const total = rooms.reduce((s, r) => s + area(r.poly), 0);
  return `<h3>Квартира</h3>
  <div class="stat"><b>${total.toFixed(1)}</b> м² · ${rooms.length} помещений · ${store.apt.items.length} предметов</div>
  <p class="hint">${esc(store.apt.note || '')}</p>
  <h4>Как пользоваться</h4>
  <ul class="help">
    <li><b>Клик</b> по предмету — выделить, <b>тащить</b> — переместить (на плане и в 3D).</li>
    <li>Оранжевый <b>кружок</b> — поворот, <b>квадрат</b> в углу — размер.</li>
    <li><b>Del</b> — удалить, <b>Ctrl+D</b> — копия, <b>R</b> — поворот на 90°, стрелки — сдвиг.</li>
    <li><b>Ctrl+Z / Ctrl+Y</b> — отменить / вернуть. Всё сохраняется автоматически в браузере.</li>
    <li><b>Alt</b> при перетаскивании — без привязки к сетке 5 см.</li>
    <li>Режим <b>«Стены»</b> — двигайте углы комнат, двери и окна (ромбики).</li>
    <li>Кнопка <b>«Беспорядок»</b> прячет вещи на полу; на вкладке «Объекты» их можно удалить разом.</li>
    <li><b>Файл → Сохранить JSON</b> — сохранить модель, чтобы пересобрать её в Blender.</li>
  </ul>`;
}

function itemPanel(it) {
  const o = resolve(it), k = KINDS[o.kind] || KINDS.box, room = roomAt(store.apt, o.x, o.y);
  const kindOpts = Object.entries(KINDS).map(([key, v]) => `<option value="${key}" ${key === o.kind ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  const catOpts = Object.entries(CATS).map(([key, v]) => `<option value="${key}" ${key === o.cat ? 'selected' : ''}>${v.label}</option>`).join('');
  const hasColor2 = o.color2 != null || k.color2 != null;
  let opts = '';
  if (o.kind === 'sofa_l' || o.kind === 'desk_l') opts += `<label class="chk"><input type="checkbox" data-opt="flip" ${o.opts?.flip ? 'checked' : ''}> Зеркально (угол с другой стороны)</label>`;
  if (o.kind === 'towel_rail') opts += `<label class="chk"><input type="checkbox" data-opt="towel" ${o.opts?.towel === false ? '' : 'checked'}> Полотенце на сушителе</label>`;
  const sel = (label, key, cur, items) => `<label class="f"><span>${label}</span><select data-k="opt:${key}">${items.map(([v, t]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  if (o.kind === 'curtain') opts += `<label class="chk"><input type="checkbox" data-opt="open" ${o.opts?.open ? 'checked' : ''}> Раздвинута</label>` + sel('Собирается', 'side', o.opts?.side || 'right', [['left', 'влево'], ['right', 'вправо']]);
  if (o.kind === 'cat_shelf') opts += `<label class="chk"><input type="checkbox" data-opt="corner" ${o.opts?.corner ? 'checked' : ''}> Угловая (четверть круга)</label>`;
  if (o.kind === 'bed') opts += `<label class="chk"><input type="checkbox" data-opt="blanket" ${o.opts?.blanket === false ? '' : 'checked'}> Покрывало</label>`;
  if (o.kind === 'kitchen_upper') opts += `<label class="chk"><input type="checkbox" data-opt="lift" ${o.opts?.lift ? 'checked' : ''}> Подъёмные фасады в два ряда</label><label class="chk"><input type="checkbox" data-opt="shelf" ${o.opts?.shelf ? 'checked' : ''}> Внизу открытая полка</label>` + num('Секций', 'opt:doors', o.opts?.doors || Math.max(1, Math.round(o.w / 0.5)), 1, 'шт');
  if (o.kind === 'table_book') opts += sel('Створки', 'open', o.opts?.open || 'right', [['right', 'открыта правая'], ['left', 'открыта левая'], ['both', 'открыты обе'], ['none', 'сложен']]);
  if (o.kind === 'wardrobe' && o.opts?.niche) opts += num('Ниша: с модуля (0 — крайний)', 'opt:nicheAt', o.opts?.nicheAt ?? (o.opts?.doors || Math.max(2, Math.round(o.w / 0.5))) - 2, 1, '') + num('Ширина ниши', 'opt:nicheW', o.opts?.nicheW || 1, 1, 'мод.');
  if (o.kind === 'wardrobe') opts += `<label class="chk"><input type="checkbox" data-opt="mirror" ${o.opts?.mirror ? 'checked' : ''}> Зеркальные двери-купе</label><label class="chk"><input type="checkbox" data-opt="niche" ${o.opts?.niche ? 'checked' : ''}> Открытая ниша</label>` + num('Дверей', 'opt:doors', o.opts?.doors || Math.max(2, Math.round(o.w / 0.5)), 1, 'шт');
  return `<h3><input class="title" data-k="name" value="${esc(it.name || '')}" placeholder="Название"></h3>
  <div class="meta"><i class="dot" style="background:${CATS[o.cat]?.color}"></i>${room ? esc(room.name) : 'вне комнат'}</div>
  <label class="f wide"><span>Тип</span><select data-k="kind">${kindOpts}</select></label>
  <label class="f wide"><span>Категория</span><select data-k="cat">${catOpts}</select></label>
  <h4>Положение</h4>
  <div class="grid3">${num('X', 'x', o.x.toFixed(2), 0.05, 'м')}${num('Y', 'y', o.y.toFixed(2), 0.05, 'м')}${num('Над полом', 'z', (o.z * 100).toFixed(0), 1, 'см')}</div>
  <h4>Размер</h4>
  <div class="grid3">${num('Ширина', 'w', (o.w * 100).toFixed(0), 1, 'см', 'min="1"')}${num('Глубина', 'd', (o.d * 100).toFixed(0), 1, 'см', 'min="1"')}${num('Высота', 'h', (o.h * 100).toFixed(0), 1, 'см', 'min="1"')}</div>
  <h4>Поворот</h4>
  <div class="row">${num('Угол', 'rot', Math.round(o.rot), 15, '°')}<button data-act="rotl" title="Shift+R">⟲ 90°</button><button data-act="rotr" title="R">⟳ 90°</button></div>
  <h4>Цвет</h4>
  <div class="row"><input type="color" data-k="color" value="${toHex(o.color)}">${hasColor2 ? `<input type="color" data-k="color2" value="${toHex(o.color2 || '#888888')}"><span class="hint">основной / второй</span>` : ''}</div>
  ${opts ? `<h4>Опции</h4>${opts}` : ''}
  <div class="row actions"><button data-act="dup">Копия</button><button data-act="hide">${it.hidden ? 'Показать' : 'Скрыть'}</button><button class="danger" data-act="del">Удалить</button></div>
  <h4>Кадр из видео</h4>
  ${it.ref != null ? thumb(it.ref, 'big') : '<p class="hint">Не привязан.</p>'}
  ${num('Секунда видео', 'ref', it.ref ?? '', 1, 'с')}`;
}

function openingPanel(o) {
  const L = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]);
  const types = { door: 'Дверь распашная', entrance: 'Входная дверь', passage: 'Проём без двери', window: 'Окно' };
  return `<h3><input class="title" data-ok="name" value="${esc(o.name || '')}" placeholder="Название"></h3>
  <label class="f wide"><span>Тип</span><select data-ok="type">${Object.entries(types).map(([k, v]) => `<option value="${k}" ${k === o.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
  <div class="grid3">${num('Ширина', 'op:w', (L * 100).toFixed(0), 5, 'см')}${num('Высота', 'op:h', ((o.h ?? 2) * 100).toFixed(0), 5, 'см')}${o.type === 'window' ? num('Подоконник', 'op:sill', ((o.sill ?? 0.85) * 100).toFixed(0), 5, 'см') : ''}</div>
  ${o.type === 'door' || o.type === 'entrance' ? `<div class="row"><button data-act="swing">Открывание в другую сторону</button><button data-act="hinge">Петли с другой стороны</button></div>${o.type === 'door' ? num('Открыта на', 'op:angle', o.angle ?? 80, 5, '°') : ''}` : ''}
  <p class="hint">Двигать проём вдоль стены — режим «Стены», тяните ромбик.</p>
  <div class="row actions"><button class="danger" data-act="del">Удалить проём</button></div>`;
}

const FLOORS = { wood: 'Ламинат', tile: 'Плитка', carpet: 'Ковролин', concrete: 'Бетон' };
const FINISHES = { paint: 'Покраска', tile_beige: 'Плитка бежевая', tile_gray: 'Плитка серая', brick: 'Кирпич белый', triangles: 'Обои «треугольники»', stars: 'Обои «звёзды»', music: 'Обои «надписи»' };
function roomPanel(r) {
  const b = bbox(r.poly);
  const fin = r.finish?.['*'] || 'paint';
  return `<h3><input class="title" data-rk="name" value="${esc(r.name)}"></h3>
  <div class="stat"><b>${area(r.poly).toFixed(2)}</b> м² · ${(b.x1 - b.x0).toFixed(2)} × ${(b.y1 - b.y0).toFixed(2)} м · ${r.poly.length} углов</div>
  ${r.solid ? '<p class="hint">Глухой объём (ниша/шахта) — не видна на видео.</p>' : `
  <label class="f wide"><span>Пол</span><select data-rk="floor">${Object.entries(FLOORS).map(([k, v]) => `<option value="${k}" ${k === (r.floor || 'wood') ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
  <label class="f wide"><span>Отделка стен</span><select data-rk="finish">${Object.entries(FINISHES).map(([k, v]) => `<option value="${k}" ${k === fin ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
  <div class="row"><span class="hint">Цвет стен</span><input type="color" data-rk="wall" value="${toHex(r.wall || '#e9e7e3')}"></div>
  <p class="hint">Акцентные стены (обои) заданы отдельно для каждой стены в JSON, поле <code>finish</code>.</p>`}
  <div class="row actions"><button data-act="walls">Редактировать форму</button><button class="danger" data-act="delroom">Удалить</button></div>
  ${r.refs?.length ? `<h4>Кадры из видео</h4><div class="thumbs">${r.refs.map(t => thumb(t)).join('')}</div>` : ''}`;
}

function toHex(c) { if (!c) return '#888888'; if (/^#[0-9a-f]{6}$/i.test(c)) return c; if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + [...c.slice(1)].map(x => x + x).join(''); return '#888888'; }

$('#props').addEventListener('change', e => {
  const t = e.target, s = store.sel; if (!s) return;
  if (s.type === 'item') {
    const id = s.id;
    if (t.dataset.k) {
      const k = t.dataset.k;
      let v = t.type === 'number' ? parseFloat(t.value) : t.value;
      if (t.type === 'number' && isNaN(v)) { if (k === 'ref') v = null; else return; }
      if (['w', 'd', 'h', 'z'].includes(k)) v = Math.max(0, v / 100);
      if (k === 'rot') v = ((v % 360) + 360) % 360;
      if (k.startsWith('opt:')) { const ok = k.slice(4); change(a => { const it = a.items.find(i => i.id === id); it.opts = { ...(it.opts || {}), [ok]: v }; }, { type: 'item', id }); return; }
      change(a => { const it = a.items.find(i => i.id === id); if (v === null) delete it[k]; else it[k] = typeof v === 'number' ? r2(v) : v; }, ['x', 'y', 'z', 'rot'].includes(k) ? { type: 'item', id, move: true } : { type: 'item', id });
      if (k === 'kind' || k === 'cat' || k === 'name') emit({ type: 'all' });
    }
    if (t.dataset.opt) change(a => { const it = a.items.find(i => i.id === id); it.opts = { ...(it.opts || {}), [t.dataset.opt]: t.checked }; }, { type: 'item', id });
  }
  if (s.type === 'opening') {
    const id = s.id;
    if (t.dataset.ok) change(a => { a.openings.find(o => o.id === id)[t.dataset.ok] = t.value; }, { type: 'all' });
    const k = t.dataset.k;
    if (k?.startsWith('op:')) {
      const v = parseFloat(t.value); if (isNaN(v)) return;
      change(a => {
        const o = a.openings.find(q => q.id === id), key = k.slice(3);
        if (key === 'w') { const L = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]), ux = (o.b[0] - o.a[0]) / L, uy = (o.b[1] - o.a[1]) / L, cx = (o.a[0] + o.b[0]) / 2, cy = (o.a[1] + o.b[1]) / 2, w = Math.max(0.2, v / 100); o.a = [r2(cx - ux * w / 2), r2(cy - uy * w / 2)]; o.b = [r2(cx + ux * w / 2), r2(cy + uy * w / 2)]; }
        else if (key === 'angle') o.angle = v; else o[key] = v / 100;
      }, { type: 'all' });
    }
  }
  if (s.type === 'room' && t.dataset.rk) {
    const id = s.id, k = t.dataset.rk;
    change(a => { const r = a.rooms.find(q => q.id === id); if (k === 'finish') { r.finish = { ...(r.finish || {}), '*': t.value }; if (t.value === 'paint') delete r.finish['*']; } else r[k] = t.value; }, { type: 'all' });
  }
});
$('#props').addEventListener('input', e => {
  // цвет — мгновенно, без записи в историю на каждый шаг
  const t = e.target; if (t.type !== 'color' || store.sel?.type !== 'item' || !t.dataset.k) return;
  const it = getItem(store.sel.id); it[t.dataset.k] = t.value; emit({ type: 'item', id: it.id });
});
$('#props').addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act, s = store.sel; if (!act || !s) return;
  if (s.type === 'item') {
    const id = s.id;
    if (act === 'rotl' || act === 'rotr') rotateSel(act === 'rotr' ? -90 : 90);
    if (act === 'dup') duplicateSelection();
    if (act === 'del') deleteSelection();
    if (act === 'hide') change(a => { const it = a.items.find(i => i.id === id); it.hidden = !it.hidden; }, { type: 'all' });
  }
  if (s.type === 'opening') {
    if (act === 'del') deleteSelection();
    if (act === 'swing') change(a => { const o = a.openings.find(q => q.id === s.id); o.swing = -(o.swing || 1); }, { type: 'all' });
    if (act === 'hinge') change(a => { const o = a.openings.find(q => q.id === s.id); o.hinge = o.hinge === 'b' ? 'a' : 'b'; }, { type: 'all' });
  }
  if (s.type === 'room') {
    if (act === 'walls') setMode('walls');
    if (act === 'delroom') confirmBox('Удалить помещение? Предметы внутри останутся.', 'Удалить', () => { change(a => { a.rooms = a.rooms.filter(r => r.id !== s.id); }, { type: 'all' }); select(null); });
  }
});

function rotateSel(d) {
  const s = store.sel; if (s?.type !== 'item') return;
  change(a => { const it = a.items.find(i => i.id === s.id); it.rot = (((it.rot || 0) + d) % 360 + 360) % 360; }, { type: 'item', id: s.id, move: true });
  emit({ type: 'all' });
}

// ---------- клавиатура ----------
document.addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea') || !$('#modal').hidden) { if (e.key === 'Escape') closeModal(); return; }
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
  if (ctrl && e.code === 'KeyD') { e.preventDefault(); duplicateSelection(); return; }
  if (ctrl) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
  if (e.key === 'Escape') { select(null); return; }
  if (e.code === 'KeyR') { rotateSel(e.shiftKey ? 90 : -90); return; }
  if (e.code === 'KeyF' && store.sel?.type === 'item') { focusItem(store.sel.id); return; }
  if (e.code === 'KeyH' && store.sel?.type === 'item') { const id = store.sel.id; change(a => { const it = a.items.find(i => i.id === id); it.hidden = !it.hidden; }, { type: 'all' }); return; }
  if (e.key === '1') setView('plan'); if (e.key === '2') setView('split'); if (e.key === '3') setView('3d');
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  if (arrows[e.key] && store.sel?.type === 'item') {
    e.preventDefault();
    const st = e.shiftKey ? 0.1 : 0.01, [dx, dy] = arrows[e.key], id = store.sel.id;
    change(a => { const it = a.items.find(i => i.id === id); it.x = r2(it.x + dx * st); it.y = r2(it.y + dy * st); }, { type: 'item', id, move: true });
  }
});

$('#helpBtn').onclick = () => modal(`<h3>Подсказки</h3>${summaryPanel().split('<h4>Как пользоваться</h4>')[1]}<p class="hint">Модель построена по кадрам видео «video tour.mp4». Размеры — оценка на глаз (погрешность 10–30%). Пересобрать модель в Blender: сохраните JSON (Файл → Сохранить JSON), положите его в папку <code>data</code> вместо <code>apartment.json</code> и запустите <code>Собрать Blender.bat</code>.</p><div class="row end"><button data-close>Понятно</button></div>`);

// ---------- статус ----------
function renderStatus() {
  const n = store.apt.items.length, hidden = store.apt.items.filter(i => !isVisible(i)).length;
  const t = store.savedAt ? `сохранено ${store.savedAt.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}` : (store.restored ? 'загружено из браузера' : 'исходная модель');
  $('#status').innerHTML = `<span>${t}</span><span>${n} предметов${hidden ? `, скрыто ${hidden}` : ''}</span><span>${store.mode === 'walls' ? 'Стены: тяните углы и ромбики проёмов · двойной клик по стене — новый угол' : 'Клик — выбрать · тащить — двигать · R — повернуть · Del — удалить · Alt — без сетки'}</span>`;
  $('#undo').disabled = !store.past.length; $('#redo').disabled = !store.future.length;
  const ch = store.hiddenCats.has('clutter');
  $('#clutterBtn').classList.toggle('on', !ch);
  $('#clutterBtn').innerHTML = ch ? 'Беспорядок скрыт' : 'Беспорядок виден';
}

let rafLeft = 0;
on(ev => {
  if (ev.live) { renderStatus(); return; }
  cancelAnimationFrame(rafLeft);
  rafLeft = requestAnimationFrame(() => { renderLeft(); renderProps(); renderStatus(); });
  if (ev.type === 'visibility') plan.render();
});

setView(ui.view);
setMode('items');
renderLeft(); renderProps(); renderStatus();
requestAnimationFrame(() => plan.fit());
if (store.restored) toast('Загружена ваша сохранённая версия. Исходная — Файл → Сбросить.');
if (store.replacedSave) toast('Модель обновлена. Прежние правки из браузера отложены в резерв.');
