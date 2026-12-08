import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { writeFileSync } from 'node:fs';
const lib = new SampleLibrary();
const notes = [];
const seq = [['bcl',48],['afl',67],['bfl',55],['btbn',36],['marimba',72],['vibes',72],['crotales',96],['gong',60],['egtr',52],['ebass',40]];
seq.forEach(([inst, midi], i) => {
  const t = 0.2 + i * 0.9;
  notes.push({ inst, midi, start: t, dur: inst==='gong'||inst==='crotales'?0.8:0.7, vel: 0.85, ...(inst==='gong'?{art:'hit'}:{}) });
  notes.push({ inst, midi, start: t, dur: 0.35, vel: 0.35, ...(inst==='gong'?{art:'hit'}:{}) });
});
const score = { mix: 'modern', duration: 10.5, sampleRate: 44100, notes };
const audio = renderScore(score, { library: lib });
writeFileSync('out/expansion_demo.wav', encodeWav16(audio));
console.log('expansion demo ok', audio.stats.peak.toFixed(3), audio.stats.instruments.join(','));
