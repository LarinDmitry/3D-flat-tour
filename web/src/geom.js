// Геометрия квартиры: стены с проёмами, двери, окна, полы. Общая для браузера и Blender.
import { buildParts, resolve } from './kinds.js';

export const FLOOR_COLORS = { wood: '#b98a5a', tile: '#cfcac4', tile_dark: '#8f8a85', carpet: '#9a8f86', concrete: '#a9a9a6' };
export const FINISH_COLORS = { paint: null, tile_beige: '#dcd6ce', tile_gray: '#c4bfb9', brick: '#f1efea', triangles: '#8fb3b5', stars: '#efefee', music: '#efe9e6' };

export function signedArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length]; s += x1 * y2 - x2 * y1; }
  return s / 2;
}
export const area = poly => Math.abs(signedArea(poly));
export function bbox(poly) {
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
export function centroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length], f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  a /= 2; return a ? [cx / (6 * a), cy / (6 * a)] : poly[0];
}
export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
export function roomAt(apt, x, y) {
  return apt.rooms.find(r => !r.solid && pointInPoly(x, y, r.poly)) || null;
}

// Проекция точки на отрезок: { t (0..1), s (м вдоль), dist }
export function projectOnSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
  const t = ((px - a[0]) * dx + (py - a[1]) * dy) / L2;
  const qx = a[0] + dx * t, qy = a[1] + dy * t;
  return { t, s: t * Math.sqrt(L2), dist: Math.hypot(px - qx, py - qy), qx, qy };
}

const deg = r => r * 180 / Math.PI;

// Найти проёмы, лежащие на ребре a→b (или в толще стены за ним); вернуть отсортированные интервалы по длине.
// tol — допуск по удалению от грани; n — внутренняя нормаль (если задана, проём не может лежать внутри комнаты)
function openingsOnEdge(apt, a, b, tol = 0.09, n = null) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), res = [];
  for (const o of apt.openings || []) {
    const pa = projectOnSeg(o.a[0], o.a[1], a, b), pb = projectOnSeg(o.b[0], o.b[1], a, b);
    if (pa.dist > tol || pb.dist > tol) continue;
    if (n) {
      const sa = (o.a[0] - a[0]) * n[0] + (o.a[1] - a[1]) * n[1], sb = (o.b[0] - a[0]) * n[0] + (o.b[1] - a[1]) * n[1];
      if (sa > 0.03 || sb > 0.03) continue;
    }
    let s0 = Math.min(pa.s, pb.s), s1 = Math.max(pa.s, pb.s);
    if (s1 < 0.01 || s0 > L - 0.01) continue;
    res.push({ o, s0: Math.max(0, s0), s1: Math.min(L, s1) });
  }
  return res.sort((p, q) => p.s0 - q.s0);
}

// Толщина стены наружу от ребра i. У комнат с room.wt контур — чистовые грани стен,
// а стена откладывается наружу (у общей перегородки каждая комната берёт свою половину).
export const hasWT = room => Array.isArray(room.wt);
export function edgeWT(apt, room, i) {
  if (!hasWT(room)) return (apt.wallThickness || 0.1) / 2;
  const v = room.wt[i];
  return typeof v === 'number' ? v : (apt.wallThickness || 0.1) / 2;
}
const edgeTol = w => Math.max(0.09, 1.6 * w + 0.03);

function edgeFrames(poly) {
  const ccw = signedArea(poly) > 0;
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-9;
    const ux = dx / L, uy = dy / L;
    let nx = -uy, ny = ux; if (!ccw) { nx = -nx; ny = -ny; } // внутренняя нормаль
    return { a, b, L, ux, uy, nx, ny };
  });
}

// Насколько продлить наружные полосы двух рёбер в вершине, чтобы угол сомкнулся без щели
function miter(p, wp, q, wq) {
  const op = [-p.nx, -p.ny], oq = [-q.nx, -q.ny];
  const det = -p.ux * q.uy + q.ux * p.uy;
  if (Math.abs(det) < 1e-6) return [0, 0];
  const rx = oq[0] * wq - op[0] * wp, ry = oq[1] * wq - op[1] * wp;
  const t = (rx * -q.uy - -q.ux * ry) / det; // решение t·up − s·uq = r
  const Px = op[0] * wp + p.ux * t, Py = op[1] * wp + p.uy * t;
  const eq = -(Px * q.ux + Py * q.uy);
  const clamp = v => Math.max(0, Math.min(1.2, v));
  return [clamp(t), clamp(eq)];
}

