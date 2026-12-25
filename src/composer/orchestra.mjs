/**
 * 交响编曲器 v2：动机发展的旋律 + 配器递进 + 真实力度弧线。
 *
 * v1 的问题有两个：
 *  1. 旋律是动机按小节序号循环（和流行曲同一个毛病），没有句法；
 *  2. 全曲力度几乎恒定（A 0.55 / C 0.62），所以 crest 只有 12dB —— 真正的管弦乐
 *     靠 pp→ff 的落差撑起动态，没有落差就只是"24 小节一直在响"。
 *
 * v2 的配器逻辑不变（A 弦乐 / B 加木管 / C 全奏），但：
 *  - 旋律交给 melody.mjs，4 小节一句做模进/倒影；
 *  - 力度沿全曲做 0.40→0.80 的渐强，句内再叠一层 hairpin；
 *  - A 段抽掉低音加倍与内声部叠层，让弱奏真的弱，C 段才显得强。
 */
import { SCALES, PROGRESSIONS, degreeToMidi, chordNotes, colorChord, meterSpec, rng, clamp } from './theory.mjs';
import { MOTIFS, realizePhrase } from './melody.mjs';

const SECTIONS = [
  { name: 'A', bars: 8, woodwind: false, brass: false, dyn: [0.32, 0.46] },
  { name: 'B', bars: 8, woodwind: true, brass: false, dyn: [0.46, 0.64] },
  { name: 'C', bars: 8, woodwind: true, brass: true, dyn: [0.68, 0.96] },
];

