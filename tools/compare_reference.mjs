/**
 * 参照曲对比分析：把自研曲目与公开发布的商业/半商业曲目放在同一口径下测。
 *
 * 与 verify.mjs 的区别：verify 只做过零率与三段能量，够判"有没有坏"，
 * 不够判"差在哪"。这里用 FFT 做真正的频谱统计：
 *
 *  - 谱质心 / 谱滚降  → 亮度，判断高频是"自然"还是"缺"
 *  - 谱平坦度         → 噪声成分占比，失真吉他、镲片、气声都在这一项上体现
 *  - 八度带能量       → 混音平衡，低频是否糊、中高频是否有"挖洞"
 *  - 高频斜率 dB/oct  → 高频是滚降还是断崖，断崖说明采样上限低
 *  - 立体声 side/mid  → 声场宽度，判断是"真立体声"还是"单声道加混响"
 *  - LRA（响度范围）  → 段落动态，判断是否被压平
 *  - 起音密度         → 编曲的节奏信息量
 *  - 同时占用带数     → 织体厚度，判断"层次"是叠出来的还是编出来的
 *
 * 用法：
 *   node tools/compare_reference.mjs out/jrock.wav /tmp/ref/xxx.wav --labels 自研,参照
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

/* ---------- FFT：迭代基 2，就地复数运算 ---------- */

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

