/**
 * 旋律分析：把"旋律单调"从主观印象变成可比的数字。
 *
 * 为什么需要：编曲层（配器/混音）已经有十来个诊断工具，但**旋律层**只有一个
 * analyze_roles（看声部打架）和 analyze_scale（看调式归属），没有工具回答
 * "这段旋律和上一段是不是同一句"。
 *
 * 三个口径：
 *  1. **轮廓**（音程序列）：把音高差写成 +2 +3 -3…，去掉绝对音高和调性，
 *     剩下的就是"这句话的形状"。两句轮廓的编辑距离 / 长度 = 差异度。
 *  2. **节奏型**（时值序列 + 起音位置）：旋律"听着重复"很多时候是节奏重复，
 *     即使音高换了。
 *  3. **音域跨度**：一句里最高最低差几个半音。人声旋律通常 7–12 个半音，
 *     连续多句都在 8 以内，听感就是"在原地念"。
 *
 * 用法：
 *   node tools/analyze_melody.mjs out/jrock.score.json
 *   node tools/analyze_melody.mjs out/pop.score.json --inst piano --role melody
 *   node tools/analyze_melody.mjs out/jrock.score.json --bars 4
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const opt = (k, d) => { const i = args.indexOf('--' + k); return i > 0 ? args[i + 1] : d; };
if (!file) {
  console.error('用法: node tools/analyze_melody.mjs <score.json> [--inst piano] [--role melody] [--bars 4]');
  process.exit(1);
}

const score = JSON.parse(readFileSync(file, 'utf8'));
const inst = opt('inst', 'piano');
const role = opt('role', 'melody');
const barsPerPhrase = parseInt(opt('bars', '4'), 10);
const barSec = score.barSec || (60 / (score.tempo || 120)) * 4;
const beat = barSec / 4;
const phraseSec = barSec * barsPerPhrase;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nm = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const pad = (s, w) => String(s).padEnd(w);
const num = (v, w = 6, d = 1) => String(typeof v === 'number' ? v.toFixed(d) : v).padStart(w);

const mel = score.notes
  .filter((n) => n.inst === inst && (!role || n.role === role))
  .sort((a, b) => a.start - b.start);
if (!mel.length) {
  console.error(`没有找到 inst=${inst} role=${role} 的音符`);
  process.exit(2);
}

// 分组：按 barsPerPhrase 小节切。留 60ms 容差——演奏法的人性化会把句首提前几毫秒，
// 不留容差的话每个乐句的第一音会被算进上一句（曾经因此出现"某句只有 1 个音"的假象）。
const groups = new Map();
for (const n of mel) {
  const k = Math.floor((n.start + 0.06) / phraseSec);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(n);
}
const keys = [...groups.keys()].sort((a, b) => a - b);

/* ---------- 1. 逐句表 ---------- */
console.log(`\n${score.name || file}   ${inst}/${role}   ${mel.length} 音   ${keys.length} 句（每句 ${barsPerPhrase} 小节）`);
console.log(`小节长 ${barSec.toFixed(2)}s   拍 ${beat.toFixed(3)}s   tempo ${score.tempo}\n`);

const P = keys.map((k) => {
  const g = groups.get(k);
  const ms = g.map((n) => n.midi);
  const iv = [];
  for (let i = 1; i < ms.length; i++) iv.push(ms[i] - ms[i - 1]);
  const durs = g.map((n) => +n.dur.toFixed(3));
  const onsets = g.map((n) => +((n.start % phraseSec) / beat).toFixed(2));
  return {
    idx: k, bar: k * barsPerPhrase, notes: g.length,
    lo: Math.min(...ms), hi: Math.max(...ms), span: Math.max(...ms) - Math.min(...ms),
    uniq: new Set(ms).size, first: ms[0], last: ms[ms.length - 1],
    iv, durs, onsets, ms,
  };
});

console.log(pad('句', 4) + pad('起小节', 7) + pad('音数', 5) + pad('音域', 10) + pad('跨度', 5) +
  pad('唯一音', 6) + pad('起→止', 12) + '轮廓');
for (const p of P) {
  const contour = p.iv.map((v) => (v > 0 ? '+' + v : String(v))).join(' ');
  console.log(pad(p.idx, 4) + pad(p.bar, 7) + pad(p.notes, 5) +
    pad(nm(p.lo) + '-' + nm(p.hi), 10) + pad(p.span, 5) + pad(p.uniq, 6) +
    pad(nm(p.first) + '→' + nm(p.last), 12) + contour.slice(0, 70));
}

/* ---------- 2. 音程统计 ---------- */
const allIv = P.flatMap((p) => p.iv);
const absIv = allIv.map(Math.abs);
// 分档口径（v1.33 修正）：级进 ≤2，小跳 3–5（三度/四度），大跳 ≥6（五度以上）。
// 原来把 4 度（5 半音）算作"大跳"——那不符合听感：四度是最常用的表情音程，
// 真正的"大跳"应该是五度及以上。改口径之后才能和 masterclass §1.1 的目标区间对上。
const step = absIv.filter((v) => v <= 2).length;
const skip = absIv.filter((v) => v > 2 && v <= 5).length;
const leap = absIv.filter((v) => v > 5).length;
const rep = absIv.filter((v) => v === 0).length;
const hist = {};
for (const v of allIv) hist[v] = (hist[v] || 0) + 1;
const topIv = Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 8);

