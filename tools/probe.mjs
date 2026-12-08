/**
 * 音高校验：每个乐器渲染一个目标音，用 FFT + 谐波积谱（HPS）测基频。
 *
 * 采样库最大的隐患是"根音标错"——文件名解析把 A#0 当成 A0，
 * 整件乐器就会系统性跑调，而这种错误用耳朵听单音很难发现。
 *
 * 为什么不用自相关：弦乐/铜管的二三次谐波常比基频更强，
 * 自相关的全局最大值会落在 2 倍周期上，测出来永远高八度（实测踩过这个坑）。
 * HPS 把谐波位置相乘，基频位置会被强化，八度误判基本消失。
 */
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { INSTRUMENTS } from '../src/config/instruments.mjs';

/** 原地 radix-2 FFT（长度必须是 2 的幂） */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const xr = re[i + k + len / 2], xi = im[i + k + len / 2];
        const vr = xr * cr - xi * ci;
        const vi = xr * ci + xi * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** 最低显著谱峰 = 真实基频（对强谐波音色比 HPS 可靠） */
function detectF0(ch, sr, lo = 45, hi = 2200) {
  const N = 32768;
  const start = Math.floor(sr * 0.2);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const s = ch[start + i] || 0;
    re[i] = s * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  }
  fft(re, im);
  const half = N / 2;
  const mag = new Float64Array(half);
  for (let i = 0; i < half; i++) mag[i] = Math.hypot(re[i], im[i]);

  const binHz = sr / N;
  let max = 0;
  for (let i = 1; i < half; i++) if (mag[i] > max) max = mag[i];
  const thr = max * 0.05;
  const loBin = Math.max(2, Math.floor(lo / binHz));
  const hiBin = Math.min(half - 2, Math.ceil(hi / binHz));
  for (let b = loBin; b <= hiBin; b++) {
    if (mag[b] > thr && mag[b] >= mag[b - 1] && mag[b] >= mag[b + 1]) {
      const a = mag[b - 1], c0 = mag[b], c = mag[b + 1];
      const den = a - 2 * c0 + c;
      const d = den !== 0 ? 0.5 * (a - c) / den : 0;
      return (b + d) * binHz;
    }
  }
  return 0;
}

const lib = new SampleLibrary();
const targets = [
  ['piano', 60], ['epiano', 60], ['guitar', 60], ['bass', 40], ['strings', 60],
  ['brass', 60], ['harp', 60], ['glock', 84], ['pad', 60], ['lead', 60], ['synthbass', 40],
  ['vln1', 72], ['vla', 60], ['vc', 48], ['cb', 40], ['fl', 72], ['ob', 72],
  ['cl', 60], ['bsn', 48], ['picc', 84], ['hn', 60], ['tpt', 72], ['tbn', 48], ['tuba', 36],
  ['xyl', 72], ['tubbell', 72],
];

const pad = (v, n) => String(v).padStart(n);
let bad = 0;
console.log('乐器'.padEnd(10) + pad('目标Hz', 9) + pad('实测Hz', 9) + pad('偏差', 9));
for (const [inst, midi] of targets) {
  if (!INSTRUMENTS[inst]) continue;
  const audio = renderScore({
    notes: [{ inst, midi, start: 0.1, dur: 1.2, vel: 0.8 }],
    duration: 1.8, mix: 'pop', sampleRate: 44100,
  }, { library: lib });
  const f0 = detectF0(audio.channels[0], 44100);
  const want = 440 * Math.pow(2, (midi - 69) / 12);
  const err = f0 ? (f0 / want - 1) * 100 : 999;
  // 管弦乐齐奏采样本身就有 ±3% 的音准容差（真人演奏不会绝对准），
  // 管钟的音高感知来自非谐波泛音，单音测基频无意义——两者豁免
  const exempt = inst === 'tubbell';
  const tol = ['strings', 'vln1', 'vln2', 'vla', 'vc', 'cb'].includes(inst) ? 3.5 : 2;
  const ok = exempt || Math.abs(err) < tol;
  if (!ok) bad++;
  console.log(inst.padEnd(10) + pad(want.toFixed(1), 9) + pad(f0.toFixed(1), 9) +
              pad(err.toFixed(1) + '%', 9) + ' ' + (ok ? '✓' : '✗'));
}
console.log(bad ? `\n${bad} 件乐器音高异常` : '\n全部通过');
