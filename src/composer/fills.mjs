/**
 * 过门库（M10，v1.24）
 *
 * 为什么单独一个模块：过门原来散在 jrock 的伴奏循环里（两处 inline），
 * 位置写死成 `3 + k*0.33` 这样的"第 4 拍"坐标，换拍号就错位；
 * 而且只有 pre/inter/chorus 的末尾有，verse→chorus 这个**最需要过门**的交界反而没有。
 *
 * 坐标约定：`at` 是**相对小节末尾的拍数（负数）**，单位是四分音符。
 * 这样 `start = t0 + (barBeats + at) * beat` 对任何拍号都成立——
 * 3/4 的过门自动落在第 3 拍，6/8 落在第 3 拍，不需要为每个拍号重写一张表。
 *
 * `vel` 是绝对力度（不乘段落系数）：过门是"段落交接的强调"，不该跟着主歌一起变轻。
 */

export const FILLS = {
  /**
   * 军鼓渐强：16 分四连，力度 0.28 → 0.62。
   * 用在主歌 → 副歌，这是全曲最需要"推上去"的地方。
   */
  snareBuild: [
    { piece: 'snare', midi: 38, at: -1.0, dur: 0.07, vel: 0.28 },
    { piece: 'snare', midi: 38, at: -0.75, dur: 0.07, vel: 0.36 },
    { piece: 'snare', midi: 38, at: -0.5, dur: 0.07, vel: 0.46 },
    { piece: 'snare', midi: 38, at: -0.25, dur: 0.08, vel: 0.62 },
  ],

  /**
   * 桶鼓三连：高→中→低，16 分三连（0.33 拍间隔）。
   * 用在预副歌 / 间奏末尾，是日系摇滚最常见的"填一拍"。
   */
  tomTriplet: [
    { piece: 'tomHigh', midi: 47, at: -1.0, dur: 0.08, vel: 0.40 },
    { piece: 'tomMid', midi: 45, at: -0.67, dur: 0.08, vel: 0.48 },
    { piece: 'tomLow', midi: 43, at: -0.34, dur: 0.09, vel: 0.56 },
  ],

  /**
   * 桶鼓下行四连：高→中→中→低，八分 + 十六分混合。
   * 用在副歌末尾（进间奏 / 进桥段），比三连更长、更有"落地"感。
   */
  tomCascade: [
    { piece: 'tomHigh', midi: 50, at: -1.5, dur: 0.09, vel: 0.46 },
    { piece: 'tomHigh', midi: 47, at: -1.0, dur: 0.09, vel: 0.52 },
    { piece: 'tomMid', midi: 45, at: -0.5, dur: 0.09, vel: 0.58 },
    { piece: 'tomLow', midi: 43, at: -0.25, dur: 0.1, vel: 0.66 },
  ],

  /**
   * 底鼓推进：只有底鼓和军鼓，留出空间。
   * 用在桥段末尾——桥段本身就是留白，过门再满会破坏"最后一口气"。
   */
  kickPush: [
    { piece: 'kick', midi: 36, at: -1.5, dur: 0.1, vel: 0.72 },
    { piece: 'kick', midi: 36, at: -0.75, dur: 0.1, vel: 0.80 },
    { piece: 'snare', midi: 38, at: -0.25, dur: 0.09, vel: 0.66 },
  ],

  /**
   * 收尾：一声底鼓 + 军鼓滚到底，最后留半拍空白。
   * 用在最后一遍副歌末尾，进 outro。
   */
  crashStop: [
    { piece: 'kick', midi: 36, at: -1.5, dur: 0.1, vel: 0.78 },
    { piece: 'snare', midi: 38, at: -1.0, dur: 0.07, vel: 0.50 },
    { piece: 'snare', midi: 38, at: -0.75, dur: 0.07, vel: 0.58 },
    { piece: 'snare', midi: 38, at: -0.5, dur: 0.07, vel: 0.68 },
  ],
};

/**
 * 段落 → 过门。`next` 是下一段的 role（末段为 null）。
 *
 * 规则不是"每个段落都塞一个"，而是按段落功能：
 * - 主歌 → 副歌：军鼓渐强（推）
 * - 预副歌 → 副歌：桶鼓三连（填）
 * - 副歌 → 间奏/桥段：桶鼓下行（落）
 * - 桥段 → 最后一遍副歌：底鼓推进（留白后的第一下）
 * - 最后一遍副歌 → outro：收尾滚奏
 */
export function pickFill(role, next) {
  if (role === 'verse' || role === 'verse2') return 'snareBuild';
  if (role === 'pre' || role === 'pre2' || role === 'inter') return 'tomTriplet';
  if (role === 'chorus' || role === 'chorus2') return 'tomCascade';
  if (role === 'bridge') return 'kickPush';
  if (role === 'chorus3') return 'crashStop';
  return next ? 'snareBuild' : null;
}
