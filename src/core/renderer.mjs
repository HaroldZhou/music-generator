/**
 * 离线渲染器：把一份乐谱（音符数组）渲染成音频。
 *
 * 与实时播放解耦——同一份乐谱既能在这里渲成 WAV 做频谱/响度验收，
 * 也能在浏览器里按同样顺序喂给 AudioBufferSource 播放，声音完全一致。
 */
import { INSTRUMENTS, MIX } from '../config/instruments.mjs';
import { renderNote } from './voice.mjs';
import { processReverb } from './reverb.mjs';
import { master, compress } from './master.mjs';
import { processGuitarAmpCab } from './dsp.mjs';
import { applyPhrasing } from '../composer/phrasing.mjs';
import { measureSections, buildGainPoints, applyGainCurve } from './automation.mjs';

/** 分轨的键：套鼓按件拆开（底鼓/军鼓/踩镲是三个完全不同的东西），其余一件一轨。 */
export const stemKeyOf = (n) => (n.piece ? n.inst + ':' + n.piece : n.inst);

/**
 * @param {{notes:Array, duration:number, sampleRate?:number, mix?:'pop'|'orch', phrasing?:boolean|object}} score
 * @param {{onProgress?:(p:number)=>void, library:any, phrasing?:boolean|object,
 *          stems?:boolean}} opts
 */
