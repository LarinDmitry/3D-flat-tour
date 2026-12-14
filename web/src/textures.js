// Процедурные текстуры (canvas): ламинат, плитка, кирпич, обои. Размер — сколько метров покрывает одна текстура.
import * as THREE from 'three';
import { rng } from './kinds.js';

function canvas(px) { const c = document.createElement('canvas'); c.width = c.height = px; return [c, c.getContext('2d')]; }
const shade = (hex, k) => {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = v => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
};

const GEN = {
  wood: { size: 2.4, draw(g, S, R) {
    const rows = 12, rh = S / rows, base = '#b98a5a';
    for (let r = 0; r < rows; r++) {
      let x = -((r * 0.37) % 1) * S * 0.5;
      while (x < S) {
        const len = S * 0.5;
        g.fillStyle = shade(base, 0.82 + R() * 0.3); g.fillRect(x, r * rh, len, rh);
        for (let k = 0; k < 7; k++) { g.strokeStyle = `rgba(80,50,25,${0.06 + R() * 0.1})`; g.lineWidth = 1 + R() * 2; g.beginPath(); const yy = r * rh + R() * rh; g.moveTo(x, yy); g.bezierCurveTo(x + len * 0.3, yy + (R() - 0.5) * 8, x + len * 0.6, yy + (R() - 0.5) * 8, x + len, yy + (R() - 0.5) * 6); g.stroke(); }
        g.fillStyle = 'rgba(60,35,15,0.55)'; g.fillRect(x, r * rh, 2, rh);
        x += len;
      }
      g.fillStyle = 'rgba(60,35,15,0.45)'; g.fillRect(0, r * rh, S, 2);
    }
  } },
  tile: { size: 1.2, draw(g, S, R) {
    const n = 2, t = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.fillStyle = shade('#cfcac4', 0.95 + R() * 0.08); g.fillRect(i * t, j * t, t, t); }
    g.strokeStyle = '#a49d95'; g.lineWidth = 3; for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * t, 0); g.lineTo(i * t, S); g.stroke(); g.beginPath(); g.moveTo(0, i * t); g.lineTo(S, i * t); g.stroke(); }
  } },
  tile_beige: { size: 1.2, draw(g, S, R) {
    const cols = 2, rows = 4, w = S / cols, h = S / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      g.fillStyle = shade('#ddd7cf', 0.95 + R() * 0.07); g.fillRect(i * w, j * h, w, h);
      for (let k = 0; k < 6; k++) { g.strokeStyle = 'rgba(150,140,130,0.12)'; g.lineWidth = 2; g.beginPath(); const y = j * h + R() * h; g.moveTo(i * w, y); g.lineTo(i * w + w, y + (R() - 0.5) * 20); g.stroke(); }
    }
    g.strokeStyle = '#c3bcb2'; g.lineWidth = 2; for (let i = 0; i <= cols; i++) { g.beginPath(); g.moveTo(i * w, 0); g.lineTo(i * w, S); g.stroke(); } for (let j = 0; j <= rows; j++) { g.beginPath(); g.moveTo(0, j * h); g.lineTo(S, j * h); g.stroke(); }
  } },
  tile_gray: { size: 1.2, draw(g, S, R) {
    const cols = 2, rows = 4, w = S / cols, h = S / rows;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      g.fillStyle = shade('#c4bfb9', 0.93 + R() * 0.08); g.fillRect(i * w, j * h, w, h);
      for (let k = 0; k < 10; k++) { g.strokeStyle = 'rgba(120,115,110,0.15)'; g.lineWidth = 2; g.beginPath(); const y = j * h + R() * h; g.moveTo(i * w, y); g.lineTo(i * w + w, y + (R() - 0.5) * 10); g.stroke(); }
    }
    g.strokeStyle = '#a9a39c'; g.lineWidth = 2; for (let i = 0; i <= cols; i++) { g.beginPath(); g.moveTo(i * w, 0); g.lineTo(i * w, S); g.stroke(); } for (let j = 0; j <= rows; j++) { g.beginPath(); g.moveTo(0, j * h); g.lineTo(S, j * h); g.stroke(); }
  } },
  brick: { size: 1.0, draw(g, S, R) {
    g.fillStyle = '#dcd8d1'; g.fillRect(0, 0, S, S);
    const rows = 15, bh = S / rows, bw = S / 4;
    for (let r = 0; r < rows; r++) for (let c = -1; c < 5; c++) {
      const x = c * bw + (r % 2 ? bw / 2 : 0);
      g.fillStyle = shade('#f3f1ec', 0.94 + R() * 0.07); g.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
    }
  } },
  triangles: { size: 1.6, draw(g, S, R) {
    const n = 4, t = S / n, cols = ['#2f6f73', '#5f9a9a', '#9fc2c0', '#d9e4e0', '#7a8f91', '#3f5f66', '#c7d6d1'];
    for (let j = 0; j < n * 2; j++) for (let i = -1; i <= n; i++) {
      const y = j * t / 2, x = i * t + (j % 2 ? t / 2 : 0);
      g.fillStyle = cols[Math.floor(R() * cols.length)]; g.globalAlpha = 0.85;
      g.beginPath(); g.moveTo(x, y + t / 2); g.lineTo(x + t / 2, y); g.lineTo(x + t, y + t / 2); g.closePath(); g.fill();
      g.fillStyle = cols[Math.floor(R() * cols.length)];
      g.beginPath(); g.moveTo(x + t / 2, y); g.lineTo(x + t, y + t / 2); g.lineTo(x + 1.5 * t, y); g.closePath(); g.fill();
    }
    g.globalAlpha = 1;
    for (let k = 0; k < 400; k++) { g.fillStyle = `rgba(255,255,255,${R() * 0.12})`; g.fillRect(R() * S, R() * S, 2 + R() * 30, 1 + R() * 3); }
  } },
  stars: { size: 1.0, draw(g, S, R) {
    g.fillStyle = '#f1f0ee'; g.fillRect(0, 0, S, S);
    g.fillStyle = '#9a9a9c';
    for (let k = 0; k < 26; k++) {
      const cx = R() * S, cy = R() * S, r = 10 + R() * 14;
      g.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
      g.closePath(); g.fill();
    }
  } },
  music: { size: 1.2, draw(g, S, R) {
    g.fillStyle = '#efebe7'; g.fillRect(0, 0, S, S);
    const words = ['MUSIC', 'ROCK', 'PLAY', 'LOVE', 'SOUND', 'MUSIC', 'POP', 'STAR', 'DANCE'];
    for (let y = 18; y < S; y += 30) for (let x = -40; x < S; x += 90 + R() * 40) {
      g.font = `bold ${12 + R() * 16}px Arial`; g.fillStyle = R() < 0.5 ? 'rgba(200,120,140,0.55)' : 'rgba(150,150,160,0.5)';
      g.fillText(words[Math.floor(R() * words.length)], x, y + R() * 6);
    }
  } },
};

const cache = new Map();
export function texture(name, S = 512) {
  if (!GEN[name]) return null;
  const key = name + '@' + S;
  if (cache.has(key)) return cache.get(key);
  const [c, g] = canvas(S);
  GEN[name].draw(g, S, rng(name));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData.size = GEN[name].size;
  cache.set(key, t);
  return t;
}
export const texSize = name => GEN[name]?.size || 1;
export const hasTexture = name => !!GEN[name];

// Картинка текстуры для SVG-плана (data URL)
const urlCache = new Map();
export function textureURL(name, px = 256) {
  if (!GEN[name]) return null;
  if (urlCache.has(name)) return urlCache.get(name);
  const [c, g] = canvas(512); GEN[name].draw(g, 512, rng(name));
  const [c2, g2] = canvas(px); g2.drawImage(c, 0, 0, px, px);
  const u = c2.toDataURL('image/jpeg', 0.8);
  urlCache.set(name, u);
  return u;
}
