// apartment.json -> build/baked.json (готовые детали для Blender)
// Использование: node tools/bake.mjs [путь к apartment.json] [выход]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeScene } from '../web/src/geom.js';
import { CATS } from '../web/src/kinds.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2] || resolve(root, 'data/apartment.json');
const out = process.argv[3] || resolve(root, 'build/baked.json');
const apt = JSON.parse(readFileSync(src, 'utf8'));
const baked = bakeScene(apt);
baked.cats = Object.fromEntries(Object.entries(CATS).map(([k, v]) => [k, v.label]));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(baked));
const nParts = baked.items.reduce((s, i) => s + i.parts.length, 0);
console.log(`baked: ${baked.items.length} предметов, ${nParts} деталей, ${baked.walls.length} комнат -> ${out}`);