export function renderScore(score, opts) {
  const sr = score.sampleRate || 44100;
  // v1.38：每次渲染从同一个 RR（round-robin）起点开始。
  // rrCursor 是采样库实例上的跨渲染状态，"一个进程连渲七首"与"单曲渲染"因此
  // 不是同一份音频（实测 RMS 0.1dB / 质心 1Hz 差异）。先清零，让曲目之间互不影响。
  const lib = opts.library;
  if (lib && typeof lib.resetRR === 'function') lib.resetRR();
  const fbBefore = lib && lib.noteFallbacks ? lib.noteFallbacks : 0;
  // raw：跳过混响与母带，直接拿分轨总线。用于分轨诊断与外部 DAW 交接。
  const raw = !!opts.raw;
  // skipMaster：只跳过母带，保留混响与总线 EQ。
  // v1.25（M21）加的：参数搜索要"渲染一次 premaster、母带跑 N 遍"，
  // 而 raw 会把混响也一起跳过，那就不是母带的输入了。
  const skipMaster = !!opts.skipMaster;
  const total = Math.ceil(score.duration * sr);
  // 曲目级母带覆盖：同一套混响/宽度可以配不同的响度目标。
  // tide/ember 与交响共用 'orch' 的长混响，但它们是流行抒情曲，不该按交响的 −18 LUFS 交付。
  // 注意要浅拷贝：直接改 MIX 里的对象会污染后续渲染（七首连渲时顺序相关）。
  const baseMix = MIX[score.mix || 'pop'];
  const mixCfg = score.masterOverrides
    ? { ...baseMix, master: { ...baseMix.master, ...score.masterOverrides } }
    : baseMix;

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

  // 分轨捕获（v1.16，O19）。
  //
  // 为什么是"一遍过、同时写多条 bus"，而不是"每轨单独渲一遍再相加"：
  // 后者看着更省内存，但采样库的 RR（round-robin）游标是**跨音符累积**的实例状态，
  // 键是 `bank|root|vel`——踩镲与开镲共用 hihat bank、三个通鼓共用 tom bank，
  // 所以整轨渲染时它们是交错推进的，逐轨渲染时各推各的，轮播位整体错开。
  // 实测残差只有 −53dB RMS（听不出来），但峰值 −1.2dBFS、能量全落在 4k/8k，
  // 也就是"每一片镲都换成了另一个采样"，而电平表上看不出任何异常。
  // 一遍过之后分轨与整轨是同一批采样、同一个侧链、同一条自动化，误差只剩 float32 舍入。
  const stemBuf = opts.stems ? new Map() : null;
  const bufFor = (key) => {
    let b = stemBuf.get(key);
    if (!b) { b = [new Float32Array(total), new Float32Array(total)]; stemBuf.set(key, b); }
    return b;
  };

  // 鼓组房间声（v1.15，O11 的第一块：给鼓单开一条总线）。
  //
  // 为什么需要：backlog §20.5 已确认"高频偏响 4.2dB + 占空比 78% vs 90% + 平坦度 10 倍"
  // 是同一件事——**没有鼓组房间声**。主歌 8 分闭镲间隔 357ms，闭镲采样 90ms 就衰完，
  // 中间 267ms 完全空白。真实鼓组录音里房间反射会在这段空隙留下尾巴，高频就连续了。
  //
  // 为什么必须是"单独一条短混响"，不能把鼓也送主混响：
  // 主混响 RT60 1.2–3.2s、湿声只切 300Hz 以下，鼓送进去会变成两件坏事——
  // 底鼓的低频尾巴叠成一团"轰"（没有音头），而 1.2s 的尾巴盖的是整小节、不是 267ms 的空隙，
  // 听感是"糊"而不是"连"。鼓组房间声的特征是**短、亮、低电平**：RT60 ≈ 0.3s、高频保留、mix 15–20%。
  //
  // 干声不进任何处理：鼓的瞬态不能被软化，所以 drumBus 的干声原样加回主输出，
  // 只有 drumSend 走房间混响。
  const drumRoomCfg = mixCfg.drumRoom;
  const useDrumRoom = drumRoomCfg && !raw;
  const isDrum = (n) => INSTRUMENTS[n.inst] && INSTRUMENTS[n.inst].kind === 'drumkit';
  // 鼓干声总线：不分轨时用一条公共 buffer；分轨时每件鼓自己一条，
  // 最后求和回主输出（求和结果与公共 buffer 完全等价）。
  const drumBus = useDrumRoom && !stemBuf ? [new Float32Array(total), new Float32Array(total)] : null;
  const drumSend = useDrumRoom ? [new Float32Array(total), new Float32Array(total)] : null;

  // sidechain：被让路的声部单独渲一条总线，之后按底鼓起音把它的电平压下去再合并。
  // 底鼓和贝斯的基频都在 70–120Hz，撞在一起就"发闷"；业界做法不是把贝斯整体调小
  // 或高通削薄（那会丢能量），而是在底鼓落下的瞬间让贝斯退 2–3dB，鼓一过立刻回来。
  // music bus（v1.28，M20）：除鼓和"被侧链让路的贝斯"之外的所有声部走一条独立母线，
  // 母线级做一次温和的 glue 压缩 + 电平修剪，再并入主输出。
  //
  // 为什么需要：现在所有非鼓声部直接加进 out，等于"吉他和钢琴、pad、弦乐共用一条
  // 没有任何处理的线"。真实混音里 music bus 是一级独立处理——它的作用是让
  // 键盘/吉他/弦乐作为一个整体被压住（glue），而不是跟鼓挤在总线上被同一个压缩器处理。
  //
  // 注意 glue 的参数必须"慢起、低比"：attack 30ms 让瞬态过去，ratio 1.8 只做咬合。
  // 用快起高比会把钢琴的起音压平，那正是 v1.12 花很大力气才避免的事。
  const musicCfg = mixCfg.musicBus;
  const musicBus = musicCfg ? [new Float32Array(total), new Float32Array(total)] : null;
  const musicSend = musicCfg ? [new Float32Array(total), new Float32Array(total)] : null;

  const sc = score.sidechain;
  const duckBus = sc ? [new Float32Array(total), new Float32Array(total)] : null;
  const duckSend = sc ? [new Float32Array(total), new Float32Array(total)] : null;

  // 电吉他音箱总线（v1.41）：同一件带 ampBus 的乐器（如 egtr）先各自累加干净 DI 再统一过音箱+箱体，
  // 保证多弦强力和弦之间产生真实的互调失真与 2–4kHz 箱体共振，同时分轨抵消仍严格对齐。
  const ampBuses = new Map();
  const ampBusFor = (n) => {
    const key = stemKeyOf(n);
    let ab = ampBuses.get(key);
    if (!ab) {
      const def = INSTRUMENTS[n.inst];
      ab = {
        buf: [new Float32Array(total), new Float32Array(total)],
        drive: new Float32Array(total),
        sendAmt: (def && def.send) || 0,
      };
      ampBuses.set(key, ab);
    }
    return ab;
  };

  const notes = score.notes.slice().sort((a, b) => a.start - b.start);
  let done = 0;
  const t0 = Date.now();
  for (const n of notes) {
    const isDucked = duckBus && n.inst === sc.target;
    let busCtx = ctx;
    if (isDucked) {
      busCtx = { sr, total, lib: opts.library, out: duckBus, send: duckSend };
    } else if (n.ampBus && !isDrum(n)) {
      const ab = ampBusFor(n);
      const s0 = Math.max(0, Math.round(n.start * sr));
      const s1 = Math.min(total, Math.round((n.start + (n.dur || 0.5) + 0.3) * sr));
      const drv = n.drive || 0;
      for (let k = s0; k < s1; k++) if (drv > ab.drive[k]) ab.drive[k] = drv;
      busCtx = { sr, total, lib: opts.library, out: ab.buf, send: null };
    } else if (drumSend && isDrum(n)) {
      busCtx = { sr, total, lib: opts.library, out: drumBus || bufFor(stemKeyOf(n)), send: drumSend };
    } else if (musicBus && !isDrum(n)) {
      busCtx = stemBuf
        ? { sr, total, lib: opts.library, out: bufFor(stemKeyOf(n)), send: musicSend }
        : { sr, total, lib: opts.library, out: musicBus, send: musicSend };
    } else if (stemBuf) {
      busCtx = { sr, total, lib: opts.library, out: bufFor(stemKeyOf(n)), send };
    }
    const pg = score.pieceGainOverrides && n.piece ? score.pieceGainOverrides[n.piece] : null;
    renderNote(busCtx, pg != null ? { ...n, gain: (n.gain != null ? n.gain : 1) * pg } : n);
    done++;
    if (opts.onProgress && done % 200 === 0) {
      opts.onProgress(done / notes.length);
    }
  }

  for (const [key, ab] of ampBuses) {
    processGuitarAmpCab(ab.buf, ab.drive, sr);
    const dst = stemBuf ? bufFor(key) : (musicBus || out);
    const sDst = musicSend || send;
    for (let i = 0; i < total; i++) {
      const l = ab.buf[0][i], r = ab.buf[1][i];
      dst[0][i] += l;
      dst[1][i] += r;
      if (ab.sendAmt) {
        sDst[0][i] += l * ab.sendAmt;
        sDst[1][i] += r * ab.sendAmt;
      }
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
    // 被让路的声部本身也是一条分轨，必须带上同一条压缩曲线，否则相加对不上整轨。
    const duckStem = stemBuf ? bufFor(stemKeyOf({ inst: sc.target })) : null;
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
      const l = duckBus[0][i] * g;
      const r = duckBus[1][i] * g;
      // 分轨模式下只写进该声部自己的 buffer，最后统一求和回主输出（避免重复计入）。
      if (duckStem) { duckStem[0][i] += l; duckStem[1][i] += r; }
      else { out[0][i] += l; out[1][i] += r; }
      send[0][i] += duckSend[0][i] * g;
      send[1][i] += duckSend[1][i] * g;
    }
  }

  // music bus：先 glue 压缩，再按 gain 修剪，最后并入主输出。
  // 顺序不能反——先修剪再压缩，压缩器看到的电平就不是设计电平了。
  //
  // v1.38：分轨模式必须让 sum(stems) 仍然等于 premaster。母线压缩是"求和之后"的运算，
  // 如果只把压缩后的 musicBus 加进 out、而每条 stem 还是压缩前的干声，就会得到
  // **premaster 里音乐声部被算了两遍**（实测抵消残差 −21dB、峰值 +0.6dB，而验收口径是
  // −90dB 以下）。修法：把压缩增益曲线抽出来，对每条分轨套同一个标量曲线——
  // 标量增益是线性的，"逐轨乘完再相加" 与 "相加后乘一次" 完全等价。
  if (musicBus) {
    // 分轨模式下 musicBus 是空的（声音都在各 stem 里），先把它们求和回来
    if (stemBuf) {
      for (const [key, ch] of stemBuf) {
        if (key.startsWith('drums')) continue;   // 鼓不进 music bus
        for (let i = 0; i < total; i++) {
          musicBus[0][i] += ch[0][i];
          musicBus[1][i] += ch[1][i];
        }
      }
    }
    const g = musicCfg.gain != null ? musicCfg.gain : 1;
    const glueGain = stemBuf ? new Float32Array(total).fill(1) : null;
    if (musicCfg.glue) compress(musicBus[0], musicBus[1], sr, musicCfg.glue, glueGain || undefined);
    if (stemBuf) {
      // 同一条 glue 曲线（× music gain）逐轨应用；musicSend 也要套同一条曲线，
      // 否则混响湿声与干声的比例会变，_reverb 分轨也就对不上总输出。
      for (const [key, ch] of stemBuf) {
        if (key.startsWith('drums')) continue;
        for (let i = 0; i < total; i++) {
          const k = glueGain[i] * g;
          ch[0][i] *= k;
          ch[1][i] *= k;
        }
      }
      for (let i = 0; i < total; i++) {
        const k = glueGain[i] * g;
        musicSend[0][i] *= k;
        musicSend[1][i] *= k;
        send[0][i] += musicSend[0][i];
        send[1][i] += musicSend[1][i];
      }
    } else {
      for (let i = 0; i < total; i++) {
        out[0][i] += musicBus[0][i] * g;
        out[1][i] += musicBus[1][i] * g;
        send[0][i] += musicSend[0][i] * g;
        send[1][i] += musicSend[1][i] * g;
      }
    }
  }

  // 鼓总线：干声原样回主输出，房间湿声单独一条
  let drumRoomWet = null;
  if (drumSend) {
    if (drumBus) {
      for (let i = 0; i < total; i++) {
        out[0][i] += drumBus[0][i];
        out[1][i] += drumBus[1][i];
      }
    }
    const rg = drumRoomCfg.mix ?? 0.18;
    const w = processReverb(drumSend, sr, drumRoomCfg);
    drumRoomWet = [new Float32Array(total), new Float32Array(total)];
    for (let i = 0; i < total; i++) {
      drumRoomWet[0][i] = w[0][i] * rg;
      drumRoomWet[1][i] = w[1][i] * rg;
      out[0][i] += drumRoomWet[0][i];
      out[1][i] += drumRoomWet[1][i];
    }
  }

  // 分轨模式：所有干声 bus 求和回主输出（此时 out 里只有鼓房间湿声）
  if (stemBuf) {
    for (const b of stemBuf.values()) {
      for (let i = 0; i < total; i++) {
        out[0][i] += b[0][i];
        out[1][i] += b[1][i];
      }
    }
  }

  if (raw) {
    return {
      sampleRate: sr, channels: out, length: total,
      stats: {
        notes: notes.length,
        instruments: [...new Set(notes.map(n => n.inst))],
        sampleFallbacks: (lib && lib.noteFallbacks ? lib.noteFallbacks : 0) - fbBefore,
      },
    };
  }

  // 混响：湿声按 mix 比例回灌
  const wet = processReverb(send, sr, mixCfg.reverb);
  const wetGain = mixCfg.reverb.mix;
  const reverbReturn = [new Float32Array(total), new Float32Array(total)];
  for (let i = 0; i < total; i++) {
    reverbReturn[0][i] = wet[0][i] * wetGain;
    reverbReturn[1][i] = wet[1][i] * wetGain;
    out[0][i] += reverbReturn[0][i];
    out[1][i] += reverbReturn[1][i];
  }

  // 音量自动化：按段落目标做 gain riding（见 automation.mjs 顶部说明）。
  // 放在混响之后、母带之前 —— 量的是"实际听到的响度"，推的是总推子。
  let automation = null;
  if (score.dynamics && score.dynamics.targets && (score.sections || []).length) {
    // v1.23：小节长度读 score.barSec（编曲器按拍号算好），不再写死 4 拍。
    // 3/4 的段落自动化如果按 4 拍切，段落的 S 曲线会整段错位。
    const barSec = score.barSec || (60 / (score.tempo || 120)) * 4;
    const measured = measureSections(out, sr, score.sections, barSec);
    const pts = buildGainPoints(score.sections, measured, score.dynamics.targets, {
      barSec,
      riseBars: score.dynamics.riseBars ?? 1.5,
      fallBars: score.dynamics.fallBars ?? 0.4,
      chorusDb: score.dynamics.chorusDb ?? 0,
    });
    const gOpts = {
      inSec: score.dynamics.fadeInSec ?? 0.03,
      outSec: score.dynamics.fadeOutSec ?? 0,
      outAt: score.dynamics.fadeOutAt,
    };
    applyGainCurve(out, sr, pts, gOpts);
    // 分轨是**母带前**的素材，同一条曲线要逐轨再套一次：自动化是标量曲线，
    // 逐轨套完再相加 = 整轨套一次（线性），所以 sum(stems) 仍精确等于 premaster。
    if (stemBuf) {
      for (const b of stemBuf.values()) applyGainCurve(b, sr, pts, gOpts);
      if (drumRoomWet) applyGainCurve(drumRoomWet, sr, pts, gOpts);
      applyGainCurve(reverbReturn, sr, pts, gOpts);
    }
    automation = {
      measured: measured.map((v) => +v.toFixed(1)),
      correction: score.sections.map((s) => ({
        name: s.name, db: +(pts.find((p) => Math.abs(p.t - s.startBar * barSec) < 1e-6)?.db ?? 0).toFixed(1),
      })),
    };
  }

  // 房间底噪（v1.39）：真实录音永远有房间声/设备底噪，我们原来的安静段是
  // **数字静音 (−240dBFS)**，20ms 帧最低 1% 与商业参照差 174dB——这是"工程文件"
  // 与"成品"最直观的差别之一。这里加一层带限、确定性的极低电平噪声（−74dBFS 量级），
  // 只在听感上"通电"，不改任何频段比例；作为 _roomtone 返回轨参与求和，
  // 所以 sum(stems)=premaster 的不变量仍然成立。
  let roomToneReturn = null;
  const rtCfg = mixCfg.roomTone;
  if (rtCfg && !raw) {
    const amp = Math.pow(10, (rtCfg.dbfs != null ? rtCfg.dbfs : -74) / 20);
    const lpA = 1 - Math.exp(-2 * Math.PI * (rtCfg.lp || 2400) / sr);
    const hpA = 1 - Math.exp(-2 * Math.PI * (rtCfg.hp || 70) / sr);
    let seed = ((score.seed || 1) * 2654435761) % 4294967296;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 2147483648 - 1; };
    roomToneReturn = [new Float32Array(total), new Float32Array(total)];
    const fade = Math.max(1, Math.round(0.05 * sr));
    let a0 = 0, a1 = 0, b0 = 0, b1 = 0;
    for (let i = 0; i < total; i++) {
      a0 += lpA * (rnd() - a0); a1 += lpA * (rnd() - a1);
      b0 += hpA * (a0 - b0); b1 += hpA * (a1 - b1);
      let env = 1;
      if (i < fade) env = i / fade;
      else if (i > total - fade) env = (total - i) / fade;
      const v0 = (a0 - b0) * amp * env, v1 = (a1 - b1) * amp * env;
      roomToneReturn[0][i] = v0; roomToneReturn[1][i] = v1;
      out[0][i] += v0; out[1][i] += v1;
    }
  }

  const premaster = stemBuf ? [out[0].slice(), out[1].slice()] : null;
  const stats = (raw || skipMaster) ? { skippedMaster: true } : master(out, sr, mixCfg.master);
  const result = {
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
      // v1.38：本条渲染里有多少音符因取不到采样而落到合成兜底（正常应为 0）。
      sampleFallbacks: (lib && lib.noteFallbacks ? lib.noteFallbacks : 0) - fbBefore,
    },
  };

  if (stemBuf) {
    const stems = [...stemBuf].map(([key, channels]) => ({ key, channels, kind: 'stem' }));
    if (drumRoomWet) stems.push({ key: '_drumroom', channels: drumRoomWet, kind: 'return' });
    if (roomToneReturn) stems.push({ key: '_roomtone', channels: roomToneReturn, kind: 'return' });
    stems.push({ key: '_reverb', channels: reverbReturn, kind: 'return' });
    stems.push({ key: '_premaster', channels: premaster, kind: 'ref' });
    result.stems = stems;
    result.premaster = premaster;
  }
  return result;
}
