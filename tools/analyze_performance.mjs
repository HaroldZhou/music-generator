/**
 * 演奏细节分析：从**音频**反推"这首曲子是怎么被演奏/制作的"。
 *
 * 与 compare_reference.mjs 的分工：
 *   那个工具测"混音"（频谱平衡、动态、声场），这个工具测"演奏"——
 *   连奏还是断奏、踏板踩没踩、力度变化多大、触键和音色是否联动、有没有琶音和颤音。
 *
 * 全部指标都从信号本身算，不需要乐谱。这样参照曲（只有成品音频）和我们自己的曲子
 * 才能放在同一口径下比。
 *
 * 六组指标：
 *   1. 起音与断连  —— 谱通量检测起音，再看两音之间能量洼陷有多深
 *   2. 触键与力度  —— 逐音峰值分布 + 力度与谱质心的相关性（真乐器：越用力越亮）
 *   3. 踏板/余音   —— 起音前的残余能量（上一个音还在响 = 踏板没换）
 *   4. 音头形态    —— 10%→90% 上升时间，区分"敲击/吹奏/弓擦/合成器"
 *   5. 琶音与走句  —— 快速连续起音 + 音高单向进行
 *   6. 长音稳定度  —— 自相关基频的 cents 抖动（颤音/揉弦 vs 死板采样）
 *
 * 用法：
 *   node tools/analyze_performance.mjs out/refs/Sun-Also-Rises.wav out/pop.wav --labels 参照,自研
 */

import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

/* ───────────── FFT ───────────── */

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

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * p)))];
};
const median = (a) => pct(a, 0.5);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));

/** RBJ 二阶滤波（低通/高通），Q=0.707 时为 Butterworth */
function biquad(x, sr, fc, type) {
  const w0 = 2 * Math.PI * Math.min(fc, sr * 0.45) / sr;
  const cw = Math.cos(w0), alpha = Math.sin(w0) / (2 * 0.7071);
  const a0 = 1 + alpha;
  let b0, b1, b2;
  if (type === 'hp') { b0 = (1 + cw) * 0.5 / a0; b1 = -(1 + cw) / a0; b2 = (1 + cw) * 0.5 / a0; }
  else { b0 = (1 - cw) * 0.5 / a0; b1 = (1 - cw) / a0; b2 = (1 - cw) * 0.5 / a0; }
  const a1 = -2 * cw / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y; out[i] = y;
  }
  return out;
}

/**
 * 旋律带：200–3000Hz，二阶滤波串两遍（24dB/oct）。
 *
 * 为什么必须分带：底鼓 60–100Hz、踩镲 6–10kHz，它们每一拍都起音，
 * 会把"演奏细节"的起音检测淹掉。200–3000Hz 是钢琴、弦乐、木管、吉他的音身所在，
 * 连奏/断奏/触键这些信息全在这一段。
 */
function melodyBand(mono, sr) {
  let x = biquad(mono, sr, 120, 'hp');
  x = biquad(x, sr, 200, 'hp');
  x = biquad(x, sr, 3000, 'lp');
  x = biquad(x, sr, 3000, 'lp');
  return x;
}

/* ───────────── 主分析 ───────────── */

