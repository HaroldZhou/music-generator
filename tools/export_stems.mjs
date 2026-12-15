/**
 * 分轨导出：把一首曲子拆成可直接拖进 DAW 的素材。
 *
 * 产物（默认 out/stems/<曲名>/）：
 *   <声部>.wav      每件乐器一条（套鼓按件拆：drums_kick、drums_snare、drums_hat…）
 *   _premaster.wav  母带前整轨，用来做抵消验证 / 对照
 *   _reverb.wav     主混响 return（已乘 mix）
 *   _drumroom.wav   鼓组房间 return（只有配了 drumRoom 的曲风才有）
 *   levels.csv      每轨峰值/RMS/占比/八度带，和 DAW 里的推子对得上
 *   <曲名>.mid      同一份谱的 MIDI，替换音源试听用
 *
 * 全部 32bit float、等长对齐、同一采样率、0 秒起点——DAW 里直接全选拖进去就对齐。
 * 用 float 而不是 24bit 定点：母带前的底鼓峰值到 +8.2dBFS，定点会削平（见 wav.mjs 注释）。
 *
 * 为什么最后要做抵消验证：分轨最容易出的事故是"少了一条总线"或"某轨被重复计了混响"，
 * 肉眼看电平表看不出来。sum(stems) 与 _premaster 做差，差值应该在 −90dB 以下
 * （float32 舍入），一旦出现 −20dB 级的残差就说明有轨没对齐或有湿声重复。
 *
 * 用法：
 *   node tools/export_stems.mjs out/jrock.score.json
 *   node tools/export_stems.mjs out/jrock.score.json --out out/stems/jrock --no-midi
 *   node tools/export_stems.mjs out/jrock.score.json --no-write --no-midi   # 只做抵消验证（npm run check:stems）
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWavF32 } from '../src/core/wav.mjs';
import { measure, BANDS } from './lib/spectrum.mjs';
import { exportMidi } from './export_midi.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('用法: node tools/export_stems.mjs <score.json> [--out 目录] [--no-midi] [--no-write]');
  process.exit(1);
}
const flag = (k) => args.includes('--' + k);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i > 0 ? args[i + 1] : d; };

const tag = basename(file).replace(/\.score\.json$|\.json$/i, '');
const outDir = opt('out', join('out', 'stems', tag));
// --no-write：只算抵消验证与电平表，不落盘（18 条 32bit float 分轨约 600MB，
// 每次 npm test 都写一遍不合适）。`npm run check:stems` 用它做门禁。
const noWrite = flag('no-write');
if (!noWrite) mkdirSync(outDir, { recursive: true });

const score = JSON.parse(readFileSync(file, 'utf8'));
if (!(score.duration > 0)) {
  const lastEnd = score.notes.reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0);
  score.duration = lastEnd + 2.5;
}
score.name = score.name || tag;

const lib = new SampleLibrary();
const rows = [];
let premaster = null;
let sum = null;
let length = 0;
const t0 = Date.now();

const res = renderScore(score, { library: lib, stems: true });
length = res.length;

for (const s of res.stems) {
  const m = measure(s.channels, res.sampleRate);
  const name = s.key.replace(/:/g, '_');
  if (!noWrite) {
    writeFileSync(join(outDir, name + '.wav'),
      encodeWavF32({ sampleRate: res.sampleRate, channels: s.channels, length }));
  }
  rows.push({ key: s.key, name, kind: s.kind, ...m });

  if (s.kind === 'ref') {
    premaster = s.channels;
  } else {
    if (!sum) sum = [new Float32Array(length), new Float32Array(length)];
    for (let i = 0; i < length; i++) {
      sum[0][i] += s.channels[0][i];
      sum[1][i] += s.channels[1][i];
    }
  }
  process.stdout.write(`  ${name.padEnd(18)} ${m.rmsDb.toFixed(1).padStart(7)} dBFS  ` +
    `峰值 ${m.peakDb.toFixed(1).padStart(6)} dB\n`);
}

// ── 抵消验证 ──
let nullDb = null, nullPeakDb = null;
if (premaster && sum) {
  let acc = 0, pk = 0;
  for (let c = 0; c < 2; c++) {
    for (let i = 0; i < length; i++) {
      const d = sum[c][i] - premaster[c][i];
      acc += d * d;
      if (Math.abs(d) > pk) pk = Math.abs(d);
    }
  }
  nullDb = 20 * Math.log10(Math.max(Math.sqrt(acc / (length * 2)), 1e-12));
  nullPeakDb = 20 * Math.log10(Math.max(pk, 1e-12));
}

// ── 电平表 ──
const sumSq = rows.filter((r) => r.kind === 'stem').reduce((a, r) => a + r.rms * r.rms, 0);
const stemRows = rows.filter((r) => r.kind === 'stem').sort((a, b) => b.rms - a.rms);
const hdr = ['track', 'kind', 'peak_dbfs', 'rms_dbfs', 'share_pct', ...BANDS.map((b) => 'band_' + b), 'air_pct'];
const lines = [hdr.join(',')];
for (const r of rows) {
  const share = r.kind === 'stem' && sumSq > 0 ? (r.rms * r.rms / sumSq) * 100 : '';
  lines.push([
    r.name, r.kind, r.peakDb.toFixed(1), r.rmsDb.toFixed(1),
    share === '' ? '' : share.toFixed(1),
    ...r.bands.map((v) => v.toFixed(1)), r.air.toFixed(2),
  ].join(','));
}
if (!noWrite) writeFileSync(join(outDir, 'levels.csv'), lines.join('\n') + '\n', 'utf8');

// ── MIDI ──
let midiInfo = null;
if (!noWrite && !flag('no-midi')) {
  try {
    const buf = exportMidi(score, {});
    const midPath = join(outDir, tag + '.mid');
    writeFileSync(midPath, buf);
    midiInfo = { file: midPath, bytes: buf.length, tracks: buf.readUInt16BE(10) };
  } catch (e) {
    midiInfo = { error: e.message };
  }
}

// ── 汇总 ──
const pad = (s, w) => String(s).padEnd(w);
const num = (v, w = 7, d = 1) => String(v.toFixed(d)).padStart(w);
console.log('\n' + pad('声部', 18) + pad('音数', 6) + pad('RMS dB', 8) + pad('占比%', 7) +
  BANDS.map((b) => pad(b, 6)).join('') + pad('8k+', 6));
console.log('-'.repeat(18 + 6 + 8 + 7 + BANDS.length * 6 + 6));
for (const r of stemRows) {
  const share = sumSq > 0 ? (r.rms * r.rms / sumSq) * 100 : 0;
  console.log(pad(r.name, 18) + pad(score.notes.filter((n) => (n.piece ? n.inst + ':' + n.piece : n.inst) === r.key).length, 6) +
    num(r.rmsDb, 8) + num(share, 7) + r.bands.map((v) => num(v, 6)).join('') + num(r.air, 6, 2));
}
const pre = rows.find((r) => r.kind === 'ref');
if (pre) {
  console.log('-'.repeat(18 + 6 + 8 + 7 + BANDS.length * 6 + 6));
  console.log(pad('_premaster', 18) + pad('', 6) + num(pre.rmsDb, 8) + num(100, 7) +
    pre.bands.map((v) => num(v, 6)).join('') + num(pre.air, 6, 2));
}

console.log(`\n抵消验证  sum(stems) − _premaster = ${nullDb == null ? 'n/a' : nullDb.toFixed(1) + ' dBFS RMS'}` +
  `  / 峰值 ${nullPeakDb == null ? 'n/a' : nullPeakDb.toFixed(1) + ' dBFS'}` +
  (nullDb != null && nullDb < -80 ? '  ✓ 对齐' : (nullDb != null ? '  ✗ 有轨没对上' : '')));
console.log(`时长 ${(length / res.sampleRate).toFixed(2)}s  采样率 ${res.sampleRate}  32bit float  ` +
  `${rows.length} 条  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (midiInfo) console.log(midiInfo.error ? `MIDI 失败：${midiInfo.error}` : `MIDI ${midiInfo.file}（${midiInfo.tracks} 轨）`);
console.log(`输出目录 ${outDir}`);

// v1.38：抵消验证升级为**门禁**。历史上这条不变量被破坏过两次（v1.28 分轨丢声部、
// v1.37 母线增益没落进分轨），而工具只在末尾打一行 ✗、退出码仍是 0——所以没有任何
// 自动化拦住它。现在残差 > −80dBFS 就让命令失败，`npm run check:stems` 进 npm test。
if (nullDb != null && nullDb > -80) {
  console.error(`\n抵消失败：残差 ${nullDb.toFixed(1)}dBFS 高于 −80dBFS，分轨相加对不上整轨。`);
  process.exitCode = 1;
}
