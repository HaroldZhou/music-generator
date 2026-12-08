/**
 * 曲风规格（机器可读版）。
 *
 * 与 docs/genre-catalog.md 一一对应：文档给人看，这里给程序看。
 *
 * 设计原则：
 *  1. **每个曲风都有 allowed / forbidden 两个乐器表**。绝大多数"听感怪异"来自
 *     混用两个曲风的排他性元素，所以白名单比"推荐乐器"更有用。
 *  2. **调式用音级集合表示，并要求最低覆盖率**。国风必须是五声，覆盖率不够就报错。
 *  3. **和声节奏、旋律密度写成区间**。同一组和弦换得太快或太慢都会出戏。
 *
 * 校验入口：tools/audit_genre.mjs
 */

/* ── 音阶 ─────────────────────────────────────────────────────────────── */

export const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  // 中国五声调式（相对主音）
  pentatonicGong: [0, 2, 4, 7, 9],
  pentatonicShang: [0, 2, 5, 7, 10],
  pentatonicJue: [0, 3, 5, 8, 10],
  pentatonicZhi: [0, 2, 5, 7, 9],
  pentatonicYu: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

/* ── 乐器族 ───────────────────────────────────────────────────────────── */

const FAM = {
  // 真鼓与打击
  kit: ['drums', 'bd', 'snare', 'cym', 'perc'],
  // 管弦乐
  orchStrings: ['strings', 'vln1', 'vln2', 'vla', 'vc', 'cb', 'svln'],
  orchWinds: ['fl', 'ob', 'cl', 'bsn', 'picc', 'bcl', 'bfl', 'afl'],
  orchBrass: ['hn', 'tpt', 'tbn', 'tuba', 'btbn', 'brass'],
  orchPerc: ['timp', 'glock', 'xyl', 'marimba', 'vibes', 'gong', 'crotales', 'tubbell', 'tri', 'harp', 'cym', 'snare', 'bd', 'perc'],
  // 现代流行
  keys: ['piano', 'epiano', 'cp80', 'wurli', 'organ', 'prepiano'],
  synth: ['pad', 'lead', 'synthbass', 'super', 'riser', 'impact', 'braam'],
  band: ['egtr', 'ebass', 'guitar', 'bass'],
  // 电子 / 嘻哈
  hiphop: ['eight08', 'trapkit'],
  // 民乐
  chinese: ['guzheng', 'xiao', 'suona', 'erhu'],
};

const U = (...arrs) => [...new Set(arrs.flat())];

/* ── 曲风 ─────────────────────────────────────────────────────────────── */

