// 3D-тур по квартире: прогулка от первого лица, свет «день/вечер», тени, AO, зеркала.
// Данные — те же, что у редактора (window.__APT__), плюс правки из редактора, если они сохранены в этом браузере.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { buildParts, resolve } from './kinds.js';
import { roomWalls, openingParts, solidParts, bbox, centroid, pointInPoly, area, FLOOR_COLORS } from './geom.js';
import { texture, texSize, hasTexture } from './textures.js';
import { stamp } from './store.js';

const DEG = Math.PI / 180;
const $ = s => document.querySelector(s);

// ---------- данные ----------
const ORIG = window.__APT__;
let apt = ORIG, fromEditor = false;
try {
  const s = localStorage.getItem('kvartira.apartment.v1');
  if (s && localStorage.getItem('kvartira.apartment.v1.base') === stamp(ORIG)) { apt = JSON.parse(s); fromEditor = true; }
} catch (e) { /* нет доступа к localStorage */ }
const H = apt.wallHeight || 2.7;
const rooms = apt.rooms.filter(r => !r.solid);
const curtainState = new Map(); // шторы, раздвинутые в туре
const ALL = bbox(rooms.flatMap(r => r.poly));
const CX = (ALL.x0 + ALL.x1) / 2, CY = (ALL.y0 + ALL.y1) / 2;
const W = (x, y, z) => new THREE.Vector3(x, z, -y); // координаты плана (z вверх) → мир three.js (y вверх)

// ---------- рендер ----------
const isTouch = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // сцена статична — тени пересчитываем только при изменениях
renderer.toneMapping = THREE.AgXToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
$('#view').appendChild(renderer.domElement);
RectAreaLightUniformsLib.init();

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(72, 1, 0.05, 400);
camera.rotation.order = 'YXZ';

const root = new THREE.Group(); root.rotation.x = -Math.PI / 2; scene.add(root);
const gStatic = new THREE.Group(), gCeil = new THREE.Group(), gDoors = new THREE.Group(), gItems = new THREE.Group(), gClutter = new THREE.Group();
root.add(gStatic, gCeil, gDoors, gItems, gClutter);

// ---------- материалы ----------
const anis = Math.min(8, renderer.capabilities.getMaxAnisotropy());
const mats = new Map(), emissive = [];
function mat(color, m) {
  const key = color + '|' + (m || '');
  if (mats.has(key)) return mats.get(key);
  const c = new THREE.Color(color);
  let M;
  switch (m) {
    case 'glass': M = new THREE.MeshPhysicalMaterial({ color: c, transparent: true, opacity: 0.16, roughness: 0.02, metalness: 0, depthWrite: false, envMapIntensity: 1.2 }); break;
    case 'film': M = new THREE.MeshPhysicalMaterial({ color: c, transparent: true, opacity: 0.07, roughness: 0.35, metalness: 0, depthWrite: false, side: THREE.DoubleSide }); break;
    case 'mirror': M = new THREE.MeshStandardMaterial({ color: '#c9d2d4', metalness: 0.85, roughness: 0.12, envMapIntensity: 4 }); break;
    case 'metal': M = new THREE.MeshStandardMaterial({ color: c, metalness: 0.9, roughness: 0.28 }); break;
    case 'gloss': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.15, metalness: 0 }); break;
    case 'screen': M = new THREE.MeshStandardMaterial({ color: '#0c0d10', roughness: 0.08, metalness: 0.3 }); break;
    case 'emit': M = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 1, roughness: 0.6 }); emissive.push(M); break;
    case 'fabric': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.97, sheen: 1 }); break;
    case 'wood': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }); break;
    default: M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.62 });
  }
  mats.set(key, M);
  return M;
}
const finishMats = new Map();
function finishMat(finish, color) {
  const key = finish + '|' + color;
  if (finishMats.has(key)) return finishMats.get(key);
  const t = hasTexture(finish) ? texture(finish, 1024) : null;
  if (t) t.anisotropy = anis;
  const M = new THREE.MeshStandardMaterial({ color: t ? 0xffffff : new THREE.Color(color), map: t, roughness: finish.startsWith('tile') ? 0.22 : 0.88 });
  finishMats.set(key, M);
  return M;
}
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 32).rotateX(Math.PI / 2),
  sph: new THREE.SphereGeometry(0.5, 24, 16),
};
// фигурные плоские детали (t:'ext'): многоугольник в x–z, выдавлен вдоль y на единичную толщину
const extCache = new Map();
function extGeo(pts) {
  const key = JSON.stringify(pts);
  if (!extCache.has(key)) {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))), { depth: 1, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -0.5); g.rotateX(Math.PI / 2); g.computeVertexNormals();
    extCache.set(key, g);
  }
  return extCache.get(key);
}
function partMesh(p) {
  const mesh = new THREE.Mesh(p.t === 'ext' ? extGeo(p.pts) : GEO[p.t] || GEO.box, mat(p.c || '#cccccc', p.m));
  mesh.position.set(p.p[0], p.p[1], p.p[2]);
  mesh.scale.set(Math.max(p.s[0], 1e-4), Math.max(p.s[1], 1e-4), Math.max(p.s[2], 1e-4));
  if (p.r) mesh.rotation.set((p.r[0] || 0) * DEG, (p.r[1] || 0) * DEG, (p.r[2] || 0) * DEG);
  const transp = p.m === 'glass' || p.m === 'film';
  mesh.castShadow = !transp && p.m !== 'emit'; mesh.receiveShadow = !transp;
  return mesh;
}
// бокс с UV в мировых метрах (стены с обоями/плиткой); M — материал или массив из 6
function worldUVBox(p, M, size) {
  const g = new THREE.BoxGeometry(p.s[0], p.s[1], p.s[2]);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p.p), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, (p.r?.[2] || 0) * DEG)), new THREE.Vector3(1, 1, 1)));
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (nz > nx && nz > ny) { u = x; v = y; } else if (nx > ny) { u = y; v = z; } else { u = x; v = z; }
    uv.setXY(i, u / size, v / size);
  }
  const mesh = new THREE.Mesh(g, M);
  mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

