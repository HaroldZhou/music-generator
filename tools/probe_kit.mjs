/**
 * 套鼓采样体检：量每件鼓在「起音窗」与「全段」的响度差。
 *
 * 为什么要分两个窗口：鼓是瞬态乐器，听感响度由起音后 100–150ms 决定，
 * 而全段 RMS 会被采样尾部（往往是静音或房间底噪）稀释。
 * 两者差得多，说明采样长度与实际发声长度不符。
 */
import { SampleLibrary } from '../src/core/sample-library.mjs';

const lib = new SampleLibrary();
const pieces = [
  ['kick', 'kick', null], ['snare', 'snare', 'HitSN'], ['hat', 'hihat', 'closed'],
  ['tomLow', 'tom', null], ['tomMid', 'tom', null], ['tomHigh', 'tom', null],
  ['crash', 'cymbal', null], ['ride', 'cymbal', 'bell'], ['perc', 'tamb', null],
];
const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));

console.log('piece'.padEnd(9) + 'dur'.padStart(6) + 'peak'.padStart(8) +
  'atkRMS'.padStart(9) + 'fullRMS'.padStart(9) + 'atkCrest'.padStart(10) + '  energy>0.1s');
for (const [name, bank, variant] of pieces) {
  const h = lib.pickHit(bank, 1.0, variant);
  if (!h) { console.log(name, 'MISSING'); continue; }
  const d = h.data, sr = d.sampleRate, ch0 = d.channels[0], ch1 = d.channels[1] || ch0;
  const n = d.length;
  let pk = 0;
  for (let i = 0; i < n; i++) { const a = Math.max(Math.abs(ch0[i]), Math.abs(ch1[i])); if (a > pk) pk = a; }
  const w = Math.min(n, Math.round(0.15 * sr));
  let s = 0;
  for (let i = 0; i < w; i++) s += ch0[i] * ch0[i] + ch1[i] * ch1[i];
  const atk = Math.sqrt(s / (w * 2));
  let s2 = 0;
  for (let i = 0; i < n; i++) s2 += ch0[i] * ch0[i] + ch1[i] * ch1[i];
  const full = Math.sqrt(s2 / (n * 2));
  // 0.1s 之后的能量占比 —— 判断"播完 3 秒"里有多少是有效声音
  const cut = Math.round(0.1 * sr);
  let tail = 0;
  for (let i = cut; i < n; i++) tail += ch0[i] * ch0[i] + ch1[i] * ch1[i];
  const tailPct = s2 > 0 ? (tail / s2) * 100 : 0;
  console.log(name.padEnd(9) + (n / sr).toFixed(2).padStart(6) + pk.toFixed(3).padStart(8) +
    db(atk).toFixed(1).padStart(9) + db(full).toFixed(1).padStart(9) +
    (db(pk) - db(atk)).toFixed(1).padStart(10) + '   ' + tailPct.toFixed(1) + '%');
}