function analyze(path) {
  const audio = decodeWav(readFileSync(path));
  const sr = audio.sampleRate;
  const n = audio.length;
  const L = audio.channels[0];
  const R = audio.channels[1] || audio.channels[0];
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (L[i] + R[i]) * 0.5;
  // 演奏细节只在旋律带上测；全带留给"整体电平"
  const mel = melodyBand(mono, sr);

  /* ── 1. 细包络：hop 64（1.45ms），用于音头形态与能量洼陷 ── */
  const EHOP = 64, EWIN = 128;
  const eN = Math.floor((n - EWIN) / EHOP);
  const env = new Float32Array(eN);
  for (let f = 0; f < eN; f++) {
    let s = 0;
    const o = f * EHOP;
    for (let i = 0; i < EWIN; i++) s += mel[o + i] * mel[o + i];
    env[f] = Math.sqrt(s / EWIN);
  }
  const eT = (f) => (f * EHOP) / sr;

  /* ── 2. STFT：谱通量 + 谱质心 ── */
  const N = 2048, HOP = 512;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const re = new Float32Array(N), im = new Float32Array(N);
  const prev = new Float32Array(N / 2);
  const sN = Math.floor((n - N) / HOP);
  const flux = new Float32Array(sN);
  const centroid = new Float32Array(sN);
  const frameDb = new Float32Array(sN);
  const binHz = sr / N;

  for (let f = 0; f < sN; f++) {
    const off = f * HOP;
    let fsum = 0;
    for (let i = 0; i < N; i++) {
      const x = mel[off + i];
      re[i] = x * win[i]; im[i] = 0; fsum += x * x;
    }
    fft(re, im);
    let fl = 0, cs = 0, cw = 0;
    for (let k = 1; k < N / 2; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const d = m - prev[k];
      if (d > 0) fl += d;
      prev[k] = m;
      const p = m * m;
      cs += p; cw += p * k * binHz;
    }
    flux[f] = fl;
    centroid[f] = cs > 1e-12 ? cw / cs : 0;
    frameDb[f] = db(Math.sqrt(fsum / N));
  }

  /* ── 3. 起音检测：自适应阈值（局部均值 × 1.6）+ 50ms 最小间隔 ── */
  const onsets = [];
  const minGap = Math.round(0.05 * sr / HOP);
  const halfWin = Math.round(0.25 * sr / HOP);
  for (let f = 2; f < sN - 2; f++) {
    if (frameDb[f] < -55) continue;
    let acc = 0, c = 0;
    for (let j = Math.max(0, f - halfWin); j <= Math.min(sN - 1, f + halfWin); j++) { acc += flux[j]; c++; }
    const thr = (acc / Math.max(1, c)) * 1.6 + 1e-4;
    if (flux[f] < thr) continue;
    if (flux[f] < flux[f - 1] || flux[f] < flux[f + 1]) continue;
    const t = (f * HOP) / sr;
    if (onsets.length && t - onsets[onsets.length - 1] < 0.05) continue;
    onsets.push(t);
  }

  /* ── 4. 逐音测量 ── */
  const NOTE = [];
  for (let i = 0; i < onsets.length; i++) {
    const t = onsets[i];
    const next = i + 1 < onsets.length ? onsets[i + 1] : null;
    const c = Math.round((t * sr) / EHOP);

    // 音身电平：起音后 0–40ms 的最大包络
    let body = 0;
    for (let j = c; j < Math.min(eN, c + Math.round(0.04 * sr / EHOP)); j++) if (env[j] > body) body = env[j];
    if (body < 1e-4) continue;

    // 音头：10%→90% 上升时间（往前找 30ms 内的起点）
    const back = Math.round(0.03 * sr / EHOP);
    let lo = c, hi = c;
    for (let j = c; j >= Math.max(0, c - back); j--) if (env[j] < body * 0.1) { lo = j; break; }
    for (let j = lo; j < Math.min(eN, c + Math.round(0.12 * sr / EHOP)); j++) {
      if (env[j] >= body * 0.9) { hi = j; break; }
      hi = j;
    }
    const attackMs = Math.max(0, (hi - lo) * EHOP / sr * 1000);

    // 起音前残余：40ms 前到 8ms 前的中位能量（上一个音还在响 = 踏板/混响没断）
    let preSum = 0, preC = 0;
    for (let j = Math.max(0, c - Math.round(0.04 * sr / EHOP)); j < c - Math.round(0.008 * sr / EHOP); j++) { preSum += env[j] * env[j]; preC++; }
    const preRatio = preC ? db(Math.sqrt(preSum / preC) / body) : -60;

    // 音与音之间的能量洼陷：起音后 40ms 到下一个起音前 15ms 的最小能量
    let dip = null;
    if (next != null && next - t > 0.07) {
      const a = c + Math.round(0.04 * sr / EHOP);
      const b = Math.round(((next - 0.015) * sr) / EHOP);
      let mn = Infinity;
      for (let j = a; j < Math.min(eN, b); j++) if (env[j] < mn) mn = env[j];
      if (mn !== Infinity) dip = db(mn / body);
    }

    // 该起音对应的谱质心
    const sf = Math.min(sN - 1, Math.round((t * sr) / HOP));
    NOTE.push({ t, level: db(body), attackMs, preRatio, dip, centroid: centroid[sf], ioi: next != null ? next - t : null });
  }

  /* ── 5. 音高（自相关，4 倍抽取到 11kHz） ── */
  const DS = 4;
  const dsr = sr / DS;
  const dlen = Math.floor(n / DS);
  const dec = new Float32Array(dlen);
  for (let i = 0; i < dlen; i++) {
    let s = 0;
    for (let k = 0; k < DS; k++) s += mono[i * DS + k];
    dec[i] = s / DS;
  }
  const minLag = Math.floor(dsr / 1200), maxLag = Math.ceil(dsr / 60);
  function pitchAt(tSec, lenSec) {
    const s0 = Math.round(tSec * dsr);
    const w = Math.round(lenSec * dsr);
    if (s0 + w + maxLag >= dlen) return null;
    let e0 = 0;
    for (let i = 0; i < w; i++) e0 += dec[s0 + i] * dec[s0 + i];
    if (e0 / w < 1e-8) return null;
    let best = -1, bestLag = 0;
    const corr = new Float32Array(maxLag + 2);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let s = 0, e1 = 0;
      for (let i = 0; i < w; i++) { s += dec[s0 + i] * dec[s0 + i + lag]; e1 += dec[s0 + i + lag] * dec[s0 + i + lag]; }
      const r = s / Math.sqrt(e0 * e1 + 1e-12);
      corr[lag] = r;
      if (r > best) { best = r; bestLag = lag; }
    }
    if (best < 0.45) return null;
    // 抛物线插值
    const y0 = corr[bestLag - 1] || 0, y1 = corr[bestLag], y2 = corr[bestLag + 1] || 0;
    const den = y0 - 2 * y1 + y2;
    const shift = Math.abs(den) > 1e-9 ? (0.5 * (y0 - y2)) / den : 0;
    const lag = bestLag + shift;
    return { f: dsr / lag, conf: best };
  }
  const midiOf = (f) => 69 + 12 * Math.log2(f / 440);

  /* ── 6. 琶音/走句：IOI < 160ms 的连续 ≥3 音，且音高单向 ── */
  let arpRuns = 0, arpNotes = 0;
  {
    let run = [];
    for (let i = 0; i < NOTE.length; i++) {
      const p = pitchAt(NOTE[i].t + 0.01, 0.05);
      NOTE[i].midi = p ? +midiOf(p.f).toFixed(2) : null;
      NOTE[i].conf = p ? p.conf : 0;
    }
    for (let i = 1; i < NOTE.length; i++) {
      const fast = NOTE[i].ioi != null && NOTE[i].ioi < 0.16;
      if (fast && NOTE[i].midi != null && NOTE[i - 1].midi != null) run.push(i);
      else {
        if (run.length >= 2) {
          const seq = run.map((k) => NOTE[k].midi);
          let up = 0, down = 0;
          for (let k = 1; k < seq.length; k++) { if (seq[k] > seq[k - 1] + 0.3) up++; else if (seq[k] < seq[k - 1] - 0.3) down++; }
          const span = Math.max(...seq) - Math.min(...seq);
          if (span >= 3 && (up >= seq.length - 1 || down >= seq.length - 1)) { arpRuns++; arpNotes += seq.length; }
        }
        run = [];
      }
    }
  }

  /* ── 7. 长音音高稳定度（cents 抖动 = 颤音/揉弦） ── */
  const vib = [];
  for (let i = 0; i < NOTE.length; i++) {
    const dur = NOTE[i].ioi;
    if (dur == null || dur < 0.45 || dur > 2.5) continue;
    const pts = [];
    for (let t = NOTE[i].t + 0.06; t < NOTE[i].t + Math.min(dur * 0.85, 0.9); t += 0.02) {
      const p = pitchAt(t, 0.045);
      if (p && p.conf > 0.55) pts.push(midiOf(p.f) * 100);
    }
    if (pts.length < 8) continue;
    const m = mean(pts);
    const sd = Math.sqrt(mean(pts.map((x) => (x - m) * (x - m))));
    if (sd < 200) vib.push(sd);
  }

  /* ── 8. 乐句：能量掉到 -32dB 以下持续 250ms 视为断句 ── */
  // 阈值不能取"中位数 −32dB"：整段有混响垫底，中位数被抬得很高，永远切不出来。
  // 改用 p90 − 26dB，并做 250ms 平滑，避免单个音符的短暂衰减被当成断句。
  const phrases = [];
  {
    const sm = new Float32Array(eN);
    const k = Math.round(0.25 * sr / EHOP);
    let acc = 0;
    for (let f = 0; f < eN; f++) {
      acc += env[f];
      if (f >= k) acc -= env[f - k];
      sm[f] = acc / Math.min(f + 1, k);
    }
    const ref = pct(Array.from(sm), 0.75) || 1e-5;
    const thr = db(ref) - 20;
    let start = null, silent = 0;
    const silN = Math.round(0.25 * sr / EHOP);
    for (let f = 0; f < eN; f++) {
      if (db(sm[f]) < thr) silent++;
      else {
        if (silent >= silN) {
          if (start != null && f - silent - start > Math.round(0.4 * sr / EHOP)) phrases.push([eT(start), eT(f - silent)]);
          start = f;
        } else if (start == null) start = f;
        silent = 0;
      }
    }
    if (start != null) phrases.push([eT(start), eT(eN - 1)]);
  }
  // 乐句内的力度弧线：峰值出现在乐句的哪个位置（0=开头 1=结尾）
  const arcs = [];
  for (const [a, b] of phrases) {
    if (b - a < 1.2) continue;
    const seg = NOTE.filter((x) => x.t >= a && x.t <= b);
    if (seg.length < 5) continue;
    let mi = 0;
    for (let i = 1; i < seg.length; i++) if (seg[i].level > seg[mi].level) mi = i;
    arcs.push(mi / (seg.length - 1));
  }

  /* ── 音程走向：连续起音之间的半音距离（八度误判先剔掉） ──
     真人旋律以级进为主（1–2 半音），跳进是点缀；全是跳进就是"乱蹦"。 */
  const steps = [];
  for (let i = 1; i < NOTE.length; i++) {
    const a = NOTE[i - 1].midi, b = NOTE[i].midi;
    if (a == null || b == null) continue;
    if (NOTE[i - 1].conf < 0.6 || NOTE[i].conf < 0.6) continue;
    const d = Math.abs(b - a);
    if (d > 12 || d < 0.2) continue;      // 剔八度误判与同音重复
    steps.push(d);
  }
  const pitches = NOTE.filter((x) => x.midi != null && x.conf > 0.6).map((x) => x.midi);

  /* ── 横向密度对比：每 10s 的起音数变异系数 ──
     注意这测的是"横向"节奏活动量（先后发声），不是"纵向"厚度（同时发声）。
     靠加乐器把段落做响，这项不会变；靠改节奏型疏密，这项才会变。 */
  let densityContrast = 0;
  {
    const cnt = [];
    for (let t = 0; t + 10 <= n / sr; t += 10) {
      cnt.push(NOTE.filter((x) => x.t >= t && x.t < t + 10).length);
    }
    const m = mean(cnt);
    if (m > 0) densityContrast = (Math.sqrt(mean(cnt.map((x) => (x - m) ** 2))) / m) * 100;
  }

  /* ── 全局力度曲线：十分段的平均电平，看整首曲子的"形状" ── */
  const dynContour = [];
  {
    const seg = Math.floor(eN / 10);
    let mx = -999;
    for (let d = 0; d < 10; d++) {
      let s2 = 0;
      for (let f = d * seg; f < (d + 1) * seg; f++) s2 += env[f] * env[f];
      const v = db(Math.sqrt(s2 / Math.max(1, seg)));
      dynContour.push(v);
      if (v > mx) mx = v;
    }
    for (let d = 0; d < 10; d++) dynContour[d] = +(dynContour[d] - mx).toFixed(1);
  }

  /* ── 汇总 ── */
  const withDip = NOTE.filter((x) => x.dip != null);
  const legato = withDip.filter((x) => x.dip > -6).length;
  const portato = withDip.filter((x) => x.dip <= -6 && x.dip > -20).length;
  const staccato = withDip.filter((x) => x.dip <= -20).length;

  const levels = NOTE.map((x) => x.level);
  const cents = NOTE.filter((x) => x.centroid > 100).map((x) => x.centroid);
  // 力度—音色相关性：真乐器越用力越亮
  let touchCorr = 0;
  {
    const xs = NOTE.filter((x) => x.centroid > 100).map((x) => x.level);
    const ys = NOTE.filter((x) => x.centroid > 100).map((x) => Math.log2(x.centroid));
    const mx = mean(xs), my = mean(ys);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
    touchCorr = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  }

  const iois = NOTE.map((x) => x.ioi).filter((x) => x != null);
  const preRatios = NOTE.map((x) => x.preRatio);

  return {
    _notes: NOTE,
    file: path.split(/[\\/]/).pop(),
    seconds: +(n / sr).toFixed(1),
    notes: NOTE.length,
    onsetPerSec: +(NOTE.length / (n / sr)).toFixed(2),
    ioiMedianMs: +(median(iois) * 1000).toFixed(0),
    ioiP10Ms: +(pct(iois, 0.1) * 1000).toFixed(0),

    // 断连
    legatoPct: +((legato / Math.max(1, withDip.length)) * 100).toFixed(0),
    portatoPct: +((portato / Math.max(1, withDip.length)) * 100).toFixed(0),
    staccatoPct: +((staccato / Math.max(1, withDip.length)) * 100).toFixed(0),
    dipMedianDb: +median(withDip.map((x) => x.dip)).toFixed(1),

    // 力度
    levelP10: +pct(levels, 0.1).toFixed(1),
    levelP90: +pct(levels, 0.9).toFixed(1),
    levelSpreadDb: +(pct(levels, 0.9) - pct(levels, 0.1)).toFixed(1),
    levelStdDb: +Math.sqrt(mean(levels.map((x) => (x - mean(levels)) ** 2))).toFixed(1),

    // 触键
    touchCorr: +touchCorr.toFixed(2),
    attackMedianMs: +median(NOTE.map((x) => x.attackMs)).toFixed(0),
    attackP90Ms: +pct(NOTE.map((x) => x.attackMs), 0.9).toFixed(0),

    // 踏板/余音
    preMedianDb: +median(preRatios).toFixed(1),
    preP90Db: +pct(preRatios, 0.9).toFixed(1),

    // 琶音 / 颤音
    arpRuns,
    arpNotePct: +((arpNotes / Math.max(1, NOTE.length)) * 100).toFixed(1),
    vibratoCentsMedian: vib.length ? +median(vib).toFixed(0) : 0,
    vibratoNotes: vib.length,

    // 乐句
    phrases: phrases.length,
    phraseSecMedian: +median(phrases.map(([a, b]) => b - a)).toFixed(1),
    densityContrast: +densityContrast.toFixed(0),
    stepMedian: +median(steps).toFixed(1),
    stepP90: +pct(steps, 0.9).toFixed(1),
    pitchRange: +(pct(pitches, 0.9) - pct(pitches, 0.1)).toFixed(0),
    dynContour,
    climaxPos: +(dynContour.indexOf(0) / 9).toFixed(2),
    arcPeakMedian: arcs.length ? +median(arcs).toFixed(2) : 0,

    centroidMedian: Math.round(median(cents)),
  };
}

