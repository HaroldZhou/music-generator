/**
 * 采样库：把 manifest 变成可发声的数据。
 *
 * 四件事：
 *  1. 就近根音 —— 每个音高用离它最近的录制根音，只做 ±1.5 半音内的变调；
 *  2. 力度层   —— 按 velocity 选最接近的录制层，并把差值折算成增益，避免"轻弹和重弹一样响"；
 *  3. RR 轮播  —— 同根音同力度有多次录制时轮流用，重复音不再一模一样；
 *  4. 电平校准 —— 把同一 bank 各力度层的**录音电平**拉平（见 calibrate 说明）。
 *
 * 采样按需加载并缓存（首次访问才解码），3000+ 文件不会一次性吃满内存。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWav } from './wav.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * 打击乐的统一参考峰值。
 * 取 0.70 而不是 1.0：留 3dB 余量给"力度到顶 + RR 之间峰值波动"，
 * 避免限制器还没介入就先削掉鼓的瞬态。
 */
const PERC_REF_PEAK = 0.70;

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
    this._refCache = new Map();   // bank|variant -> 参考峰值
    this.missing = new Set();
    // v1.38：采样取不到而落回合成兜底的音符数。渲染完由 index.mjs 打印/告警——
    // 兜底路径本身没错（缺一件乐器不该整首静音），但**整库缺失**时会变成
    // "歌能出、音色全错"，而 verify 的阈值看不出来。这个计数是那条静默降级的可见化。
    this.noteFallbacks = 0;
    for (const [id, bank] of Object.entries(this.banks)) this._index(id, bank);
  }

  /**
   * 把 RR 轮播游标清零。
   *
   * v1.38：`renderScore` 每次渲染前调用。理由是 rrCursor 是**进程级累积状态**，
   * 而 index.mjs 用一个 SampleLibrary 连渲七首——于是 jrock 里"第 n 次军鼓"
   * 抽到哪个轮播位，取决于前面 pop/orchestra/trap 一共消耗了多少次。
   * 实测后果：`node src/index.mjs --seed 42`（七首）与 `node src/index.mjs jrock --seed 42`
   * 渲染出的 jrock **不是同一份音频**（RMS 差 0.1dB、质心差 1Hz，字节当然也不同）。
   * 这会让 A/B 对比、回归基线和"单曲复现"全部失去同一个起点。
   *
   * 重置之后每首曲子的渲染与其他曲子无关，也等价于"每个曲目单独开一个进程"。
   */
  resetRR() { this.rrCursor.clear(); }

  /**
   * RR（round-robin）游标快照 / 恢复。
   *
   * 为什么需要：rrCursor 是**跨渲染累积**的实例状态——同一件乐器第 n 次击打抽到哪个
   * 轮播样本，取决于这之前一共抽过多少次。分轨导出要逐轨单独渲一遍，
   * 每轨的游标起点就和整轨不一致，踩镲/军鼓会整体错开一个轮播位。
   * 实测后果：sum(stems) 与整轨的残差只有 −29.6dB RMS、但峰值 −1.2dBFS，
   * 频谱全落在 4k/8k（就是镲片换了采样的样子），肉眼看电平表完全看不出问题。
   *
   * 这里只做快照/恢复，不改单次渲染的行为——一旦改成"每次 renderScore 都从 0 开始"，
   * 四首连渲的既有基线会整体位移，那是另一件事（见 docs/optimization-backlog.md）。
   */
  snapshotRR() { return new Map(this.rrCursor); }
  restoreRR(snap) { this.rrCursor = new Map(snap); }

  _index(id, bank) {
    const byMidi = new Map();
    const fixed = [];
    for (const s of bank.samples) {
      if (s.midi == null) { fixed.push(s); continue; }
      if (!byMidi.has(s.midi)) byMidi.set(s.midi, []);
      byMidi.get(s.midi).push(s);
    }
    const midis = [...byMidi.keys()].sort((a, b) => a - b);
    const velCount = new Set(bank.samples.map((s) => s.vel)).size;
    this.index.set(id, { byMidi, midis, fixed, singleLayer: velCount <= 1 });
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

  /** 采样峰值（缓存在 AudioData 上，只算一次） */
  peakOf(data) {
    if (data._peak != null) return data._peak;
    const a = data.channels[0], b = data.channels[1] || a;
    let p = 0;
    for (let i = 0; i < data.length; i++) {
      const x = Math.abs(a[i]);
      const y = Math.abs(b[i]);
      if (x > p) p = x;
      if (y > p) p = y;
    }
    data._peak = p;
    return p;
  }

  /**
   * 变体筛选。
   * 'plain' 是保留字：只要 manifest 里没有 var 的那批（镲片的 f/fff/mp/pp 单次击打，
   * 与 bell/stick 等特殊奏法区分开）。不指定变体则不过滤。
   */
  _cands(cands, variant) {
    if (!variant) return cands;
    if (variant === 'plain') {
      const plain = cands.filter(c => !c.var && !/_(bell|stick|roll|loose|open|swell)/i.test(c.f || ''));
      return plain.length ? plain : cands;
    }
    // 先按 manifest 里的 var 字段精确匹配；没有 var 的 bank（VCSL 鼓组）退化为
    // 按文件名子串匹配 —— 军鼓的 HitSN / HitNS 是同一次录音的两种奏法，
    // manifest 里没记 articulation，只能从文件名认。
    const byVar = cands.filter(c => c.var === variant);
    const byName = byVar.length ? [] : cands.filter(c => c.f && c.f.includes(variant));
    const filtered = byVar.length ? byVar : byName;
    return filtered.length ? filtered : cands;
  }

  /**
   * 该 bank（按变体过滤后）最响的一层的峰值，作为电平校准的参考电平。
   *
   * 为什么需要：采样库的多层录音**并不是等电平的**。VCSL 套鼓实测
   * 军鼓 HitSN 的 v3 层峰值 0.033、v5 层 0.489 —— 标称力度只差 0.23，
   * 录音电平差 23dB。结果就是同一个"中等力度"的军鼓，抽到哪一层全看运气，
   * 混音里军鼓比底鼓轻 30dB，整套鼓听着只剩底鼓。
   * 校准的做法是：把每一层都拉到同一峰值，力度差交给渲染端的 pow(vel, curve)，
   * 这样"力度"重新变成一条连续、单调、可预期的曲线。
   */
  bankRefPeak(bankId, variant) {
    const key = bankId + '|' + (variant || '');
    if (this._refCache == null) this._refCache = new Map();
    if (this._refCache.has(key)) return this._refCache.get(key);
    const bank = this.banks[bankId];
    const ix = this.index.get(bankId);
    let ref = 0;
    if (bank && ix) {
      const base = ix.midis.length ? [] : ix.fixed;
      const pool = ix.midis.length ? ix.midis.flatMap(m => ix.byMidi.get(m)) : base;
      for (const c of this._cands(pool, variant)) {
        const d = this.load(bank.dir, c.f);
        if (!d) continue;
        const p = this.peakOf(d);
        if (p > ref) ref = p;
      }
    }
    this._refCache.set(key, ref);
    return ref;
  }

  /**
   * 按音高+力度取一个采样。
   * @param {string} bankId
   * @param {number} midi 目标音高
   * @param {number} vel 0..1
   * @param {string|null} variant 变体（'plain' = 只要无 var 的那批）
   * @param {boolean} calibrate 是否把该层的录音电平拉平到 bank 内最响一层
   * @returns {{ data:any, ratio:number, gain:number, root:number, calib:boolean }|null}
   */
  pick(bankId, midi, vel = 0.7, variant = null, calibrate = false) {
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
    cands = this._cands(cands, variant);
    if (!cands || !cands.length) return null;

    // 力度层：找 vel 最接近的层；层内按 rr 轮播
    //
    // v1.14 试过在这里做"相邻两层交叉淡化"（预混采样数据、零侵入渲染循环），
    // 结论是**净负面，已删除**：
    //   质心 259 → 247（偏暗 5%）、125Hz 带 12.9 → 12.0（参照 15.3）、
    //   1kHz 带 2.6 → 2.2（参照 3.6）、厚织体 0.84 → 0.81。
    // 根因是**层间距太宽**：piano 是 0.2/0.6/1（间距 0.4），vel 0.88 会混进 30% 的 mp 层，
    // 等于把 mp 和 f 平均成一个"不存在的 mf"——高频被平均掉了。
    // 而 jrock 的 1kHz 本来只有参照的 72%，经不起这一层损失。
    // 另外 v1.12/v1.13 的所有 vel 标定（踩镲 0.442、钢琴 0.88…）都是按"选最近层"做的，
    // 一旦改成混合，那些标定全部失效。
    // 结论：这个库适合"逐层标定"，不适合全区间插值；若将来做编曲层力度分级，
    // 应该只在层边界 ±0.08 的窄带内淡化，不要覆盖整个层间距。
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

    if (calibrate) {
      // 校准模式：本层峰值拉平到统一的参考峰值，力度完全交给渲染端的
      // pow(vel, velCurve)。这样"力度 → 响度"是单调连续的，不再由抽到哪一层决定。
      //
      // 用**统一目标**而不是各 bank 自己的最大值，是因为跨 bank 的录音电平同样不齐：
      // 踩镲 ff 层峰值 0.307、军鼓 0.711，同样的力度差 7dB。只有拉到同一参考，
      // pieces 里的 gain 才是真正的"音乐平衡"，而不是在补偿录音师的推子位置。
      const lp = this.peakOf(data);
      const g = lp > 1e-9 ? Math.max(0.05, Math.min(32, PERC_REF_PEAK / lp)) : 1;
      return { data, ratio: Math.pow(2, (midi - root) / 12), gain: g, root, calib: true, singleLayer: ix.singleLayer };
    }

    // 力度差折算增益：相差一层时约 ±3dB，保证轻弹真的更轻
    const velGain = Math.pow(2, (vel - chosen.vel) * 0.9);
    return {
      data,
      ratio: Math.pow(2, (midi - root) / 12),
      gain: Math.max(0.25, Math.min(1.6, velGain)),
      root,
      calib: false,
      singleLayer: ix.singleLayer,
    };
  }

  /** 打击乐：无音高，按力度层 + RR 轮播 */
  pickHit(bankId, vel = 0.8, variant = null, calibrate = false) {
    return this.pick(bankId, 0, vel, variant, calibrate);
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
