/**
 * 渲染结果验收：不听声音也能判断"有没有坏"。
 *
 * 检查项：
 *  - 时长/峰值/RMS/Crest：是否过载、是否动态被压平；
 *  - 三频段能量：低频糊不糊（<200Hz 占比过高）、高频刺不刺（>4kHz 过多）；
 *  - 立体声相关度：单声道化（相关度≈1）说明声像没做开；
 *  - 静音比例：>30% 说明有乐器没出声（采样缺失/选样失败）。
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

/** 一阶低通/高通，用于分频段 */
function lowpass(x, sr, fc, order = 4) {
  // 级联一阶节，得到 24dB/oct，避免一阶滤波器把中频漏进低频统计
  const a = Math.exp(-2 * Math.PI * fc / sr);
  let cur = x;
  for (let o = 0; o < order; o++) {
    const out = new Float32Array(cur.length);
    let prev = 0;
    for (let i = 0; i < cur.length; i++) {
      prev = a * prev + (1 - a) * cur[i];
      out[i] = prev;
    }
    cur = out;
  }
  return cur;
}

function bandRms(x, sr, lo, hi) {
  // 带通 = 低通(hi) - 低通(lo)；单边时退化为纯低通/纯高通
  const lpHi = hi > 0 ? lowpass(x, sr, hi) : x;
  const lpLo = lo > 0 ? lowpass(x, sr, lo) : null;
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const v = lpLo ? lpHi[i] - lpLo[i] : lpHi[i];
    s += v * v;
  }
  return Math.sqrt(s / Math.max(1, x.length));
}

export function analyze(path) {
  const audio = decodeWav(readFileSync(path));
  const [L, R] = audio.channels;
  const sr = audio.sampleRate;
  const n = audio.length;

  let peak = 0, sum = 0, cross = 0, corr = 0, l2 = 0, r2 = 0, silent = 0;
  const win = Math.floor(sr * 0.05);
  for (let i = 0; i < n; i++) {
    const l = L[i], r = R[i];
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    sum += l * l + r * r;
    corr += l * r;
    l2 += l * l; r2 += r * r;
    if (i % win === 0) {
      // 50ms 窗静音判定
      let w = 0;
      for (let k = i; k < Math.min(n, i + win); k++) w = Math.max(w, Math.abs(L[k]), Math.abs(R[k]));
      if (w < 0.002) silent++;
    }
    if (i > 0 && (L[i - 1] < 0) !== (L[i] < 0)) cross++;
  }
  const rms = Math.sqrt(sum / (n * 2));
  const correlation = corr / Math.sqrt(Math.max(1e-9, l2 * r2));
  const windows = Math.floor(n / win);

  const lowE = bandRms(L, sr, 200, 0);
  const midE = bandRms(L, sr, 200, 4000);
  const highE = bandRms(L, sr, 4000, 0);
  const totE = lowE + midE + highE + 1e-9;

  return {
    file: path,
    seconds: +(n / sr).toFixed(2),
    peak: +peak.toFixed(3),
    rmsDb: +(20 * Math.log10(Math.max(rms, 1e-9))).toFixed(1),
    crestDb: +(20 * Math.log10(Math.max(peak, 1e-9) / Math.max(rms, 1e-9))).toFixed(1),
    brightnessHz: Math.round(cross / 2 / (n / sr)),
    bands: {
      low: +(100 * lowE / totE).toFixed(1),
      mid: +(100 * midE / totE).toFixed(1),
      high: +(100 * highE / totE).toFixed(1),
    },
    stereoCorr: +correlation.toFixed(2),
    silentRatio: +(silent / Math.max(1, windows)).toFixed(2),
  };
}

/** 断言：返回问题列表，空数组表示通过 */
export function check(r, kind = 'pop') {
  const issues = [];
  if (r.peak > 0.999) issues.push('峰值削顶');
  if (r.rmsDb < -30) issues.push('整体过轻');
  if (r.crestDb < 4) issues.push('动态被压平（crest<4dB）');
  if (r.silentRatio > 0.35) issues.push(`静音比例 ${(r.silentRatio * 100).toFixed(0)}% 过高，可能有乐器没出声`);
  if (r.bands.low > 55) issues.push('低频过重');
  if (r.bands.high > 45) issues.push('高频过亮');
  if (kind === 'orch' && r.stereoCorr > 0.92) issues.push('立体声过窄');
  return issues;
}

if (process.argv[1] && process.argv[1].endsWith('verify.mjs')) {
  const files = process.argv.slice(2);
  for (const f of files) {
    const r = analyze(f);
    const kind = f.includes('orch') ? 'orch' : 'pop';
    console.log(JSON.stringify(r, null, 1));
    const issues = check(r, kind);
    console.log(issues.length ? '  ✗ ' + issues.join(' / ') : '  ✓ 通过');
  }
}
