/**
 * 采样库：把 manifest 变成可发声的数据。
 *
 * 三件事：
 *  1. 就近根音 —— 每个音高用离它最近的录制根音，只做 ±1.5 半音内的变调；
 *  2. 力度层   —— 按 velocity 选最接近的录制层，并把差值折算成增益，避免"轻弹和重弹一样响"；
 *  3. RR 轮播  —— 同根音同力度有多次录制时轮流用，重复音不再一模一样。
 *
 * 采样按需加载并缓存（首次访问才解码），3000+ 文件不会一次性吃满内存。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWav } from './wav.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** @typedef {{ f:string, midi:number|null, vel:number, rr:number }} SampleEntry */

export class SampleLibrary {
  /**
   * @param {string} manifestPath
   * @param {string} samplesRoot
   */
  constructor(manifestPath = join(HERE, '..', 'config', 'manifest.json'),
              samplesRoot = join(HERE, '..', '..', 'samples')) {
    this.root = samplesRoot;
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    /** @type {Record<string,{dir:string,mode:string,samples:SampleEntry[]}>} */
    this.banks = raw.banks;
    this.cache = new Map();       // file path -> AudioData
    this.index = new Map();       // bank -> { byMidi: Map, fixed: SampleEntry[] }
    this.rrCursor = new Map();
    this.missing = new Set();
    for (const [id, bank] of Object.entries(this.banks)) this._index(id, bank);
  }

  _index(id, bank) {
    const byMidi = new Map();
    const fixed = [];
    for (const s of bank.samples) {
      if (s.midi == null) { fixed.push(s); continue; }
      if (!byMidi.has(s.midi)) byMidi.set(s.midi, []);
      byMidi.get(s.midi).push(s);
    }
    const midis = [...byMidi.keys()].sort((a, b) => a - b);
    this.index.set(id, { byMidi, midis, fixed });
  }

  /** 该 bank 的根音覆盖范围，供编曲器判断是否越界 */
  range(bankId) {
    const ix = this.index.get(bankId);
    if (!ix || !ix.midis.length) return null;
    return [ix.midis[0], ix.midis[ix.midis.length - 1]];
  }

  /** 加载并解码（带缓存）。失败返回 null，调用方落到合成兜底。 */
  load(dir, file) {
    const p = join(this.root, dir, file);
    if (this.cache.has(p)) return this.cache.get(p);
    if (this.missing.has(p)) return null;
    try {
      if (!existsSync(p)) { this.missing.add(p); return null; }
      const data = decodeWav(readFileSync(p));
      this.cache.set(p, data);
      return data;
    } catch (e) {
      this.missing.add(p);
      return null;
    }
  }

  _nearestMidi(midis, midi) {
    // 二分找最近根音
    let lo = 0, hi = midis.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (midis[m] < midi) lo = m + 1; else hi = m;
    }
    if (lo > 0 && Math.abs(midis[lo - 1] - midi) <= Math.abs(midis[lo] - midi)) lo -= 1;
    return midis[lo];
  }

  /**
   * 按音高+力度取一个采样。
   * @param {string} bankId
   * @param {number} midi 目标音高
   * @param {number} vel 0..1
   * @returns {{ data:any, ratio:number, gain:number, root:number }|null}
   */
  pick(bankId, midi, vel = 0.7, variant = null) {
    const bank = this.banks[bankId];
    const ix = this.index.get(bankId);
    if (!bank || !ix) return null;
    let cands;
    let root = midi;
    if (ix.midis.length) {
      root = this._nearestMidi(ix.midis, midi);
      cands = ix.byMidi.get(root);
    } else {
      cands = ix.fixed;
      root = midi;
    }
    if (variant) {
      const filtered = cands.filter(c => c.var === variant);
      if (filtered.length) cands = filtered;
    }
    if (!cands || !cands.length) return null;

    // 力度层：找 vel 最接近的层；层内按 rr 轮播
    let best = cands[0];
    let bestD = Infinity;
    for (const c of cands) {
      const d = Math.abs(c.vel - vel);
      if (d < bestD - 1e-6) { bestD = d; best = c; }
    }
    const sameLayer = cands.filter(c => Math.abs(c.vel - best.vel) < 1e-6);
    const key = bankId + '|' + root + '|' + best.vel.toFixed(2);
    const cur = this.rrCursor.get(key) || 0;
    const chosen = sameLayer[cur % sameLayer.length];
    this.rrCursor.set(key, (cur + 1) % Math.max(1, sameLayer.length));

    const data = this.load(bank.dir, chosen.f);
    if (!data) return null;
    // 力度差折算增益：相差一层时约 ±3dB，保证轻弹真的更轻
    const velGain = Math.pow(2, (vel - chosen.vel) * 0.9);
    return {
      data,
      ratio: Math.pow(2, (midi - root) / 12),
      gain: Math.max(0.25, Math.min(1.6, velGain)),
      root,
    };
  }

  /** 打击乐：无音高，按力度层 + RR 轮播 */
  pickHit(bankId, vel = 0.8, variant = null) {
    return this.pick(bankId, 0, vel, variant);
  }

  /** 统计信息，用于验收报告 */
  stats() {
    const out = [];
    for (const [id, bank] of Object.entries(this.banks)) {
      const ix = this.index.get(id);
      const roots = ix.midis.length;
      const vels = new Set(bank.samples.map(s => s.vel)).size;
      out.push({ bank: id, files: bank.samples.length, roots, vels, mode: bank.mode });
    }
    return out;
  }
}
