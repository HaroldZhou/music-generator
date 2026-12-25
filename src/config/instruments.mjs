/**
 * 乐器注册表 —— 引擎的唯一真源。
 *
 * 设计原则（与旧版彻底切割）：
 *  1. 一个 id 就是一件真实乐器（或乐团声部），不再用 "pluck/arp/bell" 这类音色代号。
 *  2. 每个乐器按 **技法**（长音/短音/拨弦）分组，每组指向一个采样 bank；
 *     编曲时按音符时值自动选技法，短音不会再拿长音采样硬砍。
 *  3. 每个技法可以有 **多个 zone**（按音域分区），高音用高音乐器、低音用低音乐器，
 *     像真正的配器那样避免"一把小提琴硬拉低音 C"。
 *  4. 采样缺失时才落到合成层（synth 类乐器本身就是纯合成）。
 *
 * 所有音高用 MIDI 号；音域取真实乐器的可奏范围。
 */

export const ART = {
  LONG: 'long',    // 连奏长音：sus / susVib / arco
  SHORT: 'short',  // 断奏：staccato / spiccato
  PIZZ: 'pizz',    // 拨弦：pizzicato
  HIT: 'hit',      // 敲击（打击乐）
};

/** @typedef {{ bank:string, lo:number, hi:number, gain?:number, tune?:number }} Zone */

const S = (bank, lo, hi, gain = 1, transpose = 0) => ({ bank, lo, hi, gain, transpose });

/**
 * 流行组：按 Billboard 榜单曲目的编曲构成排序（鼓/贝斯/键盘/吉他/弦乐垫…），
 * 采样全部为真实乐器录音。
 */
const POP = {
  piano: {
    group: 'pop', label: '三角钢琴', labelEn: 'Grand Piano', kind: 'sample',
    articulations: { [ART.LONG]: [S('pianoSalamander', 21, 108)] },
    range: [21, 108], gain: 0.46, pan: -0.30, send: 0.20, release: 0.45, velCurve: 1.0, calib: true,
    note: 'Salamander Grand Piano V3（Yamaha C5，16 力度层，CC-BY 3.0）- 16 根音 × 16 层',
  },
  epiano: {
    group: 'pop', label: '电钢琴', labelEn: 'FM Electric Piano', kind: 'sample',
    articulations: { [ART.LONG]: [S('epiano', 24, 96)] },
    range: [24, 96], gain: 0.55, pan: 0.02, send: 0.24, release: 0.4, velCurve: 0.9,
    note: 'VCSL TX81Z FM Piano：22 根音 × 3 力度层',
  },
  guitar: {
    group: 'pop', label: '原声拨弦吉他', labelEn: 'Acoustic Plucked', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('strum', 38, 74)],
      [ART.SHORT]: [S('strum', 38, 74)],
    },
    range: [38, 86], gain: 0.46, pan: -0.46, send: 0.14, release: 0.25, velCurve: 1.1,
    note: 'VCSL Strumstick 指弹：多根音 × 3 力度层（真实拨弦，音色近木吉他）',
  },
  bass: {
    group: 'pop', label: '低音提琴 / 流行贝斯', labelEn: 'Bass', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('cbPizz', 24, 60)],
      [ART.SHORT]: [S('cbPizz', 24, 60)],
    },
    range: [24, 62], gain: 0.54, pan: 0, send: 0.06, release: 0.12, velCurve: 1.0,
    // 采样是低音提琴拨弦，低频体感靠一层正弦 sub 补齐（业界通行的 bass layer 做法）
    layer: { type: 'sub', gain: 0.18, from: 0.5 },
    note: 'VSCO Solo Contrabass Pizz + 正弦 sub 补 40–90Hz',
  },
  strings: {
    group: 'pop', label: '弦乐组（流行垫）', labelEn: 'String Section', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('vlnSus', 55, 100), S('vlaSus', 48, 79), S('vcSus', 36, 67)],
      [ART.SHORT]: [S('vlnSpic', 55, 100), S('vlaSpic', 48, 79), S('vcSpic', 36, 67)],
    },
    range: [36, 100], gain: 0.44, pan: 0.34, send: 0.34, release: 0.5, velCurve: 0.85,
    note: 'VSCO Violin/Viola/Cello Section 三区叠置，按音域自动分区',
  },
  brass: {
    group: 'pop', label: '铜管组', labelEn: 'Brass Section', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('tptSus', 55, 88), S('hnSus', 41, 77), S('tbnSus', 40, 72)],
      [ART.SHORT]: [S('tptStac', 55, 88), S('hnStac', 41, 77), S('tbnStac', 40, 72)],
    },
    range: [40, 88], gain: 0.42, pan: -0.14, send: 0.28, release: 0.3, velCurve: 0.9,
    note: 'VSCO Trumpet / F Horn / Tenor Trombone',
  },
  harp: {
    group: 'pop', label: '竖琴', labelEn: 'Concert Harp', kind: 'sample',
    articulations: { [ART.LONG]: [S('harp', 24, 103)] },
    range: [24, 103], gain: 0.5, pan: 0.16, send: 0.3, release: 0.6, velCurve: 1.0,
    note: 'VCSL Concert Harp：23 根音 × f/mf',
  },
  glock: {
    group: 'pop', label: '钟琴', labelEn: 'Glockenspiel', kind: 'sample',
    articulations: { [ART.LONG]: [S('glock', 72, 108)] },
    // calib：VCSL 钟琴录得极轻（峰值 −23.4dBFS，比钢琴轻 23dB），
    // 不校准的话 gain 0.4 实际只有 −83.6dB，等于没写。校准后按统一参考峰值归一。
    range: [72, 108], gain: 0.4, pan: 0.22, send: 0.34, release: 0.5, velCurve: 1.0, calib: true,
    note: 'VCSL Glockenspiel：7 根音 × soft/medium/loud（录音电平偏低，已校准）',
  },
  perc: {
    group: 'pop', label: '打击点缀', labelEn: 'Percussion', kind: 'sample',
    articulations: { [ART.HIT]: [S('tamb', 0, 127), S('shaker', 0, 127), S('claves', 0, 127)] },
    range: [0, 127], gain: 0.32, pan: 0.46, send: 0.16, release: 0.05, velCurve: 1.0,
    note: 'VCSL Tambourine / Shaker / Claves',
  },
};

