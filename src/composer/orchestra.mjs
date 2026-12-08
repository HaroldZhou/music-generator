/**
 * 交响编曲器：按标准管弦乐配器法搭 24 小节。
 *
 * 配器逻辑（不是简单把和弦铺满）：
 *  - A 段弦乐先行：vln1 旋律 / vln2·vla 内声部 / vc 低音 / cb 低八度加倍；
 *  - B 段木管进入：fl 接旋律（与 vln1 换手）、ob 应答、cl·bsn 补和声；
 *  - C 段全奏：hn 中声部、tpt 加倍旋律、tbn·tuba 低音、timp 定音鼓根音、cym 段落重音。
 *
 * 声部间距按配器常识控制（上三声部密集、低音与次中音拉开八度以上），
 * 避免"低音区糊成一团"。
 */
import { SCALES, PROGRESSIONS, degreeToMidi, chordNotes, rng, clamp } from './theory.mjs';

const SECTIONS = [
  { name: 'A', bars: 8, woodwind: false, brass: false },
  { name: 'B', bars: 8, woodwind: true, brass: false },
  { name: 'C', bars: 8, woodwind: true, brass: true },
];

/**
 * @param {{keyMidi?:number, scale?:string, tempo?:number, seed?:number, progression?:string}} opt
 */
