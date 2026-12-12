/**
 * 乐谱 → 标准 MIDI 文件（SMF Type 1）。
 *
 * 为什么要这个：
 *  1. 这是"按别人的谱测试"和"把我们的谱丢进 DAW 用商业音源试听"的唯一通道；
 *  2. 演奏法（连奏/颤音/力度弧线）要落到 CC1/CC11 上，DAW 里的音源才认；
 *  3. 分轨导出后可以在任何宿主里单独替换某一轨音色做 A/B。
 *
 * 用法：
 *   node tools/export_midi.mjs out/pop.score.json out/pop.mid
 *   node tools/export_midi.mjs out/trap.score.json out/trap_8bars.mid --bars 8
 *   node tools/export_midi.mjs out/trap.score.json out/trap_hook.mid --from 16 --bars 8
 */
import { readFileSync, writeFileSync } from 'node:fs';

const TPQ = 480;                     // ticks per quarter note

function vlq(n) {
  const out = [n & 0x7f];
  n = Math.floor(n / 128);
  while (n > 0) { out.unshift((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  return out;
}

function chunk(id, bytes) {
  const len = bytes.length;
  return Buffer.concat([
    Buffer.from(id, 'ascii'),
    Buffer.from([(len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255]),
    Buffer.from(bytes),
  ]);
}

function meta(type, data) {
  return [0xff, type, ...vlq(data.length), ...data];
}

/** 事件排序：同 tick 时 CC 先于 noteOn，noteOff 先于 noteOn，避免卡音 */
function sortEvents(ev) {
  return ev.sort((a, b) => a.tick - b.tick || a.order - b.order);
}

function writeTrack(events, name) {
  const bytes = [];
  if (name) { bytes.push(0); bytes.push(...meta(0x03, [...Buffer.from(name, 'utf8')])); }
  let last = 0;
  for (const e of sortEvents(events)) {
    bytes.push(...vlq(Math.max(0, e.tick - last)));
    bytes.push(...e.data);
    last = e.tick;
  }
  bytes.push(0);                    // 结束标记前必须有 delta
  bytes.push(...meta(0x2f, []));
  return chunk('MTrk', bytes);
}

const DRUM_INSTS = new Set(['drums', 'trapkit', 'perc', 'timp', 'bd', 'snare', 'cym', 'tri', 'gong', 'impact', 'riser', 'braam']);

export function exportMidi(score, opts = {}) {
  const tempo = score.tempo || 96;
  const beatSec = 60 / tempo;
  const fromSec = opts.from != null ? opts.from : 0;
  const toSec = opts.to != null ? opts.to : Infinity;
  const ticksPerSec = (TPQ / beatSec);

  const notes = (score.notes || []).filter(n => n.start >= fromSec - 1e-6 && n.start < toSec - 1e-6);
  if (!notes.length) throw new Error('该时间区间内没有音符');

  // 按乐器分轨，打击乐统一到通道 10（索引 9）
  const byInst = new Map();
  for (const n of notes) {
    if (!byInst.has(n.inst)) byInst.set(n.inst, []);
    byInst.get(n.inst).push(n);
  }

  // 轨道 0：速度与拍号
  const conductor = [];
  const usecPerQuarter = Math.round(60000000 / tempo);
  conductor.push({ tick: 0, order: 0, data: meta(0x51, [(usecPerQuarter >> 16) & 255, (usecPerQuarter >> 8) & 255, usecPerQuarter & 255]) });
  // 拍号 meta（v1.23）：原来硬写 4/4，3/4 的曲子导进 DAW 会显示 4/4。
  // 0x58 四个字节：分子 / 分母的以 2 为底的幂 / MIDI clocks per metronome / 32nd per quarter
  const tsM = /^(\d+)\/(\d+)$/.exec(score.meter || '4/4') || [null, '4', '4'];
  const tsNum = parseInt(tsM[1], 10);
  const tsDen = Math.log2(parseInt(tsM[2], 10));
  conductor.push({ tick: 0, order: 1, data: meta(0x58, [tsNum, tsDen, 24, 8]) });
  const tracks = [writeTrack(conductor, score.name || 'conductor')];

  let nextCh = 0;
  const takeChannel = () => {
    while (nextCh === 9) nextCh++;          // 通道 10 留给鼓
    if (nextCh > 15) return null;
    return nextCh++;
  };

  for (const [inst, list] of byInst) {
    const isDrum = DRUM_INSTS.has(inst);
    const channel = isDrum ? 9 : takeChannel();
    if (channel == null) break;

    const ev = [];
    // 轨道名 + 通道音量（按该轨平均力度）
    const avgVel = list.reduce((a, n) => a + (n.vel != null ? n.vel : 0.7), 0) / list.length;
    ev.push({ tick: 0, order: 0, data: [0xb0 | channel, 7, Math.round(Math.min(1, avgVel) * 127)] });

    for (const n of list) {
      const on = Math.max(0, Math.round((n.start - fromSec) * ticksPerSec));
      const off = Math.max(on + 1, Math.round((n.start + Math.max(0.02, n.dur) - fromSec) * ticksPerSec));
      const vel = Math.max(1, Math.min(127, Math.round((n.vel != null ? n.vel : 0.7) * 127)));
      const key = Math.max(0, Math.min(127, n.midi | 0));

      // 表情（CC11）：演奏法算出来的句法力度落到这里，音源才认
      ev.push({ tick: on, order: 1, data: [0xb0 | channel, 11, vel] });
      // 颤音（CC1）：有 vibDepth 的音，延迟后把调制轮推上去
      if (n.vibDepth) {
        const delay = Math.round((n.vibDelay || 0.2) * ticksPerSec);
        ev.push({ tick: on, order: 1, data: [0xb0 | channel, 1, 0] });
        ev.push({ tick: on + delay, order: 1, data: [0xb0 | channel, 1, Math.min(127, Math.round(40 + n.vibDepth * 3))] });
      }
      // 滑音用弯音轮近似：起始偏移 → 0
      if (n.glideFrom) {
        const cents = n.glideFrom;
        const bend = Math.max(-8192, Math.min(8191, Math.round((cents / 200) * 8192)));
        const gt = Math.round((n.glideTime || 0.08) * ticksPerSec);
        ev.push({ tick: on, order: 1, data: [0xe0 | channel, (bend + 8192) & 127, ((bend + 8192) >> 7) & 127] });
        ev.push({ tick: on + gt, order: 1, data: [0xe0 | channel, 0, 64] });
      }

      ev.push({ tick: on, order: 2, data: [0x90 | channel, key, vel] });
      ev.push({ tick: off, order: 1, data: [0x80 | channel, key, 0] });
    }
    tracks.push(writeTrack(ev, inst));
  }

  const header = chunk('MThd', [
    0, 1,                                  // format 1
    (tracks.length >> 8) & 255, tracks.length & 255,
    (TPQ >> 8) & 255, TPQ & 255,
  ]);
  return Buffer.concat([header, ...tracks]);
}

// ── CLI ──
if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('export_midi.mjs')) {
  const [input, output] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  if (!input || !output) {
    console.error('用法: node tools/export_midi.mjs <score.json> <out.mid> [--from 秒] [--bars N]');
    process.exit(1);
  }
  const score = JSON.parse(readFileSync(input, 'utf8'));
  const argOf = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
  const tempo = score.tempo || 96;
  const barSec = (60 / tempo) * 4;
  const from = argOf('from') != null ? parseFloat(argOf('from')) : 0;
  const bars = argOf('bars') != null ? parseFloat(argOf('bars')) : null;
  const to = bars != null ? from + bars * barSec : Infinity;

  const buf = exportMidi(score, { from, to });
  writeFileSync(output, buf);
  const n = (score.notes || []).filter(x => x.start >= from - 1e-6 && x.start < to - 1e-6).length;
  console.log(JSON.stringify({
    file: output, bytes: buf.length, notes: n,
    seconds: bars != null ? +(bars * barSec).toFixed(1) : null,
    tempo, tracks: buf.readUInt16BE(10),
  }));
}
