/**
 * 拍内包络诊断：回答"节拍级抖动是谁造成的、低谷落在拍内哪个位置"。
 *
 * 为什么要这个工具：loudness_curve.mjs 只能告诉你"段内 200ms 极差 9.7dB"，
 * 但说不出这个极差是 (a) 每拍一个脉冲串，(b) 段落内的随机起伏，还是 (c) 某个声部
 * 在漏气。三种原因的修法完全不同，所以必须先把包络按拍折叠来看。
 *
 * 三个口径：
 *  1. 拍内折叠：把整曲的包络按"拍内相位"平均，得到一条"一个拍子长什么样"的曲线。
 *     如果低谷固定出现在某一相位（比如拍尾 60%），就是"衰减太快、没有东西填住"。
 *  2. 分轨 200ms 极差：每一轨自己单独量，谁抖得最狠就是谁在制造脉冲。
 *  3. 同步性：逐窗算各轨的相对电平，看低谷时是不是所有轨一起掉（"一起掉"=编曲对齐，
 *     "此起彼伏"=本该互相填住但没填住）。
 *
 * 用法：
 *   node tools/pulse_dip.mjs out/jrock.wav --bpm 168
 *   node tools/pulse_dip.mjs out/refs/Emotions-Run-High.wav --bpm 158
 *   node tools/pulse_dip.mjs out/jrock.score.json --stems      # 分轨模式
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const bpmArg = args.indexOf('--bpm');
const stemsMode = args.includes('--stems');
const detect = args.includes('--detect');
const bandArg = args.indexOf('--band');
const band = bandArg >= 0 ? args[bandArg + 1] : 'all';
const fromArg = args.indexOf('--from');
const toArg = args.indexOf('--to');

const ENV_HOP = 0.02;     // 20ms 包络步长：比 200ms 窗细一个数量级，能看清拍内形状
const RANGE_WIN = 0.2;    // 200ms —— 与 loudness_curve 的段内极差口径一致

const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));

/** RBJ 二阶低通 / 高通（与 loudness_curve 同一套系数，Q=0.7071 即巴特沃斯） */
function biquad(type, fc, sr, q = 0.7071) {
  const w = 2 * Math.PI * fc / sr, cw = Math.cos(w), sw = Math.sin(w);
  const alpha = sw / (2 * q);
  const a0 = 1 + alpha;
  const lp = {
    b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0,
    a1: -2 * cw / a0, a2: (1 - alpha) / a0,
  };
  const hp = {
    b0: (1 + cw) / 2 / a0, b1: -(1 + cw) / a0, b2: (1 + cw) / 2 / a0,
    a1: -2 * cw / a0, a2: (1 - alpha) / a0,
  };
  return type === 'low' ? lp : hp;
}
function applyBiquad(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** 按频段切：low < 150Hz / mid 150–2000 / high > 2000 / all 全频 */
function bandChannels(channels, sr, band) {
  if (!band || band === 'all') return channels;
  const L = channels[0], R = channels[1] || channels[0];
  const chain = (x) => {
    if (band === 'low') return applyBiquad(applyBiquad(x, biquad('low', 150, sr)), biquad('low', 150, sr));
    if (band === 'high') return applyBiquad(applyBiquad(x, biquad('high', 2000, sr)), biquad('high', 2000, sr));
    // mid：先低通 2000 再高通 150，各两级
    let y = applyBiquad(applyBiquad(x, biquad('low', 2000, sr)), biquad('low', 2000, sr));
    return applyBiquad(applyBiquad(y, biquad('high', 150, sr)), biquad('high', 150, sr));
  };
  return [chain(L), chain(R)];
}

/** 20ms 步长的 RMS 包络（dB），单声道求和后算 */
function envelope(channels, sr) {
  const L = channels[0], R = channels[1] || channels[0];
  const hop = Math.max(1, Math.round(ENV_HOP * sr));
  const out = [];
  for (let s = 0; s + hop <= L.length; s += hop) {
    let acc = 0;
    for (let i = s; i < s + hop; i++) acc += L[i] * L[i] + R[i] * R[i];
    out.push({ t: (s + hop / 2) / sr, db: db(Math.sqrt(acc / (hop * 2))) });
  }
  return out;
}

/** 段内 200ms 极差：滑动 200ms 窗，逐段取 (max − min) 的中位与 p90 */
function rangeStats(env, t0, t1) {
  const winN = Math.round(RANGE_WIN / ENV_HOP);
  const vals = [];
  for (let i = 0; i + winN <= env.length; i++) {
    if (env[i].t < t0 || env[i + winN - 1].t >= t1) continue;
    let lo = Infinity, hi = -Infinity;
    for (let k = i; k < i + winN; k++) {
      if (env[k].db < lo) lo = env[k].db;
      if (env[k].db > hi) hi = env[k].db;
    }
    vals.push(hi - lo);
  }
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  return {
    median: vals[Math.floor(vals.length * 0.5)],
    p90: vals[Math.floor(vals.length * 0.9)],
    n: vals.length,
  };
}

/** 拍内折叠：按相位分 slots 格，逐格取中位 dB（中位比均值抗单次异常） */
function beatFold(env, bpm, t0, t1, slots = 8) {
  const beat = 60 / bpm;
  const buckets = Array.from({ length: slots }, () => []);
  for (const e of env) {
    if (e.t < t0 || e.t >= t1) continue;
    const ph = ((e.t - t0) % beat) / beat;
    const s = Math.min(slots - 1, Math.floor(ph * slots));
    buckets[s].push(e.db);
  }
  return buckets.map((b) => {
    if (!b.length) return null;
    b.sort((a, c) => a - c);
    return b[Math.floor(b.length * 0.5)];
  });
}

/* ══════════════════ 分轨模式 ══════════════════ */
if (stemsMode) {
  const score = JSON.parse(readFileSync(file, 'utf8'));
  if (!(score.duration > 0)) {
    const lastEnd = score.notes.reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0);
    score.duration = lastEnd + 2.5;
  }
  const sr = 44100;
  const lib = new SampleLibrary();
  const bpm = bpmArg >= 0 ? +args[bpmArg + 1] : (score.tempo || 120);
  const bar = (60 / bpm) * 4;
  const secs = score.sections || [];
  // 只量"完整乐队在场"的段落：前奏分步进场、尾奏淡出会污染统计
  const usable = secs.filter((s) => !/intro|outro/.test(s.name));
  const spans = usable.length
    ? usable.map((s) => [s.startBar * bar, (s.startBar + s.bars) * bar])
    : [[0, score.duration]];

  const keyOf = (n) => (n.piece ? n.inst + ':' + n.piece : n.inst);
  const keys = [...new Set(score.notes.map(keyOf))];
  const medianOf = (arr) => arr.sort((a, b) => a - b)[Math.floor(arr.length / 2)];

  /** 渲一版（可指定去掉哪些声部），返回各段的 200ms 极差中位 */
  const measureVariant = (dropKeys) => {
    const keep = dropKeys ? score.notes.filter((n) => !dropKeys.includes(keyOf(n))) : score.notes;
    const a = renderScore({ ...score, notes: keep }, { library: lib, raw: true });
    const env = envelope(bandChannels(a.channels, a.sampleRate, band), a.sampleRate);
    const meds = spans.map(([t0, t1]) => rangeStats(env, t0, t1)?.median).filter((v) => v != null);
    return meds.length ? medianOf(meds) : 0;
  };

  const full = measureVariant(null);
  const rows = [];
  for (const k of keys) {
    // 消融：去掉这一轨，看全曲的 200ms 极差变化。
    // 变小的（Δ<0）在"制造脉冲"；变大的（Δ>0）在"填低谷"。
    const without = measureVariant([k]);
    rows.push({ k, notes: score.notes.filter((n) => keyOf(n) === k).length, without, delta: without - full });
  }

  rows.sort((a, b) => a.delta - b.delta);
  const pad = (s, w) => String(s).padEnd(w);
  console.log(`\n${score.name || file}  消融测试：去掉某一轨后，全曲 200ms 极差怎么变`);
  console.log(`（raw 渲染，不含混响/母带/自动化；只统计完整乐队在场的段落）`);
  console.log(`全轨基准 ${full.toFixed(1)} dB\n`);
  console.log(pad('去掉的声部', 16) + pad('音数', 6) + pad('剩下', 9) + pad('Δ', 9) + '作用');
  console.log('-'.repeat(58));
  for (const r of rows) {
    const role = r.delta < -0.15 ? '制造脉冲' : r.delta > 0.15 ? '填低谷' : '—';
    console.log(pad(r.k, 16) + pad(r.notes, 6) +
      r.without.toFixed(1).padStart(7) + '  ' +
      (r.delta >= 0 ? '+' : '') + r.delta.toFixed(1).padStart(6) + '   ' + role);
  }
  process.exit(0);
}

