// Библиотека типов предметов. Каждый тип строит список деталей (parts) в локальных
// координатах предмета: x — ширина, y — глубина (задняя сторона в +y), z — вверх от пола предмета.
// Деталь: { t:'box'|'cyl'|'sph'|'ext', p:[cx,cy,cz], s:[sx,sy,sz], c:'#hex', m?:материал, r?:[rx,ry,rz] градусы }
// 'ext' — многоугольник pts:[[x,z],...] в плоскости x–z, выдавленный вдоль y (толщина = s[1]).
// Этот файл общий для браузера (three.js) и для Blender (через tools/bake.mjs).
import { LANDS } from './worldmap_data.js';

export const CATS = {
  furniture: { label: 'Мебель', color: '#d9c6a5' },
  appliance: { label: 'Техника', color: '#a9c4d8' },
  plumbing: { label: 'Сантехника', color: '#b9dfe6' },
  decor: { label: 'Декор и текстиль', color: '#d8c8e8' },
  light: { label: 'Освещение', color: '#ffe08a' },
  pets: { label: 'Для животных', color: '#f2c49b' },
  clutter: { label: 'Вещи / беспорядок', color: '#f08a8a' },
};

const box = (cx, cy, z0, w, d, h, c, m, r) => ({ t: 'box', p: [cx, cy, z0 + h / 2], s: [w, d, h], c, m, r });
const cyl = (cx, cy, z0, dx, dy, h, c, m, r) => ({ t: 'cyl', p: [cx, cy, z0 + h / 2], s: [dx, dy, h], c, m, r });
// горизонтальный цилиндр вдоль x (центр cx,cy,cz)
const cylX = (cx, cy, cz, len, dia, c, m) => ({ t: 'cyl', p: [cx, cy, cz], s: [dia, dia, len], c, m, r: [0, 90, 0] });
const cylY = (cx, cy, cz, len, dia, c, m) => ({ t: 'cyl', p: [cx, cy, cz], s: [dia, dia, len], c, m, r: [90, 0, 0] });
const sph = (cx, cy, cz, sx, sy, sz, c, m) => ({ t: 'sph', p: [cx, cy, cz], s: [sx, sy, sz], c, m });
// плоская фигура: многоугольник pts в плоскости x–z, выдавлен вдоль y на толщину th (центр cx,cy,cz)
const ext = (cx, cy, cz, pts, th, c, m) => ({ t: 'ext', p: [cx, cy, cz], s: [1, th, 1], pts, c, m });
// горизонтальная плита: многоугольник pts в плане (x–y), толщина th, низ на z0
const slab = (cx, cy, z0, pts, th, c, m) => ({ t: 'ext', p: [cx, cy, z0 + th / 2], s: [1, th, 1], pts: pts.map(([x, y]) => [x, -y]), c, m, r: [90, 0, 0] });
// осветлить (k>0) или затемнить (k<0) цвет
// контур «зад прямой, перёд полуовалом» (сиденья, крышки), в плане x–y
const seatShape = (w, yb, yf, ym) => { const a = w / 2, b = ym - yf, pts = [[-a, yb], [a, yb], [a, ym]]; for (let k = 1; k < 16; k++) { const t = -Math.PI * k / 16; pts.push([a * Math.cos(t), ym + b * Math.sin(t)]); } pts.push([-a, ym]); return pts; };
// прямоугольник со скруглёнными углами, в плане x–y
const roundRect = (w, d, r) => { const pts = []; for (const [cx, cy, a0] of [[w / 2 - r, d / 2 - r, 0], [-w / 2 + r, d / 2 - r, 90], [-w / 2 + r, -d / 2 + r, 180], [w / 2 - r, -d / 2 + r, 270]]) for (let k = 0; k <= 4; k++) { const a = (a0 + k * 22.5) * Math.PI / 180; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return pts; };
const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * (1 + k))));
  return '#' + [16, 8, 0].map(sh => f((n >> sh) & 255).toString(16).padStart(2, '0')).join('');
};