const N = 4096;
const HOP = 2048;
const BANDS = [20, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export function analyze(path) {
  const audio = decodeWav(readFileSync(path));
  return analyzeChannels(audio.channels[0], audio.channels[1] || audio.channels[0],
    audio.sampleRate, path);
}

/**
 * 从内存里的声道数据算全套指标。
 *
 * 抽出来的理由（v1.25 / M21）：参数搜索要跑几百组，每组都写 WAV 再读回来
 * 是纯浪费（而且 24bit 落盘会引入量化，虽然可忽略）。有了这个入口，
 * 搜索工具可以"渲染一次 premaster、母带跑 N 遍、内存里直接量"。
 *
 * @param {Float32Array} L
 * @param {Float32Array} R
 * @param {number} sr
 * @param {string} [path] 仅用于回填结果里的 file 字段
 */
export function analyzeChannels(L, R, sr, path = '<mem>') {
  const n = L.length;

  /* 全局电平 */
  let peak = 0, sum = 0, l2 = 0, r2 = 0, cross = 0, m2 = 0, s2 = 0;
  for (let i = 0; i < n; i++) {
    const l = L[i], r = R[i];
    const a = Math.abs(l) > Math.abs(r) ? Math.abs(l) : Math.abs(r);
    if (a > peak) peak = a;
    sum += l * l + r * r;
    l2 += l * l; r2 += r * r;
    const m = (l + r) * 0.5, s = (l - r) * 0.5;
    m2 += m * m; s2 += s * s;
    if (i > 0 && (L[i - 1] < 0) !== (l < 0)) cross++;
  }
  const rms = Math.sqrt(sum / (n * 2));

  /* 分帧频谱统计 */
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);   // Hann

  const re = new Float32Array(N), im = new Float32Array(N);
  const bandPow = new Array(BANDS.length).fill(0);
  // 峰值保持谱：长期平均会把短瞬态（踩镲、镲片、起音噪声）抹平，
  // 而"有没有空气感"恰恰看这些瞬态。所以另算一份逐 bin 取最大值的谱。
  const peakMag = new Float32Array(N / 2);
  const bandPeak = new Array(BANDS.length).fill(0);
  const prevMag = new Float32Array(N / 2);
  const curMag = new Float32Array(N / 2);

  let centNum = 0, centDen = 0;
  let flatLog = 0, flatLin = 0, flatFrames = 0;
  let frameRms = [];
  let onsets = 0;
  let lastOnset = -1;
  let bandActiveFrames = 0;
  let frames = 0;
  let hfSlopeSum = 0, hfSlopeN = 0;

  const binHz = sr / N;

  for (let off = 0; off + N < n; off += HOP) {
    let fsum = 0;
    for (let i = 0; i < N; i++) {
      const l = L[off + i], r = R[off + i];
      const mono = (l + r) * 0.5;
      re[i] = mono * win[i];
      im[i] = 0;
      fsum += mono * mono;
    }
    fft(re, im);

    let s = 0, w = 0, logSum = 0, linSum = 0, flux = 0;
    const frameBand = new Array(BANDS.length).fill(0);
    for (let k = 1; k < N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const mag = Math.sqrt(p);
      curMag[k] = mag;
      if (mag > peakMag[k]) peakMag[k] = mag;
      s += p; w += p * k * binHz;
      logSum += Math.log(p + 1e-12); linSum += p;
      const d = mag - prevMag[k];
      if (d > 0) flux += d;
      // 归入八度带
      const hz = k * binHz;
      for (let b = BANDS.length - 1; b >= 0; b--) {
        if (hz >= BANDS[b]) { frameBand[b] += p; bandPow[b] += p; break; }
      }
    }
    if (s > 1e-12) {
      centNum += w; centDen += s;
      // 谱平坦度：几何均值 / 算术均值（功率域）
      const halfBins = N / 2 - 1;
      flatLog += Math.exp(logSum / halfBins);
      flatLin += linSum / halfBins;
      flatFrames++;
    }

    // 高频斜率：4k–16k 区间对 log2(f) 做最小二乘
    {
      const k0 = Math.max(2, Math.round(4000 / binHz)), k1 = Math.min(N / 2 - 2, Math.round(16000 / binHz));
      let sx = 0, sy = 0, sxx = 0, sxy = 0, m = 0;
      for (let k = k0; k <= k1; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        if (p < 1e-14) continue;
        const x = Math.log2(k * binHz), y = 10 * Math.log10(p);
        sx += x; sy += y; sxx += x * x; sxy += x * y; m++;
      }
      if (m > 8) {
        const den = m * sxx - sx * sx;
        if (Math.abs(den) > 1e-9) { hfSlopeSum += (m * sxy - sx * sy) / den; hfSlopeN++; }
      }
    }

    // 起音检测：谱通量超过局部均值 1.6 倍且距上次 >60ms
    frameRms.push(Math.sqrt(fsum / N));
    if (frames > 4) {
      const recent = frameRms.slice(-9, -1);
      const avg = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
      const t = off / sr;
      if (flux > avg * N * 0.55 && (lastOnset < 0 || t - lastOnset > 0.06)) {
        onsets++; lastOnset = t;
      }
    }

    // 织体：本帧有几个八度带有显著能量（> 本帧总能量的 1.5%）
    let active = 0;
    for (const e of frameBand) if (e > s * 0.015) active++;
    if (active >= 4) bandActiveFrames++;

    prevMag.set(curMag);
    frames++;
  }

  /* 响度范围：帧 RMS 的 p95 − p10（dB） */
  const dbFrames = frameRms.map((v) => 20 * Math.log10(Math.max(v, 1e-9))).sort((a, b) => a - b);
  const pct = (p) => dbFrames[Math.min(dbFrames.length - 1, Math.floor(dbFrames.length * p))];
  const lra = dbFrames.length ? pct(0.95) - pct(0.10) : 0;

  for (let k = 1; k < N / 2; k++) {
    const hz = k * binHz, p = peakMag[k] * peakMag[k];
    for (let b = BANDS.length - 1; b >= 0; b--) {
      if (hz >= BANDS[b]) { bandPeak[b] += p; break; }
    }
  }
  const totalBand = bandPow.reduce((a, b) => a + b, 0) || 1;
  const totalPeak = bandPeak.reduce((a, b) => a + b, 0) || 1;

  return {
    file: path.split(/[\\/]/).pop(),
    seconds: +(n / sr).toFixed(1),
    peak: +peak.toFixed(3),
    rmsDb: +(20 * Math.log10(Math.max(rms, 1e-9))).toFixed(1),
    crestDb: +(20 * Math.log10(Math.max(peak, 1e-9) / Math.max(rms, 1e-9))).toFixed(1),
    lra: +lra.toFixed(1),
    centroidHz: centDen > 0 ? Math.round(centNum / centDen) : 0,
    flatness: flatFrames ? +(flatLog / flatLin).toFixed(5) : 0,
    hfSlope: hfSlopeN ? +(hfSlopeSum / hfSlopeN).toFixed(1) : 0,
    sideMidDb: +(10 * Math.log10(Math.max(s2, 1e-12) / Math.max(m2, 1e-12))).toFixed(1),
    // 单声道兼容性：把 L/R 相加后电平掉多少。掉得多说明声场是"相位撑出来的"，
    // 在手机外放、蓝牙音箱、夜店单声道系统上会明显变薄。
    monoLossDb: +(10 * Math.log10(Math.max(m2, 1e-12) * 2 / Math.max(l2 + r2, 1e-12))).toFixed(1),
    corr: +(l2 * r2 > 0 ? (m2 - s2) / Math.sqrt(l2 * r2) : 0).toFixed(2),
    onsetPerSec: +(onsets / (n / sr)).toFixed(2),
    thickRatio: frames ? +(bandActiveFrames / frames).toFixed(2) : 0,
    bands: BANDS.map((f, i) => ({ f, pct: +((bandPow[i] / totalBand) * 100).toFixed(1) })),
    bandsPeak: BANDS.map((f, i) => ({ f, pct: +((bandPeak[i] / totalPeak) * 100).toFixed(1) })),
  };
}