/**
 * 交响组：按标准双管—三管编制逐声部建模。
 * 弦乐分五部（含低音提琴），木管/铜管各按真实音域，打击乐用定音鼓+色彩打击。
 */
const ORCH = {
  vln1: {
    group: 'orch', label: '第一小提琴', labelEn: 'Violin I', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('vlnSus', 55, 103)],
      [ART.SHORT]: [S('vlnSpic', 55, 103)],
      [ART.PIZZ]: [S('vlnPizz', 55, 103)],
    },
    range: [55, 103], gain: 0.42, pan: -0.32, send: 0.36, release: 0.55, velCurve: 0.85,
    note: 'VSCO Violin Section（齐奏）',
  },
  vln2: {
    group: 'orch', label: '第二小提琴', labelEn: 'Violin II', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('vlnSus', 55, 100)],
      [ART.SHORT]: [S('vlnSpic', 55, 100)],
      [ART.PIZZ]: [S('vlnPizz', 55, 100)],
    },
    range: [55, 100], gain: 0.38, pan: -0.18, send: 0.36, release: 0.55, velCurve: 0.85,
    note: 'VSCO Violin Section（齐奏）',
  },
  vla: {
    group: 'orch', label: '中提琴', labelEn: 'Viola', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('vlaSus', 48, 93)],
      [ART.SHORT]: [S('vlaSpic', 48, 93)],
      [ART.PIZZ]: [S('vlaPizz', 48, 93)],
    },
    range: [48, 93], gain: 0.4, pan: -0.04, send: 0.36, release: 0.55, velCurve: 0.85,
    note: 'VSCO Viola Section（齐奏）',
  },
  vc: {
    group: 'orch', label: '大提琴', labelEn: 'Cello', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('vcSus', 36, 81)],
      [ART.SHORT]: [S('vcSpic', 36, 81)],
      [ART.PIZZ]: [S('vcPizz', 36, 81)],
    },
    range: [36, 81], gain: 0.46, pan: 0.14, send: 0.34, release: 0.5, velCurve: 0.9,
    note: 'VSCO Cello Section（齐奏）',
  },
  cb: {
    // 低音提琴独奏采样揉音很重，实测基频漂移 15% 以上（tools/probe.mjs 抓到的），
    // 直接用会整条低音线走音。改用已验证音准的大提琴采样同音高顶替：
    // 低音区两者音色几乎不可分辨，音准却是硬指标。
    group: 'orch', label: '低音提琴', labelEn: 'Contrabass', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('vcSus', 28, 67)],
      [ART.PIZZ]: [S('vcPizz', 28, 67)],
    },
    range: [28, 67], gain: 0.5, pan: 0.26, send: 0.24, release: 0.3, velCurve: 0.95,
    note: '大提琴采样低八度（低音提琴采样音准不稳，已弃用）',
  },
  svln: {
    group: 'orch', label: '独奏小提琴', labelEn: 'Solo Violin', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('svlnSus', 55, 103)],
      [ART.PIZZ]: [S('svlnPizz', 55, 103)],
    },
    range: [55, 103], gain: 0.44, pan: -0.24, send: 0.4, release: 0.5, velCurve: 0.9,
    note: 'VSCO Solo Violin（Arco Vib）',
  },
  fl: {
    group: 'orch', label: '长笛', labelEn: 'Flute', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('flSus', 60, 96)],
      [ART.SHORT]: [S('flStac', 60, 96)],
    },
    range: [60, 96], gain: 0.4, pan: -0.1, send: 0.38, release: 0.3, velCurve: 0.85,
    note: 'VSCO Flute（susNV / stac）',
  },
  ob: {
    group: 'orch', label: '双簧管', labelEn: 'Oboe', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('obSus', 58, 91)],
      [ART.SHORT]: [S('obStac', 58, 91)],
    },
    range: [58, 91], gain: 0.38, pan: -0.02, send: 0.38, release: 0.28, velCurve: 0.9,
    note: 'VSCO Oboe（Sus / Stacc）',
  },
  cl: {
    group: 'orch', label: '单簧管', labelEn: 'Clarinet', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('clSus', 50, 94)],
      [ART.SHORT]: [S('clStac', 50, 94)],
    },
    range: [50, 94], gain: 0.38, pan: 0.06, send: 0.36, release: 0.3, velCurve: 0.9,
    note: 'VSCO Clarinet（susLong / stac）',
  },
  bsn: {
    group: 'orch', label: '巴松', labelEn: 'Bassoon', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('bsnSus', 34, 75)],
      [ART.SHORT]: [S('bsnStac', 34, 75)],
    },
    range: [34, 75], gain: 0.4, pan: 0.12, send: 0.34, release: 0.3, velCurve: 0.9,
    note: 'VSCO Bassoon（sus / stac）',
  },
  picc: {
    group: 'orch', label: '短笛', labelEn: 'Piccolo', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('piccSus', 74, 108)],
      [ART.SHORT]: [S('piccStac', 74, 108)],
    },
    range: [74, 108], gain: 0.3, pan: -0.14, send: 0.4, release: 0.25, velCurve: 0.9,
    note: 'VSCO Piccolo（Sus / Stac）',
  },
  hn: {
    group: 'orch', label: '圆号', labelEn: 'Horn', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('hnSus', 41, 77)],
      [ART.SHORT]: [S('hnStac', 41, 77)],
    },
    range: [41, 77], gain: 0.42, pan: 0.2, send: 0.4, release: 0.32, velCurve: 0.9,
    note: 'VSCO F Horn（sus / stac）',
  },
  tpt: {
    group: 'orch', label: '小号', labelEn: 'Trumpet', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('tptSus', 55, 86)],
      [ART.SHORT]: [S('tptStac', 55, 86)],
    },
    range: [55, 86], gain: 0.42, pan: 0.3, send: 0.36, release: 0.26, velCurve: 0.95,
    note: 'VSCO Trumpet（sus / stac）',
  },
  tbn: {
    group: 'orch', label: '长号', labelEn: 'Trombone', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('tbnSus', 40, 72)],
      [ART.SHORT]: [S('tbnStac', 40, 72)],
    },
    range: [40, 72], gain: 0.44, pan: 0.16, send: 0.34, release: 0.28, velCurve: 0.95,
    note: 'VSCO Tenor Trombone（sus / stac）',
  },
  tuba: {
    group: 'orch', label: '大号', labelEn: 'Tuba', kind: 'sample',
    articulations: {
      [ART.LONG]: [S('tubaSus', 26, 65)],
      [ART.SHORT]: [S('tubaStac', 26, 65)],
    },
    range: [26, 65], gain: 0.48, pan: 0.3, send: 0.28, release: 0.28, velCurve: 0.95,
    note: 'VSCO Tuba（sus / stac）',
  },
  timp: {
    group: 'orch', label: '定音鼓', labelEn: 'Timpani', kind: 'sample',
    articulations: { [ART.HIT]: [S('timpani', 38, 57)] },
    range: [38, 57], gain: 0.6, pan: 0.1, send: 0.3, release: 0.1, velCurve: 1.1,
    note: 'VCSL Timpani 1：v2/v3/v4 三层力度',
  },
  bd: {
    group: 'orch', label: '大鼓', labelEn: 'Bass Drum', kind: 'sample',
    articulations: { [ART.HIT]: [S('kick', 0, 127)] },
    range: [0, 127], gain: 0.6, pan: 0.24, send: 0.26, release: 0.1, velCurve: 1.1,
    note: 'VCSL Bass Drum 1',
  },
  snare: {
    group: 'orch', label: '小鼓', labelEn: 'Snare Drum', kind: 'sample',
    articulations: { [ART.HIT]: [S('snare', 0, 127)] },
    range: [0, 127], gain: 0.5, pan: 0.06, send: 0.2, release: 0.08, velCurve: 1.1,
    note: 'VCSL Snare Drum Modern 1',
  },
  cym: {
    group: 'orch', label: '钹', labelEn: 'Cymbals', kind: 'sample',
    articulations: { [ART.HIT]: [S('cymbal', 0, 127)] },
    range: [0, 127], gain: 0.42, pan: -0.24, send: 0.3, release: 0.1, velCurve: 1.1,
    note: 'VCSL Suspended Cymbal 1（hit）',
  },
  xyl: {
    group: 'orch', label: '木琴', labelEn: 'Xylophone', kind: 'sample',
    articulations: { [ART.LONG]: [S('xyl', 60, 108)] },
    range: [60, 108], gain: 0.4, pan: -0.3, send: 0.24, release: 0.3, velCurve: 1.0,
    note: 'VCSL Xylophone（硬槌）',
  },
  tubbell: {
    group: 'orch', label: '管钟', labelEn: 'Tubular Bells', kind: 'sample',
    articulations: { [ART.LONG]: [S('tubbell', 55, 96)] },
    range: [55, 96], gain: 0.42, pan: 0.28, send: 0.42, release: 0.8, velCurve: 1.0,
    note: 'VCSL Tubular Bells 1：pp/f/ff 多层',
  },
  tri: {
    group: 'orch', label: '三角铁', labelEn: 'Triangle', kind: 'sample',
    articulations: { [ART.HIT]: [S('tri', 0, 127)] },
    range: [0, 127], gain: 0.3, pan: -0.2, send: 0.36, release: 0.1, velCurve: 1.0,
    note: 'VCSL Triangles',
  },
  // ---- University of Iowa MIS（2014，ff 单层真实录音）----
  bcl: {
    group: 'orch', label: '低音单簧管', labelEn: 'Bass Clarinet', kind: 'sample',
    articulations: { [ART.LONG]: [S('bcl', 37, 82)] },
    range: [37, 82], gain: 0.4, pan: 0.06, send: 0.36, release: 0.3, velCurve: 0.9,
    note: 'Iowa MIS（2014，ff 单层）',
  },
  btbn: {
    group: 'orch', label: '低音长号', labelEn: 'Bass Trombone', kind: 'sample',
    articulations: { [ART.LONG]: [S('btbn', 25, 51)] },
    range: [25, 51], gain: 0.45, pan: 0.16, send: 0.34, release: 0.28, velCurve: 0.95,
    note: 'Iowa MIS（2014，ff 单层）',
  },
  afl: {
    group: 'orch', label: '中音长笛', labelEn: 'Alto Flute', kind: 'sample',
    articulations: { [ART.LONG]: [S('afl', 55, 91)] },
    range: [55, 91], gain: 0.38, pan: -0.12, send: 0.38, release: 0.3, velCurve: 0.85,
    note: 'Iowa MIS（2014，ff 单层，含颤音）',
  },
  bfl: {
    group: 'orch', label: '低音长笛', labelEn: 'Bass Flute', kind: 'sample',
    articulations: { [ART.LONG]: [S('bfl', 48, 85)] },
    range: [48, 85], gain: 0.4, pan: -0.06, send: 0.38, release: 0.32, velCurve: 0.85,
    note: 'Iowa MIS（2014，ff 单层）',
  },
  marimba: {
    group: 'orch', label: '马林巴', labelEn: 'Marimba', kind: 'sample',
    articulations: { [ART.LONG]: [S('marimba', 36, 96)] },
    range: [36, 96], gain: 0.42, pan: -0.18, send: 0.28, release: 0.6, velCurve: 1.0,
    note: 'Iowa MIS（2014，ff 单层，yarn 槌）',
  },
  vibes: {
    group: 'orch', label: '颤音琴', labelEn: 'Vibraphone', kind: 'sample',
    articulations: { [ART.LONG]: [S('vibes', 36, 96)] },
    range: [36, 96], gain: 0.4, pan: 0.12, send: 0.32, release: 0.5, velCurve: 1.0,
    note: 'VCSL Vibraphone Hard Mallets（v2/v3 两层）',
  },
  gong: {
    group: 'orch', label: '锣 / 大锣', labelEn: 'Gong', kind: 'sample',
    articulations: { [ART.HIT]: [S('gong', 0, 127)] },
    range: [0, 127], gain: 0.42, pan: 0.3, send: 0.4, release: 0.2, velCurve: 1.1,
    note: 'VCSL Gong 1（p/fff 两层）',
  },
  crotales: {
    group: 'orch', label: '古钹', labelEn: 'Crotales', kind: 'sample',
    articulations: { [ART.HIT]: [S('crotales', 84, 108)] },
    range: [84, 108], gain: 0.34, pan: -0.22, send: 0.36, release: 0.1, velCurve: 1.0,
    note: 'Iowa MIS（2014，ff）',
  },
  egtr: {
    group: 'pop', label: '电吉他', labelEn: 'Electric Guitar', kind: 'sample',
    articulations: { [ART.LONG]: [S('egtr', 40, 88)] },
    range: [40, 88], gain: 0.42, pan: -0.32, send: 0.2, release: 0.28, velCurve: 0.9,
    note: 'Karoryfer ShinyGuitar electric（vl1–vl4 四层，CC0）',
  },
  ebass: {
    group: 'pop', label: '电贝斯', labelEn: 'Electric Bass', kind: 'sample',
    articulations: { [ART.LONG]: [S('ebass', 28, 60)] },
    range: [28, 60], gain: 0.52, pan: 0, send: 0.05, release: 0.15, velCurve: 1.0, sustainComp: 8,
    note: 'Karoryfer Growlybass sustain（pp/p/f/ff 四层，CC0）',
  },
};

