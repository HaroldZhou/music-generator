/**
 * 母带参数自动搜索（M21 / O17，v1.25）
 *
 * 为什么需要：v1.12 为了 Crest 手工试了 6 种母带组合，全落在 14.2–14.4。
 * 这种"人肉网格搜索"每次 4–6 次全量渲染，而且容易漏掉非线性交互
 * （width 和 compress 同时改、drive 和限幅同时改）。
 *
 * 关键实现：**母带参数只影响母带阶段**。所以渲染一次 premaster（约 4s），
 * 之后每组参数只跑 `master()`（约 0.15s）+ 内存里算指标。
 * 200 组从"15 分钟"降到"30 秒"。这是这个工具能存在的前提——
 * 如果每组都要重新渲染全曲，搜索就没有实用价值。
 *
 * 目标函数（越小越好）：
 *   cost = 1.00·|Crest − 16.2| + 0.05·|质心 − 260| + 0.60·|Side/Mid + 10.8| + LRA 罚
 * 权重是"1 分相当于多少"：1dB Crest = 1 分，20Hz 质心 = 1 分，1.67dB Side/Mid = 1 分。
 *
 * LRA 是**单边罚**，不是"追参照的 9.4"：
 * 参照曲的 LRA 9.4 是它被压过的结果，我们的 15.7 是刻意的段落落差（见 backlog §8）。
 * 追 9.4 等于把整首歌压平，那是"指标刷分"。只在 <12（太平）或 >18（段落跳太狠）时罚。
 *
 * 削顶（peak > 0.99）直接 +5 分——那是硬失败，不该被其它项抵掉。
 *
 * **硬约束**（每条 +5 分，不可被其它项抵掉）：
 *   - peak ≤ 0.99（削顶）
 *   - Crest ≥ 8（压平）
 *   - 4kHz 八度带 ≥ 0.48%（v1.16/v1.17 好不容易追上参照的 0.5，不能为了 Crest 拆掉）
 *   - 8kHz 八度带 ≥ 0.28%
 *
 * 第三条是这一轮加的，起因很具体：不带约束时搜索选了 `drive 0.03`，
 * Crest 从 14.7 抬到 15.5，但 4k 带从 0.5 掉回 0.4 —— 饱和减少等于谐波减少。
 * 目标函数只看 Crest/质心/Side-Mid，看不见"上一版刚修好的东西被拆了"。
 * 这就是自动搜索最危险的地方：**它只会优化你写下来的目标**。
 *
 * 用法：
 *   node tools/search_master.mjs out/jrock.score.json --n 120
 *   node tools/search_master.mjs out/jrock.score.json --n 200 --seed 7 --top 10
 */
import { readFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { master } from '../src/core/master.mjs';
import { analyzeChannels } from './compare_reference.mjs';
import { MIX } from '../src/config/instruments.mjs';
import { rng } from '../src/composer/theory.mjs';

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : def;
};
const scorePath = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'out/jrock.score.json';
const N = parseInt(opt('n', '120'), 10);
const TOP = parseInt(opt('top', '8'), 10);
const SEED = parseInt(opt('seed', '1'), 10);
const TRACK = opt('track', 'rock');

/** 参照目标（Emotions-Run-High 的实测值） */
const TARGET = { crest: 16.2, centroid: 260, sideMid: -10.8 };
const LRA_OK = [12, 18];   // 可接受区间，超出才罚
const W = { crest: 1.0, centroid: 0.05, sideMid: 0.6, lra: 0.15 };

/** 搜索空间：以当前配置为中心，上下各一档 */
const SPACE = {
  threshold: [-22, -20, -18, -16, -14, -12],
  ratio: [1.2, 1.5, 2.0, 2.5, 3.0],
  release: [0.12, 0.18, 0.28, 0.4],
  width: [1.15, 1.3, 1.45, 1.6, 1.75],
  drive: [0.03, 0.07, 0.12, 0.2],
  // targetLufs 是最容易被漏掉的一维，但它其实是 Crest 的主要杠杆：
  // Crest = 峰值 − RMS，峰值被 ceiling 锁住，所以 Crest 差多少就是 RMS 差多少。
  // 我们 −16.5、参照 −17.9 —— 那 1.4dB 正是 Crest 14.7 vs 16.2 的缺口。
  // 第一版没把这一维放进搜索，于是工具只能靠"减少压缩"去抬 Crest，
  // 而那会牺牲 4k 带（饱和减少 = 谐波减少）。
  targetLufs: [-18.5, -18, -17.5, -17, -16.5, -16],
};

const baseMaster = JSON.parse(JSON.stringify(MIX[TRACK].master));
const dims = Object.keys(SPACE);

function cfgOf(p) {
  const c = JSON.parse(JSON.stringify(baseMaster));
  c.compress = { ...(c.compress || {}), threshold: p.threshold, ratio: p.ratio, release: p.release };
  c.width = p.width;
  c.drive = p.drive;
  c.targetLufs = p.targetLufs;
  return c;
}

