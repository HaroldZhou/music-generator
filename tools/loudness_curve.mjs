/**
 * 逐段响度曲线：找出"音量忽高忽低"具体发生在哪一秒。
 *
 * 口径按 ITU-R BS.1770 的 K 加权（38Hz 高通 + 1.5kHz 以上 +4dB 高架），
 * 窗长 400ms、步长 100ms —— 这是"短时响度"，接近人耳对"这一段有多响"的判断，
 * 比整轨 RMS 更能反映段落之间的落差。
 *
 * 输出三样东西：
 *   1. 每段的平均短时响度，以及段落交界处的跳变；
 *   2. 相邻窗之间的最大跳变（"忽高忽低"的量化）；
 *   3. ASCII 曲线，直接看形状。
 *
 * 用法：
 *   node tools/loudness_curve.mjs out/jrock.wav out/jrock.score.json
 *   node tools/loudness_curve.mjs out/refs/Emotions-Run-High.wav
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

const args = process.argv.slice(2);
const wavPath = args.find((a) => a.endsWith('.wav'));
const scorePath = args.find((a) => a.endsWith('.json'));

/* ── K 加权 ── */
function biquadHP(fc, sr, q = 0.5) {
  const w = 2 * Math.PI * fc / sr, cw = Math.cos(w), sw = Math.sin(w);
  const alpha = sw / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cw) / 2 / a0, b1: -(1 + cw) / a0, b2: (1 + cw) / 2 / a0,
    a1: -2 * cw / a0, a2: (1 - alpha) / a0,
  };
}
function biquadShelf(fc, gainDb, sr, q = 0.7071) {
  const A = Math.pow(10, gainDb / 40);
  const w = 2 * Math.PI * fc / sr, cw = Math.cos(w), sw = Math.sin(w);
  const alpha = sw / (2 * q);
  const sa = 2 * Math.sqrt(A) * alpha;
  const a0 = (A + 1) + (A - 1) * cw + sa;
  return {
    b0: (A * ((A + 1) + (A - 1) * cw + sa)) / a0,
    b1: (-2 * A * ((A - 1) + (A + 1) * cw)) / a0,
    b2: (A * ((A + 1) + (A - 1) * cw - sa)) / a0,
    a1: (2 * ((A - 1) - (A + 1) * cw)) / a0,
    a2: ((A + 1) + (A - 1) * cw - sa) / a0,
  };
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

const audio = decodeWav(readFileSync(wavPath));
const sr = audio.sampleRate;
const L = audio.channels[0], R = audio.channels[1] || audio.channels[0];
const n = audio.length;

const hp = biquadHP(38, sr, 0.5), sh = biquadShelf(1500, 4, sr);
const kw = (x) => applyBiquad(applyBiquad(x, hp), sh);
const kL = kw(L), kR = kw(R);

const WIN = Math.round(0.4 * sr), HOP = Math.round(0.1 * sr);
const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const curve = [];
for (let s = 0; s + WIN < n; s += HOP) {
  let acc = 0;
  for (let i = s; i < s + WIN; i++) acc += kL[i] * kL[i] + kR[i] * kR[i];
  curve.push({ t: (s + WIN / 2) / sr, lufs: db(Math.sqrt(acc / (WIN * 2))) });
}

const dur = n / sr;
const mean = curve.reduce((a, c) => a + c.lufs, 0) / curve.length;
// 短时响度门限（BS.1770：低于 −20 LU 相对值不计），这里只用来算"主体响度"
const gated = curve.filter((c) => c.lufs > mean - 20);
const body = gated.reduce((a, c) => a + c.lufs, 0) / gated.length;
const sorted = curve.map((c) => c.lufs).sort((a, b) => a - b);
const p10 = sorted[Math.floor(sorted.length * 0.1)];
const p95 = sorted[Math.floor(sorted.length * 0.95)];
const range = p95 - p10;

// 相邻窗最大跳变（0.1s 之内的突变）
let maxJump = 0, maxJumpT = 0;
for (let i = 1; i < curve.length; i++) {
  const d = Math.abs(curve[i].lufs - curve[i - 1].lufs);
  if (d > maxJump) { maxJump = d; maxJumpT = curve[i].t; }
}

console.log(`\n${wavPath}   ${dur.toFixed(1)}s`);
console.log(`短时响度  中位 ${mean.toFixed(1)}  主体 ${body.toFixed(1)}  ` +
  `p10 ${p10.toFixed(1)}  p95 ${p95.toFixed(1)}  跨度 ${range.toFixed(1)} LU`);
console.log(`相邻窗最大跳变  ${maxJump.toFixed(1)} LU @ ${maxJumpT.toFixed(1)}s`);

/* ── 逐段 ── */
if (scorePath) {
  const score = JSON.parse(readFileSync(scorePath, 'utf8'));
  const beat = 60 / score.tempo, bar = beat * 4;
  const secs = score.sections || [];
  if (secs.length) {
    console.log('\n段落            起点     时长   平均    段内跨度   交界跳变');
    let prevEnd = null;
    for (const s of secs) {
      const t0 = s.startBar * bar, t1 = t0 + s.bars * bar;
      const seg = curve.filter((c) => c.t >= t0 && c.t < t1);
      if (!seg.length) continue;
      const m = seg.reduce((a, c) => a + c.lufs, 0) / seg.length;
      const smin = Math.min(...seg.map((c) => c.lufs));
      const smax = Math.max(...seg.map((c) => c.lufs));
      const jump = prevEnd == null ? 0 : m - prevEnd;
      const flag = Math.abs(jump) > 3 ? '  ←' : '';
      console.log(`${s.name.padEnd(14)}${t0.toFixed(1).padStart(7)}${(t1 - t0).toFixed(0).padStart(7)}` +
        `${m.toFixed(1).padStart(8)}${(smax - smin).toFixed(1).padStart(10)}` +
        `${(jump >= 0 ? '+' : '') + jump.toFixed(1)}`.padStart(11) + flag);
      prevEnd = m;
    }
  }
}

/* ── ASCII 曲线 ── */
const step = Math.max(1, Math.round(curve.length / 110));
const pts = curve.filter((_, i) => i % step === 0);
const lo = p10 - 2, hi = p95 + 2;
const rows = 12;
const grid = Array.from({ length: rows }, () => new Array(pts.length).fill(' '));
pts.forEach((c, i) => {
  const y = Math.round((1 - (c.lufs - lo) / (hi - lo)) * (rows - 1));
  if (y >= 0 && y < rows) grid[y][i] = '#';
});
console.log(`\n响度曲线（${lo.toFixed(0)}…${hi.toFixed(0)} LU，每列 ${(step * 0.1).toFixed(1)}s）`);
for (const r of grid) console.log('  |' + r.join(''));
console.log('  +' + '-'.repeat(pts.length));