/* ───────────── CLI ───────────── */

const args = process.argv.slice(2);
const li = args.indexOf('--labels');
const labels = li >= 0 ? args[li + 1].split(',') : [];
const files = args.filter((a, i) => !a.startsWith('--') && !(li >= 0 && i === li + 1));

const rows = files.map((f) => analyze(f));
const pad = (s, w) => String(s).padEnd(w);
const W = 22;

console.log('\n' + pad('指标', 18) + rows.map((r, i) => pad(labels[i] || r.file, W)).join(''));
console.log('-'.repeat(18 + rows.length * W));
const line = (name, fn) => console.log(pad(name, 18) + rows.map((r) => pad(fn(r), W)).join(''));

console.log('\x1b[2m── 起音与断连 ──\x1b[0m');
line('起音/秒', (r) => r.onsetPerSec);
line('密度对比 %', (r) => r.densityContrast);
line('音间隔中位 ms', (r) => r.ioiMedianMs);
line('连奏占比 %', (r) => r.legatoPct);
line('分句占比 %', (r) => r.portatoPct);
line('断奏占比 %', (r) => r.staccatoPct);
line('能量洼陷中位 dB', (r) => r.dipMedianDb);

console.log('\x1b[2m── 触键与力度 ──\x1b[0m');
line('力度跨度 dB', (r) => r.levelSpreadDb);
line('力度标准差 dB', (r) => r.levelStdDb);
line('力度-音色相关', (r) => r.touchCorr);
line('音头中位 ms', (r) => r.attackMedianMs);
line('音头 p90 ms', (r) => r.attackP90Ms);