/** 合成器：流行组里采样无法覆盖的电子音色，参数按目标音色的频谱特征给。 */
const SYNTH = {
  pad: {
    group: 'pop', label: '合成垫', labelEn: 'Synth Pad', kind: 'synth',
    synth: { osc: ['sawtooth', 'sawtooth', 'triangle'], detune: [-9, 0, 8], attack: 0.55, decay: 0.8,
      sustain: 0.75, release: 1.1, cutoff: 1400, cutoffEnv: 1.35, q: 0.7, unison: 2, spread: 12, width: 0.8 },
    range: [36, 96], gain: 0.20, pan: -0.06, send: 0.45, release: 1.1, velCurve: 0.7,
    note: '三振荡器失谐 + 低通包络',
  },
  lead: {
    group: 'pop', label: '合成主音', labelEn: 'Synth Lead', kind: 'synth',
    synth: { osc: ['sawtooth', 'square'], detune: [0, 7], attack: 0.012, decay: 0.22,
      sustain: 0.62, release: 0.22, cutoff: 2600, cutoffEnv: 1.5, q: 1.1, drive: 0.25, width: 0.35 },
    range: [48, 96], gain: 0.22, pan: 0.16, send: 0.3, release: 0.22, velCurve: 1.0,
    note: '锯齿+方波，软削波增谐波',
  },
  synthbass: {
    group: 'pop', label: '合成贝斯', labelEn: 'Synth Bass', kind: 'synth',
    synth: { osc: ['sine', 'sawtooth'], detune: [0, 0], attack: 0.006, decay: 0.28,
      sustain: 0.55, release: 0.09, cutoff: 420, cutoffEnv: 2.0, q: 0.9, drive: 0.3, width: 0 },
    range: [24, 60], gain: 0.3, pan: 0, send: 0.05, release: 0.1, velCurve: 1.0,
    note: '正弦主体 + 锯齿谐波 + 低通包络',
  },
};

