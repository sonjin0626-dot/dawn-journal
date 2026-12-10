(() => {
  "use strict";

  // 4枚の油彩キーフレーム（夜明け前・朝焼け・黄金の朝・晴れ渡る朝）に合わせたUIカラーパレット
  const STOPS = [
    { p: 0.00, skySample: [22, 30, 52],   card: [16, 21, 34], topbar: [10, 15, 28], accent: [224, 174, 134] },
    { p: 0.36, skySample: [90, 72, 86],   card: [24, 22, 34], topbar: [26, 24, 42], accent: [244, 182, 138] },
    { p: 0.70, skySample: [108, 96, 86],  card: [30, 26, 36], topbar: [34, 30, 42], accent: [248, 200, 132] },
    { p: 1.00, skySample: [102, 118, 138], card: [24, 28, 38], topbar: [28, 36, 48], accent: [246, 208, 142] },
  ];

  // 波紋ピクセル演算用 LUT（モジュールロード時1回のみ初期化：ループ内の Math.exp / Math.sin を完全排除）
  const RIPPLE_MAIN_LUT_SIZE = 512;
  const RIPPLE_MAIN_LUT_MIN = -2.4;
  const RIPPLE_MAIN_LUT_SCALE = (RIPPLE_MAIN_LUT_SIZE - 1) / 4.8;
  const RIPPLE_MAIN_LUT = new Float32Array(RIPPLE_MAIN_LUT_SIZE);
  for (let i = 0; i < RIPPLE_MAIN_LUT_SIZE; i++) {
    const u = RIPPLE_MAIN_LUT_MIN + (i / (RIPPLE_MAIN_LUT_SIZE - 1)) * 4.8;
    RIPPLE_MAIN_LUT[i] = (Math.sin(u * 2.25) * 1.15 - 0.55 * u) * Math.exp(-(u * u));
  }

  const RIPPLE_INNER_ENV_LUT_SIZE = 256;
  const RIPPLE_INNER_ENV_LUT = new Float32Array(RIPPLE_INNER_ENV_LUT_SIZE);
  for (let i = 0; i < RIPPLE_INNER_ENV_LUT_SIZE; i++) {
    const e = i / (RIPPLE_INNER_ENV_LUT_SIZE - 1);
    const oneMinusE = (1.0 - e) * 1.85;
    RIPPLE_INNER_ENV_LUT[i] = e * Math.pow(e, 0.25) * Math.exp(-(oneMinusE * oneMinusE)) * 0.45;
  }

  const RIPPLE_SIN_LUT_SIZE = 1024;
  const RIPPLE_SIN_LUT_MASK = RIPPLE_SIN_LUT_SIZE - 1;
  const RIPPLE_SIN_LUT_SCALE = RIPPLE_SIN_LUT_SIZE / (Math.PI * 2);
  const RIPPLE_SIN_LUT = new Float32Array(RIPPLE_SIN_LUT_SIZE);
  for (let i = 0; i < RIPPLE_SIN_LUT_SIZE; i++) {
    RIPPLE_SIN_LUT[i] = Math.sin((i / RIPPLE_SIN_LUT_SIZE) * Math.PI * 2);
  }

  let skyNodes = null;
  let targetProgress = 0;
  let displayProgress = 0;
  let currentBrightness = 1.0;
  let circadianLight = true;
  let reducedMotion = false;
  let windowClosed = false;
  let closeProgress = 0;
  let closeRafId = null;
  let rafId = null;
  let motionRafId = null;
  let motionDrawFn = null;
  let motionState = null;
  let onFishSplashCallback = null;
  let onGoldenMomentCallback = null;

  // 純粋CPU描画時間プロファイラ（直近30フレームの移動平均・最大値・ゼロGC）
  const PERF_WINDOW = 30;
  const perfRing = new Float64Array(PERF_WINDOW);
  let perfCursor = 0;
  let perfFilled = 0;
  let perfLastMs = 0;
  let perfCanvasW = 0;
  let perfCanvasH = 0;

  function recordPerfSample(drawMs, cw, ch) {
    perfLastMs = drawMs;
    perfRing[perfCursor] = drawMs;
    perfCursor = (perfCursor + 1) % PERF_WINDOW;
    if (perfFilled < PERF_WINDOW) perfFilled += 1;
    perfCanvasW = cw;
    perfCanvasH = ch;
  }

  function getPerfStats() {
    let sum = 0;
    let maxVal = 0;
    for (let i = 0; i < perfFilled; i++) {
      const v = perfRing[i];
      sum += v;
      if (v > maxVal) maxVal = v;
    }
    const avg = perfFilled > 0 ? sum / perfFilled : 0;
    return {
      lastDrawMs: Number(perfLastMs.toFixed(3)),
      avgDrawMs: Number(avg.toFixed(3)),
      maxDrawMs: Number(maxVal.toFixed(3)),
      rippleCount: motionState && Array.isArray(motionState.ripples) ? motionState.ripples.length : 0,
      canvasW: perfCanvasW,
      canvasH: perfCanvasH,
    };
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  /** ゆったり重みのある木窓用の滑らかなイージング（4.2秒かけて優雅に閉じる）。 */
  function easeInOutSine(t) {
    return -(Math.cos(Math.PI * t) - 1) / 2;
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function lerpRgb(c1, c2, t) {
    return [
      Math.round(lerp(c1[0], c2[0], t)),
      Math.round(lerp(c1[1], c2[1], t)),
      Math.round(lerp(c1[2], c2[2], t)),
    ];
  }

  function scaleRgb(rgb, factor) {
    return rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * factor))));
  }

  function toCssRgb(rgb) {
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }

  function toCssRgba(rgb, alpha) {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
  }

  function blendOver(fgRgb, alpha, bgRgb) {
    return [
      Math.round(fgRgb[0] * alpha + bgRgb[0] * (1 - alpha)),
      Math.round(fgRgb[1] * alpha + bgRgb[1] * (1 - alpha)),
      Math.round(fgRgb[2] * alpha + bgRgb[2] * (1 - alpha)),
    ];
  }

  /** 数文字から反応し、2400文字超までゆったりと晴れ渡り続ける漸近的ホライズン進行（SDT準拠）。 */
  function computeProgress(body, prevMax) {
    const clean = (body || "").replace(/\n/g, "");
    const c = Array.from(clean).length;
    const early = 0.18 * (1 - Math.exp(-c / 160));
    const mid = 0.42 * (1 - Math.exp(-c / 850));
    const late = 0.40 * (1 - Math.exp(-c / 2400));
    const current = Math.min(1, early + mid + late);
    return Math.max(prevMax || 0, current);
  }

  function makeImg(cls, src, initialOpacity = "0") {
    const img = document.createElement("img");
    img.className = "painting-layer " + cls;
    img.src = src;
    img.alt = "";
    img.style.opacity = initialOpacity;
    return img;
  }

  function loadOffscreenImg(src, onLoad) {
    const img = new Image();
    img.decoding = "async";
    if (onLoad) img.addEventListener("load", () => onLoad(img));
    img.src = src;
    return img;
  }

  function computeCoverRect(imgW, imgH, boxW, boxH) {
    const imgAspect = imgW / imgH;
    const boxAspect = boxW / boxH;
    let drawW, drawH, drawX, drawY;
    if (boxAspect > imgAspect) {
      drawW = boxW;
      drawH = boxW / imgAspect;
      drawX = 0;
      drawY = (boxH - drawH) * 0.48;
    } else {
      drawH = boxH;
      drawW = boxH * imgAspect;
      drawX = (boxW - drawW) * 0.5;
      drawY = 0;
    }
    return { drawX, drawY, drawW, drawH };
  }

  /**
   * 大気光学モデル（透視投影高度角・Kasten-Young エアマス・レイリー透過率・Bennett 大気屈折扁平）：
   * 進行度 p (0..1) に応じた物理的に正確な太陽位置・色温度・楕円扁平率を算出する。
   */
  function computeSunOptics(p, rect) {
    const pClamped = clamp01(p);
    const riseT = clamp01((pClamped - 0.01) / 0.99);
    // 山の谷底 (0.486) から顔を出し、元絵の湖面光の道の最輝中心 (0.494) の真上へ1本の垂直光学軸で昇る
    const sunNormX = lerp(0.486, 0.494, clamp01(riseT * 1.25));
    const sunNormY = 0.592 - riseT * 0.365; // 山の稜線奥 0.592 → 晴れ渡る青空の高み 0.227
    const sunX = rect.drawX + rect.drawW * sunNormX;
    const sunY = rect.drawY + rect.drawH * sunNormY;

    // 水平線 yH=0.612 に対する透視投影高度角（約 0.6° .. 21.5°）
    const elevRad = Math.atan(((0.612 - sunNormY) / 0.612) * Math.tan((19 * Math.PI) / 180));
    const elevDeg = Math.max(0.5, (elevRad * 180) / Math.PI);

    // Kasten-Young エアマス公式
    const airMass = 1 / (Math.sin((elevDeg * Math.PI) / 180) + 0.15 * Math.pow(elevDeg + 3.885, -1.253));

    // レイリー散乱透過率（λ^-4 比）を最大値正規化して自然な太陽色温度を算出
    const tR = Math.exp(-0.020 * airMass);
    const tG = Math.exp(-0.052 * airMass);
    const tB = Math.exp(-0.125 * airMass);
    const maxT = Math.max(tR, tG, tB, 1e-4);
    const sunR = Math.round(255 * (tR / maxT));
    const sunG = Math.round(255 * (tG / maxT));
    const sunB = Math.round(255 * (tB / maxT));

    // Bennett 近似による地平線付近の大気屈折扁平率
    const flattenY = 1.0 - 0.11 * Math.exp(-elevDeg / 3.2);
    const sunVis = clamp01(pClamped * 3.0);
    const sunRadius = rect.drawW * (0.021 + Math.sin(riseT * Math.PI * 0.72) * 0.0045);

    return {
      riseT,
      sunNormX,
      sunNormY,
      sunX,
      sunY,
      elevDeg,
      airMass,
      sunR,
      sunG,
      sunB,
      flattenY,
      sunVis,
      sunRadius,
    };
  }

  // 厚塗り油彩小鳥24コマ透過スプライトシート（各1536x1152, 4列x3行, 各384x384）
  // 飛翔・着地シート: Row0+Row1=8コマ羽ばたきループ, Row2=[0,2]制動/[1,2]接地/[2,2]畳み/[3,2]落ち着き
  // 留まりシート: Row0=待機＆首傾げ4段階, Row1=半まばたき/全まばたき/胸膨らみ/前傾, Row2=さえずり4段階
  const BIRD_SHEET_COLS = 4;
  const BIRD_SHEET_ROWS = 3;
  const BIRD_CELL_SIZE = 384;
  const BIRD_FLY_CYCLE = [
    [0, 0], [1, 0], [2, 0], [3, 0],
    [0, 1], [1, 1], [2, 1], [3, 1],
  ];
  const BIRD_LAND_BRAKE = [0, 2];
  const BIRD_LAND_TOUCHDOWN = [1, 2];
  const BIRD_LAND_FOLD = [2, 2];
  const BIRD_LAND_SETTLE = [3, 2];

  const BIRD_PERCH_IDLE = [0, 0];
  const BIRD_PERCH_LOOK_33 = [1, 0];
  const BIRD_PERCH_LOOK_66 = [2, 0];
  const BIRD_PERCH_LOOK_100 = [3, 0];
  const BIRD_PERCH_BLINK_HALF = [0, 1];
  const BIRD_PERCH_BLINK_FULL = [1, 1];
  const BIRD_PERCH_INHALE = [2, 1];
  const BIRD_PERCH_LEAN = [3, 1];
  const BIRD_PERCH_SING_25 = [0, 2];
  const BIRD_PERCH_SING_55 = [1, 2];
  const BIRD_PERCH_SING_85 = [2, 2];
  const BIRD_PERCH_SING_100 = [3, 2];

  const DEFAULT_SING_SYLLABLES = [
    { t: 0.00, d: 0.16, g: 0.90 },
    { t: 0.22, d: 0.18, g: 1.00 },
    { t: 0.46, d: 0.20, g: 0.82 },
  ];

  // 羽繕い＆もふもふ羽震わせ12コマ透過シート（1536x1152, 4x3）用タイムライン（約2.33秒）
  const BIRD_PREEN_SEQUENCE = [
    // 後ろへ振り返り
    { cell: [0, 0], dur: 0.12 },
    { cell: [1, 0], dur: 0.12 },
    { cell: [2, 0], dur: 0.13 },
    // 翼の下・胸元の心地よい羽繕い
    { cell: [3, 0], dur: 0.18 },
    { cell: [0, 1], dur: 0.16 },
    { cell: [3, 0], dur: 0.16 },
    { cell: [1, 1], dur: 0.18 },
    { cell: [2, 1], dur: 0.16 },
    { cell: [1, 1], dur: 0.14 },
    { cell: [2, 1], dur: 0.14 },
    // 正面へ戻る
    { cell: [3, 1], dur: 0.12 },
    // まんまる膨らみタメ
    { cell: [0, 2], dur: 0.20 },
    // 可愛らしい羽震わせ（4コマ交互）
    { cell: [1, 2], dur: 0.07 },
    { cell: [2, 2], dur: 0.07 },
    { cell: [1, 2], dur: 0.07 },
    { cell: [2, 2], dur: 0.07 },
    // 満足げに穏やかへ落ち着く
    { cell: [3, 2], dur: 0.24 },
  ];
  const BIRD_PREEN_TOTAL_DUR = BIRD_PREEN_SEQUENCE.reduce((acc, s) => acc + s.dur, 0);

  function resolvePreenBirdCell(elapsed) {
    let acc = 0;
    for (let i = 0; i < BIRD_PREEN_SEQUENCE.length; i++) {
      acc += BIRD_PREEN_SEQUENCE[i].dur;
      if (elapsed < acc) return BIRD_PREEN_SEQUENCE[i].cell;
    }
    return BIRD_PREEN_SEQUENCE[BIRD_PREEN_SEQUENCE.length - 1].cell;
  }

  // 飛翔・留まり・羽繕い（通常＆24K金箔）それぞれの独立した環境光ティントキャッシュ（毎フレーム再生成ゼロ）
  const birdTintCache = {
    flight: { canvas: null, key: "" },
    perched: { canvas: null, key: "" },
    preen: { canvas: null, key: "" },
    flightGold: { canvas: null, key: "" },
    perchedGold: { canvas: null, key: "" },
    preenGold: { canvas: null, key: "" },
  };

  // 希少・24K金箔小鳥36コマ透過シート（通常セッションは一切ロードしない完全オンデマンド遅延読込）
  let pendingGoldenBird = null;
  let goldBirdFlightSheetImg = null;
  let goldBirdPerchedSheetImg = null;
  let goldBirdPreenSheetImg = null;
  let goldBirdSheetsRequested = false;

  function ensureGoldenBirdSheetsLoaded() {
    if (goldBirdSheetsRequested) return;
    goldBirdSheetsRequested = true;
    goldBirdFlightSheetImg = loadOffscreenImg("/assets/dawn-bird-flight-gold-sheet.png", () => {
      birdTintCache.flightGold.key = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });
    goldBirdPerchedSheetImg = loadOffscreenImg("/assets/dawn-bird-perched-gold-sheet.png", () => {
      birdTintCache.perchedGold.key = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });
    goldBirdPreenSheetImg = loadOffscreenImg("/assets/dawn-bird-preen-gold-sheet.png", () => {
      birdTintCache.preenGold.key = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });
  }

  /** 新規セッション開始時に8%の確率で希少な24K金箔小鳥を抽選（当選時のみ3シートをオンデマンド読込） */
  function rollGoldenBird(forceGolden = null) {
    const isGolden = typeof forceGolden === "boolean" ? forceGolden : (Math.random() < 0.08);
    pendingGoldenBird = isGolden;
    if (motionState && motionState.bird) {
      motionState.bird.isGolden = isGolden;
    }
    if (isGolden) {
      ensureGoldenBirdSheetsLoaded();
    }
    return isGolden;
  }

  // 油彩小鳥のリアルシルエット投影影用オフスクリーン群（再利用・毎フレームGCゼロ）
  const BIRD_SHADOW_WORK_SIZE = 256;
  let birdShadowWorkCanvas = null;
  let birdShadowWorkCtx = null;
  let shadowBrushCanvas = null;
  let contactAoDabCanvas = null;

  /** モジュール初回のみ生成する油絵ドライブラシ＆亜麻キャンバス目アルファテクスチャ（256x256） */
  function getShadowBrushCanvas() {
    if (shadowBrushCanvas) return shadowBrushCanvas;
    if (typeof document.createElement !== "function") return null;
    const size = BIRD_SHADOW_WORK_SIZE;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) return null;

    const imgData = ctx.createImageData(size, size);
    const d = imgData.data;
    // 決定論的 PRNG（毎起動同一・ちらつきゼロ）
    let seed = 0x51a7c0de;
    function nextRand() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    // 1. 亜麻布キャンバス織り目＋木枠の木目方向へ流れるドライブラシ掠れベース
    for (let y = 0; y < size; y++) {
      const weaveY = Math.sin(y * 0.85) * 0.5 + 0.5;
      for (let x = 0; x < size; x++) {
        const weaveX = Math.sin(x * 0.78 + y * 0.14) * 0.5 + 0.5;
        const bristle = Math.sin((x * 0.11 + y * 0.58) + Math.sin(x * 0.04) * 2.2) * 0.5 + 0.5;
        const grain = nextRand();
        // 内側は充実した油彩密度 (0.64..0.96) を保ちつつキャンバス歯の微細な抜けを宿す
        const a = clamp01(0.62 + weaveX * 0.12 + weaveY * 0.08 + bristle * 0.14 + (grain - 0.5) * 0.14);
        const idx = (y * size + x) * 4;
        d[idx] = 255;
        d[idx + 1] = 255;
        d[idx + 2] = 255;
        d[idx + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(imgData, 0, 0);

    // 2. 筆毛の方向性ドライブラシかすれ筋を重ねてデジタル均一感を排除
    ctx.globalCompositeOperation = "destination-out";
    ctx.lineCap = "round";
    for (let i = 0; i < 64; i++) {
      const x0 = nextRand() * size;
      const y0 = nextRand() * size;
      const len = 18 + nextRand() * 44;
      const ang = -0.18 + (nextRand() - 0.5) * 0.24;
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.06 + nextRand() * 0.10).toFixed(3)})`;
      ctx.lineWidth = 0.8 + nextRand() * 1.4;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";

    shadowBrushCanvas = c;
    return shadowBrushCanvas;
  }

  /** 両足の爪先直下へ敷く絵画的ドライブラシ接地AOスタンプ（デジタル楕円不使用・1回生成） */
  function getContactAoDabCanvas() {
    if (contactAoDabCanvas) return contactAoDabCanvas;
    if (typeof document.createElement !== "function") return null;
    const w = 64;
    const h = 32;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;

    const imgData = ctx.createImageData(w, h);
    const d = imgData.data;
    let seed = 0x2a9f4b17;
    function nextRand() {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    for (let y = 0; y < h; y++) {
      const ny = (y - h * 0.5) / (h * 0.42);
      for (let x = 0; x < w; x++) {
        const nx = (x - w * 0.5) / (w * 0.44);
        const r2 = nx * nx + ny * ny;
        if (r2 >= 1.15) continue;
        // 筆致のわずかなうねり＋キャンバス目の掠れでソフトな油絵タッチ端を形成
        const wobble = 0.12 * Math.sin(x * 0.42 + y * 0.35) + (nextRand() - 0.5) * 0.16;
        const falloff = clamp01(1.0 - Math.sqrt(r2) + wobble);
        const tooth = 0.72 + 0.28 * (Math.sin(x * 0.9) * Math.sin(y * 0.9) * 0.5 + 0.5);
        const a = falloff * falloff * tooth;
        const idx = (y * w + x) * 4;
        // 透過 motionCanvas 上から木枠へ馴染む深い焼暗アンバー油彩顔料
        d[idx] = 18;
        d[idx + 1] = 10;
        d[idx + 2] = 5;
        d[idx + 3] = Math.round(clamp01(a) * 255);
      }
    }
    ctx.putImageData(imgData, 0, 0);
    contactAoDabCanvas = c;
    return contactAoDabCanvas;
  }

  function ensureBirdShadowWork() {
    if (birdShadowWorkCanvas && birdShadowWorkCtx) return true;
    if (typeof document.createElement !== "function") return false;
    birdShadowWorkCanvas = document.createElement("canvas");
    birdShadowWorkCanvas.width = BIRD_SHADOW_WORK_SIZE;
    birdShadowWorkCanvas.height = BIRD_SHADOW_WORK_SIZE;
    birdShadowWorkCtx = birdShadowWorkCanvas.getContext("2d");
    return Boolean(birdShadowWorkCtx);
  }

  // 油彩魚3コマ透過スプライトシート（1152x384, 1行x3列, 各384x384：飛び出し・頂点・着水）
  const FISH_CELL_SIZE = 384;
  let tintedFishSheetCanvas = null;
  let tintedFishSheetKey = "";
  let tintedGoldFishSheetCanvas = null;
  let tintedGoldFishSheetKey = "";

  /** 希少・金箔油彩魚スプライト用（p>=0.55 は24K原色そのまま、早朝のみ極淡い暖トーンを source-atop 合成） */
  function getTintedGoldFishSheet(sheetImg, p) {
    if (!sheetImg || !sheetImg.complete || !sheetImg.naturalWidth) return null;
    const pClamped = clamp01(p);
    if (pClamped >= 0.55) return sheetImg;

    const bucket = Math.round(pClamped * 20);
    const key = `${bucket}_${sheetImg.naturalWidth}`;
    if (tintedGoldFishSheetCanvas && tintedGoldFishSheetKey === key) {
      return tintedGoldFishSheetCanvas;
    }

    if (!tintedGoldFishSheetCanvas) {
      tintedGoldFishSheetCanvas = document.createElement("canvas");
    }
    if (tintedGoldFishSheetCanvas.width !== sheetImg.naturalWidth || tintedGoldFishSheetCanvas.height !== sheetImg.naturalHeight) {
      tintedGoldFishSheetCanvas.width = sheetImg.naturalWidth;
      tintedGoldFishSheetCanvas.height = sheetImg.naturalHeight;
    }
    const tCtx = tintedGoldFishSheetCanvas.getContext("2d");
    if (!tCtx) return sheetImg;

    tCtx.clearRect(0, 0, tintedGoldFishSheetCanvas.width, tintedGoldFishSheetCanvas.height);
    tCtx.globalCompositeOperation = "source-over";
    tCtx.drawImage(sheetImg, 0, 0);
    const u = pClamped / 0.55;
    const br = lerp(0.92, 1.0, u);
    if (br < 0.999) {
      tCtx.globalCompositeOperation = "source-atop";
      tCtx.fillStyle = `rgba(0, 0, 0, ${(1 - br).toFixed(3)})`;
      tCtx.fillRect(0, 0, tintedGoldFishSheetCanvas.width, tintedGoldFishSheetCanvas.height);
    }
    const warmA = lerp(0.09, 0.0, u);
    if (warmA > 0.004) {
      tCtx.globalCompositeOperation = "source-atop";
      tCtx.fillStyle = `rgba(232, 178, 128, ${warmA.toFixed(3)})`;
      tCtx.fillRect(0, 0, tintedGoldFishSheetCanvas.width, tintedGoldFishSheetCanvas.height);
    }
    tCtx.globalCompositeOperation = "source-over";

    tintedGoldFishSheetKey = key;
    return tintedGoldFishSheetCanvas;
  }

  /** 進行度 p に応じた環境光トーンを魚スプライトシートへ軽く馴染ませる（キャッシュ済み）。 */
  function getTintedFishSheet(sheetImg, p) {
    if (!sheetImg || !sheetImg.complete || !sheetImg.naturalWidth) return null;
    const pClamped = clamp01(p);
    if (pClamped >= 0.72) return sheetImg;

    const bucket = Math.round(pClamped * 25);
    const key = `${bucket}_${sheetImg.naturalWidth}`;
    if (tintedFishSheetCanvas && tintedFishSheetKey === key) {
      return tintedFishSheetCanvas;
    }

    if (!tintedFishSheetCanvas) {
      tintedFishSheetCanvas = document.createElement("canvas");
    }
    if (tintedFishSheetCanvas.width !== sheetImg.naturalWidth || tintedFishSheetCanvas.height !== sheetImg.naturalHeight) {
      tintedFishSheetCanvas.width = sheetImg.naturalWidth;
      tintedFishSheetCanvas.height = sheetImg.naturalHeight;
    }
    const tCtx = tintedFishSheetCanvas.getContext("2d");
    if (!tCtx) return sheetImg;

    tCtx.clearRect(0, 0, tintedFishSheetCanvas.width, tintedFishSheetCanvas.height);
    tCtx.globalCompositeOperation = "source-over";
    tCtx.drawImage(sheetImg, 0, 0);
    const br = pClamped <= 0.36 ? lerp(0.82, 0.94, pClamped / 0.36) : lerp(0.94, 1.0, (pClamped - 0.36) / 0.36);
    if (br < 0.999) {
      tCtx.globalCompositeOperation = "source-atop";
      tCtx.fillStyle = `rgba(0, 0, 0, ${(1 - br).toFixed(3)})`;
      tCtx.fillRect(0, 0, tintedFishSheetCanvas.width, tintedFishSheetCanvas.height);
    }

    let r = 236, g = 156, b = 132, a = 0;
    if (pClamped <= 0.36) {
      const u = pClamped / 0.36;
      r = Math.round(lerp(86, 236, u));
      g = Math.round(lerp(102, 156, u));
      b = Math.round(lerp(154, 132, u));
      a = lerp(0.20, 0.14, u);
    } else {
      const u = (pClamped - 0.36) / 0.36;
      a = lerp(0.14, 0.0, u);
    }
    if (a > 0.004) {
      tCtx.globalCompositeOperation = "source-atop";
      tCtx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
      tCtx.fillRect(0, 0, tintedFishSheetCanvas.width, tintedFishSheetCanvas.height);
    }
    tCtx.globalCompositeOperation = "source-over";

    tintedFishSheetKey = key;
    return tintedFishSheetCanvas;
  }

  /** 進行度 p に応じた環境光トーンをスプライトシートへ軽く馴染ませる（通常＆金箔各独立キャッシュ）。 */
  function getTintedBirdSheet(sheetImg, p, cacheSlot = "perched") {
    if (!sheetImg || !sheetImg.complete || !sheetImg.naturalWidth) return null;
    const pClamped = clamp01(p);
    const isGoldSlot = cacheSlot === "flightGold" || cacheSlot === "perchedGold" || cacheSlot === "preenGold";
    // 24K金箔小鳥は p>=0.55 で原色の輝きをそのまま保持、通常小鳥は p>=0.72 で原色そのまま
    if (isGoldSlot ? (pClamped >= 0.55) : (pClamped >= 0.72)) return sheetImg;

    const slot = birdTintCache[cacheSlot] || birdTintCache.perched;
    const bucket = Math.round(pClamped * 25);
    const key = `${bucket}_${sheetImg.naturalWidth}_${sheetImg.naturalHeight}`;
    if (slot.canvas && slot.key === key) {
      return slot.canvas;
    }

    if (!slot.canvas) {
      slot.canvas = document.createElement("canvas");
    }
    if (slot.canvas.width !== sheetImg.naturalWidth || slot.canvas.height !== sheetImg.naturalHeight) {
      slot.canvas.width = sheetImg.naturalWidth;
      slot.canvas.height = sheetImg.naturalHeight;
    }
    const tCtx = slot.canvas.getContext("2d");
    if (!tCtx) return sheetImg;

    tCtx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
    tCtx.globalCompositeOperation = "source-over";
    tCtx.drawImage(sheetImg, 0, 0);

    if (isGoldSlot) {
      const u = pClamped / 0.55;
      const br = lerp(0.92, 1.0, u);
      if (br < 0.999) {
        tCtx.globalCompositeOperation = "source-atop";
        tCtx.fillStyle = `rgba(0, 0, 0, ${(1 - br).toFixed(3)})`;
        tCtx.fillRect(0, 0, slot.canvas.width, slot.canvas.height);
      }
      const warmA = lerp(0.09, 0.0, u);
      if (warmA > 0.004) {
        tCtx.globalCompositeOperation = "source-atop";
        tCtx.fillStyle = `rgba(232, 178, 128, ${warmA.toFixed(3)})`;
        tCtx.fillRect(0, 0, slot.canvas.width, slot.canvas.height);
      }
      tCtx.globalCompositeOperation = "source-over";
      slot.key = key;
      return slot.canvas;
    }

    const br = pClamped <= 0.36 ? lerp(0.84, 0.94, pClamped / 0.36) : lerp(0.94, 1.0, (pClamped - 0.36) / 0.36);
    if (br < 0.999) {
      tCtx.globalCompositeOperation = "source-atop";
      tCtx.fillStyle = `rgba(0, 0, 0, ${(1 - br).toFixed(3)})`;
      tCtx.fillRect(0, 0, slot.canvas.width, slot.canvas.height);
    }

    // 朝焼け時は微かな暖紅、夜明け前はわずかな冷涼トーンを source-atop で薄く重ねる
    let r = 232, g = 148, b = 128, a = 0;
    if (pClamped <= 0.36) {
      const u = pClamped / 0.36;
      r = Math.round(lerp(92, 232, u));
      g = Math.round(lerp(104, 148, u));
      b = Math.round(lerp(150, 128, u));
      a = lerp(0.18, 0.14, u);
    } else {
      const u = (pClamped - 0.36) / 0.36;
      a = lerp(0.14, 0.0, u);
    }
    if (a > 0.004) {
      tCtx.globalCompositeOperation = "source-atop";
      tCtx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
      tCtx.fillRect(0, 0, slot.canvas.width, slot.canvas.height);
    }
    tCtx.globalCompositeOperation = "source-over";

    slot.key = key;
    return slot.canvas;
  }

  /** 本物の油彩キーフレーム＋Canvas2D生きた自然レイヤー＋光学クロージングレイヤーを構築。 */
  function mountSky(container) {
    if (!container || typeof document.createElement !== "function") return null;
    container.textContent = "";

    const stage = document.createElement("div");
    stage.className = "painting-stage";

    const img0 = makeImg("layer-predawn", "/assets/dawn-0-predawn.jpg", "1");
    const img1 = makeImg("layer-alpenglow", "/assets/dawn-1-alpenglow.jpg", "0");
    const img2 = makeImg("layer-golden", "/assets/dawn-2-golden.jpg", "0");
    const img3 = makeImg("layer-clear", "/assets/dawn-3-clear-morning.jpg", "0");

    const motionCanvas = document.createElement("canvas");
    motionCanvas.className = "painting-motion-canvas";

    const sunBloom = document.createElement("div");
    sunBloom.className = "painting-sun-bloom";

    const godRays = document.createElement("div");
    godRays.className = "painting-godrays";

    const closeCanvas = document.createElement("canvas");
    closeCanvas.className = "painting-close-canvas";

    const vignette = document.createElement("div");
    vignette.className = "painting-vignette";

    stage.append(img0, img1, img2, img3, motionCanvas, sunBloom, godRays, closeCanvas, vignette);
    container.appendChild(stage);

    skyNodes = { stage, img0, img1, img2, img3, sunBloom, godRays, closeCanvas, motionCanvas };
    initMotionCanvas(motionCanvas, [img0, img1, img2, img3]);
    renderFrame(displayProgress, currentBrightness);
    return skyNodes;
  }

  function ensureMotionLoop() {
    if (!motionDrawFn || reducedMotion || document.hidden || motionRafId) return;
    if (typeof requestAnimationFrame === "function") {
      motionRafId = requestAnimationFrame(motionDrawFn);
    }
  }

  /** さえずり音声（音節配列）に1:1で同期して、厚塗り油彩小鳥の口元コマを切り替える。 */
  function triggerBirdCall(forceVisible = false, kind = 0, syllables = null) {
    if (!motionState) return;
    const b = motionState.bird;
    if (forceVisible) {
      b.forceVisible = true;
      if (b.mode === "absent") {
        b.mode = "perched";
        b.x = 0.255;
        b.y = 0.964;
        b.scale = 1.0;
        b.facing = 1;
      }
    }
    if (!b.forceVisible && (displayProgress < 0.42 || windowClosed)) return;
    if (b.mode === "perched") {
      const timeline = (Array.isArray(syllables) && syllables.length > 0)
        ? syllables.map((s) => ({ t: Number(s.t) || 0, d: Math.max(0.04, Number(s.d) || 0.16), g: Number(s.g) || 0.9 }))
        : DEFAULT_SING_SYLLABLES;
      const last = timeline[timeline.length - 1];
      b.singKind = kind;
      b.singSyllables = timeline;
      b.singElapsed = 0;
      b.singTimer = Math.max(0.45, last.t + last.d + 0.08);
      b.singDisplayCell = null;
      b.singDisplayHold = 0;
      // 羽繕い中にさえずりが発生したら即座に穏やかに中断して歌へ応答する
      b.preenActive = false;
      b.preenElapsed = 0;
    }
  }

  function setOnFishSplash(fn) {
    onFishSplashCallback = typeof fn === "function" ? fn : null;
  }

  function setOnGoldenMoment(fn) {
    onGoldenMomentCallback = typeof fn === "function" ? fn : null;
  }

  /** 湖面の奥行き y（0.73..0.86）に応じた魚の遠近感スケールと跳躍アークを算出 */
  function computeFishPerspective(y) {
    const depthT = clamp01(((Number.isFinite(y) ? y : 0.80) - 0.70) / 0.18);
    return {
      depthT,
      sizeFactor: lerp(0.032, 0.048, depthT),
      arcW: lerp(0.016, 0.025, depthT),
      arcH: lerp(0.020, 0.029, depthT),
    };
  }

  /** 魚の離水・着水それぞれで実際に水面 y=f.y を突き抜ける正確な X 座標を算出 */
  function computeFishSurfaceCoords(f) {
    return {
      takeoffX: f.x + f.dir * f.arcW * 0.06,
      entryX: f.x + f.dir * f.arcW * 0.84,
    };
  }

  /**
   * 魚の垂直アーク座標：
   * t=0.00 で水面下から浮上開始、t=0.50 で空中頂点、t=0.80 で頭から水面を突き抜け、t=1.00 で完全に水面下へ沈む。
   */
  function computeFishArcY(f, rect) {
    const persp = computeFishPerspective(f.y);
    const drawSize = rect.drawH * persp.sizeFactor;
    const submerge = persp.sizeFactor * 0.52;
    const waterY = rect.drawY + rect.drawH * f.y;
    const arcNorm = (f.arcH + submerge) * Math.sin(clamp01(f.t) * Math.PI) - submerge;
    const fy = waterY - rect.drawH * arcNorm;
    return { persp, drawSize, submerge, waterY, fy };
  }

  function spawnFishJump(forceAtCenter = false, forceGolden = false) {
    if (!motionState) return;
    const f = motionState.fish;
    if (f.active && !forceAtCenter) return;
    f.active = true;
    f.demoFrozen = false;
    f.isGolden = Boolean(forceGolden) || (!forceAtCenter && displayProgress >= 0.45 && Math.random() < 0.08);
    f.x = forceAtCenter ? 0.485 : 0.37 + Math.random() * 0.26;
    f.y = forceAtCenter ? 0.80 : 0.73 + Math.random() * 0.13;
    const persp = computeFishPerspective(f.y);
    f.dir = forceAtCenter ? 1 : (Math.random() < 0.5 ? 1 : -1);
    f.t = forceAtCenter ? 0.45 : 0;
    f.duration = 0.68 + Math.random() * 0.16;
    f.arcW = persp.arcW * (0.92 + Math.random() * 0.16);
    f.arcH = persp.arcH * (0.92 + Math.random() * 0.16);
    f.takeoffSplashed = false;
    f.splashed = false;
    f.droplets = [];
    if (forceAtCenter) {
      const { takeoffX } = computeFishSurfaceCoords(f);
      motionState.ripples.push({ x: takeoffX, y: f.y, age: 0.55, seed: 1.7, demoFrozen: false, golden: f.isGolden });
    }
  }

  /** 検証用：魚を指定ジャンプ位相 t で静止させ、正確な離水点・着水点の3D屈折油彩波紋と水しぶき筆致を同時配置する。 */
  function setDemoFishState(t = 0.45, isGolden = false) {
    if (!motionState) return;
    const f = motionState.fish;
    f.active = true;
    f.demoFrozen = true;
    f.isGolden = Boolean(isGolden);
    f.x = 0.485;
    f.y = 0.80;
    f.dir = 1;
    f.t = clamp01(Number.isFinite(t) ? t : 0.45);
    f.duration = 0.76;
    f.arcW = 0.022;
    f.arcH = 0.026;
    f.takeoffSplashed = true;
    f.splashed = f.t >= 0.80;
    const { takeoffX, entryX } = computeFishSurfaceCoords(f);
    const g = f.isGolden;
    f.droplets = [
      { x: takeoffX + 0.003, y: f.y - 0.011, vx: 0, vy: 0, age: 0.06, life: 0.55, rot: -0.52, rx: 2.3, ry: 1.05, warm: true, golden: g },
      { x: takeoffX + 0.008, y: f.y - 0.019, vx: 0, vy: 0, age: 0.10, life: 0.55, rot: -0.24, rx: 2.0, ry: 0.92, warm: true, golden: g },
      { x: takeoffX - 0.004, y: f.y - 0.012, vx: 0, vy: 0, age: 0.12, life: 0.55, rot: 0.68, rx: 1.9, ry: 0.88, warm: false, golden: g },
      { x: takeoffX + 0.001, y: f.y - 0.023, vx: 0, vy: 0, age: 0.15, life: 0.55, rot: -0.78, rx: 1.7, ry: 0.82, warm: true, golden: g },
      { x: entryX - 0.002, y: f.y - 0.009, vx: 0, vy: 0, age: 0.05, life: 0.50, rot: 0.36, rx: 2.2, ry: 1.00, warm: true, golden: g },
      { x: entryX + 0.004, y: f.y - 0.015, vx: 0, vy: 0, age: 0.09, life: 0.50, rot: -0.55, rx: 1.9, ry: 0.85, warm: false, golden: g },
      { x: entryX + 0.001, y: f.y - 0.020, vx: 0, vy: 0, age: 0.13, life: 0.50, rot: 0.18, rx: 1.7, ry: 0.78, warm: true, golden: g },
    ];
    motionState.ripples = [
      { x: takeoffX, y: f.y, age: 0.55, seed: 1.7, demoFrozen: true, golden: g },
      { x: entryX, y: f.y, age: 0.24, seed: 3.9, demoFrozen: true, golden: g },
    ];
    if (reducedMotion && typeof motionState.renderStaticBirdFrame === "function") {
      motionState.renderStaticBirdFrame();
    }
  }

  /** 極端位置（左扉際・右扉際・最手前）＋4重同時波紋のストレス検証用ヘルパー */
  function setDemoExtremeRipples(frozen = false) {
    if (!motionState) return;
    const isFrozen = Boolean(frozen);
    const f = motionState.fish;
    f.active = true;
    f.demoFrozen = isFrozen;
    f.isGolden = false;
    f.x = 0.365;
    f.y = 0.82;
    f.dir = 1;
    f.t = 0.45;
    f.duration = 0.76;
    f.arcW = 0.022;
    f.arcH = 0.026;
    f.takeoffSplashed = true;
    f.splashed = false;
    f.droplets = [];
    motionState.ripples = [
      { x: 0.365, y: 0.82, age: 0.35, seed: 1.4, demoFrozen: isFrozen },
      { x: 0.635, y: 0.83, age: 0.70, seed: 2.9, demoFrozen: isFrozen },
      { x: 0.480, y: 0.87, age: 1.15, seed: 4.3, demoFrozen: isFrozen },
      { x: 0.420, y: 0.76, age: 1.65, seed: 5.7, demoFrozen: isFrozen },
    ];
    if (reducedMotion && typeof motionState.renderStaticBirdFrame === "function") {
      motionState.renderStaticBirdFrame();
    }
  }

  /**
   * 1.8秒の光学クロージング儀式：
   * 偽3D窓閉めを廃し、画面全体が柔らかな朝の光とソフトブルームにふわりと包まれて静寂へ落ち着く。
   */
  function renderClosingRitualFrame(tRaw) {
    if (!skyNodes || !skyNodes.closeCanvas) return;
    const canvas = skyNodes.closeCanvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const boxW = (canvas.parentElement && canvas.parentElement.clientWidth) || window.innerWidth || 1280;
    const boxH = (canvas.parentElement && canvas.parentElement.clientHeight) || window.innerHeight || 720;
    const w = Math.max(640, Math.floor(boxW));
    const h = Math.max(360, Math.floor(boxH));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);

    const t = clamp01(tRaw);
    if (t <= 0.001) return;

    const p = clamp01(displayProgress);
    const e = easeInOutSine(t);
    // 0.0 -> 0.62 で柔らかな朝光ブルームがふわっと膨らみ、0.62 -> 1.0 で静謐な余韻ベールへ落ち着く
    const bloomPeak = t < 0.62
      ? easeInOutSine(t / 0.62)
      : lerp(1.0, 0.56, easeInOutSine((t - 0.62) / 0.38));

    // 進行度 p に合わせた朝光色温度（夜明け前は淡い薄紅白、朝以降は温かい黄金クリーム）
    const r = Math.round(lerp(236, 255, clamp01(p / 0.65)));
    const g = Math.round(lerp(220, 236, clamp01(p / 0.65)));
    const b = Math.round(lerp(226, 204, clamp01(p / 0.65)));

    // 1. 中央やや上から広がる超広域ソフトブルーム
    const cx = w * 0.5;
    const cy = h * 0.44;
    const maxRad = Math.hypot(w, h) * lerp(0.45, 0.85, e);
    const bloomGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxRad);
    bloomGrad.addColorStop(0.00, `rgba(${r}, ${g}, ${b}, ${(0.42 * bloomPeak).toFixed(3)})`);
    bloomGrad.addColorStop(0.42, `rgba(${r}, ${g}, ${b}, ${(0.22 * bloomPeak).toFixed(3)})`);
    bloomGrad.addColorStop(0.78, `rgba(${r}, ${g}, ${b}, ${(0.07 * bloomPeak).toFixed(3)})`);
    bloomGrad.addColorStop(1.00, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.fillStyle = bloomGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. 画面全体をそっと包み込む温かな朝のベール（完了カードが静かに映える余韻）
    const veilAlpha = lerp(0.0, 0.16, e);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${veilAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);

    // 3. 周囲をごく穏やかに収束させる柔らかな深み（暗幕ではなく温みのある静寂）
    const calmGrad = ctx.createRadialGradient(cx, h * 0.50, Math.min(w, h) * 0.22, cx, h * 0.50, Math.hypot(w, h) * 0.62);
    calmGrad.addColorStop(0.00, "rgba(18, 22, 34, 0)");
    calmGrad.addColorStop(1.00, `rgba(18, 22, 34, ${(0.24 * e).toFixed(3)})`);
    ctx.fillStyle = calmGrad;
    ctx.fillRect(0, 0, w, h);
  }

  /** 1.8秒の光学クロージング儀式を再生し、完了後に静かな完了カードへ繋ぐ。 */
  function playClosingRitual(onDone, immediate = false) {
    windowClosed = true;
    if (motionState && typeof motionState.clearGoldenHush === "function") {
      motionState.clearGoldenHush();
    }
    if (motionState && motionState.bird && motionState.bird.mode !== "absent") {
      motionState.bird.mode = "flying_out";
      motionState.bird.flightT = 0;
      motionState.bird.startX = motionState.bird.x;
      motionState.bird.startY = motionState.bird.y;
    }
    if (closeRafId) {
      cancelAnimationFrame(closeRafId);
      closeRafId = null;
    }
    if (!skyNodes) {
      if (onDone) onDone();
      return;
    }
    if (immediate || reducedMotion || typeof requestAnimationFrame !== "function") {
      closeProgress = 1;
      renderClosingRitualFrame(1);
      if (onDone) onDone();
      return;
    }

    const durationMs = 1800;
    const startTs = performance.now();
    function stepClose(now) {
      const t = clamp01((now - startTs) / durationMs);
      closeProgress = t;
      renderClosingRitualFrame(t);
      if (t < 1) {
        closeRafId = requestAnimationFrame(stepClose);
      } else {
        closeRafId = null;
        if (onDone) onDone();
      }
    }
    closeRafId = requestAnimationFrame(stepClose);
  }

  /** 既存呼び出し互換ラッパー（1.8秒クロージング儀式へ委譲）。 */
  function playWindowClose(onDone, immediate = false) {
    playClosingRitual(onDone, immediate);
  }

  function setWindowCloseProgress(t) {
    const clamped = clamp01(t);
    windowClosed = clamped > 0;
    closeProgress = clamped;
    renderClosingRitualFrame(clamped);
  }

  function resetWindowOpen() {
    windowClosed = false;
    closeProgress = 0;
    if (closeRafId) {
      cancelAnimationFrame(closeRafId);
      closeRafId = null;
    }
    if (skyNodes && skyNodes.closeCanvas) {
      const ctx = skyNodes.closeCanvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, skyNodes.closeCanvas.width, skyNodes.closeCanvas.height);
    }
    if (motionState && typeof motionState.clearGoldenHush === "function") {
      motionState.clearGoldenHush();
    }
    if (motionState && motionState.bird) {
      motionState.bird.mode = "absent";
      motionState.bird.forceVisible = false;
      motionState.bird.demoFrozen = false;
      motionState.bird.demoFixedCell = null;
      motionState.bird.demoFixedSheet = null;
      motionState.bird.preenActive = false;
      motionState.bird.preenElapsed = 0;
    }
    rollGoldenBird();
    if (motionState && motionState.fish) {
      motionState.fish.active = false;
      motionState.fish.demoFrozen = false;
      motionState.fish.isGolden = false;
      motionState.fish.droplets = [];
      motionState.ripples = [];
    }
    ensureMotionLoop();
  }

  /** 飛来軌道上の正規化位置・スケールと接線ピッチ角（±0.16 rad クランプ）を算出 */
  function computeFlightInPose(startX, startY, ft, rect) {
    const t = clamp01(ft);
    const e = easeInOutCubic(t);
    const x = lerp(startX, 0.255, e) + Math.sin(t * Math.PI) * 0.06;
    const y = lerp(startY, 0.964, e) - Math.sin(t * Math.PI) * 0.04;
    const scale = lerp(0.38, 1.0, e);

    const eps = 0.005;
    const t0 = Math.max(0, t - eps);
    const t1 = Math.min(1, t + eps);
    const e0 = easeInOutCubic(t0);
    const e1 = easeInOutCubic(t1);
    const x0 = lerp(startX, 0.255, e0) + Math.sin(t0 * Math.PI) * 0.06;
    const y0 = lerp(startY, 0.964, e0) - Math.sin(t0 * Math.PI) * 0.04;
    const x1 = lerp(startX, 0.255, e1) + Math.sin(t1 * Math.PI) * 0.06;
    const y1 = lerp(startY, 0.964, e1) - Math.sin(t1 * Math.PI) * 0.04;
    const vx = (x1 - x0) * (rect ? rect.drawW : 1920);
    const vy = (y1 - y0) * (rect ? rect.drawH : 1080);
    const rawPitch = Math.atan2(vy, Math.abs(vx) + (rect ? rect.drawW * 0.08 : 140)) * 0.28;
    const pitch = Math.max(-0.16, Math.min(0.16, rawPitch));
    return { x, y, scale, pitch };
  }

  /** 飛び立ち軌道上の正規化位置・スケールと接線ピッチ角（±0.16 rad クランプ）を算出 */
  function computeFlightOutPose(startX, startY, ft, rect) {
    const t = clamp01(ft);
    const e = easeInOutCubic(t);
    const x = lerp(startX, 0.58, e);
    const y = lerp(startY, 0.12, e) - Math.sin(t * Math.PI) * 0.04;
    const scale = lerp(0.95, 0.32, e);

    const eps = 0.005;
    const t0 = Math.max(0, t - eps);
    const t1 = Math.min(1, t + eps);
    const e0 = easeInOutCubic(t0);
    const e1 = easeInOutCubic(t1);
    const x0 = lerp(startX, 0.58, e0);
    const y0 = lerp(startY, 0.12, e0) - Math.sin(t0 * Math.PI) * 0.04;
    const x1 = lerp(startX, 0.58, e1);
    const y1 = lerp(startY, 0.12, e1) - Math.sin(t1 * Math.PI) * 0.04;
    const vx = (x1 - x0) * (rect ? rect.drawW : 1920);
    const vy = (y1 - y0) * (rect ? rect.drawH : 1080);
    const rawPitch = Math.atan2(vy, Math.abs(vx) + (rect ? rect.drawW * 0.08 : 140)) * 0.28;
    const pitch = Math.max(-0.16, Math.min(0.16, rawPitch));
    return { x, y, scale, pitch };
  }

  /**
   * 留まり小鳥24コマ化：
   * 穏やかな朝のさえずり（控えめ開口 [0,2]/[1,2]＋喉膨らみ [2,1]、最小85msホールド）・
   * 3段階まばたき・ゆったり4段階首傾げ・微細アイドルの現在セルを決定（ブレゼロ）。
   */
  function resolvePerchedBirdCell(b) {
    if (b.demoFixedCell) return b.demoFixedCell;

    // 1. 穏やかな朝のさえずり同期（大きく開く [2,2]/[3,2] は使わず、控えめで上品な [2,1]/[0,2]/[1,2] のみ）
    if (b.singTimer > 0 && Array.isArray(b.singSyllables) && b.singSyllables.length > 0) {
      const elapsed = b.singElapsed || 0;
      let desired = BIRD_PERCH_IDLE;
      for (let i = 0; i < b.singSyllables.length; i++) {
        const s = b.singSyllables[i];
        if (elapsed >= s.t && elapsed <= s.t + s.d) {
          const u = clamp01((elapsed - s.t) / Math.max(0.01, s.d));
          const gain = s.g || 0.9;
          const openAmt = Math.sin(u * Math.PI) * clamp01(gain * 1.05);
          if (openAmt >= 0.72 && gain >= 0.88) {
            desired = BIRD_PERCH_SING_55; // [1,2] 強いアクセント音節の頂点のみ穏やかに開口
          } else if (openAmt >= 0.34) {
            desired = BIRD_PERCH_SING_25; // [0,2] 柔らかな基本さえずり開口
          } else if (openAmt >= 0.08) {
            desired = BIRD_PERCH_INHALE;  // [2,1] 音節の立ち上がり・余韻で喉元がふわりと膨らむ
          }
          break;
        }
      }
      // 最小85msのホールドでくちばしの細かなパタつきを抑え、落ち着いた朝の所作に整える
      if (
        b.singDisplayCell &&
        b.singDisplayHold > 0 &&
        (b.singDisplayCell[0] !== desired[0] || b.singDisplayCell[1] !== desired[1])
      ) {
        return b.singDisplayCell;
      }
      if (!b.singDisplayCell || b.singDisplayCell[0] !== desired[0] || b.singDisplayCell[1] !== desired[1]) {
        b.singDisplayCell = desired;
        b.singDisplayHold = 0.085;
      }
      return desired;
    }

    // 2. 滑らかな3段階まばたき: [0,1](0.045s) -> [1,1](0.095s) -> [0,1](0.045s)
    if (b.blinkTimer > 0) {
      const el = b.blinkElapsed || 0;
      if (el < 0.045) return BIRD_PERCH_BLINK_HALF;
      if (el < 0.140) return BIRD_PERCH_BLINK_FULL;
      return BIRD_PERCH_BLINK_HALF;
    }

    // 3. ゆったりした4段階首傾げ: [0,0]->[1,0]->[2,0]->[3,0] (0.12s/step) -> 保持 -> [2,0]->[1,0]->[0,0]
    if (b.lookTimer > 0) {
      const el = b.lookElapsed || 0;
      const rem = b.lookTimer;
      if (el < 0.12) return BIRD_PERCH_LOOK_33;
      if (el < 0.24) return BIRD_PERCH_LOOK_66;
      if (rem > 0.24) return BIRD_PERCH_LOOK_100;
      if (rem > 0.12) return BIRD_PERCH_LOOK_66;
      return BIRD_PERCH_LOOK_33;
    }

    // 4. さりげない生命感（胸の膨らみ [2,1] または注意深い前傾 [3,1]）
    if (b.idleLifeTimer > 0 && b.idleLifeCell) {
      return b.idleLifeCell;
    }

    return BIRD_PERCH_IDLE;
  }

  /**
   * 実シルエット抽出＋油絵ドライブラシ変調＋太陽光学投影＋木枠クリップ＆multiply合成による
   * 本格的な油彩小鳥のキャストシャドウ＆両足接地AOを描画する（デジタル楕円完全廃止）。
   */
  function drawPainterlyBirdShadow(ctx, sheetImg, cell, px, py, drawSize, p, sun, rect, opts = {}) {
    if (!sheetImg || !sheetImg.complete || !sheetImg.naturalWidth || !ensureBirdShadowWork()) return;
    const approachAlpha = opts.approachAlpha == null ? 1.0 : clamp01(opts.approachAlpha);
    const contactAoAlpha = opts.contactAoAlpha == null ? 1.0 : clamp01(opts.contactAoAlpha);
    if (approachAlpha <= 0.01 && contactAoAlpha <= 0.01) return;

    const [col, row] = cell;
    const cellW = Math.round(sheetImg.naturalWidth / BIRD_SHEET_COLS);
    const cellH = Math.round(sheetImg.naturalHeight / BIRD_SHEET_ROWS);
    const sx = col * cellW;
    const sy = row * cellH;
    const facing = opts.facing == null ? 1 : opts.facing;
    const anchorY = opts.anchorY == null ? 0.915 : opts.anchorY;
    const rotation = opts.rotation == null ? 0.075 : opts.rotation;

    // 時間帯に調和する深みのある油彩シャドウ顔料（夜明け前：深藍 → 朝焼け：深プラムアンバー → 黄金〜朝：深焼アンバー）
    const pClamped = clamp01(p);
    let sr, sg, sb;
    if (pClamped <= 0.36) {
      const u = pClamped / 0.36;
      sr = Math.round(lerp(14, 26, u));
      sg = Math.round(lerp(16, 13, u));
      sb = Math.round(lerp(30, 14, u));
    } else if (pClamped <= 0.72) {
      const u = (pClamped - 0.36) / 0.36;
      sr = Math.round(lerp(26, 16, u));
      sg = Math.round(lerp(13, 9, u));
      sb = Math.round(lerp(14, 4, u));
    } else {
      const u = (pClamped - 0.72) / 0.28;
      sr = Math.round(lerp(16, 18, u));
      sg = Math.round(lerp(9, 11, u));
      sb = Math.round(lerp(4, 7, u));
    }

    // 1. 再利用オフスクリーン (256x256) へ現在セルの実シルエットを抽出し、油絵ドライブラシ目で変調
    const W = BIRD_SHADOW_WORK_SIZE;
    birdShadowWorkCtx.globalCompositeOperation = "source-over";
    birdShadowWorkCtx.clearRect(0, 0, W, W);
    birdShadowWorkCtx.drawImage(sheetImg, sx, sy, cellW, cellH, 0, 0, W, W);
    birdShadowWorkCtx.globalCompositeOperation = "source-in";
    birdShadowWorkCtx.fillStyle = `rgb(${sr}, ${sg}, ${sb})`;
    birdShadowWorkCtx.fillRect(0, 0, W, W);
    const brushTex = getShadowBrushCanvas();
    if (brushTex) {
      birdShadowWorkCtx.globalCompositeOperation = "destination-in";
      birdShadowWorkCtx.drawImage(brushTex, 0, 0, W, W);
    }
    birdShadowWorkCtx.globalCompositeOperation = "source-over";

    // 2. 太陽光学投影：陽の当たる木枠上面 (y=0.942..0.978) へ頭・丸い胴体・尾羽の輪郭を左下へ斜投影
    const sillTopY = rect.drawY + rect.drawH * 0.940;
    const sillY = rect.drawY + rect.drawH * 0.964;
    const heightPx = Math.max(0, sillY - py);
    const sunX = (sun && Number.isFinite(sun.sunX)) ? sun.sunX : (rect.drawX + rect.drawW * 0.494);
    const elevDeg = (sun && Number.isFinite(sun.elevDeg)) ? sun.elevDeg : 10.0;
    const elevNorm = clamp01((elevDeg - 0.6) / 20.5);
    const dirX = (px - sunX) / Math.max(1, rect.drawW); // 小鳥は太陽の左なので負値 (-0.24)
    const shearX = (-dirX) * lerp(2.80, 1.85, elevNorm); // 木枠上面に沿って左下へ優雅に斜投影
    const heightSpread = 1.0 + (heightPx / Math.max(1, drawSize)) * 0.22;
    // 頭〜胴体〜尾羽の全シルエットが陽の当たる木枠上面 (y=0.945..0.978) に収まる圧縮比
    const shadowScaleY = lerp(0.105, 0.082, elevNorm) * heightSpread;

    // 降下中は高度に応じて影の投影点を太陽と反対側（左下）へずらし、木枠上面上へ落とす
    const projX = px + dirX * heightPx * 1.15;
    const projY = Math.max(py, sillY) - drawSize * 0.018;
    const baseAlpha = Math.min(0.68, lerp(0.52, 0.66, clamp01(pClamped / 0.80)) * lerp(0.92, 1.05, elevNorm)) * approachAlpha;

    ctx.save();
    // 木枠上面上端 (y=0.940) より上（湖面側）へ影が絶対に浮かないよう厳密クリップ
    ctx.beginPath();
    ctx.rect(rect.drawX, sillTopY, rect.drawW, Math.max(1, rect.drawY + rect.drawH - sillTopY + 12));
    ctx.clip();
    // 透過 motionCanvas 上から下の <img> 木枠へ自然な油絵顔料影を重ねるため source-over を使用
    ctx.globalCompositeOperation = "source-over";

    const dx = -drawSize * 0.5;
    const dy = -drawSize * anchorY;

    // 2a. 外周の柔らかな油絵ドライブラシ半影パス（ガウスぼかし不使用・木目方向へわずかにずらした筆致）
    if (baseAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = baseAlpha * 0.36;
      ctx.translate(projX - drawSize * 0.014 * heightSpread, projY + drawSize * 0.003 * heightSpread);
      ctx.transform(1.03, 0, shearX * 1.06, -shadowScaleY * 1.08, 0, 0);
      if (facing < 0) ctx.scale(-1, 1);
      if (rotation) ctx.rotate(rotation);
      ctx.drawImage(birdShadowWorkCanvas, 0, 0, W, W, dx, dy, drawSize, drawSize);
      ctx.restore();

      // 2b. コア実シルエット投影パス（ドライブラシ目で木目を透かしつつ鳥の輪郭が明瞭に読める油彩影）
      ctx.save();
      ctx.globalAlpha = baseAlpha * 0.84;
      ctx.translate(projX, projY);
      ctx.transform(1, 0, shearX, -shadowScaleY, 0, 0);
      if (facing < 0) ctx.scale(-1, 1);
      if (rotation) ctx.rotate(rotation);
      ctx.drawImage(birdShadowWorkCanvas, 0, 0, W, W, dx, dy, drawSize, drawSize);
      ctx.restore();
    }

    // 3. 両足の爪先直下に宿る繊細な油絵タッチ接地AO（2xクローズアップ実測爪座標へ精密整合）
    const aoDab = getContactAoDabCanvas();
    if (aoDab && contactAoAlpha > 0.01) {
      const aoAlpha = lerp(0.56, 0.74, elevNorm) * contactAoAlpha;
      const dabW1 = drawSize * 0.120;
      const dabH1 = drawSize * 0.032;
      const dabW2 = drawSize * 0.130;
      const dabH2 = drawSize * 0.030;

      ctx.globalAlpha = aoAlpha;
      // 後ろ足（左爪）直下: px + facing * 0.018 * drawSize, py - 0.004 * drawSize
      ctx.drawImage(
        aoDab,
        px + facing * drawSize * 0.018 - dabW1 * 0.5,
        py - drawSize * 0.004 - dabH1 * 0.5,
        dabW1,
        dabH1
      );
      // 前足（右爪）直下: px + facing * 0.118 * drawSize, py - 0.004 * drawSize
      ctx.drawImage(
        aoDab,
        px + facing * drawSize * 0.118 - dabW2 * 0.5,
        py - drawSize * 0.004 - dabH2 * 0.5,
        dabW2,
        dabH2
      );
    }

    ctx.restore();
  }

  /**
   * 厚塗り油彩小鳥スプライトシート（4x3 各384x384）の指定セルを1コマそのまま描画する。
   * 着地遷移時は anchorY・rotation を連続補間してワープゼロを実現し、留まり時は足先ピボットの微細呼吸を適用する。
   */
  function drawBirdSpriteCell(ctx, sheetImg, cell, px, py, drawSize, p, opts = {}) {
    const cacheSlot = opts.cacheSlot || "perched";
    const tinted = getTintedBirdSheet(sheetImg, p, cacheSlot);
    if (!tinted) return;
    const [col, row] = cell;
    const cellW = tinted.width ? Math.round(tinted.width / BIRD_SHEET_COLS) : BIRD_CELL_SIZE;
    const cellH = tinted.height ? Math.round(tinted.height / BIRD_SHEET_ROWS) : BIRD_CELL_SIZE;
    const sx = col * cellW;
    const sy = row * cellH;
    const footAnchor = Boolean(opts.footAnchor);
    const anchorY = opts.anchorY != null ? opts.anchorY : (footAnchor ? 0.915 : 0.5);
    const rotation = opts.rotation != null ? opts.rotation : (footAnchor ? 0.075 : 0);
    const scaleY = opts.scaleY != null ? opts.scaleY : 1.0;
    const facing = opts.facing == null ? 1 : opts.facing;

    ctx.save();
    ctx.translate(px, py);
    if (facing < 0 || scaleY !== 1.0) {
      ctx.scale(facing < 0 ? -1 : 1, scaleY);
    }
    if (rotation) ctx.rotate(rotation);

    const dx = -drawSize * 0.5;
    const dy = -drawSize * anchorY;
    ctx.drawImage(tinted, sx, sy, cellW, cellH, dx, dy, drawSize, drawSize);
    ctx.restore();
  }

  /**
   * 希少・24K金箔小鳥用の湖面反射と同系統の上品な朝陽シマー（漫画的な星・キラキラ不使用）。
   * 胸元〜翼の朝陽が当たる面へ柔らかな白金ハローと極繊細な水平グリッター筋を screen 合成で添える。
   */
  function drawGoldenBirdShimmer(ctx, px, py, drawSize, p, sun, tSec, scale, opts = {}) {
    const facing = opts.facing == null ? 1 : opts.facing;
    const anchorY = opts.anchorY == null ? 0.915 : opts.anchorY;
    const lively = Boolean(opts.lively);

    const sR = (sun && Number.isFinite(sun.sunR)) ? sun.sunR : 255;
    const sG = (sun && Number.isFinite(sun.sunG)) ? sun.sunG : 228;
    const sB = (sun && Number.isFinite(sun.sunB)) ? sun.sunB : 178;
    const coreR = Math.round(lerp(sR, 255, 0.65));
    const coreG = Math.round(lerp(sG, 252, 0.65));
    const coreB = Math.round(lerp(sB, 232, 0.65));

    const cx = px + facing * drawSize * 0.05;
    const cy = py - drawSize * (anchorY - 0.44);
    const pFactor = lerp(0.76, 1.0, clamp01(p / 0.55));
    const breath = 0.5 + 0.5 * Math.sin(tSec * 1.9);
    const glowA = Math.min(0.24, lerp(0.14, 0.21, breath) * (lively ? 1.16 : 1.0) * pFactor);
    const glowR = drawSize * 0.36;

    ctx.save();
    ctx.globalCompositeOperation = "screen";

    // 1. 朝陽を受ける胸元・肩まわりの柔らかな白金ゴールドハロー
    const haloGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
    haloGrad.addColorStop(0.00, `rgba(${coreR}, ${coreG}, ${coreB}, ${glowA.toFixed(3)})`);
    haloGrad.addColorStop(0.48, `rgba(${coreR}, ${coreG}, ${coreB}, ${(glowA * 0.38).toFixed(3)})`);
    haloGrad.addColorStop(1.00, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();

    // 2. 湖面グリッターと同系の極繊細な水平油彩ハイライト筋（飛翔・羽繕い・さえずり時は微かに活発）
    const speed1 = lively ? 2.6 : 1.5;
    const speed2 = lively ? 3.1 : 1.8;
    const streaks = [
      { ox: 0.06, oy: -0.06, wFrac: 0.34, hPx: 1.50, phase: tSec * speed1 + 0.4, baseA: 0.38 },
      { ox: -0.03, oy: 0.05, wFrac: 0.26, hPx: 1.25, phase: tSec * speed2 + 2.1, baseA: 0.30 },
    ];
    for (let i = 0; i < streaks.length; i++) {
      const st = streaks[i];
      const sinG = Math.sin(st.phase);
      const glint = 0.38 + 0.62 * sinG * sinG;
      const streakA = glint * st.baseA * (lively ? 1.18 : 1.0) * pFactor;
      if (streakA <= 0.02) continue;
      const sx = cx + facing * drawSize * st.ox;
      const sy = cy + drawSize * st.oy;
      const halfW = drawSize * st.wFrac * 0.5;
      const streakH = Math.max(1.1, st.hPx * scale);
      const sg = ctx.createLinearGradient(sx - halfW, sy, sx + halfW, sy);
      sg.addColorStop(0.0, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
      sg.addColorStop(0.5, `rgba(${coreR}, ${coreG}, ${coreB}, ${streakA.toFixed(3)})`);
      sg.addColorStop(1.0, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
      ctx.fillStyle = sg;
      ctx.fillRect(sx - halfW, sy - streakH * 0.5, halfW * 2, streakH);
    }

    ctx.restore();
  }

  function initMotionCanvas(canvas, imgs) {
    if (!canvas || typeof canvas.getContext !== "function") return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;

    const waterCache = document.createElement("canvas");
    const waterCtx = typeof waterCache.getContext === "function" ? waterCache.getContext("2d", { willReadFrequently: true }) : null;
    // 4枚の2752x1536背景をキャンバス解像度へ事前1:1スケール保持（rebuildWaterCache 毎の再縮小を完全排除）
    const bgScaledCanvases = [0, 1, 2, 3].map(() => document.createElement("canvas"));
    const bgScaledCtxs = bgScaledCanvases.map((c) => (typeof c.getContext === "function" ? c.getContext("2d") : null));
    const bgScaledReady = [false, false, false, false];
    let waterPixelData = null;
    let waterPixelDirty = true;
    let waterPixelTopY = 0;
    let waterPixelH = 0;
    let cachedProgress = -1;
    let cachedW = 0;
    let cachedH = 0;
    let lastWaterRebuildTs = -1000;
    let lastRayRebuildTs = -1000;

    // 波紋描画用の再利用オフスクリーンパッチ（Canvas2D数千回呼出→ImageData1回合成へ高速化）
    const ripplePatchCanvas = document.createElement("canvas");
    const ripplePatchCtx = typeof ripplePatchCanvas.getContext === "function" ? ripplePatchCanvas.getContext("2d") : null;
    let ripplePatchImgData = null;

    // 2.5D 深度オクルージョン＆動的ボリュメトリック光芒オフスクリーン群（256x144高精細）
    const RAY_W = 256;
    const RAY_H = 144;
    const occluderCanvas = document.createElement("canvas");
    const occluderCtx = typeof occluderCanvas.getContext === "function" ? occluderCanvas.getContext("2d") : null;
    const skyFgCanvas = document.createElement("canvas");
    const skyFgCtx = typeof skyFgCanvas.getContext === "function" ? skyFgCanvas.getContext("2d") : null;
    const rayOccTmpCanvas = document.createElement("canvas");
    rayOccTmpCanvas.width = RAY_W;
    rayOccTmpCanvas.height = RAY_H;
    const rayOccTmpCtx = typeof rayOccTmpCanvas.getContext === "function"
      ? rayOccTmpCanvas.getContext("2d", { willReadFrequently: true })
      : null;
    const godRayCanvas = document.createElement("canvas");
    godRayCanvas.width = RAY_W;
    godRayCanvas.height = RAY_H;
    const godRayCtx = typeof godRayCanvas.getContext === "function" ? godRayCanvas.getContext("2d") : null;
    const godRayImgData = godRayCtx ? godRayCtx.createImageData(RAY_W, RAY_H) : null;
    const rayOccData = new Float32Array(RAY_W * RAY_H);
    const rayRimData = new Float32Array(RAY_W * RAY_H);
    let occluderReady = false;
    let cachedRayProgress = -1;

    // 山並み＋厚塗り雲の深度オクルージョンマスク（1376x768 RGBA: R=山, G=雲厚τ, B=雲縁, A=総合遮蔽）
    const occluderImg = loadOffscreenImg("/assets/dawn-sky-occluder.png", () => {
      occluderReady = false;
      cachedProgress = -1;
      cachedRayProgress = -1;
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });

    // 厚塗り油彩小鳥・飛翔＆着地12コマ透過スプライトシート（1536x1152, 4x3）
    const birdFlightSheetImg = loadOffscreenImg("/assets/dawn-bird-flight-sheet.png", () => {
      birdTintCache.flight.key = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });

    // 厚塗り油彩小鳥・留まり＆さえずり12コマ透過スプライトシート（1536x1152, 4x3）
    const birdPerchedSheetImg = loadOffscreenImg("/assets/dawn-bird-perched-sheet.png", () => {
      birdTintCache.perched.key = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });

    // 厚塗り油彩小鳥・羽繕い＆もふもふ羽震わせ12コマ透過スプライトシート（1536x1152, 4x3）
    const birdPreenSheetImg = loadOffscreenImg("/assets/dawn-bird-preen-sheet.png", () => {
      birdTintCache.preen.key = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });

    // 油彩魚3コマ透過スプライトシート（1152x384, 1行x3列, 各384x384）
    const fishSheetImg = loadOffscreenImg("/assets/dawn-fish-sheet.png", () => {
      tintedFishSheetKey = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });

    // 希少・24K金箔油彩魚3コマ透過スプライトシート（1152x384, 1行x3列, 各384x384）
    const goldFishSheetImg = loadOffscreenImg("/assets/dawn-fish-gold-sheet.png", () => {
      tintedGoldFishSheetKey = "";
      if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    });

    function resize() {
      const boxW = (canvas.parentElement && canvas.parentElement.clientWidth) || window.innerWidth || 1280;
      const boxH = (canvas.parentElement && canvas.parentElement.clientHeight) || window.innerHeight || 720;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const rawW = Math.max(640, Math.round(boxW * dpr));
      const rawH = Math.max(360, Math.round(boxH * dpr));
      const capScale = rawW > 1920 ? (1920 / rawW) : 1;
      const w = Math.max(640, Math.round(rawW * capScale));
      const h = Math.max(360, Math.round(rawH * capScale));
      canvas.width = w;
      canvas.height = h;
      waterCache.width = w;
      waterCache.height = h;
      for (let i = 0; i < bgScaledCanvases.length; i++) {
        bgScaledCanvases[i].width = w;
        bgScaledCanvases[i].height = h;
        bgScaledReady[i] = false;
      }
      occluderCanvas.width = w;
      occluderCanvas.height = h;
      skyFgCanvas.width = w;
      skyFgCanvas.height = h;
      waterPixelData = null;
      waterPixelDirty = true;
      waterPixelTopY = 0;
      waterPixelH = 0;
      occluderReady = false;
      cachedProgress = -1;
      cachedRayProgress = -1;
      lastWaterRebuildTs = -1000;
      lastRayRebuildTs = -1000;
      cachedW = w;
      cachedH = h;
      if (windowClosed || closeProgress > 0) {
        renderClosingRitualFrame(closeProgress);
      } else if (reducedMotion && motionState && motionState.renderStaticBirdFrame) {
        motionState.renderStaticBirdFrame();
      }
    }
    resize();
    if (typeof window.addEventListener === "function") {
      window.addEventListener("resize", resize);
    }
    imgs.forEach((im, idx) => {
      if (im && typeof im.addEventListener === "function") {
        im.addEventListener("load", () => {
          bgScaledReady[idx] = false;
          cachedProgress = -1;
        });
      }
    });

    motionState = {
      mist: Array.from({ length: 24 }, (_, i) => ({
        x: 0.34 + (i / 24) * 0.32 + (Math.random() - 0.5) * 0.02,
        y: 0.545 + (i % 6) * 0.014 + Math.random() * 0.010,
        rx: 0.055 + Math.random() * 0.065,
        ry: 0.014 + Math.random() * 0.016,
        speed: 0.000028 + Math.random() * 0.000024,
        phase: Math.random() * Math.PI * 2,
        density: 0.80 + Math.random() * 0.42,
      })),
      ribbons: Array.from({ length: 6 }, (_, i) => ({
        x: 0.34 + (i / 6) * 0.32,
        y: 0.562 + (i % 3) * 0.015,
        len: 0.10 + Math.random() * 0.09,
        thick: 0.006 + Math.random() * 0.004,
        speed: 0.000038 + Math.random() * 0.000026,
        phase: Math.random() * Math.PI * 2,
      })),
      bird: {
        mode: "absent", // absent | flying_in | perched | flying_out
        isGolden: false,
        startX: 0.40,
        startY: 0.13,
        x: 0.255,
        y: 0.964,
        scale: 1.0,
        facing: 1,
        flightT: 0,
        wingElapsed: 0,
        lookTimer: 0,
        lookElapsed: 0,
        nextLookAt: 6000 + Math.random() * 5000,
        blinkTimer: 0,
        blinkElapsed: 0,
        nextBlinkAt: 4000 + Math.random() * 4000,
        idleLifeTimer: 0,
        idleLifeCell: null,
        nextIdleLifeAt: 5500 + Math.random() * 6500,
        preenActive: false,
        preenElapsed: 0,
        nextPreenAt: 10000 + Math.random() * 6000,
        singTimer: 0,
        singElapsed: 0,
        singKind: 0,
        singSyllables: null,
        singDisplayCell: null,
        singDisplayHold: 0,
        forceVisible: false,
        demoFrozen: false,
        demoFixedCell: null,
        demoFixedSheet: null,
      },
      fish: {
        active: false, demoFrozen: false, isGolden: false, x: 0.5, y: 0.80, dir: 1, t: 0, duration: 0.68,
        arcW: 0.030, arcH: 0.044, takeoffSplashed: false, splashed: false, droplets: [],
      },
      ripples: [],
      nextFishAt: 6500 + Math.random() * 8000,
    };

    // 初回セッションの希少24K金箔小鳥を抽選（事前指定があればそれを尊重）
    if (typeof pendingGoldenBird === "boolean") {
      motionState.bird.isGolden = pendingGoldenBird;
      if (pendingGoldenBird) ensureGoldenBirdSheetsLoaded();
    } else {
      rollGoldenBird();
    }

    /** 24K金箔小鳥当選かつ読込完了時のみ金シートを選択、読込中は通常シートへシームレスフォールバック */
    function resolveBirdSheetAndSlot(kind, isGolden) {
      if (kind === "flight") {
        if (isGolden && goldBirdFlightSheetImg && goldBirdFlightSheetImg.complete && goldBirdFlightSheetImg.naturalWidth > 0) {
          return { sheet: goldBirdFlightSheetImg, slot: "flightGold" };
        }
        return { sheet: birdFlightSheetImg, slot: "flight" };
      }
      if (kind === "preen") {
        if (isGolden && goldBirdPreenSheetImg && goldBirdPreenSheetImg.complete && goldBirdPreenSheetImg.naturalWidth > 0) {
          return { sheet: goldBirdPreenSheetImg, slot: "preenGold" };
        }
        return { sheet: birdPreenSheetImg, slot: "preen" };
      }
      if (isGolden && goldBirdPerchedSheetImg && goldBirdPerchedSheetImg.complete && goldBirdPerchedSheetImg.naturalWidth > 0) {
        return { sheet: goldBirdPerchedSheetImg, slot: "perchedGold" };
      }
      return { sheet: birdPerchedSheetImg, slot: "perched" };
    }

    /** 深度オクルージョン画像をリサイズ済みオフスクリーン＆192x112光芒遮蔽配列へ1回だけ展開キャッシュ */
    function ensureOccluderCache(w, h, rect, waterBounds) {
      if (occluderReady) return true;
      if (!occluderCtx || !occluderImg || !occluderImg.complete || !occluderImg.naturalWidth) return false;

      occluderCtx.clearRect(0, 0, w, h);
      occluderCtx.drawImage(occluderImg, rect.drawX, rect.drawY, rect.drawW, rect.drawH);

      if (rayOccTmpCtx) {
        const skyH = Math.max(1, waterBounds.waterTop - waterBounds.winTop);
        rayOccTmpCtx.clearRect(0, 0, RAY_W, RAY_H);
        rayOccTmpCtx.drawImage(
          occluderCanvas,
          waterBounds.winLeft, waterBounds.winTop, waterBounds.winW, skyH,
          0, 0, RAY_W, RAY_H
        );
        try {
          const data = rayOccTmpCtx.getImageData(0, 0, RAY_W, RAY_H).data;
          for (let i = 0, pIdx = 0; i < RAY_W * RAY_H; i++, pIdx += 4) {
            const mtn = data[pIdx] / 255;
            const tau = (data[pIdx + 1] / 255) * 0.86;
            rayOccData[i] = mtn > tau ? mtn : tau;
            rayRimData[i] = data[pIdx + 2] / 255;
          }
        } catch {
          rayOccData.fill(0);
          rayRimData.fill(0);
        }
      }

      occluderReady = true;
      return true;
    }

    /**
     * 幾何光学：太陽座標 (sunX, sunY) 連動の Screen-Space ボリュメトリック光芒＆雲縁シルバーライニング
     * 進行度 p が 0.003 以上変化した時のみ 192x112 バッファを再計算キャッシュ（定常フレーム CPU 負荷 0.00ms）。
     */
    function rebuildGodRays(p, rect, waterBounds, sun) {
      if (!godRayCtx || !godRayImgData) return false;
      if (!occluderReady || sun.sunVis <= 0.02) {
        godRayCtx.clearRect(0, 0, RAY_W, RAY_H);
        cachedRayProgress = p;
        return false;
      }

      const skyH = Math.max(1, waterBounds.waterTop - waterBounds.winTop);
      const sunGx = ((sun.sunX - waterBounds.winLeft) / Math.max(1, waterBounds.winW)) * RAY_W;
      const sunGy = ((sun.sunY - waterBounds.winTop) / skyH) * RAY_H;

      // 朝焼け〜黄金で最も情感豊かに、高空では澄んだ軽やかな薄明光線へ
      const rayStrength = lerp(0.32, 0.56, clamp01(p / 0.55)) * lerp(1.0, 0.78, clamp01((p - 0.65) / 0.35));
      const out = godRayImgData.data;
      const SAMPLES = 22;
      const invSamples = 1 / SAMPLES;
      const invRayW = 1 / RAY_W;
      const invRayH = 1 / RAY_H;
      const sR = sun.sunR;
      const sG = sun.sunG;
      const sB = sun.sunB;
      const silverR = Math.round(lerp(sR, 255, 0.48));
      const silverG = Math.round(lerp(sG, 255, 0.48));
      const silverB = Math.round(lerp(sB, 255, 0.42));

      for (let gy = 0; gy < RAY_H; gy++) {
        const rowOff = gy * RAY_W;
        const dy = sunGy - gy;
        const dyNorm = dy * invRayH;
        const stepY = dy * invSamples;
        const uY = (gy + 0.5) * invRayH;
        const edgeT = uY < 0.12 ? (uY / 0.12) : 1.0;
        const smoothT = edgeT * edgeT * (3.0 - 2.0 * edgeT);

        for (let gx = 0; gx < RAY_W; gx++) {
          const idx = rowOff + gx;
          const pIdx = idx * 4;
          const uX = (gx + 0.5) * invRayW;
          const edgeL = uX < 0.18 ? (uX / 0.18) : 1.0;
          const edgeR = uX > 0.82 ? ((1.0 - uX) / 0.18) : 1.0;
          const edgeMask = (edgeL * edgeL * (3.0 - 2.0 * edgeL)) * (edgeR * edgeR * (3.0 - 2.0 * edgeR)) * smoothT;
          if (edgeMask <= 0.004) {
            out[pIdx + 3] = 0;
            continue;
          }

          const dx = sunGx - gx;
          const dxNorm = dx * invRayW;
          const distSq = dxNorm * dxNorm + dyNorm * dyNorm;
          const dist = Math.sqrt(distSq);
          const miePhase = 1.0 / (1.0 + distSq * 7.8);

          // 太陽へ向かう 22 ステップの放射レイマーチ（強めの遮蔽評価＋非線形コントラストで光の筋を立体化）
          const stepX = dx * invSamples;
          let sx = gx;
          let sy = gy;
          let weight = 1.0;
          let illum = 0.0;
          for (let s = 0; s < SAMPLES; s++) {
            sx += stepX;
            sy += stepY;
            const ix = sx < 0 ? 0 : (sx >= RAY_W ? RAY_W - 1 : (sx | 0));
            const iy = sy < 0 ? 0 : (sy >= RAY_H ? RAY_H - 1 : (sy | 0));
            const rawOcc = rayOccData[iy * RAY_W + ix];
            const occStrong = rawOcc * 1.18 > 1.0 ? 1.0 : rawOcc * 1.18;
            illum += (1.0 - occStrong) * weight;
            weight *= 0.91;
          }

          const accum = clamp01(illum / 9.6);
          const rayVal = Math.min(0.28, Math.pow(accum, 1.55) * miePhase * sun.sunVis * rayStrength);

          // 雲の薄い縁（Bチャンネル）の前方散乱シルバーライニング：太陽直近 (dist < 0.09) を滑らかにフェードして歪み・モヤを根絶
          const rim = rayRimData[idx];
          let silver = 0;
          if (rim > 0.02) {
            const nearT = clamp01((dist - 0.05) / 0.09);
            const nearFade = nearT * nearT * (3.0 - 2.0 * nearT);
            silver = rim * Math.exp(-dist * 3.2) * nearFade * sun.sunVis * 0.24;
          }

          const total = (rayVal + silver) * edgeMask;
          if (total <= 0.004) {
            out[pIdx] = 0;
            out[pIdx + 1] = 0;
            out[pIdx + 2] = 0;
            out[pIdx + 3] = 0;
            continue;
          }

          const mixS = (silver * edgeMask) / Math.max(1e-4, total);
          const alpha = total > 0.88 ? 0.88 : total;
          out[pIdx] = Math.round(sR + (silverR - sR) * mixS);
          out[pIdx + 1] = Math.round(sG + (silverG - sG) * mixS);
          out[pIdx + 2] = Math.round(sB + (silverB - sB) * mixS);
          out[pIdx + 3] = Math.round(alpha * 255);
        }
      }

      godRayCtx.putImageData(godRayImgData, 0, 0);
      cachedRayProgress = p;
      return true;
    }

    /** 2752x1536背景をキャンバス解像度へ1回だけ事前縮小キャッシュし、rebuildWaterCache を 1:1 高速コピー化 */
    function getScaledBgCanvas(idx, w, h, rect) {
      const im = imgs[idx];
      if (!im || !im.complete || !im.naturalWidth) return null;
      const bCanvas = bgScaledCanvases[idx];
      const bCtx = bgScaledCtxs[idx];
      if (!bCanvas || !bCtx) return im;
      if (!bgScaledReady[idx] || bCanvas.width !== w || bCanvas.height !== h) {
        if (bCanvas.width !== w || bCanvas.height !== h) {
          bCanvas.width = w;
          bCanvas.height = h;
        }
        bCtx.clearRect(0, 0, w, h);
        bCtx.drawImage(im, rect.drawX, rect.drawY, rect.drawW, rect.drawH);
        bgScaledReady[idx] = true;
      }
      return bCanvas;
    }

    /** 波紋が存在するフレームのみ、湖面帯 (waterBounds.top..bottom) だけを遅延 getImageData 読出（タイピング時のGPU→CPUストールを完全根絶） */
    function ensureWaterPixelData(waterBounds) {
      if (!waterCtx || !waterBounds) return false;
      const w = waterCache.width;
      const topY = Math.max(0, Math.min(waterCache.height - 2, waterBounds.top | 0));
      const h = Math.max(2, Math.min(waterCache.height - topY, Math.ceil(waterBounds.height) + 2));
      if (!waterPixelDirty && waterPixelData && waterPixelTopY === topY && waterPixelH === h) {
        return true;
      }
      try {
        waterPixelData = waterCtx.getImageData(0, topY, w, h).data;
        waterPixelTopY = topY;
        waterPixelH = h;
        waterPixelDirty = false;
        return true;
      } catch {
        waterPixelData = null;
        waterPixelDirty = true;
        return false;
      }
    }

    function rebuildWaterCache(w, h, p) {
      if (!waterCtx) return false;
      const baseImg = imgs[0];
      if (!baseImg || !baseImg.complete || !baseImg.naturalWidth) return false;

      const rect = computeCoverRect(baseImg.naturalWidth, baseImg.naturalHeight, w, h);
      const scale = w / 1100;
      const waterBounds = buildWindowLakeGeometry(rect, w, scale);
      const sun = computeSunOptics(p, rect);

      waterCtx.clearRect(0, 0, w, h);
      waterCtx.globalAlpha = 1;
      const bg0 = getScaledBgCanvas(0, w, h, rect);
      if (bg0) {
        waterCtx.drawImage(bg0, 0, 0);
      }

      const alphas = [
        Math.max(0, Math.min(1, p / 0.36)),
        Math.max(0, Math.min(1, (p - 0.30) / 0.38)),
        Math.max(0, Math.min(1, (p - 0.66) / 0.34)),
      ];
      for (let i = 0; i < 3; i++) {
        if (alphas[i] > 0.005) {
          const bgN = getScaledBgCanvas(i + 1, w, h, rect);
          if (bgN) {
            waterCtx.globalAlpha = alphas[i];
            waterCtx.drawImage(bgN, 0, 0);
          }
        }
      }
      waterCtx.globalAlpha = 1;

      // 1. 太陽の手前に来る「実油彩の山並み＆厚塗り雲前景レイヤー」を空開口矩形のみへ限定生成（画素処理80%削減）
      if (ensureOccluderCache(w, h, rect, waterBounds) && skyFgCtx) {
        const fgX = Math.max(0, Math.floor(waterBounds.winLeft));
        const fgY = Math.max(0, Math.floor(waterBounds.winTop));
        const fgW = Math.min(w - fgX, Math.ceil(waterBounds.winW) + 2);
        const fgH = Math.min(h - fgY, Math.max(1, Math.ceil(waterBounds.waterTop - waterBounds.winTop) + 2));
        if (fgW > 0 && fgH > 0) {
          skyFgCtx.globalCompositeOperation = "source-over";
          skyFgCtx.clearRect(fgX, fgY, fgW, fgH);
          skyFgCtx.drawImage(waterCache, fgX, fgY, fgW, fgH, fgX, fgY, fgW, fgH);
          skyFgCtx.globalCompositeOperation = "destination-in";
          skyFgCtx.drawImage(occluderCanvas, fgX, fgY, fgW, fgH, fgX, fgY, fgW, fgH);
          skyFgCtx.globalCompositeOperation = "source-over";
        }
      }

      // 2. 海洋光学：Cox-Munk 鏡面反射＋フレネル反射＋高高度の澄んだ白金＆朝空ブルー拡散反射を waterCache へ焼き込み
      //    （毎フレーム CPU 負荷 0.00ms、かつ湖面波打ち＆3D屈折波紋と100%連動して折れ曲がる）
      if (sun.sunVis > 0.02) {
        const elevNorm = clamp01((sun.elevDeg - 0.6) / 20.5);
        const highSunT = clamp01((p - 0.58) / 0.42);
        const cosTheta = Math.sin(Math.max(1.0, sun.elevDeg) * Math.PI / 180);
        const fresnel = 0.02 + 0.98 * Math.pow(1.0 - cosTheta, 5);

        const specYNorm = lerp(0.64, 0.79, elevNorm);
        const specX = sun.sunX;
        const specY = rect.drawY + rect.drawH * specYNorm;
        const specW = rect.drawW * lerp(0.030, 0.082, elevNorm);
        const specH = rect.drawH * lerp(0.105, 0.225, elevNorm);
        const baseGlitterAlpha = sun.sunVis * lerp(0.40, 0.28, elevNorm) * (0.68 + 0.32 * fresnel);

        // 高高度 (p=0.58..1.00) では紅金から澄んだ朝の白金 (255, 250, 236) へ自然に移行
        const glitR = Math.round(lerp(sun.sunR, 255, highSunT * 0.72));
        const glitG = Math.round(lerp(sun.sunG, 250, highSunT * 0.72));
        const glitB = Math.round(lerp(sun.sunB, 236, highSunT * 0.72));

        waterCtx.save();
        clipLakeHexPolygon(waterCtx, waterBounds, waterBounds.waterTop);

        // 2a. 高高度の晴れ渡る朝空ブルー拡散反射（湖面手前〜両脇へ穏やかに重ねて赤みを澄ませる）
        if (highSunT > 0.02) {
          waterCtx.globalCompositeOperation = "source-over";
          const blueGrad = waterCtx.createLinearGradient(0, waterBounds.waterTop, 0, waterBounds.waterBottom);
          blueGrad.addColorStop(0.00, `rgba(162, 198, 232, ${(0.05 * highSunT).toFixed(3)})`);
          blueGrad.addColorStop(0.55, `rgba(162, 198, 232, ${(0.12 * highSunT).toFixed(3)})`);
          blueGrad.addColorStop(1.00, `rgba(162, 198, 232, ${(0.14 * highSunT).toFixed(3)})`);
          waterCtx.fillStyle = blueGrad;
          waterCtx.fillRect(waterBounds.left, waterBounds.waterTop, waterBounds.right - waterBounds.left, waterBounds.waterHeight);
        }

        waterCtx.globalCompositeOperation = "screen";

        // 2b. Cox-Munk 広域サン・グリッター光帯（高度上昇に伴い手前へ移動＆幅拡大・白金きらめきへ移行）
        waterCtx.save();
        waterCtx.translate(specX, specY);
        waterCtx.scale(1, specH / Math.max(1, specW));
        const plumeGrad = waterCtx.createRadialGradient(0, 0, 0, 0, 0, specW * 1.50);
        plumeGrad.addColorStop(0.00, `rgba(${glitR}, ${glitG}, ${glitB}, ${(baseGlitterAlpha * 0.94).toFixed(3)})`);
        plumeGrad.addColorStop(0.45, `rgba(${glitR}, ${glitG}, ${glitB}, ${(baseGlitterAlpha * 0.46).toFixed(3)})`);
        plumeGrad.addColorStop(1.00, `rgba(${glitR}, ${glitG}, ${glitB}, 0)`);
        waterCtx.fillStyle = plumeGrad;
        waterCtx.beginPath();
        waterCtx.arc(0, 0, specW * 1.50, 0, Math.PI * 2);
        waterCtx.fill();
        waterCtx.restore();

        // 2c. 油彩タッチに馴染む水平グリッター筋（Cox-Munk 傾斜確率分布ガウシアンに沿った繊細な水面煌めき）
        const sigmaY = lerp(0.055, 0.125, elevNorm);
        const coreR = Math.round(lerp(glitR, 255, 0.55));
        const coreG = Math.round(lerp(glitG, 252, 0.55));
        const coreB = Math.round(lerp(glitB, 240, 0.52));
        for (let i = 0; i < 16; i++) {
          const frac = (i + 0.5) / 16;
          const yNorm = lerp(0.622, 0.912, frac);
          const distY = (yNorm - specYNorm) / sigmaY;
          const prob = Math.exp(-(distY * distY));
          if (prob < 0.05) continue;
          const sy = rect.drawY + rect.drawH * yNorm;
          const perspW = specW * lerp(0.42, 1.48, frac) * (0.65 + 0.35 * prob);
          const streakH = Math.max(1.2, (1.4 + frac * 1.9) * scale);
          const streakA = baseGlitterAlpha * prob * (0.58 + highSunT * 0.14);
          const sg = waterCtx.createLinearGradient(specX - perspW, sy, specX + perspW, sy);
          sg.addColorStop(0.0, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
          sg.addColorStop(0.5, `rgba(${coreR}, ${coreG}, ${coreB}, ${streakA.toFixed(3)})`);
          sg.addColorStop(1.0, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
          waterCtx.fillStyle = sg;
          waterCtx.fillRect(specX - perspW, sy - streakH * 0.5, perspW * 2, streakH);
        }

        waterCtx.restore();
      }

      // タイピング時の同期 GPU→CPU ストールを避けるためここでは getImageData せず、波紋出現時のみ湖面帯を遅延読出する
      waterPixelDirty = true;

      cachedProgress = p;
      return true;
    }

    /** さざ波オーディオの共通波位相（3.0s / 4.3s）に同期した湖面振幅の呼吸係数（寄せ波 1.18x / 引き波 0.86x） */
    function getAudioSyncedLakeBreath() {
      if (window.DawnAudio && typeof window.DawnAudio.getWavePhase === "function") {
        const ph = window.DawnAudio.getWavePhase();
        const waveCrest = clamp01(((ph.left * 0.55 + ph.right * 0.45) + 1) * 0.5);
        return lerp(0.86, 1.18, waveCrest);
      }
      return 1.0;
    }

    function computeLakeWaveShift(y, waterTop, waterHeight, tSec, scale, breathAmp = 1.0) {
      const frac = clamp01((y - waterTop) / Math.max(1, waterHeight));
      const amp = (0.6 + frac * 3.8) * scale * breathAmp;
      const wave1 = Math.sin(frac * 34 - tSec * 2.1);
      const wave2 = Math.sin(frac * 74 + tSec * 1.45 + 1.2);
      return (wave1 * 0.68 + wave2 * 0.32) * amp;
    }

    /**
     * 油彩魚3コマ透過スプライト（1行×3列・各384×384）を水面ライン y <= waterY でクリップし、
     * 水中からの飛び出し＆頭からの突入を物理的に自然に描画する。
     */
    function drawFishSprite(ctx, fx, fy, waterY, f, rect, scale, p) {
      const persp = computeFishPerspective(f.y);
      const tinted = f.isGolden
        ? (getTintedGoldFishSheet(goldFishSheetImg, p) || getTintedFishSheet(fishSheetImg, p))
        : getTintedFishSheet(fishSheetImg, p);
      const clipTop = rect.drawY;
      const clipH = Math.max(0, waterY - clipTop);
      if (clipH <= 1) return;

      if (tinted) {
        const frameIdx = f.t < 0.34 ? 0 : (f.t < 0.68 ? 1 : 2);
        const cellW = tinted.width ? Math.round(tinted.width / 3) : FISH_CELL_SIZE;
        const cellH = tinted.height || FISH_CELL_SIZE;
        // 湖の奥行き y に応じた自然な遠近感サイズ（0.032..0.048 * drawH）
        const drawSize = rect.drawH * persp.sizeFactor;

        ctx.save();
        ctx.beginPath();
        ctx.rect(rect.drawX, clipTop, rect.drawW, clipH);
        ctx.clip();
        ctx.translate(fx, fy);
        if (f.dir < 0) ctx.scale(-1, 1);
        ctx.drawImage(
          tinted,
          frameIdx * cellW, 0, cellW, cellH,
          -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize
        );
        ctx.restore();
        return;
      }

      // スプライトシート未配置時の極控えめな油彩筆致フォールバック
      const angle = Math.atan2(-Math.cos(f.t * Math.PI) * f.arcH, f.dir * f.arcW);
      const s = scale * lerp(0.36, 0.52, persp.depthT);
      const warmMix = clamp01(p / 0.72);
      const bellyR = Math.round(lerp(202, 248, warmMix));
      const bellyG = Math.round(lerp(206, 224, warmMix));
      const bellyB = Math.round(lerp(220, 182, warmMix));

      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.drawX, clipTop, rect.drawW, clipH);
      ctx.clip();
      ctx.translate(fx, fy);
      ctx.rotate(angle);
      if (f.dir < 0) ctx.scale(1, -1);

      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(42, 56, 74, 0.72)";
      ctx.lineWidth = 3.2 * s;
      ctx.beginPath();
      ctx.moveTo(-7.8 * s, 0.6 * s);
      ctx.quadraticCurveTo(-0.4 * s, -3.4 * s, 7.6 * s, -0.2 * s);
      ctx.stroke();

      ctx.strokeStyle = `rgba(${bellyR}, ${bellyG}, ${bellyB}, 0.84)`;
      ctx.lineWidth = 2.6 * s;
      ctx.beginPath();
      ctx.moveTo(-6.2 * s, 1.0 * s);
      ctx.quadraticCurveTo(0.8 * s, 2.5 * s, 6.8 * s, 0.2 * s);
      ctx.stroke();

      ctx.strokeStyle = "rgba(68, 80, 96, 0.64)";
      ctx.lineWidth = 2.0 * s;
      ctx.beginPath();
      ctx.moveTo(-7.2 * s, 0.4 * s);
      ctx.quadraticCurveTo(-10.2 * s, -1.6 * s, -11.6 * s, -2.5 * s);
      ctx.moveTo(-7.2 * s, 0.6 * s);
      ctx.quadraticCurveTo(-10.0 * s, 1.8 * s, -11.3 * s, 2.8 * s);
      ctx.stroke();
      ctx.restore();
    }

    /**
     * 希少・金の魚用の湖面Cox-Munk光帯と同系統の油彩ゴールデンシマー（漫画的な星・キラキラ不使用）。
     * 水面ライン y <= waterY へ厳密クリップし、screen合成で淡い白金ハローと極繊細な水平グリッター筋を添える。
     */
    function drawGoldenFishShimmer(ctx, fx, fy, waterY, drawSize, f, scale, p, sun, tSec) {
      if (!f || !f.isGolden) return;
      const arcVis = Math.sin(clamp01(f.t) * Math.PI);
      if (arcVis <= 0.02) return;
      const clipTop = waterY - drawSize * 2.2;
      const clipH = Math.max(0, waterY - clipTop);
      if (clipH <= 1) return;

      const sR = (sun && Number.isFinite(sun.sunR)) ? sun.sunR : 255;
      const sG = (sun && Number.isFinite(sun.sunG)) ? sun.sunG : 228;
      const sB = (sun && Number.isFinite(sun.sunB)) ? sun.sunB : 178;
      const coreR = Math.round(lerp(sR, 255, 0.65));
      const coreG = Math.round(lerp(sG, 252, 0.65));
      const coreB = Math.round(lerp(sB, 232, 0.65));

      ctx.save();
      ctx.beginPath();
      ctx.rect(fx - drawSize * 1.6, clipTop, drawSize * 3.2, clipH);
      ctx.clip();
      ctx.globalCompositeOperation = "screen";

      // 1. 朝陽を受ける背〜体側まわりの淡い白金ゴールドハロー
      const haloR = drawSize * 0.70;
      const haloA = arcVis * 0.30;
      const hx = fx;
      const hy = fy - drawSize * 0.05;
      const haloGrad = ctx.createRadialGradient(hx, hy, 0, hx, hy, haloR);
      haloGrad.addColorStop(0.00, `rgba(${coreR}, ${coreG}, ${coreB}, ${haloA.toFixed(3)})`);
      haloGrad.addColorStop(0.45, `rgba(${coreR}, ${coreG}, ${coreB}, ${(haloA * 0.42).toFixed(3)})`);
      haloGrad.addColorStop(1.00, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 2. 湖面グリッターと同系の極繊細な水平油彩ハイライト筋（跳躍角で柔らかく明滅）
      const dir = f.dir < 0 ? -1 : 1;
      const streaks = [
        { ox: -0.05, oy: -0.14, wFrac: 0.72, hPx: 1.75 },
        { ox:  0.07, oy: -0.04, wFrac: 0.85, hPx: 1.45 },
        { ox: -0.02, oy:  0.06, wFrac: 0.48, hPx: 1.20 },
      ];
      for (let i = 0; i < streaks.length; i++) {
        const st = streaks[i];
        const sinG = Math.sin(f.t * Math.PI * 3.5 + i * 1.4);
        const glint = (0.45 + 0.55 * sinG * sinG) * arcVis;
        const streakA = glint * (i === 1 ? 0.56 : 0.42);
        if (streakA <= 0.02) continue;
        const sx = fx + dir * drawSize * st.ox;
        const sy = fy + drawSize * st.oy;
        const halfW = drawSize * st.wFrac * 0.5;
        const streakH = Math.max(1.1, st.hPx * scale);
        const sg = ctx.createLinearGradient(sx - halfW, sy, sx + halfW, sy);
        sg.addColorStop(0.0, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
        sg.addColorStop(0.5, `rgba(${coreR}, ${coreG}, ${coreB}, ${streakA.toFixed(3)})`);
        sg.addColorStop(1.0, `rgba(${coreR}, ${coreG}, ${coreB}, 0)`);
        ctx.fillStyle = sg;
        ctx.fillRect(sx - halfW, sy - streakH * 0.5, halfW * 2, streakH);
      }

      ctx.restore();
    }

    /**
     * 実測1px精度の6角形開口クリップ（木枠から安全マージン確保）：
     * doorBottomInnerY (y=0.782) より上は木枠の内側 (winLeft=0.338..winRight=0.667) を厳守し、
     * それより下は左右の開き扉下辺の完全下側 (0.088..0.916) まで広げて波紋の垂直切れと木枠歪みを同時解消する。
     */
    function buildWindowLakeGeometry(rect, w, scale) {
      const winLeft = rect.drawX + rect.drawW * 0.338;
      const winRight = rect.drawX + rect.drawW * 0.667;
      const winTop = rect.drawY + rect.drawH * 0.055;
      const winBottom = rect.drawY + rect.drawH * 0.935;
      const winW = Math.max(1, winRight - winLeft);
      const winH = Math.max(1, winBottom - winTop);
      const waterTop = Math.floor(rect.drawY + rect.drawH * 0.614);
      const waterBottom = Math.ceil(Math.min(winBottom, rect.drawY + rect.drawH * 0.935));
      const waterHeight = Math.max(1, waterBottom - waterTop);
      const doorBottomInnerY = rect.drawY + rect.drawH * 0.782;
      const doorOuterLeftX = rect.drawX + rect.drawW * 0.088;
      const doorOuterRightX = rect.drawX + rect.drawW * 0.916;
      const padX = Math.ceil(6 * scale);
      const lakeLeft = Math.max(0, Math.floor(doorOuterLeftX));
      const lakeRight = Math.min(w, Math.ceil(doorOuterRightX));
      const cacheLeft = Math.max(0, Math.floor(doorOuterLeftX - padX));
      const cacheRight = Math.min(w, Math.ceil(doorOuterRightX + padX));

      return {
        winLeft,
        winRight,
        winTop,
        winBottom,
        winW,
        winH,
        waterTop,
        waterBottom,
        waterHeight,
        doorBottomInnerY,
        doorOuterLeftX,
        doorOuterRightX,
        padX,
        left: lakeLeft,
        right: lakeRight,
        top: waterTop,
        bottom: waterBottom,
        height: waterHeight,
        cacheLeft,
        cacheRight,
        sunX: rect.drawX + rect.drawW * 0.494,
        sunSpan: rect.drawW * 0.14,
      };
    }

    /** 任意の行 y における6角形湖面ポリゴンの正確な左右端 [leftX, rightX] を返す */
    function getLakeRowBounds(y, geom) {
      if (y <= geom.doorBottomInnerY) {
        return { leftX: geom.winLeft, rightX: geom.winRight };
      }
      const t = clamp01((y - geom.doorBottomInnerY) / Math.max(1, geom.waterBottom - geom.doorBottomInnerY));
      return {
        leftX: lerp(geom.winLeft, geom.doorOuterLeftX, t),
        rightX: lerp(geom.winRight, geom.doorOuterRightX, t),
      };
    }

    function clipLakeHexPolygon(ctx, geom, topY) {
      ctx.beginPath();
      ctx.moveTo(geom.winLeft, topY);
      ctx.lineTo(geom.winRight, topY);
      ctx.lineTo(geom.winRight, geom.doorBottomInnerY);
      ctx.lineTo(geom.doorOuterRightX, geom.waterBottom);
      ctx.lineTo(geom.doorOuterLeftX, geom.waterBottom);
      ctx.lineTo(geom.winLeft, geom.doorBottomInnerY);
      ctx.closePath();
      ctx.clip();
    }

    /**
     * 跳ねる油彩魚の湖面への淡い逆さ水影（リフレクション）。
     * 水面下 (y >= waterY) かつ湖面6角形内へクリップし、水面に近いほど 0.26、頂点で 0.10 の極淡い透明度で馴染ませる。
     */
    function drawFishWaterReflection(ctx, fx, waterY, fishScreenY, f, rect, scale, p, waterBounds, tSec, lakeBreath = 1.0) {
      const persp = computeFishPerspective(f.y);
      const drawSize = rect.drawH * persp.sizeFactor;
      const aboveVis = clamp01((waterY - fishScreenY + drawSize * 0.42) / Math.max(1, drawSize * 0.55));
      if (aboveVis <= 0.01) return;
      const heightFactor = Math.sin(clamp01(f.t) * Math.PI);
      const baseReflAlpha = lerp(0.26, 0.10, heightFactor) * aboveVis;
      const reflAlpha = f.isGolden ? Math.min(0.42, baseReflAlpha * 1.18) : baseReflAlpha;
      if (reflAlpha <= 0.01) return;

      const reflY = waterY + (waterY - fishScreenY) * 0.32;
      const shimmerX = computeLakeWaveShift(reflY, waterBounds.top, waterBounds.height, tSec, scale, lakeBreath) * 0.55;
      const tinted = f.isGolden
        ? (getTintedGoldFishSheet(goldFishSheetImg, p) || getTintedFishSheet(fishSheetImg, p))
        : getTintedFishSheet(fishSheetImg, p);

      ctx.save();
      clipLakeHexPolygon(ctx, waterBounds, Math.max(waterBounds.top, waterY));

      ctx.globalAlpha = reflAlpha;
      ctx.translate(fx + shimmerX, reflY);
      ctx.scale(f.dir < 0 ? -1 : 1, -0.34);

      if (tinted) {
        const frameIdx = f.t < 0.34 ? 0 : (f.t < 0.68 ? 1 : 2);
        const cellW = tinted.width ? Math.round(tinted.width / 3) : FISH_CELL_SIZE;
        const cellH = tinted.height || FISH_CELL_SIZE;
        ctx.drawImage(
          tinted,
          frameIdx * cellW, 0, cellW, cellH,
          -drawSize * 0.5, -drawSize * 0.5, drawSize, drawSize
        );
      } else {
        const s = scale * lerp(0.36, 0.52, persp.depthT);
        ctx.fillStyle = "rgba(220, 214, 198, 0.75)";
        ctx.beginPath();
        ctx.ellipse(0, 0, 7.2 * s, 2.8 * s, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    /**
     * ネイティブ1pxフル解像度＋2×2バイリニア補間＋LUT高速化による純粋3D湖面油絵置換波紋：
     * - step=1（フル解像度・画素数4倍）で細部まで油彩の筆致を保ちつつ、事前計算 LUT で Math.exp / Math.sin を完全排除。
     * - コア領域 (outerNorm <= 0.75) は完全不透明 alpha=255、外周25% (0.75..1.0) は3次曲線フェード。
     * - 浮動小数点サンプリング座標 (sxF, syF) を湖面6角形ポリゴン内側へ厳密クランプし、4近傍バイリニア補間でも木枠引きずり込みゼロ。
     */
    function drawRefractiveOilRipple(ctx, waterCanvas, rxBase, ryBase, rp, scale, p, bounds, tSec, lakeBreath = 1.0) {
      if (!waterCanvas || !waterPixelData || !ripplePatchCtx || waterPixelH < 2) return;

      // 湖の遠近法に合わせた楕円縦横比（奥 y≈0.72 で 0.21 → 手前 y≈0.88 で 0.27）
      const depthT = clamp01(((rp.y || 0.80) - 0.72) / (0.88 - 0.72));
      const aspectY = lerp(0.21, 0.27, depthT);

      const rings = [];
      let maxRadX = 0;
      let maxRadY = 0;
      let maxBand = 0;

      for (let ring = 0; ring < 3; ring++) {
        const ringAge = rp.age - ring * 0.34;
        if (ringAge <= 0 || ringAge > 2.80) continue;
        const k = ringAge / 2.80;
        const radX = (12 + k * 76) * scale; // 最大半径 88 * scale（上品で控えめな波紋広がり）
        const radY = radX * aspectY;
        const bandW = (6.5 + k * 4.5) * scale;
        const fade = Math.sin(k * Math.PI) * Math.pow(1 - k, 0.45);
        if (fade <= 0.015) continue;
        rings.push({
          radX,
          invRadX: 1 / radX,
          invRadY: 1 / radY,
          invBandW: 1 / bandW,
          innerSinScale: (1.9 / Math.max(2, bandW)) * RIPPLE_SIN_LUT_SCALE,
          fade,
          strengthX: fade * scale * 13.5,
          strengthY: fade * scale * 17.0,
        });
        if (radX > maxRadX) maxRadX = radX;
        if (radY > maxRadY) maxRadY = radY;
        if (bandW > maxBand) maxBand = bandW;
      }
      const ringCount = rings.length;
      if (ringCount === 0) return;

      const outerRx = maxRadX + maxBand * 2.0;
      const outerRy = maxRadY + maxBand * 2.0 * aspectY + 2;
      const xMin = Math.max(bounds.left, Math.floor(rxBase - outerRx));
      const xMax = Math.min(bounds.right, Math.ceil(rxBase + outerRx));
      const yMin = Math.max(bounds.top, Math.floor(ryBase - outerRy));
      const yMax = Math.min(bounds.bottom, Math.ceil(ryBase + outerRy));
      if (xMin >= xMax || yMin >= yMax) return;

      const pw = xMax - xMin;
      const ph = yMax - yMin;
      if (pw <= 0 || ph <= 0) return;

      // 再利用フル解像度パッチキャンバスを必要時のみ拡張（毎フレーム再生成ゼロ）
      if (ripplePatchCanvas.width < pw || ripplePatchCanvas.height < ph || !ripplePatchImgData) {
        ripplePatchCanvas.width = Math.max(ripplePatchCanvas.width, pw, 320);
        ripplePatchCanvas.height = Math.max(ripplePatchCanvas.height, ph, 160);
        ripplePatchImgData = ripplePatchCtx.createImageData(ripplePatchCanvas.width, ripplePatchCanvas.height);
      }

      const patchStride = ripplePatchCanvas.width;
      const patchData = ripplePatchImgData.data;
      const cacheW = waterCache.width;
      const cacheW4 = cacheW * 4;
      const cacheH = waterCache.height;
      const srcPixels = waterPixelData;

      // 全4時間帯（夜明け前：青銀 → 朝焼け：薄紅杏 → 黄金〜晴れ：クリーム金）に調和する波面艶色
      const isGoldenRipple = Boolean(rp.golden);
      const pClamped = clamp01(p);
      let sheenR, sheenG, sheenB;
      if (pClamped <= 0.36) {
        const u = pClamped / 0.36;
        sheenR = Math.round(lerp(196, 250, u));
        sheenG = Math.round(lerp(212, 206, u));
        sheenB = Math.round(lerp(238, 178, u));
      } else {
        const u = clamp01((pClamped - 0.36) / 0.64);
        sheenR = Math.round(lerp(250, 255, u));
        sheenG = Math.round(lerp(206, 242, u));
        sheenB = Math.round(lerp(178, 206, u));
      }
      if (isGoldenRipple) {
        sheenR = Math.round(lerp(sheenR, 255, 0.45));
        sheenG = Math.round(lerp(sheenG, 246, 0.45));
        sheenB = Math.round(lerp(sheenB, 206, 0.45));
      }

      const invOuterRx = 1 / Math.max(1, outerRx);
      const invOuterRy = 1 / Math.max(1, outerRy);
      const maxDispX = 9.0 * scale;
      const maxDispY = 10.5 * scale;
      const pixelTopY = waterPixelTopY;
      const minYBound = Math.max(bounds.top, pixelTopY);
      const maxSyF = Math.max(minYBound, Math.min(cacheH - 2, bounds.bottom - 2, pixelTopY + waterPixelH - 2) - 0.001);
      const sunX = bounds.sunX;
      const invSunSpan = 1 / Math.max(1, bounds.sunSpan);
      const winLeft = bounds.winLeft;
      const winRight = bounds.winRight;
      const doorBottomInnerY = bounds.doorBottomInnerY;
      const doorOuterLeftX = bounds.doorOuterLeftX;
      const doorOuterRightX = bounds.doorOuterRightX;
      const invDoorSpanY = 1 / Math.max(1, bounds.waterBottom - doorBottomInnerY);
      const innerEnvMaxIdx = RIPPLE_INNER_ENV_LUT_SIZE - 1;

      for (let py = 0; py < ph; py++) {
        const y = yMin + py;
        const dy = y - ryBase;
        const dyOuter = dy * invOuterRy;
        const dyOuterSq = dyOuter * dyOuter;
        const rowOffset = py * patchStride;

        if (dyOuterSq >= 1.0) {
          for (let px = 0; px < pw; px++) {
            patchData[(rowOffset + px) * 4 + 3] = 0;
          }
          continue;
        }

        const baseShiftX = computeLakeWaveShift(y, bounds.top, bounds.height, tSec, scale, lakeBreath);

        for (let px = 0; px < pw; px++) {
          const pIdx = (rowOffset + px) * 4;
          const x = xMin + px;
          const dx = x - rxBase;
          const dxOuter = dx * invOuterRx;
          const outerNormSq = dxOuter * dxOuter + dyOuterSq;
          if (outerNormSq >= 1.0) {
            patchData[pIdx + 3] = 0;
            continue;
          }

          // コア領域 (outerNorm <= 0.75) は完全不透明 1.0、外周25% (0.75..1.0) は3次曲線フェード
          let outerMask = 1.0;
          if (outerNormSq > 0.5625) {
            const edgeT = (Math.sqrt(outerNormSq) - 0.75) * 4.0;
            outerMask = 1.0 - edgeT * edgeT * (3.0 - 2.0 * edgeT);
            if (outerMask <= 0.01) {
              patchData[pIdx + 3] = 0;
              continue;
            }
          }

          let dispX = 0;
          let dispY = 0;
          let totalSlope = 0;

          for (let rIdx = 0; rIdx < ringCount; rIdx++) {
            const rg = rings[rIdx];
            const nx = dx * rg.invRadX;
            const ny = dy * rg.invRadY;
            const ellDist = Math.sqrt(nx * nx + ny * ny);
            const d = ellDist * rg.radX;
            const u = (d - rg.radX) * rg.invBandW;
            if (u >= 2.4) continue;

            const invLen = ellDist > 0.001 ? (1 / ellDist) : 1000;
            const ux = nx * invLen;
            const uy = ny * invLen;

            // LUT 線形補間参照のみで滑らかな連続同心円波面を算出（Math.exp / Math.sin 完全排除・バンディングゼロ）
            let waveSlope = 0;
            if (u > -2.4) {
              const mainPos = (u - RIPPLE_MAIN_LUT_MIN) * RIPPLE_MAIN_LUT_SCALE;
              const m0 = mainPos | 0;
              const mf = mainPos - m0;
              const m1 = m0 + 1 < RIPPLE_MAIN_LUT_SIZE ? m0 + 1 : m0;
              waveSlope += RIPPLE_MAIN_LUT[m0] + (RIPPLE_MAIN_LUT[m1] - RIPPLE_MAIN_LUT[m0]) * mf;
            }
            if (ellDist < 1.0) {
              const envPos = ellDist * innerEnvMaxIdx;
              const e0 = envPos | 0;
              const ef = envPos - e0;
              const e1 = e0 + 1 < RIPPLE_INNER_ENV_LUT_SIZE ? e0 + 1 : e0;
              const envVal = RIPPLE_INNER_ENV_LUT[e0] + (RIPPLE_INNER_ENV_LUT[e1] - RIPPLE_INNER_ENV_LUT[e0]) * ef;

              const sinPos = (rg.radX - d) * rg.innerSinScale;
              const sFloor = sinPos | 0;
              const sf = sinPos - sFloor;
              const s0 = sFloor & RIPPLE_SIN_LUT_MASK;
              const s1 = (s0 + 1) & RIPPLE_SIN_LUT_MASK;
              const sinVal = RIPPLE_SIN_LUT[s0] + (RIPPLE_SIN_LUT[s1] - RIPPLE_SIN_LUT[s0]) * sf;

              waveSlope += sinVal * envVal;
            }

            dispX += ux * waveSlope * rg.strengthX;
            dispY += uy * waveSlope * rg.strengthY;
            totalSlope += (-uy * waveSlope) * rg.fade;
          }

          let cDispX = dispX * outerMask;
          if (cDispX > maxDispX) cDispX = maxDispX;
          else if (cDispX < -maxDispX) cDispX = -maxDispX;

          let cDispY = dispY * outerMask;
          if (cDispY > maxDispY) cDispY = maxDispY;
          else if (cDispY < -maxDispY) cDispY = -maxDispY;

          let syF = y - cDispY;
          if (syF < minYBound) syF = minYBound;
          else if (syF > maxSyF) syF = maxSyF;
          const sy0 = syF | 0;
          const fy = syF - sy0;
          const omFy = 1.0 - fy;

          // サンプリング行 sy0（下側の sy0+1 より常に内側）の湖面ポリゴンへ厳密クランプ（4近傍も木枠ゼロ）
          let sLeft, sRight;
          if (sy0 <= doorBottomInnerY) {
            sLeft = winLeft;
            sRight = winRight;
          } else {
            const st = clamp01((sy0 - doorBottomInnerY) * invDoorSpanY);
            sLeft = winLeft + (doorOuterLeftX - winLeft) * st;
            sRight = winRight + (doorOuterRightX - winRight) * st;
          }
          const minSx = Math.max(0, Math.ceil(sLeft) + 2);
          const maxSxF = Math.max(minSx, Math.min(cacheW - 2, Math.floor(sRight) - 2) - 0.001);
          let sxF = x - cDispX - baseShiftX;
          if (sxF < minSx) sxF = minSx;
          else if (sxF > maxSxF) sxF = maxSxF;
          const sx0 = sxF | 0;
          const fx = sxF - sx0;
          const omFx = 1.0 - fx;

          // 2×2 バイリニア補間サンプリング（湖面帯ローカルインデックスで高速参照）
          const w00 = omFx * omFy;
          const w10 = fx * omFy;
          const w01 = omFx * fy;
          const w11 = fx * fy;
          const i00 = (sy0 - pixelTopY) * cacheW4 + sx0 * 4;
          const i10 = i00 + 4;
          const i01 = i00 + cacheW4;
          const i11 = i01 + 4;

          let r = srcPixels[i00] * w00 + srcPixels[i10] * w10 + srcPixels[i01] * w01 + srcPixels[i11] * w11;
          let g = srcPixels[i00 + 1] * w00 + srcPixels[i10 + 1] * w10 + srcPixels[i01 + 1] * w01 + srcPixels[i11 + 1] * w11;
          let b = srcPixels[i00 + 2] * w00 + srcPixels[i10 + 2] * w10 + srcPixels[i01 + 2] * w01 + srcPixels[i11 + 2] * w11;

          // 物理スロープ明暗を RGB へ直接アルファブレンド（油彩の湖面筆致へ溶け込む控えめで上品な艶）
          if (totalSlope > 0.030) {
            const sunProx = Math.max(0, 1 - Math.abs(x - sunX) * invSunSpan);
            let rawA = totalSlope * (0.17 + sunProx * 0.05);
            let maxA = 0.15 + sunProx * 0.03;
            if (isGoldenRipple) {
              rawA *= 1.18;
              maxA += 0.03;
            }
            const a = (rawA < maxA ? rawA : maxA) * outerMask;
            r = r + (sheenR - r) * a;
            g = g + (sheenG - g) * a;
            b = b + (sheenB - b) * a;
          } else if (totalSlope < -0.030) {
            const rawA = -totalSlope * 0.20;
            const a = (rawA < 0.17 ? rawA : 0.17) * outerMask;
            r = r + (10 - r) * a;
            g = g + (18 - g) * a;
            b = b + (34 - b) * a;
          }

          patchData[pIdx] = r;
          patchData[pIdx + 1] = g;
          patchData[pIdx + 2] = b;
          patchData[pIdx + 3] = Math.round(outerMask * 255);
        }
      }

      // たった1回の putImageData + 1回の 1:1 等倍 drawImage で最高精細合成
      ripplePatchCtx.putImageData(ripplePatchImgData, 0, 0, 0, 0, pw, ph);
      ctx.drawImage(ripplePatchCanvas, 0, 0, pw, ph, xMin, yMin, pw, ph);
    }

    /** 朝焼け・黄金の湖面反射に溶け込む繊細な油彩飛沫タッチ（希少・金の魚時は白金クリーム＆温かな黄金色へ） */
    function drawOilDroplet(ctx, px, py, dp, scale, p) {
      const a = clamp01(1 - dp.age / Math.max(0.05, dp.life)) * (dp.golden ? 0.84 : 0.72);
      if (a <= 0.015) return;
      let r, g, b;
      if (dp.golden) {
        r = 255;
        g = dp.warm ? 248 : 224;
        b = dp.warm ? 214 : 148;
      } else {
        const warmMix = clamp01(p / 0.55);
        // 淡青を廃止し、暖かなクリーム金 (255, 240, 204) と極淡い琥珀色 (232, 198, 152) のみで統一
        r = dp.warm ? Math.round(lerp(242, 255, warmMix)) : Math.round(lerp(214, 232, warmMix));
        g = dp.warm ? Math.round(lerp(228, 240, warmMix)) : Math.round(lerp(188, 198, warmMix));
        b = dp.warm ? Math.round(lerp(208, 204, warmMix)) : Math.round(lerp(164, 152, warmMix));
      }
      const rx = (dp.rx || 2.2) * 0.62 * scale;
      const ry = (dp.ry || 0.98) * 0.62 * scale;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(dp.rot || 0);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    let lastTs = 0;
    let worldTimeSec = 0;
    let goldenHush = 0;
    let lastNotifiedHush = 0;

    function clearGoldenHush() {
      goldenHush = 0;
      if (lastNotifiedHush !== 0) {
        lastNotifiedHush = 0;
        if (typeof onGoldenMomentCallback === "function") {
          onGoldenMomentCallback(0);
        }
      }
    }

    function drawMotion(ts) {
      motionRafId = null;
      if (reducedMotion || document.hidden) {
        lastTs = 0;
        clearGoldenHush();
        return;
      }
      const dt = lastTs ? Math.min(60, Math.max(8, ts - lastTs)) : 16.6;
      lastTs = ts;
      const perfStart = performance.now();

      const w = canvas.width;
      const h = canvas.height;
      const p = displayProgress;
      const tSec = ts * 0.001;
      const scale = w / 1100;

      // 希少・金の魚の跳躍頂点 (f.t=0.22..0.76) に連動する「黄金の一瞬（時間減速＋湖畔の静寂）」
      const f = motionState.fish;
      let targetHush = 0;
      if (f.active && f.isGolden && !f.demoFrozen && !reducedMotion) {
        if (f.t >= 0.22 && f.t <= 0.76) {
          const u = (f.t - 0.22) / 0.54;
          targetHush = Math.pow(Math.sin(u * Math.PI), 1.45);
        }
      } else if (f.active && f.demoFrozen && f.isGolden && f.t >= 0.30 && f.t <= 0.68) {
        targetHush = 0.85;
      }
      goldenHush = targetHush;
      const worldTimeScale = lerp(1.0, 0.14, goldenHush);
      const worldDt = dt * worldTimeScale;
      const worldDSec = worldDt * 0.001;
      worldTimeSec += worldDSec;

      if (!f.demoFrozen && typeof onGoldenMomentCallback === "function") {
        if (Math.abs(goldenHush - lastNotifiedHush) >= 0.025 || (goldenHush === 0 && lastNotifiedHush !== 0)) {
          lastNotifiedHush = goldenHush;
          onGoldenMomentCallback(goldenHush);
        }
      }

      ctx2d.clearRect(0, 0, w, h);

      const baseImg = imgs[0];
      const imgW = (baseImg && baseImg.naturalWidth) ? baseImg.naturalWidth : 2752;
      const imgH = (baseImg && baseImg.naturalHeight) ? baseImg.naturalHeight : 1536;
      const rect = computeCoverRect(imgW, imgH, w, h);

      // 左右の開き扉のパース下辺に沿った6角形開口クリップ（木枠を避けつつ扉下の湖面まで完全に開く）
      const waterBounds = buildWindowLakeGeometry(rect, w, scale);
      const sun = computeSunOptics(p, rect);
      waterBounds.sunX = sun.sunX;
      const { winLeft, winTop, winW, waterTop, waterBottom, waterHeight } = waterBounds;

      // 湖面・山並み雲前景キャッシュ（タイピング時は 0.010 閾値＆90ms スロットルでマイクロフリーズ完全排除）
      let waterRebuiltThisFrame = false;
      const waterSizeDirty = cachedProgress < 0 || cachedW !== w || cachedH !== h;
      const waterProgressDirty = Math.abs(p - cachedProgress) > 0.010;
      const waterSettleDirty = Math.abs(p - targetProgress) < 0.0005 && Math.abs(p - cachedProgress) > 0.001;
      let hasWater = cachedProgress >= 0;
      if (waterSizeDirty || ((waterProgressDirty || waterSettleDirty) && (ts - lastWaterRebuildTs >= 90))) {
        hasWater = rebuildWaterCache(w, h, p);
        if (hasWater) {
          lastWaterRebuildTs = ts;
          waterRebuiltThisFrame = true;
        }
      }

      ctx2d.save();
      clipLakeHexPolygon(ctx2d, waterBounds, winTop);

      // 0. 2.5D 物理光学サンライズ（厳密な深度順：太陽本体 → 実油彩の山並み＆厚塗り雲前景 → 動的ボリュメトリック光芒）
      if (p > 0.01 && sun.sunVis > 0.02) {
        const skyH = Math.max(1, waterTop - winTop);
        const coreR = 255;
        const coreG = Math.round(lerp(sun.sunG, 255, 0.56));
        const coreB = Math.round(lerp(sun.sunB, 255, 0.46));

        ctx2d.save();
        ctx2d.beginPath();
        ctx2d.rect(winLeft, winTop, winW, skyH);
        ctx2d.clip();

        // 0a. 太陽本体＋ミー前方散乱ハロー（Bennett 大気屈折扁平 flattenY 適用）
        ctx2d.save();
        ctx2d.translate(sun.sunX, sun.sunY);
        ctx2d.scale(1, sun.flattenY);

        const haloR = Math.min(sun.sunRadius * 4.8, winW * 0.44);
        const haloGrad = ctx2d.createRadialGradient(0, 0, sun.sunRadius * 0.30, 0, 0, haloR);
        haloGrad.addColorStop(0.00, `rgba(${sun.sunR}, ${sun.sunG}, ${sun.sunB}, ${(0.56 * sun.sunVis).toFixed(3)})`);
        haloGrad.addColorStop(0.38, `rgba(${sun.sunR}, ${sun.sunG}, ${sun.sunB}, ${(0.26 * sun.sunVis).toFixed(3)})`);
        haloGrad.addColorStop(1.00, `rgba(${sun.sunR}, ${sun.sunG}, ${sun.sunB}, 0)`);
        ctx2d.fillStyle = haloGrad;
        ctx2d.beginPath();
        ctx2d.arc(0, 0, haloR, 0, Math.PI * 2);
        ctx2d.fill();

        const discR = sun.sunRadius * 1.15;
        const discGrad = ctx2d.createRadialGradient(0, 0, 0, 0, 0, discR);
        discGrad.addColorStop(0.00, `rgba(${coreR}, ${coreG}, ${coreB}, ${(0.99 * sun.sunVis).toFixed(3)})`);
        discGrad.addColorStop(0.50, `rgba(${coreR}, ${coreG}, ${coreB}, ${(0.94 * sun.sunVis).toFixed(3)})`);
        discGrad.addColorStop(0.74, `rgba(${sun.sunR}, ${sun.sunG}, ${sun.sunB}, ${(0.72 * sun.sunVis).toFixed(3)})`);
        discGrad.addColorStop(1.00, `rgba(${sun.sunR}, ${sun.sunG}, ${sun.sunB}, 0)`);
        ctx2d.fillStyle = discGrad;
        ctx2d.beginPath();
        ctx2d.arc(0, 0, discR, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();

        // 0b. 山並み＆厚塗り雲の実油彩前景レイヤーを太陽の上から空開口矩形のみ合成（太陽が100%確実に山と雲の奥へ隠れる）
        if (occluderReady) {
          const fgX = Math.max(0, Math.floor(winLeft));
          const fgY = Math.max(0, Math.floor(winTop));
          const fgW = Math.min(w - fgX, Math.ceil(winW) + 2);
          const fgH = Math.min(h - fgY, Math.max(1, Math.ceil(skyH) + 2));
          if (fgW > 0 && fgH > 0) {
            ctx2d.drawImage(skyFgCanvas, fgX, fgY, fgW, fgH, fgX, fgY, fgW, fgH);
          }
        }

        // 0b2. 大気遠近法：太陽高度上昇に伴い遠景の山並み (y=0.50..0.614) へ左右端フェード付きの大気散乱ヴェールを添える
        const aerialT = clamp01((sun.elevDeg - 3.5) / 16.5);
        if (aerialT > 0.02) {
          const hazeTop = rect.drawY + rect.drawH * 0.495;
          const hazeBot = waterTop;
          const hazeH = Math.max(1, hazeBot - hazeTop);
          const hazeR = Math.round(lerp(244, 198, clamp01((p - 0.35) / 0.55)));
          const hazeG = Math.round(lerp(212, 220, clamp01((p - 0.35) / 0.55)));
          const hazeB = Math.round(lerp(196, 242, clamp01((p - 0.35) / 0.55)));
          const hazeA = 0.15 * aerialT;
          const hazeCx = winLeft + winW * 0.5;
          const hazeCy = hazeTop + hazeH * 0.64;
          const hazeRx = winW * 0.48;
          const hazeRy = hazeH * 0.66;
          ctx2d.save();
          ctx2d.translate(hazeCx, hazeCy);
          ctx2d.scale(1, hazeRy / Math.max(1, hazeRx));
          const hazeGrad = ctx2d.createRadialGradient(0, 0, 0, 0, 0, hazeRx);
          hazeGrad.addColorStop(0.00, `rgba(${hazeR}, ${hazeG}, ${hazeB}, ${hazeA.toFixed(3)})`);
          hazeGrad.addColorStop(0.62, `rgba(${hazeR}, ${hazeG}, ${hazeB}, ${(hazeA * 0.72).toFixed(3)})`);
          hazeGrad.addColorStop(0.86, `rgba(${hazeR}, ${hazeG}, ${hazeB}, ${(hazeA * 0.22).toFixed(3)})`);
          hazeGrad.addColorStop(1.00, `rgba(${hazeR}, ${hazeG}, ${hazeB}, 0)`);
          ctx2d.fillStyle = hazeGrad;
          ctx2d.beginPath();
          ctx2d.arc(0, 0, hazeRx, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.restore();
        }

        // 0c. 動的ボリュメトリック光芒＆雲縁シルバーライニング（0.010 閾値＆110ms スロットル＆waterCache と同フレーム衝突回避）
        if (occluderReady) {
          const rayDirty = cachedRayProgress < 0
            || Math.abs(p - cachedRayProgress) > 0.010
            || (Math.abs(p - targetProgress) < 0.0005 && Math.abs(p - cachedRayProgress) > 0.001);
          if (!waterRebuiltThisFrame && rayDirty && (cachedRayProgress < 0 || (ts - lastRayRebuildTs >= 110))) {
            rebuildGodRays(p, rect, waterBounds, sun);
            lastRayRebuildTs = ts;
          }
          ctx2d.save();
          ctx2d.globalCompositeOperation = "screen";
          ctx2d.imageSmoothingEnabled = true;
          ctx2d.drawImage(godRayCanvas, 0, 0, RAY_W, RAY_H, winLeft, winTop, winW, skyH);
          ctx2d.restore();
        }

        ctx2d.restore();
      }

      // 1. 湖面の水そのもののリアルタイム波打ち（木枠ピクセル引きずり込み物理ゼロの行クランプ描画）
      const lakeBreath = getAudioSyncedLakeBreath();

      if (hasWater) {
        const sliceH = 2;
        const wbWinLeft = waterBounds.winLeft;
        const wbWinRight = waterBounds.winRight;
        const wbDoorY = waterBounds.doorBottomInnerY;
        const wbOuterLeft = waterBounds.doorOuterLeftX;
        const wbOuterRight = waterBounds.doorOuterRightX;
        const wbInvDoorSpan = 1 / Math.max(1, waterBottom - wbDoorY);

        ctx2d.save();
        clipLakeHexPolygon(ctx2d, waterBounds, waterTop);

        for (let y = waterTop; y < waterBottom; y += sliceH) {
          // 毎フレームGCオブジェクト生成ゼロのインライン行境界算出
          let rowLeft, rowRight;
          if (y <= wbDoorY) {
            rowLeft = wbWinLeft;
            rowRight = wbWinRight;
          } else {
            const rt = clamp01((y - wbDoorY) * wbInvDoorSpan);
            rowLeft = wbWinLeft + (wbOuterLeft - wbWinLeft) * rt;
            rowRight = wbWinRight + (wbOuterRight - wbWinRight) * rt;
          }
          const leftX = Math.max(0, Math.ceil(rowLeft));
          const rightX = Math.min(w, Math.floor(rowRight));
          const rowW = rightX - leftX;
          if (rowW <= 8) continue;

          const rawShift = computeLakeWaveShift(y, waterTop, waterHeight, worldTimeSec, scale, lakeBreath);
          const maxSafeShift = rowW * 0.25;
          const shiftX = Math.max(-maxSafeShift, Math.min(maxSafeShift, rawShift));

          if (shiftX > 0.05) {
            // 右シフト：木枠外 (x < leftX+1) を一切読まず、左端の隙間のみ湖水端2pxで補完
            const mainW = Math.max(1, rowW - 2 - shiftX);
            ctx2d.drawImage(waterCache, leftX + 1, y, mainW, sliceH, leftX + 1 + shiftX, y, mainW, sliceH);
            ctx2d.drawImage(waterCache, leftX + 1, y, 2, sliceH, leftX, y, shiftX + 2, sliceH);
          } else if (shiftX < -0.05) {
            // 左シフト：木枠外 (x > rightX-1) を一切読まず、右端の隙間のみ湖水端2pxで補完
            const s = -shiftX;
            const mainW = Math.max(1, rowW - 2 - s);
            ctx2d.drawImage(waterCache, leftX + 1 + s, y, mainW, sliceH, leftX + 1, y, mainW, sliceH);
            ctx2d.drawImage(waterCache, rightX - 3, y, 2, sliceH, rightX - 1 - s, y, s + 2, sliceH);
          } else {
            ctx2d.drawImage(waterCache, leftX + 1, y, rowW - 2, sliceH, leftX + 1, y, rowW - 2, sliceH);
          }
        }
        ctx2d.restore();
      }

      // 2. 元絵の厚塗り油彩雲と山の稜線のみを活かすため、デジタル楕円雲（mist / ribbons）描画は廃止

      // 3. 湖面油絵ピクセル物理屈折波紋＆油彩魚スプライト（コマ送り）＆油彩水しぶき筆致
      if (p >= 0.45 && !windowClosed && !f.demoFrozen) {
        motionState.nextFishAt -= dt;
        if (motionState.nextFishAt <= 0) {
          spawnFishJump(false);
          motionState.nextFishAt = 7500 + Math.random() * 9500;
        }
      }

      // 3a. 屈折波紋を6角形の湖面領域内へクリップして描画（波紋がある時だけ湖面帯を遅延 getImageData）
      if (motionState.ripples.length > 0) {
        const hasWaterPixels = hasWater && ensureWaterPixelData(waterBounds);
        ctx2d.save();
        clipLakeHexPolygon(ctx2d, waterBounds, waterTop);
        for (let i = motionState.ripples.length - 1; i >= 0; i--) {
          const rp = motionState.ripples[i];
          if (!rp.demoFrozen) {
            rp.age += worldDSec;
            if (rp.age > 3.55) {
              motionState.ripples.splice(i, 1);
              continue;
            }
          }
          drawRefractiveOilRipple(
            ctx2d,
            hasWaterPixels ? waterCache : null,
            rect.drawX + rect.drawW * rp.x,
            rect.drawY + rect.drawH * rp.y,
            rp,
            scale,
            p,
            waterBounds,
            worldTimeSec,
            lakeBreath
          );
        }
        ctx2d.restore();
      }

      // 3b. 跳ねる油彩魚（水面ラインクリップ＋正確な離水・着水交点での波紋＆飛沫発火）
      if (f.active) {
        if (!f.demoFrozen) {
          f.t += worldDSec / f.duration;
        }
        const { takeoffX, entryX } = computeFishSurfaceCoords(f);
        const isGoldenFish = Boolean(f.isGolden);
        if (!f.demoFrozen && f.t >= 0.06 && !f.takeoffSplashed) {
          f.takeoffSplashed = true;
          if (motionState.ripples.length < 4) {
            motionState.ripples.push({ x: takeoffX, y: f.y, age: 0, seed: Math.random() * 6, demoFrozen: false, golden: isGoldenFish });
          }
          const takeoffCount = 6 + Math.floor(Math.random() * 3); // 離水時も 6〜8粒
          for (let d = 0; d < takeoffCount; d++) {
            f.droplets.push({
              x: takeoffX + (Math.random() - 0.5) * 0.006,
              y: f.y,
              vx: (Math.random() - 0.5) * 0.028 + f.dir * 0.008,
              vy: -(0.024 + Math.random() * 0.026),
              age: 0,
              life: 0.42 + Math.random() * 0.20,
              rot: (Math.random() - 0.5) * Math.PI,
              rx: 1.7 + Math.random() * 1.3,
              ry: 0.78 + Math.random() * 0.50,
              warm: Math.random() < 0.68,
              golden: isGoldenFish,
            });
          }
        }
        if (!f.demoFrozen && f.t >= 0.80 && !f.splashed) {
          f.splashed = true;
          if (motionState.ripples.length < 4) {
            motionState.ripples.push({ x: entryX, y: f.y, age: 0, seed: Math.random() * 6, demoFrozen: false, golden: isGoldenFish });
          }
          const splashCount = 6 + Math.floor(Math.random() * 3); // 6〜8粒
          for (let d = 0; d < splashCount; d++) {
            f.droplets.push({
              x: entryX + (Math.random() - 0.5) * 0.006,
              y: f.y,
              vx: (Math.random() - 0.5) * 0.032,
              vy: -(0.024 + Math.random() * 0.028),
              age: 0,
              life: 0.44 + Math.random() * 0.22,
              rot: (Math.random() - 0.5) * Math.PI,
              rx: 1.8 + Math.random() * 1.4,
              ry: 0.8 + Math.random() * 0.55,
              warm: Math.random() < 0.68,
              golden: isGoldenFish,
            });
          }
          if (typeof onFishSplashCallback === "function") {
            onFishSplashCallback(entryX);
          }
        }
        if (!f.demoFrozen && f.t >= 1) {
          f.active = false;
        } else {
          const fx = rect.drawX + rect.drawW * (f.x + f.dir * f.arcW * f.t);
          const arc = computeFishArcY(f, rect);
          drawFishWaterReflection(ctx2d, fx, arc.waterY, arc.fy, f, rect, scale, p, waterBounds, worldTimeSec, lakeBreath);
          drawFishSprite(ctx2d, fx, arc.fy, arc.waterY, f, rect, scale, p);
          if (f.isGolden) {
            drawGoldenFishShimmer(ctx2d, fx, arc.fy, arc.waterY, arc.drawSize, f, scale, p, sun, tSec);
          }
        }
      }

      // 3c. 油彩筆致の水しぶき粒（黄金の一瞬は空中で宝石のようにゆったり滞空）
      for (let i = f.droplets.length - 1; i >= 0; i--) {
        const dp = f.droplets[i];
        if (!f.demoFrozen) {
          dp.age += worldDSec;
          if (dp.age >= dp.life) {
            f.droplets.splice(i, 1);
            continue;
          }
          dp.x += dp.vx * worldDSec;
          dp.y += dp.vy * worldDSec;
          dp.vy += 0.095 * worldDSec;
        }
        drawOilDroplet(ctx2d, rect.drawX + rect.drawW * dp.x, rect.drawY + rect.drawH * dp.y, dp, scale, p);
      }

      // 3d. 黄金の一瞬の極淡い朝光の空気ヴェール（窓開口部内へそっと息づく温もり）
      if (goldenHush > 0.01) {
        ctx2d.save();
        ctx2d.globalCompositeOperation = "screen";
        ctx2d.fillStyle = `rgba(255, 246, 222, ${(goldenHush * 0.055).toFixed(3)})`;
        ctx2d.fillRect(waterBounds.left, waterBounds.winTop, waterBounds.right - waterBounds.left, waterBounds.waterBottom - waterBounds.winTop);
        ctx2d.restore();
      }

      ctx2d.restore();

      // 4. 厚塗り油彩小鳥24コマ透過スプライトによる滑らかな飛翔・着地・留まりアニメーション＆実シルエット投影影
      const b = motionState.bird;
      const shouldExist = (b.forceVisible || p >= 0.42) && !windowClosed;
      if (shouldExist && b.mode === "absent") {
        b.mode = "flying_in";
        b.flightT = 0;
        b.wingElapsed = 0;
        b.startX = 0.40;
        b.startY = 0.13;
        b.x = 0.40;
        b.y = 0.13;
        b.scale = 0.38;
        b.facing = 1;
      }

      const flightSheetReady = Boolean(birdFlightSheetImg && birdFlightSheetImg.complete && birdFlightSheetImg.naturalWidth > 0);
      const perchedSheetReady = Boolean(birdPerchedSheetImg && birdPerchedSheetImg.complete && birdPerchedSheetImg.naturalWidth > 0);
      const preenSheetReady = Boolean(birdPreenSheetImg && birdPreenSheetImg.complete && birdPreenSheetImg.naturalWidth > 0);

      if (b.mode !== "absent") {
        const baseBirdSize = rect.drawH * 0.24;
        const dSec = dt * 0.001;
        const flightDSec = (dt * lerp(1.0, worldTimeScale, 0.50)) * 0.001;

        if (b.mode === "flying_in" && flightSheetReady) {
          if (!b.demoFrozen) {
            // 2.8秒で中央開口部上空(0.40, 0.13)から緩やかな弧を描いて下窓台(0.255, 0.964)へ着地
            b.flightT += flightDSec / 2.80;
            b.wingElapsed += flightDSec;
            const pose = computeFlightInPose(b.startX, b.startY, b.flightT, rect);
            b.x = pose.x;
            b.y = pose.y;
            b.scale = pose.scale;
            b.facing = 1;
          }
          const ft = clamp01(b.flightT);
          const pose = computeFlightInPose(b.startX, b.startY, ft, rect);
          let cell;
          if (b.demoFixedCell) {
            cell = b.demoFixedCell;
          } else if (ft >= 0.94) {
            cell = BIRD_LAND_SETTLE;
          } else if (ft >= 0.87) {
            cell = BIRD_LAND_FOLD;
          } else if (ft >= 0.80) {
            cell = BIRD_LAND_TOUCHDOWN;
          } else if (ft >= 0.72) {
            cell = BIRD_LAND_BRAKE;
          } else {
            cell = BIRD_FLY_CYCLE[Math.floor(b.wingElapsed / 0.0625) % 8];
          }

          // ft=0.72..0.80 でアンカーと傾きを連続補間して着地ワープを完全ゼロ化
          const landT = clamp01((ft - 0.72) / 0.08);
          const landE = easeInOutSine(landT);
          const anchorY = lerp(0.5, 0.915, landE);
          const rot = lerp(pose.pitch, 0.075, landE);
          const drawSize = baseBirdSize * b.scale;
          const bobWeight = 1.0 - landE;
          const bobPx = b.demoFrozen ? 0 : (Math.sin((b.wingElapsed / 0.5) * Math.PI * 2) * drawSize * 0.018 * bobWeight);
          const px = rect.drawX + rect.drawW * b.x;
          const py = rect.drawY + rect.drawH * b.y + bobPx;

          const flightRes = resolveBirdSheetAndSlot("flight", b.isGolden);
          if (ft > 0.65) {
            const approachT = clamp01((ft - 0.65) / 0.35);
            const contactAoAlpha = clamp01((ft - 0.80) / 0.16);
            drawPainterlyBirdShadow(ctx2d, flightRes.sheet, cell, px, py, drawSize, p, sun, rect, {
              facing: b.facing,
              anchorY,
              rotation: rot,
              approachAlpha: approachT * approachT,
              contactAoAlpha,
            });
          }

          drawBirdSpriteCell(ctx2d, flightRes.sheet, cell, px, py, drawSize, p, {
            cacheSlot: flightRes.slot,
            anchorY,
            rotation: rot,
            facing: b.facing,
          });
          if (b.isGolden) {
            drawGoldenBirdShimmer(ctx2d, px, py, drawSize, p, sun, tSec, scale, {
              facing: b.facing,
              anchorY,
              lively: true,
            });
          }
          if (!b.demoFrozen && ft >= 1) {
            b.mode = "perched";
            b.x = 0.255;
            b.y = 0.964;
            b.scale = 1.0;
            b.facing = 1;
            b.preenActive = false;
            b.preenElapsed = 0;
            b.nextPreenAt = 10000 + Math.random() * 6000;
          }
        } else if (b.mode === "flying_out" && flightSheetReady) {
          // 1.8秒で着地位置から中央開口部右上の空(0.58, 0.12)へ16fps 8コマ羽ばたきで飛び上がる
          b.flightT += flightDSec / 1.80;
          b.wingElapsed += flightDSec;
          const ft = clamp01(b.flightT);
          const pose = computeFlightOutPose(b.startX, b.startY, ft, rect);
          b.x = pose.x;
          b.y = pose.y;
          b.scale = pose.scale;
          b.facing = 1;
          const cell = BIRD_FLY_CYCLE[Math.floor(b.wingElapsed / 0.0625) % 8];
          const drawSize = baseBirdSize * b.scale;
          const bobPx = Math.sin((b.wingElapsed / 0.5) * Math.PI * 2) * drawSize * 0.018;
          const px = rect.drawX + rect.drawW * b.x;
          const py = rect.drawY + rect.drawH * b.y + bobPx;
          const outRes = resolveBirdSheetAndSlot("flight", b.isGolden);
          drawBirdSpriteCell(ctx2d, outRes.sheet, cell, px, py, drawSize, p, {
            cacheSlot: outRes.slot,
            anchorY: 0.5,
            rotation: pose.pitch,
            facing: 1,
          });
          if (b.isGolden) {
            drawGoldenBirdShimmer(ctx2d, px, py, drawSize, p, sun, tSec, scale, {
              facing: 1,
              anchorY: 0.5,
              lively: true,
            });
          }
          if (ft >= 1) b.mode = "absent";
        } else if (b.mode === "perched" && (perchedSheetReady || preenSheetReady)) {
          if (!b.demoFrozen) {
            // 音声の音節オンセット同期タイムライン進行
            if (b.singDisplayHold > 0) {
              b.singDisplayHold = Math.max(0, b.singDisplayHold - dSec);
            }
            if (b.singTimer > 0) {
              b.singElapsed += dSec;
              b.singTimer = Math.max(0, b.singTimer - dSec);
              if (b.singTimer <= 0) {
                b.singSyllables = null;
                b.singElapsed = 0;
                b.singDisplayCell = null;
                b.singDisplayHold = 0;
              }
            }
            // 羽繕い＆もふもふ羽震わせシーケンス進行（黄金の一瞬は世界時間 worldDt に同期してゆったり動く）
            if (b.preenActive) {
              b.preenElapsed += worldDSec;
              if (b.preenElapsed >= BIRD_PREEN_TOTAL_DUR) {
                b.preenActive = false;
                b.preenElapsed = 0;
                b.nextPreenAt = 14000 + Math.random() * 14000;
              }
            } else {
              // 3段階まばたき（4〜8秒に1回、0.185秒: 0.045半 -> 0.095全 -> 0.045半）
              if (b.blinkTimer > 0) {
                b.blinkElapsed += worldDSec;
                b.blinkTimer = Math.max(0, b.blinkTimer - worldDSec);
                if (b.blinkTimer <= 0) b.blinkElapsed = 0;
              } else {
                b.nextBlinkAt -= worldDt;
                if (b.nextBlinkAt <= 0) {
                  b.blinkTimer = 0.185;
                  b.blinkElapsed = 0;
                  b.nextBlinkAt = 4000 + Math.random() * 4000;
                }
              }
              // 4段階首傾げ（6〜11秒に1回、1.4〜2.4秒: 0.12s×3段上昇→保持→0.12s×3段下降）
              if (b.lookTimer > 0) {
                b.lookElapsed += worldDSec;
                b.lookTimer = Math.max(0, b.lookTimer - worldDSec);
                if (b.lookTimer <= 0) b.lookElapsed = 0;
              } else {
                b.nextLookAt -= worldDt;
                if (b.nextLookAt <= 0) {
                  b.lookTimer = 1.4 + Math.random() * 1.0;
                  b.lookElapsed = 0;
                  b.nextLookAt = 6000 + Math.random() * 5000;
                }
              }
              // さりげない生命感（胸の膨らみ [2,1] または前傾 [3,1]）
              if (b.idleLifeTimer > 0) {
                b.idleLifeTimer = Math.max(0, b.idleLifeTimer - worldDSec);
                if (b.idleLifeTimer <= 0) b.idleLifeCell = null;
              } else if (b.singTimer <= 0 && b.blinkTimer <= 0 && b.lookTimer <= 0) {
                // 自然な羽繕いトリガー（14〜28秒間隔・初回は着地後10〜16秒）
                if (preenSheetReady) {
                  b.nextPreenAt -= worldDt;
                  if (b.nextPreenAt <= 0) {
                    b.preenActive = true;
                    b.preenElapsed = 0;
                  }
                }
                if (!b.preenActive) {
                  b.nextIdleLifeAt -= worldDt;
                  if (b.nextIdleLifeAt <= 0) {
                    const isInhale = Math.random() < 0.55;
                    b.idleLifeCell = isInhale ? BIRD_PERCH_INHALE : BIRD_PERCH_LEAN;
                    b.idleLifeTimer = isInhale ? (0.55 + Math.random() * 0.30) : (0.75 + Math.random() * 0.40);
                    b.nextIdleLifeAt = 5500 + Math.random() * 6500;
                  }
                }
              }
            }
          }
          const usePreen = (b.demoFixedSheet === "preen" || b.preenActive) && preenSheetReady;
          if (usePreen || perchedSheetReady) {
            const perchedRes = resolveBirdSheetAndSlot(usePreen ? "preen" : "perched", b.isGolden);
            const activeSheet = perchedRes.sheet;
            const activeSlot = perchedRes.slot;
            const cell = usePreen
              ? (b.demoFixedCell || resolvePreenBirdCell(b.preenElapsed))
              : resolvePerchedBirdCell(b);
            const isShake = usePreen && cell[1] === 2 && (cell[0] === 1 || cell[0] === 2);
            const px = rect.drawX + rect.drawW * b.x;
            const py = rect.drawY + rect.drawH * b.y;
            const breatheScaleY = (b.demoFrozen || isShake)
              ? 1.0
              : (1.0 + (usePreen ? 0.003 : 0.005) * Math.sin(worldTimeSec * 2.1));
            drawPainterlyBirdShadow(ctx2d, activeSheet, cell, px, py, baseBirdSize, p, sun, rect, {
              facing: 1,
              anchorY: 0.915,
              rotation: 0.075,
              approachAlpha: 1.0,
              contactAoAlpha: 1.0,
            });
            drawBirdSpriteCell(ctx2d, activeSheet, cell, px, py, baseBirdSize, p, {
              cacheSlot: activeSlot,
              anchorY: 0.915,
              rotation: 0.075,
              scaleY: breatheScaleY,
              facing: 1,
            });
            if (b.isGolden) {
              drawGoldenBirdShimmer(ctx2d, px, py, baseBirdSize, p, sun, tSec, scale, {
                facing: 1,
                anchorY: 0.915,
                lively: usePreen || b.singTimer > 0,
              });
            }
          }
        }
      }

      recordPerfSample(performance.now() - perfStart, w, h);
      motionRafId = requestAnimationFrame(drawMotion);
    }

    function renderStaticBirdFrame() {
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);
      if (windowClosed) return;
      const baseImg = imgs[0];
      const imgW = (baseImg && baseImg.naturalWidth) ? baseImg.naturalWidth : 2752;
      const imgH = (baseImg && baseImg.naturalHeight) ? baseImg.naturalHeight : 1536;
      const rect = computeCoverRect(imgW, imgH, w, h);
      const scale = w / 1100;
      const p = displayProgress;
      const sun = computeSunOptics(p, rect);

      // 検証用静止魚＆屈折波紋（reducedMotion 時も6角形湖面クリップで撮影可能にする）
      const f = motionState.fish;
      if (f && f.active && f.demoFrozen) {
        const waterBounds = buildWindowLakeGeometry(rect, w, scale);
        waterBounds.sunX = sun.sunX;
        const hasWater = (Math.abs(p - cachedProgress) > 0.004 || cachedW !== w || cachedH !== h)
          ? rebuildWaterCache(w, h, p)
          : (cachedProgress >= 0);
        ctx2d.save();
        clipLakeHexPolygon(ctx2d, waterBounds, waterBounds.winTop);
        if (motionState.ripples.length > 0) {
          const hasWaterPixels = hasWater && ensureWaterPixelData(waterBounds);
          ctx2d.save();
          clipLakeHexPolygon(ctx2d, waterBounds, waterBounds.waterTop);
          for (let i = 0; i < motionState.ripples.length; i++) {
            const rp = motionState.ripples[i];
            drawRefractiveOilRipple(
              ctx2d,
              hasWaterPixels ? waterCache : null,
              rect.drawX + rect.drawW * rp.x,
              rect.drawY + rect.drawH * rp.y,
              rp,
              scale,
              p,
              waterBounds,
              0
            );
          }
          ctx2d.restore();
        }
        const fx = rect.drawX + rect.drawW * (f.x + f.dir * f.arcW * f.t);
        const arc = computeFishArcY(f, rect);
        drawFishWaterReflection(ctx2d, fx, arc.waterY, arc.fy, f, rect, scale, p, waterBounds, 0);
        drawFishSprite(ctx2d, fx, arc.fy, arc.waterY, f, rect, scale, p);
        if (f.isGolden) {
          drawGoldenFishShimmer(ctx2d, fx, arc.fy, arc.waterY, arc.drawSize, f, scale, p, sun, 0);
        }
        for (let i = 0; i < f.droplets.length; i++) {
          const dp = f.droplets[i];
          drawOilDroplet(ctx2d, rect.drawX + rect.drawW * dp.x, rect.drawY + rect.drawH * dp.y, dp, scale, p);
        }
        ctx2d.restore();
      }

      if (displayProgress >= 0.42 || motionState.bird.forceVisible) {
        const b = motionState.bird;
        const baseBirdSize = rect.drawH * 0.24;
        const isFly = b.mode === "flying_in";
        const isPreen = !isFly && (b.demoFixedSheet === "preen" || b.preenActive);
        const res = resolveBirdSheetAndSlot(isFly ? "flight" : (isPreen ? "preen" : "perched"), b.isGolden);
        const useSheet = res.sheet;
        if (useSheet && useSheet.complete && useSheet.naturalWidth > 0) {
          if (isFly) {
            const ft = clamp01(b.flightT);
            const pose = computeFlightInPose(b.startX, b.startY, ft, rect);
            let cell;
            if (b.demoFixedCell) cell = b.demoFixedCell;
            else if (ft >= 0.94) cell = BIRD_LAND_SETTLE;
            else if (ft >= 0.87) cell = BIRD_LAND_FOLD;
            else if (ft >= 0.80) cell = BIRD_LAND_TOUCHDOWN;
            else if (ft >= 0.72) cell = BIRD_LAND_BRAKE;
            else cell = BIRD_FLY_CYCLE[0];
            const landT = clamp01((ft - 0.72) / 0.08);
            const landE = easeInOutSine(landT);
            const anchorY = lerp(0.5, 0.915, landE);
            const rot = lerp(pose.pitch, 0.075, landE);
            const drawSize = baseBirdSize * b.scale;
            const px = rect.drawX + rect.drawW * b.x;
            const py = rect.drawY + rect.drawH * b.y;
            if (ft > 0.65) {
              const approachT = clamp01((ft - 0.65) / 0.35);
              const contactAoAlpha = clamp01((ft - 0.80) / 0.16);
              drawPainterlyBirdShadow(ctx2d, useSheet, cell, px, py, drawSize, p, sun, rect, {
                facing: b.facing,
                anchorY,
                rotation: rot,
                approachAlpha: approachT * approachT,
                contactAoAlpha,
              });
            }
            drawBirdSpriteCell(ctx2d, useSheet, cell, px, py, drawSize, p, {
              cacheSlot: res.slot,
              anchorY,
              rotation: rot,
              facing: b.facing,
            });
            if (b.isGolden) {
              drawGoldenBirdShimmer(ctx2d, px, py, drawSize, p, sun, 0.5, scale, {
                facing: b.facing,
                anchorY,
                lively: true,
              });
            }
          } else {
            const cell = b.demoFixedCell || (isPreen ? resolvePreenBirdCell(b.preenElapsed) : BIRD_PERCH_IDLE);
            const px = rect.drawX + rect.drawW * 0.255;
            const py = rect.drawY + rect.drawH * 0.964;
            drawPainterlyBirdShadow(ctx2d, useSheet, cell, px, py, baseBirdSize, p, sun, rect, {
              facing: 1,
              anchorY: 0.915,
              rotation: 0.075,
              approachAlpha: 1.0,
              contactAoAlpha: 1.0,
            });
            drawBirdSpriteCell(ctx2d, useSheet, cell, px, py, baseBirdSize, p, {
              cacheSlot: res.slot,
              anchorY: 0.915,
              rotation: 0.075,
              facing: 1,
            });
            if (b.isGolden) {
              drawGoldenBirdShimmer(ctx2d, px, py, baseBirdSize, p, sun, 0.5, scale, {
                facing: 1,
                anchorY: 0.915,
                lively: isPreen || b.singTimer > 0,
              });
            }
          }
        }
      }
    }

    motionState.renderStaticBirdFrame = renderStaticBirdFrame;
    motionState.clearGoldenHush = clearGoldenHush;
    motionDrawFn = drawMotion;
    ensureMotionLoop();
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clearGoldenHush();
      else ensureMotionLoop();
    });
  }

  function samplePalette(progress, brightness) {
    const p = Math.max(0, Math.min(1, progress || 0));
    const br = Math.max(0.70, Math.min(1.15, brightness || 1.0));
    let s0 = STOPS[0];
    let s1 = STOPS[STOPS.length - 1];
    for (let i = 0; i < STOPS.length - 1; i++) {
      if (p >= STOPS[i].p && p <= STOPS[i + 1].p) {
        s0 = STOPS[i];
        s1 = STOPS[i + 1];
        break;
      }
    }
    const t = s1.p === s0.p ? 0 : (p - s0.p) / (s1.p - s0.p);
    return {
      p,
      br,
      skySample: scaleRgb(lerpRgb(s0.skySample, s1.skySample, t), br),
      card: scaleRgb(lerpRgb(s0.card, s1.card, t), br),
      topbar: scaleRgb(lerpRgb(s0.topbar, s1.topbar, t), br),
      accent: lerpRgb(s0.accent, s1.accent, t),
    };
  }

  function computeCircadianFilter(brightness) {
    if (!circadianLight) return `brightness(${brightness.toFixed(2)})`;
    const hour = new Date().getHours();
    if (hour >= 20 || hour < 5) {
      return `brightness(${(brightness * 0.94).toFixed(2)}) sepia(0.16) saturate(0.92)`;
    }
    if (hour >= 17 && hour < 20) {
      return `brightness(${(brightness * 0.97).toFixed(2)}) sepia(0.08)`;
    }
    return `brightness(${brightness.toFixed(2)})`;
  }

  function renderFrame(progress, brightness) {
    const pal = samplePalette(progress, brightness);
    const cardAlpha = 0.86;
    const effectiveCardBg = blendOver(pal.card, cardAlpha, pal.skySample);
    const fg = [248, 242, 232];
    const muted = [198, 190, 180];
    const border = "rgba(248, 242, 232, 0.20)";
    const topbarFg = [248, 242, 232];

    const sunBoost = clamp01((pal.p - 0.55) / 0.45);
    const shadowTight = Math.min(1, 0.86 + pal.p * 0.12 + sunBoost * 0.02).toFixed(3);
    const shadowMid = (0.64 + sunBoost * 0.28).toFixed(3);
    const shadowWide = Math.min(0.92, 0.54 + pal.p * 0.22 + sunBoost * 0.16).toFixed(3);
    const shadowSunHalo = (sunBoost * 0.68).toFixed(3);

    // 朝焼けの中盤から直近の確定段落だけを補う。古い段落のフェードは変えない。
    const sunriseLift = clamp01((pal.p - 0.25) / 0.30);
    const brightnessLift = clamp01((pal.br - 0.70) / 0.30);
    const latestPastOpacity = (0.70 + 0.12 * sunriseLift * brightnessLift).toFixed(3);

    const root = document.documentElement.style;
    root.setProperty("--latest-past-opacity", latestPastOpacity);
    root.setProperty("--bg", toCssRgb(effectiveCardBg));
    root.setProperty("--card-bg", toCssRgba(pal.card, cardAlpha));
    root.setProperty("--sun-contrast-boost", sunBoost.toFixed(3));
    root.setProperty("--text-shadow-tight", `rgba(6, 9, 16, ${shadowTight})`);
    root.setProperty("--text-shadow-mid", `rgba(6, 10, 18, ${shadowMid})`);
    root.setProperty("--text-shadow-wide", `rgba(8, 12, 22, ${shadowWide})`);
    root.setProperty("--text-shadow-sun-halo", `rgba(8, 12, 22, ${shadowSunHalo})`);
    root.setProperty("--surface", toCssRgb(pal.card));
    root.setProperty("--fg", toCssRgb(fg));
    root.setProperty("--topbar-fg", toCssRgb(topbarFg));
    root.setProperty("--muted", toCssRgb(muted));
    root.setProperty("--accent", toCssRgb(pal.accent));
    root.setProperty("--accent-glow", toCssRgba(pal.accent, 0.65));
    root.setProperty("--accent-soft", toCssRgba(pal.accent, 0.24));
    root.setProperty("--border", border);
    root.setProperty("--topbar-bg", toCssRgba(pal.topbar, 0.56));
    document.body.classList.remove("dawn-light");

    const a1 = Math.max(0, Math.min(1, pal.p / 0.36));
    const a2 = Math.max(0, Math.min(1, (pal.p - 0.30) / 0.38));
    const a3 = Math.max(0, Math.min(1, (pal.p - 0.66) / 0.34));

    if (skyNodes) {
      skyNodes.stage.style.filter = computeCircadianFilter(pal.br);
      skyNodes.img0.style.opacity = "1";
      skyNodes.img1.style.opacity = a1.toFixed(4);
      skyNodes.img2.style.opacity = a2.toFixed(4);
      skyNodes.img3.style.opacity = a3.toFixed(4);

      const bloomOpacity = Math.min(0.68, 0.05 + pal.p * 0.56);
      skyNodes.sunBloom.style.opacity = bloomOpacity.toFixed(3);
      skyNodes.sunBloom.style.top = (56 - pal.p * 32).toFixed(1) + "%";
      // 固定 CSS 光芒は完全廃止し、Canvas2D の物理ボリュメトリック光芒 (godRayCanvas) へ一本化
      skyNodes.godRays.style.opacity = "0";

      if (windowClosed || closeProgress > 0) {
        renderClosingRitualFrame(closeProgress);
      }
    }

    return { progress: pal.p, effectiveCardBg, fg };
  }

  function stepAnimation() {
    rafId = null;
    const diff = targetProgress - displayProgress;
    if (Math.abs(diff) < 0.0004 || reducedMotion || document.hidden || typeof requestAnimationFrame !== "function") {
      displayProgress = targetProgress;
      renderFrame(displayProgress, currentBrightness);
      return;
    }
    displayProgress += diff * 0.10;
    renderFrame(displayProgress, currentBrightness);
    rafId = requestAnimationFrame(stepAnimation);
  }

  function applySunrise(progress, brightness, opts = {}) {
    targetProgress = Math.max(0, Math.min(1, progress || 0));
    currentBrightness = Math.max(0.70, Math.min(1.15, brightness || 1.0));
    if (typeof opts.circadianLight === "boolean") {
      circadianLight = opts.circadianLight;
    }
    if (typeof opts.reducedMotion === "boolean") {
      reducedMotion = opts.reducedMotion;
      document.body.classList.toggle("reduced-motion", reducedMotion);
      if (!reducedMotion) {
        ensureMotionLoop();
      } else if (motionState && typeof motionState.renderStaticBirdFrame === "function") {
        motionState.renderStaticBirdFrame();
      }
    }

    if (opts.immediate || reducedMotion || typeof requestAnimationFrame !== "function") {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      displayProgress = targetProgress;
      return renderFrame(displayProgress, currentBrightness);
    }
    if (!rafId) {
      rafId = requestAnimationFrame(stepAnimation);
    }
    return renderFrame(displayProgress, currentBrightness);
  }

  function setDemoBirdState(spotIdx = 0, singing = false, mode = "perched", extra = null) {
    if (!motionState) return;
    const b = motionState.bird;
    if (extra && typeof extra === "object" && typeof extra.golden === "boolean") {
      rollGoldenBird(extra.golden);
    }
    b.forceVisible = true;
    b.demoFrozen = true;
    b.demoFixedSheet = null;
    b.preenActive = false;
    b.preenElapsed = 0;
    if (mode === "flying_in") {
      b.mode = "flying_in";
      const hasFlightT = typeof extra === "number" || (extra && typeof extra.flightT === "number");
      const ft = hasFlightT
        ? clamp01(typeof extra === "number" ? extra : extra.flightT)
        : 0.45;
      b.startX = 0.40;
      b.startY = 0.13;
      b.flightT = ft;
      const pose = computeFlightInPose(b.startX, b.startY, ft, null);
      b.x = pose.x;
      b.y = pose.y;
      b.scale = pose.scale;
      b.facing = 1;
      b.wingElapsed = (extra && typeof extra.wingElapsed === "number") ? extra.wingElapsed : 0;
      b.demoFixedCell = (extra && Array.isArray(extra.cell))
        ? extra.cell
        : (hasFlightT ? null : BIRD_FLY_CYCLE[0]);
    } else if (mode === "preening") {
      b.mode = "perched";
      b.x = 0.255;
      b.y = 0.964;
      b.scale = 1.0;
      b.facing = 1;
      b.singTimer = 0;
      b.preenActive = true;
      b.preenElapsed = 0;
      b.demoFixedSheet = "preen";
      b.demoFixedCell = Array.isArray(extra)
        ? extra
        : ((extra && Array.isArray(extra.cell)) ? extra.cell : [3, 0]);
    } else {
      b.mode = mode;
      b.x = 0.255;
      b.y = 0.964;
      b.scale = 1.0;
      b.facing = 1;
      b.singTimer = singing ? 9.0 : 0;
      b.demoFixedCell = (extra && Array.isArray(extra.cell))
        ? extra.cell
        : (singing ? BIRD_PERCH_SING_55 : BIRD_PERCH_IDLE);
    }
    if (reducedMotion && typeof motionState.renderStaticBirdFrame === "function") {
      motionState.renderStaticBirdFrame();
    }
  }

  function createBreathingController(targets, getState) {
    const els = Array.isArray(targets) ? targets.filter(Boolean) : [targets].filter(Boolean);
    let idleTimer = null;
    const osReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");

    function shouldAnimate() {
      const st = getState();
      if (document.hidden || windowClosed) return false;
      if (st.isComposing || st.reducedMotion) return false;
      if (osReduced && osReduced.matches) return false;
      return true;
    }

    function stop() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      els.forEach((n) => n.classList.remove("breathing"));
    }

    /** 句読点直後はエピソード記憶検索の余韻を守るため待機を3.5秒へ延長、通常は2.5秒ポーズ閾値。 */
    function notifyActivity(afterPunctuation = false) {
      stop();
      if (!shouldAnimate()) return;
      const delayMs = afterPunctuation ? 3500 : 2500;
      idleTimer = setTimeout(() => {
        idleTimer = null;
        if (shouldAnimate()) {
          els.forEach((n) => n.classList.add("breathing"));
        }
      }, delayMs);
    }

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else notifyActivity();
    });

    return { notifyActivity, stop };
  }

  window.DawnVisuals = {
    mountSky,
    computeProgress,
    applySunrise,
    playClosingRitual,
    playWindowClose,
    setWindowCloseProgress,
    resetWindowOpen,
    rollGoldenBird,
    triggerBirdCall,
    spawnFishJump,
    setOnFishSplash,
    setOnGoldenMoment,
    setDemoBirdState,
    setDemoFishState,
    setDemoExtremeRipples,
    getPerfStats,
    createBreathingController,
  };
})();
