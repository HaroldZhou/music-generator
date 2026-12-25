/**
 * 标准 MIDI 文件（SMF Type 0 / Type 1）→ 引擎乐谱 JSON（零依赖）。
 *
 * 与 tools/export_midi.mjs 互为逆过程：可把外部 MIDI 或导出的 .mid 导入为 score.json，
 * 再用 tools/render_from_score.mjs 或 renderScore() 走本引擎采样库重渲染。
 *
 * 用法：
 *   node tools/import_midi.mjs in.mid out.score.json [--mix pop]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSTRUMENTS } from '../src/config/instruments.mjs';

const DRUM_PIECE_MAP = {
  35: 'kick',
  36: 'kick',
  37: 'snare',
  38: 'snare',
  39: 'snare',
  40: 'snare',
  41: 'tomLow',
  42: 'hat',
  43: 'tomLow',
  44: 'hat',
  45: 'tomMid',
  46: 'openhat',
  47: 'tomMid',
  48: 'tomHigh',
  49: 'crash',
  50: 'tomHigh',
  51: 'crash',
  57: 'crash',
};

function readVlq(buf, pos) {
  let val = 0;
  let b = 0;
  do {
    if (pos.i >= buf.length) throw new Error('MIDI VLQ 越界');
    b = buf[pos.i++];
    val = (val << 7) | (b & 0x7f);
  } while (b & 0x80);
  return val;
}

function buildTempoMap(tempoEvents, tpq) {
  const sorted = tempoEvents
    .slice()
    .sort((a, b) => a.tick - b.tick);
  if (!sorted.length || sorted[0].tick > 0) {
    sorted.unshift({ tick: 0, usec: 500000 }); // 默认 120 BPM
  }
  const segs = [];
  let accSec = 0;
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    if (i > 0) {
      const prev = sorted[i - 1];
      accSec += ((cur.tick - prev.tick) / tpq) * (prev.usec / 1e6);
    }
    segs.push({ tick: cur.tick, sec: accSec, usec: cur.usec });
  }
  return segs;
}

function tickToSec(tick, tempoMap, tpq) {
  let seg = tempoMap[0];
  for (let i = 1; i < tempoMap.length; i++) {
    if (tempoMap[i].tick <= tick) seg = tempoMap[i];
    else break;
  }
  return seg.sec + ((tick - seg.tick) / tpq) * (seg.usec / 1e6);
}

/**
 * 解析 SMF Type 0 / Type 1 Buffer，返回引擎可用 score 对象。
 */
