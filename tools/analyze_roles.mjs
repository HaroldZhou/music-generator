/**
 * 角色冲突分析：找出"在打架"的乐器对。
 *
 * 判断"打架"不看音量，看三件事同时成立：
 *  1. 音区重叠 —— 两个乐器的能量集中在同一八度带；
 *  2. 节奏同构 —— 两者的起音落在同一套拍点上（一起动、一起停）；
 *  3. 时间共存 —— 同一段落里长时间一起响。
 *
 * 三者都高 = 典型的"两件乐器抢同一个位置"，1+1 只会更糊，不会大于 2。
 * 健康的编曲应该是：音区错开、节奏互补、进出有先后。
 *
 * 用法：node tools/analyze_roles.mjs out/pop.score.json [--top 8]
 */
import { readFileSync } from 'node:fs';

const UNPITCHED = new Set(['drums', 'trapkit', 'perc', 'timp', 'bd', 'snare', 'cym', 'tri', 'gong', 'impact', 'riser', 'braam']);

function octaveHistogram(notes) {
  const h = new Array(9).fill(0);          // 八度 1..9
  let total = 0;
  for (const n of notes) {
    if (UNPITCHED.has(n.inst)) continue;
    const oct = Math.max(1, Math.min(9, Math.floor(n.midi / 12)));
    const w = Math.max(0.05, n.dur);
    h[oct - 1] += w;
    total += w;
  }
  if (total > 0) for (let i = 0; i < h.length; i++) h[i] /= total;
  return h;
}

function rhythmFingerprint(notes, barSec, bars) {
  // 每小节 16 个十六分格，统计该乐器在每格起音的频次
  const grid = new Array(Math.max(1, bars) * 16).fill(0);
  for (const n of notes) {
    const bar = Math.floor(n.start / barSec);
    const pos = Math.round(((n.start / barSec) - bar) * 16) % 16;
    const idx = bar * 16 + pos;
    if (idx >= 0 && idx < grid.length) grid[idx]++;
  }
  return grid;
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / Math.max(1e-9, Math.sqrt(na) * Math.sqrt(nb));
}

/** 两件乐器同时发声的时间占比（区间扫描） */
function overlapRatio(a, b, totalSec) {
  const ev = [];
  for (const n of a) {
    const d = Math.max(0.02, n.dur);
    ev.push([n.start, 1], [n.start + d, -1]);
  }
  for (const n of b) {
    const d = Math.max(0.02, n.dur);
    ev.push([n.start, 2], [n.start + d, -2]);
  }
  ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let ca = 0, cb = 0, both = 0, prev = ev.length ? ev[0][0] : 0;
  for (const [t, kind] of ev) {
    if (ca > 0 && cb > 0) both += Math.max(0, t - prev);
    prev = t;
    if (kind === 1) ca++; else if (kind === -1) ca--; else if (kind === 2) cb++; else cb--;
  }
  return both / Math.max(1e-6, totalSec);
}

export function analyzeRoles(score, opts = {}) {
  const tempo = score.tempo || 96;
  const barSec = score.barSec || (60 / tempo) * 4;
  const notes = score.notes || [];
  const totalSec = Math.max(...notes.map(n => n.start + n.dur), 1);
  const bars = Math.ceil(totalSec / barSec);

  const byInst = new Map();
  for (const n of notes) {
    if (UNPITCHED.has(n.inst)) continue;
    if (!byInst.has(n.inst)) byInst.set(n.inst, []);
    byInst.get(n.inst).push(n);
  }

  const insts = [];
  for (const [inst, list] of byInst) {
    const hist = octaveHistogram(list);
    let peakOct = 1, best = -1;
    hist.forEach((v, i) => { if (v > best) { best = v; peakOct = i + 1; } });
    insts.push({
      inst, notes: list.length,
      notesPerBar: +(list.length / bars).toFixed(1),
      peakOctave: peakOct,
      registerSpread: +hist.filter(v => v > 0.08).length.toFixed(1),
      meanDur: +(list.reduce((a, n) => a + n.dur, 0) / list.length).toFixed(2),
      hist, rhythm: rhythmFingerprint(list, barSec, bars),
      list,
    });
  }

  // 两两冲突
  const pairs = [];
  for (let i = 0; i < insts.length; i++) {
    for (let j = i + 1; j < insts.length; j++) {
      const A = insts[i], B = insts[j];
      const regSim = cosine(A.hist, B.hist);
      const rhySim = cosine(A.rhythm, B.rhythm);
      const ov = overlapRatio(A.list, B.list, totalSec);
      // 音区+节奏同时相似，且长期共存 → 抢位置
      const conflict = +(regSim * rhySim * ov * 100).toFixed(1);
      pairs.push({ a: A.inst, b: B.inst, regSim: +regSim.toFixed(2), rhySim: +rhySim.toFixed(2), overlap: +ov.toFixed(2), conflict });
    }
  }
  pairs.sort((x, y) => y.conflict - x.conflict);

  // 全局：每小节同时发声的乐器数
  const perBar = [];
  for (let b = 0; b < bars; b++) {
    const t0 = b * barSec, t1 = (b + 1) * barSec;
    const set = new Set(notes.filter(n => !UNPITCHED.has(n.inst) && n.start < t1 && n.start + n.dur > t0).map(n => n.inst));
    perBar.push(set.size);
  }

  return {
    instruments: insts.map(({ hist, rhythm, list, ...rest }) => rest),
    pairs: pairs.slice(0, opts.top || 8),
    avgInstrumentsPerBar: +(perBar.reduce((a, b) => a + b, 0) / Math.max(1, perBar.length)).toFixed(1),
    maxInstrumentsPerBar: Math.max(...perBar),
    conflictTotal: +pairs.reduce((a, p) => a + p.conflict, 0).toFixed(1),
    worstConflict: pairs.length ? pairs[0].conflict : 0,
  };
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('analyze_roles.mjs')) {
  const file = process.argv[2];
  if (!file) { console.error('用法: node tools/analyze_roles.mjs <score.json> [--top N]'); process.exit(1); }
  const i = process.argv.indexOf('--top');
  const top = i > 0 ? parseInt(process.argv[i + 1], 10) : 8;
  const r = analyzeRoles(JSON.parse(readFileSync(file, 'utf8')), { top });
  console.log(JSON.stringify(r, null, 1));
}
