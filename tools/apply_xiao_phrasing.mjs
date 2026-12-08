import { readFileSync, writeFileSync } from 'node:fs';
const score = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const xs = score.notes.filter(n => n.inst === 'xiao').sort((a,b) => a.start - b.start);
const phrases = []; let cur = [];
for (const n of xs) { if (cur.length && n.start - (cur[cur.length-1].start + cur[cur.length-1].dur) > 0.12) { phrases.push(cur); cur = []; } cur.push(n); }
if (cur.length) phrases.push(cur);
let marked = 0;
for (const ph of phrases) {
  for (let i = 0; i < ph.length; i++) {
    const n = ph[i]; const last = i === ph.length - 1;
    n.legato = i > 0 && !last;
    n.attackSkip = i === 0 ? 0 : 0.018;
    n.release = last ? 0.25 : 0.015;
    if (n.dur >= 0.7) { n.vibDepth = 14; n.vibRate = 5; n.vibDelay = 0.2; }
    if (i > 0) { const p = ph[i-1]; const d = n.midi - p.midi; if (Math.abs(d) >= 2) { n.glideFrom = d > 0 ? -45 : 45; n.glideTime = 0.08; } }
    marked++;
  }
}
writeFileSync(process.argv[3], JSON.stringify(score));
console.log(JSON.stringify({ phrases: phrases.length, marked }));