/**
 * 织体扩展演示：同一条 Am7 上，从「1 个持续音」逐级扩展到完整配器。
 * 8 小节 = 8 个阶段，便于 A/B 听辨。用法：node tools/make_texture_demo.mjs
 */
import { SampleLibrary } from '../src/core/sample-library.mjs';
import { renderScore } from '../src/core/renderer.mjs';
import { encodeWav16 } from '../src/core/wav.mjs';
import { writeFileSync } from 'node:fs';
const lib = new SampleLibrary();
const BPM = 84, beat = 60 / BPM, bar = beat * 4, bars = 8;
const notes = [];
const add = (inst, midi, start, dur, vel, pan, extra) => notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
const T = (i) => i * bar;
const A2 = 45, E3 = 52, A3 = 57, C4 = 60, E4 = 64, G4 = 67, A4 = 69, B4 = 71, C5 = 72, E5 = 76, G5 = 79;
// 1 单音
add('piano', A4, T(0), bar * 0.98, 0.5, -0.05);
// 2 八度
add('piano', A3, T(1), bar * 0.98, 0.48, -0.05); add('piano', A4, T(1), bar * 0.98, 0.46, -0.05);
// 3 三和弦
for (const m of [A3, C4, E4]) add('piano', m, T(2), bar * 0.98, 0.46, -0.05);
// 4 七/九和弦（加 7、9）
for (const m of [A3, C4, E4, G4, B4]) add('piano', m, T(3), bar * 0.98, 0.45, -0.05);
// 5 双手分工：左手根+五度，右手和弦
add('piano', A2, T(4), bar * 0.98, 0.45, -0.12); add('piano', E3, T(4), bar * 0.98, 0.38, -0.12);
for (const m of [A4, C5, E5, G5]) add('piano', m, T(4), bar * 0.98, 0.42, 0.06);
// 6 分解和弦/琶音
add('piano', A2, T(5), bar * 0.98, 0.42, -0.12);
const arp = [A4, C5, E5, G5, E5, C5, A4, C5];
arp.forEach((m, i) => add('piano', m, T(5) + i * beat * 0.5, beat * 0.55, 0.4, 0.02));
// 7 内声部移动 + 旋律 + 弦乐铺底
add('piano', A2, T(6), bar * 0.98, 0.4, -0.12);
[ [A3, 1], [G4, 0.5], [E4, 0.5], [C4, 1] ].forEach(([m, b], i, arr) => {
  let t = T(6); for (let k = 0; k < i; k++) t += arr[k][1] * beat;
  add('piano', m, t, b * beat * 0.95, 0.32, -0.02);
});
const mel7 = [[A4, 1], [C5, 1], [B4, 0.5], [A4, 1.5]];
{ let t = T(6); for (const [m, b] of mel7) { add('piano', m, t, b * beat * 0.95, 0.58, 0.08); t += b * beat; } }
for (const m of [A3, C4, E4]) add('strings', m + 12, T(6), bar * 0.98, 0.35, 0.18, { art: 'long' });
// 8 完整配器：贝斯/鼓/弦乐/竖琴/钟琴/钢琴旋律
add('bass', 33, T(7), bar * 0.95, 0.78, 0, { art: 'long', sub: false });
for (const m of [A3, C4, E4, G4]) add('strings', m + 12, T(7), bar * 0.97, 0.4, 0.18, { art: 'long' });
add('drums', 36, T(7), 0.12, 0.8, 0, { piece: 'kick' }); add('drums', 36, T(7) + 2 * beat, 0.12, 0.75, 0, { piece: 'kick' });
add('drums', 38, T(7) + beat, 0.1, 0.7, 0.04, { piece: 'snare' }); add('drums', 38, T(7) + 3 * beat, 0.1, 0.72, 0.04, { piece: 'snare' });
for (let k = 0; k < 8; k += 2) add('drums', 42, T(7) + k * beat * 0.5, 0.05, 0.28, 0.18, { piece: 'hat' });
arp.forEach((m, i) => add('harp', m + 12, T(7) + i * beat * 0.5, beat * 0.5, 0.28, 0.22));
const mel8 = [[A4, 1], [C5, 1], [B4, 0.5], [A4, 1.5]];
{ let t = T(7); for (const [m, b] of mel8) { add('piano', m, t, b * beat * 0.9, 0.6, 0.06); add('glock', m + 12, t, b * beat * 0.85, 0.2, 0.24); t += b * beat; } }
for (const m of [A3, C4, E4, G4]) add('piano', m, T(7), bar * 0.98, 0.38, -0.08);
const score = { mix: 'modern', duration: bars * bar + 2.5, sampleRate: 44100, notes };
const audio = renderScore(score, { library: lib });
writeFileSync('out/texture_demo.wav', encodeWav16(audio));
console.log('texture demo ok', audio.stats.peak.toFixed(3), audio.stats.instruments.join(','));