// ---------- препятствия (2D, повёрнутые прямоугольники) ----------
let obstacles = [];
const doorObstacles = new Map();
function obb(cx, cy, w, d, rotDeg, tag) {
  const a = rotDeg * DEG;
  return { cx, cy, hw: w / 2, hd: d / 2, c: Math.cos(a), s: Math.sin(a), tag };
}
function partObb(p, tag) { return obb(p.p[0], p.p[1], p.s[0], p.s[1], p.r?.[2] || 0, tag); }
// предметы, через которые можно пройти
const WALKABLE = new Set(['ceiling_drop', 'rug', 'spot', 'ceiling_lamp', 'curtain', 'curtain_shower', 'picture', 'poster', 'worldmap', 'ac', 'hood', 'kitchen_upper', 'shelf_board', 'towel_rail', 'cat_shelf', 'tv', 'clothes', 'shoes', 'bags', 'bottle', 'bottles_small', 'dumbbells', 'blanket', 'paper_stack', 'el_panel', 'inverter', 'router']);
function itemObstacle(o) {
  if (WALKABLE.has(o.kind) || (o.z || 0) > 0.7 || o.h < 0.3) return null;
  return obb(o.x, o.y, Math.max(0.05, o.w - 0.04), Math.max(0.05, o.d - 0.04), o.rot || 0, 'item');
}

// ---------- сборка сцены ----------
const doorGroups = new Map(), doorState = new Map(), itemMeshes = [];
let reflectors = [];

function buildStatic() {
  // полы и потолки
  for (const r of apt.rooms) {
    if (r.solid) continue;
    const shape = new THREE.Shape(r.poly.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ShapeGeometry(shape);
    const kind = r.floor || 'wood', tname = kind.startsWith('tile') ? 'tile' : kind === 'wood' ? 'wood' : null;
    const size = tname ? texSize(tname) : 1, uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / size, uv.getY(i) / size);
    const t = tname ? texture(tname, 1024) : null; if (t) t.anisotropy = anis;
    const fl = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: t ? 0xffffff : FLOOR_COLORS[kind] || '#b98a5a', map: t, roughness: tname === 'tile' ? 0.25 : 0.45, envMapIntensity: 0.6 }));
    fl.receiveShadow = true; fl.userData.floorRoom = r.id;
    gStatic.add(fl);
    const cg = new THREE.ShapeGeometry(shape); cg.translate(0, 0, H);
    const cm = new THREE.MeshStandardMaterial({ color: '#f4f3f0', roughness: 0.95, side: THREE.BackSide, shadowSide: THREE.DoubleSide });
    const ce = new THREE.Mesh(cg, cm); ce.castShadow = true; ce.receiveShadow = true;
    gCeil.add(ce);
    // стены
    for (const p of roomWalls(apt, r)) {
      if (p.skirting) { gStatic.add(partMesh({ ...p, c: '#f4f4f2' })); continue; }
      const fin = p.finish || 'paint';
      let M = finishMat(fin, p.c || r.wall || '#ecebe7');
      if (p.inner && fin !== 'paint') { const plain = finishMat('paint', r.wall || '#ecebe7'), arr = Array(6).fill(plain); arr[p.inner > 0 ? 2 : 3] = M; M = arr; }
      gStatic.add(worldUVBox(p, M, hasTexture(fin) ? texSize(fin) : 1));
      if (p.p[2] - p.s[2] / 2 < 0.9) obstacles.push(partObb(p, 'wall'));
    }
  }
  for (const s of solidParts(apt)) for (const p of s.parts) { gStatic.add(worldUVBox(p, finishMat(p.finish || 'paint', p.c || '#ecebe7'), 1)); obstacles.push(partObb(p, 'wall')); }
  // окна и проёмы (двери — отдельно, их можно открывать)
  for (const o of apt.openings || []) {
    if (o.type === 'door') { doorState.set(o.id, o.angle ?? 80); buildDoor(o); continue; }
    const g = new THREE.Group();
    for (const p of openingParts(apt, o)) {
      g.add(partMesh(p));
      if (o.type === 'entrance' && p.s[2] > 1.5) obstacles.push(partObb(p, 'wall'));
    }
    gStatic.add(g);
  }
}

