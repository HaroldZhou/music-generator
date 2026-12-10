/**
 * 力度层电平一致性检查。
 *
 * 真实的多层采样应当满足：标称力度越高，录音电平越高，且各层之间大致等差。
 * 若某层实际电平远低于其标称力度，那么"力度 0.5 的一下"会比"力度 0.9 的一下"
 * 轻 20dB 以上 —— 演奏听起来就像鼓手忽轻忽重、完全不受控。
 */
import { SampleLibrary } from '../src/core/sample-library.mjs';

const lib = new SampleLibrary();
const banks = process.argv.slice(2);
const list = banks.length ? banks : ['kick', 'snare', 'hihat', 'tom', 'cymbal', 'tamb',
  'piano', 'vlnSus', 'egtr', 'ebass', 'flSus', 'guzheng'];

const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const peakOf = (d) => {
  let p = 0;
  const a = d.channels[0], b = d.channels[1] || a;
  for (let i = 0; i < d.length; i++) {
    const x = Math.max(Math.abs(a[i]), Math.abs(b[i]));
    if (x > p) p = x;
  }
  return p;
};

for (const id of list) {
  const bank = lib.banks[id];
  if (!bank) { console.log(id, 'no bank'); continue; }
  // 取一个根音，看它所有力度层
  const byRoot = new Map();
  for (const s of bank.samples) {
    if (!byRoot.has(s.midi)) byRoot.set(s.midi, []);
    byRoot.get(s.midi).push(s);
  }
  let best = null;
  for (const [midi, arr] of byRoot) if (!best || arr.length > best[1].length) best = [midi, arr];
  const [midi, arr] = best;
  const rows = arr.map((s) => ({ vel: s.vel, f: s.f })).sort((a, b) => a.vel - b.vel);
  // 同一 vel 可能有多个 RR，只取第一个
  const seen = new Set(); const uniq = [];
  for (const r of rows) if (!seen.has(r.vel)) { seen.add(r.vel); uniq.push(r); }
  const peaks = uniq.map((r) => {
    const d = lib.load(bank.dir, r.f);
    return d ? peakOf(d) : 0;
  });
  const mx = Math.max(...peaks);
  console.log(`\n${id}  (root midi ${midi}, ${uniq.length} 层)`);
  uniq.forEach((r, i) => {
    const p = peaks[i];
    const ideal = mx * Math.pow(r.vel / uniq[uniq.length - 1].vel, 1.6);
    console.log(`  vel=${r.vel.toFixed(2)}  peak=${p.toFixed(3)}  ${db(p).toFixed(1)}dB  ` +
      `相对最大 ${(db(p) - db(mx)).toFixed(1)}dB  应然 ${db(ideal).toFixed(1)}dB  ` +
      `偏差 ${(db(p) - db(ideal)).toFixed(1)}dB`);
  });
}