/* ---------- CLI ---------- */

// 被 tools/regress.mjs 当模块 import 时不执行 CLI，否则 import 一次就打印一张表。
const IS_CLI = /compare_reference\.mjs$/.test((process.argv[1] || '').replace(/\\/g, '/'));
if (IS_CLI) {

const args = process.argv.slice(2);
const li = args.indexOf('--labels');
const labels = li >= 0 ? args[li + 1].split(',') : [];
const files = args.filter((a, i) => !a.startsWith('--') && !(li >= 0 && i === li + 1));

const rows = files.map((f) => analyze(f));

const pad = (s, w) => String(s).padEnd(w);
console.log('\n' + pad('指标', 14) + rows.map((r, i) => pad(labels[i] || r.file, 20)).join(''));
console.log('-'.repeat(14 + rows.length * 20));
const line = (name, fn) => console.log(pad(name, 14) + rows.map((r) => pad(fn(r), 20)).join(''));

line('时长 s', (r) => r.seconds);
line('峰值', (r) => r.peak);
line('RMS dB', (r) => r.rmsDb);
line('Crest dB', (r) => r.crestDb);
line('LRA dB', (r) => r.lra);
line('谱质心 Hz', (r) => r.centroidHz);
line('谱平坦度', (r) => r.flatness);
line('高频斜率', (r) => r.hfSlope + ' dB/oct');
line('Side/Mid dB', (r) => r.sideMidDb);
line('单声道损失 dB', (r) => r.monoLossDb);
line('相关度', (r) => r.corr);
line('起音/秒', (r) => r.onsetPerSec);
line('厚织体占比', (r) => r.thickRatio);

console.log('\n八度带能量占比（%）');
console.log(pad('Hz', 14) + rows.map((r, i) => pad(labels[i] || r.file, 20)).join(''));
console.log('-'.repeat(14 + rows.length * 20));
for (let b = 0; b < BANDS.length; b++) {
  console.log(pad(BANDS[b], 14) + rows.map((r) => pad(r.bands[b].pct, 20)).join(''));
}

console.log('\n峰值保持谱（瞬态高频是否存在，%）');
console.log(pad('Hz', 14) + rows.map((r, i) => pad(labels[i] || r.file, 20)).join(''));
console.log('-'.repeat(14 + rows.length * 20));
for (let b = 0; b < BANDS.length; b++) {
  console.log(pad(BANDS[b], 14) + rows.map((r) => pad(r.bandsPeak[b].pct, 20)).join(''));
}

if (process.argv.includes('--json')) console.log('\n' + JSON.stringify(rows, null, 1));

}
