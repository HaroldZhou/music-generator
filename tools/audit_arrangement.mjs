import { readFileSync } from 'node:fs';
const path = process.argv[2];
const d = JSON.parse(readFileSync(path, 'utf8'));
const barSec = d.barSec;
const notes = d.notes;
const UNPITCHED = new Set(['drums', 'gong', 'perc', 'trapkit', 'impact', 'riser', 'braam']);

/**
 * 验收口径按体裁区分 —— 这不是放宽标准，而是两种音乐的正确性定义本来就不同：
 *  - pop：靠"每层不撞车"换清晰度，段落要多（≥6），同八度 ≥3 件就是糊；
 *  - orch：同度加倍、木管与弦乐齐奏是配器手法本身，整团 5 件同八度很正常；
 *          真正的风险只在低音区（八度 ≤3）堆叠，所以只统计低音区。
 */
const PROFILES = {
  // 流行制作：靠"每层不撞车"换清晰度，段落要多，同八度 ≥3 件就是糊
  pop: { minSections: 6, minTextureChanges: 3, maxCollision: 5, maxOverload: 15, lowOctOnly: false, minInstruments: 8, chorusMin: 6, densityRatio: 2.5 },
  // 交响：同度加倍是配器手法本身，只盯低音区堆叠
  orch: { minSections: 3, minTextureChanges: 2, maxCollision: 25, maxOverload: 55, lowOctOnly: true, minInstruments: 6, chorusMin: 5, densityRatio: 1.5 },
  // 摇滚：五件套（吉他/贝斯/鼓/键盘/铺底）就是完整编制，
  // "8 件以上"是流行制作的指标，拿它要求乐队等于逼人堆乐器
  rock: { minSections: 6, minTextureChanges: 3, maxCollision: 8, maxOverload: 25, lowOctOnly: false, minInstruments: 5, chorusMin: 5, densityRatio: 1.8 },
};
const profile = PROFILES[d.mix] || PROFILES.pop;

