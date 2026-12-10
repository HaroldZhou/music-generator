/**
 * 离线渲染器：把一份乐谱（音符数组）渲染成音频。
 *
 * 与实时播放解耦——同一份乐谱既能在这里渲成 WAV 做频谱/响度验收，
 * 也能在浏览器里按同样顺序喂给 AudioBufferSource 播放，声音完全一致。
 */
import { INSTRUMENTS, MIX } from '../config/instruments.mjs';
import { renderNote } from './voice.mjs';
import { processReverb } from './reverb.mjs';
import { master } from './master.mjs';
import { applyPhrasing } from '../composer/phrasing.mjs';

/**
 * @param {{notes:Array, duration:number, sampleRate?:number, mix?:'pop'|'orch', phrasing?:boolean|object}} score
 * @param {{onProgress?:(p:number)=>void, library:any, phrasing?:boolean|object}} opts
 */
export function renderScore(score, opts) {
  const sr = score.sampleRate || 44100;
  // raw：跳过混响与母带，直接拿分轨总线。用于分轨诊断与外部 DAW 交接。
  const raw = !!opts.raw;
  const total = Math.ceil(score.duration * sr);
  const mixCfg = MIX[score.mix || 'pop'];

  // 演奏法：默认开启（乐句连奏/颤音/滑音/人性化）。谱里显式 phrasing:false 可关闭，
  // 已标记 phrased 的音符会被跳过，所以重复渲染同一份谱不会叠加处理。
  const phOpt = opts.phrasing !== undefined ? opts.phrasing : score.phrasing;
  let phrasedCount = 0;
  if (phOpt !== false) {
    phrasedCount = applyPhrasing(score, typeof phOpt === 'object' ? phOpt : {});
  }

  const out = [new Float32Array(total), new Float32Array(total)];
  const send = [new Float32Array(total), new Float32Array(total)];
  const ctx = { sr, total, lib: opts.library, out, send };

  const notes = score.notes.slice().sort((a, b) => a.start - b.start);
  let done = 0;
  const t0 = Date.now();
  for (const n of notes) {
    renderNote(ctx, n);
    done++;
    if (opts.onProgress && done % 200 === 0) {
      opts.onProgress(done / notes.length);
    }
  }

  if (raw) {
    return {
      sampleRate: sr, channels: out, length: total,
      stats: { notes: notes.length, instruments: [...new Set(notes.map(n => n.inst))] },
    };
  }

  // 混响：湿声按 mix 比例回灌
  const wet = processReverb(send, sr, mixCfg.reverb);
  const wetGain = mixCfg.reverb.mix;
  for (let i = 0; i < total; i++) {
    out[0][i] += wet[0][i] * wetGain;
    out[1][i] += wet[1][i] * wetGain;
  }

  const stats = master(out, sr, mixCfg.master);
  return {
    sampleRate: sr,
    channels: out,
    length: total,
    stats: {
      ...stats,
      notes: notes.length,
      phrased: phrasedCount,
      renderMs: Date.now() - t0,
      instruments: [...new Set(notes.map(n => n.inst))],
    },
  };
}