// детерминированный генератор случайных чисел по строке
export function rng(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const legs4 = (w, d, h, t, c, inset = 0.03) => [
  box(-w / 2 + inset + t / 2, -d / 2 + inset + t / 2, 0, t, t, h, c),
  box(w / 2 - inset - t / 2, -d / 2 + inset + t / 2, 0, t, t, h, c),
  box(-w / 2 + inset + t / 2, d / 2 - inset - t / 2, 0, t, t, h, c),
  box(w / 2 - inset - t / 2, d / 2 - inset - t / 2, 0, t, t, h, c),
];

function sofaStraight(w, d, h, c, seatH = 0.42, arms = true) {
  const p = [];
  const arm = arms ? 0.16 : 0;
  p.push(box(0, 0, 0.08, w, d, seatH - 0.08 - 0.1, c, 'fabric'));
  p.push(box(0, 0.06, seatH - 0.12, w - 2 * arm - 0.02, d - 0.2, 0.14, c, 'fabric'));
  p.push(box(0, d / 2 - 0.1, seatH - 0.1, w, 0.2, h - seatH + 0.1, c, 'fabric'));
  if (arms) {
    p.push(box(-w / 2 + arm / 2, 0, 0.08, arm, d, 0.58 - 0.08, c, 'fabric'));
    p.push(box(w / 2 - arm / 2, 0, 0.08, arm, d, 0.58 - 0.08, c, 'fabric'));
  }
  p.push(box(-w / 2 + 0.05, -d / 2 + 0.05, 0, 0.04, 0.04, 0.08, '#222'));
  p.push(box(w / 2 - 0.05, -d / 2 + 0.05, 0, 0.04, 0.04, 0.08, '#222'));
  return p;
}

function clothesPile(o, palette) {
  const R = rng(o.id + 'c');
  const p = [];
  const n = Math.max(5, Math.round(o.w * o.d * 30));
  const cols = palette || ['#1d1d22', '#3a2f4a', '#7a1f2b', '#d9d9d9', '#2c3e66', '#6b5b4b', '#a23b72', '#e8e1d5', '#2a4d3a', '#111'];
  for (let i = 0; i < n; i++) {
    const x = (R() - 0.5) * o.w * 0.85, y = (R() - 0.5) * o.d * 0.85;
    const fall = 1 - Math.min(1, Math.hypot(x / (o.w / 2), y / (o.d / 2)));
    const sx = 0.18 + R() * 0.3, sy = 0.15 + R() * 0.28, sz = 0.05 + R() * 0.08;
    const z = sz / 2 + fall * (o.h - sz) * (0.4 + R() * 0.6);
    p.push({ ...sph(x, y, z, sx, sy, sz, cols[Math.floor(R() * cols.length)], 'fabric'), r: [0, 0, R() * 180] });
  }
  return p;
}

export const KINDS = {
  box: { label: 'Коробка / блок', cat: 'furniture', w: 0.5, d: 0.5, h: 0.5, color: '#c8b8a0', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color)] },

  sofa: { label: 'Диван прямой', cat: 'furniture', w: 2.0, d: 0.9, h: 0.85, color: '#7f7f82', build: o => sofaStraight(o.w, o.d, o.h, o.color) },
  sofa_l: {
    label: 'Диван угловой', cat: 'furniture', w: 2.2, d: 1.6, h: 0.85, color: '#7f7f82', plan: 'L',
    // велюровый угловой диван: основание на ножках, мягкие сиденья со скруглённым краем, спинка с валиком
    build: o => {
      const sd = Math.min(0.9, o.w / 2, o.d / 2), c = o.color, c2 = shade(c, -0.12), seam = shade(c, -0.22), p = [];
      const sx = o.opts?.flip ? 1 : -1, bk = 0.2, z0 = 0.06, seatZ = 0.27, seatH = 0.17, r = seatH / 2, W = o.w, D = o.d;
      p.push(box(0, D / 2 - sd / 2 + 0.01, z0, W, sd - 0.02, seatZ - z0, c2, 'fabric'));
      p.push(box(sx * (W / 2 - sd / 2 + 0.01), -sd / 2, z0, sd - 0.02, D - sd, seatZ - z0, c2, 'fabric'));
      for (const [x, y] of [[-sx * (W / 2 - 0.05), D / 2 - 0.05], [-sx * (W / 2 - 0.05), D / 2 - sd + 0.05], [sx * (W / 2 - 0.05), D / 2 - 0.05], [sx * (W / 2 - 0.05), -D / 2 + 0.05], [sx * (W / 2 - sd + 0.05), -D / 2 + 0.05], [sx * (W / 2 - sd + 0.05), D / 2 - sd + 0.05]])
        p.push(cyl(x, y, 0, 0.035, 0.035, z0, '#c9c9c9', 'metal'));
      const backH = o.h - seatZ - bk / 2;
      p.push(box(0, D / 2 - bk / 2, seatZ, W, bk, backH, c, 'fabric'), cylX(0, D / 2 - bk / 2, o.h - bk / 2, W, bk, c, 'fabric'));
      p.push(box(sx * (W / 2 - bk / 2), -bk / 2, seatZ, bk, D - bk, backH, c, 'fabric'), cylY(sx * (W / 2 - bk / 2), -bk / 2 - 0.001, o.h - bk / 2, D - bk, bk, c, 'fabric'));
      p.push(sph(sx * (W / 2 - bk / 2), D / 2 - bk / 2, o.h - bk / 2, bk, bk, bk, c, 'fabric'));
      const zs = seatZ + seatH + (o.h - seatZ - seatH) * 0.45;
      p.push(box(0, D / 2 - bk - 0.002, zs, W - 0.02, 0.006, 0.008, seam));
      p.push(box(sx * (W / 2 - bk - 0.002), -bk / 2, zs, 0.006, D - bk - 0.02, 0.008, seam));
      const sdep = sd - bk, yF = D / 2 - sd, nb = Math.max(1, Math.round((W - bk) / 0.72)), lb = (W - bk) / nb;
      for (let i = 0; i < nb; i++) {
        const x = -sx * (W / 2) + sx * lb * (i + 0.5);
        p.push(box(x, (yF + r + D / 2 - bk) / 2, seatZ, lb - 0.012, sdep - r, seatH, c, 'fabric'));
        p.push(cylX(x, yF + r, seatZ + r, lb - 0.012, seatH, c, 'fabric'));
      }
      const xF = sx * (W / 2 - sd), ns = Math.max(1, Math.round((D - sd) / 0.72)), ls = (D - sd) / ns;
      for (let i = 0; i < ns; i++) {
        const y = -D / 2 + ls * (i + 0.5);
        p.push(box((xF + sx * r + sx * (W / 2 - bk)) / 2, y, seatZ, sdep - r, ls - 0.012, seatH, c, 'fabric'));
        p.push(cylY(xF + sx * r, y, seatZ + r, ls - 0.012, seatH, c, 'fabric'));
      }
      return p;
    },
  },
  armchair: {
    label: 'Кресло', cat: 'furniture', w: 0.8, d: 0.8, h: 0.8, color: '#a8c04a',
    build: o => sofaStraight(o.w, o.d, o.h, o.color, 0.4, true),
  },
  ottoman: { label: 'Пуф', cat: 'furniture', w: 0.6, d: 0.6, h: 0.42, color: '#8b8b8d', build: o => [box(0, 0, 0.03, o.w, o.d, o.h - 0.03, o.color, 'fabric'), box(0, 0, 0, o.w - 0.1, o.d - 0.1, 0.03, '#333')] },
  bed: {
    label: 'Кровать', cat: 'furniture', w: 1.6, d: 2.05, h: 0.95, color: '#3f6f73', color2: '#2f4a36',
    build: o => {
      const p = [], fr = '#5a5b60';
      p.push(box(0, 0, 0.05, o.w, o.d, 0.3, fr, 'fabric'));
      p.push(box(0, -0.03, 0.35, o.w - 0.06, o.d - 0.12, 0.2, o.color, 'fabric'));
      p.push(box(0, o.d / 2 - 0.05, 0.05, o.w + 0.04, 0.1, o.h - 0.05, fr, 'fabric'));
      for (let i = 0; i < 4; i++) p.push(box(0, o.d / 2 - 0.105, 0.55 + i * 0.09, o.w - 0.04, 0.02, 0.07, '#4c4d52', 'fabric'));
      p.push(box(-o.w / 4, o.d / 2 - 0.3, 0.55, o.w / 2 - 0.1, 0.35, 0.14, '#2e5b66', 'fabric'));
      p.push(box(o.w / 4, o.d / 2 - 0.3, 0.55, o.w / 2 - 0.1, 0.35, 0.14, '#d7e2e3', 'fabric'));
      if (o.opts?.blanket !== false) p.push(box(0.05, -0.25, 0.55, o.w - 0.2, o.d * 0.55, 0.09, o.color2 || '#eee', 'fabric', [0, 0, 6]));
      p.push(box(-o.w / 2 + 0.03, 0, 0, 0.04, 0.04, 0.05, '#222'));
      return p;
    },
  },
  wardrobe: {
    label: 'Шкаф', cat: 'furniture', w: 1.2, d: 0.6, h: 2.3, color: '#f1efeb',
    build: o => {
      const p = [], doors = o.opts?.doors || Math.max(2, Math.round(o.w / 0.5));
      p.push(box(0, 0, 0, o.w, o.d, o.h, o.color, o.opts?.mirror ? 'gloss' : undefined));
      if (o.opts?.mirror) {
        const n = o.opts?.doors || 3, dw = (o.w - 0.06) / n;
        for (let i = 0; i < n; i++) p.push(box(-o.w / 2 + 0.03 + dw * (i + 0.5), -o.d / 2 - 0.005 - (i % 2) * 0.02, 0.06, dw - 0.03, 0.01, o.h - 0.1, '#b9c5c9', 'mirror'));
        p.push(box(0, -o.d / 2 - 0.02, o.h - 0.05, o.w, 0.04, 0.05, '#9aa0a3', 'metal'));
      } else {
        // модули: антресоль сверху, двери посередине, ящик снизу; открытая ниша — без дверей
        const n = doors, mw = o.w / n, c = o.color, inner = shade(c, -0.06), t = 0.02, baseH = 0.32, mez = Math.min(0.6, o.h * 0.24), fy = -o.d / 2 + t / 2;
        const niche = !!o.opts?.niche, nAt = o.opts?.nicheAt ?? n - 2, nW = o.opts?.nicheW || 1, isN = i => niche && i >= nAt && i < nAt + nW;
        p.length = 0;
        p.push(box(-o.w / 2 + t / 2, 0, 0, t, o.d, o.h, c), box(o.w / 2 - t / 2, 0, 0, t, o.d, o.h, c));
        let run = 0;
        for (let i = 0; i < n; i++) {
          const x = -o.w / 2 + mw * (i + 0.5), hs = run % 2 === 0 ? 1 : -1;
          if (isN(i)) {
            run = 0;
            p.push(box(x, t / 2, 0, mw, o.d - t, baseH, c), box(x, t / 2, o.h - mez, mw, o.d - t, mez, c), box(x, o.d / 2 - t / 2, baseH, mw, t, o.h - mez - baseH, inner));
          } else {
            run++;
            p.push(box(x, t / 2, 0, mw, o.d - t, o.h, c));
            p.push(box(x, fy, baseH + 0.003, mw - 0.006, t, o.h - mez - baseH - 0.006, c));
            p.push(box(x + hs * (mw / 2 - 0.05), -o.d / 2 - 0.012, 0.92, 0.016, 0.024, 0.17, '#151515', 'metal'));
          }
          p.push(box(x, fy, o.h - mez + 0.003, mw - 0.006, t, mez - 0.006, c));
          p.push(box(x + hs * (mw / 2 - 0.05), -o.d / 2 - 0.01, o.h - mez + 0.05, 0.03, 0.02, 0.03, '#151515', 'metal'));
          p.push(box(x, fy, 0.06, mw - 0.006, t, baseH - 0.066, c));
          p.push(box(x, -o.d / 2 - 0.01, baseH - 0.08, Math.min(0.14, mw * 0.4), 0.02, 0.018, '#151515', 'metal'));
        }
      }
      return p;
    },
  },
  coat_rack: {
    label: 'Вешалка с полками', cat: 'furniture', w: 0.6, d: 0.3, h: 2.2, color: '#f2f2f0',
    // пустая открытая вешалка: задняя панель с крючками, полка сверху, открытая полка для обуви снизу
    build: o => {
      const p = [box(0, o.d / 2 - 0.015, 0, o.w, 0.03, o.h, o.color)];
      // низ: две боковины и две пустые полки
      p.push(box(-o.w / 2 + 0.01, 0, 0, 0.02, o.d, 0.45, o.color), box(o.w / 2 - 0.01, 0, 0, 0.02, o.d, 0.45, o.color));
      p.push(box(0, 0, 0.05, o.w, o.d, 0.02, o.color), box(0, 0, 0.43, o.w, o.d, 0.025, o.color));
      // верхняя полка
      p.push(box(0, 0, o.h - 0.42, o.w, o.d, 0.025, o.color));
      // крючки
      const n = Math.max(2, Math.round(o.w / 0.15));
      for (let i = 0; i < n; i++) {
        const x = -o.w / 2 + o.w * (i + 0.5) / n;
        p.push(cylY(x, o.d / 2 - 0.08, 1.65, 0.1, 0.014, '#6d6f73', 'metal'));
        p.push(cyl(x, o.d / 2 - 0.13, 1.645, 0.018, 0.018, 0.04, '#6d6f73', 'metal'));
      }
      return p;
    },
  },
  shelf_unit: {
    label: 'Стеллаж открытый', cat: 'furniture', w: 0.8, d: 0.35, h: 1.8, color: '#f2f2f0',
    build: o => {
      const p = [box(-o.w / 2 + 0.01, 0, 0, 0.02, o.d, o.h, o.color), box(o.w / 2 - 0.01, 0, 0, 0.02, o.d, o.h, o.color), box(0, o.d / 2 - 0.01, 0, o.w, 0.02, o.h, o.color)];
      const n = Math.max(2, Math.round(o.h / 0.35));
      for (let i = 0; i <= n; i++) p.push(box(0, 0, Math.min(o.h - 0.02, i * o.h / n), o.w, o.d, 0.02, o.color));
      return p;
    },
  },
  shelf_board: { label: 'Полка', cat: 'furniture', w: 0.8, d: 0.22, h: 0.03, color: '#f4f4f2', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color)] },
  cat_shelf: {
    label: 'Полка для кошек', cat: 'pets', w: 0.6, d: 0.26, h: 0.04, color: '#6d6e72',
    // opts.corner — угловая полка-четверть круга (прилегает к стене сзади и справа)
    build: o => {
      if (o.opts?.corner) {
        const R = Math.min(o.w, o.d), C = [o.w / 2, o.d / 2], pts = [C];
        for (let k = 0; k <= 12; k++) { const a = Math.PI + k * Math.PI / 24; pts.push([C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R]); }
        return [slab(0, 0, 0, pts, o.h, o.color, 'fabric'), box(o.w / 2 - 0.12, o.d / 2 - 0.02, -0.15, 0.02, 0.02, 0.15, '#222'), box(o.w / 2 - 0.02, o.d / 2 - 0.12, -0.15, 0.02, 0.02, 0.15, '#222')];
      }
      return [box(0, 0, 0, o.w, o.d, o.h, o.color, 'fabric'), box(-o.w / 3, o.d / 2 - 0.02, -0.12, 0.02, 0.02, 0.12, '#222'), box(o.w / 3, o.d / 2 - 0.02, -0.12, 0.02, 0.02, 0.12, '#222')];
    },
  },
  ceiling_drop: {
    label: 'Подвесной потолок (короб)', cat: 'decor', w: 2.0, d: 1.5, h: 0.1, z: 2.6, color: '#f7f7f5',
    // плоский короб под потолком с плавно изогнутым передним краем (перед — сторона -y)
    build: o => {
      const a = Math.min(0.4, o.d * 0.3), pts = [[-o.w / 2, o.d / 2], [o.w / 2, o.d / 2]];
      for (let k = 0; k <= 24; k++) { const x = o.w / 2 - o.w * k / 24, t = (x + o.w / 2) / o.w; pts.push([x, -o.d / 2 + a * (0.5 + 0.5 * Math.cos(Math.PI * t))]); }
      return [slab(0, 0, 0, pts, o.h, o.color)];
    },
  },
  cabinet: {
    label: 'Тумба / пенал', cat: 'furniture', w: 0.45, d: 0.45, h: 0.75, color: '#f4f4f2',
    build: o => {
      const p = [box(0, 0, 0.02, o.w, o.d, o.h - 0.02, o.color)];
      const n = o.h > 1.2 ? 2 : 3;
      for (let i = 0; i < n; i++) p.push(box(0, -o.d / 2 - 0.004, 0.04 + i * (o.h - 0.06) / n, o.w - 0.02, 0.01, (o.h - 0.06) / n - 0.01, '#fbfbfa'));
      return p;
    },
  },
  table_oval: {
    label: 'Стол овальный', cat: 'furniture', w: 1.2, d: 0.8, h: 0.75, color: '#f4f3f0', plan: 'ellipse',
    build: o => [cyl(0, 0, o.h - 0.03, o.w, o.d, 0.03, o.color, 'gloss'), cyl(0, 0, 0, 0.12, 0.12, o.h - 0.03, '#d9d9d6', 'metal'), cyl(0, 0, 0, 0.5, 0.4, 0.02, '#d9d9d6', 'metal')],
  },
  table_book: {
    label: 'Стол-книжка', cat: 'furniture', w: 0.8, d: 0.8, h: 0.75, color: '#f4f3f0',
    // узкая тумба + откидные створки; откинутая створка полуовальная, на выдвижной опоре (opts.open: right | left | both | none)
    build: o => {
      const c = o.color, bw = 0.3, th = 0.025, open = o.opts?.open || 'right', p = [];
      const nOpen = open === 'both' ? 2 : open === 'none' ? 0 : 1, L = nOpen ? (o.w - bw) / nOpen : 0.55;
      const bx = open === 'right' ? -o.w / 2 + bw / 2 : open === 'left' ? o.w / 2 - bw / 2 : 0, bd = o.d - 0.12;
      p.push(box(bx - bw / 2 + 0.01, 0, 0, 0.02, bd, o.h - th, c), box(bx + bw / 2 - 0.01, 0, 0, 0.02, bd, o.h - th, c));
      p.push(box(bx, 0, 0.03, bw, bd, 0.02, c), box(bx, 0, 0.38, bw, bd, 0.02, c), box(bx, bd / 2 - 0.01, 0, bw, 0.02, o.h - th, c));
      p.push(box(bx, 0, o.h - th, bw, o.d, th, c, 'gloss'));
      for (const side of [-1, 1]) {
        const isOpen = open === 'both' || (side > 0 ? open === 'right' : open === 'left'), x0 = bx + side * bw / 2;
        if (isOpen) {
          const a = Math.min(L * 0.75, o.d / 2), xe = x0 + side * (L - a), pts = [[x0, -o.d / 2], [xe, -o.d / 2]];
          for (let k = 1; k < 16; k++) { const t = -Math.PI / 2 + Math.PI * k / 16; pts.push([xe + side * a * Math.cos(t), (o.d / 2) * Math.sin(t)]); }
          pts.push([xe, o.d / 2], [x0, o.d / 2]);
          p.push(slab(0, 0, o.h - th, pts, th, c, 'gloss'));
          const lx = x0 + side * L * 0.55;
          for (const yy of [-1, 1]) p.push(cyl(lx, yy * (o.d / 2 - 0.14), 0, 0.03, 0.03, o.h - th, '#dcdcda', 'metal'));
          p.push(box((x0 + lx) / 2, 0, 0.02, Math.abs(lx - x0), 0.03, 0.02, '#dcdcda', 'metal'));
        } else {
          const hL = Math.min(L, o.h - 0.12);
          p.push(box(x0 + side * 0.013, 0, o.h - th - hL, 0.025, o.d, hL, c));
        }
      }
      return p;
    },
  },
  table: { label: 'Стол', cat: 'furniture', w: 1.2, d: 0.7, h: 0.75, color: '#f4f3f0', build: o => [box(0, 0, o.h - 0.03, o.w, o.d, 0.03, o.color), ...legs4(o.w, o.d, o.h - 0.03, 0.05, '#cfcfcc')] },
  desk: {
    label: 'Стол письменный', cat: 'furniture', w: 1.2, d: 0.65, h: 0.75, color: '#f4f4f2',
    build: o => [box(0, 0, o.h - 0.03, o.w, o.d, 0.03, o.color), box(-o.w / 2 + 0.02, 0, 0, 0.03, o.d - 0.04, o.h - 0.03, o.color), box(o.w / 2 - 0.22, 0, 0, 0.4, o.d - 0.04, o.h - 0.03, o.color), box(o.w / 2 - 0.22, -o.d / 2 + 0.01, 0.05, 0.38, 0.01, o.h - 0.1, '#e6e6e3')],
  },
  desk_l: {
    label: 'Стол угловой', cat: 'furniture', w: 1.8, d: 1.4, h: 0.75, color: '#f4f4f2', plan: 'L',
    build: o => {
      const sd = 0.65, sx = o.opts?.flip ? 1 : -1, p = [];
      p.push(box(0, o.d / 2 - sd / 2, o.h - 0.03, o.w, sd, 0.03, o.color));
      p.push(box(sx * (o.w / 2 - sd / 2), -sd / 2, o.h - 0.03, sd, o.d - sd, 0.03, o.color));
      p.push(box(0, o.d / 2 - sd / 2, o.h - 0.035, o.w + 0.004, sd + 0.004, 0.008, '#222'));
      p.push(box(-sx * (o.w / 2 - 0.02), o.d / 2 - sd / 2, 0, 0.03, sd - 0.05, o.h - 0.03, o.color));
      p.push(box(sx * (o.w / 2 - sd / 2), -o.d / 2 + 0.02, 0, sd - 0.05, 0.03, o.h - 0.03, o.color));
      return p;
    },
  },
  chair_gaming: {
    label: 'Кресло компьютерное', cat: 'furniture', w: 0.65, d: 0.65, h: 1.35, color: '#c8c6c2',
    build: o => {
      const p = [];
      for (let i = 0; i < 5; i++) {
        const a = i * 72 * Math.PI / 180;
        p.push(box(Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0.06, 0.3, 0.04, 0.03, '#1a1a1a', undefined, [0, 0, i * 72]));
        p.push(sph(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.03, 0.06, 0.06, 0.06, '#111'));
      }
      p.push(cyl(0, 0, 0.08, 0.06, 0.06, 0.38, '#222', 'metal'));
      p.push(box(0, -0.02, 0.44, 0.55, 0.52, 0.1, o.color, 'fabric'));
      p.push(box(0, 0.25, 0.5, 0.52, 0.1, o.h - 0.5, o.color, 'fabric', [-10, 0, 0]));
      p.push(box(0, 0.2, o.h - 0.22, 0.26, 0.1, 0.14, '#1d1d1d', 'fabric'));
      p.push(box(0, 0.2, 0.62, 0.3, 0.1, 0.15, '#1d1d1d', 'fabric'));
      p.push(box(-0.29, 0, 0.56, 0.06, 0.3, 0.2, '#1d1d1d'));
      p.push(box(0.29, 0, 0.56, 0.06, 0.3, 0.2, '#1d1d1d'));
      return p;
    },
  },
  stool: {
    label: 'Табурет', cat: 'furniture', w: 0.38, d: 0.38, h: 0.45, color: '#8b8b8e', plan: 'ellipse',
    build: o => [cyl(0, 0, o.h - 0.06, o.w, o.d, 0.06, o.color, 'fabric'), ...legs4(o.w * 0.75, o.d * 0.75, o.h - 0.06, 0.035, o.color2 || '#3a3a3a', 0.02)],
  },
  bench: { label: 'Скамья', cat: 'furniture', w: 1.1, d: 0.3, h: 0.45, color: '#1d1d1d', build: o => [box(0, 0, o.h - 0.08, o.w, o.d, 0.08, o.color, 'fabric'), box(-o.w / 2 + 0.1, 0, 0, 0.06, o.d, o.h - 0.08, '#b22'), box(o.w / 2 - 0.1, 0, 0, 0.06, o.d, o.h - 0.08, '#b22')] },
  piano: {
    label: 'Пианино цифровое', cat: 'furniture', w: 1.35, d: 0.35, h: 0.8, color: '#151515',
    // корпус-консоль на боковых стойках, 88 клавиш, пюпитр, панель управления, педали
    build: o => {
      const c = o.color, p = [], kz = o.h - 0.075, keysW = o.w - 0.12, x0 = -keysW / 2, yk = -o.d / 2 + 0.085;
      p.push(box(0, 0.01, o.h - 0.12, o.w, o.d - 0.02, 0.045, c, 'gloss'));
      for (const sx of [-1, 1]) {
        p.push(box(sx * (o.w / 2 - 0.03), 0.01, o.h - 0.12, 0.06, o.d - 0.02, 0.15, c, 'gloss'));
        p.push(box(sx * (o.w / 2 - 0.05), 0.03, 0, 0.04, o.d - 0.1, o.h - 0.12, c));
        p.push(box(sx * (o.w / 2 - 0.05), -0.02, 0, 0.06, o.d - 0.04, 0.03, c));
      }
      p.push(box(0, o.d / 2 - 0.03, 0.18, o.w - 0.14, 0.015, o.h - 0.32, c));
      p.push(box(0, o.d / 2 - 0.085, o.h - 0.075, o.w - 0.12, 0.17, 0.075, c, 'gloss'));
      // клавиши: 52 белых, 36 чёрных
      p.push(box(0, yk, kz - 0.002, keysW, 0.15, 0.022, '#f7f6f1', 'gloss'));
      const nW = 52, ww = keysW / nW;
      for (let i = 1; i < nW; i++) p.push(box(x0 + ww * i, yk - 0.003, kz, 0.0015, 0.152, 0.021, '#9a9a96'));
      for (let i = 0; i < nW - 1; i++) if ([0, 2, 3, 5, 6].includes(i % 7)) p.push(box(x0 + ww * (i + 1), yk + 0.028, kz + 0.02, ww * 0.55, 0.095, 0.014, '#0b0b0b', 'gloss'));
      p.push(box(0, yk - 0.08, kz - 0.025, o.w - 0.12, 0.012, 0.035, c, 'gloss'));
      // пюпитр и панель
      p.push(box(0, o.d / 2 - 0.06, o.h, o.w * 0.42, 0.012, 0.2, c, 'gloss', [-14, 0, 0]));
      p.push(box(-o.w * 0.34, o.d / 2 - 0.1, o.h, 0.14, 0.04, 0.004, '#2a3a44', 'screen'));
      for (let k = 0; k < 6; k++) p.push(cyl(-o.w * 0.24 + k * 0.03, o.d / 2 - 0.1, o.h, 0.014, 0.014, 0.006, '#555', 'metal'));
      p.push(box(o.w * 0.36, o.d / 2 - 0.12, o.h, 0.1, 0.01, 0.003, '#d33', 'emit'));
      // педали
      p.push(box(0, -0.02, 0.02, 0.32, 0.16, 0.06, c));
      for (const px of [-0.07, 0, 0.07]) p.push(box(px, -0.1, 0.05, 0.035, 0.1, 0.015, '#c8b27a', 'metal'));
      return p;
    },
  },
  piano_bench: {
    label: 'Банкетка для пианино', cat: 'furniture', w: 0.6, d: 0.32, h: 0.48, color: '#151515',
    build: o => {
      const c = o.color, p = [slab(0, 0, o.h - 0.07, roundRect(o.w, o.d, 0.04), 0.07, '#1c1c1c', 'fabric'), box(0, 0, o.h - 0.1, o.w - 0.04, o.d - 0.04, 0.035, c, 'gloss')];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) p.push(box(sx * (o.w / 2 - 0.05), sy * (o.d / 2 - 0.04), 0, 0.04, 0.04, o.h - 0.1, c, 'gloss'));
      p.push(box(0, 0, 0.12, o.w - 0.1, 0.025, 0.03, c));
      return p;
    },
  },
  wall_bars: {
    label: 'Шведская стенка', cat: 'furniture', w: 0.8, d: 0.15, h: 2.5, color: '#f4f4f4',
    build: o => {
      const p = [box(-o.w / 2 + 0.03, 0, 0, 0.06, 0.06, o.h, o.color), box(o.w / 2 - 0.03, 0, 0, 0.06, 0.06, o.h, o.color)];
      for (let z = 0.25; z < o.h - 0.1; z += 0.27) p.push(cylX(0, 0, z, o.w - 0.06, 0.03, '#1f8f8f'));
      p.push(box(0, -0.35, o.h - 0.12, o.w, 0.7, 0.04, o.color));
      p.push(box(-0.15, -0.5, 1.1, 0.04, 0.02, 1.3, '#3c9a4a', 'fabric'));
      return p;
    },
  },
  mirror: { label: 'Зеркало', cat: 'decor', w: 0.6, d: 0.03, h: 0.8, z: 1.0, color: '#b9c5c9', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'mirror')] },

  kitchen_base: {
    label: 'Кухня: нижние шкафы', cat: 'furniture', w: 1.2, d: 0.6, h: 0.9, color: '#f4f4f2', color2: '#8a5f3b',
    build: o => {
      const p = [box(0, 0.04, 0, o.w, o.d - 0.08, 0.1, '#cfcfcc'), box(0, 0.02, 0.1, o.w, o.d - 0.04, o.h - 0.14, o.color), box(0, 0, o.h - 0.04, o.w + 0.004, o.d + 0.01, 0.04, o.color2, 'wood')];
      const n = Math.max(1, Math.round(o.w / 0.6)), mw = o.w / n, fh = o.h - 0.14 - 0.02;
      for (let i = 0; i < n; i++) {
        const x = -o.w / 2 + mw * (i + 0.5);
        for (const [z0, hh] of [[0.105, fh * 0.55], [0.105 + fh * 0.55 + 0.004, fh * 0.45]]) {
          p.push(box(x, -o.d / 2 + 0.01, z0, mw - 0.006, 0.02, hh - 0.004, '#fbfbfa', 'gloss'));
          p.push(box(x, -o.d / 2 - 0.012, z0 + hh - 0.06, mw * 0.55, 0.012, 0.012, '#c9c9c9', 'metal'));
          for (const sx of [-1, 1]) p.push(box(x + sx * mw * 0.27, -o.d / 2 - 0.004, z0 + hh - 0.06, 0.01, 0.016, 0.01, '#c9c9c9', 'metal'));
        }
      }
      return p;
    },
  },
  kitchen_upper: {
    label: 'Шкафы навесные', cat: 'furniture', w: 1.2, d: 0.35, h: 0.75, z: 1.45, color: '#9ea2a5',
    // корпус + фасады без ручек в одной плоскости; opts.lift — по два подъёмных фасада по высоте
    build: o => {
      // opts.shelf — внизу открытая полка (без фасада)
      const t = 0.02, oh = o.opts?.shelf ? Math.min(0.25, o.h * 0.35) : 0, body = shade(o.color, 0.25);
      const p = [box(0, t / 2, oh, o.w, o.d - t, o.h - oh, body)];
      if (oh) p.push(box(0, 0, 0, o.w, o.d, 0.02, '#2b2b2b'), box(-o.w / 2 + 0.01, 0, 0, 0.02, o.d, oh, o.color), box(o.w / 2 - 0.01, 0, 0, 0.02, o.d, oh, o.color), box(0, o.d / 2 - 0.01, 0, o.w, 0.02, oh, body));
      const n = o.opts?.doors || Math.max(1, Math.round(o.w / 0.5)), dw = o.w / n, rows = o.opts?.lift ? 2 : 1, rh = (o.h - oh) / rows;
      for (let i = 0; i < n; i++) for (let r = 0; r < rows; r++)
        p.push(box(-o.w / 2 + dw * (i + 0.5), -o.d / 2 + t / 2, oh + r * rh + 0.002, dw - 0.004, t, rh - 0.004, o.color, 'gloss'));
      return p;
    },
  },
  oven_column: {
    label: 'Пенал с духовкой и нишей для СВЧ', cat: 'appliance', w: 0.6, d: 0.6, h: 2.3, color: '#f4f4f2',
    // снизу два ящика, встроенная духовка, над ней открытая ниша с отдельно стоящей СВЧ (opts.micro !== false), сверху шкаф
    build: o => {
      const c = o.color, inner = shade(c, -0.05), W = o.w, D = o.d, fy = -D / 2 + 0.01, steel = '#c3c5c7', brass = '#c9a24a';
      const oz0 = 0.72, oz1 = 1.32, nz0 = 1.34, nz1 = 1.8, p = [];
      // корпус из панелей: боковины, задняя стенка, глухие блоки ниже и выше ниши
      p.push(box(-W / 2 + 0.01, 0, 0, 0.02, D, o.h, c), box(W / 2 - 0.01, 0, 0, 0.02, D, o.h, c), box(0, D / 2 - 0.01, 0, W, 0.02, o.h, inner));
      p.push(box(0, 0.02, 0, W - 0.04, D - 0.04, nz0, c), box(0, 0.02, nz1, W - 0.04, D - 0.04, o.h - nz1, c));
      p.push(box(0, fy, nz0 - 0.02, W - 0.04, 0.02, 0.02, c), box(0, fy, nz1, W - 0.04, 0.02, 0.02, c));
      // цоколь и два ящика
      p.push(box(0, -D / 2 + 0.05, 0, W - 0.02, 0.02, 0.1, '#cfcfcc'));
      for (const [z0, hh] of [[0.1, 0.3], [0.404, oz0 - 0.404 - 0.004]]) {
        p.push(box(0, fy, z0, W - 0.006, 0.02, hh, '#fbfbfa', 'gloss'));
        p.push(box(0, -D / 2 - 0.012, z0 + hh - 0.06, W * 0.55, 0.012, 0.012, '#c9c9c9', 'metal'));
      }
      // духовка: стальная рамка, панель управления с ручками и дисплеем, тёмное стекло, ручка-рейлинг
      p.push(box(0, -D / 2 - 0.004, oz0 + 0.002, W - 0.01, 0.02, oz1 - oz0 - 0.004, steel, 'metal'));
      p.push(box(0, -D / 2 - 0.016, oz1 - 0.1, W - 0.03, 0.006, 0.085, '#141416', 'gloss'));
      for (const kx of [-0.2, 0.2]) p.push(cylY(kx, -D / 2 - 0.03, oz1 - 0.057, 0.025, 0.038, '#2b2b2d', 'metal'), cylY(kx, -D / 2 - 0.044, oz1 - 0.057, 0.004, 0.03, steel, 'metal'));
      p.push(box(0, -D / 2 - 0.02, oz1 - 0.07, 0.1, 0.004, 0.025, '#ff8a3c', 'emit'));
      p.push(box(0, -D / 2 - 0.016, oz0 + 0.03, W - 0.05, 0.006, 0.43, '#0b0c0e', 'screen'));
      p.push(box(0, -D / 2 - 0.02, oz0 + 0.1, W - 0.16, 0.004, 0.27, '#1d2024', 'glass'));
      p.push(cylX(0, -D / 2 - 0.055, oz0 + 0.43, W - 0.12, 0.018, steel, 'metal'));
      for (const sx of [-1, 1]) p.push(box(sx * (W / 2 - 0.08), -D / 2 - 0.035, oz0 + 0.42, 0.015, 0.04, 0.02, steel, 'metal'));
      // СВЧ в нише: светлый ретро-корпус, окно дверцы, панель с латунными ручками, латунная ручка дверцы
      if (o.opts?.micro !== false) {
        const mw = Math.min(0.48, W - 0.08), md = Math.min(0.36, D - 0.1), mh = Math.min(0.28, nz1 - nz0 - 0.08), my = -D / 2 + 0.04 + md / 2, mz = nz0 + 0.012, mf = my - md / 2;
        p.push(box(0, my, mz, mw, md, mh, '#f1ece2', 'gloss'));
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) p.push(cyl(sx * (mw / 2 - 0.04), my + sy * (md / 2 - 0.04), nz0, 0.025, 0.025, 0.012, '#bba066', 'metal'));
        const dw = mw - 0.14, dx = -mw / 2 + 0.01 + dw / 2;
        p.push(box(dx, mf - 0.004, mz + 0.015, dw, 0.008, mh - 0.03, '#e9e2d4', 'gloss'));
        p.push(box(dx - 0.01, mf - 0.009, mz + 0.045, dw - 0.07, 0.004, mh - 0.09, '#121417', 'screen'));
        p.push(box(dx - 0.01, mf - 0.011, mz + 0.04, dw - 0.06, 0.002, 0.006, brass, 'metal'), box(dx - 0.01, mf - 0.011, mz + mh - 0.046, dw - 0.06, 0.002, 0.006, brass, 'metal'));
        p.push(cyl(dx + dw / 2 - 0.025, mf - 0.03, mz + 0.05, 0.016, 0.016, mh - 0.1, brass, 'metal'));
        for (const zz of [mz + 0.04, mz + mh - 0.06]) p.push(box(dx + dw / 2 - 0.025, mf - 0.018, zz, 0.012, 0.024, 0.012, brass, 'metal'));
        const kx = mw / 2 - 0.065;
        for (const kz of [mz + mh * 0.68, mz + mh * 0.3]) {
          p.push(cylY(kx, mf - 0.01, kz, 0.02, 0.06, brass, 'metal'), cylY(kx, mf - 0.03, kz, 0.02, 0.045, '#f6f1e7', 'gloss'));
          p.push(box(kx, mf - 0.042, kz, 0.006, 0.004, 0.035, brass, 'metal'));
        }
      }
      // верхний шкаф
      p.push(box(0, fy, nz1 + 0.023, W - 0.006, 0.02, o.h - nz1 - 0.026, '#fbfbfa', 'gloss'));
      p.push(box(W / 2 - 0.06, -D / 2 - 0.012, nz1 + 0.06, 0.012, 0.012, 0.2, '#c9c9c9', 'metal'));
      return p;
    },
  },
  fridge: {
    label: 'Холодильник', cat: 'appliance', w: 0.6, d: 0.65, h: 2.0, color: '#e7e1d6',
    build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'gloss'), box(0, -o.d / 2 - 0.003, 0.72, o.w - 0.01, 0.006, 0.006, '#999'), box(0, -o.d / 2 - 0.025, 0.66, o.w - 0.2, 0.025, 0.025, '#bbb', 'metal')],
  },
  hob: { label: 'Варочная панель', cat: 'appliance', w: 0.58, d: 0.5, h: 0.03, color: '#151515', build: o => [box(0, 0, 0, o.w, o.d, 0.01, o.color, 'screen'), ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => cyl(a * o.w / 4, b * o.d / 4, 0.01, 0.12, 0.12, 0.02, '#333', 'metal'))] },
  hood: { label: 'Вытяжка наклонная', cat: 'appliance', w: 0.6, d: 0.35, h: 0.5, color: '#151515', build: o => [box(0, 0.02, 0, o.w, 0.04, o.h, o.color, 'screen', [35, 0, 0]), box(0, o.d / 2 - 0.1, o.h * 0.85, 0.26, 0.2, 0.32, '#1c1c1c')] },
  sink_kitchen: { label: 'Мойка', cat: 'plumbing', w: 0.5, d: 0.45, h: 0.3, color: '#222', build: o => [box(0, 0, -0.005, o.w, o.d, 0.01, o.color), box(0, 0.16, 0, 0.04, 0.04, 0.3, '#b0b0b0', 'metal'), box(0, 0.08, 0.28, 0.03, 0.18, 0.03, '#b0b0b0', 'metal')] },
  coffee: { label: 'Кофемашина', cat: 'appliance', w: 0.25, d: 0.4, h: 0.38, color: '#151515', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'gloss')] },
  washer: {
    label: 'Стиральная машина', cat: 'appliance', w: 0.6, d: 0.55, h: 0.85, color: '#f4f4f4',
    build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color), box(0, -o.d / 2 - 0.005, o.h - 0.15, o.w - 0.02, 0.01, 0.12, '#1a1a1a', 'screen'), cylY(0, -o.d / 2 - 0.01, 0.4, 0.03, 0.36, '#2b3036', 'glass'), cylY(0, -o.d / 2 - 0.005, 0.4, 0.02, 0.42, '#aaa', 'metal')],
  },
  boiler: { label: 'Газовый котёл', cat: 'appliance', w: 0.42, d: 0.33, h: 0.72, color: '#f6f6f5', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'gloss'), box(0, -o.d / 2 - 0.004, 0.12, 0.12, 0.01, 0.1, '#1d6f3a', 'screen'), cyl(0.12, 0.02, o.h, 0.1, 0.1, 0.25, '#e0e0e0', 'metal')] },
  inverter: { label: 'Инвертор', cat: 'appliance', w: 0.36, d: 0.12, h: 0.48, color: '#ecebe6', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color), box(0, -o.d / 2 - 0.003, o.h - 0.16, 0.1, 0.005, 0.08, '#2a4f9a', 'screen'), box(0, 0, o.h, o.w * 0.8, o.d, 0.1, '#222')] },
  el_panel: { label: 'Электрощит', cat: 'appliance', w: 0.32, d: 0.06, h: 0.38, color: '#e8e8e8', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color), box(0, -o.d / 2 - 0.004, 0.03, o.w - 0.05, 0.008, o.h - 0.06, '#4a6070', 'glass')] },
  battery: { label: 'Аккумулятор', cat: 'appliance', w: 0.45, d: 0.35, h: 0.75, color: '#f5f5f4', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color), cylY(0, -o.d / 2 - 0.003, 0.42, 0.01, 0.13, '#333')] },
  tv: {
    label: 'Телевизор (на стене)', cat: 'appliance', w: 1.0, d: 0.06, h: 0.6, z: 1.3, color: '#111',
    build: o => [box(0, 0.01, 0, o.w, o.d - 0.02, o.h, '#1a1a1a', 'gloss'), box(0, -o.d / 2 + 0.006, 0.012, o.w - 0.024, 0.006, o.h - 0.024, '#05070a', 'screen'), box(0, -o.d / 2 + 0.004, -0.012, 0.06, 0.01, 0.012, '#333'), box(0, o.d / 2 + 0.03, o.h * 0.3, 0.3, 0.06, 0.3, '#222')],
  },
  monitor: {
    label: 'Монитор', cat: 'appliance', w: 0.55, d: 0.18, h: 0.45, color: '#111',
    build: o => [box(0, 0.05, 0.12, o.w, 0.025, o.h - 0.12, o.color, 'gloss'), box(0, 0.037, 0.13, o.w - 0.02, 0.003, o.h - 0.15, '#0a1220', 'screen'), box(0, 0.075, 0, 0.05, 0.035, 0.26, '#2a2a2a', 'metal'), slab(0, 0.03, 0, roundRect(0.24, 0.16, 0.04), 0.012, '#2a2a2a', 'metal')],
  },
  laptop: { label: 'Ноутбук', cat: 'appliance', w: 0.36, d: 0.25, h: 0.24, color: '#222', build: o => [box(0, 0, 0, o.w, o.d, 0.02, o.color), box(0, o.d / 2, 0.01, o.w, 0.012, 0.23, o.color, 'screen', [-15, 0, 0])] },
  desk_lamp: {
    label: 'Лампа настольная', cat: 'light', w: 0.2, d: 0.3, h: 0.6, color: '#111',
    // архитекторская лампа: основание, два плеча с шарнирами, конусный плафон
    build: o => {
      const c = o.color, arm = (p0, p1, dia) => { const dy = p1[1] - p0[1], dz = p1[2] - p0[2], L = Math.hypot(dy, dz); return { t: 'cyl', p: [0, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2], s: [dia, dia, L], c, m: 'metal', r: [-Math.atan2(dy, dz) * 180 / Math.PI, 0, 0] }; };
      const A = [0, 0.05, 0.03], B = [0, 0.1, 0.38], C = [0, -0.15, 0.5];
      return [
        cyl(0, 0.05, 0, 0.16, 0.16, 0.025, c, 'gloss'), sph(...A, 0.035, 0.035, 0.035, c, 'metal'),
        arm(A, B, 0.014), sph(...B, 0.03, 0.03, 0.03, c, 'metal'), arm(B, C, 0.014), sph(...C, 0.035, 0.035, 0.035, c, 'metal'),
        { t: 'cyl', p: [0, -0.18, 0.45], s: [0.1, 0.1, 0.12], c, m: 'gloss', r: [150, 0, 0] },
        { t: 'cyl', p: [0, -0.205, 0.405], s: [0.12, 0.12, 0.04], c, m: 'gloss', r: [150, 0, 0] },
        { t: 'cyl', p: [0, -0.215, 0.388], s: [0.09, 0.09, 0.006], c: '#fff6d8', m: 'emit', r: [150, 0, 0] },
      ];
    },
  },
  ac: { label: 'Кондиционер', cat: 'appliance', w: 0.85, d: 0.22, h: 0.29, z: 2.2, color: '#f7f7f7', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'gloss'), box(0, -o.d / 2 - 0.002, 0.04, o.w - 0.06, 0.006, 0.03, '#cfcfcf')] },
  speaker: { label: 'Колонка', cat: 'appliance', w: 0.3, d: 0.3, h: 0.45, color: '#1b1b1b', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color)] },

  router: {
    label: 'Wi-Fi роутер (на стене)', cat: 'appliance', w: 0.2, d: 0.035, h: 0.15, z: 1.5, color: '#111111',
    // висит вертикально, антенны торчат вбок
    build: o => {
      const p = [box(0, 0, 0, o.w, o.d, o.h, o.color, 'gloss')];
      for (let k = 0; k < 4; k++) {
        p.push(cylX(-o.w / 2 - 0.085, 0, 0.025 + k * (o.h - 0.05) / 3, 0.17, 0.013, o.color));
        p.push(box(-o.w / 2 - 0.004, 0, 0.018 + k * (o.h - 0.05) / 3, 0.01, 0.02, 0.014, '#222'));
      }
      for (let k = 0; k < 5; k++) p.push(box(o.w / 2 - 0.03 - k * 0.022, -o.d / 2 - 0.002, o.h * 0.5, 0.008, 0.004, 0.008, k ? '#3c6' : '#3af', 'emit'));
      p.push(box(o.w / 2 - 0.02, 0, o.h, 0.006, 0.006, 0.12, '#ddd'));
      return p;
    },
  },
  cube_shelf: {
    label: 'Стеллаж-ячейки', cat: 'furniture', w: 0.7, d: 0.4, h: 0.7, color: '#f4f4f2',
    // открытые квадратные ячейки (opts.cols × opts.rows)
    build: o => {
      const c = o.color, t = 0.02, cols = o.opts?.cols || 2, rows = o.opts?.rows || 2, p = [];
      p.push(box(0, 0, 0, o.w, o.d, t, c), box(0, 0, o.h - t, o.w, o.d, t, c), box(0, o.d / 2 - 0.005, 0, o.w, 0.01, o.h, shade(c, -0.05)));
      for (let i = 0; i <= cols; i++) p.push(box(-o.w / 2 + t / 2 + (o.w - t) * i / cols, 0, 0, t, o.d, o.h, c));
      for (let j = 1; j < rows; j++) p.push(box(0, 0, (o.h - t) * j / rows, o.w, o.d, t, c));
      return p;
    },
  },
  bathtub: {
    label: 'Ванна', cat: 'plumbing', w: 1.7, d: 0.72, h: 0.58, color: '#fbfbfb',
    build: o => {
      const t = 0.07, c = o.color, p = [];
      p.push(box(0, 0, 0, o.w, o.d, 0.12, c));
      p.push(box(0, -o.d / 2 + t / 2, 0, o.w, t, o.h - 0.03, c, 'gloss'), box(0, o.d / 2 - t / 2, 0, o.w, t, o.h - 0.03, c, 'gloss'));
      p.push(box(-o.w / 2 + t / 2, 0, 0, t, o.d, o.h - 0.03, c, 'gloss'), box(o.w / 2 - t / 2, 0, 0, t, o.d, o.h - 0.03, c, 'gloss'));
      // бортик со скруглёнными углами и скруглённая чаша
      p.push(slab(0, 0, o.h - 0.03, roundRect(o.w, o.d, 0.06), 0.03, c, 'gloss'));
      p.push(slab(0, 0, o.h - 0.028, roundRect(o.w - 2 * t, o.d - 2 * t, 0.16), 0.031, '#eef3f6', 'gloss'));
      p.push(slab(0, 0, 0.12, roundRect(o.w - 2 * t - 0.1, o.d - 2 * t - 0.08, 0.14), 0.02, '#eef3f6', 'gloss'));
      p.push(cyl(-o.w / 2 + 0.2, 0, 0.14, 0.06, 0.06, 0.004, '#c8c8c8', 'metal'));
      p.push(cylX(-o.w / 2 + t + 0.003, 0, o.h - 0.15, 0.006, 0.06, '#c8c8c8', 'metal'));
      // экран под ванной
      p.push(box(0, -o.d / 2 - 0.005, 0.02, o.w, 0.01, o.h - 0.06, '#d7d1c8'));
      return p;
    },
  },
  shower: { label: 'Душевая стойка', cat: 'plumbing', w: 0.3, d: 0.08, h: 2.0, color: '#c0c4c8', build: o => [cyl(0, 0, 0.7, 0.025, 0.025, o.h - 0.7, o.color, 'metal'), cyl(0, -0.15, o.h, 0.25, 0.25, 0.02, o.color, 'metal'), box(0, -0.08, o.h - 0.01, 0.02, 0.16, 0.02, o.color, 'metal'), box(0, -0.04, 0.75, 0.2, 0.06, 0.06, o.color, 'metal'), box(0.15, -0.05, 1.2, 0.18, 0.1, 0.35, '#3a3f4a')] },
  curtain_shower: { label: 'Шторка для ванны', cat: 'decor', w: 1.6, d: 0.03, h: 1.6, color: '#f2efe8', build: o => [box(0, 0, 0, o.w, 0.006, o.h, o.color, 'film'), box(0, 0, o.h, o.w, 0.02, 0.02, '#bbb', 'metal')] },
  vanity: {
    label: 'Раковина с тумбой', cat: 'plumbing', w: 0.65, d: 0.45, h: 0.85, color: '#f7f7f7',
    build: o => {
      const c = o.color, p = [box(0, 0.01, 0.15, o.w - 0.01, o.d - 0.03, o.h - 0.27, c)];
      // два ящика с ручками
      for (const [z0, hh] of [[0.15, 0.3], [0.455, o.h - 0.12 - 0.455]]) {
        p.push(box(0, -o.d / 2 + 0.01, z0 + 0.003, o.w - 0.012, 0.02, hh - 0.006, c, 'gloss'));
        p.push(box(0, -o.d / 2 - 0.006, z0 + hh - 0.05, o.w * 0.4, 0.012, 0.012, '#c9c9c9', 'metal'));
      }
      p.push(slab(0, 0, o.h - 0.12, roundRect(o.w + 0.02, o.d + 0.02, 0.03), 0.12, '#ffffff', 'gloss'));
      p.push(slab(0, -0.03, o.h - 0.005, roundRect(o.w - 0.14, o.d - 0.18, 0.08), 0.01, '#e8eef0', 'gloss'));
      // смеситель
      p.push(cyl(0, o.d / 2 - 0.06, o.h, 0.045, 0.045, 0.14, '#c8c8c8', 'metal'), cylY(0, o.d / 2 - 0.12, o.h + 0.13, 0.13, 0.025, '#c8c8c8', 'metal'), box(0, o.d / 2 - 0.05, o.h + 0.15, 0.015, 0.09, 0.012, '#c8c8c8', 'metal'));
      // зеркало в тонкой раме и подсветка
      p.push(box(0, o.d / 2 - 0.012, o.h + 0.25, o.w + 0.12, 0.016, 0.77, '#d6d6d4'));
      p.push(box(0, o.d / 2 - 0.022, o.h + 0.27, o.w + 0.08, 0.006, 0.73, '#b9c5c9', 'mirror'));
      p.push(box(0, o.d / 2 - 0.03, o.h + 1.04, o.w * 0.6, 0.04, 0.03, '#fff6e0', 'emit'));
      return p;
    },
  },
  sink_wall: {
    label: 'Раковина подвесная', cat: 'plumbing', w: 0.45, d: 0.35, h: 0.85, color: '#ffffff',
    build: o => [
      slab(0, 0, o.h - 0.14, roundRect(o.w, o.d, 0.05), 0.14, o.color, 'gloss'),
      slab(0, -0.02, o.h - 0.004, roundRect(o.w - 0.1, o.d - 0.12, 0.06), 0.01, '#e6eef1', 'gloss'),
      cyl(0, o.d / 2 - 0.05, o.h, 0.04, 0.04, 0.13, '#c8c8c8', 'metal'), cylY(0, o.d / 2 - 0.1, o.h + 0.12, 0.11, 0.022, '#c8c8c8', 'metal'),
      cyl(0, o.d / 2 - 0.12, o.h - 0.5, 0.05, 0.05, 0.36, '#d8d8d8', 'metal'),
      box(0, o.d / 2 - 0.012, o.h + 0.22, o.w + 0.12, 0.016, 0.77, '#d6d6d4'),
      box(0, o.d / 2 - 0.022, o.h + 0.24, o.w + 0.08, 0.006, 0.73, '#b9c5c9', 'mirror'),
    ],
  },
  toilet: {
    label: 'Унитаз', cat: 'plumbing', w: 0.38, d: 0.65, h: 0.8, color: '#fbfbfb',
    build: o => [
      cyl(0, -0.06, 0, 0.26, 0.36, 0.2, o.color, 'gloss'), cyl(0, -0.08, 0.18, 0.36, 0.48, 0.2, o.color, 'gloss'),
      slab(0, 0, 0.38, seatShape(o.w - 0.01, o.d / 2 - 0.2, -o.d / 2 + 0.02, o.d / 2 - 0.34), 0.02, '#f4f4f4', 'gloss'),
      slab(0, 0, 0.4, seatShape(o.w - 0.02, o.d / 2 - 0.2, -o.d / 2 + 0.03, o.d / 2 - 0.34), 0.022, '#ffffff', 'gloss'),
      slab(0, o.d / 2 - 0.1, 0.32, roundRect(o.w, 0.18, 0.04), o.h - 0.34, o.color, 'gloss'),
      slab(0, o.d / 2 - 0.1, o.h - 0.02, roundRect(o.w + 0.01, 0.19, 0.045), 0.025, '#ffffff', 'gloss'),
      cyl(0, o.d / 2 - 0.1, o.h + 0.005, 0.05, 0.05, 0.008, '#cfcfcf', 'metal'),
    ],
  },
  toilet_wall: {
    label: 'Унитаз подвесной', cat: 'plumbing', w: 0.37, d: 0.53, h: 0.42, color: '#fbfbfb',
    build: o => [
      cyl(0, -0.02, 0.15, o.w, o.d - 0.02, 0.23, o.color, 'gloss'), box(0, o.d / 2 - 0.07, 0.17, o.w * 0.7, 0.14, 0.2, o.color, 'gloss'),
      slab(0, 0, 0.38, seatShape(o.w, o.d / 2 - 0.02, -o.d / 2 + 0.01, o.d / 2 - 0.16), 0.018, '#f4f4f4', 'gloss'),
      slab(0, 0.005, 0.398, seatShape(o.w - 0.01, o.d / 2 - 0.02, -o.d / 2 + 0.02, o.d / 2 - 0.16), 0.022, '#ffffff', 'gloss'),
      box(0, o.d / 2 - 0.035, 0.4, 0.2, 0.03, 0.03, '#d9d9d9', 'metal'),
    ],
  },
  install_box: { label: 'Короб инсталляции', cat: 'plumbing', w: 1.2, d: 0.25, h: 1.1, color: '#cfc8bd', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color), box(0, -o.d / 2 - 0.004, o.h - 0.32, 0.25, 0.01, 0.15, '#f4f4f4')] },
  paper_stack: { label: 'Туалетная бумага', cat: 'decor', w: 0.4, d: 0.12, h: 0.45, color: '#fafafa', build: o => { const p = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) p.push(cyl(-0.12 + i * 0.12, 0, j * 0.11, 0.11, 0.11, 0.1, o.color)); return p; } },
  radiator: {
    label: 'Радиатор', cat: 'appliance', w: 0.8, d: 0.09, h: 0.5, z: 0.15, color: '#f6f6f6',
    build: o => { const p = [box(0, 0.02, 0, o.w, 0.04, o.h, o.color)]; for (let x = -o.w / 2 + 0.03; x < o.w / 2; x += 0.05) p.push(box(x, -0.02, 0.02, 0.012, 0.05, o.h - 0.04, o.color)); return p; },
  },
  towel_rail: {
    label: 'Полотенцесушитель (полка)', cat: 'plumbing', w: 0.6, d: 0.25, h: 0.3, z: 1.1, color: '#c3c6c9', color2: '#1f2c4d',
    // хромированная полка-сушитель: верх из прутков, внизу перекладина; opts.towel — полотенце
    build: o => {
      const c = o.color, p = [];
      for (let k = 0; k < 4; k++) p.push(cylX(0, o.d / 2 - 0.05 - k * (o.d - 0.08) / 3, o.h, o.w, 0.016, c, 'metal'));
      p.push(cylX(0, -o.d / 2 + 0.03, 0.02, o.w, 0.022, c, 'metal'));
      for (const sx of [-1, 1]) {
        p.push(cyl(sx * o.w / 2, -o.d / 2 + 0.03, 0.02, 0.022, 0.022, o.h - 0.02, c, 'metal'));
        p.push(cylY(sx * o.w / 2, 0, o.h, o.d - 0.02, 0.022, c, 'metal'));
        p.push(cylY(sx * (o.w / 2 - 0.03), o.d / 2 - 0.03, o.h - 0.03, 0.06, 0.035, c, 'metal'));
      }
      if (o.opts?.towel !== false) p.push(box(0, -o.d / 2 + 0.035, -0.35, o.w * 0.8, 0.03, o.h + 0.36, o.color2 || '#ddd', 'fabric'));
      return p;
    },
  },
  laundry_basket: { label: 'Корзина для белья', cat: 'decor', w: 0.4, d: 0.4, h: 0.6, color: '#9fd8c0', plan: 'ellipse', build: o => [cyl(0, 0, 0, o.w, o.d, o.h, o.color), cyl(0, 0, o.h, o.w * 0.9, o.d * 0.9, 0.15, '#eee'), sph(0, 0, o.h + 0.17, 0.3, 0.25, 0.1, '#222', 'fabric')] },

  floor_lamp: { label: 'Торшер', cat: 'light', w: 0.4, d: 0.4, h: 1.6, color: '#d8c9a8', plan: 'ellipse', build: o => [cyl(0, 0, 0, 0.3, 0.3, 0.03, '#333', 'metal'), cyl(0, 0, 0.03, 0.025, 0.025, o.h - 0.3, '#333', 'metal'), cyl(0, 0, o.h - 0.32, o.w, o.d, 0.3, o.color, 'emit')] },
  ceiling_lamp: { label: 'Люстра', cat: 'light', w: 0.5, d: 0.5, h: 0.15, z: 2.55, color: '#ffffff', plan: 'ellipse', build: o => [cyl(0, 0, 0, o.w, o.d, o.h, o.color, 'emit')] },
  spot: { label: 'Точечный светильник', cat: 'light', w: 0.1, d: 0.1, h: 0.02, z: 2.67, color: '#ffffff', plan: 'ellipse', build: o => [cyl(0, 0, 0, o.w, o.d, o.h, o.color, 'emit')] },
  picture: { label: 'Картина / постер', cat: 'decor', w: 0.5, d: 0.02, h: 0.7, z: 1.3, color: '#8a1c1c', build: o => [box(0, 0, 0, o.w, o.d, o.h, '#1a1a1a'), box(0, -0.006, 0.02, o.w - 0.04, o.d, o.h - 0.04, o.color)] },
  worldmap: {
    label: 'Карта мира (дерево)', cat: 'decor', w: 1.9, d: 0.03, h: 1.1, z: 1.0, color: '#3a2a22',
    // деревянная карта: материки — отдельные фигурные пластины с отступом от стены
    build: o => {
      const miller = la => 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * la * Math.PI / 180));
      const y0 = miller(-83), y1 = miller(84), kx = o.w / 360, kz = o.h / (y1 - y0), th = 0.008, yy = o.d / 2 - 0.014;
      const pr = ([lo, la]) => [lo * kx, (miller(la) - y0) * kz];
      const p = LANDS.map(poly => ext(0, yy, 0, poly.map(pr), th, o.color, 'wood'));
      const [cx, cz] = pr([-30, 30]), R = o.w * 0.035, star = [];
      for (let k = 0; k < 16; k++) { const a = Math.PI / 2 + k * Math.PI / 8, rr = k % 4 === 0 ? R : k % 2 === 0 ? R * 0.55 : R * 0.18; star.push([cx + Math.cos(a) * rr, cz + Math.sin(a) * rr]); }
      p.push(ext(0, yy, 0, star, th, o.color, 'wood'));
      return p;
    },
  },
  rug: { label: 'Ковёр / коврик', cat: 'decor', w: 1.2, d: 0.8, h: 0.012, color: '#8a7a6a', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'fabric')] },
  curtain: {
    label: 'Штора', cat: 'decor', w: 1.0, d: 0.12, h: 2.55, color: '#1f5a5c',
    // opts.open — раздвинута (собрана к краю opts.side: 'left' | 'right')
    build: o => {
      const p = [], open = !!o.opts?.open, side = o.opts?.side === 'left' ? -1 : 1, n = Math.max(3, Math.round(o.w / 0.12));
      const W = open ? Math.max(0.2, o.w * 0.26) : o.w, cx = open ? side * (o.w / 2 - W / 2) : 0, amp = open ? 0.04 : 0.02;
      for (let i = 0; i < n; i++) p.push(box(cx - W / 2 + (W / n) * (i + 0.5), (i % 2 ? amp : -amp), 0.02, W / n + 0.01, open ? 0.07 : 0.05, o.h - 0.02, o.color, 'fabric'));
      p.push(cylX(0, 0, o.h + 0.01, o.w + 0.04, 0.02, '#8a8f92', 'metal'));
      return p;
    },
  },
  blanket: { label: 'Плед / одеяло', cat: 'decor', w: 0.8, d: 0.6, h: 0.12, color: '#8c2a35', color2: '#2b2b2b', build: o => [box(0, 0, 0, o.w, o.d, 0.04, o.color, 'fabric'), sph(o.w * 0.15, -o.d * 0.1, 0.05, o.w * 0.6, o.d * 0.5, o.h, o.color2, 'fabric'), box(0, -o.d / 2, -0.25, o.w, 0.02, 0.28, o.color, 'fabric')] },
  plant: { label: 'Растение', cat: 'decor', w: 0.4, d: 0.4, h: 0.9, color: '#3f7f3a', plan: 'ellipse', build: o => [cyl(0, 0, 0, 0.3, 0.3, 0.3, '#ddd'), sph(0, 0, 0.3 + (o.h - 0.3) / 2, o.w, o.d, o.h - 0.3, o.color, 'fabric')] },

  scratcher: { label: 'Когтеточка', cat: 'pets', w: 0.6, d: 0.25, h: 0.12, color: '#6a5a46', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color, 'fabric', [0, -8, 0])] },
  bowl: { label: 'Миски', cat: 'pets', w: 0.4, d: 0.2, h: 0.08, color: '#ffffff', build: o => [cyl(-o.w / 4, 0, 0, 0.17, 0.17, 0.06, o.color), cyl(o.w / 4, 0, 0, 0.15, 0.15, 0.08, '#c9a36b')] },
  litter: { label: 'Лоток', cat: 'pets', w: 0.55, d: 0.42, h: 0.14, color: '#2b7bd6', build: o => [box(0, 0, 0, o.w, o.d, o.h, o.color), box(0, 0, o.h - 0.02, o.w - 0.06, o.d - 0.06, 0.03, '#c9a564')] },

  clothes: { label: 'Куча одежды', cat: 'clutter', w: 0.8, d: 0.6, h: 0.3, build: o => clothesPile(o, o.color ? [o.color] : null) },
  shoes: {
    label: 'Обувь', cat: 'clutter', w: 0.7, d: 0.5, h: 0.12,
    build: o => {
      const R = rng(o.id + 's'), p = [], cols = ['#1c1c1c', '#d8d4cc', '#2d6fd6', '#6b4b33', '#e9e9e9', '#3a3a3a'];
      const n = Math.max(2, Math.round(o.w * o.d * 12));
      for (let i = 0; i < n; i++) {
        const x = (R() - 0.5) * (o.w - 0.15), y = (R() - 0.5) * (o.d - 0.15), c = cols[Math.floor(R() * cols.length)], a = R() * 180;
        p.push(box(x, y, 0, 0.1, 0.28, 0.06 + R() * 0.06, c, 'fabric', [0, 0, a]));
        p.push(box(x + 0.12 * Math.cos(a * Math.PI / 180), y + 0.12 * Math.sin(a * Math.PI / 180), 0, 0.1, 0.28, 0.06 + R() * 0.05, c, 'fabric', [0, 0, a + (R() - 0.5) * 30]));
      }
      return p;
    },
  },
  barbell: { label: 'Штанга', cat: 'clutter', w: 1.4, d: 0.32, h: 0.32, color: '#151515', build: o => [cylX(0, 0, 0.16, o.w, 0.03, '#9a9a9a', 'metal'), cylX(-o.w / 2 + 0.25, 0, 0.16, 0.1, 0.32, o.color), cylX(o.w / 2 - 0.25, 0, 0.16, 0.1, 0.32, o.color), cylX(0, 0, 0.16, 0.5, 0.05, '#222')] },
  dumbbells: { label: 'Гантели', cat: 'clutter', w: 0.45, d: 0.3, h: 0.15, color: '#151515', build: o => [cylX(0, -0.07, 0.07, 0.4, 0.03, '#888', 'metal'), cylX(-0.13, -0.07, 0.07, 0.06, 0.14, o.color), cylX(0.13, -0.07, 0.07, 0.06, 0.14, o.color), cylX(0, 0.08, 0.07, 0.4, 0.03, '#888', 'metal'), cylX(-0.13, 0.08, 0.07, 0.06, 0.14, o.color), cylX(0.13, 0.08, 0.07, 0.06, 0.14, o.color)] },
  bottle: { label: 'Бутыль 19 л', cat: 'clutter', w: 0.28, d: 0.28, h: 0.5, color: '#4f7fbf', plan: 'ellipse', build: o => [cyl(0, 0, 0, o.w, o.d, o.h - 0.1, o.color, 'glass'), cyl(0, 0, o.h - 0.1, 0.06, 0.06, 0.1, '#3a6aa8', 'glass')] },
  bottles_small: { label: 'Бутылки', cat: 'clutter', w: 0.4, d: 0.3, h: 0.3, color: '#cfe3ef', build: o => { const R = rng(o.id), p = []; for (let i = 0; i < 4; i++) p.push(cyl((R() - 0.5) * o.w, (R() - 0.5) * o.d, 0, 0.08, 0.08, 0.25 + R() * 0.08, o.color, 'glass', i % 2 ? [90, 0, R() * 180] : undefined)); return p; } },
  bags: { label: 'Пакеты / коробки', cat: 'clutter', w: 0.6, d: 0.4, h: 0.3, color: '#d8c3a0', build: o => { const R = rng(o.id + 'b'), p = [], cols = [o.color, '#c62828', '#f2f2f2', '#8d6e63', '#222']; for (let i = 0; i < 4; i++) p.push(box((R() - 0.5) * o.w * 0.6, (R() - 0.5) * o.d * 0.5, 0, 0.15 + R() * 0.2, 0.12 + R() * 0.15, 0.1 + R() * (o.h - 0.1), cols[i % cols.length], 'fabric', [0, 0, R() * 40])); return p; } },
  basin: { label: 'Таз на табурете', cat: 'clutter', w: 0.42, d: 0.34, h: 0.5, color: '#7ed321', build: o => [box(0, 0, 0, 0.36, 0.28, 0.36, '#4a4a4a'), box(0, 0, 0.36, o.w, o.d, 0.13, o.color, 'gloss'), cyl(0.1, 0.05, 0.36, 0.1, 0.1, 0.18, '#c9c0b0')] },
  mop: { label: 'Швабра с ведром', cat: 'clutter', w: 0.3, d: 0.3, h: 1.3, color: '#c62828', build: o => [cyl(0, 0, 0, 0.28, 0.28, 0.27, '#1a1a1a'), box(0, 0.05, 0.27, 0.2, 0.05, 0.04, o.color), cyl(0, 0.06, 0.1, 0.025, 0.025, o.h - 0.1, o.color, undefined, [8, 0, 0])] },
  roller: { label: 'Массажный ролик', cat: 'clutter', w: 0.33, d: 0.14, h: 0.14, color: '#2a62c9', build: o => [cylX(0, 0, 0.07, o.w, 0.14, o.color)] },
};

// Добавить параметры по умолчанию к предмету
export function resolve(it) {
  const k = KINDS[it.kind] || KINDS.box;
  return {
    ...it,
    cat: it.cat || k.cat,
    w: it.w ?? k.w, d: it.d ?? k.d, h: it.h ?? k.h,
    z: it.z ?? k.z ?? 0,
    rot: it.rot ?? 0,
    color: it.color ?? k.color ?? '#cccccc',
    color2: it.color2 ?? k.color2,
  };
}

export function buildParts(it) {
  const o = resolve(it);
  const k = KINDS[o.kind] || KINDS.box;
  try { return k.build(o).filter(Boolean); } catch (e) { console.warn('build fail', o.id, e); return [box(0, 0, 0, o.w, o.d, o.h, o.color)]; }
}

export const planShape = it => (KINDS[it.kind] || {}).plan || 'rect';