function buildDoor(o) {
  const old = doorGroups.get(o.id); if (old) gDoors.remove(old);
  const g = new THREE.Group(); g.userData.doorId = o.id;
  const angle = doorState.get(o.id);
  const obs = [];
  for (const p of openingParts(apt, { ...o, angle: Math.max(angle, 1) })) {
    const m = partMesh(p); m.userData.doorId = o.id; g.add(m);
    if (p.s[2] > 1.5 && p.p[2] - p.s[2] / 2 < 0.3) obs.push(partObb(p, 'door'));
  }
  doorObstacles.set(o.id, obs);
  gDoors.add(g); doorGroups.set(o.id, g);
}

function buildItems() {
  for (const g of [gItems, gClutter]) for (const c of [...g.children]) g.remove(c);
  for (const r of reflectors) r.removeFromParent();
  reflectors = []; itemMeshes.length = 0;
  obstacles = obstacles.filter(q => q.tag !== 'item');
  const mirrors = [];
  for (const it of apt.items || []) {
    if (it.hidden) continue;
    const o = resolve(it);
    if (o.kind === 'curtain' && curtainState.has(o.id)) o.opts = { ...(o.opts || {}), open: curtainState.get(o.id) };
    const g = new THREE.Group();
    g.position.set(o.x, o.y, o.z || 0); g.rotation.z = (o.rot || 0) * DEG;
    g.userData.item = o;
    const parts = buildParts(o);
    for (const p of parts) { const m = partMesh(p); m.userData.item = o; m.userData.part = p; g.add(m); itemMeshes.push(m); }
    (o.cat === 'clutter' ? gClutter : gItems).add(g);
    if (o.cat !== 'clutter' || state.clutter) { const ob = itemObstacle(o); if (ob) obstacles.push(ob); }
    // большие зеркала (шкаф-купе) — настоящие отражения
    const mp = parts.filter(p => p.m === 'mirror' && p.s[0] * p.s[2] > 0.8);
    if (mp.length) mirrors.push({ g, mp, area: mp.reduce((s, p) => s + p.s[0] * p.s[2], 0) });
  }
  gClutter.visible = state.clutter;
  if (state.quality === 'high') {
    for (const { g, mp } of mirrors.sort((a, b) => b.area - a.area).slice(0, 2)) {
      const x0 = Math.min(...mp.map(p => p.p[0] - p.s[0] / 2)), x1 = Math.max(...mp.map(p => p.p[0] + p.s[0] / 2));
      const z0 = Math.min(...mp.map(p => p.p[2] - p.s[2] / 2)), z1 = Math.max(...mp.map(p => p.p[2] + p.s[2] / 2));
      const sign = mp[0].p[1] >= 0 ? 1 : -1;
      // плоскость зеркала — перед самой выступающей панелью; сами панели прячем, их заменяет отражение
      const yFront = sign > 0 ? Math.max(...mp.map(p => p.p[1] + p.s[1] / 2)) : Math.min(...mp.map(p => p.p[1] - p.s[1] / 2));
      for (const m of [...g.children]) if (mp.includes(m.userData.part)) m.visible = false;
      const ref = new Reflector(new THREE.PlaneGeometry(x1 - x0, z1 - z0), {
        clipBias: 0.003, color: 0xb9c3c6,
        textureWidth: Math.round(innerWidth * renderer.getPixelRatio() * 0.6), textureHeight: Math.round(innerHeight * renderer.getPixelRatio() * 0.6),
      });
      ref.position.set((x0 + x1) / 2, yFront + sign * 0.002, (z0 + z1) / 2);
      ref.rotation.x = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
      g.add(ref); reflectors.push(ref);
    }
  }
  renderer.shadowMap.needsUpdate = true;
}

// ---------- свет ----------
const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x8a7560, 0.5);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0dc, 4.5);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.03;
{
  const span = Math.max(ALL.x1 - ALL.x0, ALL.y1 - ALL.y0) / 2 + 3;
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 1, far: 80 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.target.position.copy(W(CX, CY, 0));
  sun.position.copy(W(CX - 9, CY - 22, 18)); // солнце с юга, невысоко — лучи заходят в окна
}
scene.add(sun, sun.target);

const windowLights = [];
for (const o of apt.openings || []) {
  if (o.type !== 'window') continue;
  const [ax, ay] = o.a, [bx, by] = o.b, L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
  let nx = -uy, ny = ux; const mx = (ax + bx) / 2, my = (ay + by) / 2, D = (o.depth || 0.1) / 2 + 0.02;
  if (!rooms.some(r => pointInPoly(mx + nx * (D + 0.2), my + ny * (D + 0.2), r.poly))) { nx = -nx; ny = -ny; }
  const sill = o.sill ?? 0.85, h = o.h ?? 1.4;
  const l = new THREE.RectAreaLight(0xe4eefc, 1, L * 0.95, h * 0.95);
  l.position.copy(W(mx + nx * D, my + ny * D, sill + h / 2));
  l.lookAt(W(mx + nx * 3, my + ny * 3, sill + h / 2 - 0.4));
  scene.add(l); windowLights.push({ l, area: L * h });
}

