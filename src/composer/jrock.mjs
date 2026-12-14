/**
 * 日式轻摇滚（J-Rock）编曲器。
 *
 * 这个曲风的价值在于它同时要求两件引擎以前做不到的事：
 *
 *  1. **切分底鼓**。四套鼓最业余的写法是底鼓老实落 1、3 拍——那是进行曲。
 *     J-Rock 的推进力来自底鼓落在反拍八分与十六分上（0.75 / 1.5 / 2.5 / 3.25），
 *     配合军鼓死守 2、4 拍，形成"上重下轻"的拉扯感。
 *
 *  2. **贝斯走旋律线**。把贝斯当纯根音是流行歌的做法；J-Rock 的贝斯是第二旋律，
 *     八分音符连续推进，句尾用导音接近下一个和弦根音（approach note）。
 *
 * 和声用「王道進行」IV-V-iii-vi（`UNIVERSAL.p4536` 在大调下自动得到）。
 * 这是日系流行被用得最多的一条走向，从《天体観測》到《前前前世》都是它。
 *
 * 分层（一层一件，互不抢位）：
 *
 *   层    | 乐器          | 音区   | 作用
 *   ------|---------------|--------|--------------------------
 *   旋律  | piano         | 4-5    | 主歌低八度，副歌跳高八度爆发
 *   节奏  | egtr          | 3-4    | 强力和弦八分音符，主歌闷音、副歌放开
 *   低音  | ebass         | 2      | 八分音符旋律线 + 句尾导音
 *   律动  | drums         | —      | 切分底鼓 + 2/4 军鼓 + 十六分踩镲
 *   铺底  | pad           | 4-5    | 只在副歌，长音托住高频
 *   点缀  | glock         | 6-7    | 前奏/尾奏各一次
 *
 * 最后一遍副歌整体升两个半音（转调），这是 J-Rock 最常用的"最后一段推上去"手法。
 */
import { FILLS, pickFill } from './fills.mjs';
import { transformMotif } from './melody.mjs';
import { SCALES, CHORDS, UNIVERSAL, realizeProgression, spreadProgression, chordNotes, colorChord, triadOf, sixteenthsOk, meterSpec, grooveFromMeter, rng, clamp } from './theory.mjs';
import { realizePhrase } from './melody.mjs';

const TEMPO = 168;
const KEY = 50;                       // D3
const SCALE = SCALES.major;           // D 大调

/**
 * 动机写成八分音符为主——J-Rock 的旋律是"音节型"的，
 * 一个字一个音，不像抒情歌那样拖长音。
 */
const JR_MOTIFS = {
  // v1.18：动机从 6 音/1 小节扩到 9-10 音/2 小节，并且每个段落**两条**动机（A/B）。
  //
  // 为什么必须扩：原来的动机时值和正好 4 拍 = 1 小节，而 realizePhrase 的循环
  // 每轮陈述一次动机、phrasePlan 只返回 2 项 —— 于是 4 小节乐句 = 同一个 1 小节动机
  // 陈述 4 次（小节 4-7 逐音相同）。实测 52 个有旋律的小节里只有 18 种动机单元，
  // 前 4 种覆盖 25 小节；13 个乐句里 3 对轮廓相似度 1.00（小节 12/32/48、20/40）。
  //
  // 为什么是两条而不是一条：只有一条动机时，一个段落的两个乐句只能靠"变形"区分，
  // 而 up2/down2 不改变音程形状。A/B 是真实歌曲的做法——第一句提问、第二句回答，
  // 两条动机的**弧线方向相反**：A 上行（高点在后半），B 下行（高点在前半）。
  //
  // 级数说明：0=D 1=E 2=F# 3=G 4=A 5=B 6=C# 7=D5。写 7 及以上会跨八度。
  // 主歌 register 12（D4 起）用到 7 = D5；副歌 register 24（D5 起）只能用 0..6，
  // 写 7 会直接冲到 D6 —— 第一版副歌 A 写到 6、再叠一个 up2 就变成了 E6。
  verse: [
    // A：A4 起 → 落到 D4 → 上行冲到 D5 → 收回 A4（提问，高点在 2/3 处）
    //
    // v1.27（M13）：节奏词汇扩容。原来时值只有 0.5 / 1 / 1.5 / 2 拍，起音全部落在
    // 八分网格（每小节 8 个位置），**全曲没有一个十六分音符** —— 音高在变、节奏永远匀速，
    // 这是"念经感"的节奏侧根因。加入三类词汇，时值和仍是 8 拍（2 小节）：
    //   十六分对（0.25 + 0.25）：经过性的"赶一下"，落在拍内 1/16
    //   附点（0.75）：前长后短，天然产生切分
    //   反拍起音：起音落在 0.75 / 1.75 这种非正拍位置
    [
      { d: 4, b: 1 }, { d: 5, b: 0.5 }, { d: 4, b: 0.25 }, { d: 3, b: 0.25 }, { d: 2, b: 1 },
      { d: 0, b: 0.75 }, { d: 2, b: 0.25 },
      { d: 2, b: 0.5 }, { d: 4, b: 0.25 }, { d: 5, b: 0.25 }, { d: 7, b: 0.75 }, { d: 5, b: 0.25 },
      { d: 4, b: 1 }, { d: 4, b: 0.5 }, { d: 5, b: 0.5 },
    ],
    // B：B4 起 → 直接站上 D5 → 下行到 D4 → 回到 B4（回答，高点在第 1 小节）
    [
      { d: 5, b: 0.5 }, { d: 4, b: 0.5 }, { d: 5, b: 0.5 }, { d: 6, b: 0.25 }, { d: 7, b: 0.25 },
      { d: 7, b: 1.5 }, { d: 5, b: 0.5 },
      { d: 4, b: 0.75 }, { d: 2, b: 0.25 }, { d: 4, b: 1 }, { d: 4, b: 1 }, { d: 5, b: 1 },
    ],
  ],
  chorus: [
    // A：低起（D5）→ 上行到 B5 → 收回 D5
    // 副歌的节奏词汇比主歌更密：副歌是"喊出来"的，切分和十六分才有推力。
    [
      { d: 2, b: 0.5 }, { d: 4, b: 0.25 }, { d: 2, b: 0.25 }, { d: 2, b: 1 }, { d: 0, b: 0.75 }, { d: 2, b: 0.25 },
      { d: 2, b: 0.5 }, { d: 4, b: 0.5 }, { d: 5, b: 0.75 }, { d: 4, b: 0.25 }, { d: 4, b: 1 }, { d: 2, b: 1 },
    ],
    // B：站上 B5 → 下行落回 D5 → 回到 B5（高点在第 1 拍）
    [
      { d: 5, b: 0.5 }, { d: 4, b: 0.25 }, { d: 5, b: 0.25 }, { d: 5, b: 0.5 }, { d: 3, b: 1.5 }, { d: 2, b: 1 },
      { d: 2, b: 0.5 }, { d: 0, b: 0.5 }, { d: 2, b: 0.75 }, { d: 4, b: 0.25 }, { d: 4, b: 0.5 }, { d: 5, b: 1.5 },
    ],
  ],
};