/** 套鼓：每件鼓独立电平/声像/发送，采样取自 VCSL 现代鼓与镲。 */
const DRUMS = {
  drums: {
    group: 'pop', label: '套鼓', labelEn: 'Drum Kit', kind: 'drumkit',
    // calib：VCSL 套鼓各力度层的录音电平差到 20dB 以上（军鼓 v3 层峰值 0.033、
    // v5 层 0.489），不校准的话"中等力度"抽到哪一层全看运气，整套鼓听着只剩底鼓。
    // 开启后每层拉平到同峰值，力度交给 velCurve。
    calib: true,
    range: [0, 127], gain: 0.9, pan: 0, send: 0.1, release: 0.05, velCurve: 1.1,
    pieces: {
      // maxLen：one-shot 有效长度。底鼓采样 3 秒，但 92% 能量在前 0.1 秒，
      // 每一下都播完 3 秒会在密集段落里把低频叠糊。
      kick:   { bank: 'kick',   gain: 0.82, pan: 0,     send: 0.03, tune: 0, maxLen: 0.35,
                // 采样本体只到 63Hz，20–63Hz 靠这层正弦补。
                // 44Hz 是量出来的：参照曲（Emotions Run High）18–70Hz 的加权中心 49.9Hz、
                // 峰值 43.1Hz，我们原来锁在 55Hz，低频整个偏高一个档，
                // 结果能量全堆在 63–125Hz，20–63Hz 只有 9%（参照 37%）。
                // v1.11：gain 0.74→0.60、decay 72ms→92ms。原因是贝斯顶上来之后（见
                // jrock.mjs 的 gain 2.90），低频段不再需要靠底鼓一个人撑，
                // 底鼓退回打击乐的角色，低频段的持续能量交给贝斯。
                sub: { freq: 44, gain: 0.66, drop: 12, decay: 0.092, atk: 0.004 } },
      // HitSN = 带响弦的军鼓（2–8kHz 有 12% 能量）；HitNS = 无响弦的敲边（99.6% 在 1kHz 以下）。
      // 不指定就会随机抽到敲边，军鼓听起来像木箱，整个中高频发空。
      snare:  { bank: 'snare',  gain: 1.05, pan: 0.06,  send: 0.12, tune: 0, variant: 'HitSN', maxLen: 0.30 },
      // 踩镲是 8k 以上唯一的来源（air 40%，贡献指数 88%），电平不够整首就没有空气感
      hat:    { bank: 'hihat',  gain: 0.72, pan: 0.26,  send: 0.08, tune: 0, variant: 'closed', maxLen: 0.22 },
      // 开镲：编曲层一直在写 openhat，但套鼓里原来没有这一件，12 个音符全部静音。
      openhat:{ bank: 'hihat',  gain: 0.55, pan: 0.20,  send: 0.14, tune: 0, variant: 'open', maxLen: 0.90 },
      // 采样库只有 TomH 一种通鼓，三个鼓位靠变调区分。原来 tomHigh 调 +4 半音，
      // 等于把唯一真实录音又往上推 —— 现在让 tomHigh 用原音高，中/低鼓往下变调。
      tomLow: { bank: 'tom',    gain: 0.95, pan: -0.22, send: 0.14, tune: -10, maxLen: 0.55 },
      tomMid: { bank: 'tom',    gain: 0.92, pan: 0.02,  send: 0.14, tune: -5, maxLen: 0.55 },
      tomHigh:{ bank: 'tom',    gain: 0.90, pan: 0.22,  send: 0.14, tune: 0, maxLen: 0.55 },
      // v1.16（O14）：原来的 crash 借的是 cymbal bank 的 'plain' 单次击打。
      // 实测那件采样质心 654Hz、41% 能量在 500Hz、52% 在 1k、4k 只有 3.3%，
      // 6 秒衰减 —— 那是一面**大吊镲/铜锣**，不是 crash。整首歌的 4k 以上
      // 因此只有踩镲一个来源，"crash 落下去反而更暗"就是这么来的。
      // 换成 VCSL Clash Cymbals 1（两片对击）：质心 8217、2k/4k/8k/16k 分别
      // 5.3/11.8/24.2/43.6%，衰减到 −20dB 只要 0.57s，是真正的 crash。
      // maxLen 3.0s：采样本体 8.5s，但 2.5s 之后已经在 −50dB 以下，
      // 留全长度只会让三下 crash 的尾巴糊在一起（截断处有 15ms 淡出，不会咔）。
      // gain 6.0 不是"手感"是量出来的：calib 已把每层峰值拉到 0.70，编曲层给 crash 的
      // 力度是 0.44（pow(0.44,1.1)=0.40），于是 0.90 的推子只有 −13.4dBFS 峰值——
      // 比军鼓低 17dB、比整轨峰值低 25dB，落在混音里等于没敲。
      // 拉到 6.0 后单次击打峰值 ≈ +3dBFS（与军鼓齐平、比整轨峰值低 9dB），
      // 这才是摇滚里"镲一落、段落就换气"的电平关系。
      // v1.17 再提到 7.0：副歌反 16 分闭镲改成 ghost（见 jrock.mjs）之后 4kHz 带
      // 从 0.5% 掉回 0.4%，而 4k 正是"临场感"那一带。补回 1dB 后 4k 回到 0.5%（参照 0.5），
      // 单次击打峰值 +4.1dBFS（军鼓 +3.4），仍是"重音"而不是"盖过一切"。
      // 注意这个推子绑定了编曲层的力度：如果以后把 crash 的 vel 从 0.44 提到 0.8
      // （音乐上更合理，会抽到 ff 层），要按 (0.8/0.44)^1.1 ≈ 1.95 倍反向收回来。
      crash:  { bank: 'crash',  gain: 7.00, pan: -0.3,  send: 0.22, tune: 0, maxLen: 3.0 },
      // ride：换成 susCymb2 的 bell（质心 5186、4k 37%、8k 31%、衰减 0.18s）。
      // 比原来 susCymb1 bell（质心 4068、衰减 0.97s）更短更亮，镲帽的定位更清楚。
      // 编曲层仍未启用（见 backlog §20.1 与 O11 的"主歌偏暗"结论）。
      ride:   { bank: 'ride',   gain: 0.72, pan: 0.3,   send: 0.18, tune: 0, variant: 'bell' },
      perc:   { bank: 'tamb',   gain: 0.60, pan: 0.26,  send: 0.16, tune: 0, maxLen: 0.8 },
    },
    note: 'VCSL Kick/Snare/Tom/HiHat/Cymbal + Tambourine',
  },
};