export const GENRES = {
  /* 1. 欧美流行 */
  westernPop: {
    id: 'westernPop',
    name: '欧美流行',
    nameEn: 'Contemporary Western Pop',
    family: '欧美',
    bpm: [90, 120],
    typicalBpm: 108,
    meter: '4/4',
    modes: ['major', 'minor', 'dorian'],
    minModeCoverage: 0.9,
    progressions: ['I-V-vi-IV', 'vi-IV-I-V', 'I-IV-V-vi'],
    harmonicRhythmBeats: [4, 8],
    groove: { backbeat: [2, 4], hats: '8th', swing: 0, feel: 'straight' },
    instruments: U(FAM.kit, FAM.hiphop, FAM.keys, FAM.synth, FAM.band, FAM.orchStrings, FAM.orchBrass, ['glock', 'harp']),
    forbidden: U(FAM.chinese, FAM.orchWinds),
    melodyDensity: [0.6, 1.6],
    melodyRangeSemitones: [10, 19],
    mix: { targetLufs: -9, width: 1.2, reverb: 'short' },
    must: ['前 15 秒内出现 hook', '段落按 8 小节对齐', '主旋律最响最宽最前'],
    never: ['超过 15 秒的纯器乐前奏', '不重复的旋律', '四件以上乐器各弹不同节奏'],
    refs: [
      { artist: 'The Weeknd', title: 'Blinding Lights', year: 2020 },
      { artist: 'Ed Sheeran', title: 'Shape of You', year: 2017 },
      { artist: 'Dua Lipa', title: 'Levitating', year: 2020 },
      { artist: 'Billie Eilish', title: 'bad guy', year: 2019 },
    ],
  },

  /* 2. 流行摇滚 */
  popRock: {
    id: 'popRock',
    name: '流行摇滚',
    nameEn: 'Pop Rock',
    family: '欧美',
    bpm: [100, 140],
    typicalBpm: 120,
    meter: '4/4',
    modes: ['major', 'mixolydian'],
    minModeCoverage: 0.9,
    progressions: ['I-IV-V-vi', 'I-V-vi-IV', 'I-bVII-IV-I'],
    harmonicRhythmBeats: [4, 8],
    groove: { backbeat: [2, 4], hats: '8th', swing: 0, feel: 'straight', accent: 'backbeat-strong' },
    instruments: U(FAM.kit, FAM.keys, FAM.band, FAM.orchStrings, FAM.orchBrass, ['pad', 'glock']),
    forbidden: U(FAM.hiphop, FAM.chinese, FAM.synth.filter((x) => x !== 'pad')),
    melodyDensity: [0.5, 1.2],
    melodyRangeSemitones: [12, 24],
    mix: { targetLufs: -10, width: 1.1, reverb: 'medium' },
    must: ['真鼓', '至少一把失真吉他铺节奏', '副歌比主歌多一层'],
    never: ['808 当主低音', '人声重度 auto-tune', '纯鼓机', '爵士七和弦'],
    refs: [
      { artist: 'Beyond', title: '海阔天空', year: 1993 },
      { artist: 'Coldplay', title: 'Yellow', year: 2000 },
      { artist: 'Maroon 5', title: 'This Love', year: 2002 },
      { artist: 'The Beatles', title: 'Help!', year: 1965 },
    ],
  },

  /* 3. 日式轻摇滚 */
  jRock: {
    id: 'jRock',
    name: '日式轻摇滚',
    nameEn: 'J-Rock',
    family: '日系',
    bpm: [130, 180],
    typicalBpm: 160,
    meter: '4/4',
    modes: ['major', 'minor', 'mixolydian'],
    minModeCoverage: 0.88,
    progressions: ['IV-V-III-vi', 'IV-V-vi', 'IVmaj7-III7-vi', 'IV-V-iii-vi'],
    harmonicRhythmBeats: [2, 4],
    groove: { backbeat: [2, 4], hats: '16th', swing: 0, feel: 'syncopated', kick: 'off-grid' },
    instruments: U(FAM.kit, FAM.keys, FAM.band, FAM.orchStrings, ['pad', 'glock', 'tpt', 'tbn', 'hn']),
    forbidden: U(FAM.hiphop, FAM.chinese),
    melodyDensity: [1.2, 3.0],
    melodyRangeSemitones: [14, 26],
    mix: { targetLufs: -9.5, width: 1.1, reverb: 'short', tone: 'bright' },
    must: ['底鼓切分（不能老实落 1、3）', '贝斯走旋律线', '副歌给转调或高音爆发'],
    never: ['4 小节一个和弦的慢和声节奏', '稀疏旋律', '无切分的四套鼓', '把贝斯当纯根音'],
    refs: [
      { artist: 'RADWIMPS', title: '前前前世', year: 2016 },
      { artist: 'Mr.Children', title: 'くるみ', year: 2003 },
      { artist: 'BUMP OF CHICKEN', title: '天体観測', year: 2001 },
      { artist: 'ヨルシカ', title: 'ただ君に晴れ', year: 2018 },
      { artist: 'SPITZ', title: 'チェリー', year: 1996 },
    ],
  },

  /* 4. 芭乐 */
  ballad: {
    id: 'ballad',
    name: '芭乐',
    nameEn: 'Chinese Ballad',
    family: '华语',
    bpm: [60, 80],
    typicalBpm: 72,
    meter: '4/4',
    modes: ['minor', 'major'],
    minModeCoverage: 0.9,
    progressions: ['I-V-vi-iii-IV-I-IV-V', 'IV-V-iii-vi-ii-V-I', 'I-vi-IV-V'],
    harmonicRhythmBeats: [2, 4],
    groove: { backbeat: [2, 4], hats: '8th', swing: 0, feel: 'slow-ballad' },
    instruments: U(FAM.keys, FAM.orchStrings, ['ebass', 'bass', 'drums', 'egtr', 'harp', 'glock', 'pad', 'fl', 'ob', 'perc']),
    forbidden: U(FAM.hiphop, FAM.chinese, ['suona', 'brass', 'tpt', 'tbn', 'tuba']),
    melodyDensity: [0.3, 0.9],
    melodyRangeSemitones: [12, 22],
    mix: { targetLufs: -12, width: 1.1, reverb: 'long' },
    must: ['钢琴在前', '预副歌必须蓄力（加鼓、加弦乐）', '副歌高音'],
    never: ['快速切分', '复杂爵士和弦', '808', '说唱段', '副歌比主歌还平'],
    refs: [
      { artist: '周杰伦', title: '安静', year: 2001 },
      { artist: '林俊杰', title: '江南', year: 2004 },
      { artist: '五月天', title: '温柔', year: 2000 },
      { artist: '陈奕迅', title: '十年', year: 2003 },
      { artist: '张惠妹', title: '听海', year: 1997 },
    ],
  },

  /* 5. 华语流行 */
  cpop: {
    id: 'cpop',
    name: '华语流行',
    nameEn: 'Chinese Pop',
    family: '华语',
    bpm: [70, 130],
    typicalBpm: 96,
    meter: '4/4',
    modes: ['major', 'minor', 'pentatonicGong', 'pentatonicYu'],
    minModeCoverage: 0.86,
    progressions: ['I-V-vi-iii-IV-I-IV-V', 'IV-V-iii-vi-ii-V-I', 'I-V-vi-IV'],
    harmonicRhythmBeats: [2, 4],
    groove: { backbeat: [2, 4], hats: '8th', swing: 0, feel: 'straight' },
    // 华语流行允许"旋律用长笛/双簧管"这种欧美流行很少见的做法，这正是它的辨识度
    instruments: U(FAM.keys, FAM.orchStrings, ['afl', 'fl', 'ob', 'ebass', 'bass', 'drums', 'egtr', 'guitar', 'glock', 'harp', 'pad', 'perc']),
    forbidden: U(FAM.hiphop, FAM.chinese, ['suona', 'brass', 'tpt', 'tbn', 'tuba', 'timp']),
    melodyDensity: [0.4, 1.2],
    melodyRangeSemitones: [12, 20],
    mix: { targetLufs: -11, width: 1.1, reverb: 'medium' },
    must: ['旋律优先于编曲', '钢琴或吉他打底', '副歌高音', '预副歌蓄力'],
    never: ['808 当主低音', 'trap hi-hat', '复杂爵士和弦', '旋律被编曲盖住'],
    refs: [
      { artist: '周杰伦', title: '七里香', year: 2004 },
      { artist: '王菲', title: '红豆', year: 1998 },
      { artist: '孙燕姿', title: '遇见', year: 2003 },
      { artist: '五月天', title: '倔强', year: 2004 },
      { artist: '张学友', title: '吻别', year: 1993 },
    ],
  },

  /* 6. 华语民谣 */
  folk: {
    id: 'folk',
    name: '华语民谣',
    nameEn: 'Chinese Folk',
    family: '华语',
    bpm: [70, 110],
    typicalBpm: 88,
    meter: '4/4',
    modes: ['major', 'pentatonicGong', 'pentatonicYu'],
    minModeCoverage: 0.85,
    progressions: ['I-V-vi-IV', 'I-IV-V-I'],
    harmonicRhythmBeats: [4, 8],
    groove: { backbeat: [2, 4], hats: 'shaker', swing: 0, feel: 'loose' },
    instruments: U(['guitar', 'bass', 'perc', 'piano', 'harmonica'], FAM.orchStrings.slice(0, 2)),
    forbidden: U(FAM.hiphop, FAM.band.filter((x) => x === 'egtr'), FAM.orchBrass, ['drums', 'suona']),
    melodyDensity: [0.3, 0.9],
    melodyRangeSemitones: [9, 16],
    mix: { targetLufs: -14, width: 0.9, reverb: 'room' },
    must: ['前 30 秒只有吉他', '人声要近', '编曲逐段加法'],
    never: ['重鼓', '失真吉他', '复杂编曲', '一上来就全乐队'],
    refs: [
      { artist: '赵雷', title: '成都', year: 2016 },
      { artist: '宋冬野', title: '董小姐', year: 2013 },
      { artist: '朴树', title: '平凡之路', year: 2014 },
      { artist: '李志', title: '梵高先生', year: 2007 },
    ],
  },

  /* 6. R&B */
  rnb: {
    id: 'rnb',
    name: 'R&B',
    nameEn: 'Contemporary R&B',
    family: '欧美',
    bpm: [60, 100],
    typicalBpm: 78,
    meter: '4/4',
    modes: ['minor', 'dorian'],
    minModeCoverage: 0.88,
    progressions: ['ii7-V7-Imaj7', 'i7-IV7', 'vi-ii-V-I'],
    harmonicRhythmBeats: [2, 4],
    groove: { backbeat: [3], hats: 'triplet', swing: 0.12, feel: 'half-time' },
    instruments: U(['epiano', 'wurli', 'cp80', 'synthbass', 'ebass', 'drums', 'trapkit', 'pad', 'lead', 'glock', 'egtr', 'piano'], FAM.orchStrings),
    forbidden: U(FAM.chinese, FAM.orchBrass, ['timp']),
    melodyDensity: [0.5, 1.4],
    melodyRangeSemitones: [11, 20],
    mix: { targetLufs: -11, width: 1.15, reverb: 'medium', tone: 'dark-highs' },
    must: ['half-time 律动', '七和弦以上', '人声有装饰音（转音/滑音）'],
    never: ['老实四套鼓', '只有三和弦', '旋律一个音都不装饰'],
    refs: [
      { artist: 'Frank Ocean', title: 'Thinkin Bout You', year: 2012 },
      { artist: 'The Weeknd', title: 'Earned It', year: 2015 },
      { artist: 'Usher', title: 'Burn', year: 2004 },
      { artist: '陶喆', title: '爱很简单', year: 1997 },
      { artist: '方大同', title: '爱爱爱', year: 2006 },
    ],
  },

  /* 7. Soul */
  soul: {
    id: 'soul',
    name: '灵魂乐',
    nameEn: 'Soul',
    family: '欧美',
    bpm: [60, 110],
    typicalBpm: 92,
    meter: '4/4',
    modes: ['major', 'blues', 'mixolydian'],
    minModeCoverage: 0.85,
    progressions: ['I7-IV7-V7', 'I-IV-V', '12-bar-blues'],
    harmonicRhythmBeats: [4, 8],
    groove: { backbeat: [2, 4], hats: '8th', swing: 0.08, feel: 'push-pull' },
    instruments: U(['tpt', 'tbn', 'brass', 'organ', 'egtr', 'ebass', 'drums', 'piano', 'perc'], FAM.orchStrings, ['bass']),
    forbidden: U(FAM.hiphop, FAM.chinese, ['synthbass', 'pad', 'lead', 'super']),
    melodyDensity: [0.4, 1.1],
    melodyRangeSemitones: [14, 24],
    mix: { targetLufs: -12, width: 1.05, reverb: 'plate' },
    must: ['号角组（小号/萨克斯/长号）', '重 backbeat', '呼喊式高音与呼应'],
    never: ['808', '纯鼓机', '无号角组', '把和声写得太精确（要"活"）'],
    refs: [
      { artist: 'Aretha Franklin', title: 'Respect', year: 1967 },
      { artist: 'Otis Redding', title: '(Sittin\' On) The Dock of the Bay', year: 1968 },
      { artist: 'Marvin Gaye', title: "What's Going On", year: 1971 },
      { artist: 'Sam Cooke', title: 'A Change Is Gonna Come', year: 1964 },
    ],
  },

  /* 8. City Pop */
  cityPop: {
    id: 'cityPop',
    name: '城市流行',
    nameEn: 'City Pop',
    family: '日系',
    bpm: [95, 125],
    typicalBpm: 112,
    meter: '4/4',
    modes: ['major', 'dorian', 'mixolydian'],
    minModeCoverage: 0.88,
    progressions: ['IVmaj7-III7-vi', 'ii7-V7-Imaj7', 'I-vi-ii-V'],
    harmonicRhythmBeats: [2, 4],
    groove: { backbeat: [2, 4], hats: '16th', swing: 0, feel: 'funk-straight' },
    instruments: U(['cp80', 'epiano', 'ebass', 'egtr', 'drums', 'pad', 'synthbass', 'piano', 'vibes', 'glock'], FAM.orchBrass, FAM.orchStrings),
    forbidden: U(FAM.hiphop, FAM.chinese),
    melodyDensity: [0.6, 1.5],
    melodyRangeSemitones: [12, 22],
    mix: { targetLufs: -11, width: 1.25, reverb: 'gated-80s', tone: 'bright' },
    must: ['maj7/m9 打底', 'slap 或指弹贝斯', '清音吉他 chorus 效果'],
    never: ['失真吉他', 'trap hi-hat', '小调悲情', '干扁的鼓'],
    refs: [
      { artist: '山下达郎', title: 'Ride On Time', year: 1980 },
      { artist: '竹内玛莉亚', title: 'Plastic Love', year: 1984 },
      { artist: '大泷咏一', title: 'A Long Vacation', year: 1981 },
      { artist: '杏里', title: '悲しみがとまらない', year: 1983 },
    ],
  },

  /* 9. 国风 Trap —— 唯一要求五声硬约束的曲风 */
  guofengTrap: {
    id: 'guofengTrap',
    name: '电子国风 / 国风 Trap',
    nameEn: 'Guofeng Trap',
    family: '融合',
    bpm: [70, 90],
    typicalBpm: 84,
    meter: '4/4',
    modes: ['pentatonicYu', 'pentatonicGong', 'pentatonicZhi', 'pentatonicShang'],
    // 五声硬约束：五声音阶必须覆盖 85% 以上
    minModeCoverage: 0.85,
    // 偏音（清角 5 / 变徵 6 / 闰 10 / 变宫 11）总占比上限
    maxPianyinRatio: 0.1,
    // 禁止同时出现 b6 与自然 7（会形成增二度，立刻变日系/中东）
    forbidAugmentedSecond: true,
    progressions: ['drone', 'I-V-vi-IV(pentatonic)', 'I-IV-I-V(pentatonic)'],
    harmonicRhythmBeats: [4, 16],
    groove: { backbeat: [3], hats: 'triplet', swing: 0, feel: 'trap-half-time' },
    instruments: U(FAM.chinese, FAM.hiphop, ['pad', 'organ', 'glock', 'harp', 'cp80', 'impact', 'ebass', 'synthbass'], FAM.orchStrings),
    forbidden: U(FAM.orchWinds, FAM.orchBrass, ['timp', 'egtr']),
    melodyDensity: [0.4, 1.2],
    melodyRangeSemitones: [12, 24],
    mix: { targetLufs: -13, width: 1.0, reverb: 'medium' },
    must: ['五声音阶为骨', '偏音只作经过且占比 <10%', '旋律以级进为主'],
    never: ['西方属七的导音', '把 b6 当结构音', '七声小调直接套民乐音色'],
    refs: [
      { artist: '音阙诗听', title: '芒种', year: 2019 },
      { artist: '周杰伦', title: '青花瓷', year: 2007 },
      { artist: 'HITA', title: '赤伶', year: 2018 },
    ],
  },

  /* 10. Lo-fi Hip-hop */
  lofi: {
    id: 'lofi',
    name: 'Lo-fi Hip-hop',
    nameEn: 'Lo-fi Hip-hop',
    family: '欧美',
    bpm: [70, 90],
    typicalBpm: 80,
    meter: '4/4',
    modes: ['minor', 'dorian'],
    minModeCoverage: 0.88,
    progressions: ['ii7-V7-Imaj7', 'i7-IV7'],
    harmonicRhythmBeats: [8, 16],
    groove: { backbeat: [2, 4], hats: '8th', swing: 0.18, feel: 'loose' },
    instruments: U(['epiano', 'wurli', 'cp80', 'piano', 'bass', 'ebass', 'drums', 'perc', 'pad', 'egtr', 'guitar']),
    forbidden: U(FAM.chinese, FAM.orchBrass, FAM.orchWinds, ['eight08', 'trapkit']),
    melodyDensity: [0.2, 0.7],
    melodyRangeSemitones: [8, 16],
    mix: { targetLufs: -14, width: 0.95, reverb: 'room', tone: 'rolled-off-highs' },
    must: ['噪声层', '高频滚降', '律动松散', '和声节奏放慢到 2 小节'],
    never: ['干净的高频', '强压缩', '复杂编曲', '清晰的瞬态'],
    refs: [
      { artist: 'Nujabes', title: 'Feather', year: 2005 },
      { artist: 'Idealism', title: 'Controlla', year: 2016 },
      { artist: 'Jinsang', title: 'Affection', year: 2017 },
    ],
  },

  /* 11. Bossa Nova */
  bossaNova: {
    id: 'bossaNova',
    name: '巴萨诺瓦',
    nameEn: 'Bossa Nova',
    family: '拉美',
    bpm: [120, 140],
    typicalBpm: 128,
    meter: '2/4',
    modes: ['major', 'minor', 'dorian'],
    minModeCoverage: 0.88,
    progressions: ['ii7-V7-Imaj7', 'Imaj7-vi7-ii7-V7'],
    harmonicRhythmBeats: [2, 4],
    groove: { backbeat: [], hats: 'brush', swing: 0, feel: 'batida' },
    instruments: U(['guitar', 'bass', 'drums', 'piano', 'fl', 'vibes', 'perc'], FAM.orchStrings.slice(0, 3)),
    forbidden: U(FAM.hiphop, FAM.band.filter((x) => x === 'egtr'), FAM.orchBrass, ['egtr']),
    melodyDensity: [0.3, 0.9],
    melodyRangeSemitones: [8, 15],
    mix: { targetLufs: -15, width: 1.0, reverb: 'room' },
    must: ['吉他 batida', '鼓刷', '无强 backbeat', '爵士化和声'],
    never: ['强 backbeat', '失真', '大动态', '高音炫技'],
    refs: [
      { artist: 'Stan Getz & João Gilberto', title: 'The Girl from Ipanema', year: 1964 },
      { artist: 'Antônio Carlos Jobim', title: 'Wave', year: 1967 },
      { artist: '小野丽莎', title: '玫瑰人生', year: 2004 },
    ],
  },

  /* 12. 影视交响 */
  cinematic: {
    id: 'cinematic',
    name: '影视交响',
    nameEn: 'Cinematic Orchestral',
    family: '古典',
    bpm: [60, 140],
    typicalBpm: 90,
    meter: '4/4',
    modes: ['minor', 'dorian', 'harmonicMinor', 'major'],
    minModeCoverage: 0.85,
    progressions: ['i-bVI-bIII-bVII', 'i-iv-VII-III', 'i-bVI-iv-V'],
    harmonicRhythmBeats: [4, 16],
    groove: { backbeat: [], hats: 'none', swing: 0, feel: 'ostinato' },
    instruments: U(FAM.orchStrings, FAM.orchWinds, FAM.orchBrass, FAM.orchPerc, ['timp', 'piano', 'perc', 'drums']),
    forbidden: U(FAM.hiphop, ['egtr', 'ebass', 'synthbass', 'super', 'riser', 'braam'], FAM.chinese),
    melodyDensity: [0.3, 1.0],
    melodyRangeSemitones: [14, 26],
    mix: { targetLufs: -16, width: 1.3, reverb: 'hall' },
    must: ['主题要变形再现', '动态对比 ≥10dB', '弦乐 ostinato 驱动'],
    never: ['鼓机', '808', '短促切分', '全程 tutti 不变'],
    refs: [
      { artist: 'Hans Zimmer', title: 'Time', year: 2010 },
      { artist: 'John Williams', title: "Hedwig's Theme", year: 2001 },
      { artist: 'Howard Shore', title: 'The Shire', year: 2001 },
    ],
  },
};

/** 按 id 取曲风，找不到就报错（避免拼错 id 静默失败） */
export function getGenre(id) {
  const g = GENRES[id];
  if (!g) throw new Error(`未知曲风: ${id}。可用: ${Object.keys(GENRES).join(', ')}`);
  return g;
}

/** 曲风列表（给 CLI 用） */
export function listGenres() {
  return Object.values(GENRES).map((g) => ({
    id: g.id,
    name: g.name,
    family: g.family,
    bpm: g.bpm,
    refs: g.refs.length,
  }));
}