// Точка на оси стены для проёма у ребра i комнаты: { x, y, depth }
export function wallAxis(apt, room, i, s) {
  const E = edgeFrames(room.poly)[i], w = edgeWT(apt, room, i);
  const fx = E.a[0] + E.ux * s, fy = E.a[1] + E.uy * s;
  if (!hasWT(room)) return { x: fx, y: fy, depth: apt.wallThickness || 0.1 };
  // есть ли за стеной другая комната — тогда это общая перегородка толщиной 2w
  const px = fx - E.nx * (2 * w + 0.04), py = fy - E.ny * (2 * w + 0.04);
  const shared = apt.rooms.some(q => q !== room && !q.solid && pointInPoly(px, py, q.poly));
  const off = shared ? w : w / 2;
  return { x: fx - E.nx * off, y: fy - E.ny * off, depth: Math.max(0.06, shared ? 2 * w : w) };
}

export function finishFor(room, edgeIndex) {
  const f = room.finish || {};
  return f[String(edgeIndex)] || f['*'] || 'paint';
}

// Стены одной комнаты: части-боксы в мировых координатах
export function roomWalls(apt, room) {
  const H = apt.wallHeight || 2.7, poly = room.poly, n = poly.length, parts = [];
  const wt = hasWT(room), E = edgeFrames(poly), W = poly.map((_, i) => edgeWT(apt, room, i));
  const inner = signedArea(poly) > 0 ? 1 : -1; // какая сторона бокса (локальная ±y) смотрит в комнату
  for (let i = 0; i < n; i++) {
    const { a, L, ux, uy, nx, ny } = E[i];
    if (L < 1e-6) continue;
    const t = W[i];
    if (t < 0.005) continue; // ребро без стены (например, широкий проём между зонами)
    const finish = finishFor(room, i);
    const color = FINISH_COLORS[finish] || room.wall || '#e9e7e3';
    const ang = deg(Math.atan2(uy, ux));
    // старый формат: контур = оси стен, стена внутрь на t; новый: контур = чистовые грани, стена наружу на t
    const off = wt ? -t / 2 : t / 2, face = wt ? 0 : t;
    let e0 = t, e1 = t;
    if (wt) {
      const ip = (i - 1 + n) % n, inx = (i + 1) % n;
      e0 = miter(E[ip], W[ip], E[i], t)[1];
      e1 = miter(E[i], t, E[inx], W[inx])[0];
    }
    const piece = (s0, s1, z0, z1) => {
      if (s1 - s0 < 0.005 || z1 - z0 < 0.005) return;
      const sm = (s0 + s1) / 2;
      parts.push({ t: 'box', p: [a[0] + ux * sm + nx * off, a[1] + uy * sm + ny * off, (z0 + z1) / 2], s: [s1 - s0, t, z1 - z0], r: [0, 0, ang], c: color, finish, inner, wall: { room: room.id, edge: i } });
    };
    const ops = openingsOnEdge(apt, a, E[i].b, wt ? edgeTol(t) : 0.09, wt ? [nx, ny] : null);
    let cur = -e0;
    for (const { o, s0, s1 } of ops) {
      piece(cur, s0, 0, H);
      const top = o.type === 'window' ? (o.sill ?? 0.85) + (o.h || 1.4) : (o.h || 2.0);
      const bot = o.type === 'window' ? (o.sill ?? 0.85) : 0;
      piece(s0, s1, top, H);
      if (bot > 0) piece(s0, s1, 0, bot);
      cur = Math.max(cur, s1);
    }
    piece(cur, L + e1, 0, H);
    // плинтус
    parts.push({ t: 'box', p: [a[0] + ux * L / 2 + nx * (face + 0.007), a[1] + uy * L / 2 + ny * (face + 0.007), 0.035], s: [L, 0.014, 0.07], r: [0, 0, ang], c: '#f4f4f2', skirting: true, cut: ops.map(q => q.o.type === 'window' ? null : [q.s0, q.s1]).filter(Boolean) });
  }
  return parts;
}