/** 现代电子/影视音色：808 低音、supersaw、FX（程序化，无采样）。 */
const MODERN = {
  eight08: {
    group: 'pop', label: '808 低音', labelEn: '808 Bass', kind: 'synth808',
    // v1.27（M18）：drive 0.4 → 2.0。
    //
    // 问题：trap 的 20Hz 带 55.8%（正常应 < 45%）、250Hz 带只有 0.7%——
    // 低频全堆在基频上，没有谐波，所以在手机/笔记本上"听不见低音"（小喇叭放不出 40Hz）。
    // 808 的谐波靠 tanh 饱和产生（`drive = 1 + p.drive*3`），0.4 只到 2.2，几乎是纯正弦。
    //
    // 实测（trap，seed 42）：
    //   drive 0.4 → 20Hz 55.8 / 125Hz 4.5 / 250Hz 0.7 / 质心 620
    //   drive 1.2 → 54.1 / 7.5 / 1.5 / 568
    //   drive 2.0 → 52.8 / 8.7 / 2.3 / 556   ← 采用（250Hz 过 2%）
    //   drive 2.6 → 52.2 / 9.0 / 2.7 / 552（再往上增益递减，失真过头）
    // Crest 不变（13.2）——饱和没有压瞬态，只是加了谐波。
    synth: { pitchDrop: 24, pitchTime: 0.06, drive: 2.0, click: 0.25, release: 0.35, attack: 0.004 },
    range: [24, 48], gain: 0.32, pan: 0, send: 0.06, velCurve: 1.0,
    note: 'sin 音高下滑 + click + tanh 饱和（程序化 808，重饱和版）',
  },
  super: {
    group: 'pop', label: 'Supersaw 主音', labelEn: 'Supersaw', kind: 'synth',
    synth: { osc: ['sawtooth'], detune: [-9, 0, 9], unison: 5, spread: 12, attack: 0.01, decay: 0.25, sustain: 0.6, release: 0.18, cutoff: 3200, cutoffEnv: 1.4, drive: 0.25 },
    range: [48, 96], gain: 0.24, pan: 0.08, send: 0.28, release: 0.18, velCurve: 1.0,
    note: '5 振荡器失谐 + 滤波 + 软削波',
  },
  riser: {
    group: 'pop', label: 'Riser 升频', labelEn: 'Riser', kind: 'fx',
    fx: { type: 'riser', dur: 2.0, low: 200, oct: 7.5 }, range: [0, 127],
    gain: 0.34, pan: 0, send: 0.5, release: 2.0,
  },
  impact: {
    group: 'pop', label: 'Impact 撞击', labelEn: 'Impact', kind: 'fx',
    fx: { type: 'impact', dur: 1.2, f0: 70 }, range: [0, 127],
    gain: 0.4, pan: 0, send: 0.4, release: 1.2,
  },
  braam: {
    group: 'pop', label: 'Braam 铜管撞', labelEn: 'Braam', kind: 'fx',
    fx: { type: 'braam', dur: 1.6, f0: 55, cutoff: 520 }, range: [0, 127],
    gain: 0.36, pan: 0, send: 0.4, release: 1.6,
  },
};