/**
 * 每个 4 小节乐句用哪两种变形（陈述 + 发展）。
 *
 * 只有 up2/down2 会保留音程形状，所以"发展"这一项必须挑会改变音程的变形
 * （retro 逆行 / invert 倒影），否则 13 个乐句的轮廓还是同一句换调。
 * 六组而不是四组：四组时 `idx % 4` 会让主歌第 2 句和副歌第 2 句撞同一套。
 *
 * 两条硬约束，都是踩出来的：
 *  1. **动机必须"闭合"（首尾同一级）。** 第一版 B 动机从 5 级起、收到 0 级，
 *     陈述 1 用 down2（收在 −2 级）、陈述 2 从 5 级起 —— 接缝处 +7 级 ≈ 12 个半音，
 *     听起来是两段拼接而不是一句旋律。首尾同级之后，接缝最多差 2 级。
 *  2. **两次陈述的移调差 ≤2 度，且第一项也要变。** 原来六组第一项全是 identity，
 *     于是"所有乐句的前半段相同"，轮廓相似度仍是 0.89（句1↔句4↔句13）。
 */
const JR_PLANS = {
  verse: [
    ['identity', 'up2'],
    ['down2', 'identity'],
    ['identity', 'seqDown'],
    ['up2', 'identity'],
    ['down2', 'retro'],
    ['identity', 'down2'],
  ],
  chorus: [
    ['identity', 'up2'],
    ['up2', 'identity'],
    ['identity', 'seqUp'],
    ['down2', 'seqDown'],
    ['down2', 'seqUp'],
    ['up2', 'retro'],
  ],
};

/**
 * 段落目标响度（相对副歌，dB）。实际增益由 renderer 的 gain riding 测量后算出来，
 * 这里只声明"想让它多响"。
 *
 * 为什么不再用 SECTIONS.dyn 乘速度
 * ─────────────────────────────
 * v1.8 用 `vel *= dyn` 做段落强弱，实测段落间落差 9–12dB 全在 0.1 秒内完成，
 * 而且速度同时改音色 —— 副歌一进来所有乐器一起变亮，听起来就是"啪"地换档。
 * 现在分工：速度只管音色（只保留 ±1.5dB 的微差），响度交给 automation 的 S 曲线。
 *
 * 目标值参照实测：原来 intro −44 / 主歌 −32 / 副歌 −23.7 / 间奏 −33，
 * 段落跨度 20dB，而参照曲的 p10–p95 只有 10 LU。这里收到 10dB。
 */
// v1.35：整表收窄。实测（compare_arrangement）：参照曲的段落 RMS 起伏只有
// **1.2dB**，我们是 **5.5dB** —— 我们用"音量"做段落对比，参照用"编排密度"。
// 音量忽大忽小的直接听感是"每段都像换了个音量档"，而不是"编曲在推进"。
// 现在把落差压到一半：音量只做 ±3dB 的微差，段落对比交给声部增减与密度。
const DYNAMICS = {
  intro: -5.5,     // 单把吉他，远远地给动机
  verse1: -2.0,    // 全队进来
  pre1: -1.0,      // 蓄力
  chorus1: 0,      // 开闸
  inter: -2.5,     // 收
  verse2: -1.8,
  pre2: -1.0,
  chorus2: 0,
  bridge: -2.8,    // 再收
  chorus3: 0.2,    // 最后一遍副歌，整首的最高点
  outro: -6.0,
};

const SECTIONS = [
  { name: 'intro', bars: 4, prog: 'p1645', role: 'intro', dyn: 0.52 },
  { name: 'verse1', bars: 8, prog: 'p6415', role: 'verse', dyn: 0.66 },
  { name: 'pre1', bars: 4, prog: 'p4536', role: 'pre', dyn: 0.82 },
  { name: 'chorus1', bars: 8, prog: 'p4536', role: 'chorus', dyn: 1.0 },
  { name: 'inter', bars: 4, prog: 'p1645', role: 'inter', dyn: 0.56 },
  { name: 'verse2', bars: 8, prog: 'p6415', role: 'verse2', dyn: 0.68 },
  { name: 'pre2', bars: 4, prog: 'p4536', role: 'pre2', dyn: 0.84 },
  { name: 'chorus2', bars: 8, prog: 'p4536', role: 'chorus2', dyn: 1.0 },
  { name: 'bridge', bars: 4, prog: 'p2516', role: 'bridge', dyn: 0.54 },
  { name: 'chorus3', bars: 8, prog: 'p4536', role: 'chorus3', dyn: 1.0, mod: 2 },
  { name: 'outro', bars: 4, prog: 'p1645', role: 'outro', dyn: 0.44 },
];

/** 底鼓落点（拍）。反拍与十六分位置越多，推进感越强。 */
const KICK = {
  intro: [0, 1.5, 2.5, 3.5],
  verse: [0, 1.5, 2.5, 3.5],
  pre: [0, 0.75, 1.5, 2.5, 3.25],
  chorus: [0, 0.75, 1.5, 2.5, 3.25],
  chorus2: [0, 0.75, 1.5, 2.5, 3.25],
  chorus3: [0, 0.75, 1.5, 2.5, 3.25],
  bridge: [0, 2.5],
  outro: [0, 2],
};

/** 节奏吉他落点（拍）。前奏用切分 riff，主歌全八分闷音，副歌全八分放开。 */
const GTR = {
  intro: [0, 0.5, 1.5, 2, 2.5, 3.5],
  // 主歌用带休止的切分 riff（不是均匀八分）——均匀八分会和旋律抢同一个节奏网格
  verse: [0, 0.75, 1.5, 2, 2.75, 3.5],
  pre: [0, 0.5, 1.5, 2, 2.5, 3.25],
  // v1.35：副歌吉他改成**长音强力和弦**（3 下），不再弹 8 个八分。
  // 依据：compare_arrangement 实测我们的起音密度在 70%（第二遍副歌）冲到 17.9/s，
  // 参照曲同一位置只有 7.6/s。原因就是这里——8 个位置 × 双轨 = 每小节 16 次起音。
  // 摇滚的标准做法是"主歌闷音八分、副歌长音放开"，长音才有"墙"的感觉；
  // 八分连击只会显得忙，不会显得大。
  chorus: [0, 1.5, 2.5],
  // v1.14：chorus2/chorus3 之前**没有条目**，被 `GTR[role] || GTR.verse` 兜底到主歌的
  // 6 位置切分 riff —— 所以第二、三遍副歌的吉他和底鼓一直比第一遍稀疏（144 vs 192）。
  // 这不是艺术选择，是漏配置：副歌三遍应该用同一套节奏型，层次差异交给配器。
  chorus2: [0, 1.5, 2.5],
  chorus3: [0, 1.5, 2.5],
  inter: [0, 0.5, 1.5, 2, 2.5, 3.5],
  bridge: [0, 2],
  outro: [0, 1, 2, 3],
};