function costOf(r) {
  let c = W.crest * Math.abs(r.crestDb - TARGET.crest)
    + W.centroid * Math.abs(r.centroidHz - TARGET.centroid)
    + W.sideMid * Math.abs(r.sideMidDb - TARGET.sideMid);
  const lraOut = r.lra < LRA_OK[0] ? LRA_OK[0] - r.lra : r.lra > LRA_OK[1] ? r.lra - LRA_OK[1] : 0;
  c += W.lra * lraOut;
  if (r.peak > 0.99) c += 5;                // 削顶是硬失败
  if (r.crestDb < 8) c += 5;                // 压平了也不该被"质心对上了"救回来
  const band = (i) => (r.bands && r.bands[i] ? r.bands[i].pct : 0);
  if (band(7) < 0.48) c += 5;               // 4kHz 带（v1.16 追平参照的那一条）
  if (band(8) < 0.28) c += 5;               // 8kHz 带
  return c;
}

/* ---------- 渲染一次 premaster ---------- */

const score = JSON.parse(readFileSync(scorePath, 'utf8'));
score.duration = (score.notes || []).reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0) + 2.5;
const lib = new SampleLibrary();
process.stdout.write(`渲染 premaster（${scorePath}）... `);
const t0 = Date.now();
const pre = renderScore(score, { library: lib, skipMaster: true });
const sr = 44100;
const PRE_L = Float32Array.from(pre.channels[0]);
const PRE_R = Float32Array.from(pre.channels[1] || pre.channels[0]);
console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`);

/* ---------- 一组参数跑一遍母带 ---------- */

let evals = 0;
const tSearch = Date.now();
function evaluate(p) {
  const L = Float32Array.from(PRE_L);
  const R = Float32Array.from(PRE_R);
  master([L, R], sr, cfgOf(p));
  const r = analyzeChannels(L, R, sr);
  evals++;
  return { p: { ...p }, cost: costOf(r), r };
}

/* ---------- 阶段 1：随机采样 ---------- */

const rand = rng(SEED);
const results = [];
for (let i = 0; i < N; i++) {
  const p = {};
  for (const d of dims) p[d] = SPACE[d][Math.floor(rand() * SPACE[d].length) % SPACE[d].length];
  results.push(evaluate(p));
}
results.sort((a, b) => a.cost - b.cost);

/* ---------- 阶段 2：坐标下降（对最优解逐维细调） ---------- */

let best = results[0];
for (let round = 0; round < 2; round++) {
  for (const d of dims) {
    for (const v of SPACE[d]) {
      if (v === best.p[d]) continue;
      const cand = evaluate({ ...best.p, [d]: v });
      if (cand.cost < best.cost - 1e-6) best = cand;
    }
  }
}

/* ---------- 报告 ---------- */

const fmt = (x, n = 1) => (x >= 0 ? ' ' : '') + x.toFixed(n);
console.log(`\n搜索 ${evals} 组，用时 ${((Date.now() - tSearch) / 1000).toFixed(1)}s（${(evals / ((Date.now() - tSearch) / 1000)).toFixed(1)} 组/秒）`);
console.log(`\n硬约束：4k 带 ≥ 0.48% / 8k 带 ≥ 0.28% / peak ≤ 0.99`);
console.log(`目标：Crest ${TARGET.crest} / 质心 ${TARGET.centroid}Hz / Side-Mid ${TARGET.sideMid}dB / LRA 在 ${LRA_OK[0]}–${LRA_OK[1]}dB 之间`);

console.log('\n前 ' + TOP + ' 组：');
console.log('  cost  thr  ratio  rel   width  drive |  Crest  质心  Side/Mid   LRA   peak');
for (const x of [best, ...results.filter((r) => r !== best)].slice(0, TOP)) {
  const p = x.p;
  console.log(
    `  ${x.cost.toFixed(2).padStart(4)}  ${String(p.threshold).padStart(3)}  ${p.ratio.toFixed(1).padStart(5)}  ` +
    `${p.release.toFixed(2)}  ${p.width.toFixed(2).padStart(5)}  ${p.drive.toFixed(2)}  ${String(p.targetLufs).padStart(5)} |  ` +
    `${fmt(x.r.crestDb)}  ${String(x.r.centroidHz).padStart(4)}  ${fmt(x.r.sideMidDb)}  ${fmt(x.r.lra)}  ${x.r.peak.toFixed(3)}  ` +
    `${(x.r.bands?.[7]?.pct ?? 0).toFixed(2)}  ${(x.r.bands?.[8]?.pct ?? 0).toFixed(2)}`,
  );
}

const cur = evaluate({
  threshold: baseMaster.compress.threshold,
  ratio: baseMaster.compress.ratio,
  release: baseMaster.compress.release,
  width: baseMaster.width,
  drive: baseMaster.drive,
  targetLufs: baseMaster.targetLufs,
});
console.log(`\n当前配置：cost ${cur.cost.toFixed(2)}  Crest ${cur.r.crestDb.toFixed(1)}  质心 ${cur.r.centroidHz}  ` +
  `Side/Mid ${cur.r.sideMidDb.toFixed(1)}  LRA ${cur.r.lra.toFixed(1)}`);
console.log(`最优配置：cost ${best.cost.toFixed(2)}  改善 ${(cur.cost - best.cost).toFixed(2)} 分`);

console.log(`\n把下面这段替换 ${TRACK}.master 里对应的字段：`);
const c = cfgOf(best.p);
console.log(JSON.stringify({
  drive: c.drive,
  width: c.width,
  targetLufs: c.targetLufs,
  compress: { threshold: c.compress.threshold, ratio: c.compress.ratio, release: c.compress.release },
}, null, 2));