/** 国风/现代鼓机/管风琴（CC0 采样） */
const WORLD = {
  guzheng: {
    group: 'pop', label: '古筝', labelEn: 'Guzheng', kind: 'sample',
    articulations: { [ART.LONG]: [S('guzheng', 38, 86)] },
    range: [38, 86], gain: 0.42, pan: -0.22, send: 0.3, release: 0.6, velCurve: 1.0,
  },
  xiao: {
    group: 'pop', label: '箫', labelEn: 'Xiao', kind: 'sample',
    articulations: { [ART.LONG]: [S('xiao', 42, 72)] },
    range: [42, 72], gain: 0.34, pan: -0.12, send: 0.4, release: 0.32, velCurve: 0.9,
  },
  suona: {
    group: 'pop', label: '唢呐', labelEn: 'Suona', kind: 'sample',
    articulations: { [ART.LONG]: [S('suona', 46, 77)] },
    range: [46, 77], gain: 0.38, pan: 0.12, send: 0.35, release: 0.25, velCurve: 0.95,
  },
  erhu: {
    group: 'pop', label: '二胡', labelEn: 'Erhu', kind: 'sample',
    articulations: { [ART.LONG]: [S('erhu', 55, 84)] },
    range: [55, 84], gain: 0.4, pan: -0.15, send: 0.35, release: 0.4, velCurve: 0.9,
  },
  organ: {
    group: 'orch', label: '管风琴', labelEn: 'Pipe Organ', kind: 'sample',
    articulations: { [ART.LONG]: [S('organ', 24, 84)] },
    range: [24, 84], gain: 0.4, pan: 0, send: 0.45, release: 0.5, velCurve: 0.9,
  },
  trapkit: {
    group: 'pop', label: 'Trap 鼓机', labelEn: 'Trap Kit', kind: 'drumkit',
    range: [0, 127], gain: 0.8, pan: 0, send: 0.1, release: 0.05, velCurve: 1.1,
    pieces: {
      kick:    { bank: 'tk_kick',    gain: 0.9,  pan: 0,     send: 0.02 },
      snare:   { bank: 'tk_snare',   gain: 0.8,  pan: 0.04,  send: 0.1 },
      clap:    { bank: 'tk_clap',    gain: 0.75, pan: 0.06,  send: 0.12 },
      hat:     { bank: 'tk_hat',     gain: 0.45, pan: 0.24,  send: 0.06 },
      openhat: { bank: 'tk_openhat', gain: 0.4,  pan: 0.2,   send: 0.08 },
      rim:     { bank: 'tk_rim',     gain: 0.5,  pan: -0.2,  send: 0.08 },
      cowbell: { bank: 'tk_cowbell', gain: 0.4,  pan: 0.3,   send: 0.1 },
      tomLow:  { bank: 'tk_tom',     gain: 0.6,  pan: -0.2,  send: 0.12 },
      crash:   { bank: 'tk_crash',   gain: 0.45, pan: -0.3,  send: 0.2 },
      sub808:  { bank: 'tk_808',     gain: 0.8,  pan: 0,     send: 0.02 },
    },
  },
};

const KEYS = {
  prepiano: {
    group: 'pop', label: 'Prepared 钢琴', labelEn: 'Prepared Piano', kind: 'sample',
    articulations: { [ART.LONG]: [S('prepiano', 21, 108)] },
    range: [21, 108], gain: 0.4, pan: -0.1, send: 0.25, release: 0.5, velCurve: 0.9,
  },
  wurli: {
    group: 'pop', label: 'Wurlitzer 电钢', labelEn: 'Wurlitzer', kind: 'sample',
    articulations: { [ART.LONG]: [S('wurli', 21, 96)] },
    range: [21, 96], gain: 0.42, pan: -0.06, send: 0.25, release: 0.3, velCurve: 0.95,
  },
  cp80: {
    group: 'pop', label: 'CP80 电钢', labelEn: 'CP80', kind: 'sample',
    articulations: { [ART.LONG]: [S('cp80', 24, 96)] },
    range: [24, 96], gain: 0.42, pan: 0.08, send: 0.25, release: 0.3, velCurve: 0.95,
  },
};

export const INSTRUMENTS = { ...POP, ...ORCH, ...SYNTH, ...MODERN, ...WORLD, ...KEYS, ...DRUMS };

export const INSTRUMENT_IDS = Object.keys(INSTRUMENTS);

/** 编制分组，供编曲器与文档共用 */
export const GROUPS = {
  pop: ['piano', 'epiano', 'guitar', 'bass', 'ebass', 'egtr', 'strings', 'brass', 'harp', 'glock', 'pad', 'lead', 'synthbass', 'eight08', 'super', 'riser', 'impact', 'braam', 'guzheng', 'xiao', 'suona', 'erhu', 'trapkit', 'prepiano', 'wurli', 'cp80', 'drums', 'perc'],
  orch: ['vln1', 'vln2', 'vla', 'vc', 'cb', 'svln', 'fl', 'ob', 'cl', 'bsn', 'picc', 'hn', 'tpt', 'tbn', 'tuba', 'timp', 'bd', 'snare', 'cym', 'xyl', 'tubbell', 'tri', 'bcl', 'btbn', 'afl', 'bfl', 'marimba', 'vibes', 'gong', 'crotales'],
};

