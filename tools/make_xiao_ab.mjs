import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { writeFileSync } from 'node:fs';
const lib = new SampleLibrary();
const notes = [];
const PHRASES = [
  [[62,1.0,0.55],[65,0.7,0.62],[67,0.7,0.68],[69,1.4,0.85]],
  [[69,0.6,0.80],[67,0.6,0.72],[65,0.6,0.64],[62,1.6,0.55]],
  [[65,0.7,0.60],[67,0.7,0.68],[69,0.7,0.78],[72,1.6,0.90]],
  [[69,0.6,0.80],[67,0.6,0.70],[65,0.6,0.60],[62,2.0,0.50]],
];
// novice: each note attacked separately, gaps, flat dynamics
let t = 0.0;
for (const ph of PHRASES) { for (const [m,d,v] of ph) { notes.push({ inst:'xiao', midi:m, start:t, dur:d, vel:0.7, pan:-0.1, release:0.03 }); t += d + 0.06; } t += 0.6; }
// skilled: continuous air, attack skip on internal notes, phrase arch, vibrato, slur glide
let s = 16.0;
for (const ph of PHRASES) {
  for (let i = 0; i < ph.length; i++) {
    const [m,d,v] = ph[i]; const last = i === ph.length - 1;
    const prev = i > 0 ? ph[i-1][0] : null;
    const up = prev != null && m > prev;
    notes.push({ inst:'xiao', midi:m, start:s, dur:d, vel:v, pan:-0.1,
      legato: !last && i > 0, attackSkip: i === 0 ? 0 : 0.02,
      release: last ? 0.3 : 0.015,
      vibDepth: d >= 0.9 ? 18 : 0, vibRate: 5, vibDelay: 0.2,
      glideFrom: prev != null && !last ? (up ? -60 : 60) : 0, glideTime: 0.07,
    });
    s += d;
  }
  s += 0.5;
}
const audio = renderScore({ mix: 'modern', duration: 32, notes }, { library: lib });
writeFileSync('out/xiao_ab.wav', encodeWav16(audio));
console.log(JSON.stringify({ notes: notes.length, instruments: audio.stats.instruments, peak: +audio.stats.peak.toFixed(3) }));