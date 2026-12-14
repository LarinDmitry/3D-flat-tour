// 2D-план квартиры (SVG) с редактированием.
import { store, on, change, live, finishLive, checkpoint, select, getItem, getOpening, getRoom, isVisible, snapV, r2 } from './store.js';
import { resolve, CATS, planShape } from './kinds.js';
import { roomWalls, openingParts, area, bbox, centroid, signedArea, projectOnSeg, pointInPoly, toLocal, hasWT, edgeWT, wallAxis, openingDepth } from './geom.js';
import { textureURL } from './textures.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = v => (Math.round(v * 1000) / 1000).toString();
const DEG = Math.PI / 180;

export function createPlan(host) {
  host.innerHTML = '';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'plan-svg');
  host.appendChild(svg);
  const view = { cx: 5.8, cy: 1.0, k: 55 };
  let W = 800, H = 600;
  let drag = null;
  let showLabels = true;

  const toWorld = (px, py) => [(px - W / 2) / view.k + view.cx, -((py - H / 2) / view.k) + view.cy];
  const evPt = e => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  function fit() {
    const pts = store.apt.rooms.flatMap(r => r.poly);
    const b = bbox(pts);
    W = host.clientWidth || 800; H = host.clientHeight || 600;
    view.cx = (b.x0 + b.x1) / 2; view.cy = (b.y0 + b.y1) / 2;
    view.k = Math.min(W / (b.x1 - b.x0 + 1.2), H / (b.y1 - b.y0 + 1.2));
    render();
  }

  function centerOn(x, y) { view.cx = x; view.cy = y; render(); }
  const getCenter = () => [view.cx, view.cy];

  // ---------- построение SVG ----------
  function defs() {
    const wood = textureURL('wood'), tile = textureURL('tile');
    return `<defs>
      <pattern id="pat-wood" patternUnits="userSpaceOnUse" width="2.4" height="2.4"><image href="${wood}" width="2.4" height="2.4" opacity="0.55"/></pattern>
      <pattern id="pat-tile" patternUnits="userSpaceOnUse" width="1.2" height="1.2"><rect width="1.2" height="1.2" fill="#eceae7"/><image href="${tile}" width="1.2" height="1.2" opacity="0.5"/></pattern>
      <pattern id="pat-hatch" patternUnits="userSpaceOnUse" width="0.2" height="0.2" patternTransform="rotate(45)"><rect width="0.2" height="0.2" fill="#c9c4bc"/><line x1="0" y1="0" x2="0" y2="0.2" stroke="#9a948b" stroke-width="0.04"/></pattern>
      <pattern id="pat-clutter" patternUnits="userSpaceOnUse" width="0.12" height="0.12" patternTransform="rotate(-45)"><rect width="0.12" height="0.12" fill="#f6b3b3"/><line x1="0" y1="0" x2="0" y2="0.12" stroke="#e05a5a" stroke-width="0.03"/></pattern>
    </defs>`;
  }

  const P = pts => pts.map(([x, y]) => `${f(x)},${f(-y)}`).join(' ');
  const rectPts = (cx, cy, w, d, angDeg) => {
    const a = angDeg * DEG, c = Math.cos(a), s = Math.sin(a);
    return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
  };

  // Наружные стены: где снаружи нет комнаты — рисуем полосу толщиной 0.2
  function exteriorBands() {
    const out = [], rooms = store.apt.rooms, t = (store.apt.wallThickness || 0.1) / 2, band = 0.18;
    for (const r of rooms) {
      if (r.solid || hasWT(r)) continue; // у комнат с реальной толщиной стены уже нарисованы целиком
      const ccw = signedArea(r.poly) > 0;
      for (let i = 0; i < r.poly.length; i++) {
        const a = r.poly[i], b = r.poly[(i + 1) % r.poly.length];
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.01) continue;
        const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
        let nx = -uy, ny = ux; if (!ccw) { nx = -nx; ny = -ny; }
        const step = 0.05, flags = [];
        for (let s = step / 2; s < L; s += step) {
          const px = a[0] + ux * s - nx * 0.08, py = a[1] + uy * s - ny * 0.08;
          flags.push(!rooms.some(q => q !== r && pointInPoly(px, py, q.poly)));
        }
        let s0 = null;
        const flush = (sA, sB) => {
          const e0 = Math.max(0, sA - (sA < 0.06 ? band : 0)), e1 = Math.min(L + band, sB + (sB > L - 0.06 ? band : 0));
          const m = (e0 + e1) / 2, cx = a[0] + ux * m - nx * band / 2, cy = a[1] + uy * m - ny * band / 2;
          out.push(rectPts(cx, cy, e1 - e0, band, Math.atan2(uy, ux) / DEG));
        };
        flags.forEach((fl, k) => { if (fl && s0 === null) s0 = k * step; if (!fl && s0 !== null) { flush(s0, k * step); s0 = null; } });
        if (s0 !== null) flush(s0, L);
      }
    }
    return out;
  }

  function wallsSVG() {
    let s = '';
    const Hh = store.apt.wallHeight || 2.7;
    for (const pts of exteriorBands()) s += `<polygon points="${P(pts)}" class="wall ext"/>`;
    for (const r of store.apt.rooms) {
      if (r.solid) continue;
      for (const p of roomWalls(store.apt, r)) {
        if (p.skirting) continue;
        const z0 = p.p[2] - p.s[2] / 2, z1 = p.p[2] + p.s[2] / 2;
        if (z0 > 0.05) continue;
        const pts = rectPts(p.p[0], p.p[1], p.s[0], p.s[1], p.r[2]);
        s += `<polygon points="${P(pts)}" class="${z1 >= Hh - 0.01 ? 'wall' : 'wall low'}"/>`;
      }
    }
    return s;
  }

  function openingsSVG() {
    let s = '';
    for (const o of store.apt.openings || []) {
      const T = openingDepth(store.apt, o);
      const [ax, ay] = o.a, [bx, by] = o.b, L = Math.hypot(bx - ax, by - ay); if (L < 0.01) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy, ny = ux, ang = Math.atan2(uy, ux) / DEG;
      const sel = store.sel?.type === 'opening' && store.sel.id === o.id ? ' sel' : '';
      const cx = (ax + bx) / 2, cy = (ay + by) / 2;
      if (o.type === 'window') {
        const pts = rectPts(cx, cy, L, T + (T > 0.2 ? 0.04 : 0.36), ang);
        s += `<g class="opening window${sel}" data-opening="${esc(o.id)}"><polygon points="${P(pts)}" class="win-fill"/>`;
        s += `<line x1="${f(ax)}" y1="${f(-ay)}" x2="${f(bx)}" y2="${f(-by)}" class="win-line"/>`;
        s += `<line x1="${f(ax - nx * 0.05)}" y1="${f(-(ay - ny * 0.05))}" x2="${f(bx - nx * 0.05)}" y2="${f(-(by - ny * 0.05))}" class="win-line"/>`;
        s += `<line x1="${f(ax + nx * 0.05)}" y1="${f(-(ay + ny * 0.05))}" x2="${f(bx + nx * 0.05)}" y2="${f(-(by + ny * 0.05))}" class="win-line"/></g>`;
        continue;
      }
      const hit = rectPts(cx, cy, L, 0.3, ang);
      s += `<g class="opening door${sel}" data-opening="${esc(o.id)}"><polygon points="${P(hit)}" class="op-hit"/>`;
      s += `<polygon points="${P(rectPts(cx, cy, L, T + 0.02, ang))}" class="door-gap"/>`;
      if (o.type !== 'passage') {
        const sw = o.swing || 1, hingeB = o.hinge === 'b';
        const hx = hingeB ? bx : ax, hy = hingeB ? by : ay, d0x = hingeB ? -ux : ux, d0y = hingeB ? -uy : uy;
        const th = (o.type === 'entrance' || o.closed ? 90 : (o.angle ?? 80)) * DEG;
        const dx = d0x * Math.cos(th) + nx * sw * Math.sin(th), dy = d0y * Math.cos(th) + ny * sw * Math.sin(th);
        const ex = hx + dx * L, ey = hy + dy * L;
        const cl = [hx + d0x * L, hy + d0y * L];
        const sweep = ((d0x * dy - d0y * dx) > 0) ? 1 : 0; // против часовой в мире = по часовой на экране (y вниз)
        s += `<path d="M${f(cl[0])},${f(-cl[1])} A${f(L)},${f(L)} 0 0 ${sweep} ${f(ex)},${f(-ey)}" class="door-arc"/>`;
        s += `<line x1="${f(hx)}" y1="${f(-hy)}" x2="${f(ex)}" y2="${f(-ey)}" class="door-leaf${o.type === 'entrance' ? ' entr' : ''}"/>`;
      }
      s += `</g>`;
    }
    return s;
  }

  function itemShape(o) {
    const sh = planShape(o);
    const w = o.w, d = o.d;
    if (sh === 'ellipse') return `<ellipse cx="0" cy="0" rx="${f(w / 2)}" ry="${f(d / 2)}"/>`;
    if (sh === 'L') {
      const sd = o.kind === 'desk_l' ? 0.65 : Math.min(0.9, w / 2, d / 2), sx = o.opts?.flip ? -1 : 1;
      const pts = [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, d / 2 - sd], [-w / 2 + sd, d / 2 - sd], [-w / 2 + sd, -d / 2], [-w / 2, -d / 2]].map(([x, y]) => [x * sx, y]);
      return `<polygon points="${P(pts)}"/>`;
    }
    return `<rect x="${f(-w / 2)}" y="${f(-d / 2)}" width="${f(w)}" height="${f(d)}" rx="0.015"/>`;
  }

  function itemsSVG() {
    const items = store.apt.items.filter(isVisible).map(resolve);
    const layer = o => o.cat === 'light' ? 4 : o.z > 1.0 ? 3 : o.cat === 'clutter' ? 2 : o.z > 0.3 ? 1.5 : (o.kind === 'rug' ? 0 : 1);
    items.sort((a, b) => layer(a) - layer(b));
    let s = '', labels = '';
    for (const o of items) {
      const cls = ['item', 'cat-' + o.cat, o.z > 1.0 ? 'wallmount' : '', o.cat === 'light' ? 'light' : '', store.sel?.type === 'item' && store.sel.id === o.id ? 'sel' : ''].join(' ');
      const fill = o.cat === 'clutter' ? 'url(#pat-clutter)' : o.kind === 'rug' ? o.color : CATS[o.cat]?.color || '#ccc';
      s += `<g class="${cls}" data-item="${esc(o.id)}" transform="translate(${f(o.x)},${f(-o.y)}) rotate(${f(-o.rot)})" style="--fill:${fill}">`;
      if (o.cat === 'light') {
        const r = Math.max(0.06, Math.min(o.w, 0.3) / 2);
        s += `<circle r="${f(r)}"/><line x1="${f(-r)}" y1="0" x2="${f(r)}" y2="0"/><line x1="0" y1="${f(-r)}" x2="0" y2="${f(r)}"/>`;
      } else {
        s += itemShape(o);
        if (o.kind !== 'rug' && o.cat !== 'clutter' && Math.min(o.w, o.d) > 0.12) s += `<line class="back" x1="${f(-o.w / 2)}" y1="${f(-o.d / 2)}" x2="${f(o.w / 2)}" y2="${f(-o.d / 2)}"/>`;
      }
      s += `</g>`;
      const px = Math.min(o.w, o.d) * view.k;
      if (showLabels && o.cat !== 'light' && px > 26 && Math.max(o.w, o.d) * view.k > 50) {
        const fs = Math.min(11, 9 + view.k / 40) / view.k;
        const maxChars = Math.max(4, Math.floor(Math.max(o.w, o.d) * view.k / 6.5));
        let name = o.name || ''; if (name.length > maxChars) name = name.slice(0, maxChars - 1) + '…';
        labels += `<text x="${f(o.x)}" y="${f(-o.y)}" class="ilabel" style="font-size:${f(fs)}px" data-item="${esc(o.id)}">${esc(name)}</text>`;
      }
    }
    return s + `<g class="labels">${labels}</g>`;
  }

  function roomsSVG() {
    let floors = '', labels = '';
    for (const r of store.apt.rooms) {
      const sel = store.sel?.type === 'room' && store.sel.id === r.id ? ' sel' : '';
      if (r.solid) { floors += `<polygon points="${P(r.poly)}" class="solid" data-room="${esc(r.id)}"/>`; continue; }
      const fill = (r.floor || 'wood').startsWith('tile') ? 'url(#pat-tile)' : 'url(#pat-wood)';
      floors += `<polygon points="${P(r.poly)}" class="floor${sel}" fill="${fill}" data-room="${esc(r.id)}"/>`;
      const [cx, cy] = labelPoint(r);
      const fs = 12 / view.k, b = bbox(r.poly), t = hasWT(r) ? 0 : store.apt.wallThickness || 0.1;
      labels += `<g class="rlabel" transform="translate(${f(cx)},${f(-cy)})"><text y="${f(-fs * 0.4)}" style="font-size:${f(fs)}px" class="rname">${esc(r.name)}</text>`;
      labels += `<text y="${f(fs * 0.9)}" style="font-size:${f(fs * 0.85)}px" class="rarea">${area(r.poly).toFixed(1)} м² · ${(b.x1 - b.x0 - t).toFixed(2)}×${(b.y1 - b.y0 - t).toFixed(2)}</text></g>`;
    }
    return { floors, labels };
  }

  // точка для подписи: центр масс, если он внутри; иначе центр самой большой «полосы»
  function labelPoint(r) {
    if (r.label) return r.label;
    const c = centroid(r.poly);
    if (pointInPoly(c[0], c[1], r.poly)) return c;
    const b = bbox(r.poly);
    let best = c, bd = -1;
    for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
      const x = b.x0 + (b.x1 - b.x0) * i / 10, y = b.y0 + (b.y1 - b.y0) * j / 10;
      if (!pointInPoly(x, y, r.poly)) continue;
      let dmin = 1e9;
      for (let k = 0; k < r.poly.length; k++) dmin = Math.min(dmin, projectOnSeg(x, y, r.poly[k], r.poly[(k + 1) % r.poly.length]).dist);
      if (dmin > bd) { bd = dmin; best = [x, y]; }
    }
    return best;
  }

  function selectionSVG() {
    const s = store.sel; if (!s) return '';
    const hr = 6 / view.k;
    if (s.type === 'item' && store.mode === 'items') {
      const it = getItem(s.id); if (!it || !isVisible(it)) return '';
      const o = resolve(it);
      const rotY = o.d / 2 + 26 / view.k;
      let g = `<g class="selbox" transform="translate(${f(o.x)},${f(-o.y)}) rotate(${f(-o.rot)})">`;
      g += `<rect x="${f(-o.w / 2)}" y="${f(-o.d / 2)}" width="${f(o.w)}" height="${f(o.d)}" class="sel-outline"/>`;
      g += `<line x1="0" y1="${f(o.d / 2)}" x2="0" y2="${f(rotY)}" class="sel-stem"/>`;
      g += `<circle cx="0" cy="${f(rotY)}" r="${f(hr * 1.1)}" class="handle rot" data-handle="rot"/>`;
      g += `<rect x="${f(o.w / 2 - hr)}" y="${f(o.d / 2 - hr)}" width="${f(hr * 2)}" height="${f(hr * 2)}" class="handle size" data-handle="size"/>`;
      g += `<path d="M ${f(-0.06)} ${f(o.d / 2 + 0.02)} L 0 ${f(o.d / 2 + 0.09)} L ${f(0.06)} ${f(o.d / 2 + 0.02)}" class="sel-front"/>`;
      g += `</g>`;
      const fs = 11 / view.k;
      g += `<text x="${f(o.x)}" y="${f(-o.y - Math.max(o.w, o.d) / 2 - fs * 1.2)}" class="dimlabel" style="font-size:${f(fs)}px">${(o.w * 100).toFixed(0)}×${(o.d * 100).toFixed(0)}×${(o.h * 100).toFixed(0)} см</text>`;
      return g;
    }
    return '';
  }

  function wallEditSVG() {
    if (store.mode !== 'walls') return '';
    const hr = 6 / view.k;
    let s = '';
    const seen = new Set();
    for (const r of store.apt.rooms) for (let i = 0; i < r.poly.length; i++) {
      const a = r.poly[i], b = r.poly[(i + 1) % r.poly.length];
      s += `<line x1="${f(a[0])}" y1="${f(-a[1])}" x2="${f(b[0])}" y2="${f(-b[1])}" class="edge-hit" data-edge="${esc(r.id)}:${i}"/>`;
    }
    for (const r of store.apt.rooms) r.poly.forEach(([x, y], i) => {
      const key = `${x.toFixed(2)},${y.toFixed(2)}`;
      if (seen.has(key)) return; seen.add(key);
      s += `<circle cx="${f(x)}" cy="${f(-y)}" r="${f(hr)}" class="handle vtx" data-vertex="${esc(r.id)}:${i}"/>`;
    });
    for (const o of store.apt.openings || []) {
      const cx = (o.a[0] + o.b[0]) / 2, cy = (o.a[1] + o.b[1]) / 2;
      s += `<rect x="${f(cx - hr)}" y="${f(-cy - hr)}" width="${f(2 * hr)}" height="${f(2 * hr)}" class="handle opm${store.sel?.id === o.id ? ' on' : ''}" data-opmove="${esc(o.id)}" transform="rotate(45 ${f(cx)} ${f(-cy)})"/>`;
    }
    // размеры рёбер выбранной комнаты
    if (store.sel?.type === 'room') {
      const r = getRoom(store.sel.id);
      if (r) for (let i = 0; i < r.poly.length; i++) {
        const a = r.poly[i], b = r.poly[(i + 1) % r.poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const fs = 10 / view.k;
        s += `<text x="${f((a[0] + b[0]) / 2)}" y="${f(-(a[1] + b[1]) / 2)}" class="edgelabel" style="font-size:${f(fs)}px">${L.toFixed(2)}</text>`;
      }
    }
    return s;
  }

  function render() {
    W = host.clientWidth || W; H = host.clientHeight || H;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const tx = W / 2 - view.cx * view.k, ty = H / 2 + view.cy * view.k;
    const rooms = roomsSVG();
    svg.innerHTML = defs() + `<g class="world mode-${store.mode}" style="--px:${f(1 / view.k)}" transform="translate(${f(tx)},${f(ty)}) scale(${f(view.k)})">
      <g class="floors">${rooms.floors}</g>
      <g class="walls">${wallsSVG()}</g>
      <g class="openings">${openingsSVG()}</g>
      <g class="items">${itemsSVG()}</g>
      <g class="rlabels">${rooms.labels}</g>
      <g class="overlay">${selectionSVG()}${wallEditSVG()}</g>
    </g>` + scaleBar();
  }

  function scaleBar() {
    const steps = [0.25, 0.5, 1, 2, 5]; let m = 1;
    for (const s of steps) if (s * view.k >= 60) { m = s; break; }
    const px = m * view.k;
    return `<g class="scalebar" transform="translate(16,${H - 22})"><line x1="0" y1="0" x2="${px}" y2="0"/><line x1="0" y1="-5" x2="0" y2="5"/><line x1="${px}" y1="-5" x2="${px}" y2="5"/><text x="${px / 2}" y="-8">${m < 1 ? m * 100 + ' см' : m + ' м'}</text></g>`;
  }

  // быстрое обновление одного предмета при перетаскивании
  function renderLiveItem(id) {
    const it = getItem(id); if (!it) return;
    const o = resolve(it);
    const g = svg.querySelector(`g.item[data-item="${CSS.escape(id)}"]`);
    if (!g) return render();
    g.setAttribute('transform', `translate(${f(o.x)},${f(-o.y)}) rotate(${f(-o.rot)})`);
    const lab = svg.querySelector(`text.ilabel[data-item="${CSS.escape(id)}"]`);
    if (lab) { lab.setAttribute('x', f(o.x)); lab.setAttribute('y', f(-o.y)); }
    const ov = svg.querySelector('g.overlay'); if (ov) ov.innerHTML = selectionSVG() + wallEditSVG();
  }

  // ---------- взаимодействие ----------
  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const [px, py] = evPt(e), [wx, wy] = toWorld(px, py);
    const k2 = Math.max(8, Math.min(600, view.k * Math.exp(-e.deltaY * 0.0015)));
    view.k = k2;
    view.cx = wx - (px - W / 2) / view.k; view.cy = wy + (py - H / 2) / view.k;
    render();
  }, { passive: false });

  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.button !== 1) return;
    const [px, py] = evPt(e), [wx, wy] = toWorld(px, py);
    const t = e.target;
    const d = t.closest?.('[data-handle],[data-vertex],[data-opmove],[data-item],[data-opening],[data-room]');
    drag = { sx: px, sy: py, wx, wy, moved: false, kind: 'pan', cx: view.cx, cy: view.cy };
    if (e.button === 1 || e.altKey && e.shiftKey) { svg.setPointerCapture(e.pointerId); return; }
    if (d?.dataset.handle && store.sel?.type === 'item') {
      const it = getItem(store.sel.id), o = resolve(it);
      drag = { ...drag, kind: d.dataset.handle, id: it.id, o0: { ...o }, it0: JSON.parse(JSON.stringify(it)) };
    } else if (d?.dataset.vertex && store.mode === 'walls') {
      const [rid, idx] = d.dataset.vertex.split(':');
      const r = getRoom(rid), [vx, vy] = r.poly[+idx];
      const verts = [];
      for (const q of store.apt.rooms) q.poly.forEach((p, i) => { if (Math.abs(p[0] - vx) < 0.02 && Math.abs(p[1] - vy) < 0.02) verts.push([q.id, i]); });
      drag = { ...drag, kind: 'vertex', verts, v0: [vx, vy], attach: attachOpenings(verts) };
    } else if (d?.dataset.opmove && store.mode === 'walls') {
      select({ type: 'opening', id: d.dataset.opmove });
      drag = { ...drag, kind: 'opmove', id: d.dataset.opmove };
    } else if (d?.dataset.item && store.mode === 'items') {
      const it = getItem(d.dataset.item);
      if (store.sel?.type !== 'item' || store.sel.id !== it.id) select({ type: 'item', id: it.id });
      drag = { ...drag, kind: 'move', id: it.id, x0: it.x, y0: it.y };
    } else if (d?.dataset.opening) {
      drag = { ...drag, kind: 'pick-opening', id: d.dataset.opening };
    } else if (d?.dataset.room) {
      drag = { ...drag, kind: 'pan', room: d.dataset.room };
    }
    svg.setPointerCapture(e.pointerId);
  });

  svg.addEventListener('pointermove', e => {
    const [px, py] = evPt(e);
    if (!drag) { hover(e); return; }
    if (!drag.moved && Math.hypot(px - drag.sx, py - drag.sy) < 3) return;
    const first = !drag.moved;
    drag.moved = true;
    const [wx, wy] = toWorld(px, py);
    const free = e.altKey;
    if (drag.kind === 'pan') {
      view.cx = drag.cx - (px - drag.sx) / view.k; view.cy = drag.cy + (py - drag.sy) / view.k; render(); return;
    }
    if (first && ['move', 'rot', 'size', 'vertex', 'opmove'].includes(drag.kind)) checkpoint();
    if (drag.kind === 'move') {
      const nx = drag.x0 + (wx - drag.wx), ny = drag.y0 + (wy - drag.wy);
      live(a => { const it = a.items.find(i => i.id === drag.id); it.x = r2(free ? nx : snapV(nx)); it.y = r2(free ? ny : snapV(ny)); }, { type: 'item', id: drag.id, move: true });
    } else if (drag.kind === 'rot') {
      const o = drag.o0;
      let ang = Math.atan2(wy - o.y, wx - o.x) / DEG + 90; // ручка спереди (−y локально)
      ang = e.shiftKey ? Math.round(ang) : Math.round(ang / 15) * 15;
      ang = ((ang % 360) + 360) % 360;
      live(a => { a.items.find(i => i.id === drag.id).rot = ang; }, { type: 'item', id: drag.id, move: true });
    } else if (drag.kind === 'size') {
      const o = drag.o0;
      // противоположный угол (−w/2, +d/2) фиксирован
      const [lx, ly] = toLocal(o, wx, wy);
      let w = Math.max(0.05, lx + o.w / 2), d = Math.max(0.05, o.d / 2 - ly);
      if (!free) { w = Math.max(0.05, snapV(w)); d = Math.max(0.05, snapV(d)); }
      if (e.shiftKey) { const k = Math.max(w / o.w, d / o.d); w = o.w * k; d = o.d * k; }
      const clx = -o.w / 2 + w / 2, cly = o.d / 2 - d / 2;
      const a = o.rot * DEG, cx = o.x + clx * Math.cos(a) - cly * Math.sin(a), cy = o.y + clx * Math.sin(a) + cly * Math.cos(a);
      live(ap => { const it = ap.items.find(i => i.id === drag.id); it.w = r2(w); it.d = r2(d); it.x = r2(cx); it.y = r2(cy); }, { type: 'item', id: drag.id, geom: true });
    } else if (drag.kind === 'vertex') {
      let nx = drag.v0[0] + (wx - drag.wx), ny = drag.v0[1] + (wy - drag.wy);
      if (!free) { nx = snapV(nx); ny = snapV(ny); }
      // выравнивание по соседним вершинам (ортогональность)
      live(a => {
        for (const [rid, i] of drag.verts) { const r = a.rooms.find(q => q.id === rid); r.poly[i] = [r2(nx), r2(ny)]; }
        reattach(a, drag.attach);
      }, { type: 'structure' });
    } else if (drag.kind === 'opmove') {
      live(a => slideOpening(a, drag.id, wx, wy, free), { type: 'structure' });
    }
  });

  svg.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved) {
      if (d.kind !== 'pan') finishLive({ type: 'all' });
      return;
    }
    // клик без перемещения
    if (d.kind === 'pick-opening') select({ type: 'opening', id: d.id });
    else if (d.kind === 'pan') select(d.room ? { type: 'room', id: d.room } : null);
  });

  svg.addEventListener('dblclick', e => {
    const t = e.target.closest?.('[data-edge]');
    if (t && store.mode === 'walls') {
      const [rid, idx] = t.dataset.edge.split(':');
      const [px, py] = evPt(e), [wx, wy] = toWorld(px, py);
      const r = getRoom(rid), a = r.poly[+idx], b = r.poly[(+idx + 1) % r.poly.length];
      const pr = projectOnSeg(wx, wy, a, b);
      const pt = [r2(snapV(pr.qx)), r2(snapV(pr.qy))];
      change(ap => {
        // вставить точку во все комнаты, у которых есть это же ребро
        for (const q of ap.rooms) for (let i = 0; i < q.poly.length; i++) {
          const A = q.poly[i], B = q.poly[(i + 1) % q.poly.length];
          const pp = projectOnSeg(pt[0], pt[1], A, B);
          if (pp.dist < 0.02 && pp.t > 0.01 && pp.t < 0.99) { q.poly.splice(i + 1, 0, [...pt]); break; }
        }
      }, { type: 'all' });
    }
  });

  let hoverId = null;
  function hover(e) {
    const t = e.target.closest?.('[data-item]');
    const id = t && store.mode === 'items' ? t.dataset.item : null;
    if (id === hoverId) return;
    svg.querySelectorAll('.item.hover').forEach(n => n.classList.remove('hover'));
    hoverId = id;
    if (id) { svg.querySelector(`g.item[data-item="${CSS.escape(id)}"]`)?.classList.add('hover'); }
    host.dispatchEvent(new CustomEvent('hoveritem', { detail: id }));
  }

  // проёмы, «привязанные» к рёбрам, которые затрагивает вершина
  function attachOpenings(verts) {
    const res = [];
    for (const o of store.apt.openings || []) {
      for (const [rid, i] of verts) {
        const r = getRoom(rid); if (!r) continue;
        for (const ei of [i, (i - 1 + r.poly.length) % r.poly.length]) {
          const A = r.poly[ei], B = r.poly[(ei + 1) % r.poly.length];
          const pa = projectOnSeg(o.a[0], o.a[1], A, B), pb = projectOnSeg(o.b[0], o.b[1], A, B);
          const tol = hasWT(r) ? Math.max(0.09, 1.6 * edgeWT(store.apt, r, ei) + 0.03) : 0.09;
          if (pa.dist < tol && pb.dist < tol && pa.t > -0.01 && pb.t < 1.01 && pa.t < 1.01 && pb.t > -0.01) {
            const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
            const off = ((o.a[0] - A[0]) * -(B[1] - A[1]) + (o.a[1] - A[1]) * (B[0] - A[0])) / L; // смещение от грани по левой нормали
            res.push({ id: o.id, rid, ei, sc: (pa.s + pb.s) / 2, sA: pa.s, sB: pb.s, fromEnd: L - (pa.s + pb.s) / 2, L0: L, movedStart: ei === i, off });
          }
        }
      }
    }
    return res.filter((v, k, arr) => arr.findIndex(q => q.id === v.id) === k);
  }
  function reattach(a, attach) {
    for (const at of attach) {
      const r = a.rooms.find(q => q.id === at.rid), o = a.openings.find(q => q.id === at.id);
      const A = r.poly[at.ei], B = r.poly[(at.ei + 1) % r.poly.length];
      const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 0.01) continue;
      const ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L, ox = -uy * (at.off || 0), oy = ux * (at.off || 0);
      // держим расстояние от неподвижного конца ребра и смещение в толщу стены
      const sc = at.movedStart ? L - at.fromEnd : at.sc;
      const ha = at.sA - at.sc, hb = at.sB - at.sc;
      o.a = [r2(A[0] + ux * (sc + ha) + ox), r2(A[1] + uy * (sc + ha) + oy)];
      o.b = [r2(A[0] + ux * (sc + hb) + ox), r2(A[1] + uy * (sc + hb) + oy)];
    }
  }
  function slideOpening(a, id, wx, wy, free) {
    const o = a.openings.find(q => q.id === id); if (!o) return;
    let best = null;
    for (const r of a.rooms) for (let i = 0; i < r.poly.length; i++) {
      const A = r.poly[i], B = r.poly[(i + 1) % r.poly.length], pr = projectOnSeg(wx, wy, A, B);
      if (pr.t < 0 || pr.t > 1) continue;
      if (r.solid) continue;
      if (!best || pr.dist < best.pr.dist) best = { pr, A, B, r, i };
    }
    if (!best || best.pr.dist > 0.6) return;
    const { A, B } = best, L = Math.hypot(B[0] - A[0], B[1] - A[1]);
    let ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L;
    const ou = [o.b[0] - o.a[0], o.b[1] - o.a[1]], w = Math.hypot(ou[0], ou[1]);
    let flip = 1;
    if (ou[0] * ux + ou[1] * uy < 0) { flip = -1; }
    let s = best.pr.s; if (!free) s = snapV(s);
    s = Math.max(w / 2, Math.min(L - w / 2, s));
    const ax = wallAxis(a, best.r, best.i, s), cx = ax.x, cy = ax.y;
    if (hasWT(best.r)) o.depth = r2(ax.depth);
    o.a = [r2(cx - flip * ux * w / 2), r2(cy - flip * uy * w / 2)];
    o.b = [r2(cx + flip * ux * w / 2), r2(cy + flip * uy * w / 2)];
  }

  on(ev => {
    if (ev.type === 'item' && ev.live && ev.move) renderLiveItem(ev.id);
    else if (ev.type === 'view3d') return;
    else render();
  });
  new ResizeObserver(() => render()).observe(host);

  return { render, fit, centerOn, getCenter, setLabels(v) { showLabels = v; render(); }, svg };
}