/** 混音总线预设：流行更紧、交响更宽更长混响；targetLufs 是**积分 LUFS**（v1.39 起） */
export const MIX = {
  pop: {
    musicBus: { gain: 1.0, glue: { threshold: -19, ratio: 1.4, kneeDb: 8, attack: 0.025, release: 0.24 } },
    drumRoom: { seconds: 0.36, decay: 4.0, preDelay: 0.008, mix: 0.45, width: 1.0, wetHp: 380, wetGain: 6.5 },
    reverb: { seconds: 1.6, decay: 3.0, preDelay: 0.012, mix: 0.16, width: 0.9, wetHp: 220 },
    roomTone: { dbfs: -74, lp: 2400, hp: 70 },
    master: {
      // 与 rock 同因：−25dB / 3.5:1 实测吃 13.7dB 增益衰减，Crest 被压到 12.9。
      // 峰值锁死时 Crest 只由 RMS 决定，压缩越重 Crest 越低，副歌就没有"起来"的感觉。
      drive: 0.07, ceiling: 0.94, width: 1.15, targetLufs: -14.5, truePeakDb: -1.0,
      compress: { threshold: -20, ratio: 2.2, kneeDb: 8, attack: 0.005, release: 0.13 },
    },
  },
  modern: {
    // 注意：这个预设目前没有任何曲风引用（pop/orch/rock/wide 才是活配置）。
    // 保留是因为它是"更响、更紧"的现代流行方向，实验新曲风时可以直接借用；
    // 但改它不会影响现有四首，别在这里调参后去验收里找变化。
    reverb: { seconds: 1.8, decay: 2.8, preDelay: 0.018, mix: 0.20, width: 0.95 },
    master: {
      drive: 0.07, ceiling: 0.91, width: 1.1, targetLufs: -14.5, truePeakDb: -1.0,
      compress: { threshold: -28, ratio: 3.2, kneeDb: 8, attack: 0.01, release: 0.15 },
    },
  },
  wide: {
    musicBus: { gain: 1.0, glue: { threshold: -22, ratio: 1.5, kneeDb: 8, attack: 0.028, release: 0.25 } },
    drumRoom: { seconds: 0.30, decay: 4.2, preDelay: 0.006, mix: 0.35, width: 1.0, wetHp: 450, wetGain: 5.5 },
    reverb: { seconds: 1.9, decay: 2.8, preDelay: 0.018, mix: 0.18, width: 1.0, wetHp: 250 },
    roomTone: { dbfs: -77, lp: 2400, hp: 60 },
    master: {
      // v1.13：原来 threshold −28 / ratio 3.2 对 trap 这种"持续低频 + 808"的素材
      // 等于用压缩器当响度工具，实测吃 13.1dB 增益衰减、Crest 掉到 12.3（参照 17.1）。
      // 改成 −22 / 2.0 / release 220ms，让压缩器跟段落而不是跟 808 的每一拍。
      // targetLufs −13 → −14：响度让 1dB 给动态，trap 的低频本来就不靠响度撑。
      drive: 0.06, ceiling: 0.91, width: 1.7, targetLufs: -14.5, truePeakDb: -1.0,
      compress: { threshold: -22, ratio: 2.0, kneeDb: 8, attack: 0.012, release: 0.22 },
    },
  },
  rock: {
    // v1.28（M20）：music bus —— 除鼓和贝斯之外的所有声部走一条独立母线，
    // 母线级做一次温和 glue 压缩（1.8:1、attack 30ms、release 250ms）。
    //
    // 为什么需要：之前钢琴/吉他/pad/弦乐直接加进主输出，等于共用一条没有任何处理的线。
    // glue 的作用不是"压响"，是让这几件乐器作为一个整体咬合。
    //
    // 参数必须是"慢起、低比"：attack 30ms 让瞬态过去，ratio 1.8 只做咬合。
    // 快起高比会把钢琴起音压平——那正是 v1.12 花很大力气才避免的事。
    //
    // 实测（jrock，seed 42）：谱质心 280 → **263**（参照 260）、500Hz 带 5.2 → 4.5（参照 4.8）、
    // 4k 带不变 0.50、Crest 不变 14.7。质心那 17Hz 正是 v1.27 加十六分之后涨上来的，
    // glue 把它压回去了——但不是靠 EQ 削高频，是靠"中频不再忽大忽小"。
    musicBus: { gain: 1.0, glue: { threshold: -20, ratio: 1.8, kneeDb: 8, attack: 0.03, release: 0.25 } },
    reverb: { seconds: 1.2, decay: 3.2, preDelay: 0.008, mix: 0.12, width: 0.85, wetHp: 300 },
    roomTone: { dbfs: -76, lp: 2600, hp: 70 },
    // v1.15：鼓组房间声（O11 的第一块，鼓组单独一条总线）。
    // 参数是照真实鼓组房间的三个特征定的，不是拍的：
    //   seconds 0.32 —— RT60 要刚好盖住主歌 8 分闭镲的 267ms 空隙，再长就盖到整小节了
    //   decay 4.2    —— damp = 0.5 − decay×0.1 = 0.08，高频几乎不衰减。
    //                   房间声的价值就在高频反射（2–8kHz），低频全被 wetHp 切掉
    //   wetHp 420    —— 房间声不该有低频，否则底鼓又变成一团"轰"
    //   mix 0.20     —— 再高就开始"浴室"，再低填不满空隙
    drumRoom: { seconds: 0.34, decay: 4.4, preDelay: 0.005, mix: 0.75, width: 1.0, wetHp: 420, wetGain: 9.0 },
    master: {
      // 参照曲实测 RMS −17.9 / Crest 16.2。峰值锁在 0.94（−0.54dBFS）后
      // Crest 就等于 −0.54 − RMS，要 16dB 就必须把 RMS 放到 −16.5。
      // 原来 −15.5 换来的是"更响但更平"，鼓的瞬态被压没了 —— 摇滚最忌讳这个。
      // v1.12：width 1.0 → 1.45。M/S 加宽只放大侧信号，底鼓/贝斯/主旋律在 M 里不受影响。
      // 实测 Side/Mid −13.8 → −10.6（参照 −10.8）、相关度 0.92 → 0.84（参照 0.85）、
      // 单声道损失 −0.18 → −0.37dB（参照 −0.4）—— 三项同时命中参照。
      // 原来声场窄不是 pan 摆位的问题（把吉他 −0.34→−0.48 只换来 0.1dB），
      // 而是整条链没有做过宽度处理。
      // v1.36：targetLufs −16.5 → −12.5。依据：RADWIMPS《前前前世》实测 RMS −10.2。
      // 我们原来是 −16.5，比商业 J-rock 轻 6.3dB —— 在播放列表里会明显"小一号"。
      // 取 −12.5 是折中：既补上大部分响度差，又不追到 −10 那种把 Crest 压到 10 的程度
      // （我们的 Crest 13.2 仍比参照的 10.2 保留更多瞬态）。
      drive: 0.07, ceiling: 0.94, width: 1.18, targetLufs: -14.5, truePeakDb: -1.0,
      // v1.14：总线 EQ（jrock 专用，其它曲风不配 eq 就完全跳过）。
      //
      // 标定过程踩了两个坑，都是口径问题：
      //
      // 坑一：`compare_reference` 的八度带是**以下限划分**的——标着 `500` 的那一列
      // 实际是 500–1000Hz，不是"以 500 为中心"。第一版按"500 带 = 354–707"去削 480Hz，
      // 削了 3.5dB 只换来 0.3pp；改到 700Hz 才一刀见效（8.4 → 5.1）。
      //
      // 坑二：**质心不是亮度的可靠代理**。低频占总能量 70%+，它是质心分母的主导项，
      // 所以"削低频"会让质心**升高**（分母掉得比分子多）。实测削 85Hz 2dB，质心 265 → 297。
      // 判断亮度要看八度带，不要看质心。
      //
      // 最终四段（实测 seed 42，括号内为参照）：
      //   45Hz  low shelf −1.2 → 20Hz 带 37.7%（37.6）
      //   350Hz peak −2.2 Q1.3 → 250Hz 带 4.4%（4.6）
      //   700Hz peak −4.0 Q0.9 → 500Hz 带 5.0%（4.8）  ← 这一刀是"糊"的正解
      //   1250Hz peak +2.4 Q1.0 → 1kHz 带 2.8%（3.6），质心 265（260）
      //
      // 为什么补中频用 peak 不用 high shelf：high shelf 2kHz +2dB 试过，
      // 1k 只从 2.1 到 2.4，却把 4k/8k 一起抬起来，质心冲到 311。
      eq: [
        // v1.36：整条 EQ 重写。依据是 RADWIMPS《前前前世》的八度带实测
        // （CC 参照曲是素材库，它的频段形状本身就有病，把我们带偏了）。
        //
        // 实测差距（参照 / 我们改前）：
        //   20–63Hz   34.7% / 72.0%   ← 低频多一倍
        //   250–500    24.0% /  8.3%   ← 少 3 倍
        //   1k–2k      19.6% /  3.5%   ← 少 5.6 倍
        //   4k–8k       5.7% /  0.7%   ← 少 8 倍
        //
        // 关键认知：**百分比是相对总量**。低频占 71% 时，中高频最多只能占 29%，
        // 所以"提中频"永远提不上去——必须先砍低频。这一版砍了 8dB 超低频，
        // 中高频占比才自己浮上来。
        //
        // 为什么不用高通代替 lowshelf：48Hz 一阶高通只衰减 6dB/oct，
        // 到 30Hz 才 -12dB，对 44Hz 的底鼓 sub 几乎没用；lowshelf 是平台式衰减。
        { type: 'highpass', f: 70, q: 0.7 },
        { type: 'lowshelf', f: 110, gainDb: -6 },
        { type: 'peak', f: 250, gainDb: -2, q: 1.0 },
        { type: 'peak', f: 500, gainDb: -2, q: 1.1 },
        { type: 'peak', f: 1200, gainDb: 3, q: 0.9 },
        // v1.37：+9 → +5。+9 是把**所有**声部一起抬进 1–4kHz，结果六个声部抢同一块，
        // 听感是"杂乱"而不是"清晰"。清晰来自"谁该占这一段"的分配，
        // 不是来自把整段抬起来——所以改成声部级高切（pad 2.2k / 弦乐 1.8k / 钟琴 hp 900），
        // 母带只补剩下的缺口。
        { type: 'peak', f: 2400, gainDb: 5, q: 0.8 },
        // 高频搁架只给 +2：给到 +6 时谱平坦度从 0.013 涨到 0.025（参照 0.005），
        // 说明抬起来的是**噪声**不是乐器泛音。斜率 −7.4 vs 参照 −12.8 也是同一个信号：
        // 真实乐器的高频是陡降的（泛音逐级衰减），白噪声是平的。
        { type: 'highshelf', f: 5000, gainDb: 2 },
      ],
      // attack 6ms 会把底鼓的音头削掉，release 160ms 又短于底鼓的最短间隔
      // （168BPM 下 0.25 拍 = 89ms），压缩器还没恢复就再次触发 —— 这就是"音量忽高忽低"
      // 里那层节拍级的抽吸。放慢到 15ms / 280ms，让它跟段落而不是跟每一拍。
      // v1.25（M21）：这一组是**自动搜索后确认保留**的。
      // 搜索空间 6 维（threshold/ratio/release/width/drive/targetLufs）、140 组随机 +
      // 两轮坐标下降，带三条硬约束（4k 带 ≥0.48、8k 带 ≥0.28、peak ≤0.99）。
      // 结论：当前配置 cost 2.20，搜索到的最好 2.15 —— **差 0.05，属于噪声**。
      //
      // 扫 drive × ratio 的二维表（其余不变）看清了权衡在哪里：
      //   drive 0.03/0.07/0.12/0.20 × ratio 1.5 → Crest 14.8/14.7/14.5/13.9，4k 全是 0.50
      //   drive 0.07 × ratio 1.2 → Crest 15.3，但 4k 掉到 0.40
      // 也就是说 **4k 带是被 ratio 换走的，不是 drive**（第一版判断反了）。
      // ratio 1.2 少压 0.7dB，瞬态之间的"密度"下降，4k 的能量占比跟着掉。
      // 既然 4k 0.5 是 v1.16/v1.17 好不容易追上参照的，就保 ratio 1.5；
      // 而 drive 从 0.07 降到 0.03 只换 0.1dB Crest，不值得动。
      // 详见 backlog §32。
      compress: { threshold: -16, ratio: 1.5, kneeDb: 10, attack: 0.015, release: 0.28 },
    },
  },
  orch: {
    reverb: { seconds: 3.2, decay: 2.2, preDelay: 0.028, mix: 0.30, width: 1.0, wetHp: 120 },
    roomTone: { dbfs: -80, lp: 2000, hp: 50 },
    master: {
      // 1.35 的 M/S 加宽把单声道损失推到 −1.7dB（参照 −1.1）。交响的宽度应该来自
      // 声部摆位（一提左、大提右）和厅堂混响，不该靠相位差硬撑。
      drive: 0.06, ceiling: 0.92, width: 1.1, targetLufs: -18.0, truePeakDb: -1.0,
    },
  },
};
