import { readFileSync } from 'node:fs';
import { INSTRUMENTS } from '../src/config/instruments.mjs';
const file = process.argv[2];
const score = JSON.parse(readFileSync(file, 'utf8'));
const MONO = new Set(['xiao','suona','erhu','ebass','eight08','fl','ob','cl','bsn','tpt','hn','tbn','tuba','picc','afl','bfl','bcl','btbn','vln1','vln2','vla','vc','cb','svln']);
const BREATH = new Set(['xiao','suona','erhu','fl','ob','cl','bsn','tpt','hn','tbn','tuba','picc','afl','bfl','bcl','btbn']);
const issues = [];
for (const n of score.notes) {
  const d = INSTRUMENTS[n.inst];
  if (!d) { issues.push({ type: 'unknown', inst: n.inst }); continue; }
  if (d.kind === 'drumkit') continue;
  if (Array.isArray(d.range) && (n.midi < d.range[0] || n.midi > d.range[1])) issues.push({ type: 'range', inst: n.inst, midi: n.midi, range: d.range, start: n.start });
  if (n.art && d.articulations && !d.articulations[n.art]) issues.push({ type: 'articulation', inst: n.inst, art: n.art, start: n.start });
}
// monophonic overlaps
for (const inst of MONO) {
  const ns = score.notes.filter(n => n.inst === inst).sort((a,b) => a.start - b.start);
  for (let i = 1; i < ns.length; i++) {
    if (ns[i].start < ns[i-1].start + ns[i-1].dur - 0.02) issues.push({ type: 'overlap', inst, at: +ns[i].start.toFixed(2) });
  }
}
// breath/phrase length (continuous sounding > 8s)
for (const inst of BREATH) {
  const ns = score.notes.filter(n => n.inst === inst).sort((a,b) => a.start - b.start);
  let s = null, e = null;
  for (const n of ns) {
    if (s == null) { s = n.start; e = n.start + n.dur; continue; }
    if (n.start - e < 0.08) e = Math.max(e, n.start + n.dur);
    else { if (e - s > 8) issues.push({ type: 'phrase', inst, start: +s.toFixed(1), len: +(e-s).toFixed(1) }); s = n.start; e = n.start + n.dur; }
  }
  if (s != null && e - s > 8) issues.push({ type: 'phrase', inst, start: +s.toFixed(1), len: +(e-s).toFixed(1) });
}
const by = {}; const byInst = {}; for (const i of issues) { by[i.type] = (by[i.type]||0)+1; const k = (i.inst||'?') + ':' + i.type; byInst[k] = (byInst[k]||0)+1; }
console.log(JSON.stringify({ file, total: score.notes.length, issues: issues.length, byType: by, byInst, first: issues.slice(0, 10) }, null, 1));
process.exit(issues.length ? 1 : 0);