/* ══════════════════ wav 模式 ══════════════════ */
const audio = decodeWav(readFileSync(file));
const sr = audio.sampleRate;

/**
 * 拍周期检测：用"拍内折叠的对比度"当目标函数。
 *
 * 试过自相关和梳状打分，都会被带偏：底鼓常落在 1、3 拍，"两拍"和"一拍"
 * 的自相关一样高；加 120BPM 的速度先验又会把 168BPM 的曲子拽到 120。
 *
 * 但"折叠对比度"没有这个问题——只有当周期真的是拍长时，把包络按相位折叠
 * 才会在拍内呈现出一致的形状；周期错了，折叠就把不同相位的包络平均掉了，
 * 对比度必然趋近 0。倍频（半拍、两拍）也会尖锐，所以取"对比度达到最大值
 * 85% 的最小周期"，即最小的那个能解释形状的拍。
 */
function detectBeat(env) {
  const contrast = (bpm) => {
    const fold = beatFold(env, bpm, 1.5, env[env.length - 1].t - 1.5, 16);
    const v = fold.filter((x) => x != null);
    if (v.length < 16) return 0;
    return Math.max(...v) - Math.min(...v);
  };
  const cands = [];
  for (let bpm = 70; bpm <= 200; bpm += 0.5) cands.push({ bpm, c: contrast(bpm) });
  const best = Math.max(...cands.map((x) => x.c));
  const ok = cands.filter((x) => x.c >= best * 0.85);
  return ok.length ? ok[0].bpm : cands.find((x) => x.c === best).bpm;
}

