/**
 * 流行编曲器 v2：按角色分工与段落进出设计，接入 IOWA/VCSL/Karoryfer 新采样。
 * 段落：Intro–Verse–Pre–Chorus–Inter–Verse2–Chorus2–Outro（46 小节）。
 * 无合成器；主旋律钢琴，电吉他/电贝斯/马林巴/中音长笛/低音单簧管/颤音琴/钟琴/竖琴分层。
 */
import { SCALES, PROGRESSIONS, degreeToMidi, chordNotes, rng, clamp } from './theory.mjs';

const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'A', role: 'intro' },
  { name: 'verse1', bars: 8, prog: 'A', role: 'verse' },
  { name: 'pre1', bars: 4, prog: 'A', role: 'pre' },
  { name: 'chorus1', bars: 8, prog: 'B', role: 'chorus' },
  { name: 'inter', bars: 2, prog: 'B', role: 'inter' },
  { name: 'verse2', bars: 8, prog: 'A', role: 'verse2' },
  { name: 'chorus2', bars: 8, prog: 'B', role: 'chorus2' },
  { name: 'outro', bars: 4, prog: 'A', role: 'outro' },
];
const PROG = {
  A: [{ deg: 0, q: 'min7' }, { deg: 5, q: 'maj7' }, { deg: 2, q: 'maj' }, { deg: 6, q: 'maj' }],
  B: [{ deg: 5, q: 'maj7' }, { deg: 6, q: 'maj' }, { deg: 0, q: 'min7' }, { deg: 4, q: 'min' }],
};
const MOTIF_A = [{ d: 4, b: 1 }, { d: 5, b: 0.5 }, { d: 4, b: 0.5 }, { d: 2, b: 1 }, { d: 0, b: 1 }];
const MOTIF_B = [{ d: 7, b: 1 }, { d: 9, b: 0.5 }, { d: 8, b: 0.5 }, { d: 7, b: 1 }, { d: 6, b: 1 }];
const MOTIF_C = [{ d: 5, b: 1 }, { d: 7, b: 1 }, { d: 6, b: 1 }, { d: 4, b: 1 }];

