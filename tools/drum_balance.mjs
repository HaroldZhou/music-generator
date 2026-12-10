/**
 * 套鼓平衡测量：按"每一下击打的有效能量"而不是整轨 RMS 来比。
 *
 * 为什么不能用整轨 RMS 比鼓：底鼓带一条 75ms 衰减的 55Hz 正弦 sub，
 * 军鼓是一记短促的噪声爆破。两者的 RMS 差异大半来自"尾巴长短"，
 * 跟听感上的"谁更响"不是一回事。取每次击打后 150ms 的能量，
 * 才是耳朵实际比较的那个量。
 */
import { readFileSync } from 'node:fs';
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';

const WIN = 0.15;
const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));

const file = process.argv[2] || 'out/jrock.score.json';
const score = JSON.parse(readFileSync(file, 'utf8'));
if (!(score.duration > 0)) {
  score.duration = score.notes.reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0) + 2.5;
}
const lib = new SampleLibrary();

/** 每次击打后 150ms 的能量中位数（dBFS RMS 等效） */
function hitEnergy(notes) {
  if (!notes.length) return null;
  const a = renderScore({ ...score, notes }, { library: lib, raw: true });
  const L = a.channels[0], R = a.channels[1] || a.channels[0];
  const sr = a.sampleRate;
  const w = Math.round(WIN * sr);
  const vals = [];
  for (const n of notes) {
    const s = Math.round(n.start * sr);
    let acc = 0, cnt = 0;
    for (let i = s; i < Math.min(L.length, s + w); i++) { acc += L[i] * L[i] + R[i] * R[i]; cnt++; }
    if (cnt > 0) vals.push(Math.sqrt(acc / (cnt * 2)));
  }
  vals.sort((x, y) => x - y);
  return vals[Math.floor(vals.length / 2)];
}

const pieces = [...new Set(score.notes.filter((n) => n.piece).map((n) => n.piece))];
const rows = pieces.map((p) => {
  const notes = score.notes.filter((n) => n.piece === p);
  return { piece: p, n: notes.length, e: hitEnergy(notes) };
}).filter((r) => r.e > 0);

// 旋律声部作为参照：每一下的平均能量
const melodic = score.notes.filter((n) => !n.piece);
const melE = hitEnergy(melodic);

const top = Math.max(...rows.map((r) => r.e));
console.log(`\n${score.name || file}  每一下击打 150ms 能量中位数\n`);
console.log('件'.padEnd(9) + '音数'.padStart(6) + '每击 dB'.padStart(10) + '相对底鼓'.padStart(10) + '  占总量');
for (const r of rows.sort((a, b) => b.e - a.e)) {
  const share = (r.e * r.e * r.n) / rows.reduce((a, x) => a + x.e * x.e * x.n, 0) * 100;
  console.log(r.piece.padEnd(9) + String(r.n).padStart(6) + db(r.e).toFixed(1).padStart(10) +
    (db(r.e) - db(top)).toFixed(1).padStart(10) + '  ' + share.toFixed(1) + '%');
}
console.log(`\n旋律声部每音平均 ${db(melE).toFixed(1)} dB（相对底鼓 ${(db(melE) - db(top)).toFixed(1)} dB）`);