export function importMidi(buf, opts = {}) {
  if (buf.length < 14 || buf.toString('ascii', 0, 4) !== 'MThd') {
    throw new Error('不是有效的标准 MIDI 文件（缺少 MThd 头）');
  }
  const hdrLen = buf.readUInt32BE(4);
  const format = buf.readUInt16BE(8);
  const numTracks = buf.readUInt16BE(10);
  const division = buf.readUInt16BE(12);
  if (format > 1) throw new Error(`暂不支持 SMF Format ${format}（仅支持 0/1）`);
  if (division & 0x8000) throw new Error('暂不支持 SMPTE 时间码 MIDI（仅支持 TPQ）');
  const tpq = division;

  let offset = 8 + hdrLen;
  const tempoEvents = [];
  let meter = '4/4';
  let tsNum = 4;
  let tsDen = 4;
  const rawNotes = [];
  let conductorName = null;

  for (let t = 0; t < numTracks; t++) {
    if (offset + 8 > buf.length || buf.toString('ascii', offset, offset + 4) !== 'MTrk') {
      throw new Error(`第 ${t} 轨缺少 MTrk 头`);
    }
    const trkLen = buf.readUInt32BE(offset + 4);
    const trkEnd = Math.min(buf.length, offset + 8 + trkLen);
    const pos = { i: offset + 8 };
    offset += 8 + trkLen;

    let tick = 0;
    let runningStatus = 0;
    let trackName = null;
    const active = new Map(); // `${ch}|${key}` -> [{ tick, vel }]

    const closeNote = (ch, key, endTick) => {
      const k = `${ch}|${key}`;
      const stack = active.get(k);
      if (!stack || !stack.length) return;
      const on = stack.shift();
      rawNotes.push({
        track: t,
        trackName,
        ch,
        midi: key,
        vel: on.vel / 127,
        startTick: on.tick,
        endTick: Math.max(on.tick + 1, endTick),
      });
    };

    while (pos.i < trkEnd) {
      const delta = readVlq(buf, pos);
      tick += delta;
      if (pos.i >= trkEnd) break;

      let status = buf[pos.i];
      if (status < 0x80) {
        if (!runningStatus) throw new Error(`第 ${t} 轨遇到无效 running status`);
        status = runningStatus;
      } else {
        pos.i++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = buf[pos.i++];
        const len = readVlq(buf, pos);
        const data = buf.subarray(pos.i, pos.i + len);
        pos.i += len;
        if (metaType === 0x03) {
          trackName = data.toString('utf8').trim();
          if (t === 0) conductorName = trackName;
        } else if (metaType === 0x51 && len === 3) {
          const usec = (data[0] << 16) | (data[1] << 8) | data[2];
          if (usec > 0) tempoEvents.push({ tick, usec });
        } else if (metaType === 0x58 && len >= 2) {
          tsNum = data[0];
          tsDen = 1 << data[1];
          meter = `${tsNum}/${tsDen}`;
        } else if (metaType === 0x2f) {
          break;
        }
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVlq(buf, pos);
        pos.i += len;
      } else {
        const hi = status & 0xf0;
        const ch = status & 0x0f;
        if (hi === 0xc0 || hi === 0xd0) {
          pos.i += 1;
        } else {
          const d1 = buf[pos.i++];
          const d2 = buf[pos.i++];
          if (hi === 0x90 && d2 > 0) {
            const k = `${ch}|${d1}`;
            if (!active.has(k)) active.set(k, []);
            active.get(k).push({ tick, vel: d2 });
          } else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) {
            closeNote(ch, d1, tick);
          }
        }
      }
    }

    // 防止未闭合音符丢失
    for (const [k, stack] of active) {
      const [chS, keyS] = k.split('|');
      while (stack.length) closeNote(parseInt(chS, 10), parseInt(keyS, 10), tick);
    }
  }

  const tempoMap = buildTempoMap(tempoEvents, tpq);
  const tempo = Math.round(60000000 / tempoMap[0].usec);
  const barBeats = tsNum * (4 / tsDen);
  const barSec = barBeats * (60 / tempo);

  const notes = rawNotes
    .map((n) => {
      const start = tickToSec(n.startTick, tempoMap, tpq);
      const end = tickToSec(n.endTick, tempoMap, tpq);
      const dur = Math.max(0.02, end - start);
      const nameHit = n.trackName && INSTRUMENTS[n.trackName] ? n.trackName : null;
      const inst = nameHit || (n.ch === 9 ? 'drums' : 'piano');
      const out = {
        inst,
        midi: n.midi,
        start: +start.toFixed(5),
        dur: +dur.toFixed(5),
        vel: +Math.max(0.05, Math.min(1, n.vel)).toFixed(4),
      };
      if (inst === 'drums' || inst === 'trapkit') {
        const piece = DRUM_PIECE_MAP[n.midi];
        if (piece) out.piece = piece;
      }
      return out;
    })
    .sort((a, b) => a.start - b.start || a.midi - b.midi);

  const endSec = notes.reduce((m, n) => Math.max(m, n.start + n.dur), 0);
  const bars = Math.max(1, Math.ceil(endSec / barSec));

  return {
    name: opts.name || conductorName || 'imported_midi',
    mix: opts.mix || 'pop',
    tempo,
    meter,
    barBeats,
    barSec: +barSec.toFixed(6),
    bars,
    duration: +(bars * barSec + 2.5).toFixed(3),
    sections: [{ name: 'main', bars, startBar: 0 }],
    notes,
  };
}

function main() {
  const args = process.argv.slice(2);
  const inFile = args.find((a) => !a.startsWith('--'));
  const outFile = args.filter((a) => !a.startsWith('--'))[1];
  const mixIdx = args.indexOf('--mix');
  const mix = mixIdx > 0 ? args[mixIdx + 1] : 'pop';

  if (!inFile || !outFile) {
    console.error('用法: node tools/import_midi.mjs <in.mid> <out.score.json> [--mix pop|rock|wide|orch]');
    process.exit(1);
  }
  const buf = readFileSync(inFile);
  const score = importMidi(buf, { mix, name: basename(inFile, '.mid') });
  writeFileSync(outFile, JSON.stringify(score));
  const insts = [...new Set(score.notes.map((n) => n.inst))];
  console.log(`已导入 ${inFile} -> ${outFile}`);
  console.log(`  速度 ${score.tempo} BPM  拍号 ${score.meter}  ${score.bars} 小节  ${score.notes.length} 音  乐器: ${insts.join(', ')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
