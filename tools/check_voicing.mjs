/**
 * 声部进行自动检查（接入 theory.mjs 的 checkVoiceLeading）。
 *
 * 从 score.json 的 harmony 网格构造四声部（或三声部）就近转位进行，
 * 检查平行五/八度、声部交叉、声部间距与导音解决。
 *
 * 用法：
 *   node tools/check_voicing.mjs out/jrock.score.json
 *   node tools/check_voicing.mjs out/pop.score.json out/jrock.score.json
 */
import { readFileSync } from 'node:fs';
import { voiceLeadChord, triadOf, checkVoiceLeading } from '../src/composer/theory.mjs';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('用法: node tools/check_voicing.mjs <score.json...>');
  process.exit(1);
}

for (const file of files) {
  const score = JSON.parse(readFileSync(file, 'utf8'));
  const harmony = (score.harmony || []).filter((h) => h && h.root != null);
  if (harmony.length < 2) {
    console.log(`${file}: 缺少带 root 的 harmony 网格，跳过`);
    continue;
  }

  const mode = (score.scale || 'major').startsWith('min') ? 'minor' : 'major';
  const keyMidi = score.keyMidi != null ? score.keyMidi : 60;
  let prev = null;
  const chords = [];
  for (const h of harmony) {
    prev = voiceLeadChord(prev, h.root + 12, triadOf(h.q), 52, 79);
    chords.push(prev);
  }

  // 转为 checkVoiceLeading 要求的按高→低排列的三声部数组
  const voices = [
    chords.map((c) => c[c.length - 1]),
    chords.map((c) => c[Math.min(1, c.length - 1)]),
    chords.map((c) => c[0]),
  ];
  const issues = checkVoiceLeading(voices, keyMidi, mode, { maxSpacing: 16 });
  const byType = {};
  for (const it of issues) byType[it.type] = (byType[it.type] || 0) + 1;
  const summary = Object.entries(byType).map(([k, v]) => `${k}×${v}`).join('  ') || '无';
  let totalMove = 0;
  for (let i = 1; i < chords.length; i++) {
    for (let v = 0; v < 3; v++) {
      totalMove += Math.abs(chords[i][Math.min(v, chords[i].length - 1)] - chords[i - 1][Math.min(v, chords[i - 1].length - 1)]);
    }
  }
  const avgMove = (totalMove / (chords.length - 1)).toFixed(2);
  console.log(`${score.name || file}（${harmony.length} 和弦, ${mode}）: 平均声部移动 ${avgMove} 半音/和弦  问题 ${issues.length}（${summary}）`);
}
