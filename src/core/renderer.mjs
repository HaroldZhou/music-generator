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
import { measureSections, buildGainPoints, applyGainCurve } from './automation.mjs';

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

  // sidechain：被让路的声部单独渲一条总线，之后按底鼓起音把它的电平压下去再合并。
  // 底鼓和贝斯的基频都在 70–120Hz，撞在一起就"发闷"；业界做法不是把贝斯整体调小
  // 或高通削薄（那会丢能量），而是在底鼓落下的瞬间让贝斯退 2–3dB，鼓一过立刻回来。
  const sc = score.sidechain;
  const duckBus = sc ? [new Float32Array(total), new Float32Array(total)] : null;
  const duckSend = sc ? [new Float32Array(total), new Float32Array(total)] : null;

  const notes = score.notes.slice().sort((a, b) => a.start - b.start);
  let done = 0;
  const t0 = Date.now();
  for (const n of notes) {
    const isDucked = duckBus && n.inst === sc.target;
    renderNote(isDucked
      ? { sr, total, lib: opts.library, out: duckBus, send: duckSend }
      : ctx, n);
    done++;
    if (opts.onProgress && done % 200 === 0) {
      opts.onProgress(done / notes.length);
    }
  }

  // 合并被让路的声部
  if (duckBus) {
    const depth = Math.pow(10, -(sc.depthDb ?? 3) / 20);
    const atk = Math.max(1e-4, sc.attack ?? 0.005);
    const rel = Math.max(0.01, sc.release ?? 0.09);
    const onsets = notes
      .filter((n) => n.inst === (sc.source || 'drums') && (!sc.piece || n.piece === sc.piece))
      .map((n) => n.start)
      .sort((a, b) => a - b);
    let oi = -1;
    for (let i = 0; i < total; i++) {
      const t = i / sr;
      while (oi + 1 < onsets.length && onsets[oi + 1] <= t) oi++;
      let g = 1;
      if (oi >= 0) {
        const dt = t - onsets[oi];
        // 起音段线性压下去，之后指数回弹
        const a = Math.min(1, dt / atk);
        const r = Math.exp(-dt / rel);
        g = 1 - (1 - depth) * a * r;
      }
      out[0][i] += duckBus[0][i] * g;
      out[1][i] += duckBus[1][i] * g;
      send[0][i] += duckSend[0][i] * g;
      send[1][i] += duckSend[1][i] * g;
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

  // 音量自动化：按段落目标做 gain riding（见 automation.mjs 顶部说明）。
  // 放在混响之后、母带之前 —— 量的是"实际听到的响度"，推的是总推子。
  let automation = null;
  if (score.dynamics && score.dynamics.targets && (score.sections || []).length) {
    const barSec = (60 / (score.tempo || 120)) * 4;
    const measured = measureSections(out, sr, score.sections, barSec);
    const pts = buildGainPoints(score.sections, measured, score.dynamics.targets, {
      barSec,
      riseBars: score.dynamics.riseBars ?? 1.5,
      fallBars: score.dynamics.fallBars ?? 0.4,
      chorusDb: score.dynamics.chorusDb ?? 0,
    });
    applyGainCurve(out, sr, pts, {
      inSec: score.dynamics.fadeInSec ?? 0.03,
      outSec: score.dynamics.fadeOutSec ?? 0,
      outAt: score.dynamics.fadeOutAt,
    });
    automation = {
      measured: measured.map((v) => +v.toFixed(1)),
      correction: score.sections.map((s, i) => ({
        name: s.name, db: +(pts.find((p) => Math.abs(p.t - s.startBar * barSec) < 1e-6)?.db ?? 0).toFixed(1),
      })),
    };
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
      automation,
    },
  };
}