export function composeOrchestra(opt = {}) {
  const keyMidi = opt.keyMidi != null ? opt.keyMidi : 50;
  const scaleName = opt.scale || 'minor';
  const scale = SCALES[scaleName];
  const tempo = opt.tempo || 72;
  const meter = opt.meter || '4/4';
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  const seed = opt.seed || 11;
  const prog = PROGRESSIONS[opt.progression || 'epic'];
  const r = rng(seed);

  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const notes = [];
  const add = (inst, midi, start, dur, vel, extra) => {
    if (midi < 0 || midi > 127) return;
    notes.push({ inst, midi: Math.round(midi), start, dur, vel, ...(extra || {}) });
  };

  const totalBars = SECTIONS.reduce((s, x) => s + x.bars, 0);

  // 小节网格：每小节的起始时间与和弦
  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    for (let b = 0; b < sec.bars; b++) {
      const barIdx = cursor + b;
      const c = prog[barIdx % prog.length];
      grid.push({
        sec, b, barIdx, t0: barIdx * bar,
        deg: c.deg,
        root: degreeToMidi(keyMidi, scale, c.deg),
        q: c.q,
        isLast: b === sec.bars - 1,
      });
    }
    cursor += sec.bars;
  }

  /* ── 段落终止式（M05） ──
   *
   * `epic` 走向是 i-III-VI-v 四个和弦循环，8 小节一段 → 每段最后一小节都落在
   * prog[7 % 4] = prog[3] = v。于是三个段落全收在同一个和弦上，
   * `analyze_harmony` 报"终止式只有 1 种，段落之间没有句读"。
   *
   * 三个段落的功能本来就不同，终止式也该不同：
   *   A（弦乐陈述）→ VI：悬着，话没说完
   *   B（加木管）  → V ：半终止，把听众推进 C
   *   C（全奏）    → V → i：正格终止，全曲落地
   * 注意小调的 V 必须用**大三和弦**（借和声小调的导音），小三和弦的 v 是"软属"，收不住。
   */
  const secStartBar = new Map();
  {
    let acc = 0;
    for (const sec of SECTIONS) { secStartBar.set(sec.name, acc); acc += sec.bars; }
  }
  const setChord = (g, deg, q) => { g.deg = deg; g.q = q; g.root = degreeToMidi(keyMidi, scale, deg); };
  for (const sec of SECTIONS) {
    const s0 = secStartBar.get(sec.name);
    const last = grid[s0 + sec.bars - 1];
    if (!last) continue;
    // A 收在 III（关系大调）：悬着不落地，和 B 的半终止、C 的正格终止形成三级递进。
    // 原来想用 VI，但 A 的第 7 小节本来就是 VI，连着两个 VI。
    if (sec.name === 'A') setChord(last, 3, 'maj');
    else if (sec.name === 'B') setChord(last, 4, 'maj');
    else if (sec.name === 'C') {
      setChord(grid[s0 + sec.bars - 2], 4, 'maj');
      setChord(last, 0, 'min');
    }
  }

  /* ── 和声色彩（M04） ── */
  for (const g of grid) {
    g.q = colorChord({ deg: g.deg, q: g.q, root: g.root }, {
      barInSec: g.b, role: g.sec.name === 'C' ? 'chorus' : 'verse',
      nextDeg: null, isLast: g.b === g.sec.bars - 1,
        scale: scaleName,
    }).q;
  }

  // ── 旋律：4 小节一句，长音为主（弦乐连奏的表现力在长音上） ──
  let phraseNo = 0;
  for (let p = 0; p * 4 < totalBars; p++) {
    const slice = grid.slice(p * 4, p * 4 + 4);
    if (!slice.length) break;
    const line = realizePhrase({
      motif: MOTIFS.answer,
      scale, keyMidi, register: 24,
      bars: slice.length, beat, barBeats, beatGroup: spec.beatGroup, compound: spec.compound,
      startTime: slice[0].t0,
      chords: slice.map(g => ({ root: g.root, q: g.q })),
      velBase: 0.52, breath: 0.75, r,
      phraseIndex: phraseNo, isChorus: p >= 3,
      plan: p >= 3 ? ['identity', 'up2'] : ['identity', 'identity'],
    });
    for (const n of line) add('vln1', n.midi, n.start, n.dur * 1.02, n.vel, { art: 'long' });
    phraseNo++;
  }

  // ── 伴奏层 ──
  for (const g of grid) {
    const { sec, b, t0, root, q, isLast } = g;
    const chord = chordNotes(root + 12, q, 0);
    const thin = !sec.woodwind && !sec.brass;   // A 段：薄

    // 低音
    add('vc', root, t0, bar * 0.96, thin ? 0.44 : 0.6, { art: 'long' });
    if (b % 2 === 1 && barBeats >= 3) add('vc', root + 7, t0 + (barBeats / 2) * beat, bar * 0.4, thin ? 0.36 : 0.5, { art: 'long' });
    if (!thin) add('cb', root - 12, t0, bar * 0.96, 0.5, { art: 'long' });

    // 内声部：A 段只留 vla，B/C 再加 vln2
    add('vla', chord[1], t0, bar * 0.44, thin ? 0.34 : 0.42, { art: 'long' });
    if (barBeats >= 3) add('vla', chord[2], t0 + (barBeats / 2) * beat, bar * 0.44, thin ? 0.3 : 0.38, { art: 'long' });
    if (!thin) {
      add('vln2', chord[2] + 12, t0, bar * 0.7, 0.4, { art: 'long' });
      if (b % 2 === 0 && 2.5 < barBeats - 1e-9) add('vln2', chord[0] + 24, t0 + 2.5 * beat, bar * 0.3, 0.36, { art: 'long' });
    }

    // 木管：长笛与 vln1 齐奏（音色加亮），ob 应答，cl/bsn 补和声
    if (sec.woodwind) {
      const mel = notes.filter(n => n.inst === 'vln1' && n.start >= t0 - 1e-6 && n.start < t0 + bar - 1e-6);
      for (const n of mel) {
        const fm = n.midi + 12 <= 96 ? n.midi + 12 : n.midi;
        add('fl', fm, n.start, n.dur, 0.4, { art: 'long' });
      }
      if (b % 2 === 1 && barBeats >= 1.5) add('ob', chord[1] + 12, t0 + (barBeats - 1) * beat, beat * 0.8, 0.36, { art: 'long' });
      for (const bt of [1.5, 3.5]) if (bt < barBeats - 1e-9) add('cl', chord[2] - 12, t0 + bt * beat, beat * 0.38, 0.28, { art: 'short' });
      if (b % 2 === 0) add('bsn', root + 12, t0, bar * 0.92, 0.36, { art: 'long' });
      if (isLast) for (let k = 0; k < 3; k++) if (2 + k * 0.5 < barBeats - 1e-9) add('cl', chord[0], t0 + (2 + k * 0.5) * beat, beat * 0.35, 0.38, { art: 'short' });
      if (b % 2 === 0) add('bcl', root, t0, bar * 0.95, 0.3, { art: 'long' });
      if (barBeats >= 3) add('afl', chord[0] + 24, t0 + (barBeats / 2) * beat, beat * 1.6, 0.26, { art: 'long' });
      if (b % 2 === 1 && 2.5 < barBeats - 1e-9) add('xyl', chord[2] + 24, t0 + 2.5 * beat, beat * 0.8, 0.18, { art: 'long' });
    }

    // 铜管：hn 中声部，tpt 加倍旋律，tbn/tuba 低音
    if (sec.brass) {
      if (1 < barBeats - 1e-9) add('hn', chord[1], t0 + beat, beat * 0.9, 0.46, { art: 'long' });
      if (3 < barBeats - 1e-9) add('hn', chord[2], t0 + 3 * beat, beat * 0.9, 0.42, { art: 'long' });
      const mel = notes.filter(n => n.inst === 'vln1' && n.start >= t0 - 1e-6 && n.start < t0 + bar - 1e-6);
      for (const n of mel) add('tpt', n.midi - 12, n.start, n.dur, 0.4, { art: 'long' });
      if (mel.length) {
        const top = mel.reduce((a, x) => (x.midi > a.midi ? x : a), mel[0]);
        if (top.midi + 12 <= 108) add('picc', top.midi + 12, top.start, top.dur, 0.2, { art: 'long' });
      }
      add('tbn', root + 12, t0, bar * 0.95, 0.44, { art: 'long' });
      add('tuba', root - 12, t0, bar * 0.95, 0.46, { art: 'long' });
      add('vibes', chord[2] + 24, t0, beat * 1.2, 0.16, { art: 'hit' });
      const nMar = Math.min(4, Math.max(1, Math.round(barBeats)));
      for (let k = 0; k < nMar; k++) add('marimba', chord[k % chord.length] + 12, t0 + k * beat * 0.5, beat * 0.4, 0.22, { art: 'long' });
      if (b === 0) {
        add('gong', 48, t0, 1.5, 0.45, { art: 'hit' });
        add('tubbell', chord[0] + 12, t0, bar * 0.9, 0.16, { art: 'long' });
        add('crotales', chord[2] + 36, t0, beat * 1.2, 0.16, { art: 'hit' });
      }
    }

    // 打击
    if (sec.brass || b % 4 === 0) {
      let t = root;
      while (t > 57) t -= 12;
      while (t < 38) t += 12;
      add('timp', t, t0, beat * 0.9, sec.brass ? 0.75 : 0.5, { art: 'hit' });
      if (isLast && sec.brass) for (let k = 1; k < 6; k++) if (k * 0.25 < barBeats - 1e-9) add('timp', t, t0 + k * beat * 0.25, 0.1, 0.48 + k * 0.05, { art: 'hit' });
    }
    if (b === 0) add('cym', 60, t0, 1.2, sec.brass ? 0.58 : 0.34, { art: 'hit' });
    if (isLast && sec.brass && barBeats >= 3) add('cym', 60, t0 + (barBeats / 2) * beat, 1.5, 0.55, { art: 'hit' });
    if (sec.woodwind && b % 2 === 1 && barBeats >= 1.5) add('tri', 60, t0 + (barBeats - 0.5) * beat, 0.4, 0.28, { art: 'hit' });
  }

  // ── 全曲力度弧线：段落内线性渐强 + 句内 hairpin ──
  // 这是交响乐 crest 的来源。没有这一步，弱奏和强奏一样响，动态就死了。
  const secStart = new Map();
  let acc = 0;
  for (const s of SECTIONS) { secStart.set(s.name, acc); acc += s.bars; }
  for (const n of notes) {
    const barIdx = Math.floor(n.start / bar + 1e-6);
    const sec = SECTIONS.find(s => barIdx >= secStart.get(s.name) && barIdx < secStart.get(s.name) + s.bars) || SECTIONS[0];
    const local = (barIdx - secStart.get(sec.name)) / Math.max(1, sec.bars - 1);
    const base = sec.dyn[0] + (sec.dyn[1] - sec.dyn[0]) * local;
    // 句内 4 小节：第 3 小节推一下，第 4 小节收一点
    const inPhrase = ((barIdx - secStart.get(sec.name)) % 4) / 3;
    const hairpin = 0.04 * Math.sin(Math.PI * inPhrase);
    n.vel = clamp(n.vel * ((base + hairpin) / 0.55), 0.03, 1);
  }

  return {
    name: 'orchestra',
    mix: 'orch',
    tempo, keyMidi, scale: scaleName,
    meter, barBeats, barSec: bar,
    harmony: grid.map((g) => ({ bar: g.barIdx, role: g.sec.role || g.sec.name, deg: g.deg, q: g.q })),
    bars: totalBars,
    duration: totalBars * bar + 3.5,
    // 交响更需要收句：长音的句尾延长是配器层面的"呼吸"
    phrasing: { rubato: 0.09 },
    sections: SECTIONS.map(s => ({ name: s.name, bars: s.bars, startBar: secStart.get(s.name) })),
    notes,
  };
}
