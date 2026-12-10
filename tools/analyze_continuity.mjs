#!/usr/bin/env node
/**
 * 连贯性分析：量化"前一个音是否撑到后一个音开始"。
 *
 * 为什么不用整轨包络找低谷：
 *   低音（65–130Hz）的周期是 8–15ms，2ms RMS 窗口会把波形过零当成"断裂"，
 *   测出来的 dip 全是假的。所以改成**逐音单独渲染**：
 *   把第 i 个音单独发声，读它在第 i+1 个音起音那一刻的电平，
 *   再和它自己的峰值比。这个比值就是"接缝处的剩余能量"。
 *
 *     tail = level(下一音起音时) / peak(本音峰值)
 *
 *   tail < 0.15（−16dB）→ 前一个音已经死了，中间是真空洞，耳朵听得到顿挫。
 *   tail > 1.0 → 前一个音还很响就叠上新的，是"糊"不是"断"。
 *
 * 另外统计：
 *   duty   = dur / 到下一音的距离（音被写得多短）
 *   art    = 实际选中的技法（长音/断奏/拨弦）——dur ≤ 0.32s 会被判成断奏，
 *            这是"短音=顿音"的误判来源，所以单独列出来。
 *
 * 用法：
 *   node tools/analyze_continuity.mjs out/jrock.score.json
 *   node tools/analyze_continuity.mjs out/jrock.score.json --inst piano,ebass --top 6
 */
import { readFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderNote, chooseArticulation } from '../src/core/voice.mjs';
import { INSTRUMENTS } from '../src/config/instruments.mjs';
import { familyOf } from '../src/composer/phrasing.mjs';

const argv = process.argv.slice(2);
const file = argv.find((a) => !a.startsWith('--')) || 'out/jrock.score.json';
const onlyArg = (() => {
  const i = argv.indexOf('--inst');
  return i >= 0 ? new Set(argv[i + 1].split(',')) : null;
})();
const topN = (() => {
  const i = argv.indexOf('--top');
  return i >= 0 ? parseInt(argv[i + 1], 10) : 10;
})();
const THRESH = (() => {
  const i = argv.indexOf('--thresh');
  return i >= 0 ? parseFloat(argv[i + 1]) : 0.15;
})();

const score = JSON.parse(readFileSync(file, 'utf8'));
const sr = 44100;
const lib = new SampleLibrary();

const byInst = new Map();
for (const n of score.notes) {
  const def = INSTRUMENTS[n.inst];
  if (!def || def.kind === 'drumkit') continue;
  if (onlyArg && !onlyArg.has(n.inst)) continue;
  if (!byInst.has(n.inst)) byInst.set(n.inst, []);
  byInst.get(n.inst).push(n);
}

/** 把单个音渲染到独立缓冲区（起点对齐 0），返回 [左,右] */
function renderOne(note, extra) {
  const total = Math.ceil(((note.dur || 0) + (note.release || 0.5) + (extra || 0) + 0.2) * sr);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  const ctx = { sr, total, lib, out: [L, R], send: [new Float32Array(total), new Float32Array(total)] };
  renderNote(ctx, { ...note, start: 0 });
  return [L, R];
}

function rmsAt(buf, t, win = 0.02) {
  const o = Math.round(t * sr);
  const n = Math.round(win * sr);
  if (o < 0 || o >= buf.length) return 0;
  let s = 0;
  let c = 0;
  for (let i = 0; i < n && o + i < buf.length; i++) { const v = buf[o + i]; s += v * v; c++; }
  return c ? Math.sqrt(s / c) : 0;
}

