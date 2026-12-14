// 3D-вид (three.js). Внутри корневой группы используется система координат плана: z — вверх.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { store, on, live, finishLive, checkpoint, select, getItem, isVisible, snapV, r2 } from './store.js';
import { buildParts, resolve } from './kinds.js';
import { roomWalls, openingParts, bbox, FLOOR_COLORS, roomAt, pointInPoly } from './geom.js';
import { texture, texSize, hasTexture } from './textures.js';

const DEG = Math.PI / 180;

export function createView3D(host) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  renderer.domElement.classList.add('view3d-canvas');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#dde2e8');
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.12;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.screenSpacePanning = true;

  const hemi = new THREE.HemisphereLight(0xffffff, 0xb8ad9d, 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3e0, 1.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const root = new THREE.Group(); root.rotation.x = -Math.PI / 2; root.name = 'Квартира';
  scene.add(root);
  const gFloors = new THREE.Group(); gFloors.name = 'Полы';
  const gWalls = new THREE.Group(); gWalls.name = 'Стены';
  const gOpen = new THREE.Group(); gOpen.name = 'Двери и окна';
  const gItems = new THREE.Group(); gItems.name = 'Предметы';
  root.add(gFloors, gWalls, gOpen, gItems);

  const selHelper = new THREE.BoxHelper(undefined, 0xffa000); selHelper.visible = false; scene.add(selHelper);
  const hovHelper = new THREE.BoxHelper(undefined, 0x4aa3ff); hovHelper.visible = false; scene.add(hovHelper);

  let cut = true, cutH = 1.25, needs = true, walking = false;
  const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.9); // в режиме среза отсекаем всё выше 1.9 м
  const applyClip = () => { renderer.clippingPlanes = cut ? [clipPlane] : []; };
  applyClip();

  // ---------- материалы и геометрии ----------
  const GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 28).rotateX(Math.PI / 2),
    sph: new THREE.SphereGeometry(0.5, 20, 14),
  };
  const mats = new Map();
  function mat(color, m) {
    const key = color + '|' + (m || '');
    if (mats.has(key)) return mats.get(key);
    const c = new THREE.Color(color);
    let M;
    switch (m) {
      case 'glass': M = new THREE.MeshPhysicalMaterial({ color: c, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0, depthWrite: false }); break;
      case 'film': M = new THREE.MeshPhysicalMaterial({ color: c, transparent: true, opacity: 0.07, roughness: 0.35, metalness: 0, depthWrite: false, side: THREE.DoubleSide }); break;
    case 'mirror': M = new THREE.MeshStandardMaterial({ color: c, metalness: 1, roughness: 0.04, envMapIntensity: 1.4 }); break;
      case 'metal': M = new THREE.MeshStandardMaterial({ color: c, metalness: 0.9, roughness: 0.3 }); break;
      case 'gloss': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.18, metalness: 0.0 }); break;
      case 'screen': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.12, metalness: 0.2 }); break;
      case 'emit': M = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.9, roughness: 0.6 }); break;
      case 'fabric': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 }); break;
      case 'wood': M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.55 }); break;
      default: M = new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 });
    }
    mats.set(key, M);
    return M;
  }
  const finishMats = new Map();
  function finishMat(finish, color) {
    const key = finish + '|' + color;
    if (finishMats.has(key)) return finishMats.get(key);
    const t = hasTexture(finish) ? texture(finish) : null;
    const M = new THREE.MeshStandardMaterial({ color: t ? 0xffffff : new THREE.Color(color), map: t, roughness: finish.startsWith('tile') ? 0.35 : 0.85 });
    finishMats.set(key, M);
    return M;
  }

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

  // Бокс с UV в мировых координатах (для стен с текстурами)
  function worldUVBox(p, material, size) {
    const g = new THREE.BoxGeometry(p.s[0], p.s[1], p.s[2]);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p.p), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, (p.r?.[2] || 0) * DEG)), new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(m);
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
      let u, v;
      if (nz > nx && nz > ny) { u = x; v = y; } else if (nx > ny) { u = y; v = z; } else { u = x; v = z; }
      uv.setXY(i, u / size, v / size);
    }
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = true; mesh.receiveShadow = true;
    return mesh;
  }

  const clampPart = p => {
    if (!cut) return p;
    const z0 = p.p[2] - p.s[2] / 2, z1 = p.p[2] + p.s[2] / 2;
    if (z0 >= cutH) return null;
    if (z1 <= cutH) return p;
    return { ...p, p: [p.p[0], p.p[1], (z0 + cutH) / 2], s: [p.s[0], p.s[1], cutH - z0] };
  };

  function clear(g) {
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse(o => { if (o.geometry && !Object.values(GEO).includes(o.geometry)) o.geometry.dispose(); });
    }
  }

  // ---------- построение ----------
  function buildStructure() {
    applyClip();
    clear(gFloors); clear(gWalls); clear(gOpen);
    const apt = store.apt;
    for (const r of apt.rooms) {
      if (r.solid) {
        const b = bbox(r.poly), H = cut ? cutH : (apt.wallHeight || 2.7);
        const host = apt.rooms.find(q => !q.solid && pointInPoly((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, q.poly));
        const m = partMesh({ t: 'box', p: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, H / 2], s: [b.x1 - b.x0, b.y1 - b.y0, H], c: host?.wall || '#e9e7e3' });
        m.name = r.name; gWalls.add(m); continue;
      }
      const shape = new THREE.Shape(r.poly.map(([x, y]) => new THREE.Vector2(x, y)));
      const g = new THREE.ShapeGeometry(shape);
      const kind = r.floor || 'wood', tname = kind.startsWith('tile') ? 'tile' : kind === 'wood' ? 'wood' : null;
      const size = tname ? texSize(tname) : 1;
      const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / size, uv.getY(i) / size);
      const fm = new THREE.MeshStandardMaterial({ color: tname ? 0xffffff : new THREE.Color(FLOOR_COLORS[kind] || '#b98a5a'), map: tname ? texture(tname) : null, roughness: tname === 'tile' ? 0.35 : 0.6 });
      const fl = new THREE.Mesh(g, fm); fl.receiveShadow = true; fl.name = 'Пол — ' + r.name; fl.userData.roomId = r.id;
      gFloors.add(fl);
      const wg = new THREE.Group(); wg.name = 'Стены — ' + r.name;
      for (const p0 of roomWalls(apt, r)) {
        const p = clampPart(p0); if (!p) continue;
        if (p.skirting) { wg.add(partMesh({ ...p, c: '#f4f4f2' })); continue; }
        const fin = p.finish || 'paint';
        let M = finishMat(fin, p.c || r.wall || '#e9e7e3');
        if (p.inner && fin !== 'paint') {
          // отделка только на грани, обращённой в комнату; торцы и обратная сторона — окрашенная стена
          const plain = finishMat('paint', r.wall || '#e9e7e3'), arr = Array(6).fill(plain);
          arr[p.inner > 0 ? 2 : 3] = M; M = arr;
        }
        const mesh = worldUVBox(p, M, hasTexture(fin) ? texSize(fin) : 1);
        mesh.userData.roomId = r.id;
        wg.add(mesh);
      }
      gWalls.add(wg);
    }
    for (const o of apt.openings || []) {
      const og = new THREE.Group(); og.name = o.name || o.id; og.userData.openingId = o.id;
      for (const p0 of openingParts(apt, o)) { const p = clampPart(p0); if (p) { const m = partMesh(p); m.userData.openingId = o.id; og.add(m); } }
      gOpen.add(og);
    }
    fitShadow();
    needs = true;
  }

  const itemGroups = new Map();
  function buildItem(it) {
    const o = resolve(it);
    const g = new THREE.Group();
    g.name = o.name || o.id; g.userData.itemId = o.id;
    for (const p of buildParts(o)) { const m = partMesh(p); m.userData.itemId = o.id; g.add(m); }
    placeItem(g, o);
    return g;
  }
  function placeItem(g, o) {
    g.position.set(o.x, o.y, o.z || 0);
    g.rotation.set(0, 0, (o.rot || 0) * DEG);
    g.visible = isVisible(o) && !(cut && (o.z || 0) >= cutH * 0.95);
  }
  function buildItems() {
    clear(gItems); itemGroups.clear();
    for (const it of store.apt.items) { const g = buildItem(it); gItems.add(g); itemGroups.set(it.id, g); }
    updateSel(); needs = true;
  }
  function rebuildItem(id) {
    const old = itemGroups.get(id); if (old) { gItems.remove(old); }
    const it = getItem(id); if (!it) return;
    const g = buildItem(it); gItems.add(g); itemGroups.set(id, g); updateSel(); needs = true;
  }

  function updateSel() {
    const s = store.sel;
    const g = s?.type === 'item' ? itemGroups.get(s.id) : s?.type === 'opening' ? gOpen.children.find(c => c.userData.openingId === s.id) : null;
    if (g && g.visible) { selHelper.setFromObject(g); selHelper.visible = true; } else selHelper.visible = false;
    needs = true;
  }

  function aptBox() {
    const b = bbox(store.apt.rooms.flatMap(r => r.poly));
    return { ...b, cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, span: Math.max(b.x1 - b.x0, b.y1 - b.y0) };
  }
  function fitShadow() {
    const b = aptBox(), s = b.span / 2 + 1.5;
    // мир плана (x, y, z) -> three (x, z, -y)
    sun.position.set(b.cx - 4, 14, -b.cy + 7);
    sun.target.position.set(b.cx, 0, -b.cy);
    const c = sun.shadow.camera; c.left = -s * 1.3; c.right = s * 1.3; c.top = s * 1.3; c.bottom = -s * 1.3; c.near = 1; c.far = 40; c.updateProjectionMatrix();
  }

  function preset(name) {
    const b = aptBox();
    controls.target.set(b.cx, 0.3, -b.cy);
    if (name === 'top') camera.position.set(b.cx, b.span * 1.35, -b.cy + 0.01);
    else if (name === 'front') camera.position.set(b.cx, b.span * 0.55, -b.cy + b.span * 0.95);
    else camera.position.set(b.cx - b.span * 0.35, b.span * 0.85, -b.cy + b.span * 0.75);
    controls.update(); needs = true;
  }

  function focusItem(id) {
    const g = itemGroups.get(id); if (!g) return;
    const box = new THREE.Box3().setFromObject(g), c = box.getCenter(new THREE.Vector3());
    const off = camera.position.clone().sub(controls.target).setLength(Math.max(3.5, box.getSize(new THREE.Vector3()).length() * 2.5));
    controls.target.copy(c); camera.position.copy(c).add(off); controls.update(); needs = true;
  }

  // ---------- взаимодействие ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let down = null, dragItem = null;
  const toNDC = e => { const r = renderer.domElement.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
  function pick(e, groups) {
    toNDC(e); ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(groups, true);
    for (const h of hits) {
      let o = h.object, vis = true;
      for (let q = o; q; q = q.parent) if (!q.visible) vis = false;
      if (!vis) continue;
      if (o.userData.itemId || o.userData.openingId || o.userData.roomId) return h;
    }
    return null;
  }
  const planeHit = (e, z) => {
    toNDC(e); ray.setFromCamera(ndc, camera);
    const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -z), v = new THREE.Vector3();
    return ray.ray.intersectPlane(pl, v) ? [v.x, -v.z] : null;
  };

  renderer.domElement.addEventListener('pointerdown', e => {
    if (walking || e.button !== 0) return;
    down = { x: e.clientX, y: e.clientY };
    if (store.mode !== 'items') return;
    const h = pick(e, [gItems]);
    if (h?.object.userData.itemId) {
      const id = h.object.userData.itemId, it = getItem(id), o = resolve(it);
      const p0 = planeHit(e, o.z || 0);
      if (p0) { dragItem = { id, p0, x0: it.x, y0: it.y, z: o.z || 0, started: false }; controls.enabled = false; }
    }
  });
  renderer.domElement.addEventListener('pointermove', e => {
    if (walking) return;
    if (dragItem && down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) {
      const p = planeHit(e, dragItem.z); if (!p) return;
      if (!dragItem.started) { checkpoint(); dragItem.started = true; if (store.sel?.id !== dragItem.id) select({ type: 'item', id: dragItem.id }); }
      const nx = dragItem.x0 + p[0] - dragItem.p0[0], ny = dragItem.y0 + p[1] - dragItem.p0[1];
      live(a => { const it = a.items.find(i => i.id === dragItem.id); it.x = r2(e.altKey ? nx : snapV(nx)); it.y = r2(e.altKey ? ny : snapV(ny)); }, { type: 'item', id: dragItem.id, move: true });
      return;
    }
    if (!down) {
      const h = pick(e, [gItems]);
      const id = h?.object.userData.itemId;
      const g = id && itemGroups.get(id);
      if (g && !(store.sel?.id === id)) { hovHelper.setFromObject(g); hovHelper.visible = true; } else hovHelper.visible = false;
      renderer.domElement.style.cursor = id ? 'pointer' : '';
      needs = true;
    }
  });
  renderer.domElement.addEventListener('pointerup', e => {
    if (walking) return;
    const wasDrag = dragItem?.started;
    controls.enabled = true;
    if (wasDrag) { dragItem = null; down = null; finishLive({ type: 'all' }); return; }
    dragItem = null;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
      const h = pick(e, [gItems, gOpen, gFloors]);
      const u = h?.object.userData || {};
      if (u.itemId) select({ type: 'item', id: u.itemId });
      else if (u.openingId) select({ type: 'opening', id: u.openingId });
      else if (u.roomId) select({ type: 'room', id: u.roomId });
      else select(null);
    }
    down = null;
  });

  // ---------- прогулка ----------
  const plc = new PointerLockControls(camera, renderer.domElement);
  const keys = new Set();
  const saved = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  function startWalk() {
    saved.pos.copy(camera.position); saved.target.copy(controls.target);
    let rx, ry;
    const s = store.sel;
    if (s?.type === 'room') { const r = store.apt.rooms.find(q => q.id === s.id); const b = bbox(r.poly); rx = (b.x0 + b.x1) / 2; ry = (b.y0 + b.y1) / 2; }
    else { const hall = store.apt.rooms.find(q => q.id === 'hall') || store.apt.rooms[0]; rx = 1.6; ry = 0.9; if (!roomAt(store.apt, rx, ry)) { const b = bbox(hall.poly); rx = (b.x0 + b.x1) / 2; ry = (b.y0 + b.y1) / 2; } }
    camera.position.set(rx, 1.6, -ry);
    camera.lookAt(rx + 1, 1.6, -ry);
    controls.enabled = false;
    plc.lock();
  }
  plc.addEventListener('lock', () => { walking = true; if (cut) { cut = false; buildStructure(); buildItems(); } host.classList.add('walking'); host.dispatchEvent(new CustomEvent('walk', { detail: true })); });
  plc.addEventListener('unlock', () => {
    walking = false; host.classList.remove('walking');
    camera.position.copy(saved.pos); controls.target.copy(saved.target); controls.enabled = true; controls.update();
    host.dispatchEvent(new CustomEvent('walk', { detail: false }));
    needs = true;
  });
  window.addEventListener('keydown', e => { if (walking) { keys.add(e.code); e.preventDefault(); } });
  window.addEventListener('keyup', e => keys.delete(e.code));

  // ---------- цикл ----------
  const clock = new THREE.Clock();
  function resize() {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); needs = true;
  }
  new ResizeObserver(resize).observe(host);
  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, clock.getDelta());
    if (!host.clientWidth) return;
    if (walking) {
      const sp = (keys.has('ShiftLeft') ? 3.5 : 1.8) * dt;
      if (keys.has('KeyW') || keys.has('ArrowUp')) plc.moveForward(sp);
      if (keys.has('KeyS') || keys.has('ArrowDown')) plc.moveForward(-sp);
      if (keys.has('KeyA') || keys.has('ArrowLeft')) plc.moveRight(-sp);
      if (keys.has('KeyD') || keys.has('ArrowRight')) plc.moveRight(sp);
      camera.position.y = 1.6;
      renderer.render(scene, camera); return;
    }
    const ch = controls.update();
    if (ch || needs) { if (selHelper.visible) updateSel(); renderer.render(scene, camera); needs = false; }
  }

  on(ev => {
    if (ev.type === 'select') { updateSel(); return; }
    if (ev.type === 'item') {
      if (ev.move) { const g = itemGroups.get(ev.id), it = getItem(ev.id); if (g && it) { placeItem(g, resolve(it)); updateSel(); } }
      else rebuildItem(ev.id);
      needs = true; return;
    }
    if (ev.type === 'visibility') { for (const it of store.apt.items) { const g = itemGroups.get(it.id); if (g) placeItem(g, resolve(it)); } updateSel(); return; }
    if (ev.type === 'structure') { buildStructure(); return; }
    buildStructure(); buildItems();
  });

  buildStructure(); buildItems(); resize(); preset('34'); loop();

  return {
    preset, focusItem, startWalk,
    setCut(v) { cut = v; buildStructure(); buildItems(); },
    get cut() { return cut; },
    setHover(id) { const g = id && itemGroups.get(id); if (g) { hovHelper.setFromObject(g); hovHelper.visible = true; } else hovHelper.visible = false; needs = true; },
    exportGLB() {
      return new Promise((res, rej) => {
        const wasCut = cut; if (cut) { cut = false; buildStructure(); buildItems(); }
        const exp = new GLTFExporter();
        exp.parse(root, buf => { if (wasCut) { cut = true; buildStructure(); buildItems(); } res(new Blob([buf], { type: 'model/gltf-binary' })); }, err => rej(err), { binary: true, onlyVisible: true });
      });
    },
    screenshot() { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/png'); },
  };
}