const isChorusRole = (role) => role.startsWith('chorus');

/** 取第 idx 个乐句的变形组合。少量随机替换，避免每首歌都一模一样。 */
function pickPlan(isChorus, idx, r) {
  const table = isChorus ? JR_PLANS.chorus : JR_PLANS.verse;
  const plan = table[idx % table.length].slice();
  if (r() > 0.78) plan[1] = ['retro', 'invert', 'down2'][Math.floor(r() * 3) % 3];
  return plan;
}

export function composeJrock(opt = {}) {
  const tempo = opt.tempo || TEMPO;
  const seed = opt.seed || 5;
  const meter = opt.meter || '4/4';
  const spec = meterSpec(meter);
  const barBeats = spec.barBeats;
  // M08（v1.24）：复合拍（6/8、12/8）的"大拍"是附点四分，律动按大拍组织，
  // 不是按四分音符。判据是拍单位 > 四分（spec.compound）。
  const compound = spec.compound;
  // 内部网格一律以**四分音符**为单位（所有落点表都是这个单位，改单位会波及全部）。
  // 4/4：beat = 60/tempo。6/8：四分音符 = 两个八分音符，所以 beat 变成两倍。
  // 通式：bar = beats × (60/tempo)，beat = bar / barBeats。
  const beat = (spec.beats * (60 / tempo)) / barBeats;
  const bar = beat * barBeats;
  const groove = grooveFromMeter(meter);
  const r = rng(seed);
  const notes = [];
  const fillLog = [];
  const add = (inst, midi, start, dur, vel, pan, extra) => {
    if (!Number.isFinite(midi) || midi < 0 || midi > 127) return;
    notes.push(Object.assign({ inst, midi: Math.round(midi), start, dur, vel, pan: pan || 0 }, extra || {}));
  };

  /* ── 网格：每小节一个和弦，转调段落整体升 key ── */
  const grid = [];
  let cursor = 0;
  for (const sec of SECTIONS) {
    const key = KEY + (sec.mod || 0);
    const chords = realizeProgression(key, SCALE, UNIVERSAL[sec.prog]);
    const perBar = spreadProgression(chords, sec.bars);
    perBar.forEach((c, b) => grid.push({ sec, b, key, t0: (cursor + b) * bar, chord: c }));
    cursor += sec.bars;
  }
  const barsTotal = cursor;


  /* ── 段落终止式（v1.19） ──
   *
   * 为什么必须显式写：`spreadProgression` 只是把走向按小节循环铺开，
   * 段落的最后一小节永远是走向里的最后一个和弦——副歌是王道進行 IV-V-iii-vi，
   * 于是**每一遍副歌都收在 vi，全曲没有一次落回主和弦**。
   * 实测（analyze_harmony）：11 个段落只有 2 种终止（半终止 / 停在 vi），
   * 没有正格终止、没有变格终止。段落之间因此没有"句读"，听着像一段接一段地念。
   *
   * 三条规则：
   *  - 副歌：最后 2 小节改成 V7 → I。王道進行是循环，本身不回主；
   *    最后一轮换成正格终止，副歌才真正"落地"，接下一段才有落差。
   *  - 预副歌 / 桥段：最后一小节停在 V（半终止）。这两个段落的功能就是"吊着"，
   *    半终止给的是"话没说完"，正好把听众推进副歌。
   *  - 主歌：原本就收在 V，不动。
   *
   * 注意要在旋律层之前改：旋律的强拍落音要吸附到这些新和弦上。
   */
  const chordOf = (key, deg) => realizeProgression(key, SCALE, [deg])[0];
  for (const sec of SECTIONS) {
    const list = grid.filter((g) => g.sec === sec);
    if (list.length < 2) continue;
    const last = list[list.length - 1];
    if (isChorusRole(sec.role) && list.length >= 3) {
      // 最后 3 小节做成 turnaround：IV | ii7 → V7 | I。
      //
      // v1.21（M01）：倒数第 2 小节切成**两个和弦段**（ii7 占前 2 拍、V7 占后 2 拍）。
      // 这是和声节奏的第一次变化——原来全曲恒定 1 和弦/小节，`analyze_harmony`
      // 每次都报"全曲恒定，没有一次加密或拉长"。副歌最后两拍提前进属和弦，
      // 是流行/摇滚最标准的"推进"手法，也是唯一不需要改全局循环结构的位置。
      const key = last.key;
      // 倒数第 3 小节用 vi：vi → ii7 → V7 → I 是一条完整的五度循环，
      // 比放 IV 好（副歌第 5 小节本来就是 IV，再放 IV 会连着两个 IV）。
      list[list.length - 3].chord = chordOf(key, 5);   // vi
      const vBar = list[list.length - 2];
      vBar.chord = chordOf(key, 4);                    // 主和弦记 V（上色后成 V7）
      vBar.segs = [
        { at: 0, chord: chordOf(key, 1) },             // ii7（前 2 拍）
        { at: 2, chord: chordOf(key, 4) },             // V7（后 2 拍）
      ];
      last.chord = chordOf(key, 0);                    // I
    } else if (sec.role === 'pre' || sec.role === 'pre2' || sec.role === 'bridge') {
      last.chord = chordOf(last.key, 4);                    // 半终止
    }
  }

  // v1.21（M02）：副歌的 IV 用**第一转位**（低音走三音而不是根音）。
  // 原来低音永远弹根音/五度/八度，`chordBass(inversion)` 从来没被传过参数。
  // 第一转位让副歌开头的低音落在大三度上，和声立刻"浮"起来，也顺手把
  // "低音与根音一致率"从 100% 拉下来——那是 M02 的验收口径。
  for (const g of grid) {
    if (isChorusRole(g.sec.role) && g.chord.deg === 3 && !g.segs) {
      g.chord = { ...g.chord, inv: 1 };
    }
  }

  /* ── 旋律层：钢琴，主歌低八度、副歌高八度 ── */
  // 主歌和副歌各自计数：原来共用一个 phraseNo，`% 4` 会让主歌第 2 句和
  // 副歌第 2 句撞同一套变形（实测 3 对乐句逐音相同）。
  let versePhrase = 0;
  let chorusPhrase = 0;
  for (const sec of SECTIONS) {
    if (!['verse', 'pre', 'chorus', 'verse2', 'pre2', 'chorus2', 'bridge', 'chorus3'].includes(sec.role)) continue;
    const big = isChorusRole(sec.role);
    const secGrid = grid.filter((g) => g.sec === sec);
    for (let p = 0; p * 4 < sec.bars; p++) {
      const slice = secGrid.slice(p * 4, p * 4 + 4);
      if (!slice.length) break;
      const idx = big ? chorusPhrase : versePhrase;
      // bridge 是"最后一口气"，固定用第 4 组（第一项是 up2 而不是 identity）：
      // idx 走到 6 时 6 % 6 = 0，会和主歌第 1 句撞（实测句12 与句1 相似度 0.95，
      // 因为两组的"陈述"都是 identity，前半段逐音相同）。
      const planIdx = sec.role === 'bridge' ? 3 : idx;
      // A/B 动机按乐句序号交替：同一段落里第一句用 A、第二句用 B。
      const bank = big ? JR_MOTIFS.chorus : JR_MOTIFS.verse;
      const line = realizePhrase({
        motif: bank[idx % bank.length],
        // 自己给 plan，不走 melody.mjs 的 phrasePlan —— 那套是给 1 小节动机写的
        // （2 项 = 每小节一次陈述），换成 2 小节动机后含义变成"陈述 + 发展"。
        // 不共用也意味着改这里不会波及 pop/orchestra/trap。
        plan: pickPlan(big, planIdx, r),
        scale: SCALE, keyMidi: slice[0].key,
        register: big ? 24 : 12,
        bars: slice.length, beat, barBeats,
        startTime: slice[0].t0,
        chords: slice.map((g) => ({ root: g.chord.root, q: g.chord.q })),
        velBase: big ? 0.62 : 0.48,
        breath: big ? 0.3 : 0.55,
        // 强拍吸附收紧到 2 个半音。默认的 4 个半音会把 2 小节动机的移调整段拉低，
        // 结果"陈述"的结尾和"发展"的开头差了 12 个半音（实测句11 有一个 +12 断崖）。
        snap: 2,
        // 音域上限：主歌/前两遍副歌 12（D5 / D6），最后一遍副歌 14（允许 E6）
        hiOffset: big ? (sec.role === 'chorus3' ? 14 : 12) : 12,
        r, phraseIndex: idx, isChorus: big,
      });
      for (const n of line) {
        // 钢琴在 J-Rock 里是"色彩"不是"主体"：分轨实测它比失真吉他响 1.5dB，
        // 而 500Hz 一带的能量有 76% 来自钢琴 —— 这正是整首"糊"的来源。
        add('piano', n.midi, n.start, n.dur, n.vel, -0.10, { role: 'melody', hp: 180, gain: 0.88 });
      }

      /* ── 对位层（M16，v1.26）：副歌的副旋律 ──
       *
       * 为什么从副歌开始：厚织体占比 0.87 vs 参照 0.95，而**八度带已经逐条对上**
       * （20/63/125/250/500/1k/2k/4k/8k 全部在 ±1.5pp 内）。说明差距不在混音、
       * 也不在低频量，而在"每一帧同时有几个独立声部在响"——那是编曲密度。
       * 想抬这一项只有一条正路：加一条**独立的**线，不是把现有声部推响。
       *
       * 规则（不自由发挥，全部可验收）：
       *  - 用主旋律动机的**倒影**（contour 相反），所以永远不会跟主旋律同向
       *  - 低八度（register 12，主旋律在 24），避开旋律音区
       *  - 力度 0.30（主旋律 0.62），是"影子"不是"第二主唱"
       *  - 与主旋律同时发声时，音程差 <3 个半音就移开 5 度——避免同度/二度撞车
       */
      // v1.29：桥段**不加**对位。试过（register 24 / frag / vel 0.22），
      // 27 个音符把桥段密度从 35.8 抬到 44.3 —— 那等于把 v1.14 特意撤鼓换来的
      // "留白"又填回去了。桥段的功能是"最后一口气"，不是"再加一条线"。
      // 这一项到此为止：副歌有一条对位，桥段和三声部明确不做。
      if (big && sec.role !== 'chorus3') {
        const cm = realizePhrase({
          motif: transformMotif(bank[idx % bank.length], 'invert'),
          plan: ['identity', 'retro'],
          scale: SCALE, keyMidi: slice[0].key,
          register: 12, bars: slice.length, beat, barBeats,
          startTime: slice[0].t0,
          chords: slice.map((g) => ({ root: g.chord.root, q: g.chord.q })),
          velBase: 0.30, breath: 0.45, snap: 2,
          r, phraseIndex: idx, isChorus: true,
        });
        for (const n of cm) {
          // 同度/二度避让：与主旋律同时响的音，音程差 <3 就往上挪纯四度
          const clash = line.find((m) => Math.abs(m.start - n.start) < 0.05
            && Math.abs(((m.midi - n.midi) % 12 + 12) % 12) < 3);
          const midi = clash ? n.midi + 5 : n.midi;
          add('glock', midi, n.start, n.dur * 0.9, n.vel, 0.34, { role: 'counter', hp: 300 });
        }
      }
      if (big) chorusPhrase++; else versePhrase++;
    }
  }

  /* ── intro / outro 的动机陈述（M14，v1.27） ──
   *
   * 原来 12 个小节（intro 4 + inter 4 + outro 4）完全没有旋律，占全曲 12.5%。
   * 前奏和尾奏各补 2 小节，用动机的 `frag`（前 3 个音）在低八度陈述——
   * 是"预告"和"回声"，不是第二段主歌。
   *
   * 为什么只补 2 小节：前奏前 2 小节是"单把吉他给动机"的留白（v1.14 刻意做的
   * 三步进场），加钢琴会把它填掉。间奏保持无旋律——那是吉他 solo 的位置。
   */
  for (const sec of SECTIONS) {
    if (sec.role !== 'intro' && sec.role !== 'outro') continue;
    const secGrid = grid.filter((g) => g.sec === sec);
    if (secGrid.length < 4) continue;
    const from = sec.role === 'intro' ? 2 : secGrid.length - 2;
    const slice = secGrid.slice(from, from + 2);
    if (slice.length < 2) continue;
    const line = realizePhrase({
      motif: transformMotif(JR_MOTIFS.verse[0], 'frag'),
      plan: sec.role === 'intro' ? ['identity', 'retro'] : ['retro', 'identity'],
      scale: SCALE, keyMidi: slice[0].key,
      register: sec.role === 'intro' ? 0 : 12,
      bars: 2, beat, barBeats,
      startTime: slice[0].t0,
      chords: slice.map((g) => ({ root: g.chord.root, q: g.chord.q })),
      velBase: sec.role === 'intro' ? 0.34 : 0.30,
      breath: 1.0, snap: 2, hiOffset: 10,
      r, phraseIndex: 0, isChorus: false,
    });
    for (const n of line) {
      add('piano', n.midi, n.start, n.dur, n.vel, -0.10, { role: 'melody', hp: 200, gain: 0.70 });
    }
  }

  /* ── 伴奏层 ── */
  const scalePcs = new Set(SCALE.map((d) => ((KEY + d) % 12 + 12) % 12));
  /** 找下一个根音下方最近的自然音级，作为贝斯的接近音（approach note） */
  const approachBelow = (m) => {
    for (let k = 1; k <= 3; k++) {
      const x = m - k;
      if (scalePcs.has(((x % 12) + 12) % 12)) return x;
    }
    return m - 1;
  };

  for (let i = 0; i < grid.length; i++) {
    const { sec, b, t0 } = grid[i];
    const role = sec.role;
    const hook = isChorusRole(role);
    const gtrOn = GTR[role] || GTR.verse;
    // M07（v1.23）：4/4 用手写的落点表（那是编曲内容，不是拍号推导出来的）；
    // 其余拍号由 grooveFromMeter 从 accents 派生——手写表里全是 0..3.5 的四分位置，
    // 直接套到 3/4 会越过小节线。
    const kickOn = meter === '4/4' ? (KICK[role] || KICK.verse) : groove.kick;
    const snareOn = meter === '4/4' ? null : groove.snare;
    // v1.19：和声色彩。realizeProgression 只会给 maj/min 两种三和弦，
    // 4 个和弦循环 64 小节就是"听着平"的和声侧根因。这里按小节在段落里的位置
    // 给属七 / 主和弦加九 / 小和弦加七 / 下属大七（规则见 theory.colorChord）。
    const nextChord = grid[i + 1] ? grid[i + 1].chord : grid[i].chord;
    const nextDeg = grid[i + 1] ? grid[i + 1].chord.deg : null;
    // 和声节奏（M01）：一个小节可能有 1 段或 2 段和弦。没有 segs 就是 1 段。
    const rawSegs = grid[i].segs || [{ at: 0, chord: grid[i].chord }];
    const segs = rawSegs.map((sg, si) => ({
      at: sg.at,
      chord: colorChord(sg.chord, {
        barInSec: b,
        role,
        nextDeg: si + 1 < rawSegs.length ? rawSegs[si + 1].chord.deg : nextDeg,
        scale: 'major',
      }),
    }));
    const c = segs[segs.length - 1].chord;
    /** 取某一拍位置上的和弦（和声节奏变化时用） */
    const chordAtBeat = (bt) => {
      let cur = segs[0].chord;
      for (const sg of segs) if (bt >= sg.at - 1e-9) cur = sg.chord;
      return cur;
    };

    // 前奏分三步进场：第 1–2 小节只有一把吉他给动机，第 3 小节进贝斯和开放和弦，
    // 第 4 小节才进鼓。原来贝斯+鼓+开放和弦全在第 3 小节一起砸进来，
    // 实测 0.5 秒内跳 13dB —— 那就是"切换过于突兀"。
    const soloIntro = role === 'intro' && b < 2;
    // v1.14：bridge 撤鼓，做真正的留白。
    // 原来 bridge 也有全套鼓（51 音符/4 小节），密度 47/小节，跟主歌的 52 几乎一样——
    // 所谓"电转木的换色段落"其实没有换气，只是把电吉他换成木吉他继续满着跑。
    // 撤掉鼓之后 bridge 只剩木吉他扫弦 + 贝斯 + 钢琴，密度降到约 26/小节，
    // 才有"最后一口气"的作用，紧接的 chorus3 也才能真正"全进"。
    // 这是编曲的呼吸口，不是为了密度指标——起点是"这个段落在音乐上没有存在理由"。
    const drumsIn = !(role === 'intro' && b < 3) && role !== 'bridge';

    /* 低音层：八分音符旋律线，句尾导音接近下一个根音 */
    if (!soloIntro) {
      const appr = approachBelow(nextChord.root - 12);
      // M12（v1.24）：低音线按**小节拍数**生成，不再写死 8 个八分音符。
      // 原来 `for (k < 8)` 在 3/4 里会写到 3.5 拍——越过小节线，与下一小节的
      // 0 / 0.5 拍撞成同一时刻的重复起音（实测 3/4 版有 122 个重复起音，
      // 听感是每小节头上贝斯"嗡"一下）。
      const bassSteps = [];
      for (let p = 0; p < barBeats - 1e-9; p += 0.5) bassSteps.push(+p.toFixed(6));
      const nBass = bassSteps.length;
      for (let k = 0; k < nBass; k++) {
        const isLast = k === nBass - 1;
        const acc = k === 0 ? 1.0 : k === Math.round(nBass / 2) ? 0.92 : isLast ? 0.8 : 0.86;
        // 低音线从"和弦音由低到高"里取，转位因此自动生效（M02）：
        // inv=0 时 [0,4,7]−12 与原来的 root/third/fifth 完全一致；
        // inv=1 时最低音变成三音，整条线跟着上移到第一转位的位置。
        const cc = chordAtBeat(bassSteps[k]);
        const tones = chordNotes(cc.root, cc.q, 0, cc.inv || 0).map((m) => m - 12);
        const pool = [tones[0], tones[0], tones[2] ?? tones[0] + 7, tones[0] + 12,
          tones[1] ?? tones[0] + 4, tones[2] ?? tones[0] + 7, tones[0], tones[0] + 7];
        // 分轨实测 125–250Hz 只有 6.3%（参照 15.3%），贝斯中段是这一段的主要来源。
        // v1.11：gain 1.75 → 2.90。原来底鼓占全曲能量 77.5%、贝斯只有 6.4%（差 10.8dB），
        // 于是"每一拍的包络"完全由底鼓决定 —— 这才是段内 200ms 抖动 9.7dB 的根因。
        // 真实摇滚混音里底鼓和贝斯在低频段是同一量级，贝斯还更连续。
        // cab 1500：贝斯顶上来之后谱质心从 268 冲到 328（参照 260）——
        // 这个采样 45% 的能量在 125–250、16.7% 在 500，把贝斯推响等于把中频一起推亮。
        // 低通到 1.5kHz 只留基频和前几个谐波，质心回到 282，500–1kHz 从 9.0% 降到 8.2%。
        // 最后一格换成导音，指向上方半音（下一小节的根音）——句尾的"推"
        add('ebass', isLast ? appr : pool[k % pool.length], t0 + bassSteps[k] * beat, beat * 0.44,
          (hook ? 0.8 : 0.7) * acc, 0, { art: 'long', gain: 2.90, cab: 1500 });
      }
      // M12：跟底鼓起音。副歌的底鼓有 0.75 / 3.25 两个十六分推点，原来贝斯不跟，
      // 于是"鼓推一下、低频不动"。摇滚里这两下是低频的推进感来源，补上。
      for (const bt of kickOn) {
        if (bt >= barBeats - 1e-9) continue;
        if (Math.abs(bt * 2 - Math.round(bt * 2)) < 1e-6) continue;  // 已在八分网格上
        const cc = chordAtBeat(bt);
        const root = chordNotes(cc.root, cc.q, 0, cc.inv || 0)[0] - 12;
        add('ebass', root, t0 + bt * beat, beat * 0.22, (hook ? 0.8 : 0.7) * 0.9, 0,
          { art: 'long', gain: 2.90, cab: 1500 });
      }
    }

    /* 节奏层：强力和弦。主歌只用根音+五度（两个音），副歌才加八度——
       八度重复会把吉他推到钢琴旋律所在的音区，两个声部就糊在一起了。 */
    const open = hook || role === 'inter' || role === 'outro' || (role === 'intro' && !soloIntro);
    // M08：复合拍不用 4/4 的切分表（那张表是"四分音符上的切分"），
    // 改成落在**大拍**上——6/8 一小节两下、12/8 四下，这才是 6/8 的扫弦。
    const gtrTimes = soloIntro ? [0, 2] : compound ? groove.accents : gtrOn;
    for (const bt of gtrTimes) {
      if (bt >= barBeats - 1e-9) continue;   // 拍号短于 4/4 时，丢掉小节外的落点
      // 和声节奏变化时，吉他跟着当拍的和弦走（不是整小节一个根音）
      const gtrRoot = chordAtBeat(bt).root;
      const power = hook ? [gtrRoot, gtrRoot + 7, gtrRoot + 12] : [gtrRoot, gtrRoot + 7];
      const isDown = Math.abs(bt - Math.round(bt)) < 1e-6;
      // 副歌的强力和弦要撑住：原来 0.62/0.42 拍，改成长音（1.1/0.7 拍），
      // 让三下之间真正"连起来"而不是三下短促的点。
      const dur = soloIntro ? bar * 0.42
        : open ? beat * (hook ? (isDown ? 1.1 : 0.7) : (isDown ? 0.62 : 0.42))
        : beat * 0.16;
      // 过载之后谐波变多，同一力度下中频更顶；整体降一档让钢琴旋律还在前面
      const vel = (soloIntro ? 0.44 : open ? 0.50 : 0.38) * (isDown ? 1.0 : 0.88);
      // 主歌闷音（前级轻过载），副歌放开（过载拉满）—— 这是 J-Rock 的"开闸"手法。
      // 过载量同时决定 1–4kHz 的谐波密度：分轨实测 1kHz 带只有 2.2%（参照 3.6%），
      // 就是谐波不够，吉他在混音里"没有临场感"。
      // v1.36：失真量提高一倍。依据：八度带对比（RADWIMPS《前前前世》）显示
      // 我们的 1k/2k/4k 带只有 2.8/0.7/0.4%，参照是 9.9/9.7/4.4% —— 差 4–10 倍。
      // 这部分能量**不可能靠 EQ 补**（EQ 只能放大已有的内容），只能靠失真产生谐波。
      // 原来 0.11/0.26 的过载量只够"有失真味"，不够"填满中高频"。
      const drive = open ? 0.48 : 0.22;
      // v1.14：双轨吉他（左右各一遍），替换"单轨 + M/S 硬拉宽"。
      //
      // 为什么必须双轨：v1.12 把 master.width 从 1.0 提到 1.45，Side/Mid −13.8 → −10.6
      // 三项指标精确命中参照，但那是**用相位差换宽度**——踩镲在侧信号里被一起推响 1.3dB，
      // 高频中位从 −33.8 抬到 −32.5（参照 −36.7）。真实摇滚的宽度来自两把吉他，
      // 不是把一轨拉宽：单轨挪 pan 只换来 0.1dB（v1.12 试过），因为单轨挪位置不产生宽度。
      //
      // 两轨必须有差异，否则同采样同相位会在 M 里叠加、听感反而更单声道：
      //   时序 +8ms（168BPM 下是 2.2% 拍，像两个人跟得不太齐）
      //   力度 ×0.94（右手力度本来就不会两次一样）
      //   cents +3（3 音分，约 0.17%，刚好破坏相位锁定又不走音）
      // gain 从 1.30 降到 0.92（1.30/√2）：两轨等功率叠加，总响度不变。
      for (const m of power) {
        add('egtr', m, t0 + bt * beat, dur, vel, -0.72,
          { art: 'long', hp: 200, drive, cab: 6000, gain: 0.92 });
        add('egtr', m, t0 + bt * beat + 0.016, dur, vel * 0.86, 0.72,
          { art: 'long', hp: 230, drive, cab: 5400, gain: 0.92, cents: 6 });
      }
    }

    /* 律动层：套鼓 */
    if (!soloIntro && drumsIn) {
      // 力度值要按"鼓手实际打多重"给，不能按"混音里想听多响"给。
      // 原来军鼓 0.58、踩镲 0.26，实测每击峰值比底鼓低 6.6dB / 15.6dB ——
      // 那不是鼓手在打摇滚，是有人在轻轻敲。混音平衡交给 pieces.gain。
      for (const bt of kickOn) {
        if (bt >= barBeats - 1e-9) continue;   // 拍号比落点表短时，丢掉小节外的位置
        add('drums', 36, t0 + bt * beat, 0.12, hook ? 0.86 : 0.72, 0, { piece: 'kick' });
      }
      if (snareOn) {
        // 非 4/4：军鼓落点由拍号派生（2/4 第 2 拍、3/4 第 2/3 拍、8/8 中点…）
        for (const bt of snareOn) {
          if (bt >= barBeats - 1e-9) continue;
          add('drums', 38, t0 + bt * beat, 0.1, hook ? 0.82 : 0.70, 0.04, { piece: 'snare' });
        }
      } else {
        add('drums', 38, t0 + beat, 0.1, hook ? 0.82 : 0.70, 0.04, { piece: 'snare' });
        // M11：军鼓 ghost note。真实鼓手的"2、4 拍之间"不是空的——右手会带 2–4 下
        // 极轻的军鼓（ghost），那是律动"活"的主要来源。只在主歌/预副歌加：
        // 副歌的反拍已经由开镲+16 分踩镲填满，再加 ghost 会糊。
        if (!hook) {
          for (const gp of [0.75, 1.75, 2.75, 3.25]) {
            if (r() < 0.5) {
              add('drums', 38, t0 + gp * beat, 0.06, 0.10 + r() * 0.08, 0.06, { piece: 'snare' });
            }
          }
        }
        if (role !== 'bridge') add('drums', 38, t0 + 3 * beat, 0.1, hook ? 0.84 : 0.72, 0.04, { piece: 'snare' });
        else add('drums', 38, t0 + 2 * beat, 0.1, 0.76, 0.04, { piece: 'snare' });
      }

      // M09：16 分只在 120–190 BPM 用（见 theory.sixteenthsOk）。
      // 原来写死 hook ? 0.25 : 0.5，等于"不管多快多慢，副歌都是 16 分"。
      // M15（v1.24）：预副歌也用 16 分。原来只有副歌用 16 分，实测
      // 预副歌 57.5 音/小节 vs 主歌 53.5 —— 只差 7%，"蓄力"根本没有发生。
      // 预副歌的功能就是把密度推起来，16 分踩镲是最低成本的做法（不加乐器、不改配器表）。
      // v1.35：副歌的踩镲密度**前移**。
      // 实测参照曲的起音密度在 20% 处就到峰值（11.7/s），之后一路收敛到 7.4/s；
      // 而我们是在 70% 处才冲到 17.7/s —— 越到后面越忙，听感是"越来越吵"而不是"越来越大"。
      // 改法：第一、二遍副歌用 16 分（最密），最后一遍退回 8 分，
      // 密度让位给音色（弦乐 + 开镲 + 高音区），这才是"最后一遍更宏大"的做法。
      const buildUp = role === 'chorus' || role === 'pre' || role === 'pre2';
      const hatStep = buildUp && sixteenthsOk(tempo, spec.unit) ? 0.25 : 0.5;
      const hatN = Math.round(barBeats / hatStep);
      for (let k = 0; k < hatN; k++) {
        const pos = k * hatStep;
        // 复合拍的重音在大拍（6/8 → 0 / 1.5），不是每个四分音符
        const onBeat = compound
          ? groove.accents.some((a) => Math.abs(pos - a) < 1e-6)
          : Math.abs(pos % 1) < 1e-6;
        // v1.11：副歌正拍全部换开镲，主歌第 3 拍换开镲。
        // 分轨实测 >2kHz 的 200ms 极差 12.5dB（参照 7.4）—— 高频段只有踩镲一个瞬态源，
        // 闭镲采样 50ms 就衰完，两下之间整段是空的。开镲自然衰减 0.5s 以上，
        // 换掉之后高频段抖动降到 10.3dB。
        // 这不是为了指标：副歌"正拍开镲 + 中间闭镲 16 分"、主歌"闭镲八分 + 第 3 拍抬一下"
        // 本身就是摇滚鼓手的标准打法，只是原来的编曲没有把它写出来。
        // v1.14：三遍副歌的开镲密度做层次。
        // 原来三遍副歌完全一样（正拍开镲 + 16 分闭镲），听感上第 2、3 遍没有"再往上走"。
        // 这里不增加音符数（只换采样），靠开镲（自然衰减 0.5s+）把高频尾巴接起来：
        //   chorus1 正拍开镲（8 次/小节里的 4 次）
        //   chorus2/3 正拍 + 第 3 拍开镲（6 次），高频连续性递增
        // 这比"加一件乐器"更轻——不改变配器表，只改变鼓手的打法。
        const openPos = role === 'chorus3' ? [0, 2] : [0];
        // v1.17：主歌/预副歌的开镲落点从"第 3 拍"改成"第 2、4 拍的反拍"（1.5 / 3.5）。
        //
        // 为什么动这里：v1.15 把占空比追到 82%（参照 90%）之后就卡住了，结论是
        // "主歌比副歌高频低 5.6dB、混音修不了"。但主歌缺的不是响度，是**持续高频**：
        // 八分闭镲 357ms 间隔、闭镲 90ms 就衰完，中间 267ms 是空的（房间声只填了一半）。
        // 开镲自然衰减 0.5s 以上，落在反拍上正好把"闭镲尾巴→下一击"的缝接起来。
        //
        // 落点选 1.5/3.5 而不是加在 2.5：这是摇滚鼓手最标准的"反拍开镲"
        // （军鼓落 2、4 拍之后抬一下），而且实测占空比正好落在参照的 90%。
        // 五个落点组合的实测（抖动 / 占空比，参照 7.8 / 90%）：
        //   只 2     9.2 / 82%（原状）
        //   2,3.5    8.1 / 88%
        //   1.5,3.5  7.4 / 90%   ← 采用
        //   1.5,2,3.5 7.3 / 92%（把 p10 从 −41.3 抬到 −37.6，填过头了）
        // 注意这一刀**不增加音符数**，只把已有的闭镲换成开镲——配器表不变。
        const verseOpen = [1.5, 3.5];
        const useOpen = hook
          ? openPos.some((p) => Math.abs(pos - p) < 1e-6)
          : verseOpen.some((p) => Math.abs(pos - p) < 1e-6);
        // v1.12：踩镲力度整体 ×0.96（0.46→0.442 / 0.36→0.346）。
        // 实测踩镲是全曲谱质心的**唯一主导**：它只占 0.5% 能量，但把 vel 乘 0.60
        // 就能让质心从 282Hz 掉到 235Hz（参照 260）。降 4% 后质心 261，正好命中参照；
        // 先试过 ×0.90，质心掉到 243（比参照暗 6.5%），属于过度修正。
        // 注意：这个系数是拿 compare_reference（全曲口径）标定的，
        // 不要用 8–84s 窗口的扫描脚本复核——两者对踩镲的敏感度差 4 倍。
        // 开镲给 0.40：它落在反拍上，是"抬一下"的强调而不是重音（重音还是正拍的军鼓）。
        // 原来只有第 3 拍开镲时用的是 onBeat 分支的 0.442，等于把反拍开镲打成重音了。
        //
        // v1.17：副歌的**反 16 分闭镲**再降 15%（0.346 → 0.294）。
        // 副歌是 16 分闭镲（11.2 击/秒），全部同力度听起来是"机关枪"；
        // 真实鼓手是 8 分重音 + 中间 16 分"虚打"（ghost note），这正是同一件乐器
        // 在同一个节奏型里的两种力度。实测起音/秒 7.86 → 7.44（参照 5.71）、
        // 质心 277 → 272（参照 260），而抖动 7.9、占空比 92%（参照 7.8 / 90%）——
        // 连续性没丢，因为主歌的反拍开镲已经把高频缝接住了（见上面的 verseOpen）。
        // 为什么只降 15% 而不是 30%：降 30% 时 4kHz 带从 0.5% 掉回 0.4%（参照 0.5）——
        // 反 16 分闭镲虽然只占 0.5% 能量，但它是 4k 的重要来源，压太狠会把"临场感"压掉。
        // 只作用于副歌（hook）：主歌的八分反拍是真正的八分音符，不是 ghost，不能一起降。
        // ghost 只对副歌生效：预副歌的 16 分是"推进"不是"铺底"，压轻了反而没有推力
        const hatVel = useOpen ? 0.40 : onBeat ? 0.442 : hook ? 0.294 : 0.346;
        add('drums', 42, t0 + pos * beat, 0.05, hatVel, 0.26,
          { piece: useOpen ? 'openhat' : 'hat' });
      }
      // v1.12 删掉了 v1.11 加的"副歌吊镲 8 分铺底"。消融测试证明它是死代码：
      // 192 个音符全部删掉，全频抖动 10.6→10.6、高频 9.8→9.9，一个指标都没动。
      // 原因见 instruments.mjs：cymbal bank 的 variant:'plain' 取到的是软槌层
      // （质心 560–654Hz，8k 以上 0.0%），根本没有高频可填；而 0.14 力度只拿到 pp1 层，
      // 电平低到被整轨完全掩盖。留着只是白算 192 个音符。
      if (hook && b % 2 === 1) add('drums', 46, t0 + (barBeats - 0.5) * beat, 0.12, 0.38, 0.3, { piece: 'openhat' });
      if (hook && b === 0) add('drums', 49, t0, 0.5, 0.44, -0.3, { piece: 'crash' });
      if (role === 'bridge' && b === 0) add('drums', 49, t0, 0.6, 0.38, -0.3, { piece: 'crash' });

    }

    /* 木吉他：只在 bridge 做八分扫弦，给"电转木"的段落换色 */
    if (role === 'bridge') {
      const acc = chordNotes(c.root - 12, c.q);
      // vel 0.3→0.6：v1.10 把 velocity 从"响度推子"改回"音色"之后，这里的 0.3
      // 既抽到最软的采样层、又被 amp=gain×vel^curve 二次衰减，分轨实测 −68.7dB，
      // 等于没写。0.6 拿到中力度层，音色才是"木吉他"而不是"拨弦的影子"。
      for (const bt of [0, 1.5, 2, 3.5]) {
        if (bt >= barBeats - 1e-9) continue;
        for (const m of acc) add('guitar', m + 12, t0 + bt * beat, beat * 0.5, 0.6, -0.5, { hp: 95 });
      }
    }

    /* 弦乐：只在最后一遍副歌，长音把高频托起来（日系最后一段的标准做法） */
    if (role === 'chorus3') {
      // vel 0.15→0.62、hp 120→200。原来 0.15 的力度让分轨电平落到 −67.9dB，
      // 全曲能量占比 0.0% —— "最后一遍副歌加弦乐托起来"这个设计实际没发生。
      // hp 提到 200 是因为弦乐一进来就会占 500–1k（当前 7.4%，参照 4.8%），
      // 让它在 200Hz 以下给贝斯/底鼓让路。
      // 弦乐用三和弦骨架：add9 在 +12 的八度上会多出 14 个半音，叠到弦乐本来
      // 就高的音区会顶到 [36,100] 的上限。键盘负责色彩、弦乐负责厚度，这是常规配器。
      for (const m of chordNotes(c.root + 12, triadOf(c.q))) add('strings', m + 12, t0, bar * 0.98, 0.62, 0.42, { art: 'long', hp: 200 });
    }

    /* 段落末尾过门（M10）：表在 fills.mjs，坐标是"相对小节末尾的负拍数" */
    if (b === sec.bars - 1) {
      const nextRole = SECTIONS[SECTIONS.indexOf(sec) + 1]
        ? SECTIONS[SECTIONS.indexOf(sec) + 1].role : null;
      const fillName = pickFill(role, nextRole);
      const fill = fillName ? FILLS[fillName] : null;
      if (fill) {
        for (const f of fill) {
          const at = barBeats + f.at;
          if (at < -1e-9) continue;   // 过门比小节长时丢掉越界部分（2/4 只有 2 拍）
          add('drums', f.midi, t0 + at * beat, f.dur, f.vel, f.piece === 'kick' ? 0 : 0.22,
            { piece: f.piece });
        }
        fillLog.push({ bar: grid.indexOf(grid[i]), name: fillName, role });
      }
    }

    /* 铺底层：只在副歌，长音托住高频 */
    if (hook) {
      const pad = chordNotes(c.root + 12, c.q);
      // 分轨实测 pad 有 53% 能量落在 500Hz，和钢琴抢同一块地方 —— 这是"糊"的另一半来源
      // vel 0.16→0.42：同样是被 velocity 语义迁移落下的（原来双重衰减后只有 −38.2dB，
      // 且抽到最软的振荡器力度）。0.42 拿到正常音色，gain 0.65 保持设计电平。
      for (const m of pad) add('pad', m, t0, bar * 0.96, 0.42, 0.5, { art: 'long', gain: 0.65, hp: 260 });
    }

    /* 点缀：钟琴只在前奏末小节与尾奏首小节 */
    if ((role === 'intro' && b === sec.bars - 1) || (role === 'outro' && b === 0)) {
      // vel 0.12→0.5：0.12 让这两个音符落到 −100.9dB，等于没写。
      add('glock', c.root + 36, t0, beat * 0.9, 0.5, 0.7);
    }
  }

  /* ── 段落音色微差 ──
     只用速度表达"这一段弹得稍微轻一点"，幅度压到 ±1.5dB（原来最大 −7.1dB）。
     鼓不参与：真鼓手不会在主歌轻 34%，那是推子的活，交给 automation。 */
  for (const n of notes) {
    const barIdx = Math.floor(n.start / bar + 1e-6);
    const g = grid[barIdx];
    if (!g || n.inst === 'drums') continue;
    const dyn = g.sec.dyn;
    const timbre = 1 + (dyn - 1) * 0.22;   // 0.44 → 0.877（−1.1dB），1.0 → 1.0
    n.vel = clamp(n.vel * timbre, 0.03, 1);
  }

  return {
    name: 'jrock', mix: 'rock', tempo, keyMidi: KEY, scale: 'major',
    // 拍号（v1.23）：barSec 由 beats × 60/tempo 决定，不再是 4×beat。
    // 落盘是为了让 renderer 的段落自动化、MIDI 的拍号 meta、verify 的检查都读同一处。
    meter, barBeats, barSec: bar,
    fills: fillLog,
    // 和声网格落盘：验收工具（analyze_harmony）要读它，否则只能从音符反推和弦
    harmony: grid.map((g, i) => {
      const raw = g.segs || [{ at: 0, chord: g.chord }];
      const segs = raw.map((sg, si) => {
        const cc = colorChord(sg.chord, {
          barInSec: g.b, role: g.sec.role,
          nextDeg: si + 1 < raw.length ? raw[si + 1].chord.deg
            : grid[i + 1] ? grid[i + 1].chord.deg : null,
        });
        return { at: sg.at, deg: cc.deg, root: cc.root, q: cc.q, color: cc.color, inv: cc.inv || 0 };
      });
      const last = segs[segs.length - 1];
      return {
        bar: i, role: g.sec.role, deg: last.deg, root: last.root, q: last.q, inv: last.inv,
        segs: segs.length > 1 ? segs : null,
      };
    }),
    bars: barsTotal, duration: barsTotal * bar + 2.5,
    // J-Rock 的鼓是直的，不要 swing（默认鼓规则会把反拍踩镲往后推）
    phrasing: { swing: 0 },
    // 段落响度走自动化曲线：上升 2 小节渐强（前奏进副歌要"推"上去），
    // 下降 0.5 小节（副歌收进间奏是"收"，拖久了会散）
    dynamics: {
      targets: DYNAMICS, riseBars: 2, fallBars: 1.0, chorusDb: -24,
      // 尾奏最后 1 小节开始收，收到曲末（后面 2.5s 只剩混响尾）
      fadeOutAt: (barsTotal - 1) * bar, fadeOutSec: bar + 2.2,
    },
    // 底鼓与贝斯分频段打架：底鼓落下的瞬间让贝斯退 3dB，鼓一过立刻回来。
    // 这比"把贝斯整体调小"或"高通削薄"都干净——低频能量不丢，只是让位。
    sidechain: { target: 'ebass', source: 'drums', piece: 'kick', depthDb: 2.5, attack: 0.006, release: 0.07 },
    sections: SECTIONS.map((s, i) => ({
      name: s.name, bars: s.bars,
      startBar: SECTIONS.slice(0, i).reduce((a, x) => a + x.bars, 0),
    })),
    notes,
  };
}
