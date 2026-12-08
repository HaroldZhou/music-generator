import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { writeFileSync } from 'node:fs';
const lib = new SampleLibrary();
const notes = [];
const seq = [['bcl', 48], ['afl', 67], ['bfl', 55], ['marimba', 72], ['btbn', 36]];
seq.forEach(([inst, midi], i) => {
  notes.push({ inst, midi, start: 0.2 + i * 1.1, dur: 1.0, vel: 0.8 });
  notes.push({ inst, midi: midi + 4, start: 0.2 + i * 1.1 + 0.45, dur: 0.5, vel: 0.55 });
});
for (const [inst, midi] of seq) notes.push({ inst, midi, start: 6.0, dur: 2.4, vel: 0.9 });
const score = { mix: 'modern', duration: 9.0, sampleRate: 44100, notes };
const audio = renderScore(score, { library: lib });
writeFileSync('out/iowa_demo.wav', encodeWav16(audio));
console.log('iowa demo ok', audio.stats.peak.toFixed(3), audio.stats.instruments.join(','));
