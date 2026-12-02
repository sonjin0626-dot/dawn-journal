(() => {
  "use strict";

  // ゼロ歪み・完全リニア音響＆加算合成エンジン（外部依存ゼロ・Web Audio API）
  const MAX_NORMAL_VOICES = 9;
  const PRIORITY_EXTRA_VOICES = 4;
  const VOICE_STEAL_FADE_SEC = 0.03;
  const LOOKAHEAD_SEC = 0.008;
  const MIN_NOTE_GAP_MS = 58;
  const ROOM_IR_DURATION_SEC = 0.42;
  const BIRD_AIR_IR_DURATION_SEC = 0.14;

  // 4つの曲調（メロディ自動演奏用コード進行）
  const MOODS = {
    // 1. 静かな朝の賛歌（穏やかなメジャー9th）
    morning_hymn: {
      chords: [
        [196.00, 246.94, 293.66, 369.99, 440.00, 493.88], // Gmaj9
        [164.81, 246.94, 293.66, 369.99, 392.00, 440.00], // Em9
        [130.81, 196.00, 246.94, 293.66, 329.63, 392.00], // Cmaj9
        [146.83, 220.00, 246.94, 293.66, 369.99, 440.00], // D6
      ],
      motif: [0, 2, 3, 4, 5, 4, 3, 2],
    },
    // 2. 霧のノクターン（深く静謐なマイナー9th）
    misty_nocturne: {
      chords: [
        [146.83, 220.00, 261.63, 329.63, 349.23, 440.00], // Dm9
        [116.54, 174.61, 220.00, 261.63, 293.66, 349.23], // Bbmaj9
        [196.00, 233.08, 293.66, 349.23, 392.00, 440.00], // Gm9
        [110.00, 164.81, 220.00, 261.63, 293.66, 329.63], // Am11
      ],
      motif: [0, 1, 3, 4, 3, 2, 1, 2],
    },
    // 3. 和の暁（ヨナ抜きペンタトニックの穏やかな響き）
    japanese_dawn: {
      chords: [
        [174.61, 220.00, 261.63, 293.66, 349.23, 392.00], // F6/9
        [196.00, 220.00, 261.63, 293.66, 329.63, 392.00], // Gsus6
        [220.00, 261.63, 293.66, 329.63, 392.00, 440.00], // Am7(11)
        [130.81, 196.00, 220.00, 261.63, 293.66, 329.63], // C6/9
      ],
      motif: [0, 2, 4, 5, 3, 4, 2, 1],
    },
    // 4. ミニマルの調べ（穏やかな反復アルペジオ循環）
    minimal_flow: {
      chords: [
        [130.81, 196.00, 246.94, 293.66, 329.63, 392.00], // Cmaj9
        [164.81, 196.00, 246.94, 293.66, 329.63, 392.00], // Em7
        [174.61, 220.00, 261.63, 329.63, 349.23, 392.00], // Fmaj9
        [196.00, 246.94, 293.66, 329.63, 392.00, 440.00], // G6
      ],
      motif: [0, 2, 1, 3, 2, 4, 3, 5],
    },
  };

  /** MIDIノート番号から周波数(Hz)を生成 */
  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /** 半音衝突ゼロのペンタトニック音階を指定音数だけ生成 */
  function buildPentatonicScale(startMidi, intervals, count) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const oct = Math.floor(i / intervals.length);
      const deg = i % intervals.length;
      out.push(midiToFreq(startMidi + oct * 12 + intervals[deg]));
    }
    return out;
  }

  // 鍵盤タッチ用：4曲調に連動した心地よいペンタトニック音階（28音・低音〜高音）
  const PENTATONIC_SCALES = {
    // G メジャーペンタトニック (G, A, B, D, E) — G2(98Hz)起点
    morning_hymn: buildPentatonicScale(43, [0, 2, 4, 7, 9], 28),
    // D マイナーペンタトニック (D, F, G, A, C) — D2(73.4Hz)起点
    misty_nocturne: buildPentatonicScale(38, [0, 3, 5, 7, 10], 28),
    // F ヨナ抜きメジャーペンタトニック (F, G, A, C, D) — F2(87.3Hz)起点
    japanese_dawn: buildPentatonicScale(41, [0, 2, 4, 7, 9], 28),
    // C メジャーペンタトニック (C, D, E, G, A) — C2(65.4Hz)起点
    minimal_flow: buildPentatonicScale(36, [0, 2, 4, 7, 9], 28),
  };

  // 物理キーボード4段×左→右の配列（下段＝低音、中段＝中低音、上段＝中高音、数字段＝高音）
  // A-Z 全26キーへ重複なしの昇順インデックス(0..25)を割り当て、記号・数字段も段と左右位置に連動
  const KEYBOARD_SCALE_MAP = {
    // 下段（低音域: 0..10）
    KeyZ: 0,
    KeyX: 1,
    KeyC: 2,
    KeyV: 3,
    KeyB: 4,
    KeyN: 5,
    KeyM: 6,
    Comma: 7,
    Period: 8,
    Slash: 9,
    IntlRo: 10,
    // 中段（中低音域: 7..18）
    KeyA: 7,
    KeyS: 8,
    KeyD: 9,
    KeyF: 10,
    KeyG: 11,
    KeyH: 12,
    KeyJ: 13,
    KeyK: 14,
    KeyL: 15,
    Semicolon: 16,
    Quote: 17,
    Backslash: 18,
    // 上段（中高音域: 16..27）
    KeyQ: 16,
    KeyW: 17,
    KeyE: 18,
    KeyR: 19,
    KeyT: 20,
    KeyY: 21,
    KeyU: 22,
    KeyI: 23,
    KeyO: 24,
    KeyP: 25,
    BracketLeft: 26,
    BracketRight: 27,
    // 数字段（高音域: 16..27）
    Digit1: 16,
    Digit2: 17,
    Digit3: 18,
    Digit4: 19,
    Digit5: 20,
    Digit6: 21,
    Digit7: 22,
    Digit8: 23,
    Digit9: 24,
    Digit0: 25,
    Minus: 26,
    Equal: 27,
    IntlYen: 27,
  };

  // Verified Public Domain 実録音自然音アセット（Wikimedia Commons マスタリング済み）
  const SAMPLE_URLS = {
    lakeRipples: "/assets/audio/lake-ripples.wav",
    bird1: "/assets/audio/bird-1.wav",
    bird2: "/assets/audio/bird-2.wav",
    bird3: "/assets/audio/bird-3.wav",
    bird4: "/assets/audio/bird-4.wav",
    fishSplash: "/assets/audio/fish-splash.wav",
  };

  // 本物の朝の野鳥実録音（クロウタドリ4フレーズ）とRMSから抽出した正確な音節タイムライン（窓辺の小鳥くちばし同期用）
  const BIRD_SAMPLES = [
    {
      key: "bird1",
      syllables: [
        { t: 0.18, d: 0.30, g: 1.00 },
        { t: 0.76, d: 0.08, g: 0.78 },
      ],
    },
    {
      key: "bird2",
      syllables: [
        { t: 0.20, d: 0.14, g: 0.80 },
        { t: 0.40, d: 0.34, g: 1.00 },
        { t: 0.84, d: 0.16, g: 0.87 },
        { t: 1.42, d: 0.20, g: 0.78 },
      ],
    },
    {
      key: "bird3",
      syllables: [
        { t: 0.18, d: 0.10, g: 0.84 },
        { t: 0.30, d: 0.08, g: 0.90 },
        { t: 0.54, d: 0.24, g: 0.87 },
        { t: 0.80, d: 0.12, g: 0.93 },
        { t: 1.04, d: 0.18, g: 1.00 },
        { t: 1.30, d: 0.12, g: 0.79 },
        { t: 1.82, d: 0.08, g: 0.85 },
        { t: 1.94, d: 0.12, g: 0.80 },
      ],
    },
    {
      key: "bird4",
      syllables: [
        { t: 0.28, d: 0.08, g: 0.83 },
        { t: 0.42, d: 0.24, g: 1.00 },
        { t: 0.74, d: 0.18, g: 0.81 },
        { t: 1.08, d: 0.18, g: 0.85 },
      ],
    },
  ];

  let ctx = null;
  let graph = null;
  let activeVoiceList = [];
  let nextVoiceId = 1;
  let lastNoteAt = 0;
  let typingRate = 1.6; // keys/sec (EMA)
  let stepCount = 0;
  let chordStep = 0;

  let enabled = true;
  let birdEnabled = true;
  let ambientEnabled = false;
  let volume = 0.55;
  let pattern = "dawn_piano";
  let mood = "morning_hymn";
  let playMode = "melody"; // "melody" | "keyboard_scale"
  let sunriseProgress = 0;
  let windowClosed = false;
  let birdLoopTimer = null;
  let lastBirdPattern = -1;
  let onBirdChirpCallback = null;

  // 自然録音サンプルキャッシュ＆湖畔のさざ波再生状態
  const RIPPLE_LEFT_PERIOD_SEC = 3.0;
  const RIPPLE_RIGHT_PERIOD_SEC = 4.3;
  const RIPPLE_BREATH_PERIOD_SEC = 4.6;
  const sampleCache = Object.create(null);
  let sampleCacheCtx = null;
  let samplePreloadPromise = null;
  let ambientRippleState = null;
  let goldenMomentHush = 0;
  let ambientFadeTimer = null;

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  /** 決定論的疑似乱数（IR・ピンクノイズ生成の再現性確保） */
  function createPrng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 0.42秒のクリアな木造部屋の初期反射ステレオIR（指数減衰＋高域ダンピング付き） */
  function createWoodenRoomIR(ac, durationSec = ROOM_IR_DURATION_SEC) {
    const sr = ac.sampleRate;
    const length = Math.max(64, Math.floor(sr * durationSec));
    const ir = ac.createBuffer(2, length, sr);
    const rand = createPrng(0xda11a0d1);

    const earlyTaps = [
      { t: 0.011, l: 0.52, r: 0.30 },
      { t: 0.017, l: 0.26, r: 0.50 },
      { t: 0.024, l: -0.38, r: 0.24 },
      { t: 0.032, l: 0.20, r: -0.36 },
      { t: 0.043, l: -0.25, r: -0.17 },
      { t: 0.056, l: 0.17, r: 0.21 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);

      // 初期反射（木造の温かみを出すため3サンプル幅の穏やかなインパルス）
      for (let k = 0; k < earlyTaps.length; k++) {
        const tap = earlyTaps[k];
        const idx = Math.floor(tap.t * sr);
        const amp = ch === 0 ? tap.l : tap.r;
        if (idx > 1 && idx < length - 2) {
          data[idx - 1] += amp * 0.25;
          data[idx] += amp * 0.60;
          data[idx + 1] += amp * 0.25;
        }
      }

      // 後部拡散テイル（指数減衰＋時間経過に伴う高域ダンピング）
      let lpState = 0;
      const tailStart = Math.floor(0.015 * sr);
      const fadeOutSamples = Math.max(16, Math.floor(0.035 * sr));
      for (let i = tailStart; i < length; i++) {
        const t = i / sr;
        const progress = t / durationSec;
        const white = rand() * 2 - 1;
        const alpha = clamp(0.46 - progress * 0.30, 0.14, 0.48);
        lpState += alpha * (white - lpState);
        const env = Math.exp(-t * 8.2);
        const fadeIn = Math.min(1, (i - tailStart) / Math.max(1, sr * 0.012));
        const fadeOut = i > length - fadeOutSamples ? (length - i) / fadeOutSamples : 1;
        data[i] += lpState * env * fadeIn * fadeOut * 0.28;
      }

      // DCオフセット除去
      let sum = 0;
      for (let i = 0; i < length; i++) sum += data[i];
      const mean = sum / length;
      for (let i = 0; i < length; i++) data[i] -= mean;
    }

    return ir;
  }

  /** 朝鳥専用の極薄・屋外空気感ステレオIR（0.14秒・長い残響ゼロ） */
  function createOutdoorAirIR(ac, durationSec = BIRD_AIR_IR_DURATION_SEC) {
    const sr = ac.sampleRate;
    const length = Math.max(32, Math.floor(sr * durationSec));
    const ir = ac.createBuffer(2, length, sr);
    const rand = createPrng(0xb12da120);

    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let prev = 0;
      const start = Math.floor(0.008 * sr);
      for (let i = start; i < length; i++) {
        const t = i / sr;
        const white = rand() * 2 - 1;
        const hp = white - prev * 0.65;
        prev = white;
        const env = Math.exp(-t * 22.0);
        data[i] = hp * env * 0.25;
      }
    }
    return ir;
  }

  /**
   * 完全リニア・ゼロ歪みマスタリングバス構築
   * WaveShaperNode を完全撤去し、通常時はゲインリダクション 0dB のまま透明な波形を出力する。
   */
  function createMasteringGraph(ac) {
    // 1. マスター出力段（完全リニア＋透明保護コンプレッサーのみ）
    const masterGain = ac.createGain();
    masterGain.gain.value = 1.0;

    const compressor = ac.createDynamicsCompressor();
    compressor.threshold.value = -3;
    compressor.knee.value = 8;
    compressor.ratio.value = 10;
    compressor.attack.value = 0.015;
    compressor.release.value = 0.22;

    const finalSafetyGain = ac.createGain();
    finalSafetyGain.gain.value = 0.90;

    masterGain.connect(compressor);
    compressor.connect(finalSafetyGain);
    finalSafetyGain.connect(ac.destination);

    // 2. 楽器専用バス（クリーンEQ + 0.42s木造ステレオIR）
    const instrumentBus = ac.createGain();
    instrumentBus.gain.value = 1.0;

    const instHighpass = ac.createBiquadFilter();
    instHighpass.type = "highpass";
    instHighpass.frequency.value = 60;
    instHighpass.Q.value = 0.707;

    const instMudCut = ac.createBiquadFilter();
    instMudCut.type = "peaking";
    instMudCut.frequency.value = 280;
    instMudCut.Q.value = 1.1;
    instMudCut.gain.value = -2.4;

    const instLowpass = ac.createBiquadFilter();
    instLowpass.type = "lowpass";
    instLowpass.frequency.value = 3800;
    instLowpass.Q.value = 0.65;

    const instDry = ac.createGain();
    instDry.gain.value = 0.88;

    const roomConvolver = ac.createConvolver();
    roomConvolver.normalize = true;
    roomConvolver.buffer = createWoodenRoomIR(ac, ROOM_IR_DURATION_SEC);

    const instWet = ac.createGain();
    instWet.gain.value = 0.14;

    instrumentBus.connect(instHighpass);
    instHighpass.connect(instMudCut);
    instMudCut.connect(instLowpass);

    instLowpass.connect(instDry);
    instDry.connect(masterGain);

    instLowpass.connect(roomConvolver);
    roomConvolver.connect(instWet);
    instWet.connect(masterGain);

    // 3. 朝鳥専用ドライ寄りステレオバス（クロウタドリ向け：HP 720Hz + LP 3900Hz + 3.3kHz -2.8dB 丸み補正 → 左の窓辺 pan = -0.22 + 極薄6%屋外空気感）
    const birdBus = ac.createGain();
    birdBus.gain.value = 1.0;

    const birdHp = ac.createBiquadFilter();
    birdHp.type = "highpass";
    birdHp.frequency.value = 720;
    birdHp.Q.value = 0.707;

    const birdLp = ac.createBiquadFilter();
    birdLp.type = "lowpass";
    birdLp.frequency.value = 3900;
    birdLp.Q.value = 0.65;

    const birdSoftener = ac.createBiquadFilter();
    birdSoftener.type = "peaking";
    birdSoftener.frequency.value = 3300;
    birdSoftener.Q.value = 1.0;
    birdSoftener.gain.value = -2.8;

    const birdOutNode = typeof ac.createStereoPanner === "function"
      ? ac.createStereoPanner()
      : ac.createGain();
    if (birdOutNode.pan) {
      birdOutNode.pan.value = -0.22;
    }

    const birdDry = ac.createGain();
    birdDry.gain.value = 0.94;

    const birdAirConvolver = ac.createConvolver();
    birdAirConvolver.normalize = true;
    birdAirConvolver.buffer = createOutdoorAirIR(ac, BIRD_AIR_IR_DURATION_SEC);

    const birdAirWet = ac.createGain();
    birdAirWet.gain.value = 0.06;

    birdBus.connect(birdHp);
    birdHp.connect(birdLp);
    birdLp.connect(birdSoftener);
    birdSoftener.connect(birdOutNode);
    birdOutNode.connect(birdDry);
    birdDry.connect(masterGain);

    birdOutNode.connect(birdAirConvolver);
    birdAirConvolver.connect(birdAirWet);
    birdAirWet.connect(masterGain);

    return {
      masterGain,
      instrumentBus,
      birdBus,
    };
  }

  function ensureContext() {
    if (document.hidden || !enabled || volume <= 0) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
      graph = createMasteringGraph(ctx);
      preloadSamples();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function currentMoodObj() {
    return MOODS[mood] || MOODS.morning_hymn;
  }

  function currentChord() {
    const chords = currentMoodObj().chords;
    return chords[chordStep % chords.length];
  }

  function currentPentatonicScale() {
    return PENTATONIC_SCALES[mood] || PENTATONIC_SCALES.morning_hymn;
  }

  /** 鍵盤タッチモード用：keyCode からペンタトニック音階の音高とステレオ定位を決定 */
  function resolveKeyboardTouchNote(keyCode) {
    const scale = currentPentatonicScale();
    const maxIdx = scale.length - 1;
    let idx;
    if (keyCode && Object.prototype.hasOwnProperty.call(KEYBOARD_SCALE_MAP, keyCode)) {
      idx = clamp(KEYBOARD_SCALE_MAP[keyCode], 0, maxIdx);
    } else if (keyCode) {
      let hash = 0;
      for (let i = 0; i < keyCode.length; i++) {
        hash = ((hash * 31) + keyCode.charCodeAt(i)) >>> 0;
      }
      idx = hash % scale.length;
    } else {
      // テストボタン等の keyCode なし呼び出し時は中音域を心地よく巡回
      idx = 10 + (stepCount % 8);
      stepCount += 1;
    }
    const normPos = maxIdx > 0 ? idx / maxIdx : 0.5;
    const pan = -0.25 + normPos * 0.50; // 低音 -0.25 〜 高音 +0.25
    return {
      freq: scale[idx],
      pan,
      idx,
    };
  }

  /** 楽器ごとの基本プロファイル（クリーンなヘッドルーム設計） */
  function instrumentSpec(pat) {
    switch (pat) {
      case "harp_arpeggio":
        return {
          kind: "harp_arpeggio",
          baseDecay: 1.15,
          gainMult: 0.21,
          octaveShift: 1.0,
        };
      case "music_box":
        return {
          kind: "music_box",
          baseDecay: 1.10,
          gainMult: 0.18,
          octaveShift: 1.5,
        };
      case "ambient_marimba":
        return {
          kind: "ambient_marimba",
          baseDecay: 0.62,
          gainMult: 0.24,
          octaveShift: 0.75,
        };
      case "dawn_piano":
      default:
        return {
          kind: "dawn_piano",
          baseDecay: 0.95,
          gainMult: 0.22,
          octaveShift: 1.0,
        };
    }
  }

  /** 早打ち適応型ダイナミック・ディケイ＆自動ダッキング計算 */
  function computeAdaptiveDynamics(baseDecaySec, rate, holdMs) {
    const holdFactor = clamp((holdMs || 85) / 90, 0.84, 1.18);
    if (rate < 2.5) {
      return {
        decay: baseDecaySec * 1.0 * holdFactor,
        gainDuck: 1.0,
      };
    }
    if (rate <= 6.0) {
      const t = (rate - 2.5) / 3.5;
      const decayMult = 0.75 - 0.20 * t; // 0.75x -> 0.55x
      const gainDuck = 1.0 - 0.16 * t;   // 1.00x -> 0.84x
      return {
        decay: baseDecaySec * decayMult * holdFactor,
        gainDuck,
      };
    }
    const fastT = clamp((rate - 6.0) / 6.0, 0, 1);
    return {
      decay: clamp(0.40 - 0.12 * fastT, 0.28, 0.40),
      gainDuck: 0.72,
    };
  }

  /**
   * クリックゼロ完全保証エンベロープ：
   * 0.0 -> linearRamp(peak) -> (optional mid exp) -> exponentialRamp(0.0001, end - 0.012) -> linearRamp(0.0, end)
   */
  function applyClickFreeEnvelope(gainParam, startAt, attackSec, peak, endAt, midGainRatio = 0, midTimeRatio = 0) {
    const safePeak = Math.max(0.0002, peak);
    const atkEnd = Math.min(startAt + Math.max(0.004, attackSec), endAt - 0.02);
    const expEnd = Math.max(atkEnd + 0.004, endAt - 0.012);

    gainParam.setValueAtTime(0.0, startAt);
    gainParam.linearRampToValueAtTime(safePeak, atkEnd);

    if (midGainRatio > 0 && midTimeRatio > 0) {
      const midT = startAt + (endAt - startAt) * midTimeRatio;
      if (midT > atkEnd + 0.006 && midT < expEnd - 0.006) {
        gainParam.exponentialRampToValueAtTime(Math.max(0.0002, safePeak * midGainRatio), midT);
      }
    }

    gainParam.exponentialRampToValueAtTime(0.0001, expEnd);
    gainParam.linearRampToValueAtTime(0.0, endAt);
  }

  /** スムーズなボイススティーリング（30ms リニアフェードアウト・完全クリックゼロ） */
  function stealVoice(voice, now) {
    if (voice.stealing) return;
    voice.stealing = true;
    const t = Math.max(now, voice.startedAt);
    const g = voice.voiceGain.gain;
    try {
      const current = clamp(Number.isFinite(g.value) ? g.value : 0.0, 0.0, 1.0);
      g.cancelScheduledValues(t);
      g.setValueAtTime(current, t);
      g.linearRampToValueAtTime(0.0, t + VOICE_STEAL_FADE_SEC);
    } catch {
      try {
        g.cancelScheduledValues(t);
        g.setValueAtTime(0.0, t);
      } catch {}
    }
    const stopAt = t + VOICE_STEAL_FADE_SEC + 0.005;
    for (let i = 0; i < voice.sources.length; i++) {
      try {
        voice.sources[i].stop(stopAt);
      } catch {}
    }
    voice.endAt = stopAt;
  }

  /** アクティブボイス上限管理（通常 9 / 優先 +4） */
  function prepareVoiceSlot(now, priority) {
    for (let i = activeVoiceList.length - 1; i >= 0; i--) {
      if (activeVoiceList[i].endAt <= now) {
        activeVoiceList[i].cleanup();
      }
    }

    const limit = priority ? MAX_NORMAL_VOICES + PRIORITY_EXTRA_VOICES : MAX_NORMAL_VOICES;
    while (true) {
      let liveCount = 0;
      let oldestNormal = null;
      let oldestAny = null;
      for (let i = 0; i < activeVoiceList.length; i++) {
        const v = activeVoiceList[i];
        if (v.stealing) continue;
        liveCount += 1;
        if (!oldestAny || v.startedAt < oldestAny.startedAt) oldestAny = v;
        if (!v.priority && (!oldestNormal || v.startedAt < oldestNormal.startedAt)) {
          oldestNormal = v;
        }
      }
      if (liveCount < limit) return true;
      const victim = oldestNormal || (priority ? oldestAny : null);
      if (!victim) return false;
      stealVoice(victim, now);
    }
  }

  /**
   * 4楽器の完全ノイズレス純粋加算合成エンジン
   * - dawn_piano: 基音＋+1.8cent極薄デチューンユニゾン弦コーラス＋柔らかい2次・3次倍音自然減衰
   * - harp_arpeggio: 澄んだ基音＋110ms煌めき2次・3次倍音＋ステレオ定位
   * - music_box: 透明な基音＋2次倍音＋金属板非整数次倍音(2.756, 90ms減衰)
   * - ambient_marimba: 丸い共鳴管基音＋ローズウッド3.98倍音(55ms)＋温かな2次倍音
   */
  function scheduleInstrumentVoice(ac, dspGraph, startAt, freq, gainLevel, decaySec, opts) {
    const kind = opts.kind || "dawn_piano";
    const priority = Boolean(opts.priority);
    const attackOverride = opts.attackOverride || 0;
    const brightScale = opts.brightScale || 1.0;
    const explicitPan = typeof opts.pan === "number" ? opts.pan : null;

    if (!prepareVoiceSlot(startAt, priority)) return null;

    // 同時発音数に応じた自動ヘッドルームスケーリング（通常〜連打でもコンプレッサー0dB維持）
    const polyScale = 1 / Math.sqrt(Math.max(1, activeVoiceList.length * 0.6));

    const nodes = [];
    const sources = [];
    const voiceGain = ac.createGain();
    voiceGain.gain.setValueAtTime(1.0, startAt);
    nodes.push(voiceGain);

    // 出力接続先（鍵盤タッチのステレオ定位またはハープの音高ステレオ定位）
    if (typeof ac.createStereoPanner === "function" && (explicitPan !== null || kind === "harp_arpeggio")) {
      const panner = ac.createStereoPanner();
      const panVal = explicitPan !== null
        ? clamp(explicitPan, -0.5, 0.5)
        : (-0.22 + clamp((Math.log2(Math.max(110, freq) / 130.81)) / 2.2, 0, 1) * 0.44);
      panner.pan.setValueAtTime(panVal, startAt);
      voiceGain.connect(panner);
      panner.connect(dspGraph.instrumentBus);
      nodes.push(panner);
    } else {
      voiceGain.connect(dspGraph.instrumentBus);
    }

    // 音高依存の自然減衰
    let effDecay = Math.max(0.14, decaySec);
    if (kind === "dawn_piano") {
      const pitchDecayScale = clamp(Math.pow(261.63 / Math.max(90, freq), 0.34), 0.60, 1.24);
      effDecay = Math.max(0.20, effDecay * pitchDecayScale);
    } else if (kind === "ambient_marimba" && !priority) {
      effDecay = clamp(effDecay, 0.28, 0.70);
    }

    const level = Math.max(0.002, gainLevel * polyScale);
    const endAt = startAt + effDecay;
    const stopAt = endAt + 0.01;
    let primaryOsc = null;

    if (kind === "dawn_piano") {
      // === 純粋加算合成フェルトピアノ（ノイズゼロ・弦ユニゾンコーラス付き） ===
      const attack = attackOverride || 0.011;
      const bodyFilter = ac.createBiquadFilter();
      bodyFilter.type = "lowpass";
      const startCutoff = clamp((1080 + sunriseProgress * 360) * brightScale, 680, 2900);
      bodyFilter.frequency.setValueAtTime(startCutoff, startAt);
      bodyFilter.frequency.exponentialRampToValueAtTime(
        Math.max(320, freq * 1.7),
        startAt + Math.min(0.40, effDecay * 0.48)
      );
      bodyFilter.Q.value = 0.55;
      bodyFilter.connect(voiceGain);
      nodes.push(bodyFilter);

      // 基音 (sine)
      const osc1 = ac.createOscillator();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(freq, startAt);
      const env1 = ac.createGain();
      applyClickFreeEnvelope(env1.gain, startAt, attack, level * 0.86, endAt, 0.42, 0.38);
      osc1.connect(env1);
      env1.connect(bodyFilter);
      nodes.push(osc1, env1);
      sources.push(osc1);
      primaryOsc = osc1;

      // 極わずかなデチューンユニゾン (+1.8 cent の第2サイン波を極薄ミックス＝本物のピアノ弦コーラス感)
      const oscUni = ac.createOscillator();
      oscUni.type = "sine";
      oscUni.frequency.setValueAtTime(freq * Math.pow(2, 1.8 / 1200), startAt);
      const envUni = ac.createGain();
      applyClickFreeEnvelope(envUni.gain, startAt, attack * 1.1, level * 0.20, endAt, 0.40, 0.38);
      oscUni.connect(envUni);
      envUni.connect(bodyFilter);
      nodes.push(oscUni, envUni);
      sources.push(oscUni);

      // 柔らかい第2倍音 (stretched 2.0015, 高速自然減衰)
      const osc2 = ac.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2.0015, startAt);
      const end2 = startAt + Math.max(0.09, effDecay * 0.45);
      const env2 = ac.createGain();
      applyClickFreeEnvelope(env2.gain, startAt, attack * 0.85, level * 0.21, end2);
      osc2.connect(env2);
      env2.connect(bodyFilter);
      nodes.push(osc2, env2);
      sources.push(osc2);

      // 柔らかい第3倍音 (stretched 3.004, さらに高速自然減衰)
      const osc3 = ac.createOscillator();
      osc3.type = "sine";
      osc3.frequency.setValueAtTime(freq * 3.004, startAt);
      const end3 = startAt + Math.max(0.065, effDecay * 0.22);
      const env3 = ac.createGain();
      applyClickFreeEnvelope(env3.gain, startAt, attack * 0.7, level * 0.068, end3);
      osc3.connect(env3);
      env3.connect(bodyFilter);
      nodes.push(osc3, env3);
      sources.push(osc3);

      osc1.start(startAt);
      oscUni.start(startAt);
      osc2.start(startAt);
      osc3.start(startAt);
      osc1.stop(stopAt);
      oscUni.stop(stopAt);
      osc2.stop(end2 + 0.01);
      osc3.stop(end3 + 0.01);
    } else if (kind === "harp_arpeggio") {
      // === 純粋加算合成・朝霧ハープ ===
      const attack = attackOverride || 0.008;

      const osc1 = ac.createOscillator();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(freq, startAt);
      const env1 = ac.createGain();
      applyClickFreeEnvelope(env1.gain, startAt, attack, level, endAt, 0.45, 0.35);
      osc1.connect(env1);
      env1.connect(voiceGain);
      nodes.push(osc1, env1);
      sources.push(osc1);
      primaryOsc = osc1;

      const shimmerEnd = startAt + Math.max(0.06, Math.min(0.11, effDecay * 0.65));
      const osc2 = ac.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2.0, startAt);
      const osc3 = ac.createOscillator();
      osc3.type = "sine";
      osc3.frequency.setValueAtTime(freq * 3.002, startAt);

      const g2 = ac.createGain();
      g2.gain.value = 0.28;
      const g3 = ac.createGain();
      g3.gain.value = 0.11;

      const shimmerEnv = ac.createGain();
      applyClickFreeEnvelope(shimmerEnv.gain, startAt, 0.006, level, shimmerEnd);

      osc2.connect(g2);
      osc3.connect(g3);
      g2.connect(shimmerEnv);
      g3.connect(shimmerEnv);
      shimmerEnv.connect(voiceGain);
      nodes.push(osc2, osc3, g2, g3, shimmerEnv);
      sources.push(osc2, osc3);

      osc1.start(startAt);
      osc2.start(startAt);
      osc3.start(startAt);
      osc1.stop(stopAt);
      osc2.stop(shimmerEnd + 0.01);
      osc3.stop(shimmerEnd + 0.01);
    } else if (kind === "music_box") {
      // === 純粋加算合成・窓辺のチェレスタ ===
      const attack = attackOverride || 0.007;

      const toneFilter = ac.createBiquadFilter();
      toneFilter.type = "lowpass";
      toneFilter.frequency.setValueAtTime(3200, startAt);
      toneFilter.Q.value = 0.5;
      toneFilter.connect(voiceGain);
      nodes.push(toneFilter);

      const osc1 = ac.createOscillator();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(freq, startAt);
      const env1 = ac.createGain();
      applyClickFreeEnvelope(env1.gain, startAt, attack, level, endAt, 0.46, 0.36);
      osc1.connect(env1);
      env1.connect(toneFilter);
      nodes.push(osc1, env1);
      sources.push(osc1);
      primaryOsc = osc1;

      const osc2 = ac.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2.0, startAt);
      const end2 = startAt + Math.max(0.09, effDecay * 0.42);
      const env2 = ac.createGain();
      applyClickFreeEnvelope(env2.gain, startAt, attack, level * 0.08, end2);
      osc2.connect(env2);
      env2.connect(toneFilter);
      nodes.push(osc2, env2);
      sources.push(osc2);

      const barEnd = startAt + Math.max(0.055, Math.min(0.09, effDecay * 0.55));
      const oscBar = ac.createOscillator();
      oscBar.type = "sine";
      oscBar.frequency.setValueAtTime(freq * 2.756, startAt);
      const envBar = ac.createGain();
      applyClickFreeEnvelope(envBar.gain, startAt, 0.005, level * 0.10, barEnd);
      oscBar.connect(envBar);
      envBar.connect(toneFilter);
      nodes.push(oscBar, envBar);
      sources.push(oscBar);

      osc1.start(startAt);
      osc2.start(startAt);
      oscBar.start(startAt);
      osc1.stop(stopAt);
      osc2.stop(end2 + 0.01);
      oscBar.stop(barEnd + 0.01);
    } else {
      // === 純粋加算合成・温かなマリンバ ===
      const attack = attackOverride || 0.007;

      const osc1 = ac.createOscillator();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(freq, startAt);
      const env1 = ac.createGain();
      applyClickFreeEnvelope(env1.gain, startAt, attack, level, endAt, 0.40, 0.36);
      osc1.connect(env1);
      env1.connect(voiceGain);
      nodes.push(osc1, env1);
      sources.push(osc1);
      primaryOsc = osc1;

      const end2 = startAt + Math.max(0.055, Math.min(0.085, effDecay * 0.42));
      const osc2 = ac.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2.0, startAt);
      const env2 = ac.createGain();
      applyClickFreeEnvelope(env2.gain, startAt, 0.005, level * 0.06, end2);
      osc2.connect(env2);
      env2.connect(voiceGain);
      nodes.push(osc2, env2);
      sources.push(osc2);

      const woodEnd = startAt + Math.max(0.045, Math.min(0.055, effDecay * 0.45));
      const oscWood = ac.createOscillator();
      oscWood.type = "sine";
      oscWood.frequency.setValueAtTime(freq * 3.98, startAt);
      const envWood = ac.createGain();
      applyClickFreeEnvelope(envWood.gain, startAt, 0.004, level * 0.15, woodEnd);
      oscWood.connect(envWood);
      envWood.connect(voiceGain);
      nodes.push(oscWood, envWood);
      sources.push(oscWood);

      osc1.start(startAt);
      osc2.start(startAt);
      oscWood.start(startAt);
      osc1.stop(stopAt);
      osc2.stop(end2 + 0.01);
      oscWood.stop(woodEnd + 0.01);
    }

    let cleaned = false;
    const voice = {
      id: nextVoiceId++,
      priority,
      startedAt: startAt,
      endAt: stopAt,
      stealing: false,
      voiceGain,
      sources,
      cleanup() {
        if (cleaned) return;
        cleaned = true;
        const idx = activeVoiceList.indexOf(voice);
        if (idx >= 0) activeVoiceList.splice(idx, 1);
        for (let i = 0; i < nodes.length; i++) {
          try {
            nodes[i].disconnect();
          } catch {}
        }
      },
    };

    activeVoiceList.push(voice);
    if (primaryOsc) {
      primaryOsc.onended = () => voice.cleanup();
    }
    return voice;
  }

  /**
   * 打鍵発音：
   * - melody モード: 曲調に連動した自動メロディ＋小節頭ベース
   * - keyboard_scale モード: 物理キー位置に連動したペンタトニック音階＋鍵盤ステレオ定位(-0.25..+0.25)
   */
  function playKeyFriction(holdMs = 85, keyCode = "") {
    try {
      const nowMs = performance.now();
      const gap = lastNoteAt > 0 ? nowMs - lastNoteAt : 420;
      if (lastNoteAt > 0 && gap < MIN_NOTE_GAP_MS) return;

      const ac = ensureContext();
      if (!ac || !graph) return;

      const instRate = clamp(1000 / Math.max(gap, MIN_NOTE_GAP_MS), 0.35, 18.0);
      if (lastNoteAt === 0 || gap > 1600) {
        typingRate = instRate;
      } else {
        typingRate = typingRate * 0.62 + instRate * 0.38;
      }
      lastNoteAt = nowMs;

      const startAt = ac.currentTime + LOOKAHEAD_SEC;
      const spec = instrumentSpec(pattern);
      const dyn = computeAdaptiveDynamics(spec.baseDecay, typingRate, holdMs);
      const velocity = gap < 110 ? 0.78 : gap < 420 ? 0.94 : 1.0;
      const level = Math.max(0.006, volume * spec.gainMult * velocity * dyn.gainDuck);
      const brightScale = gap < 130 ? 1.06 : 0.96;

      if (playMode === "keyboard_scale") {
        const touch = resolveKeyboardTouchNote(keyCode);
        // チェレスタ／マリンバでも耳に心地よいレンジに自然に収める
        const freq = clamp(touch.freq, 65, 2400);
        scheduleInstrumentVoice(ac, graph, startAt, freq, level, dyn.decay, {
          kind: spec.kind,
          brightScale,
          pan: touch.pan,
          priority: false,
        });
        return;
      }

      const moodObj = currentMoodObj();
      const chord = currentChord();
      const idxInBar = stepCount % 8;
      const noteIdx = moodObj.motif[idxInBar] % chord.length;

      stepCount += 1;
      if (stepCount % 8 === 0) {
        chordStep = (chordStep + 1) % moodObj.chords.length;
      }

      const freq = chord[noteIdx] * spec.octaveShift;
      scheduleInstrumentVoice(ac, graph, startAt, freq, level, dyn.decay, {
        kind: spec.kind,
        brightScale,
        priority: false,
      });

      if (idxInBar === 0) {
        const bassFreq = chord[0] * 0.5;
        const isFast = typingRate > 6.0;
        const bassDecay = isFast ? Math.min(0.42, dyn.decay * 1.15) : Math.min(1.25, dyn.decay * 1.25);
        const bassGain = level * (isFast ? 0.38 : 0.52);
        scheduleInstrumentVoice(ac, graph, startAt, bassFreq, bassGain, bassDecay, {
          kind: spec.kind,
          brightScale: 0.72,
          priority: false,
        });
      }
    } catch {
      // 音の失敗で入力・保存を止めない
    }
  }

  function playParagraphChime() {
    try {
      const ac = ensureContext();
      if (!ac || !graph) return;

      const startAt = ac.currentTime + LOOKAHEAD_SEC;
      const moodObj = currentMoodObj();
      const chord = currentChord();
      chordStep = (chordStep + 1) % moodObj.chords.length;
      stepCount = 0;

      const spec = instrumentSpec(pattern);
      const baseLevel = Math.max(0.008, volume * spec.gainMult * 0.72);
      const notes = [chord[0] * 0.5, chord[0], chord[2], chord[4], chord[5]];

      notes.forEach((f, i) => {
        const delay = i * 0.052;
        const lv = baseLevel * (i === 0 ? 0.86 : 0.72 - i * 0.08);
        scheduleInstrumentVoice(
          ac,
          graph,
          startAt + delay,
          f * spec.octaveShift,
          Math.max(0.005, lv),
          spec.baseDecay * 1.45,
          {
            kind: spec.kind,
            brightScale: 0.94,
            priority: true,
          }
        );
      });
    } catch {
      // 音の失敗で入力・保存を止めない
    }
  }

  function suspend() {
    try {
      if (ctx && ctx.state === "running") {
        ctx.suspend().catch(() => {});
      }
    } catch {}
  }

  /** 1.8秒の「朝の光と静寂のクロージング儀式」に合わせた柔らかな終了和音 */
  function playWindowClose() {
    try {
      goldenMomentHush = 0;
      setWindowClosed(true);
      const ac = ensureContext();

      // 湖畔のさざ波を1.4秒かけてゼロへ滑らかに停止
      if (ambientRippleState && ambientRippleState.masterGain && ac) {
        try {
          const nowA = ac.currentTime;
          const g = ambientRippleState.masterGain.gain;
          const cur = clamp(Number.isFinite(g.value) ? g.value : 0, 0, 1);
          g.cancelScheduledValues(nowA);
          g.setValueAtTime(cur, nowA);
          g.linearRampToValueAtTime(0.0, nowA + 1.40);
          if (ambientFadeTimer) clearTimeout(ambientFadeTimer);
          ambientFadeTimer = setTimeout(() => {
            ambientFadeTimer = null;
            if (windowClosed) stopAmbientRipples();
          }, 1500);
        } catch {}
      } else {
        stopAmbientRipples();
      }

      if (!ac || !graph) return;
      const startAt = ac.currentTime + LOOKAHEAD_SEC;

      // 温かく静かに減衰するメジャー9thのクロージング和音（Cmaj9: C3, G3, B3, D4, E4）
      const closeNotes = [
        { f: 130.81, delay: 0.00, gain: 0.92, decay: 2.35 },
        { f: 196.00, delay: 0.07, gain: 0.80, decay: 2.20 },
        { f: 246.94, delay: 0.15, gain: 0.68, decay: 2.05 },
        { f: 293.66, delay: 0.24, gain: 0.62, decay: 1.90 },
        { f: 329.63, delay: 0.34, gain: 0.56, decay: 1.80 },
      ];
      const baseLevel = Math.max(0.008, volume * 0.18);
      closeNotes.forEach((n) => {
        scheduleInstrumentVoice(
          ac,
          graph,
          startAt + n.delay,
          n.f,
          Math.max(0.005, baseLevel * n.gain),
          n.decay,
          {
            kind: "dawn_piano",
            attackOverride: 0.075,
            brightScale: 0.85,
            priority: true,
          }
        );
      });
    } catch {}
  }

  function setWindowClosed(closed) {
    windowClosed = Boolean(closed);
    if (ambientFadeTimer) {
      clearTimeout(ambientFadeTimer);
      ambientFadeTimer = null;
    }
    if (windowClosed) {
      stopBirdSchedule();
    } else {
      ensureBirdSchedule();
      syncAmbientRipples();
    }
  }

  /** 単一自然録音サンプルを非同期フェッチ＋デコードしてキャッシュ（失敗してもアプリを止めない） */
  async function loadSample(ac, key) {
    if (!ac || !SAMPLE_URLS[key]) return null;
    if (sampleCacheCtx !== ac) {
      Object.keys(sampleCache).forEach((k) => { delete sampleCache[k]; });
      sampleCacheCtx = ac;
      samplePreloadPromise = null;
    }
    if (sampleCache[key]) return sampleCache[key];
    try {
      const res = await fetch(SAMPLE_URLS[key]);
      if (!res.ok) return null;
      const arrBuf = await res.arrayBuffer();
      const decoded = await ac.decodeAudioData(arrBuf);
      if (sampleCacheCtx === ac) {
        sampleCache[key] = decoded;
        if (key === "lakeRipples" && ambientEnabled && enabled && !document.hidden && !windowClosed && !ambientRippleState) {
          syncAmbientRipples();
        }
      }
      return decoded;
    } catch {
      return null;
    }
  }

  /** 全6本の自然録音サンプルを並列プリロード＆キャッシュ（オフライン検証でも待機可能） */
  function preloadSamples() {
    const ac = ensureContext();
    if (!ac) return Promise.resolve(sampleCache);
    if (sampleCacheCtx === ac && samplePreloadPromise) {
      return samplePreloadPromise;
    }
    if (sampleCacheCtx !== ac) {
      Object.keys(sampleCache).forEach((k) => { delete sampleCache[k]; });
      sampleCacheCtx = ac;
    }
    const keys = Object.keys(SAMPLE_URLS);
    samplePreloadPromise = Promise.all(keys.map((k) => loadSample(ac, k)))
      .then(() => sampleCache)
      .catch(() => sampleCache);
    return samplePreloadPromise;
  }

  /** 本物の朝の野鳥実録音（4フレーズ）を連続重複なしで再生し、RMS抽出音節タイムラインでくちばしを同期 */
  function playMorningBird() {
    try {
      if (!birdEnabled || !enabled || document.hidden || windowClosed || volume <= 0) return;
      const ac = ensureContext();
      if (!ac || !graph) return;

      let kind = Math.floor(Math.random() * BIRD_SAMPLES.length);
      if (kind === lastBirdPattern) kind = (kind + 1) % BIRD_SAMPLES.length;
      lastBirdPattern = kind;

      const spec = BIRD_SAMPLES[kind] || BIRD_SAMPLES[0];
      const buf = sampleCache[spec.key];
      if (!buf) {
        preloadSamples();
        return;
      }

      const startAt = ac.currentTime + LOOKAHEAD_SEC;
      const rate = 0.97 + Math.random() * 0.06; // 0.97..1.03 のごく微細な揺らぎ
      const durSec = buf.duration / rate;
      const lv = Math.max(0.003, volume * 0.19);

      const src = ac.createBufferSource();
      src.buffer = buf;
      src.playbackRate.setValueAtTime(rate, startAt);

      const env = ac.createGain();
      const fadeIn = Math.min(0.060, durSec * 0.12);
      const fadeOut = Math.min(0.120, durSec * 0.22);
      const endAt = startAt + durSec;
      env.gain.setValueAtTime(0.0, startAt);
      env.gain.linearRampToValueAtTime(lv, startAt + fadeIn);
      env.gain.setValueAtTime(lv, Math.max(startAt + fadeIn, endAt - fadeOut));
      env.gain.linearRampToValueAtTime(0.0, endAt);

      src.connect(env);
      env.connect(graph.birdBus);

      src.onended = () => {
        try {
          src.disconnect();
          env.disconnect();
        } catch {}
      };

      src.start(startAt);
      src.stop(startAt + durSec + 0.01);

      const syllables = spec.syllables.map((c) => ({
        t: c.t / rate,
        d: c.d / rate,
        g: c.g,
      }));
      if (typeof onBirdChirpCallback === "function") {
        onBirdChirpCallback(kind, syllables);
      }
    } catch {}
  }

  function stopBirdSchedule() {
    if (birdLoopTimer) {
      clearTimeout(birdLoopTimer);
      birdLoopTimer = null;
    }
  }

  function ensureBirdSchedule() {
    if (!birdEnabled || !enabled || document.hidden || windowClosed || sunriseProgress < 0.42) {
      stopBirdSchedule();
      return;
    }
    if (birdLoopTimer) return;
    const delayMs = 9000 + Math.floor(Math.random() * 12000);
    birdLoopTimer = setTimeout(() => {
      birdLoopTimer = null;
      if (birdEnabled && enabled && !document.hidden && !windowClosed && sunriseProgress >= 0.42) {
        if (goldenMomentHush > 0.25) {
          birdLoopTimer = setTimeout(() => {
            birdLoopTimer = null;
            if (birdEnabled && enabled && !document.hidden && !windowClosed && sunriseProgress >= 0.42) {
              playMorningBird();
              ensureBirdSchedule();
            }
          }, 400);
          return;
        }
        playMorningBird();
        ensureBirdSchedule();
      }
    }, delayMs);
  }

  function setOnBirdChirp(fn) {
    onBirdChirpCallback = typeof fn === "function" ? fn : null;
  }

  /** 視覚側（performance.now() * 0.001）と共通の時間基準で波位相を返す */
  function getWavePhase() {
    const tSec = performance.now() * 0.001;
    return {
      tSec,
      left: Math.sin((tSec / RIPPLE_LEFT_PERIOD_SEC) * Math.PI * 2),
      right: Math.sin((tSec / RIPPLE_RIGHT_PERIOD_SEC) * Math.PI * 2),
    };
  }

  /** 視覚波位相へ同期した正弦波 LFO 用 PeriodicWave を生成 */
  function createPhaseSyncedSineWave(ac, phaseRad) {
    if (typeof ac.createPeriodicWave !== "function") return null;
    const real = new Float32Array([0, Math.sin(phaseRad)]);
    const imag = new Float32Array([0, Math.cos(phaseRad)]);
    return ac.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  /**
   * 本物の魚の着水音（/assets/audio/fish-splash.wav）：
   * 40m先の山湖の柔らかな距離感：highpass 360Hz → lowpass 1900Hz → StereoPanner → Gain(volume * 0.10, 28ms 立ち上がりフェード)。
   */
  function playFishSplash(normX = 0.5) {
    try {
      if ((!ambientEnabled && !birdEnabled) || !enabled || document.hidden || windowClosed || volume <= 0) {
        return;
      }
      const ac = ensureContext();
      if (!ac || !graph) return;

      const buf = sampleCache.fishSplash;
      if (!buf) {
        preloadSamples();
        return;
      }

      const startAt = ac.currentTime + LOOKAHEAD_SEC;
      const rate = 0.88 + Math.random() * 0.16; // 0.88..1.04
      const durSec = buf.duration / rate;
      const panVal = clamp((Number.isFinite(normX) ? normX - 0.5 : 0) * 1.8, -0.55, 0.55);
      const lv = Math.max(0.002, volume * 0.10);

      const src = ac.createBufferSource();
      src.buffer = buf;
      src.playbackRate.setValueAtTime(rate, startAt);

      const hp = ac.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.setValueAtTime(360, startAt);
      hp.Q.value = 0.707;

      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(1900, startAt);
      lp.Q.value = 0.65;

      const panner = typeof ac.createStereoPanner === "function"
        ? ac.createStereoPanner()
        : ac.createGain();
      if (panner.pan) {
        panner.pan.setValueAtTime(panVal, startAt);
      }

      const gain = ac.createGain();
      const fadeIn = Math.min(0.028, durSec * 0.16);
      const fadeOut = Math.min(0.014, durSec * 0.10);
      gain.gain.setValueAtTime(0.0, startAt);
      gain.gain.linearRampToValueAtTime(lv, startAt + fadeIn);
      gain.gain.setValueAtTime(lv, startAt + Math.max(fadeIn, durSec - fadeOut));
      gain.gain.linearRampToValueAtTime(0.0, startAt + durSec);

      src.connect(hp);
      hp.connect(lp);
      lp.connect(panner);
      panner.connect(gain);
      gain.connect(graph.masterGain);

      src.onended = () => {
        try {
          src.disconnect();
          hp.disconnect();
          lp.disconnect();
          panner.disconnect();
          gain.disconnect();
        } catch {}
      };

      src.start(startAt);
      src.stop(startAt + durSec + 0.01);
    } catch {}
  }

  function stopAmbientRipples() {
    goldenMomentHush = 0;
    if (ambientFadeTimer) {
      clearTimeout(ambientFadeTimer);
      ambientFadeTimer = null;
    }
    if (!ambientRippleState) return;
    const st = ambientRippleState;
    ambientRippleState = null;
    for (let i = 0; i < st.sources.length; i++) {
      try { st.sources[i].stop(); } catch {}
    }
    for (let i = 0; i < st.nodes.length; i++) {
      try { st.nodes[i].disconnect(); } catch {}
    }
  }

  /** 希少・金の魚の跳躍頂点で湖畔のさざ波だけを一瞬静め、打鍵音・水跳ね音はそのまま保つ */
  function setGoldenMomentHush(intensity) {
    const h = clamp(Number(intensity) || 0, 0, 1);
    goldenMomentHush = h;
    if (!ambientRippleState || !ctx) return;
    try {
      const now = ctx.currentTime;
      if (ambientRippleState.hushGain) {
        ambientRippleState.hushGain.gain.setTargetAtTime(1.0 - h * 0.64, now, 0.09);
      }
      if (ambientRippleState.lp) {
        ambientRippleState.lp.frequency.setTargetAtTime(3100 - h * 1950, now, 0.09);
      }
      if (ambientRippleState.src) {
        ambientRippleState.src.playbackRate.setTargetAtTime(0.86 - h * 0.16, now, 0.12);
      }
    } catch {}
  }

  /**
   * 本物の湖畔のさざ波（/assets/audio/lake-ripples.wav 0.86x ゆったりシームレスループ再生）：
   * highpass 150Hz → lowpass 3100Hz → waveBreathGain（4.6秒周期 0.52↔1.00, 視覚波位相同期）→ hushGain → ambientMasterGain(volume * 0.24)
   */
  function syncAmbientRipples() {
    if (!ambientEnabled || !enabled || document.hidden || windowClosed || volume <= 0) {
      stopAmbientRipples();
      return;
    }
    const ac = ensureContext();
    if (!ac || !graph) return;

    const targetGain = Math.max(0.004, volume * 0.24);

    if (!ambientRippleState) {
      const buf = sampleCache.lakeRipples;
      if (!buf) {
        preloadSamples();
        return;
      }

      const startAt = ac.currentTime + LOOKAHEAD_SEC;
      const tSecNow = performance.now() * 0.001;

      const src = ac.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.playbackRate.setValueAtTime(0.86 - goldenMomentHush * 0.16, startAt);

      const hp = ac.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 150;
      hp.Q.value = 0.707;

      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 3100 - goldenMomentHush * 1950;
      lp.Q.value = 0.65;

      // 広く静かな朝の山湖の呼吸変調（4.6秒周期 0.52 ↔ 1.00, 視覚波位相同期）
      const waveBreathGain = ac.createGain();
      waveBreathGain.gain.value = 0.76;

      const lfo = ac.createOscillator();
      const phaseRad = ((tSecNow / RIPPLE_BREATH_PERIOD_SEC) % 1) * Math.PI * 2;
      const syncedWave = createPhaseSyncedSineWave(ac, phaseRad);
      if (syncedWave) {
        lfo.setPeriodicWave(syncedWave);
      } else {
        lfo.type = "sine";
      }
      lfo.frequency.value = 1 / RIPPLE_BREATH_PERIOD_SEC;

      const breathMod = ac.createGain();
      breathMod.gain.value = 0.24; // 0.76 ± 0.24 = 0.52..1.00
      lfo.connect(breathMod);
      breathMod.connect(waveBreathGain.gain);

      const hushGain = ac.createGain();
      hushGain.gain.value = 1.0 - goldenMomentHush * 0.64;

      const masterGain = ac.createGain();
      masterGain.gain.setValueAtTime(0.0, startAt);
      masterGain.gain.linearRampToValueAtTime(targetGain, startAt + 0.90);

      src.connect(hp);
      hp.connect(lp);
      lp.connect(waveBreathGain);
      waveBreathGain.connect(hushGain);
      hushGain.connect(masterGain);
      masterGain.connect(graph.masterGain);

      src.start(startAt);
      lfo.start(startAt);

      ambientRippleState = {
        masterGain,
        hushGain,
        lp,
        src,
        sources: [src, lfo],
        nodes: [src, hp, lp, waveBreathGain, hushGain, lfo, breathMod, masterGain],
      };
    } else if (ambientRippleState.masterGain) {
      ambientRippleState.masterGain.gain.setTargetAtTime(targetGain, ac.currentTime, 0.20);
    }
  }

  function unlockAudio() {
    ensureContext();
    preloadSamples();
    syncAmbientRipples();
  }

  function configure(opts) {
    if (!opts) return;
    if (typeof opts.enabled === "boolean") enabled = opts.enabled;
    if (typeof opts.birdEnabled === "boolean") birdEnabled = opts.birdEnabled;
    if (typeof opts.ambientEnabled === "boolean") ambientEnabled = opts.ambientEnabled;
    if (typeof opts.volume === "number") volume = clamp(opts.volume, 0, 1);
    if (typeof opts.pattern === "string" && opts.pattern) pattern = opts.pattern;
    if (typeof opts.mood === "string" && opts.mood) mood = opts.mood;
    if (opts.playMode === "melody" || opts.playMode === "keyboard_scale") {
      playMode = opts.playMode;
    }
    if (typeof opts.progress === "number") sunriseProgress = clamp(opts.progress, 0, 1);
    if (!enabled) {
      stopBirdSchedule();
      stopAmbientRipples();
      suspend();
    } else {
      ensureBirdSchedule();
      syncAmbientRipples();
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopBirdSchedule();
      stopAmbientRipples();
      suspend();
    } else {
      ensureBirdSchedule();
      syncAmbientRipples();
    }
  });

  window.DawnAudio = {
    configure,
    preloadSamples,
    playKeyFriction,
    playParagraphChime,
    playWindowClose,
    playMorningBird,
    playFishSplash,
    setGoldenMomentHush,
    getWavePhase,
    setOnBirdChirp,
    setWindowClosed,
    unlockAudio,
    suspend,
  };
})();
