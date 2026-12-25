import { FILLS, pickFill } from '../src/composer/fills.mjs';
import {
  NOTE_NAMES, midiToName, nameToMidi, SCALES, CHORDS, PROGRESSIONS, degreeToMidi,
  chordNotes, chordBass, invertChord, voiceLeadChord, borrowedChord, harmonicFunction, triadQuality, chordAt,
  secondaryDominant, transposeKey, commonChords, intervalClass, checkParallels,
  checkLeadingTone, checkVoiceLeading, RHYTHM_PATTERNS, rhythmPattern, parseMeter,
  METERS, meterSpec, grooveFromMeter, sixteenthsOk, beatSeconds, barSeconds, gridPositions, swingPositions, rng, pick, clamp,
  GONG_OF, pianyinOf,
} from '../src/composer/theory.mjs';
let pass = 0, fail = 0; const issues = [];
const ok = (c, m) => { if (c) pass++; else { fail++; issues.push(m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + ' => ' + JSON.stringify(a) + ' != ' + JSON.stringify(b));

// 1. 音名/MIDI
for (let m = 0; m <= 127; m++) ok(nameToMidi(midiToName(m)) === m, 'roundtrip ' + m);
eq(midiToName(60), 'C4', 'midiToName 60'); eq(nameToMidi('A#3'), 58, 'nameToMidi A#3');

// 2. 音阶/音级
eq(SCALES.major, [0,2,4,5,7,9,11], 'major scale'); eq(SCALES.minor, [0,2,3,5,7,8,10], 'minor scale');
eq([0,1,2,3,4,5,6,7].map(d => degreeToMidi(60, SCALES.major, d)), [60,62,64,65,67,69,71,72], 'C major degrees');
eq(degreeToMidi(60, SCALES.major, -1), 59, 'negative degree');
// 音阶结构校验：七声必须 7 个音，五声必须 5 个音；首音为 0、严格升序、不重复、都在一个八度内
for (const [name, s] of Object.entries(SCALES)) {
  const want = name.startsWith('pentatonic') ? 5 : 7;
  eq(s.length, want, 'scale length ' + name);
  eq(s[0], 0, 'scale starts on tonic ' + name);
  ok(s.every((v, i) => i === 0 || v > s[i - 1]), 'scale ascending ' + name);
  ok(s[s.length - 1] < 12, 'scale within octave ' + name);
}

// 五声调式互为同宫系统：同一个宫音下五种调式的音级集合必须完全相同
// （C 宫：C D E G A；D 商 / E 角 / G 徵 / A 羽 都是这五个音的不同排列）
const GONG_SET = [0, 2, 4, 7, 9];
for (const [name, gongOff] of Object.entries(GONG_OF)) {
  // 宫音在 tonic 上方 gongOff 个半音，所以相对宫音的音级是 (d - gongOff)
  const pcs = new Set(SCALES[name].map(d => ((d - gongOff) % 12 + 12) % 12));
  eq([...pcs].sort((a, b) => a - b), GONG_SET, 'same gong system ' + name);
}
// 偏音必须是五声音阶里没有的音级
for (const name of Object.keys(GONG_OF)) {
  const penta = new Set(SCALES[name]);
  ok(pianyinOf(name).every(d => !penta.has(d)), 'pianyin outside pentatonic ' + name);
  eq(pianyinOf(name).length, 4, 'pianyin count ' + name);
}
// D 羽调式的偏音 = Bb / B / Eb / E（这是国风校验的核心口径，写死防止回退）
eq(pianyinOf('pentatonicYu'), [1, 2, 8, 9], 'D yu pianyin');

// 3. 和弦/转位
eq(chordNotes(60, 'maj'), [60,64,67], 'maj chord');
eq(chordNotes(60, 'min7'), [60,63,67,70], 'min7 chord');
eq(chordNotes(60, 'maj', 0, 1), [64,67,72], 'maj inv1'); eq(chordNotes(60, 'maj', 0, 2), [67,72,76], 'maj inv2');
eq(chordBass(60, 'maj', 0, 2), 67, 'chordBass inv2');
eq(invertChord([60,64,67], 1), [64,67,72], 'invertChord');
for (const [q, ivs] of Object.entries(CHORDS)) for (let inv = 0; inv < ivs.length; inv++) {
  const ns = chordNotes(60, q, 0, inv);
  ok(ns.length === ivs.length, 'inv length ' + q + ' ' + inv);
  ok(ns.every((n, i) => i === 0 || n > ns[i - 1]), 'inv sorted ' + q + ' ' + inv);
}

// 4. 和声功能/三和弦性质
eq(harmonicFunction(0, 'major'), 'T', 'T'); eq(harmonicFunction(1, 'major'), 'S', 'S'); eq(harmonicFunction(4, 'major'), 'D', 'D');
eq(harmonicFunction(0, 'minor'), 'T', 'minor T'); eq(harmonicFunction(4, 'minor'), 'D', 'minor D');
eq(triadQuality(SCALES.major, 0), 'maj', 'I maj'); eq(triadQuality(SCALES.major, 1), 'min', 'ii min');
eq(triadQuality(SCALES.major, 6), 'dim', 'vii dim'); eq(triadQuality(SCALES.minor, 0), 'min', 'i min');
for (let d = 0; d < 7; d++) ok(['maj','min','dim','aug'].includes(triadQuality(SCALES.major, d)), 'quality valid ' + d);
eq(chordAt(60, SCALES.major, 0).quality, 'maj', 'chordAt I'); eq(chordAt(60, SCALES.major, 4).function, 'D', 'chordAt V D');

// 5. 次级属/借用和弦/转调/共同和弦/声部进行选排列
const sd = secondaryDominant(60, SCALES.major, 4); eq(sd.quality, 'dom7', 'secondary quality');
eq(((sd.root % 12) + 12) % 12, 2, 'secondary root D');
const brIv = borrowedChord(60, 'iv'); eq(brIv.q, 'min', 'borrowed iv min'); eq(brIv.root, 65, 'borrowed iv root F');
const brB6 = borrowedChord(60, 'bVI'); eq(brB6.q, 'maj', 'borrowed bVI maj'); eq(brB6.root, 68, 'borrowed bVI root Ab');
const vl1 = voiceLeadChord(null, 60, 'maj', 55, 79);
const vl2 = voiceLeadChord(vl1, 65, 'maj', 55, 79);
ok(vl2.every((m) => m >= 55 && m <= 79), 'voiceLeadChord within range');
const vlJump = vl1.reduce((s, m, idx) => s + Math.abs(m - vl2[idx]), 0);
ok(vlJump <= 6, 'voiceLeadChord minimal voice movement got ' + vlJump);
eq(transposeKey(60, 2), 62, 'transposeKey');
const cc = commonChords(60, 'major', 67, 'major'); ok(cc.length >= 4, 'commonChords C/G >=4 got ' + cc.length);

// 6. 声部进行
eq(intervalClass(60, 67), 5, 'ic fifth');
eq(checkParallels([60, 62], [53, 55]).length, 1, 'parallel fifth detected');
eq(checkParallels([60, 62], [55, 53]).length, 0, 'contrary motion ok');
eq(checkLeadingTone(71, 69, 60, 'major').length, 1, 'leading tone unresolved');
eq(checkLeadingTone(71, 72, 60, 'major').length, 0, 'leading tone resolved');
ok(checkVoiceLeading([[60,62],[53,55]], 60, 'major').length >= 1, 'voiceLeading flags parallel');
eq(checkVoiceLeading([[60,64],[48,55]], 60, 'major', { maxSpacing: 12 }).length, 0, 'voiceLeading spacing ok');

// 7. 节奏/拍号
eq(parseMeter('4/4'), { beats: 4, unit: 4, barBeats: 4 }, 'meter 4/4');
eq(parseMeter('6/8'), { beats: 6, unit: 8, barBeats: 3 }, 'meter 6/8');
eq(beatSeconds(120), 0.5, 'beatSeconds'); eq(barSeconds('4/4', 120), 2, 'barSeconds');
// 拍号三要素：小节长度 / 拍单位 / 重音分组。三者互相独立，必须分开测。
eq(beatSeconds(120, 8), 0.25, 'beatSeconds 八分单位');
eq(barSeconds('6/8', 120), 1.5, 'barSeconds 6/8');
eq(meterSpec('4/4').accents, [0, 2], 'meterSpec 4/4 分组 2+2');
eq(meterSpec('2/4').accents, [0, 1], 'meterSpec 2/4 分组 1+1');
eq(meterSpec('3/4').accents, [0, 1, 2], 'meterSpec 3/4 分组 1+1+1');
eq(meterSpec('6/8').accents, [0, 1.5], 'meterSpec 6/8 复合二拍');
eq(meterSpec('8/8').accents, [0, 1.5, 3], 'meterSpec 8/8 3+3+2');
eq(meterSpec('12/8').accents, [0, 1.5, 3, 4.5], 'meterSpec 12/8 四组三连');
eq(meterSpec('8/16').accents, [0, 0.75, 1.5], 'meterSpec 8/16 3+3+2');
eq(meterSpec('4/8').barBeats, 2, 'meterSpec 4/8 与 2/4 同长');
eq(meterSpec('8/8').barBeats, 4, 'meterSpec 8/8 与 4/4 同长');
eq(meterSpec('16/16').barBeats, 4, 'meterSpec 16/16 与 4/4 同长');
ok(meterSpec('6/8').compound === true, 'meterSpec 6/8 为复合拍');
ok(meterSpec('12/8').compound === true, 'meterSpec 12/8 为复合拍');
ok(meterSpec('4/4').compound === false, 'meterSpec 4/4 非复合拍');
ok(meterSpec('8/8').compound === false, 'meterSpec 8/8 非复合拍');
ok(meterSpec('8/8').accents.length !== meterSpec('4/4').accents.length, '8/8 与 4/4 长度相同但分组不同');
ok(Object.keys(METERS).every((m) => {
  const s = meterSpec(m);
  const sum = s.grouping.reduce((a, b) => a + b, 0);
  return sum === s.beats && Math.abs(s.accents[s.accents.length - 1] + s.grouping[s.grouping.length - 1] * s.beatQuarters - s.barBeats) < 1e-9;
}), '每个拍号的分组之和 = 拍数，且末组正好收在小节末尾');
// 律动派生（v1.23 / M07）：底鼓跟重音、军鼓跟分组
eq(grooveFromMeter('4/4').kick, [0, 2], 'groove 4/4 底鼓');
eq(grooveFromMeter('4/4').snare, [1, 3], 'groove 4/4 军鼓');
eq(grooveFromMeter('2/4').kick, [0], 'groove 2/4 底鼓只有第 1 拍');
eq(grooveFromMeter('2/4').snare, [1], 'groove 2/4 军鼓第 2 拍');
eq(grooveFromMeter('3/4').kick, [0], 'groove 3/4 底鼓第 1 拍');
eq(grooveFromMeter('3/4').snare, [1, 2], 'groove 3/4 军鼓第 2、3 拍（嘭-恰-恰）');
eq(grooveFromMeter('6/8').kick, [0, 1.5], 'groove 6/8 底鼓按大拍');
eq(grooveFromMeter('6/8').snare, [1.5], 'groove 6/8 军鼓第 2 个大拍');
eq(grooveFromMeter('8/8').kick, [0, 1.5, 3], 'groove 8/8 底鼓走 tresillo');
eq(grooveFromMeter('8/8').snare, [2], 'groove 8/8 军鼓只落小节中点');
eq(grooveFromMeter('12/8').snare, [1.5, 4.5], 'groove 12/8 军鼓隔组');
ok(Object.keys(METERS).every((m) => {
  const g = grooveFromMeter(m);
  const all = [...g.kick, ...g.snare];
  return all.every((x) => x >= 0 && x < g.barBeats) && g.kick[0] === 0 && g.snare.length > 0;
}), '每个拍号的律动落点都在小节内，且底鼓起于第 1 拍、至少有一记军鼓');
// 十六分可用区间（v1.24 修正）：判据是 16 分的实际时长，不是 tempo 数字
ok(sixteenthsOk(168), '4/4@168 可用 16 分（89ms）');
ok(!sixteenthsOk(96), '4/4@96 不用 16 分（156ms 太松）');
ok(!sixteenthsOk(200), '4/4@200 不用 16 分（75ms 太糊）');
ok(sixteenthsOk(336, 8), '8/8@336 可用 16 分（89ms，和 4/4@168 一样）');
ok(!sixteenthsOk(168, 8), '8/8@168 不用 16 分（179ms 太松）');
// 过门库（v1.24 / M10）：坐标是"相对小节末尾的负拍数"，换拍号不该越界
const ROLES = ['intro','verse','verse2','pre','pre2','chorus','chorus2','chorus3','inter','bridge','outro'];
ok(ROLES.every((r) => pickFill(r, null) == null || FILLS[pickFill(r, null)]),
  '每个段落角色都能取到一个存在的过门');
ok(Object.values(FILLS).every((f) => f.every((x) => x.at < 0 && x.at > -2 && x.dur > 0 && x.vel > 0 && x.vel <= 1)),
  '过门音符的 at 都在 (-2, 0)、力度在 (0,1]');
ok(Object.keys(METERS).every((m) => {
  const bb = meterSpec(m).barBeats;
  return Object.values(FILLS).every((f) => f.every((x) => bb + x.at >= -1e-9));
}), '所有拍号下过门都落得进小节（2/4 的 2 拍也能装下最长的 1.5 拍过门）');
eq(rhythmPattern('tresillo'), [0,1.5,2,3.5], 'rhythm tresillo');
for (const [n, p] of Object.entries(RHYTHM_PATTERNS)) { ok(p.every(x => x >= 0 && x < 4), 'rhythm range ' + n); ok(p.every((x,i) => i===0 || x > p[i-1]), 'rhythm sorted ' + n); }
eq(gridPositions(2, 0.5), [0,0.5,1,1.5], 'grid'); eq(swingPositions([0,0.5,1], 0.1), [0,0.6,1], 'swing');

// 8. 可复现随机/工具
const r1 = rng(7), r2 = rng(7), r3 = rng(8); const a = [r1(),r1(),r1(),r1()], b = [r2(),r2(),r2(),r2()], c = [r3(),r3(),r3(),r3()];
eq(a, b, 'rng deterministic'); ok(JSON.stringify(a) !== JSON.stringify(c), 'rng seeds differ'); ok(a.every(x => x >= 0 && x < 1), 'rng range');
eq(clamp(5,0,3), 3, 'clamp'); eq(pick([1,2,3], 0.5), 2, 'pick');
console.log(JSON.stringify({ pass, fail, issues: issues.slice(0, 30) }));