// Плинтусы вырезаются под дверями: разбиваем
function splitSkirting(parts) {
  const out = [];
  for (const p of parts) {
    if (!p.skirting || !p.cut?.length) { if (p.skirting) delete p.cut; out.push(p); continue; }
    const L = p.s[0], a = p.r[2] * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
    const x0 = p.p[0] - ux * L / 2, y0 = p.p[1] - uy * L / 2;
    let cur = 0;
    const segs = [];
    for (const [s0, s1] of p.cut.sort((q, w) => q[0] - w[0])) { segs.push([cur, s0]); cur = s1; }
    segs.push([cur, L]);
    for (const [s0, s1] of segs) if (s1 - s0 > 0.02) out.push({ ...p, cut: undefined, p: [x0 + ux * (s0 + s1) / 2, y0 + uy * (s0 + s1) / 2, p.p[2]], s: [s1 - s0, p.s[1], p.s[2]] });
  }
  return out;
}

export function allWalls(apt) {
  return apt.rooms.filter(r => !r.solid).map(r => ({ room: r.id, name: r.name, parts: splitSkirting(roomWalls(apt, r)) }));
}

export function solidParts(apt) {
  const H = apt.wallHeight || 2.7;
  return apt.rooms.filter(r => r.solid).map(r => {
    const b = bbox(r.poly), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const host = apt.rooms.find(q => !q.solid && pointInPoly(cx, cy, q.poly));
    return { room: r.id, name: r.name, parts: [{ t: 'box', p: [cx, cy, H / 2], s: [b.x1 - b.x0, b.y1 - b.y0, H], c: host?.wall || '#e9e7e3', finish: host?.finish?.['*'] }] };
  });
}

// Детали проёма (дверь/окно) в мировых координатах
export const openingDepth = (apt, o) => o.depth || apt.wallThickness || 0.1;
export function openingParts(apt, o) {
  const T = openingDepth(apt, o);
  const [ax, ay] = o.a, [bx, by] = o.b, L = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy, ny = ux;
  const ang = deg(Math.atan2(uy, ux));
  const at = (s, n, z, w, d, h, c, m, angle = ang) => ({ t: 'box', p: [ax + ux * s + nx * n, ay + uy * s + ny * n, z + h / 2], s: [w, d, h], r: [0, 0, angle], c, m });
  const parts = [];
  if (o.type === 'window') {
    const sill = o.sill ?? 0.85, h = o.h ?? 1.4, fw = 0.06, fd = Math.min(0.09, T * 0.7);
    parts.push(at(L / 2, 0, sill, L, fd, fw, '#f7f7f7'));
    parts.push(at(L / 2, 0, sill + h - fw, L, fd, fw, '#f7f7f7'));
    parts.push(at(fw / 2, 0, sill, fw, fd, h, '#f7f7f7'));
    parts.push(at(L - fw / 2, 0, sill, fw, fd, h, '#f7f7f7'));
    const n = Math.max(1, Math.round(L / 0.75));
    for (let i = 1; i < n; i++) parts.push(at(L * i / n, 0, sill, fw, fd, h, '#f7f7f7'));
    parts.push(at(L / 2, 0, sill + fw, L - 2 * fw, 0.012, h - 2 * fw, '#bcd6e6', 'glass'));
    // подоконник на всю толщину стены и чуть в комнату с обеих сторон
    parts.push(at(L / 2, 0, sill - 0.03, L + 0.1, T + (T > 0.2 ? 0.1 : 0.36), 0.03, '#f5f5f3'));
    return parts;
  }
  const h = o.h ?? 2.0, jw = 0.07, jd = T + 0.03;
  // порожек: пол в толще стены, чтобы под дверью не было щели
  if (T > 0.08) parts.push({ ...at(L / 2, 0, 0, L, T + 0.01, 0.006, '#b48a5e'), floor: true });
  if (o.type !== 'entrance') {
    parts.push(at(-jw / 2 + 0.01, 0, 0, jw, jd, h + jw, '#f3f3f1'));
    parts.push(at(L + jw / 2 - 0.01, 0, 0, jw, jd, h + jw, '#f3f3f1'));
    parts.push(at(L / 2, 0, h, L + 2 * jw - 0.02, jd, jw, '#f3f3f1'));
  }
  if (o.type === 'passage') return parts;
  const sw = o.swing || 1;
  if (o.type === 'entrance' || o.closed) {
    parts.push(at(L / 2, -sw * 0.02, 0, L - 0.02, 0.035, h, '#f3f3f1'));
    parts.push(at(L / 2, sw * 0.02, 0, L - 0.02, 0.035, h, '#2b2522'));
    parts.push(at(L / 2, -sw * 0.04, 0.3, L * 0.5, 0.006, 1.3, '#b9c5c9', 'mirror'));
    parts.push(at(L * 0.1, -sw * 0.05, h * 0.48, 0.12, 0.03, 0.03, '#999', 'metal'));
    return parts;
  }
  // распашная дверь, открытая на угол
  const hingeB = o.hinge === 'b';
  const hx = hingeB ? bx : ax, hy = hingeB ? by : ay;
  const d0x = hingeB ? -ux : ux, d0y = hingeB ? -uy : uy;
  const th = (o.angle ?? 80) * Math.PI / 180;
  const nsx = nx * sw, nsy = ny * sw;
  const dx = d0x * Math.cos(th) + nsx * Math.sin(th), dy = d0y * Math.cos(th) + nsy * Math.sin(th);
  const Lw = L - 0.02, la = deg(Math.atan2(dy, dx));
  const off = T / 2 * sw;
  const cx = hx + dx * Lw / 2 + nx * off, cy = hy + dy * Lw / 2 + ny * off;
  parts.push({ t: 'box', p: [cx, cy, h / 2], s: [Lw, 0.04, h - 0.01], r: [0, 0, la], c: '#f3f3f1' });
  for (let i = 0; i < 5; i++) parts.push({ t: 'box', p: [cx, cy, 0.42 + i * 0.32], s: [Lw - 0.18, 0.046, 0.03], r: [0, 0, la], c: '#7b7f84', m: 'glass' });
  const kx = hx + dx * (Lw - 0.08) + nx * off, ky = hy + dy * (Lw - 0.08) + ny * off;
  // ручки-нажимные с обеих сторон: розетка + рычаг к петлям, ниже — накладка замка
  const lnx = -dy, lny = dx;
  for (const sd of [-1, 1]) {
    parts.push({ t: 'box', p: [kx + lnx * sd * 0.024, ky + lny * sd * 0.024, 1.0], s: [0.05, 0.008, 0.05], r: [0, 0, la], c: '#a9adb1', m: 'metal' });
    parts.push({ t: 'box', p: [kx - dx * 0.05 + lnx * sd * 0.04, ky - dy * 0.05 + lny * sd * 0.04, 1.0], s: [0.12, 0.016, 0.018], r: [0, 0, la], c: '#b8bcc0', m: 'metal' });
    parts.push({ t: 'box', p: [kx + lnx * sd * 0.025, ky + lny * sd * 0.025, 0.88], s: [0.035, 0.008, 0.035], r: [0, 0, la], c: '#a9adb1', m: 'metal' });
  }
  return parts;
}