const rows = [];
for (const [inst, list] of byInst) {
  if (list.length < 6) continue;
  list.sort((a, b) => a.start - b.start);
  const def = INSTRUMENTS[inst];

  const arts = {};
  let dutySum = 0, dutyN = 0;
  const tails = [];

  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const a = def.articulations ? chooseArticulation(def, n.dur, n.art) : def.kind;
    arts[a] = (arts[a] || 0) + 1;

    const next = list[i + 1];
    if (!next) continue;
    const spacing = next.start - n.start;
    if (spacing <= 0.025 || spacing > 1.2) continue;     // 和弦音/乐句留白不算接缝
    dutySum += n.dur / spacing;
    dutyN++;

    const [L, R] = renderOne(n, spacing + 0.1);
    // 参考电平取"音身"的 RMS，不取峰值。
    // 取峰值会让拨弦/贝斯这类有强起音瞬态的乐器被系统性判成断裂：
    // 起音尖峰是音身的 4–6 倍，任何衰减都显得"掉了 80%"。
    const bodyL = rmsAt(L, n.dur * 0.25, Math.max(0.02, n.dur * 0.6));
    const bodyR = rmsAt(R, n.dur * 0.25, Math.max(0.02, n.dur * 0.6));
    const body = Math.sqrt(bodyL * bodyL + bodyR * bodyR);
    const tailL = rmsAt(L, spacing);
    const tailR = rmsAt(R, spacing);
    const tail = body > 1e-6 ? Math.sqrt(tailL * tailL + tailR * tailR) / body : 0;
    tails.push({ tail, t: n.start, midi: n.midi, nextMidi: next.midi, legato: !!n.legato });
  }

  if (!tails.length) continue;
  const bad = tails.filter((x) => x.tail < THRESH);
  const leg = tails.filter((x) => x.legato);
  const legBad = leg.filter((x) => x.tail < THRESH);
  const sorted = tails.map((x) => x.tail).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p10 = sorted[Math.floor(sorted.length * 0.1)];
  const worst = tails.reduce((a, b) => (b.tail < a.tail ? b : a));

  rows.push({
    inst,
    fam: familyOf(inst),
    notes: list.length,
    arts,
    duty: dutyN ? +(dutySum / dutyN).toFixed(2) : 0,
    seams: tails.length,
    breaks: bad.length,
    breakPct: +((bad.length / tails.length) * 100).toFixed(0),
    legSeams: leg.length,
    legBreakPct: leg.length ? +((legBad.length / leg.length) * 100).toFixed(0) : null,
    median: +median.toFixed(2),
    p10: +p10.toFixed(2),
    worst: +worst.tail.toFixed(3),
    worstAt: +worst.t.toFixed(2),
  });
}

rows.sort((a, b) => b.breakPct - a.breakPct || a.median - b.median);

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n文件 ${file}    判据 tail < ${THRESH} 视为断裂\n`);
console.log(pad('乐器', 10) + pad('族', 8) + pad('音数', 6) + pad('技法', 16) +
  pad('占空比', 8) + pad('接缝', 6) + pad('断裂', 6) + pad('断裂率', 8) +
  pad('连奏缝', 8) + pad('连奏断裂', 10) + pad('中位tail', 10) + pad('p10', 7) + '最差');
console.log('-'.repeat(100));
for (const r of rows.slice(0, topN)) {
  const art = Object.entries(r.arts).map(([k, v]) => `${k}:${v}`).join(' ');
  console.log(
    pad(r.inst, 10) + pad(r.fam, 8) + pad(r.notes, 6) + pad(art, 16) +
    pad(r.duty.toFixed(2), 8) + pad(r.seams, 6) + pad(r.breaks, 6) +
    pad(r.breakPct + '%', 8) + pad(r.legSeams, 8) +
    pad(r.legBreakPct == null ? '-' : r.legBreakPct + '%', 10) +
    pad(r.median, 10) + pad(r.p10, 7) +
    `${r.worst} @${r.worstAt}s`);
}
const totSeam = rows.reduce((a, r) => a + r.seams, 0);
const totBreak = rows.reduce((a, r) => a + r.breaks, 0);
const totLeg = rows.reduce((a, r) => a + r.legSeams, 0);
const totLegBad = rows.reduce((a, r) => a + (r.legSeams * (r.legBreakPct || 0)) / 100, 0);
console.log('-'.repeat(100));
console.log(`合计 ${totSeam} 个接缝，${totBreak} 处断裂（${totSeam ? ((totBreak / totSeam) * 100).toFixed(0) : 0}%）`);
console.log(`其中连奏接缝 ${totLeg} 个，断裂 ${Math.round(totLegBad)} 处` +
  `（${totLeg ? ((totLegBad / totLeg) * 100).toFixed(0) : 0}%）—— 连奏缝按定义必须无缝，这一项才是缺陷指标`);
console.log(`非连奏接缝的断裂是刻意的断奏/换句（占空比 0.3 的闷音、扫弦、休止），不算缺陷`);

if (argv.includes('--json')) {
  process.stdout.write(JSON.stringify({ file, rows, totSeam, totBreak }) + '\n');
}
