/**
 * WAV 读写：只做引擎需要的部分（RIFF/PCM 8·16·24·32bit、float32）。
 *
 * 为什么自己写而不引第三方：采样库有 3000+ 文件，解码要快要零依赖，
 * 而且 24bit 是真实采样库最常见的位深（VCSL/VSCO 都是 24bit），
 * 很多库的 decoder 会偷偷降成 16bit，这里原样还原成 float32。
 */

/** @typedef {{ sampleRate:number, channels:Float32Array[], length:number }} AudioData */

function fourcc(view, off) {
  return String.fromCharCode(
    view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3),
  );
}

/**
 * 解析 WAV。返回分声道 float32（-1..1）。
 * @param {ArrayBuffer|Uint8Array} buf
 * @returns {AudioData}
 */
export function decodeWav(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (fourcc(view, 0) !== 'RIFF' || fourcc(view, 8) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let pos = 12;
  let fmt = null;
  let dataOff = -1;
  let dataLen = 0;
  while (pos + 8 <= bytes.length) {
    const id = fourcc(view, pos);
    const size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      fmt = {
        format: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(size, bytes.length - body);
    }
    pos = body + size + (size & 1); // chunk 按偶数字节对齐
  }
  if (!fmt || dataOff < 0) throw new Error('missing fmt/data chunk');

  const { channels, sampleRate, bits, format } = fmt;
  const bytesPer = bits >> 3;
  const frames = Math.floor(dataLen / (bytesPer * channels));
  const out = [];
  for (let c = 0; c < channels; c++) out.push(new Float32Array(frames));

  const isFloat = format === 3;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const o = dataOff + (i * channels + c) * bytesPer;
      let v = 0;
      if (isFloat && bits === 32) {
        v = view.getFloat32(o, true);
      } else if (bits === 16) {
        v = view.getInt16(o, true) / 32768;
      } else if (bits === 24) {
        // 24bit 小端三字节，符号扩展后归一
        const b0 = view.getUint8(o);
        const b1 = view.getUint8(o + 1);
        const b2 = view.getUint8(o + 2);
        let s = (b2 << 16) | (b1 << 8) | b0;
        if (s & 0x800000) s |= ~0xffffff;
        v = s / 8388608;
      } else if (bits === 32) {
        v = view.getInt32(o, true) / 2147483648;
      } else if (bits === 8) {
        v = (view.getUint8(o) - 128) / 128;
      }
      out[c][i] = v;
    }
  }
  return { sampleRate, channels: out, length: frames };
}

/**
 * 写 16bit PCM WAV。引擎内部一律 float32，落盘时统一转 16bit，
 * 加 TPDF 抖动避免低电平段落出现量化相关噪声。
 * @param {AudioData} audio
 * @param {number} [dither] 抖动幅度（LSB），0 关闭
 * @returns {Uint8Array}
 */
export function encodeWav16(audio, dither = 0.5) {
  return encodeWavPcm(audio, 16, dither);
}

/**
 * 写 24bit PCM WAV。分轨导出用这个而不是 16bit，理由有两条：
 *  1. 分轨在 DAW 里还要再过一遍 EQ/压缩，16bit 的 −96dB 底噪会被抬上来；
 *  2. 分轨是**母带前**的素材，峰值可能超过 1.0（母带限幅器还没介入），
 *     24bit 仍然会削，但至少不会因为量化把弱奏段落的细节吃掉。
 * 抖动默认关闭：24bit 的量化台阶在 −144dB，落盘时加抖动只是白送噪声。
 *
 * @param {AudioData} audio
 * @param {number} [dither] 抖动幅度（LSB），0 关闭
 * @returns {Uint8Array}
 */
export function encodeWav24(audio, dither = 0) {
  return encodeWavPcm(audio, 24, dither);
}

/**
 * 写 32bit float WAV（IEEE float，format=3）。分轨导出用这个。
 *
 * 为什么不是 24bit 定点：分轨是**母带前**的素材，母带限幅器还没介入。
 * 实测 jrock 的底鼓分轨峰值 +8.2dBFS、贝斯 +7.0dBFS，写成 24bit 会直接削平——
 * 落盘再求和与 _premaster 的残差从 −153dB 变成 −36dB，峰值差 +3.9dB，
 * 也就是"导出的分轨和你在引擎里听到的不是同一个东西"。
 * float32 没有削波概念（±1 之外照样存），也没有量化底噪，而且与引擎内部的
 * Float32Array 是逐位相同的表示，导出来再读回去不会有任何损失。
 * 主流 DAW（Reaper/Logic/Cubase/Ableton/FL/Studio One）都直接吃 32bit float WAV。
 *
 * @param {AudioData} audio
 * @returns {Uint8Array}
 */
export function encodeWavF32(audio) {
  const ch = audio.channels.length;
  const frames = audio.length;
  const dataBytes = frames * ch * 4;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  str(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true);            // IEEE float
  view.setUint16(22, ch, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * ch * 4, true);
  view.setUint16(32, ch * 4, true);
  view.setUint16(34, 32, true);
  str(36, 'data');
  view.setUint32(40, dataBytes, true);

  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      view.setFloat32(o, audio.channels[c][i], true);
      o += 4;
    }
  }
  return new Uint8Array(buf);
}

/** 统一出口：按位深走同一套 RIFF 头，避免 16/24bit 的头各写一份写歪。 */
function encodeWavPcm(audio, bits, dither) {
  const ch = audio.channels.length;
  const frames = audio.length;
  const bytesPer = bits >> 3;
  const dataBytes = frames * ch * bytesPer;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  const blockAlign = ch * bytesPer;
  const full = bits === 16 ? 32768 : 8388608;

  str(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);            // PCM
  view.setUint16(22, ch, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bits, true);
  str(36, 'data');
  view.setUint32(40, dataBytes, true);

  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      let v = audio.channels[c][i];
      if (dither > 0) v += (Math.random() - Math.random()) * (dither / full);
      v = v > 1 ? 1 : (v < -1 ? -1 : v);
      const s = Math.round(v * (full - 1));
      if (bits === 16) {
        view.setInt16(o, s, true);
        o += 2;
      } else {
        // 24bit 小端三字节：负数的补码高位靠 >>> 自然带出 0xFF
        view.setUint8(o, s & 0xff);
        view.setUint8(o + 1, (s >> 8) & 0xff);
        view.setUint8(o + 2, (s >> 16) & 0xff);
        o += 3;
      }
    }
  }
  return new Uint8Array(buf);
}
