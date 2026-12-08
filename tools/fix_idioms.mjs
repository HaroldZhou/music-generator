import { readFileSync, writeFileSync } from 'node:fs';
import { INSTRUMENTS } from '../src/config/instruments.mjs';
const score = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const MONO = new Set(['xiao','suona','erhu','ebass','eight08','fl','ob','cl','bsn','tpt','hn','tbn','tuba','picc','afl','bfl','bcl','btbn','vln1','vln2','vla','vc','cb','svln']);
const BREATH = new Set(['xiao','suona','erhu','fl','ob','cl','bsn','tpt','hn','tbn','tuba','picc','afl','bfl','bcl','btbn']);
const notes = score.notes; let fixed = { range: 0, art: 0, overlap: 0, breath: 0 };
for (const n of notes) {
  const d = INSTRUMENTS[n.inst]; if (!d || d.kind === 'drumkit') continue;
  if (Array.isArray(d.range)) { const o = n.midi; while (n.midi < d.range[0]) n.midi += 12; while (n.midi > d.range[1]) n.midi -= 12; if (n.midi !== o) fixed.range++; }
  if (n.art && d.articulations && !d.articulations[n.art]) { delete n.art; fixed.art++; }
}
const drop = new Set();
for (const inst of MONO) {
  const ns = notes.filter(n => n.inst === inst).sort((a,b) => a.start - b.start);
  const groups = new Map();
  for (const n of ns) { const k = Math.round(n.start * 40); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); }
  for (const g of groups.values()) { if (g.length > 1) { g.sort((a,b) => b.vel - a.vel || b.midi - a.midi); for (let i = 1; i < g.length; i++) drop.add(g[i]); fixed.overlap++; } }
  for (let i = 1; i < ns.length; i++) { const prev = ns[i-1], cur = ns[i]; if (cur.start < prev.start + prev.dur - 0.02) { prev.dur = Math.max(0.05, cur.start - prev.start - 0.02); fixed.overlap++; } }
}
score.notes = notes.filter(n => !drop.has(n));
for (const inst of BREATH) {
  const ns = notes.filter(n => n.inst === inst && !drop.has(n)).sort((a,b) => a.start - b.start);
  let s = null, e = null, chain = [];
  const flush = () => { if (s != null && e - s > 8) { let t0 = chain[0].start; for (const n of chain) { if (n.start - t0 > 6.5) { drop.add(n); fixed.breath++; t0 = n.start; } } } };
  for (const n of ns) { if (s == null) { s = n.start; e = n.start + n.dur; chain = [n]; continue; } if (n.start - e < 0.08) { e = Math.max(e, n.start + n.dur); chain.push(n); } else { flush(); s = n.start; e = n.start + n.dur; chain = [n]; } }
  flush();
}
score.notes = notes.filter(n => !drop.has(n));
score.duration = score.duration || (Math.max(...notes.map(n => n.start + n.dur)) + 2.5);
writeFileSync(process.argv[3], JSON.stringify(score));
console.log(JSON.stringify(fixed));