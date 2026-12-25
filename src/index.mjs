/**
 * 入口：渲染四首曲子，落 WAV 并打印验收指标。
 *
 * 用法：
 *   node src/index.mjs               # 四首都渲
 *   node src/index.mjs pop           # 只渲流行
 *   node src/index.mjs orch --seed 3 # 只渲交响并换种子
 *   node src/index.mjs trap          # 只渲国风 Trap
 *   node src/index.mjs jrock         # 只渲日式轻摇滚
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SampleLibrary } from './core/sample-library.mjs';
import { renderScore } from './core/renderer.mjs';
import { encodeWav16, encodeWav24 } from './core/wav.mjs';
import { composePop } from './composer/pop.mjs';
import { composeOrchestra } from './composer/orchestra.mjs';
import { composeEmber } from './composer/ember.mjs';
import { composeTide } from './composer/tide.mjs';
import { composeFromGenre } from './composer/from-genre.mjs';
import { composeTrap } from './composer/trap.mjs';
import { composeJrock } from './composer/jrock.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');

// 全局渲染选项（main() 里从命令行解析）：--key 移调、--bits 16|24 位深、--loud 商业响度预设
let KEY_TARGET = null;
let OUT_BITS = 16;
let LOUD_MODE = false;

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : def;
}

// --key：整曲移调。曲式/和声度数不变，只把所有音的音高平移，
// 解决"五首全在 D/A 两个调"的专辑同质问题（v1.39）。
const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function parseKey(s) {
  if (s == null) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d+)$/.exec(s.trim());
  if (!m) return null;
  let pc = NOTE_PC[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  return 12 * (parseInt(m[3], 10) + 1) + pc;
}
function transposeScore(score, targetKey) {
  if (targetKey == null || score.keyMidi == null) return score;
  const semis = targetKey - score.keyMidi;
  if (!semis) return score;
  for (const n of score.notes) if (typeof n.midi === 'number') n.midi += semis;
  score.keyMidi += semis;
  if (score.harmony) for (const h of score.harmony) if (h && typeof h.root === 'number') h.root += semis;
  // 移调后音域可能越界：只告警，不偷偷改音（改音等于改和声）
  const lo = Math.min(...score.notes.filter(n => typeof n.midi === 'number').map(n => n.midi));
  const hi = Math.max(...score.notes.filter(n => typeof n.midi === 'number').map(n => n.midi));
  if (lo < 21 || hi > 108) console.log(`    ⚠ 移调后音域 ${lo}–${hi} 超出钢琴范围，检查采样覆盖`);
  return score;
}

function renderOne(score, lib, tag) {
  if (KEY_TARGET != null) score = transposeScore(score, KEY_TARGET);
  if (KEY_TARGET != null) tag += `_key${KEY_TARGET}`;
  if (LOUD_MODE) {
    tag += '_loud';
    score = {
      ...score,
      masterOverrides: {
        ...(score.masterOverrides || {}),
        targetLufs: -10.0,
        truePeakDb: -1.0,
        drive: 0.12,
        compress: { threshold: -10, ratio: 3.0, kneeDb: 6, attack: 0.005, release: 0.09 },
      },
    };
  }
  process.stdout.write(`  ${tag}: ${score.notes.length} notes, ${score.duration.toFixed(1)}s ... `);
  const t = Date.now();
  const audio = renderScore(score, { library: lib });
  const wav = OUT_BITS === 24 ? encodeWav24(audio) : encodeWav16(audio);
  const file = join(OUT, `${tag}${OUT_BITS === 24 ? '.hq' : ''}.wav`);
  writeFileSync(file, wav);
  writeFileSync(join(OUT, `${tag}.score.json`), JSON.stringify({
    name: tag, tempo: score.tempo, barSec: score.barSec || (60 / score.tempo) * 4, mix: score.mix,
    masterOverrides: score.masterOverrides || null,
    pieceGainOverrides: score.pieceGainOverrides || null,
    meter: score.meter || '4/4', barBeats: score.barBeats || 4,
    bars: score.bars || null,
    // 调式与主音：analyze_harmony 要靠它决定罗马数字的大小写（小调的 V 是大三）
    scale: score.scale, keyMidi: score.keyMidi,
    // dynamics / sidechain 要落盘：验收工具（audit_genre）和分轨诊断都要读它，
    // 否则"段落动态差"只能在力度里找，而动态已经搬到增益曲线上了。
    dynamics: score.dynamics, sidechain: score.sidechain,
    // harmony：逐小节的和弦网格（deg + 质量 + 色彩）。analyze_harmony 要读它。
    harmony: score.harmony || null,
    // fills：过门记录（bar + 名称 + 段落角色）。check_fills 要读它，
    // 否则"段落交界有没有过门"只能靠听。
    fills: score.fills || null,
    sections: score.sections || [], notes: score.notes,
  }));
  const s = audio.stats;
  console.log(`${((Date.now() - t) / 1000).toFixed(1)}s`);
  console.log(`    -> ${file}`);
  console.log(`    峰值 ${(s.peak).toFixed(2)}  RMS ${s.rmsDb.toFixed(1)} dB  ` +
              `压缩 ${s.gainReductionDb != null ? s.gainReductionDb.toFixed(1) : 0} dB  ` +
              `响度补偿 ${s.loudnessGainDb != null ? s.loudnessGainDb.toFixed(1) : 0} dB`);
  if (s.lufs != null) {
    console.log(`    LUFS ${s.lufs.toFixed(1)}（目标 ${s.target ?? '—'}）  真峰 ${s.truePeakDb.toFixed(2)} dBTP` +
                `（目标 ≤ ${s.targetTruePeakDb}）`);
  }
  console.log(`    音符 ${s.notes}  声部 ${s.instruments.length}  演奏法处理 ${s.phrased || 0} 音`);
  console.log(`    使用乐器: ${s.instruments.join(', ')}`);
  // v1.38：采样兜底必须是 0。非 0 说明这个音没拿到采样、被正弦顶替了，
  // 听感上"某件乐器不对"而 verify 的阈值一条都不会触发——所以在这里显式告警。
  if (s.sampleFallbacks > 0) {
    console.log(`    ⚠ 采样缺失 ${s.sampleFallbacks} 音（已落合成兜底）——先跑 npm run check:samples`);
  }
  return { file, stats: s };
}

function main() {
  mkdirSync(OUT, { recursive: true });
  const lib = new SampleLibrary();  const stats = lib.stats();
  console.log(`采样库: ${stats.length} banks / ${stats.reduce((a, b) => a + b.files, 0)} files`);
  console.log(`  多力度层 banks: ${stats.filter(s => s.vels > 1).length}, 多根音 banks: ${stats.filter(s => s.roots > 1).length}`);

  const rawWhich = process.argv[2];
  const which = rawWhich && !rawWhich.startsWith('--') ? rawWhich : null;
  const seedArg = arg('seed', null);
  const seed = seedArg == null ? (Date.now() % 1000000) : parseInt(seedArg, 10);
  console.log(`seed: ${seed}（用 --seed N 可复现）`);
  KEY_TARGET = parseKey(arg('key', null));
  OUT_BITS = parseInt(arg('bits', '16'), 10) === 24 ? 24 : 16;
  LOUD_MODE = process.argv.includes('--loud');
  if (KEY_TARGET != null) console.log(`移调: --key -> MIDI ${KEY_TARGET}（文件名带 _key 后缀）`);
  if (OUT_BITS === 24) console.log('输出: 24bit PCM（文件名带 .hq 后缀）');
  if (LOUD_MODE) console.log('母带: --loud 商业响度预设（目标 -10.0 LUFS / ≤ -1 dBTP，文件名带 _loud 后缀）');

  const only = which && which !== 'all' ? which : null;
  const want = (name) => !only || only === name;

  if (want('pop')) {
    console.log('\n[流行]');
    const meter = arg('meter', '4/4');
    const tag = meter === '4/4' ? 'pop' : `pop_${meter.replace('/', '-')}`;
    renderOne(composePop({ seed, tempo: 96, meter }), lib, tag);
  }
  if (want('orch')) {
    console.log('\n[交响]');
    const meter = arg('meter', '4/4');
    const tag = meter === '4/4' ? 'orchestra' : `orchestra_${meter.replace('/', '-')}`;
    renderOne(composeOrchestra({ seed, tempo: 72, meter }), lib, tag);
  }
  if (want('trap')) {
    console.log('\n[国风 Trap]');
    const meter = arg('meter', '4/4');
    const tag = meter === '4/4' ? 'trap' : `trap_${meter.replace('/', '-')}`;
    renderOne(composeTrap({ seed, tempo: 88, meter }), lib, tag);
  }
  // 规格驱动：node src/index.mjs genre jRock --seed 3
  const genreArg = arg('genre', null);
  if (want('genre') || genreArg) {
    const id = genreArg || 'jRock';
    console.log(`\n[曲风：${id}]`);
    const t = arg('tempo', null);
    const m = arg('meter', null);
    const sc = composeFromGenre(id, { seed, tempo: t ? parseInt(t, 10) : undefined, meter: m || undefined });
    renderOne(sc, lib, `genre_${id}`);
  }
  if (want('tide')) {
    console.log('\n[潮汐 · 6/8 抒情]');
    const m = arg('meter', '6/8');
    const t = parseInt(arg('tempo', '168'), 10);
    renderOne(composeTide({ seed, tempo: t, meter: m }), lib, `tide_${m.replace('/', '-')}_${t}`);
  }
  if (want('ember')) {
    console.log('\n[烬灯 · 6/8 抒情]');
    const m = arg('meter', '6/8');
    const t = parseInt(arg('tempo', '152'), 10);
    renderOne(composeEmber({ seed, tempo: t, meter: m }), lib, `ember_${m.replace('/', '-')}_${t}`);
  }
  if (want('jrock')) {
    console.log('\n[日式轻摇滚]');
    // v1.23：--meter 只对 jrock 生效（其余三首的律动表仍是 4/4 手写）。
    // 非 4/4 时文件名带拍号后缀，避免覆盖基准 jrock.wav / jrock.score.json。
    const meter = arg('meter', '4/4');
    // --tempo 同理：8/8 的"拍"是八分音符，168 的八分会听起来比 4/4@168 慢一倍，
    // 想同速要标 336。这个换算必须由调用方决定，引擎不替人猜。
    const tempo = parseInt(arg('tempo', '168'), 10);
    const tag = meter === '4/4' && tempo === 168 ? 'jrock' : `jrock_${meter.replace('/', '-')}_${tempo}`;
    renderOne(composeJrock({ seed, tempo, meter }), lib, tag);
  }
}

main();