const lamps = [];
{
  const byRoom = new Map();
  for (const it of apt.items || []) {
    if (it.hidden) continue;
    const o = resolve(it);
    if (!['ceiling_lamp', 'spot', 'floor_lamp', 'desk_lamp'].includes(o.kind)) continue;
    const r = rooms.find(q => pointInPoly(o.x, o.y, q.poly));
    const ceiling = o.kind === 'ceiling_lamp' || o.kind === 'spot';
    const z = ceiling ? Math.min(H - 0.25, (o.z || 2.5) - 0.1) : (o.z || 0) + o.h - 0.15;
    const base = { ceiling_lamp: 26, spot: 9, floor_lamp: 9, desk_lamp: 3 }[o.kind];
    const L = new THREE.PointLight(0xffd7a8, base, ceiling ? 9 : 5, 2);
    L.position.copy(W(o.x, o.y, z));
    L.userData.base = base;
    scene.add(L); lamps.push(L);
    if (r) { const k = byRoom.get(r.id); if (!k || base > k.userData.base) byRoom.set(r.id, L); }
  }
  // по одному главному светильнику на комнату даёт тени (карты теней статичны, так что это почти бесплатно)
  for (const L of byRoom.values()) {
    L.castShadow = true; L.shadow.mapSize.set(512, 512); L.shadow.bias = -0.002; L.shadow.normalBias = 0.03; L.shadow.camera.near = 0.1;
  }
  // если в комнате нет светильников — добавляем мягкий свет по центру
  for (const r of rooms) if (!byRoom.has(r.id)) { const [x, y] = centroid(r.poly); const L = new THREE.PointLight(0xffd7a8, 8, 6, 2); L.position.copy(W(x, y, H - 0.3)); L.userData.base = 8; scene.add(L); lamps.push(L); }
}

// небо и земля за окнами
const skyU = { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: skyU,
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float t = smoothstep(-0.05, 0.6, vP.y); gl_FragColor = vec4(mix(bottom, top, t), 1.); }',
}));
scene.add(sky);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: '#7d8a6a', roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -4; ground.receiveShadow = true; scene.add(ground);

// ---------- режимы ----------
const state = { mode: 'walk', time: 'evening', clutter: true, quality: isTouch ? 'normal' : 'high' };
try { Object.assign(state, JSON.parse(localStorage.getItem('kvartira.tour.v1') || '{}'), { mode: 'walk' }); } catch (e) { /* */ }
const saveState = () => { try { localStorage.setItem('kvartira.tour.v1', JSON.stringify({ time: state.time, clutter: state.clutter, quality: state.quality })); } catch (e) { /* */ } };

function applyTime() {
  const day = state.time === 'day';
  sun.visible = day;
  hemi.intensity = day ? 0.55 : 0.08;
  hemi.color.set(day ? 0xdfe9f5 : 0x9fb0d0);
  for (const { l, area: a } of windowLights) { l.intensity = day ? 9 : 0.25; l.color.set(day ? 0xe4eefc : 0x5a6f9c); }
  for (const L of lamps) L.intensity = day ? 0 : L.userData.base;
  for (const M of emissive) M.emissiveIntensity = day ? 0.35 : 2.2;
  scene.environmentIntensity = day ? 0.35 : 0.1;
  skyU.top.value.set(day ? '#6f9fd8' : '#0b1326'); skyU.bottom.value.set(day ? '#e8eef2' : '#2a3550');
  ground.material.color.set(day ? '#7d8a6a' : '#1d2230');
  renderer.toneMappingExposure = day ? 1.0 : 1.15;
  document.querySelectorAll('[data-time]').forEach(b => b.classList.toggle('on', b.dataset.time === state.time));
  renderer.shadowMap.needsUpdate = true; dirty = true;
}

// ---------- постобработка ----------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 1, 1);
gtao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.5, thickness: 1.5, scale: 1.1, samples: 16 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
gtao.blendIntensity = 0.9;
composer.addPass(gtao);
composer.addPass(new OutputPass());
const smaa = new SMAAPass(1, 1);
composer.addPass(smaa);

function applyQuality() {
  const hi = state.quality === 'high';
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, hi ? 1.5 : 1));
  gtao.enabled = hi;
  resize();
  buildItems();
  document.querySelectorAll('[data-q]').forEach(b => b.classList.toggle('on', b.dataset.q === state.quality));
  dirty = true;
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  orbitCam.aspect = w / h; orbitCam.updateProjectionMatrix();
  dirty = true;
}

