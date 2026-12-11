/** 高频段（>2k）的电平与连续性：参照曲到底靠什么把高频抖动压到 7.4 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';
const ENV_HOP = 0.02, RANGE_WIN = 0.2;
const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
function biquad(t, fc, sr, q = 0.7071) { const w = 2 * Math.PI * fc / sr, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q), a0 = 1 + al;
  return t === 'low' ? { b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0, a1: -2 * cw / a0, a2: (1 - al) / a0 }
                     : { b0: (1 + cw) / 2 / a0, b1: -(1 + cw) / a0, b2: (1 + cw) / 2 / a0, a1: -2 * cw / a0, a2: (1 - al) / a0 }; }
const ap = (x, c) => { const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; } return y; };
const bp = (x, sr, fc) => ap(ap(x, biquad('high', fc, sr)), biquad('high', fc, sr));
for (const f of process.argv.slice(2)) {
  const a = decodeWav(readFileSync(f));
  const sr = a.sampleRate, L = a.channels[0], R = a.channels[1] || L;
  const hl = bp(L, sr, 2000), hr = bp(R, sr, 2000);
  const h = Math.round(ENV_HOP * sr), env = [];
  for (let s = 0; s + h <= hl.length; s += h) { let acc = 0;
    for (let i = s; i < s + h; i++) acc += hl[i] * hl[i] + hr[i] * hr[i];
    env.push({ t: (s + h / 2) / sr, db: db(Math.sqrt(acc / (h * 2))) }); }
  // 掐掉首尾 8%
  const dur = a.length / sr, t0 = dur * 0.08, t1 = dur * 0.92;
  const w = Math.round(RANGE_WIN / ENV_HOP), rng = [], lv = [];
  for (let i = 0; i + w <= env.length; i++) { if (env[i].t < t0 || env[i + w - 1].t >= t1) continue;
    let lo = 1 / 0, hi = -1 / 0; for (let k = i; k < i + w; k++) { if (env[k].db < lo) lo = env[k].db; if (env[k].db > hi) hi = env[k].db; }
    rng.push(hi - lo); }
  for (const e of env) if (e.t >= t0 && e.t < t1) lv.push(e.db);
  rng.sort((x, y) => x - y); lv.sort((x, y) => x - y);
  const q = (arr, p) => arr[Math.floor(arr.length * p)];
  // 占空比：高频段高于自身中位 −6dB 的时间比例（连续性）
  const med = q(lv, 0.5), duty = lv.filter((v) => v > med - 6).length / lv.length;
  console.log(f.split(/[\\/]/).pop().padEnd(28) +
    '中位 ' + med.toFixed(1).padStart(7) + ' dB' +
    '  p10 ' + q(lv, 0.1).toFixed(1).padStart(6) +
    '  p90 ' + q(lv, 0.9).toFixed(1).padStart(6) +
    '  抖动中位 ' + q(rng, 0.5).toFixed(1).padStart(5) +
    '  占空比 ' + (duty * 100).toFixed(0).padStart(3) + '%');
}
