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
  const ch = audio.channels.length;
  const frames = audio.length;
  const dataBytes = frames * ch * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  str(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);            // PCM
  view.setUint16(22, ch, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * ch * 2, true);
  view.setUint16(32, ch * 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, dataBytes, true);

  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      let v = audio.channels[c][i];
      if (dither > 0) v += (Math.random() - Math.random()) * (dither / 32768);
      v = v > 1 ? 1 : (v < -1 ? -1 : v);
      view.setInt16(o, Math.round(v * 32767), true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}