// ---------- игрок ----------
const player = { x: 0, y: 0, yaw: 0, pitch: -0.05, vx: 0, vy: 0, eye: 1.62, bob: 0 };
const R = 0.23;
function allObstacles() { const a = [...obstacles]; for (const v of doorObstacles.values()) a.push(...v); return a; }
let OBS = [];
function collide(px, py) {
  for (let k = 0; k < 4; k++) {
    let moved = false;
    for (const o of OBS) {
      const dx = px - o.cx, dy = py - o.cy;
      const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
      if (Math.abs(lx) > o.hw + R || Math.abs(ly) > o.hd + R) continue;
      const qx = Math.max(-o.hw, Math.min(o.hw, lx)), qy = Math.max(-o.hd, Math.min(o.hd, ly));
      let ex = lx - qx, ey = ly - qy, d = Math.hypot(ex, ey);
      if (d >= R) continue;
      if (d < 1e-6) { // центр внутри — выталкиваем по кратчайшей оси
        const px1 = o.hw - Math.abs(lx), py1 = o.hd - Math.abs(ly);
        if (px1 < py1) { ex = Math.sign(lx) || 1; ey = 0; d = 0; const push = px1 + R; const wx = ex * push * o.c, wy = ex * push * o.s; px += wx; py += wy; }
        else { ex = 0; ey = Math.sign(ly) || 1; const push = py1 + R; px += -ey * push * o.s; py += ey * push * o.c; }
        moved = true; continue;
      }
      const push = (R - d) / d; const lpx = ex * push, lpy = ey * push;
      px += lpx * o.c - lpy * o.s; py += lpx * o.s + lpy * o.c; moved = true;
    }
    if (!moved) break;
  }
  return [px, py];
}
function clearance(x, y) {
  let m = Infinity;
  for (const o of OBS) {
    const dx = x - o.cx, dy = y - o.cy, lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
    const ex = Math.max(Math.abs(lx) - o.hw, 0), ey = Math.max(Math.abs(ly) - o.hd, 0);
    m = Math.min(m, Math.hypot(ex, ey) - (Math.abs(lx) < o.hw && Math.abs(ly) < o.hd ? 1 : 0));
  }
  return m;
}
const roomAtP = (x, y) => rooms.find(r => pointInPoly(x, y, r.poly)) || null;
// свободная точка в комнате, ближе к центру и подальше от мебели
function spawnPoint(r) {
  const b = bbox(r.poly), [cx, cy] = centroid(r.poly);
  let best = null;
  for (let x = b.x0 + 0.2; x < b.x1; x += 0.1) for (let y = b.y0 + 0.2; y < b.y1; y += 0.1) {
    if (!pointInPoly(x, y, r.poly)) continue;
    const c = clearance(x, y); if (c < R + 0.05) continue;
    const score = Math.min(c, 0.6) * 3 - Math.hypot(x - cx, y - cy);
    if (!best || score > best.score) best = { x, y, score };
  }
  return best || { x: cx, y: cy };
}
// ближайшая свободная точка внутри той же комнаты (чтобы не вытолкнуло сквозь стену)
function freeNear(x, y) {
  const r = roomAtP(x, y);
  if (clearance(x, y) >= R + 0.02) return [x, y];
  for (let rad = 0.1; rad <= 2.5; rad += 0.1) {
    let best = null;
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * Math.PI * 2, qx = x + Math.cos(a) * rad, qy = y + Math.sin(a) * rad;
      if (r && !pointInPoly(qx, qy, r.poly)) continue;
      const c = clearance(qx, qy); if (c >= R + 0.02 && (!best || c > best.c)) best = { c, qx, qy };
    }
    if (best) return [best.qx, best.qy];
  }
  if (r) { const p = spawnPoint(r); return [p.x, p.y]; }
  return [x, y];
}
function goTo(x, y, yaw) {
  [player.x, player.y] = freeNear(x, y);
  if (yaw !== undefined) player.yaw = yaw;
  player.vx = player.vy = 0; dirty = true;
}
function goRoom(r) {
  const p = spawnPoint(r), [cx, cy] = centroid(r.poly);
  // смотрим в сторону самой дальней точки комнаты
  let far = null; for (const v of r.poly) { const d = Math.hypot(v[0] - p.x, v[1] - p.y); if (!far || d > far.d) far = { d, v }; }
  const tx = far ? (far.v[0] + cx) / 2 : cx, ty = far ? (far.v[1] + cy) / 2 : cy;
  setMode('walk');
  goTo(p.x, p.y, Math.atan2(ty - p.y, tx - p.x));
  player.pitch = -0.08;
}

// ---------- управление ----------
const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.closest?.('input,textarea')) return;
  keys.add(e.code);
  if (e.code === 'KeyE') toggleLookDoor();
  if (e.code === 'KeyM') setMode(state.mode === 'walk' ? 'orbit' : 'walk');
  if (e.code === 'KeyN') setTime(state.time === 'day' ? 'evening' : 'day');
  if (e.code === 'KeyH') setClutter(!state.clutter);
  if (/^Digit[1-9]$/.test(e.code)) { const r = rooms[+e.code.slice(5) - 1]; if (r) goRoom(r); }
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