// Перевод локальных деталей предмета в мировые (для экспорта в Blender не нужен, но полезен)
export function itemWorld(it) {
  const o = resolve(it);
  return { ...o, parts: buildParts(o) };
}

// Отпечаток предмета на плане (углы прямоугольника в мировых координатах)
export function footprint(it, pad = 0) {
  const o = resolve(it), a = o.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const hw = o.w / 2 + pad, hd = o.d / 2 + pad;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, y]) => [o.x + x * c - y * s, o.y + x * s + y * c]);
}

export function toLocal(it, x, y) {
  const o = resolve(it), a = -o.rot * Math.PI / 180, dx = x - o.x, dy = y - o.y;
  return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
}
export function toWorld(it, lx, ly) {
  const o = resolve(it), a = o.rot * Math.PI / 180;
  return [o.x + lx * Math.cos(a) - ly * Math.sin(a), o.y + lx * Math.sin(a) + ly * Math.cos(a)];
}

// Полная «запечённая» сцена: для Blender и экспорта
export function bakeScene(apt) {
  return {
    name: apt.name,
    wallHeight: apt.wallHeight || 2.7,
    floors: apt.rooms.filter(r => !r.solid).map(r => ({ id: r.id, name: r.name, poly: r.poly, floor: r.floor || 'wood', color: FLOOR_COLORS[r.floor || 'wood'] })),
    walls: allWalls(apt),
    solids: solidParts(apt),
    openings: (apt.openings || []).map(o => ({ id: o.id, name: o.name || o.id, type: o.type, parts: openingParts(apt, o) })),
    items: (apt.items || []).filter(it => !it.hidden).map(it => {
      const o = resolve(it);
      const r = roomAt(apt, o.x, o.y);
      return { id: o.id, name: o.name, kind: o.kind, cat: o.cat, x: o.x, y: o.y, z: o.z, rot: o.rot, room: r ? r.id : null, roomName: r ? r.name : 'Вне комнат', parts: buildParts(o) };
    }),
  };
}
