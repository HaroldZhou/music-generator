/**
 * 和声分析：把"和声听着平"拆成可量化的四件事。
 *
 * 为什么需要：编曲层已经有十来个诊断工具（分轨、高频、旋律），但**和声层**一个都没有。
 * 而"听着平"最常见的根因就是和声——4 个三和弦循环 64 小节，旋律再好也像练琴。
 *
 * 四个口径：
 *  1. **和声节奏**：每小节换几个和弦。恒定 1 个 = 没有推进感；副歌加密、桥段拉长才是活的。
 *  2. **和弦词汇**：三和弦 / 七和弦 / 加音 / 挂留的比例。全是三和弦 = 学生作业。
 *  3. **色彩覆盖率**：带色彩音的和弦占多少小节。
 *  4. **终止式**：段落最后两个和弦的关系（正格 / 变格 / 半终止 / 阻碍 / 无）。
 *
 * 数据来源是 score.json 的 `harmony` 字段（由编曲器落盘），不从音符反推——
 * 反推在密集织体里不可靠，而且会把经过音当成和弦音。
 *
 * 用法：
 *   node tools/analyze_harmony.mjs out/jrock.score.json
 *   node tools/analyze_harmony.mjs out/pop.score.json --scale minor
 */
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const opt = (k, d) => { const i = args.indexOf('--' + k); return i > 0 ? args[i + 1] : d; };
if (!file) {
  console.error('用法: node tools/analyze_harmony.mjs <score.json> [--scale major|minor]');
  process.exit(1);
}
const score = JSON.parse(readFileSync(file, 'utf8'));
const harmony = score.harmony;
if (!harmony || !harmony.length) {
  console.error(`${file} 里没有 harmony 字段。编曲器需要把和弦网格落盘（见 jrock.mjs 的 return）。`);
  process.exit(2);
}
const scaleName = opt('scale', score.scale || 'major');

/* ---------- 级数 → 罗马数字 ---------- */
const ROMAN_MAJ = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'];
const ROMAN_MIN = ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'];
const ROMAN = scaleName.startsWith('min') ? ROMAN_MIN : ROMAN_MAJ;
const QUAL_SUFFIX = {
  maj: '', min: '', dim: '°', aug: '+', min7: '7', maj7: 'maj7', dom7: '7',
  dim7: '°7', sus4: 'sus4', add9: 'add9', min9: '9', maj9: 'maj9',
};
const romanOf = (h) => {
  const base = ROMAN[h.deg] || String(h.deg);
  if (h.q === 'dom7') return base + '7';
  if (h.q === 'min7' && base === base.toUpperCase()) return base.toLowerCase() + '7';
  return base + (QUAL_SUFFIX[h.q] ?? '');
};
const isColored = (q) => !['maj', 'min', 'dim', 'aug'].includes(q);

const pad = (s, w) => String(s).padEnd(w);
const pct = (a, b) => (b ? (a / b * 100).toFixed(0) : '0');

/* ---------- 1. 和声节奏 ---------- */
const byBar = new Map();
for (const h of harmony) {
  if (!byBar.has(h.bar)) byBar.set(h.bar, []);
  byBar.get(h.bar).push(h);
}
const bars = [...byBar.keys()].sort((a, b) => a - b);
const perBar = bars.map((b) => byBar.get(b).length);
const changes = perBar.filter((n) => n > 1).length;

console.log(`\n${score.name || file}   ${bars.length} 小节   和声网格 ${harmony.length} 条   调式 ${scaleName}\n`);
console.log(`和声节奏：${perBar[0].toFixed(0)} 和弦/小节` +
  (changes === 0
    ? `  ⚠ 全曲恒定，没有一次加密或拉长`
    : `  平均 ${(harmony.length / bars.length).toFixed(2)}，${changes} 小节有变化`));

/* ---------- 2. 和弦词汇 ---------- */
const vocab = {};
for (const h of harmony) vocab[h.q] = (vocab[h.q] || 0) + 1;
const vocabRows = Object.entries(vocab).sort((a, b) => b[1] - a[1]);
const colored = harmony.filter((h) => isColored(h.q)).length;
console.log(`\n和弦词汇（共 ${harmony.length} 个和弦）`);
for (const [q, n] of vocabRows) {
  console.log(`  ${pad(q, 8)}${String(n).padStart(4)}  ${pct(n, harmony.length).padStart(3)}%  ` +
    '█'.repeat(Math.round(n / harmony.length * 40)));
}
console.log(`色彩覆盖率 ${pct(colored, harmony.length)}%（${colored}/${harmony.length}）` +
  (colored / harmony.length < 0.25 ? '  ⚠ 低于 25%，和声偏"学生作业"' : ''));

/* ---------- 3. 逐段走向 ---------- */
const byRole = new Map();
for (const h of harmony) {
  if (!byRole.has(h.role)) byRole.set(h.role, []);
  byRole.get(h.role).push(h);
}
console.log('\n段落和声走向');
for (const [role, list] of byRole) {
  const seq = list.map(romanOf).join(' ');
  console.log(`  ${pad(role, 9)}${seq}`);
}

/* ---------- 4. 终止式 ---------- */
/** 段落最后两个和弦的关系 */
function cadence(prev, last) {
  if (!prev || !last) return '—';
  const p = prev.deg, l = last.deg;
  if (l === 0) return (p === 4 || p === 6) ? '正格终止（V→I）' : p === 3 ? '变格终止（IV→I）' : '回到主和弦（弱）';
  if (l === 4) return '半终止（停在 V）';
  if (p === 4 && l === 5) return '阻碍终止（V→vi）';
  if (l === 5) return '停在 vi（悬置）';
  return '未收束（循环回开头）';
}
console.log('\n段落终止');
const cadStat = {};
for (const [role, list] of byRole) {
  const last = list[list.length - 1], prev = list[list.length - 2];
  const kind = cadence(prev, last);
  cadStat[kind] = (cadStat[kind] || 0) + 1;
  console.log(`  ${pad(role, 9)}${pad(romanOf(prev || last) + ' → ' + romanOf(last), 18)}${kind}`);
}
const cadKinds = Object.keys(cadStat).length;
console.log(`\n终止式种类 ${cadKinds} 种` +
  (cadKinds <= 1 ? '  ⚠ 全曲只有一种收束方式，段落之间没有"句读"差别' : ''));
