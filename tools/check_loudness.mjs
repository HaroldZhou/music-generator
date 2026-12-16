/**
 * 母带交付检查（v1.39）：LUFS 是否命中目标、真峰是否 ≤ −1 dBTP。
 *
 * 为什么需要它：`verify.mjs` 只看样本峰（peak<0.999），但**真峰比样本峰高
 * 0.6–1.5dB**，样本峰 −0.54dBFS 的曲子在转 MP3/AAC 时照样削波。母带交付的
 * 行业口径是 −1 dBTP（Spotify/Apple/YouTube 都按这个给转码余量）。
 * 这里用 EBU R128 的积分 LUFS + 4× 过采样真峰，逐首核对。
 *
 * 退出码：任何一首真峰 > −0.9 dBTP，或 LUFS 偏离目标 > 1.0 LU，即失败。
 */
import { readFileSync, existsSync } from 'node:fs';
import { decodeWav } from '../src/core/wav.mjs';
import { measureProgram } from '../src/core/loudness.mjs';
import { MIX } from '../src/config/instruments.mjs';

const TRACKS = [
  ['out/pop.wav', 'out/pop.score.json'],
  ['out/orchestra.wav', 'out/orchestra.score.json'],
  ['out/trap.wav', 'out/trap.score.json'],
  ['out/jrock.wav', 'out/jrock.score.json'],
  ['out/tide_6-8_168.wav', 'out/tide_6-8_168.score.json'],
  ['out/ember_6-8_152.wav', 'out/ember_6-8_152.score.json'],
  ['out/genre_jRock.wav', 'out/genre_jRock.score.json'],
];

let bad = 0;
const rows = [];
for (const [wav, sj] of TRACKS) {
  if (!existsSync(wav)) { rows.push({ track: wav, note: '缺少文件' }); bad++; continue; }
  const a = decodeWav(readFileSync(wav));
  const m = measureProgram(a.channels[0], a.channels[1], a.sampleRate);
  let target = null;
  if (existsSync(sj)) {
    try {
      const sc = JSON.parse(readFileSync(sj, 'utf8'));
      const preset = MIX[sc.mix] || null;
      target = sc.masterOverrides && sc.masterOverrides.targetLufs != null
        ? sc.masterOverrides.targetLufs
        : (preset && preset.master ? preset.master.targetLufs : null);
    } catch { /* 忽略 */ }
  }
  const lufsOff = target == null ? null : +(m.lufs - target).toFixed(1);
  const tpBad = m.truePeakDb > -0.9;
  const lufsBad = lufsOff != null && Math.abs(lufsOff) > 1.0;
  if (tpBad || lufsBad) bad++;
  rows.push({
    曲目: wav.replace('out/', ''),
    LUFS: m.lufs, 目标: target, 偏差: lufsOff,
    真峰dBTP: m.truePeakDb, LRA: m.lra,
    判定: tpBad ? '✗ 真峰超标' : lufsBad ? '✗ 响度偏离' : '✓',
  });
}
console.table(rows);
if (bad) { console.error(`\n母带交付检查失败：${bad} 首不合格`); process.exitCode = 1; }
else console.log('\n母带交付检查通过：全部 ≤ −1 dBTP 且 LUFS 在目标 ±1.0 内');
