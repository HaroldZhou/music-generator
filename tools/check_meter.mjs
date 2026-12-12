/**
 * 拍号验收（v1.23 / M23）
 *
 * 两类用途：
 *   1. `node tools/check_meter.mjs out/jrock.score.json` —— 校验一份谱的拍号自洽性
 *   2. `node tools/check_meter.mjs --grooves` —— 打印九种拍号的派生律动表
 *
 * 为什么要单独一个工具：`verify.mjs` 只看 WAV 的频段/动态，拍号错了它一声不响。
 * 3/4 的谱如果按 4 拍算小节，段落自动化的 S 曲线会整段错位，段落交界处出现
 * 半小节的"台阶"——这在频谱上看不出来，只能从谱面数据查。
 *
 * 检查五项：
 *   - meter 是否在 theory.METERS 里
 *   - barBeats 是否等于 spec.barBeats
 *   - barSec 是否等于 spec.beats × 60/tempo（容差 1e-6）
 *   - 每个段落的 startBar 累加是否与 sections 顺序一致
 *   - 最后一个音符是否落在 duration 之内（否则尾部被截）
 */
import { readFileSync } from 'node:fs';
import { METERS, meterSpec, grooveFromMeter } from '../src/composer/theory.mjs';

const EPS = 1e-6;

function checkScore(path) {
  const s = JSON.parse(readFileSync(path, 'utf8'));
  const issues = [];
  const meter = s.meter || '4/4';

  if (!METERS[meter]) {
    issues.push(`meter "${meter}" 不在 METERS 里（支持：${Object.keys(METERS).join(' ')}）`);
    return { path, meter, issues };
  }
  const spec = meterSpec(meter);
  const tempo = s.tempo || 120;
  const wantBarSec = (spec.beats * 60) / tempo;

  if (s.barBeats != null && Math.abs(s.barBeats - spec.barBeats) > EPS) {
    issues.push(`barBeats ${s.barBeats} ≠ spec ${spec.barBeats}`);
  }
  if (s.barSec != null && Math.abs(s.barSec - wantBarSec) > 1e-6) {
    issues.push(`barSec ${s.barSec.toFixed(6)} ≠ ${wantBarSec.toFixed(6)}（${spec.beats} 拍 × 60/${tempo}）`);
  }

  // 段落起点必须逐段累加，否则 renderer 的 gain riding 会切错位置
  const secs = s.sections || [];
  let bar = 0;
  for (const sec of secs) {
    if (sec.startBar != null && sec.startBar !== bar) {
      issues.push(`段落 ${sec.name} 的 startBar ${sec.startBar} ≠ 累加值 ${bar}`);
    }
    bar += sec.bars || 0;
  }
  if (s.bars != null && s.bars !== bar) issues.push(`score.bars ${s.bars} ≠ 段落之和 ${bar}`);

  // 音符越界
  const notes = s.notes || [];
  const last = notes.reduce((a, n) => Math.max(a, n.start + (n.dur || 0)), 0);
  if (s.duration != null && last > s.duration + 1e-6) {
    issues.push(`最后音符结束于 ${last.toFixed(2)}s，超出 duration ${s.duration.toFixed(2)}s`);
  }

  // 越界音符：起点必须落在 [0, duration]。这里**不能**用 `start % barSec` 判
  // "是否越过小节线"——浮点取模在小节线附近会给出 barSec−1e-9，把所有正拍都误判成越界
  // （第一版就报了 123 个假阳性）。
  let out = 0;
  if (s.duration != null) {
    for (const n of notes) if (n.start < -1e-9 || n.start > s.duration + 1e-6) out++;
  }
  if (out) issues.push(`${out} 个音符起点在 [0, duration] 之外`);

  return { path, meter, barSec: s.barSec, notes: notes.length, issues };
}

function printGrooves() {
  console.log('拍号    小节(♩)  拍单位  分组      重音            底鼓            军鼓');
  for (const m of Object.keys(METERS)) {
    const spec = meterSpec(m);
    const g = grooveFromMeter(m);
    const f = (a) => a.map((v) => v.toFixed(2).replace(/\.00$/, '')).join(' ');
    console.log(
      m.padEnd(8) +
      String(spec.barBeats).padEnd(9) +
      ('1/' + spec.unit).padEnd(8) +
      spec.grouping.join('+').padEnd(12) +
      f(spec.accents).padEnd(20) +
      f(g.kick).padEnd(20) +
      f(g.snare),
    );
  }
}

if (process.argv[2] === '--grooves') {
  printGrooves();
} else {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('用法：node tools/check_meter.mjs <score.json...> | --grooves');
    process.exit(2);
  }
  let bad = 0;
  for (const f of files) {
    const r = checkScore(f);
    const ok = r.issues.length === 0;
    if (!ok) bad++;
    const tag = (r.meter || '?').padEnd(5);
    console.log(`${ok ? '✓' : '✗'} ${r.path.padEnd(28)} ${tag} barSec ${r.barSec ? r.barSec.toFixed(3) : '—'}  ${r.notes ?? '—'} 音`);
    for (const i of r.issues) console.log(`    · ${i}`);
  }
  process.exit(bad ? 1 : 0);
}