const canvas = renderer.domElement;
let drag = null;
canvas.addEventListener('pointerdown', e => {
  if (state.mode !== 'walk') return;
  if (e.pointerType === 'mouse' && !document.pointerLockElement && !isTouch) {
    canvas.requestPointerLock?.()?.catch?.(() => {});
    return;
  }
  if (document.pointerLockElement) { act(); return; }
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (state.mode !== 'walk') return;
  if (document.pointerLockElement) { look(e.movementX, e.movementY, 0.0021); return; }
  if (drag && drag.id === e.pointerId) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
    look(dx, dy, 0.0045);
  }
});
canvas.addEventListener('pointerup', e => {
  if (drag && drag.id === e.pointerId) { if (drag.moved < 6) act(); drag = null; }
});
canvas.addEventListener('wheel', e => {
  if (state.mode !== 'walk') return;
  camera.fov = Math.max(40, Math.min(85, camera.fov + Math.sign(e.deltaY) * 4)); camera.updateProjectionMatrix(); dirty = true;
}, { passive: true });
document.addEventListener('pointerlockchange', () => { $('#pause').hidden = !!document.pointerLockElement || state.mode !== 'walk' || !$('#start').hidden || isTouch; dirty = true; });
function look(dx, dy, k) {
  player.yaw -= dx * k; player.pitch = Math.max(-1.35, Math.min(1.35, player.pitch - dy * k)); dirty = true;
}

// сенсорный джойстик
const joy = { x: 0, y: 0, id: null };
{
  const pad = $('#joy'), knob = $('#joy i');
  const set = e => {
    const r = pad.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2); const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    joy.x = dx; joy.y = dy; knob.style.transform = `translate(${dx * 36}px,${dy * 36}px)`;
  };
  pad.addEventListener('pointerdown', e => { joy.id = e.pointerId; pad.setPointerCapture(e.pointerId); set(e); });
  pad.addEventListener('pointermove', e => { if (e.pointerId === joy.id) set(e); });
  const end = e => { if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; knob.style.transform = ''; } };
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
  pad.hidden = !isTouch;
}

// двери и шторы
let hoverDoor = null, hoverCurtain = null;
function toggleCurtain(id) {
  const it = apt.items.find(i => i.id === id); if (!it) return;
  curtainState.set(id, !(curtainState.has(id) ? curtainState.get(id) : !!it.opts?.open));
  buildItems(); OBS = allObstacles(); renderer.shadowMap.needsUpdate = true; dirty = true;
}
function act() { if (hoverDoor) toggleDoor(hoverDoor); else if (hoverCurtain) toggleCurtain(hoverCurtain); }
function toggleDoor(id) {
  const o = apt.openings.find(q => q.id === id); if (!o) return;
  doorState.set(id, doorState.get(id) > 5 ? 0 : (o.angle ?? 80) || 80);
  buildDoor(o); OBS = allObstacles(); renderer.shadowMap.needsUpdate = true; dirty = true;
  // не застрять в двери
  [player.x, player.y] = collide(player.x, player.y);
}
function toggleLookDoor() { act(); }

// ---------- обзор («кукольный домик») ----------
const orbitCam = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
const orbit = new OrbitControls(orbitCam, canvas);
orbit.enableDamping = true; orbit.dampingFactor = 0.1; orbit.maxPolarAngle = Math.PI * 0.47; orbit.minDistance = 3; orbit.maxDistance = 40;
orbit.target.copy(W(CX, CY, 0));
orbitCam.position.copy(W(CX - 4, CY - 10, 13));
orbit.enabled = false;
orbit.addEventListener('change', () => { dirty = true; });
let orbitDown = null;
canvas.addEventListener('pointerdown', e => { if (state.mode === 'orbit') orbitDown = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  if (state.mode !== 'orbit' || !orbitDown) return;
  const moved = Math.hypot(e.clientX - orbitDown[0], e.clientY - orbitDown[1]); orbitDown = null;
  if (moved > 5) return;
  // клик по полу — перейти туда
  const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1), orbitCam);
  const hit = ray.intersectObjects(gStatic.children.filter(m => m.userData.floorRoom), false)[0];
  if (hit) { const x = hit.point.x, y = -hit.point.z; setMode('walk'); goTo(x, y, Math.atan2(CY - y, CX - x)); }
});

let activeCam = camera;
function setMode(m) {
  state.mode = m;
  const walk = m === 'walk';
  orbit.enabled = !walk; activeCam = walk ? camera : orbitCam;
  gCeil.visible = walk;
  for (const g of gItems.children) if (g.userData.item?.kind === 'ceiling_drop') g.visible = walk; // подвесные потолки прячем вместе с потолком
  gtao.camera = activeCam; composer.passes[0].camera = activeCam;
  for (const r of reflectors) r.visible = true;
  if (!walk && document.pointerLockElement) document.exitPointerLock();
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('#crosshair').hidden = !walk; $('#joy').hidden = !walk || !isTouch;
  $('#pause').hidden = true;
  $('#orbitHint').hidden = walk;
  renderer.shadowMap.needsUpdate = true; dirty = true;
}
function setTime(t) { state.time = t; saveState(); applyTime(); }
function setClutter(v) {
  state.clutter = v; saveState(); gClutter.visible = v;
  obstacles = obstacles.filter(q => q.tag !== 'item');
  for (const g of gItems.children) { const ob = itemObstacle(g.userData.item); if (ob) obstacles.push(ob); }
  if (v) for (const g of gClutter.children) { const ob = itemObstacle(g.userData.item); if (ob) obstacles.push(ob); }
  OBS = allObstacles();
  document.querySelectorAll('[data-clutter]').forEach(b => b.classList.toggle('on', state.clutter));
  renderer.shadowMap.needsUpdate = true; dirty = true;
}