/* 跳进是否被反向级进填平（masterclass §1.2）
 *
 * 规则：每个 ≥6 半音的跳进，后一个音程必须**反方向且 ≤2 半音**。
 * 这是"跳进听起来是情绪还是错误"的分界线——没填平的跳进会让旋律断成两截。
 */
let leapsTotal = 0, leapsFilled = 0;
for (const p of P) {
  for (let i = 0; i < p.iv.length - 1; i++) {
    if (Math.abs(p.iv[i]) < 6) continue;
    leapsTotal++;
    const next = p.iv[i + 1];
    if (Math.sign(next) === -Math.sign(p.iv[i]) && Math.abs(next) <= 2) leapsFilled++;
  }
}
if (leapsTotal) {
  const pctFilled = leapsFilled / leapsTotal;
  console.log(`\n跳进填平：${leapsTotal} 个大跳中 ${leapsFilled} 个被反向级进接住（${(pctFilled * 100).toFixed(0)}%）` +
    (pctFilled < 0.6 ? '  ⚠ 低于 60%，大跳会听成"断句"' : '  ✓'));
}

console.log(`\n音程分布（共 ${allIv.length} 个）  级进(≤2) ${(step / allIv.length * 100).toFixed(0)}%  ` +
  `小跳(3-5) ${(skip / allIv.length * 100).toFixed(0)}%  大跳(≥6) ${(leap / allIv.length * 100).toFixed(0)}%  ` +
  `同音 ${(rep / allIv.length * 100).toFixed(0)}%`);
console.log('最常见的音程: ' + topIv.map(([v, c]) => `${v > 0 ? '+' : ''}${v}×${c}`).join('  '));

/* ---------- 3. 相邻同音与音域 ---------- */
let sameAsPrev = 0;
for (let i = 1; i < mel.length; i++) if (mel[i].midi === mel[i - 1].midi) sameAsPrev++;
const spans = P.map((p) => p.span);
const narrow = P.filter((p) => p.span <= 8).length;
console.log(`\n音域：全曲 ${nm(Math.min(...mel.map(n => n.midi)))}–${nm(Math.max(...mel.map(n => n.midi)))} ` +
  `(${Math.max(...mel.map(n => n.midi)) - Math.min(...mel.map(n => n.midi))} 半音)   ` +
  `逐句跨度 中位 ${spans.slice().sort((a, b) => a - b)[Math.floor(spans.length / 2)]} 半音   ` +
  `≤8 半音的句数 ${narrow}/${P.length}`);
console.log(`相邻同音（midi 完全相同的连续两音）${sameAsPrev} 处 / ${mel.length - 1} (${(sameAsPrev / (mel.length - 1) * 100).toFixed(0)}%)`);

/* ---------- 4. 轮廓重复 ---------- */
/** 归一化编辑距离（0=完全相同，1=完全不同），按音程序列比较 */
function dist(a, b) {
  if (!a.length || !b.length) return 1;
  const n = a.length, m = b.length;
  let prev = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[m] / Math.max(n, m);
}

console.log('\n轮廓相似度矩阵（1 − 归一化编辑距离；≥0.85 视为"同一句"）');
const W = Math.min(P.length, 17);
console.log(pad('', 5) + P.slice(0, W).map((p) => pad(p.idx, 5)).join(''));
for (let i = 0; i < W; i++) {
  let row = pad(P[i].idx, 5);
  for (let j = 0; j < W; j++) {
    if (j > i) { row += pad('', 5); continue; }
    const sim = 1 - dist(P[i].iv, P[j].iv);
    row += pad(i === j ? '—' : sim.toFixed(2), 5);
  }
  console.log(row);
}

const pairs = [];
for (let i = 0; i < P.length; i++) {
  for (let j = 0; j < i; j++) pairs.push({ a: P[j], b: P[i], sim: 1 - dist(P[i].iv, P[j].iv) });
}
pairs.sort((x, y) => y.sim - x.sim);
console.log('\n最相似的五对（排除自身）');
for (const q of pairs.slice(0, 5)) {
  console.log(`  句 ${q.a.idx}(小节 ${q.a.bar}) ↔ 句 ${q.b.idx}(小节 ${q.b.bar})   相似度 ${q.sim.toFixed(2)}`);
}
const dup = pairs.filter((q) => q.sim >= 0.85).length;
console.log(`相似度 ≥0.85 的句对：${dup} / ${pairs.length}（${(dup / pairs.length * 100).toFixed(0)}%）`);

/* ---------- 5. 节奏型重复 ---------- */
const rhy = P.map((p) => p.onsets.join(',') + '|' + p.durs.join(','));
const uniqRhy = new Set(rhy).size;
const uniqIv = new Set(P.map((p) => p.iv.join(','))).size;
console.log(`\n不重复的节奏型 ${uniqRhy}/${P.length}   不重复的轮廓 ${uniqIv}/${P.length}`);

/* ---------- 6. 逐句音数波动 ---------- */
const counts = P.map((p) => p.notes);
console.log(`每句音数 ${counts.join(' ')}  （最小 ${Math.min(...counts)} 最大 ${Math.max(...counts)}）`);