export function composePop(opt = {}) {
  const keyMidi = opt.keyMidi != null ? opt.keyMidi : 57;
  const scaleName = opt.scale || 'minor';
  const scale = SCALES[scaleName];
  const tempo = opt.tempo || 96;
  const seed = opt.seed || 7;
  const r = rng(seed);
  const beat = 60 / tempo, bar = beat * 4;
  const notes = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => { if (midi >= 0 && midi <= 127) notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {})); };

  function melody(sec, barIdx, t0, root, q, kind) {
    const isB = sec.role === 'chorus' || sec.role === 'chorus2';
    const motif = kind === 'counter' ? MOTIF_C : (isB ? MOTIF_B : MOTIF_A);
    const base = kind === 'counter' ? keyMidi + 24 : keyMidi + 12;
    const oct = kind === 'counter' ? 24 : 12;
    const inst = kind === 'counter' ? 'afl' : 'piano';
    let pos = 0, mi = (barIdx * 2) % motif.length;
    while (pos < 4) {
      const m = motif[mi % motif.length]; const d = Math.min(m.b, 4 - pos);
      let midi = degreeToMidi(base, scale, m.d);
      if (pos === 0 || pos === 2) { const tones = chordNotes(root, q, oct); midi = tones.reduce((a, c) => Math.abs(c - midi) < Math.abs(a - midi) ? c : a, midi); }
      add(inst, midi, t0 + pos * beat, d * beat * 0.92, kind === 'counter' ? 0.38 : (isB ? 0.58 : 0.52), kind === 'counter' ? -0.12 : 0.04, { art: 'long' });
      if (kind !== 'counter' && sec.role === 'chorus2') add('glock', midi + 12, t0 + pos * beat, d * beat * 0.85, 0.14, 0.24);
      pos += d; mi++;
    }
  }

  let cursor = 0; const sections = [];
  for (const sec of SECTIONS) {
    const startBar = cursor, startNotes = notes.length;
    for (let b = 0; b < sec.bars; b++) {
      const barIdx = cursor + b, t0 = barIdx * bar;
      const prog = PROG[sec.prog]; const c = prog[barIdx % prog.length];
      const root = degreeToMidi(keyMidi, scale, c.deg);
      const chord = chordNotes(root, c.q);
      const role = sec.role;
      const chorus = role === 'chorus' || role === 'chorus2';
      const verse = role === 'verse' || role === 'verse2';
      // 钢琴：和声织体
      if (role === 'intro' || role === 'inter' || role === 'outro') {
        const seq = [0, 1, 2, 1, 0, 2, 1, 2];
        for (let k = 0; k < 8; k++) add('piano', chord[seq[k] % 3] + (k >= 4 ? 12 : 0), t0 + k * beat * 0.5, beat * 1.3, 0.36, -0.12);
      } else if (verse) {
        const seq = [0, 1, 2, 1];
        for (let k = 0; k < 4; k++) add('piano', chord[seq[k]], t0 + k * beat, beat * 0.9, 0.42, -0.12);
      } else {
        for (const m of chord) add('piano', m, t0, bar * 0.94, 0.48, -0.12);
        if (chorus && b % 2 === 1) for (const m of chord) add('piano', m, t0 + 2 * beat, bar * 0.4, 0.4, -0.12);
      }
      // 竖琴：intro/verse/inter/outro
      if (role === 'intro' || role === 'inter' || role === 'outro') { for (let k = 0; k < 4; k++) add('harp', chord[[0,1,2,1][k]] + 12, t0 + k * beat, beat * 0.9, 0.24, 0.2); }
      if (verse) { for (let k = 0; k < 4; k++) add('harp', chord[[2,1,0,1][k]] - 12, t0 + (k + 0.5) * beat, beat * 0.45, 0.2, 0.2); }
      // 木吉他：verse 切分
      if (verse) { for (let k = 0; k < 4; k++) add('guitar', chord[[0,1,2,1][k]] + 12, t0 + (k + 0.5) * beat, beat * 0.5, 0.34, -0.28, { art: 'short' }); }
      // 电钢：verse/pre 中频垫
      if (role === 'verse' || role === 'pre') { for (const m of chord) add('epiano', m, t0, bar * 0.96, 0.24, 0.04); }
      // 弦乐：pre/chorus/verse2/outro
      if (role === 'pre' || chorus || role === 'verse2' || role === 'outro') {
        const st = chorus ? t0 + 0.04 * beat : t0;
        for (const m of chord) add('strings', m + 12, st, bar * 0.97, chorus ? 0.4 : 0.3, 0.18, { art: 'long' });
      }
      // 电吉他：副歌强力和弦 stab
      if (chorus) { for (const bt of [0, 1.5, 2.5]) { add('egtr', root - 12, t0 + (bt + 0.06) * beat, beat * 0.4, 0.5, -0.34, { art: 'short' }); add('egtr', root - 5, t0 + (bt + 0.06) * beat, beat * 0.4, 0.44, -0.34, { art: 'short' }); } }
      // 低音：verse 用 cbPizz，pre/副歌用 ebass
      if (verse) add('bass', root - 24, t0, bar * 0.94, 0.74, 0, { art: 'long', sub: false });
      if (role === 'pre' || chorus) {
        add('ebass', root - 24, t0, bar * 0.94, 0.76, 0, { art: 'long' });
        if (chorus) { add('ebass', root - 24, t0 + 1.5 * beat, beat * 0.4, 0.5, 0, { art: 'short' }); add('ebass', root - 17, t0 + 2.5 * beat, beat * 0.4, 0.55, 0, { art: 'short' }); add('ebass', root - 12, t0 + 3.5 * beat, beat * 0.4, 0.5, 0, { art: 'short' }); }
      }
      // 鼓
      if (verse || role === 'pre' || chorus) {
        const full = chorus || role === 'pre';
        add('drums', 36, t0, 0.12, full ? 0.85 : 0.58, 0, { piece: 'kick' });
        add('drums', 36, t0 + 2 * beat, 0.12, full ? 0.8 : 0.5, 0, { piece: 'kick' });
        if (full) { add('drums', 38, t0 + beat, 0.1, 0.7, 0.04, { piece: 'snare' }); add('drums', 38, t0 + 3 * beat, 0.1, 0.72, 0.04, { piece: 'snare' }); }
        for (let k = 0; k < 8; k += 2) add('drums', 42, t0 + k * beat * 0.5, 0.05, full ? 0.28 : 0.2, 0.18, { piece: 'hat' });
        if (chorus && b === 0) add('drums', 49, t0, 0.45, 0.5, -0.3, { piece: 'crash' });
      }
      // 旋律：pre/chorus/verse2
      if (role === 'pre' || chorus || role === 'verse2') melody(sec, barIdx, t0, root, c.q, 'lead');
      // 中音长笛：chorus2 对位
      if (role === 'chorus2') melody(sec, barIdx, t0, root, c.q, 'counter');
      // 马林巴：副歌琶音
      if (chorus) { const arp = [0,1,2,3,2,1]; for (let k = 0; k < arp.length; k++) add('marimba', chord[arp[k] % chord.length] + 12, t0 + k * beat * 0.5, beat * 0.35, 0.24, 0.12); }
      // 钟琴：副歌点描
      if (chorus && b % 2 === 1) add('glock', chord[2] + 24, t0, beat * 1.2, 0.16, 0.24);
      // 颤音琴：chorus2 高音
      if (role === 'chorus2' && b % 2 === 0) add('vibes', chord[2] + 24, t0, beat * 1.2, 0.18, 0.24);
      // 低音单簧管：inter 独奏
      if (role === 'inter') { for (let k = 0; k < 4; k++) add('bcl', chord[[0,2,1,0][k]], t0 + k * beat, beat * 0.9, 0.36, 0.06, { art: 'long' }); }
      // 打击色彩
      if (chorus) for (let k = 0; k < 4; k++) add('perc', 60, t0 + (k + 0.5) * beat, 0.08, 0.18, 0.3, { art: 'hit' });
      // 过门
      if (b === sec.bars - 1 && (role === 'pre' || chorus)) for (let k = 0; k < 3; k++) add('drums', 47, t0 + (3 + k * 0.33) * beat, 0.08, 0.45 + k * 0.08, 0.22, { piece: 'tomHigh' });
    }
    sections.push({ name: sec.name, bars: sec.bars, startBar, notes: notes.length - startNotes });
    cursor += sec.bars;
  }
  return {
    name: 'pop', mix: 'modern', tempo, keyMidi, scale: scaleName,
    bars: cursor, duration: cursor * bar + 2.5, sections, notes,
  };
}