export function composeOrchestra(opt = {}) {
  const keyMidi = opt.keyMidi != null ? opt.keyMidi : 50;   // D3
  const scaleName = opt.scale || 'minor';
  const scale = SCALES[scaleName];
  const tempo = opt.tempo || 72;
  const seed = opt.seed || 11;
  const prog = PROGRESSIONS[opt.progression || 'epic'];
  const r = rng(seed);

  const beat = 60 / tempo;
  const bar = beat * 4;
  const notes = [];
  const add = (inst, midi, start, dur, vel, extra) => {
    notes.push({ inst, midi: Math.round(midi), start, dur, vel, ...(extra || {}) });
  };

  const totalBars = SECTIONS.reduce((s, x) => s + x.bars, 0);

  // 旋律动机：长音级进，适合弦乐连奏
  const motif = [];
  let deg = 7;
  for (let i = 0; i < 8; i++) {
    deg = clamp(deg + (r() < 0.7 ? (r() < 0.5 ? 1 : -1) : (r() < 0.5 ? 2 : -2)), 4, 12);
    motif.push({ deg, beats: r() < 0.35 ? 2 : (r() < 0.7 ? 1.5 : 1) });
  }

  let cursor = 0;
  for (const sec of SECTIONS) {
    for (let b = 0; b < sec.bars; b++) {
      const barIdx = cursor + b;
      const t0 = barIdx * bar;
      const c = prog[barIdx % prog.length];
      const root = degreeToMidi(keyMidi, scale, c.deg);        // 低音区根音
      const chord = chordNotes(root + 12, c.q, 0);             // 中音区和弦
      const isLast = b === sec.bars - 1;

      // ---------- 弦乐五部 ----------
      // vc：低音线（根音，末小节走五度到下一和弦）
      add('vc', root, t0, bar * 0.96, 0.6, { art: 'long' });
      if (b % 2 === 1) add('vc', root + 7, t0 + 2 * beat, bar * 0.4, 0.5, { art: 'long' });
      // cb：加倍低八度（只在 A/C 段，B 段让位给木管低音）
      if (!sec.woodwind || sec.brass) add('cb', root - 12, t0, bar * 0.96, 0.5, { art: 'long' });

      // vla：内声部（三音）
      add('vla', chord[1], t0, bar * 0.94, 0.44, { art: 'long' });
      // vln2：内声部（五音），与 vla 错开节奏避免同质
      add('vln2', chord[2], t0, bar * 0.7, 0.42, { art: 'long' });
      if (b % 2 === 0) add('vln2', chord[0] + 12, t0 + 2.5 * beat, bar * 0.3, 0.38, { art: 'long' });

      // vln1：旋律（动机循环，按小节取片段）
      let pos = 0;
      let mi = (b * 2) % motif.length;
      while (pos < 4) {
        const m = motif[mi % motif.length];
        const d = Math.min(m.beats, 4 - pos);
        // 强拍吸附和弦音
        let dd = m.deg;
        if (pos === 0 || pos === 2) {
          const target = [0, 2, 4];
          dd = target.reduce((a, x) => (Math.abs(x - dd) < Math.abs(a - dd) ? x : a), dd);
        }
        const midi = degreeToMidi(keyMidi + 24, scale, dd);
        add('vln1', midi, t0 + pos * beat, d * beat * 0.95, sec.brass ? 0.62 : 0.55, { art: 'long' });
        pos += d;
        mi++;
      }

      // ---------- 木管（B/C 段） ----------
      if (sec.woodwind) {
        // fl 与 vln1 齐奏高八度（音色加亮），ob 在后半小节应答
        const mel = notes.filter(n => n.inst === 'vln1' && n.start >= t0 && n.start < t0 + bar);
        // 长笛与 vln1 同度齐奏（音色加亮）；旋律太高时退回同度而不是整段消失
        for (const n of mel) {
          const fm = n.midi + 12 <= 96 ? n.midi + 12 : n.midi;
          add('fl', fm, n.start, n.dur, 0.4, { art: 'long' });
        }
        add('ob', chord[1] + 12, t0 + 2 * beat, beat * 1.8, 0.42, { art: 'long' });
        // cl/bsn 补和声（bsn 走低音，和 vc 错开音区）
        add('cl', chord[2] - 12, t0, bar * 0.9, 0.36, { art: 'long' });
        add('bsn', root + 12, t0, bar * 0.9, 0.4, { art: 'long' });
        if (isLast) {
          for (let k = 0; k < 3; k++) add('cl', chord[0], t0 + (2 + k * 0.5) * beat, beat * 0.35, 0.4, { art: 'short' });
        }
      }

      // ---------- 铜管（C 段） ----------
      if (sec.brass) {
        // hn：中声部长音，填满弦乐与铜管之间的空隙
        add('hn', chord[1], t0, bar * 0.95, 0.48, { art: 'long' });
        add('hn', chord[2], t0, bar * 0.95, 0.44, { art: 'long' });
        // tpt：加倍 vln1 旋律（弱一档，避免盖住弦乐）
        const mel = notes.filter(n => n.inst === 'vln1' && n.start >= t0 && n.start < t0 + bar);
        for (const n of mel) add('tpt', n.midi - 12, n.start, n.dur, 0.4, { art: 'long' });
        // picc：全奏段只在每小节最高的那个旋律音上加一层亮色，
        // 全程齐奏会盖过弦乐，配器上短笛是"点"不是"面"
        const mel2 = notes.filter(n => n.inst === 'vln1' && n.start >= t0 && n.start < t0 + bar);
        if (mel2.length) {
          const top = mel2.reduce((a, b) => (b.midi > a.midi ? b : a), mel2[0]);
          if (top.midi + 12 <= 108) add('picc', top.midi + 12, top.start, top.dur, 0.2, { art: 'long' });
        }
        // tbn/tuba：低音加厚
        add('tbn', root + 12, t0, bar * 0.95, 0.44, { art: 'long' });
        add('tuba', root - 12, t0, bar * 0.95, 0.46, { art: 'long' });
      }

      // ---------- 打击乐 ----------
      // timp：强拍根音（音域 D2–A3，超出就移八度）
      if (sec.brass || b % 4 === 0) {
        let t = root;
        while (t > 57) t -= 12;
        while (t < 38) t += 12;
        add('timp', t, t0, beat * 0.9, sec.brass ? 0.75 : 0.55, { art: 'hit' });
        if (isLast && sec.brass) {
          for (let k = 1; k < 6; k++) add('timp', t, t0 + k * beat * 0.25, 0.1, 0.5 + k * 0.05, { art: 'hit' });
        }
      }
      if (b === 0) add('cym', 60, t0, 1.2, sec.brass ? 0.6 : 0.4, { art: 'hit' });
      if (isLast && sec.brass) add('cym', 60, t0 + 2 * beat, 1.5, 0.55, { art: 'hit' });
      if (sec.woodwind && b % 2 === 1) add('tri', 60, t0 + 3.5 * beat, 0.4, 0.3, { art: 'hit' });
      // ---- 新采样接入：低音单簧管/中音长笛/马林巴/颤音琴/锣 ----
      if (sec.woodwind) {
        if (b % 2 === 0) add('bcl', root, t0, bar * 0.95, 0.32, { art: 'long' });
        add('afl', chord[0] + 24, t0 + 2 * beat, beat * 1.6, 0.28, { art: 'long' });
        if (b % 2 === 1) add('xyl', chord[2] + 24, t0 + 2.5 * beat, beat * 0.8, 0.2, { art: 'long' });
      }
      if (sec.brass) {
        add('vibes', chord[2] + 24, t0, beat * 1.2, 0.18, { art: 'hit' });
        for (let k = 0; k < 4; k++) add('marimba', chord[k % chord.length] + 12, t0 + k * beat * 0.5, beat * 0.4, 0.24, { art: 'long' });
        if (b === 0) add('gong', 48, t0, 1.5, 0.45, { art: 'hit' });
        if (b === 0) add('tubbell', chord[0] + 12, t0, bar * 0.9, 0.18, { art: 'long' });
        if (b === 0) add('crotales', chord[2] + 36, t0, beat * 1.2, 0.18, { art: 'hit' });
      }
    }
    cursor += sec.bars;
  }

  return {
    name: 'orchestra',
    mix: 'orch',
    tempo,
    keyMidi,
    scale: scaleName,
    bars: totalBars,
    duration: totalBars * bar + 3.5,
    notes,
  };
}
