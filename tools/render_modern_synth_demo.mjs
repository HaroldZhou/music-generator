import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { writeFileSync } from 'node:fs';
const lib = new SampleLibrary();
const notes = [
  { inst: 'eight08', midi: 40, start: 0.2, dur: 1.2, vel: 0.9 },
  { inst: 'eight08', midi: 40, start: 2.0, dur: 0.8, vel: 0.7 },
  { inst: 'super', midi: 69, start: 3.5, dur: 1.0, vel: 0.8 },
  { inst: 'riser', midi: 60, start: 5.0, dur: 2.0, vel: 0.8 },
  { inst: 'impact', midi: 60, start: 7.2, dur: 1.2, vel: 0.9 },
  { inst: 'braam', midi: 48, start: 8.6, dur: 1.6, vel: 0.9 },
];
const audio = renderScore({ mix: 'modern', duration: 10.5, notes }, { library: lib });
writeFileSync('out/modern_synth_demo.wav', encodeWav16(audio));
console.log(JSON.stringify({ instruments: audio.stats.instruments, peak: +audio.stats.peak.toFixed(3) }));