const env = envelope(bandChannels(audio.channels, sr, band), sr);
const dur = audio.length / sr;

if (detect) {
  const b = detectBeat(envelope(audio.channels, sr));
  console.log(`${file}  检测拍周期 → ${b.toFixed(1)} BPM`);
  process.exit(0);
}

const bpm = bpmArg >= 0 ? +args[bpmArg + 1] : detectBeat(envelope(audio.channels, sr));

// 掐掉首尾 1.5s：开头可能是淡入，结尾是混响尾巴。
// --from / --to 可以进一步限定到"完整乐队在场"的区间 —— 前奏分步进场、尾奏淡出
// 会把极差拉大，跟参照曲比的时候两边必须用同一个窗口。
const t0 = fromArg >= 0 ? +args[fromArg + 1] : 1.5;
const t1 = toArg >= 0 ? +args[toArg + 1] : dur - 1.5;
const st = rangeStats(env, t0, t1);

console.log(`\n${file}   ${dur.toFixed(1)}s   BPM ${bpm}`);
console.log(`段内 200ms 极差   中位 ${st.median.toFixed(1)} dB   p90 ${st.p90.toFixed(1)} dB   (${st.n} 窗)`);

// 包络自身的峰谷：每拍是否形成一个脉冲
const sortedEnv = env.filter((e) => e.t >= t0 && e.t < t1).map((e) => e.db).sort((a, b) => a - b);
const eLo = sortedEnv[Math.floor(sortedEnv.length * 0.05)];
const eHi = sortedEnv[Math.floor(sortedEnv.length * 0.95)];
console.log(`包络 p5–p95 跨度  ${(eHi - eLo).toFixed(1)} dB`);

/* 拍内折叠：16 格 = 每格 1/16 拍（64 分音符），够看清"击打后多快掉下去" */
const SLOTS = 16;
const fold = beatFold(env, bpm, t0, t1, SLOTS);
const foldValid = fold.filter((v) => v != null);
const fMax = Math.max(...foldValid), fMin = Math.min(...foldValid);
// 折叠的相位基准是任意的，先把它转到"峰值在第 0 格"，输出才有可读性：
// 读法变成"每一击落下之后，包络怎么走"。
const rot = fold.indexOf(fMax);
const rotated = fold.map((_, i) => fold[(i + rot) % SLOTS]);
const slotMs = (60 / bpm / SLOTS) * 1000;
console.log(`\n拍内折叠（以峰值为 0 点，每格 ${slotMs.toFixed(0)}ms；拍长 ${(60 / bpm * 1000).toFixed(0)}ms）`);
const barW = 40;
for (let i = 0; i < SLOTS; i++) {
  const v = rotated[i];
  const w = v == null ? 0 : Math.max(0, Math.round(((v - fMin) / Math.max(0.1, fMax - fMin)) * barW));
  const mark = v != null && v === fMin ? '  ← 低谷' : '';
  console.log(`  +${(i * slotMs).toFixed(0).padStart(4)}ms ${(v ?? 0).toFixed(1).padStart(7)}  ` +
    '#'.repeat(w).padEnd(barW) + mark);
}
const dipIdx = rotated.indexOf(fMin);
console.log(`  峰值后 ${(dipIdx * slotMs).toFixed(0)}ms 见低谷，落差 ${(fMax - fMin).toFixed(1)} dB`);

/* 时间轴：4 小节原始包络，确认折叠出来的形状不是别名 */
const barSec = (60 / bpm) * 4;
const startT = t0 + barSec * 2;
const seg = env.filter((e) => e.t >= startT && e.t < startT + barSec * 4);
const rows2 = 10;
const sLo = Math.min(...seg.map((e) => e.db)), sHi = Math.max(...seg.map((e) => e.db));
const grid = Array.from({ length: rows2 }, () => new Array(seg.length).fill(' '));
seg.forEach((e, i) => {
  const y = Math.round((1 - (e.db - sLo) / Math.max(0.1, sHi - sLo)) * (rows2 - 1));
  grid[y][i] = '#';
});
console.log(`\n4 小节原始包络（${sLo.toFixed(0)}…${sHi.toFixed(0)} dB，每列 ${ENV_HOP * 1000}ms，| 为拍线）`);
for (let r = 0; r < rows2; r++) {
  let line = '';
  for (let i = 0; i < seg.length; i++) {
    const beatPh = ((seg[i].t - startT) % (60 / bpm));
    line += (beatPh < ENV_HOP ? '|' : grid[r][i]);
  }
  console.log('  |' + line);
}
