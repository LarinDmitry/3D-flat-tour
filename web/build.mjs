// Сборка в самодостаточные HTML-файлы: ../Квартира.html (редактор) и ../3D-тур.html (прогулка)
// Встраивает: JS (three.js и код), CSS, данные data/apartment.json и список кадров frames/full.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dataPath = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'data/apartment.json');
const out = resolve(root, 'Квартира.html');

const res = await build({
  entryPoints: [resolve(here, 'src/main.js')],
  bundle: true, format: 'iife', minify: true, write: false, target: 'es2020', legalComments: 'none',
});
const js = res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync(resolve(here, 'src/style.css'), 'utf8');
const data = JSON.stringify(JSON.parse(readFileSync(dataPath, 'utf8'))).replace(/<\//g, '<\\/');
const fdir = resolve(root, 'frames/full');
const frames = existsSync(fdir) ? readdirSync(fdir).filter(f => /^f_[\d.]+\.jpg$/.test(f)).map(f => [parseFloat(f.slice(2, -4)), f]).sort((a, b) => a[0] - b[0]) : [];

let html = readFileSync(resolve(here, 'index.html'), 'utf8');
html = html.replace('/*CSS*/', () => css).replace('/*DATA*/null', () => data).replace('/*FRAMES*/[]', () => JSON.stringify(frames)).replace('/*JS*/', () => js);
writeFileSync(out, html);
console.log(`OK: ${out} (${(html.length / 1024).toFixed(0)} КБ, кадров: ${frames.length})`);

// 3D-тур
const tres = await build({
  entryPoints: [resolve(here, 'src/tour.js')],
  bundle: true, format: 'iife', minify: true, write: false, target: 'es2020', legalComments: 'none',
});
const tjs = tres.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const tout = resolve(root, '3D-тур.html');
const thtml = readFileSync(resolve(here, 'tour.html'), 'utf8').replace('/*DATA*/null', () => data).replace('/*JS*/', () => tjs);
writeFileSync(tout, thtml);
console.log(`OK: ${tout} (${(thtml.length / 1024).toFixed(0)} КБ)`);
