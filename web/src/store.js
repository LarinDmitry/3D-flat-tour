// Состояние редактора: данные квартиры, выделение, история (отмена/повтор), автосохранение.
import { KINDS, resolve } from './kinds.js';

const LS_KEY = 'kvartira.apartment.v1';
const LS_UI = 'kvartira.ui.v1';

export const store = {
  original: null,
  apt: null,
  sel: null, // { type: 'item'|'opening'|'room', id }
  mode: 'items', // items | walls
  hiddenCats: new Set(),
  past: [], future: [],
  listeners: new Set(),
  savedAt: null,
  snap: 0.05,
};

export function on(fn) { store.listeners.add(fn); return () => store.listeners.delete(fn); }
export function emit(ev) { for (const fn of store.listeners) fn(ev); }

// Метка исходных данных: если модель в файле пересобрана, старое автосохранение не подменяет её
export function stamp(obj) {
  const s = JSON.stringify(obj); let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + '.' + s.length;
}

export function init(defaultApt) {
  store.original = JSON.parse(JSON.stringify(defaultApt));
  store.base = stamp(defaultApt);
  let apt = null;
  try {
    const s = localStorage.getItem(LS_KEY);
    if (s) {
      if (localStorage.getItem(LS_KEY + '.base') === store.base) apt = JSON.parse(s);
      else { localStorage.setItem(LS_KEY + '.prev', s); localStorage.removeItem(LS_KEY); store.replacedSave = true; }
    }
    localStorage.setItem(LS_KEY + '.base', store.base);
  } catch (e) { /* нет доступа */ }
  store.apt = apt && apt.rooms ? apt : JSON.parse(JSON.stringify(defaultApt));
  store.restored = !!apt;
  try {
    const ui = JSON.parse(localStorage.getItem(LS_UI) || '{}');
    store.hiddenCats = new Set(ui.hiddenCats || []);
  } catch (e) { /* */ }
}

export function saveUI() {
  try { localStorage.setItem(LS_UI, JSON.stringify({ hiddenCats: [...store.hiddenCats] })); } catch (e) { /* */ }
}

function persist() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(store.apt)); store.savedAt = new Date(); } catch (e) { store.savedAt = null; }
}

// Начать изменение (снимок до изменения). Вызывать один раз перед серией правок (например, в начале перетаскивания).
export function checkpoint() {
  store.past.push(JSON.stringify(store.apt));
  if (store.past.length > 200) store.past.shift();
  store.future = [];
}

// Изменение: fn меняет store.apt. ev — что изменилось (для частичной перерисовки).
export function change(fn, ev = { type: 'all' }, { record = true } = {}) {
  if (record) checkpoint();
  fn(store.apt);
  persist();
  emit(ev);
}

// Изменение без записи в историю (во время перетаскивания); в конце — persist()
export function live(fn, ev) { fn(store.apt); emit({ ...ev, live: true }); }
export function finishLive(ev) { persist(); emit(ev || { type: 'all' }); }

export function undo() {
  if (!store.past.length) return;
  store.future.push(JSON.stringify(store.apt));
  store.apt = JSON.parse(store.past.pop());
  fixSel(); persist(); emit({ type: 'all' });
}
export function redo() {
  if (!store.future.length) return;
  store.past.push(JSON.stringify(store.apt));
  store.apt = JSON.parse(store.future.pop());
  fixSel(); persist(); emit({ type: 'all' });
}
function fixSel() {
  const s = store.sel; if (!s) return;
  if (s.type === 'item' && !getItem(s.id)) store.sel = null;
  if (s.type === 'opening' && !getOpening(s.id)) store.sel = null;
  if (s.type === 'room' && !getRoom(s.id)) store.sel = null;
}

export function resetToOriginal() {
  checkpoint();
  store.apt = JSON.parse(JSON.stringify(store.original));
  store.sel = null; persist(); emit({ type: 'all' });
}
export function loadApt(apt) {
  checkpoint();
  store.apt = apt; store.sel = null; persist(); emit({ type: 'all' });
}

export function select(sel) {
  store.sel = sel; emit({ type: 'select' });
}

export const getItem = id => store.apt.items.find(i => i.id === id);
export const getOpening = id => (store.apt.openings || []).find(o => o.id === id);
export const getRoom = id => store.apt.rooms.find(r => r.id === id);

export function newId(prefix) {
  const ids = new Set([...store.apt.items.map(i => i.id), ...(store.apt.openings || []).map(o => o.id), ...store.apt.rooms.map(r => r.id)]);
  let n = 1; while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function isVisible(it) {
  if (it.hidden) return false;
  const o = resolve(it);
  return !store.hiddenCats.has(o.cat);
}

export function addItem(kind, x, y, extra = {}) {
  const k = KINDS[kind] || KINDS.box;
  const id = newId(kind + '_');
  const it = { id, name: k.label, kind, x: +x.toFixed(2), y: +y.toFixed(2), rot: 0, ...extra };
  change(a => a.items.push(it), { type: 'all' });
  select({ type: 'item', id });
  return it;
}

export function deleteSelection() {
  const s = store.sel; if (!s) return;
  if (s.type === 'item') change(a => { a.items = a.items.filter(i => i.id !== s.id); }, { type: 'all' });
  else if (s.type === 'opening') change(a => { a.openings = a.openings.filter(o => o.id !== s.id); }, { type: 'all' });
  else return;
  store.sel = null; emit({ type: 'select' });
}

export function duplicateSelection() {
  const s = store.sel; if (!s || s.type !== 'item') return;
  const it = getItem(s.id); if (!it) return;
  const copy = JSON.parse(JSON.stringify(it));
  copy.id = newId(it.kind + '_');
  copy.x = +(it.x + 0.3).toFixed(2); copy.y = +(it.y - 0.3).toFixed(2);
  change(a => a.items.push(copy), { type: 'all' });
  select({ type: 'item', id: copy.id });
}

export const snapV = (v, step = store.snap) => step ? Math.round(v / step) * step : v;
export const r2 = v => Math.round(v * 1000) / 1000;
