/**
 * 指标回归门禁：把"这一版相对上一版有没有偷偷变坏"变成一条可执行命令。
 *
 * 为什么需要它：verify.mjs 检查的是**绝对阈值**（Crest > 14 之类），只要还在区间内就放行。
 * v1.12 的踩镲 ×0.90 把谱质心从 266 拉到 243（比参照暗 6.5%），verify 依然"通过"——
 * 因为 243 也在合理区间内。改一个参数、坏另一个指标，这种事故只能靠**相对基线**发现。
 *
 * 用法：
 *   node tools/regress.mjs --save      # 把当前 out/*.wav 的指标存成基线
 *   node tools/regress.mjs --check     # 与基线对比，超阈值时退出码 1
 *   node tools/regress.mjs --check --warn   # 只报告不失败（探索阶段用）
 *
 * 阈值不是拍脑袋：每个值取"人耳刚能察觉"的量级。
 * 响度/Crest 0.4dB、质心 4Hz、Side-Mid 0.6dB 以下基本听不出，
 * 超过这个量级就说明改动确实动了声音，需要人来判断是变好还是变坏。
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './compare_reference.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const BASE = join(OUT, 'baseline.json');
// v1.38：覆盖全部七首（此前只有四首，tide/ember/genre 改了也不会被门禁发现）。
// 名字即 index.mjs 落盘的 tag，顺序只影响打印。
const TAGS = ['pop', 'orchestra', 'trap', 'jrock', 'tide_6-8_168', 'ember_6-8_152', 'genre_jRock'];

/** 标量指标 + 容差。rel=true 表示按相对百分比判断（平坦度是 0.004 量级，绝对值没意义）。 */
const SPEC = [
  { k: 'rmsDb', label: 'RMS', tol: 0.4, unit: 'dB' },
  { k: 'crestDb', label: 'Crest', tol: 0.4, unit: 'dB' },
  { k: 'lra', label: 'LRA', tol: 0.8, unit: '' },
  { k: 'centroidHz', label: '谱质心', tol: 4, unit: 'Hz' },
  { k: 'flatness', label: '谱平坦度', tol: 0.15, rel: true, unit: '' },
  { k: 'sideMidDb', label: 'Side/Mid', tol: 0.6, unit: 'dB' },
  { k: 'corr', label: '相关度', tol: 0.03, unit: '' },
  { k: 'monoLossDb', label: '单声道损失', tol: 0.3, unit: 'dB' },
  { k: 'onsetPerSec', label: '起音/秒', tol: 0.25, unit: '' },
];

const BAND_TOL = 1.0;   // 八度带能量占比，百分点

function collect() {
  const out = {};
  for (const tag of TAGS) {
    const f = join(OUT, `${tag}.wav`);
    if (!existsSync(f)) {
      console.error(`缺少 ${f}，先跑 node src/index.mjs --seed 42`);
      process.exit(2);
    }
    out[tag] = analyze(f);
  }
  return out;
}

const fmt = (v, d = 2) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(d)) : String(v));

function main() {
  const args = process.argv.slice(2);
  const save = args.includes('--save');
  const check = args.includes('--check');
  const warnOnly = args.includes('--warn');

  if (!save && !check) {
    console.log('用法: node tools/regress.mjs --save | --check [--warn]');
    process.exit(0);
  }

  const now = collect();

  if (save) {
    // 只存指标，不存音频；baseline.json 进 .gitignore（每台机器的采样库可能不同）
    writeFileSync(BASE, JSON.stringify(now, null, 1));
    console.log(`基线已保存: ${BASE}`);
    for (const tag of TAGS) {
      const r = now[tag];
      console.log(`  ${tag.padEnd(10)} Crest ${fmt(r.crestDb, 1)}  LRA ${fmt(r.lra, 1)}  ` +
        `质心 ${r.centroidHz}Hz  Side/Mid ${fmt(r.sideMidDb, 1)}dB`);
    }
    return;
  }

  if (!existsSync(BASE)) {
    console.error(`没有基线（${BASE}）。先跑 --save。`);
    process.exit(2);
  }
  const base = JSON.parse(readFileSync(BASE, 'utf8'));

  let fails = 0, warns = 0;
  for (const tag of TAGS) {
    const b = base[tag], n = now[tag];
    if (!b) { console.log(`${tag}: 基线里没有，跳过`); continue; }
    const rows = [];

    for (const s of SPEC) {
      const bv = b[s.k], nv = n[s.k];
      if (typeof bv !== 'number' || typeof nv !== 'number') continue;
      const d = nv - bv;
      const lim = s.rel ? Math.abs(bv) * s.tol : s.tol;
      const bad = Math.abs(d) > lim;
      if (bad) rows.push({ name: s.label, from: bv, to: nv, d, lim, unit: s.unit });
    }
    for (let i = 0; i < n.bands.length; i++) {
      const bv = b.bands[i].pct, nv = n.bands[i].pct;
      const d = nv - bv;
      if (Math.abs(d) > BAND_TOL) {
        rows.push({ name: `带 ${n.bands[i].f}Hz`, from: bv, to: nv, d, lim: BAND_TOL, unit: '%' });
      }
    }

    if (!rows.length) {
      console.log(`${tag.padEnd(10)} 无显著漂移`);
      continue;
    }
    fails += rows.filter((r) => Math.abs(r.d) > r.lim * 2).length;
    warns += rows.filter((r) => Math.abs(r.d) > r.lim && Math.abs(r.d) <= r.lim * 2).length;
    console.log(`\n${tag}`);
    console.log('  指标            基线        当前        Δ');
    for (const r of rows) {
      const mark = Math.abs(r.d) > r.lim * 2 ? ' !!' : '  !';
      console.log(`  ${r.name.padEnd(14)}${fmt(r.from).padEnd(12)}${fmt(r.to).padEnd(12)}` +
        `${(r.d >= 0 ? '+' : '') + fmt(r.d)}${r.unit}${mark}`);
    }
  }

  console.log(`\n汇总: ${fails} 项超 2× 容差, ${warns} 项超 1× 容差`);
  if (fails > 0 && !warnOnly) process.exit(1);
}

main();