const sections = d.sections.map(s => {
  const t0 = s.startBar * barSec, t1 = (s.startBar + s.bars) * barSec;
  const ns = notes.filter(n => n.start >= t0 - 1e-6 && n.start < t1 - 1e-6);
  const pn = ns.filter(n => !UNPITCHED.has(n.inst));
  const insts = [...new Set(ns.map(n => n.inst))];
  const low = pn.filter(n => n.midi < 48).length, mid = pn.filter(n => n.midi >= 48 && n.midi < 72).length, high = pn.filter(n => n.midi >= 72).length;
  return {
    name: s.name, bars: s.bars, t0: +t0.toFixed(2), notes: ns.length, notesPerBar: +(ns.length / s.bars).toFixed(1),
    instruments: insts, instCount: insts.length,
    minMidi: pn.length ? Math.min(...pn.map(n => n.midi)) : null,
    maxMidi: pn.length ? Math.max(...pn.map(n => n.midi)) : null,
    meanVel: ns.length ? +(ns.reduce((a, n) => a + n.vel, 0) / ns.length).toFixed(2) : 0,
    bands: pn.length ? { low: Math.round(100 * low / pn.length), mid: Math.round(100 * mid / pn.length), high: Math.round(100 * high / pn.length) } : null
  };
});
const global = {};
global.instruments = [...new Set(notes.map(n => n.inst))];
// 1) 同时发声峰值（全曲）
const ev = [];
for (const n of notes) { ev.push([n.start, 1]); ev.push([n.start + Math.max(n.dur, 0.01), -1]); }
ev.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
let cur = 0, peak = 0; for (const e of ev) { cur += e[1]; if (cur > peak) peak = cur; }
global.maxPolyphony = peak;
// 2) 同拍重击：20ms 窗内 >=3 个不同乐器
const groups = new Map();
for (const n of notes) { const k = Math.round(n.start * 50); if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(n.inst); }
global.onsetGroups = groups.size;
// 细化：按 20ms 窗 × 八度带判定，同带 >=3 件才算拥挤；全奏 Tutti 单独统计
global.collisions = 0; global.tutti = 0;
const midiOf = new Map(); for (const n of notes) midiOf.set(n.inst + '|' + n.start, n.midi);
for (const [k, s] of groups) {
  if (s.size >= 6) global.tutti++;
  const byBand = new Map();
  for (const inst of s) {
    const ms = notes.filter(n => n.inst === inst && Math.round(n.start * 50) === k);
    for (const n of ms) { if (UNPITCHED.has(inst)) continue; const band = Math.floor(n.midi / 12); byBand.set(band, (byBand.get(band) || new Set()).add(inst)); }
  }
  if ([...byBand.values()].some(set => set.size >= 3)) global.collisions++;
}
global.collisionRatio = +(100 * global.collisions / Math.max(1, groups.size)).toFixed(1);
// 3) 音域超载：每小节窗内同一层 >3 个不同乐器
let windows = 0, overload = 0;
const octFail = {}; const overloadExamples = [];
const lastBar = Math.ceil(Math.max(...notes.map(n => n.start + n.dur)) / barSec);
for (let b = 0; b < lastBar; b++) {
  windows++;
  const t0 = b * barSec, t1 = (b + 1) * barSec;
  const ns = notes.filter(n => !UNPITCHED.has(n.inst) && n.start < t1 && n.start + n.dur > t0);
  const byOct = new Map();
  for (const n of ns) {
    const oct = Math.floor(n.midi / 12);
    if (profile.lowOctOnly && oct > 3) continue;
    if (!byOct.has(oct)) byOct.set(oct, new Set());
    byOct.get(oct).add(n.inst);
  }
  const bad = [...byOct.entries()].filter(([, s]) => s.size > 3);
  if (bad.length) {
    overload++;
    for (const [oct, s] of bad) { octFail[oct] = (octFail[oct] || 0) + 1; if (overloadExamples.length < 6) overloadExamples.push({ bar: b, oct, insts: [...s] }); }
  }
}
global.bandWindows = windows; global.overloadWindows = overload; global.overloadRatio = +(100 * overload / Math.max(1, windows)).toFixed(1);
global.octFail = octFail; global.overloadExamples = overloadExamples;
// 4) 动态/织体对比
const density = sections.map(s => s.notesPerBar);
global.densityMax = Math.max(...density); global.densityMin = Math.min(...density);
global.densityRatio = +(global.densityMax / Math.max(0.1, global.densityMin)).toFixed(2);
let textureChanges = 0;
for (let i = 1; i < sections.length; i++) {
  const a = sections[i-1], b = sections[i];
  const setDiff = [...new Set([...a.instruments.filter(x => !b.instruments.includes(x)), ...b.instruments.filter(x => !a.instruments.includes(x))])].length;
  const denom = Math.max(0.1, Math.max(a.notesPerBar, b.notesPerBar));
  const densityChange = Math.abs(a.notesPerBar - b.notesPerBar) / denom;
  if (setDiff >= 2 || densityChange >= 0.25) textureChanges++;
}
global.textureChanges = textureChanges;
// 5) 段落角色检查
const chorus = sections.filter(s => /chor|hook|^B/.test(s.name));
const intro = sections.filter(s => /intro/.test(s.name));
const out = sections.filter(s => /outro/.test(s.name));
const checks = [
  [`段落数 >= ${profile.minSections}`, sections.length >= profile.minSections, sections.length],
  [`乐器总数 >= ${profile.minInstruments}`, global.instruments.length >= profile.minInstruments, global.instruments.length],
  [`副歌乐器数 >= ${profile.chorusMin}`, chorus.every(s => s.instCount >= profile.chorusMin), chorus.map(s => s.name + ':' + s.instCount).join(',')],
  ['Intro 乐器 <= 4', intro.every(s => s.instCount <= 4), intro.map(s => s.name + ':' + s.instCount).join(',')],
  ['Outro 乐器 <= 4', out.every(s => s.instCount <= 4), out.map(s => s.name + ':' + s.instCount).join(',')],
  [`织体/密度变化 >= ${profile.minTextureChanges} 次`, textureChanges >= profile.minTextureChanges, textureChanges],
  [`密度对比 >= ${profile.densityRatio} 倍`, global.densityRatio >= profile.densityRatio, global.densityRatio],
  [`同带同拍拥挤率 <= ${profile.maxCollision}%`, global.collisionRatio <= profile.maxCollision, global.collisionRatio + '%'],
  [`单八度超载窗 <= ${profile.maxOverload}%${profile.lowOctOnly ? '（仅低音区）' : ''}`, global.overloadRatio <= profile.maxOverload, global.overloadRatio + '%'],
  ['同时发声峰值 <= 40', global.maxPolyphony <= 40, global.maxPolyphony]
];
console.log(JSON.stringify({ file: path, mix: d.mix || 'pop', profile, tempo: d.tempo, barSec: +barSec.toFixed(3), sections, global, checks: checks.map(([n, pass, val]) => ({ check: n, pass, value: val })), failCount: checks.filter(c => !c[1]).length }, null, 1));
