/**
 * 编排比对（时间对齐版，v1.35）
 *
 * 与 compare_reference 的区别：那个只出**全曲平均**（质心、Crest、LRA），
 * 看不见"第 2 段比第 1 段更满"这种**编排**信息。而"听起来像不像成品"，
 * 一大半取决于能量与密度的**走向**，不是平均值。
 *
 * 做法：把两首曲子都按**时长百分比**切成 20 个窗口（消除长度差异），
 * 逐窗算 4 个量：
 *   rms      —— 响度（编排的"厚"）
 *   onset    —— 起音密度（编排的"忙"）
 *   low/high —— 低频与高频占比（配器的"重心"）
 * 然后：
 *   1. 打印两条能量曲线，肉眼看形状差
 *   2. 算"曲线相关度"——低于 0.6 说明段落走向完全不同
 *   3. 自动检测段落边界（响度阶跃），比"段落数/段落长度"
 *
 * 用法：
 *   node tools/compare_arrangement.mjs out/refs/Emotions-Run-High.wav out/jrock.wav
 */
import { readFileSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';

const N_WIN = 20;

/* ── 一阶低通（两级串联 ≈ 12dB/oct） ── */
function lowpass(x, sr, fc) {
  const a = Math.exp((-2 * Math.PI * fc) / sr);
  const y = new Float32Array(x.length);
  let p = 0;
  for (let i = 0; i < x.length; i++) { p = (1 - a) * x[i] + a * p; y[i] = p; }
  return y;
}

function profile(path) {
  const audio = decodeWav(readFileSync(path));
  const sr = audio.sampleRate;
  const L = audio.channels[0];
  const R = audio.channels[1] || L;
  const n = Math.min(L.length, R.length);

  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (L[i] + R[i]) * 0.5;

  const lo = lowpass(lowpass(mono, sr, 250), sr, 250);
  const hiCut = lowpass(lowpass(mono, sr, 2000), sr, 2000);

  const winLen = Math.floor(n / N_WIN);
  const rows = [];
  for (let w = 0; w < N_WIN; w++) {
    const a = w * winLen;
    const b = Math.min(n, a + winLen);

    let e = 0, eLo = 0, eHi = 0, peak = 0;
    for (let i = a; i < b; i++) {
      const v = mono[i];
      e += v * v;
      eLo += lo[i] * lo[i];
      const h = v - hiCut[i];
      eHi += h * h;
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
    const cnt = Math.max(1, b - a);
    const rms = Math.sqrt(e / cnt);

    // 起音：10ms 帧能量的正向跳变
    const hop = Math.floor(sr * 0.01);
    let prev = 0, onsets = 0, frames = 0;
    for (let i = a; i + hop < b; i += hop) {
      let fe = 0;
      for (let k = 0; k < hop; k++) fe += mono[i + k] * mono[i + k];
      fe = Math.sqrt(fe / hop);
      if (frames > 0 && fe > prev * 1.6 && fe > peak * 0.06) onsets++;
      prev = fe;
      frames++;
    }

    rows.push({
      rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)),
      onsetPerSec: onsets / ((b - a) / sr),
      lowPct: 100 * (eLo / Math.max(e, 1e-12)),
      highPct: 100 * (eHi / Math.max(e, 1e-12)),
    });
  }
  return { path, rows, seconds: n / sr };
}

/** 段落边界：响度曲线的一阶差分里找显著阶跃 */
function sections(p) {
  const d = [];
  for (let i = 1; i < p.rows.length; i++) d.push(p.rows[i].rmsDb - p.rows[i - 1].rmsDb);
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length);
  const out = [];
  for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > Math.max(2.5, mean + 1.4 * sd)) out.push(i + 1);
  return out;
}