console.log('\x1b[2m── 踏板与余音 ──\x1b[0m');
line('起音前残余中位 dB', (r) => r.preMedianDb);
line('起音前残余 p90 dB', (r) => r.preP90Db);

console.log('\x1b[2m── 琶音与长音 ──\x1b[0m');
line('琶音/走句段数', (r) => r.arpRuns);
line('琶音音数占比 %', (r) => r.arpNotePct);
line('长音抖动 cents', (r) => r.vibratoCentsMedian);
line('音程中位 半音', (r) => r.stepMedian);
line('音程 p90 半音', (r) => r.stepP90);
line('旋律跨度 半音', (r) => r.pitchRange);

console.log('\x1b[2m── 乐句 ──\x1b[0m');
line('乐句数', (r) => r.phrases);
line('乐句长度中位 s', (r) => r.phraseSecMedian);
line('力度峰值位置', (r) => r.arcPeakMedian);
line('谱质心中位 Hz', (r) => r.centroidMedian);
line('高潮位置 0-1', (r) => r.climaxPos);
line('力度曲线 dB', (r) => r.dynContour.join(' '));

if (process.argv.includes('--timeline')) {
  console.log('\n分段走势（每 10s：电平 / 起音数 / 谱质心 / 力度）');
  for (const r of rows) {
    console.log('\n' + r.file);
    const seg = 10;
    for (let t = 0; t + seg <= r.seconds; t += seg) {
      const ns = r._notes.filter((x) => x.t >= t && x.t < t + seg);
      if (!ns.length) continue;
      const lv = mean(ns.map((x) => x.level));
      const ct = mean(ns.map((x) => x.centroid).filter((v) => v > 100));
      const bar = '#'.repeat(Math.max(0, Math.round((lv + 45) / 1.6)));
      console.log(`  ${String(Math.round(t)).padStart(3)}s  ${lv.toFixed(0).padStart(4)}dB  ${String(ns.length).padStart(3)} 音  ${String(Math.round(ct)).padStart(4)}Hz  ${bar}`);
    }
  }
}

if (process.argv.includes('--json')) console.log('\n' + JSON.stringify(rows, null, 1));
