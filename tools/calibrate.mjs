/**
 * 根音自校准：不同采样库对八度的记法不一致（VSCO 用 C3=261.6，
 * VCSL 钢琴用 C4=261.6），按文件名解析会让整件乐器系统跑调一个八度。
 *
 * 判定方法：取"最低的显著谱峰"作为真实基频。
 * 不用「f 与 2f 谁更强」——弦乐/铜管的二次谐波常比基频还强，那样会把
 * 本来就正确的乐器误判成高八度（第一版就栽在这，导致 vlaSus 被反复 +12）。
 * 基频即使弱，在 f/2 处一定没有能量，所以"最低显著峰"是更稳的判据。
 *
 * 结果写入 build_manifest.py 的 OCTAVE_SHIFT。
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';
import manifest from '../src/config/manifest.json' with { type: 'json' };

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; const u = im[i]; im[i] = im[j]; im[j] = u; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k], xr = re[i + k + len / 2], xi = im[i + k + len / 2];
        const vr = xr * cr - xi * ci, vi = xr * ci + xi * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nc = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nc;
      }
    }
  }
}

/** 最低显著谱峰（Hz） */
function lowestPeak(ch, sr, lo = 45, hi = 2200) {
  const N = 32768;
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = (ch[i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  fft(re, im);
  const half = N / 2, binHz = sr / N;
  const mag = new Float64Array(half);
  for (let i = 0; i < half; i++) mag[i] = Math.hypot(re[i], im[i]);
  let max = 0;
  for (let i = 1; i < half; i++) if (mag[i] > max) max = mag[i];
  const thr = max * 0.05;           // 相对最强峰 -26dB 以上才算"显著"
  const b0 = Math.max(2, Math.floor(lo / binHz));
  const b1 = Math.min(half - 2, Math.ceil(hi / binHz));
  for (let b = b0; b <= b1; b++) {
    if (mag[b] > thr && mag[b] >= mag[b - 1] && mag[b] >= mag[b + 1]) {
      // 抛物线细化
      const a = mag[b - 1], c0 = mag[b], c = mag[b + 1];
      const den = a - 2 * c0 + c;
      const d = den !== 0 ? 0.5 * (a - c) / den : 0;
      return (b + d) * binHz;
    }
  }
  return 0;
}

const ROOT = 'samples';
const rows = [];
for (const [bank, info] of Object.entries(manifest.banks)) {
  if (info.mode !== 'note') continue;
  const byMidi = new Map();
  for (const s of info.samples) if (s.midi != null) byMidi.set(s.midi, s);
  const midis = [...byMidi.keys()].sort((a, b) => a - b);
  if (!midis.length) continue;
  const picks = midis.slice(Math.floor(midis.length * 0.35), Math.floor(midis.length * 0.35) + 3);
  const votes = { '-12': 0, 0: 0, 12: 0 };
  const details = [];
  for (const m of picks) {
    const s = byMidi.get(m);
    let a;
    try { a = decodeWav(readFileSync(ROOT + '/' + info.dir + '/' + s.f)); } catch { continue; }
    const fLow = lowestPeak(a.channels[0], a.sampleRate);
    if (!fLow) continue;
    const fExp = 440 * Math.pow(2, (m - 69) / 12);
    // 实测/期望 的八度比
    const ratio = fLow / fExp;
    let shift = 0;
    if (ratio > 1.55 && ratio < 2.5) shift = 12;
    else if (ratio < 0.65 && ratio > 0.4) shift = -12;
    else if (ratio > 3.2 && ratio < 5) shift = 24;
    else if (ratio > 0.85 && ratio < 1.18) shift = 0;
    else shift = 0;
    votes[shift]++;
    details.push(`${m}:${fLow.toFixed(0)}/${fExp.toFixed(0)}`);
  }
  const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  rows.push([bank, best[0], votes['-12'], votes[0], votes[12], details.join(' ')]);
}

console.log('bank'.padEnd(12) + 'shift'.padStart(7) + '   -12      0    +12   样本(实测/期望)');
const need = {};
for (const [b, shift, vm, v0, v12, det] of rows) {
  console.log(b.padEnd(12) + String(shift).padStart(7) + String(vm).padStart(6) + String(v0).padStart(7) +
              String(v12).padStart(7) + '   ' + det);
  if (shift !== '0') need[b] = parseInt(shift, 10);
}
console.log('\nOCTAVE_SHIFT = ' + JSON.stringify(need));