function corr(a, b) {
  const n = Math.min(a.length, b.length);
  const ma = a.slice(0, n).reduce((x, y) => x + y, 0) / n;
  const mb = b.slice(0, n).reduce((x, y) => x + y, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

const files = process.argv.slice(2);
if (files.length < 1) {
  console.error('用法：node tools/compare_arrangement.mjs <ref.wav> [ours.wav]');
  process.exit(2);
}

const P = files.map(profile);

/* ── 能量曲线 ── */
console.log('\n响度走向（dB，按曲长百分比切 20 窗）');
console.log('位置  ' + P.map((p) => p.path.split(/[\\/]/).pop().slice(0, 14).padStart(16)).join(''));
for (let w = 0; w < N_WIN; w++) {
  const line = P.map((p) => (p.rows[w].rmsDb.toFixed(1)).padStart(16)).join('');
  console.log(String(w * 5).padStart(4) + '%' + line);
}

/* ── 起音密度 ── */
console.log('\n起音密度（个/秒）');
for (let w = 0; w < N_WIN; w += 2) {
  const line = P.map((p) => (p.rows[w].onsetPerSec.toFixed(1)).padStart(16)).join('');
  console.log(String(w * 5).padStart(4) + '%' + line);
}

/* ── 低频 / 高频占比 ── */
console.log('\n低频(<250Hz) 占比 %');
for (let w = 0; w < N_WIN; w += 4) {
  console.log(String(w * 5).padStart(4) + '%' + P.map((p) => p.rows[w].lowPct.toFixed(0).padStart(16)).join(''));
}
console.log('\n高频(>2kHz) 占比 %');
for (let w = 0; w < N_WIN; w += 4) {
  console.log(String(w * 5).padStart(4) + '%' + P.map((p) => p.rows[w].highPct.toFixed(0).padStart(16)).join(''));
}

/* ── 结构对比 ── */
console.log('\n结构');
for (const p of P) {
  const secs = sections(p);
  const name = p.path.split(/[\\/]/).pop();
  console.log(`  ${name.padEnd(28)} ${p.seconds.toFixed(0)}s  段落阶跃 ${secs.length} 处 ` +
    `(${secs.map((i) => (i * 5) + '%').join(' ')})`);
}

if (P.length >= 2) {
  const r = P[0], o = P[1];
  const cRms = corr(r.rows.map((x) => x.rmsDb), o.rows.map((x) => x.rmsDb));
  const cOns = corr(r.rows.map((x) => x.onsetPerSec), o.rows.map((x) => x.onsetPerSec));
  const cLow = corr(r.rows.map((x) => x.lowPct), o.rows.map((x) => x.lowPct));
  console.log('\n曲线相关度（1 = 走向完全一致；< 0.6 = 段落走向不同）');
  console.log(`  响度   ${cRms.toFixed(2)}  ${cRms < 0.6 ? '⚠ 段落强弱关系不像' : '✓'}`);
  console.log(`  起音   ${cOns.toFixed(2)}  ${cOns < 0.6 ? '⚠ 疏密关系不像' : '✓'}`);
  console.log(`  低频   ${cLow.toFixed(2)}  ${cLow < 0.6 ? '⚠ 低频重心走向不像' : '✓'}`);

  // 动态范围：参考的 p90-p10 与我们的对比
  const range = (p) => {
    const v = p.rows.map((x) => x.rmsDb).sort((a, b) => a - b);
    return v[Math.floor(v.length * 0.9)] - v[Math.floor(v.length * 0.1)];
  };
  console.log(`\n段落动态（窗 RMS 的 p90−p10）  参照 ${range(r).toFixed(1)}dB  我们 ${range(o).toFixed(1)}dB`);
  const refOn = r.rows.reduce((a, x) => a + x.onsetPerSec, 0) / N_WIN;
  const ourOn = o.rows.reduce((a, x) => a + x.onsetPerSec, 0) / N_WIN;
  console.log(`平均起音密度  参照 ${refOn.toFixed(1)}/s  我们 ${ourOn.toFixed(1)}/s  ` +
    (ourOn > refOn * 1.3 ? '⚠ 我们偏忙' : ourOn < refOn * 0.7 ? '⚠ 我们偏空' : '✓ 接近'));
}