// ---------- миникарта ----------
const mini = $('#minimap'), mg = mini.getContext('2d');
let miniT = null;
function miniLayout() {
  const dpr = devicePixelRatio || 1, Wd = mini.clientWidth, Hd = mini.clientHeight;
  mini.width = Wd * dpr; mini.height = Hd * dpr;
  const pad = 10, k = Math.min((Wd - 2 * pad) / (ALL.x1 - ALL.x0 + 0.8), (Hd - 2 * pad) / (ALL.y1 - ALL.y0 + 0.8));
  miniT = { dpr, k, ox: Wd / 2 - CX * k, oy: Hd / 2 + CY * k };
}
const mp = (x, y) => [miniT.ox + x * miniT.k, miniT.oy - y * miniT.k];
function drawMini() {
  if (!miniT) miniLayout();
  const { dpr } = miniT;
  mg.setTransform(dpr, 0, 0, dpr, 0, 0);
  mg.clearRect(0, 0, mini.width, mini.height);
  const cur = roomAtP(player.x, player.y);
  for (const r of rooms) {
    mg.beginPath(); r.poly.forEach(([x, y], i) => { const [a, b] = mp(x, y); i ? mg.lineTo(a, b) : mg.moveTo(a, b); }); mg.closePath();
    mg.fillStyle = r === cur ? 'rgba(255,170,60,.55)' : r.floor?.startsWith('tile') ? 'rgba(200,205,212,.5)' : 'rgba(225,200,165,.45)'; mg.fill();
    mg.strokeStyle = 'rgba(20,20,25,.85)'; mg.lineWidth = 2; mg.stroke();
  }
  for (const o of apt.openings || []) {
    const [a1, b1] = mp(...o.a), [a2, b2] = mp(...o.b);
    mg.strokeStyle = o.type === 'window' ? '#8fd0ff' : '#f4efe6'; mg.lineWidth = o.type === 'window' ? 2 : 3;
    mg.beginPath(); mg.moveTo(a1, b1); mg.lineTo(a2, b2); mg.stroke();
  }
  if (state.mode === 'walk') {
    const [px, py] = mp(player.x, player.y), a = -player.yaw;
    const fov = camera.fov * DEG * camera.aspect * 0.5;
    const g = mg.createRadialGradient(px, py, 0, px, py, 34); g.addColorStop(0, 'rgba(255,200,90,.55)'); g.addColorStop(1, 'rgba(255,200,90,0)');
    mg.fillStyle = g; mg.beginPath(); mg.moveTo(px, py); mg.arc(px, py, 34, a - Math.min(fov, 1.2), a + Math.min(fov, 1.2)); mg.closePath(); mg.fill();
    mg.fillStyle = '#ff8a00'; mg.strokeStyle = '#fff'; mg.lineWidth = 2; mg.beginPath(); mg.arc(px, py, 5, 0, Math.PI * 2); mg.fill(); mg.stroke();
  }
}
mini.addEventListener('click', e => {
  const r = mini.getBoundingClientRect(), x = (e.clientX - r.left - miniT.ox) / miniT.k, y = (miniT.oy - (e.clientY - r.top)) / miniT.k;
  const room = roomAtP(x, y); if (!room) return;
  setMode('walk');
  const c = clearance(x, y);
  if (c > R) goTo(x, y); else goRoom(room);
});

// ---------- подсказка «на что смотрю» ----------
const ray = new THREE.Raycaster(); ray.far = 3.2;
let lastPick = 0;
function pick() {
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const targets = [...itemMeshes.filter(m => m.parent.parent.visible), ...gDoors.children.flatMap(g => g.children)];
  // стены тоже участвуют: подсказка не должна «видеть» предметы сквозь них
  const hit = ray.intersectObjects([...targets, ...gStatic.children.filter(m => m.isMesh)], false)[0];
  hoverDoor = hit?.object.userData.doorId || null;
  const hitItem = hit?.object.userData.item;
  hoverCurtain = !hoverDoor && hitItem?.kind === 'curtain' ? hitItem.id : null;
  let txt = '';
  if (hoverDoor) { const o = apt.openings.find(q => q.id === hoverDoor); txt = `${o?.name || 'Дверь'} — ${isTouch ? 'нажмите' : 'E или клик'}: ${doorState.get(hoverDoor) > 5 ? 'закрыть' : 'открыть'}`; }
  else if (hoverCurtain) txt = `${hitItem.name || 'Штора'} — ${isTouch ? 'нажмите' : 'E или клик'}: ${hitItem.opts?.open ? 'задёрнуть' : 'раздвинуть'}`;
  else if (hitItem) txt = hitItem.name || '';
  const el = $('#look'); if (el.textContent !== txt) { el.textContent = txt; el.hidden = !txt; }
}

