/**
 * 把 Salamander Grand Piano V3（CC-BY 3.0，Alexander Holm）接入 manifest。
 *
 * 用法：
 *   node tools/import_salamander.mjs samples/salamander/piano
 *
 * 期望文件名形如 A0v1.wav / C#4v16.wav（音名+八度+v层号，1..16）。
 * 生成 bank `pianoSalamander`（mode: note），vel 归一化为 layer/16。
 * 只写 manifest，不动音频文件本身；重跑幂等。
 */
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error('用法: node tools/import_salamander.mjs <解压后的钢琴目录>');
  process.exit(1);
}
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// 递归收集 wav
const files = [];
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.wav$/i.test(e.name)) files.push({ p, name: e.name });
  }
})(dir);

const samples = [];
let skipped = 0;
for (const { p, name } of files) {
  const m = /^([A-Ga-g])([#b]?)(-?\d)v(\d{1,2})\.wav$/i.exec(name);
  if (!m) { skipped++; continue; }
  let pc = PC[m[1].toUpperCase()];
  if (m[2] === '#') pc += 1;
  if (m[2] === 'b') pc -= 1;
  const midi = 12 * (parseInt(m[3], 10) + 1) + pc;
  const layer = parseInt(m[4], 10);
  samples.push({
    f: name,
    midi,
    rr: 1,
    vel: +(layer / 16).toFixed(3),
  });
}
if (!samples.length) { console.error('没有匹配到 A0v1.wav 这类文件'); process.exit(1); }

const libRoot = 'salamander/piano';
const manifestPath = 'src/config/manifest.json';
const mf = JSON.parse(readFileSync(manifestPath, 'utf8'));
mf.banks.pianoSalamander = {
  dir: libRoot,
  mode: 'note',
  samples: samples.sort((a, b) => a.midi - b.midi || a.vel - b.vel),
};
writeFileSync(manifestPath, JSON.stringify(mf));

const roots = new Set(samples.map((s) => s.midi));
const layers = new Set(samples.map((s) => s.vel));
console.log(`接入 ${samples.length} 个样本（跳过 ${skipped}）`);
console.log(`根音 ${roots.size} 个（${Math.min(...roots)}–${Math.max(...roots)}），力度层 ${layers.size} 层`);

// 统计磁盘占用，提醒 samples/ 不入库
let bytes = 0;
for (const s of samples) { try { bytes += statSync(join(dir, s.f)).size; } catch { /* 子目录时忽略 */ } }
console.log(`体积约 ${(bytes / 1024 / 1024).toFixed(0)} MB（samples/ 已在 .gitignore）`);
console.log(`提示：在 src/config/instruments.mjs 里把 piano 的 S('piano', …) 改成 S('pianoSalamander', …) 即可切换。`);