// ---------- кадр ----------
let dirty = true, last = performance.now(), curRoomId = null;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state.mode === 'walk') {
    const f = [Math.cos(player.yaw), Math.sin(player.yaw)], rt = [Math.sin(player.yaw), -Math.cos(player.yaw)];
    let mf = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - joy.y;
    let mr = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + joy.x;
    const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
    if (turn) { player.yaw += turn * dt * 1.8; dirty = true; }
    const m = Math.hypot(mf, mr); if (m > 1) { mf /= m; mr /= m; }
    const sp = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : 1.35;
    const tx = (f[0] * mf + rt[0] * mr) * sp, ty = (f[1] * mf + rt[1] * mr) * sp, a = 1 - Math.exp(-dt * 10);
    player.vx += (tx - player.vx) * a; player.vy += (ty - player.vy) * a;
    const v = Math.hypot(player.vx, player.vy);
    if (v > 0.01) {
      [player.x, player.y] = collide(player.x + player.vx * dt, player.y + player.vy * dt);
      player.bob += dt * v * 5.2; dirty = true;
    } else { player.vx = player.vy = 0; }
    const bob = Math.sin(player.bob) * 0.018 * Math.min(1, v / 1.3);
    camera.position.copy(W(player.x, player.y, player.eye + bob));
    camera.rotation.set(player.pitch, player.yaw - Math.PI / 2, 0);
    if (now - lastPick > 120) { lastPick = now; pick(); }
    const r = roomAtP(player.x, player.y);
    if ((r?.id || null) !== curRoomId) { curRoomId = r?.id || null; $('#room').textContent = r ? r.name : ''; document.querySelectorAll('[data-room]').forEach(b => b.classList.toggle('on', b.dataset.room === curRoomId)); }
  } else orbit.update();
  if (dirty) { composer.render(dt); drawMini(); dirty = false; }
}

// ---------- интерфейс ----------
function ui() {
  const list = $('#rooms');
  list.innerHTML = rooms.map((r, i) => `<button data-room="${r.id}" title="Клавиша ${i + 1}"><b>${i + 1}</b> ${r.name}<em>${area(r.poly).toFixed(1)} м²</em></button>`).join('');
  list.addEventListener('click', e => { const b = e.target.closest('[data-room]'); if (b) goRoom(rooms.find(r => r.id === b.dataset.room)); });
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  document.querySelectorAll('[data-time]').forEach(b => b.onclick = () => setTime(b.dataset.time));
  document.querySelectorAll('[data-q]').forEach(b => b.onclick = () => { state.quality = b.dataset.q; saveState(); applyQuality(); });
  document.querySelectorAll('[data-clutter]').forEach(b => b.onclick = () => setClutter(!state.clutter));
  $('#fs').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
  $('#help').onclick = () => { $('#start').hidden = false; };
  $('#go').onclick = () => { $('#start').hidden = true; setMode('walk'); if (!isTouch) canvas.requestPointerLock?.()?.catch?.(() => {}); };
  $('#src').textContent = fromEditor ? 'Показана ваша версия из редактора (правки, сохранённые в этом браузере).' : '';
  $('#keys').hidden = isTouch; $('#touchKeys').hidden = !isTouch;
}

// ---------- старт ----------
buildStatic();
OBS = allObstacles();
ui();
applyQuality();
OBS = allObstacles();
applyTime();
setClutter(state.clutter);
const entr = apt.openings.find(o => o.type === 'entrance');
const startRoom = entr ? roomAtP((entr.a[0] + entr.b[0]) / 2 + 0.01, (entr.a[1] + entr.b[1]) / 2 + 0.6) || rooms[0] : rooms[0];
if (entr) {
  // встаём у входной двери лицом в квартиру
  const mx = (entr.a[0] + entr.b[0]) / 2, my = (entr.a[1] + entr.b[1]) / 2, c = centroid(startRoom.poly);
  const L = Math.hypot(entr.b[0] - entr.a[0], entr.b[1] - entr.a[1]); let nx = -(entr.b[1] - entr.a[1]) / L, ny = (entr.b[0] - entr.a[0]) / L;
  if (!pointInPoly(mx + nx * 0.6, my + ny * 0.6, startRoom.poly)) { nx = -nx; ny = -ny; }
  goTo(mx + nx * 0.75, my + ny * 0.75, Math.atan2(c[1] - my, c[0] - mx));
} else goRoom(startRoom);
setMode('walk');
$('#pause').hidden = true;
addEventListener('resize', () => { resize(); miniLayout(); });
miniLayout();
requestAnimationFrame(frame);
// для отладки из консоли
window.__tour = { get reflectors() { return reflectors; }, sun, renderer, scene, camera, goTo, goRoom: i => goRoom(rooms[i]), setTime, setMode, setClutter, player, look: (yaw, pitch = -0.08) => { player.yaw = yaw; player.pitch = pitch; dirty = true; }, rooms };
