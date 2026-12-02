(() => {
  "use strict";

  const state = {
    token: "",
    sessionId: "",
    revision: 0,
    presentationProgress: 0,
    pastParagraphs: [],
    currentParagraph: "",
    lastSavedBody: "",
    dirty: false,
    saving: false,
    queuedSave: false,
    isComposing: false,
    retryCount: 0,
    debounceTimer: null,
    maxWaitTimer: null,
    retryTimer: null,
    uiHideTimer: null,
    scenicMode: false,
    scenicTimer: null,
    lastScenicMouseX: null,
    lastScenicMouseY: null,
    birdMilestone1: false,
    birdMilestone2: false,
    promptEntry: "自由な連想",
    promptCatName: "",
    promptCurrent: null,
    promptRecentIds: [],
    affectGroup: "静か・穏やか",
    affectLabel: "",
    initialAffectLabel: "",
    postAffectExpanded: false,
    lastClosingSentence: "",
    lastKeyTs: 0,
    lastHoldMs: 85,
    keyDownAt: {},
    cognitivePauseCount: 0,
    backspaceCount: 0,
    totalKeyCount: 0,
    recentKeyIsBs: [],
    bsBrakeShown: false,
    sessionStartedTs: Date.now(),
    favoritePromptIds: (() => {
      try { return JSON.parse(localStorage.getItem("dawn_fav_prompts_v1") || "[]"); } catch { return []; }
    })(),
    customPrompts: (() => {
      try {
        const raw = JSON.parse(localStorage.getItem("dawn_custom_prompts_v1") || "[]");
        return Array.isArray(raw) ? raw.filter((x) => x && typeof x.text === "string" && x.text.trim()) : [];
      } catch {
        return [];
      }
    })(),
    facilitatorTimer: null,
    settings: {
      paragraphRestriction: true,
      fadeEnabled: true,
      fontFamily: "serif",
      fontSizePx: 20,
      textWidthPct: 44,
      soundEnabled: true,
      soundPlayMode: "melody",
      soundVolume: 0.55,
      soundPattern: "dawn_piano",
      musicMood: "morning_hymn",
      birdEnabled: true,
      ambientEnabled: false,
      autoHideUi: true,
      hideCharCount: false,
      circadianLight: true,
      adaptivePrompt: true,
      habitAnchor: "",
      brightness: 1.0,
      reducedMotion: false,
    },
  };

  const el = {
    dawnSky: document.getElementById("dawnSky"),
    windowBreathHalo: document.getElementById("windowBreathHalo"),
    writingSurface: document.getElementById("writingSurface"),
    topbar: document.querySelector(".topbar"),
    charCounter: document.getElementById("charCounter"),
    saveStatus: document.getElementById("saveStatus"),
    promptBtn: document.getElementById("promptBtn"),
    muteToggleBtn: document.getElementById("muteToggleBtn"),
    errorBanner: document.getElementById("errorBanner"),
    errorMessage: document.getElementById("errorMessage"),
    retryBtn: document.getElementById("retryBtn"),
    copyBackupBtn: document.getElementById("copyBackupBtn"),
    resumeView: document.getElementById("resumeView"),
    resumeAnchorNote: document.getElementById("resumeAnchorNote"),
    draftList: document.getElementById("draftList"),
    startNewBtn: document.getElementById("startNewBtn"),
    editorView: document.getElementById("editorView"),
    promptHint: document.getElementById("promptHint"),
    promptHintText: document.getElementById("promptHintText"),
    promptNextInlineBtn: document.getElementById("promptNextInlineBtn"),
    promptCloseInlineBtn: document.getElementById("promptCloseInlineBtn"),
    restrictedContainer: document.getElementById("restrictedContainer"),
    pastParagraphs: document.getElementById("pastParagraphs"),
    cycleSeedBtn: document.getElementById("cycleSeedBtn"),
    currentInput: document.getElementById("currentInput"),
    freeContainer: document.getElementById("freeContainer"),
    fullEditor: document.getElementById("fullEditor"),
    completedView: document.getElementById("completedView"),
    completedMeta: document.getElementById("completedMeta"),
    reflectionMirror: document.getElementById("reflectionMirror"),
    postAffectBox: document.getElementById("postAffectBox"),
    postAffectLabel: document.getElementById("postAffectLabel"),
    postAffectMoreBtn: document.getElementById("postAffectMoreBtn"),
    postAffectChips: document.getElementById("postAffectChips"),
    completedPreview: document.getElementById("completedPreview"),
    ifThenInput: document.getElementById("ifThenInput"),
    sealIfThenBtn: document.getElementById("sealIfThenBtn"),
    ifThenStatus: document.getElementById("ifThenStatus"),
    copyCompletedBtn: document.getElementById("copyCompletedBtn"),
    exportLink: document.getElementById("exportLink"),
    newAfterCompleteBtn: document.getElementById("newAfterCompleteBtn"),
    shutdownBtn: document.getElementById("shutdownBtn"),
    shutdownView: document.getElementById("shutdownView"),
    shutdownHint: document.getElementById("shutdownHint"),
    closeTabBtn: document.getElementById("closeTabBtn"),
    completeBtn: document.getElementById("completeBtn"),
    settingsBtn: document.getElementById("settingsBtn"),
    settingsDrawer: document.getElementById("settingsDrawer"),
    closeSettingsBtn: document.getElementById("closeSettingsBtn"),
    shutdownFromSettingsBtn: document.getElementById("shutdownFromSettingsBtn"),
    promptDrawer: document.getElementById("promptDrawer"),
    closePromptBtn: document.getElementById("closePromptBtn"),
    lastClosingBtn: document.getElementById("lastClosingBtn"),
    entryAffectBtn: document.getElementById("entryAffectBtn"),
    entryFreeBtn: document.getElementById("entryFreeBtn"),
    entryDeepBtn: document.getElementById("entryDeepBtn"),
    entryFavBtn: document.getElementById("entryFavBtn"),
    promptAffectPane: document.getElementById("promptAffectPane"),
    promptCatalogPane: document.getElementById("promptCatalogPane"),
    affectGroupList: document.getElementById("affectGroupList"),
    affectGrid: document.getElementById("affectGrid"),
    defusionBtn: document.getElementById("defusionBtn"),
    clearAffectBtn: document.getElementById("clearAffectBtn"),
    promptCatList: document.getElementById("promptCatList"),
    promptPreviewText: document.getElementById("promptPreviewText"),
    promptFavToggleBtn: document.getElementById("promptFavToggleBtn"),
    promptShuffleBtn: document.getElementById("promptShuffleBtn"),
    promptApplyBtn: document.getElementById("promptApplyBtn"),
    customPromptBox: document.getElementById("customPromptBox"),
    customPromptInput: document.getElementById("customPromptInput"),
    customPromptAddBtn: document.getElementById("customPromptAddBtn"),
    customPromptList: document.getElementById("customPromptList"),
    optRestriction: document.getElementById("optRestriction"),
    optFade: document.getElementById("optFade"),
    optFont: document.getElementById("optFont"),
    optAutoHideUi: document.getElementById("optAutoHideUi"),
    optHideCharCount: document.getElementById("optHideCharCount"),
    optAdaptivePrompt: document.getElementById("optAdaptivePrompt"),
    optHabitAnchor: document.getElementById("optHabitAnchor"),
    optCircadian: document.getElementById("optCircadian"),
    optSize: document.getElementById("optSize"),
    optSizeLabel: document.getElementById("optSizeLabel"),
    optTextWidth: document.getElementById("optTextWidth"),
    optTextWidthLabel: document.getElementById("optTextWidthLabel"),
    optBrightness: document.getElementById("optBrightness"),
    optBrightnessLabel: document.getElementById("optBrightnessLabel"),
    optSound: document.getElementById("optSound"),
    optSoundPlayMode: document.getElementById("optSoundPlayMode"),
    optSoundPattern: document.getElementById("optSoundPattern"),
    optMusicMood: document.getElementById("optMusicMood"),
    optVolume: document.getElementById("optVolume"),
    optVolumeLabel: document.getElementById("optVolumeLabel"),
    optBird: document.getElementById("optBird"),
    optAmbient: document.getElementById("optAmbient"),
    testTypeSoundBtn: document.getElementById("testTypeSoundBtn"),
    testDropSoundBtn: document.getElementById("testDropSoundBtn"),
    optReducedMotion: document.getElementById("optReducedMotion"),
  };

  // 2段階・高解像度感情ラベリング（DAWN_AFFECT_LABELS の12語を4質感グループ×3語へ分類）
  const AFFECT_GROUPS = [
    { name: "静か・穏やか", labels: ["穏やかな余韻", "心地よい疲労", "ただ静かにここにいる"] },
    { name: "もやもや・不安", labels: ["ぼんやり半覚醒", "言葉にならないモヤモヤ", "漠然とした不安"] },
    { name: "焦り・重だるさ", labels: ["焦燥感", "心の重だるさ", "やりきれない憤り"] },
    { name: "冴えている", labels: ["静かな期待", "頭が冴えている", "小さな達成感"] },
  ];

  window.DawnVisuals.mountSky(el.dawnSky);
  window.DawnAudio.setOnBirdChirp((kind, syllables) => {
    window.DawnVisuals.triggerBirdCall(false, kind, syllables);
  });
  window.DawnVisuals.setOnFishSplash((normX) => {
    window.DawnAudio.playFishSplash(normX);
  });
  if (typeof window.DawnVisuals.setOnGoldenMoment === "function" && typeof window.DawnAudio.setGoldenMomentHush === "function") {
    window.DawnVisuals.setOnGoldenMoment((intensity) => {
      window.DawnAudio.setGoldenMomentHush(intensity);
    });
  }

  const breathing = window.DawnVisuals.createBreathingController(
    [el.windowBreathHalo, el.writingSurface],
    () => ({
      isComposing: state.isComposing,
      reducedMotion: Boolean(state.settings.reducedMotion),
    })
  );

  // 景色観覧モード（25秒完全無操作で文字・UIのみを静かに隠し、打鍵・クリックで1文字目も欠かさず即時復帰）
  const SCENIC_IDLE_MS = 25000;

  function canEnterScenicMode() {
    return Boolean(
      !document.hidden &&
      !state.isComposing &&
      el.editorView && !el.editorView.classList.contains("hidden") &&
      el.settingsDrawer && el.settingsDrawer.classList.contains("hidden") &&
      el.promptDrawer && el.promptDrawer.classList.contains("hidden") &&
      el.errorBanner && el.errorBanner.classList.contains("hidden")
    );
  }

  function clearScenicTimer() {
    if (state.scenicTimer) {
      clearTimeout(state.scenicTimer);
      state.scenicTimer = null;
    }
  }

  function enterScenicMode(force = false) {
    if (!force && !canEnterScenicMode()) return false;
    clearScenicTimer();
    state.scenicMode = true;
    document.body.classList.add("scenic-mode");
    return true;
  }

  function exitScenicMode(focusEditor = false) {
    const wasScenic = state.scenicMode;
    if (wasScenic) {
      state.scenicMode = false;
      document.body.classList.remove("scenic-mode");
    }
    if (
      focusEditor &&
      wasScenic &&
      el.editorView && !el.editorView.classList.contains("hidden") &&
      el.settingsDrawer && el.settingsDrawer.classList.contains("hidden") &&
      el.promptDrawer && el.promptDrawer.classList.contains("hidden")
    ) {
      const target = state.settings.paragraphRestriction ? el.currentInput : el.fullEditor;
      if (target && typeof target.focus === "function") {
        try { target.focus({ preventScroll: true }); } catch { target.focus(); }
      }
    }
  }

  function scheduleScenicIdle() {
    clearScenicTimer();
    if (!canEnterScenicMode()) return;
    state.scenicTimer = setTimeout(() => {
      state.scenicTimer = null;
      enterScenicMode(false);
    }, SCENIC_IDLE_MS);
  }

  function notifyScenicActivity(focusEditor = false) {
    if (state.scenicMode) {
      exitScenicMode(focusEditor);
    }
    scheduleScenicIdle();
  }

  window.addEventListener("keydown", () => {
    notifyScenicActivity(false);
  }, true);

  window.addEventListener("pointerdown", () => {
    notifyScenicActivity(true);
  }, true);

  window.addEventListener("wheel", () => {
    notifyScenicActivity(false);
  }, { passive: true });

  window.addEventListener("mousemove", (e) => {
    if (state.lastScenicMouseX === null || state.lastScenicMouseY === null) {
      state.lastScenicMouseX = e.clientX;
      state.lastScenicMouseY = e.clientY;
      return;
    }
    const dist = Math.hypot(e.clientX - state.lastScenicMouseX, e.clientY - state.lastScenicMouseY);
    if (dist >= 14) {
      state.lastScenicMouseX = e.clientX;
      state.lastScenicMouseY = e.clientY;
      notifyScenicActivity(false);
    }
  }, { passive: true });

  window.addEventListener("input", () => {
    notifyScenicActivity(false);
  }, true);

  window.addEventListener("compositionstart", () => {
    clearScenicTimer();
    exitScenicMode(false);
  }, true);

  window.addEventListener("compositionend", () => {
    notifyScenicActivity(false);
  }, true);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearScenicTimer();
      exitScenicMode(false);
    } else {
      scheduleScenicIdle();
    }
  });

  window.DawnScenic = {
    enter: enterScenicMode,
    exit: exitScenicMode,
    isActive: () => Boolean(state.scenicMode),
  };

  const IME_TYPING_CODE_RE = /^(Key[A-Z]|Digit[0-9]|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|IntlRo|IntlYen)$/;

  function isMusicalTypingKey(e) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false;
    // 日本語 IME 変換中（Windows では key === "Process" / keyCode === 229）も文字キー1打鍵ごとに鳴らす
    if (e.isComposing || state.isComposing || e.key === "Process" || e.keyCode === 229) {
      return IME_TYPING_CODE_RE.test(e.code || "");
    }
    return typeof e.key === "string" && e.key.length === 1 && e.key !== " ";
  }

  function newId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "dawn-" + Date.now() + "-" + Math.random().toString(16).slice(2, 10);
  }

  function getFullBody() {
    if (!state.settings.paragraphRestriction) {
      return el.fullEditor.value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    }
    if (state.pastParagraphs.length === 0) {
      return state.currentParagraph;
    }
    return state.pastParagraphs.join("\n") + "\n" + state.currentParagraph;
  }

  function updatePromptButtonLabel() {
    if (!el.promptBtn) return;
    el.promptBtn.textContent = state.affectLabel ? `きっかけ · ${state.affectLabel}` : "きっかけ";
  }

  function updateCycleSeedVisibility() {
    if (!el.cycleSeedBtn) return;
    const isEmptyFirstLine = el.currentInput.value === "" && state.pastParagraphs.length === 0;
    el.cycleSeedBtn.classList.toggle("is-hidden", !isEmptyFirstLine);
    const row = el.cycleSeedBtn.parentElement;
    if (row && row.classList.contains("cycle-seed-row")) {
      row.classList.toggle("is-hidden", !isEmptyFirstLine);
    }
  }

  function loadBodyIntoModel(text) {
    const normalized = (text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const parts = normalized.split("\n");
    state.currentParagraph = parts.pop() || "";
    state.pastParagraphs = parts;
    el.currentInput.value = state.currentParagraph;
    el.fullEditor.value = normalized;
    renderParagraphs();
    autoResize(el.currentInput);
    updateCycleSeedVisibility();
  }

  function renderParagraphs() {
    el.pastParagraphs.textContent = "";
    // 画面ピッタリ（100dvh固定）に収めるため、表示は直近4段落のみ（本文データには全段落を完全保持）
    const visible = state.pastParagraphs.slice(-4);
    const total = visible.length;
    visible.forEach((line, idx) => {
      const p = document.createElement("p");
      p.className = "past-para";
      if (!state.settings.fadeEnabled) {
        p.classList.add("no-fade");
      } else {
        const age = total - idx;
        p.classList.add(age === 1 ? "fade-1" : age === 2 ? "fade-2" : "fade-3");
      }
      p.textContent = line.length === 0 ? "\u00A0" : line;
      el.pastParagraphs.appendChild(p);
    });
  }

  function autoResize(textarea) {
    const maxPx = Math.max(120, Math.floor(window.innerHeight * 0.28));
    textarea.style.height = "auto";
    textarea.style.height = Math.min(Math.max(textarea.scrollHeight, 72), maxPx) + "px";
  }

  function showTopbarTemporarily() {
    if (!el.topbar) return;
    el.topbar.classList.remove("ui-hidden");
    if (state.uiHideTimer) {
      clearTimeout(state.uiHideTimer);
      state.uiHideTimer = null;
    }
  }

  function scheduleHideTopbar() {
    if (!el.topbar || !state.settings.autoHideUi) return;
    if (el.editorView.classList.contains("hidden")) return;
    if (!el.settingsDrawer.classList.contains("hidden") || !el.promptDrawer.classList.contains("hidden")) return;
    // すでに非表示またはカウントダウン中なら再設定しない（タイピング速度に依存せず1回でスッと消えて維持）
    if (el.topbar.classList.contains("ui-hidden") || state.uiHideTimer) return;
    state.uiHideTimer = setTimeout(() => {
      state.uiHideTimer = null;
      if (state.settings.autoHideUi && !el.editorView.classList.contains("hidden")
          && el.settingsDrawer.classList.contains("hidden") && el.promptDrawer.classList.contains("hidden")) {
        el.topbar.classList.add("ui-hidden");
      }
    }, 1100);
  }

  function cyclePlaceholderSeed() {
    const data = window.DAWN_PROMPTS;
    if (!data || !Array.isArray(data.categories)) return;
    const n1Cats = data.categories.filter((c) => c.entry === "自由な連想" && c.name !== "認知のトランジション");
    const pool = n1Cats.flatMap((c) => c.items);
    if (!pool.length) return;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    el.currentInput.placeholder = chosen.text;
  }

  function clearFacilitatorTimer() {
    if (state.facilitatorTimer) {
      clearTimeout(state.facilitatorTimer);
      state.facilitatorTimer = null;
    }
  }

  /** パッシブ・キーストローク解析：2.5秒ポーズ保護・バックスペース率ブレーキ・12秒Foggファシリテーター。 */
  function recordKeyDynamics(e) {
    const now = performance.now();
    const isBs = e.key === "Backspace";
    state.totalKeyCount += 1;
    if (isBs) state.backspaceCount += 1;
    state.recentKeyIsBs.push(isBs ? 1 : 0);
    if (state.recentKeyIsBs.length > 24) state.recentKeyIsBs.shift();

    // 直近24打鍵でバックスペース率35%超 → 自己批判・WM過負荷の兆候として一度だけ優しく添える
    if (state.settings.adaptivePrompt && !state.bsBrakeShown && state.recentKeyIsBs.length >= 20) {
      const bsSum = state.recentKeyIsBs.reduce((a, b) => a + b, 0);
      if (bsSum / state.recentKeyIsBs.length >= 0.35 && el.promptHint && el.promptHint.classList.contains("hidden")) {
        state.bsBrakeShown = true;
        el.promptHintText.textContent = "整えなくて大丈夫です。浮かんだまま置いてみましょう。";
        el.promptHint.classList.remove("hidden");
        setTimeout(() => {
          if (el.promptHint && el.promptHintText.textContent.includes("整えなくて大丈夫")) {
            el.promptHint.classList.add("hidden");
          }
        }, 4200);
      }
    }

    if (state.lastKeyTs > 0 && (now - state.lastKeyTs) >= 2500) {
      state.cognitivePauseCount += 1;
    }
    state.lastKeyTs = now;
    if (e.code) state.keyDownAt[e.code] = now;

    clearFacilitatorTimer();
    if (!state.settings.adaptivePrompt) return;
    const bodyLen = Array.from(getFullBody().replace(/\n/g, "")).length;
    if (bodyLen < 15) return;
    state.facilitatorTimer = setTimeout(() => {
      state.facilitatorTimer = null;
      if (!state.settings.adaptivePrompt || state.isComposing || el.editorView.classList.contains("hidden")) return;
      if (!el.promptHint.classList.contains("hidden")) return;
      // Pennebaker PTG 文脈適応型 Fogg ファシリテーター：因果・洞察語が少なければPTG、既にあれば認知のトランジション
      const lex = window.DAWN_LEXICON || { insight: [] };
      const curText = getFullBody();
      const insightHits = lex.insight.filter((w) => curText.includes(w)).length;
      const targetCat = insightHits < 2 ? "因果と洞察（PTG）" : "認知のトランジション";
      const picked = pickPromptFromCategory(targetCat);
      if (picked) {
        el.promptHintText.textContent = picked.text;
        el.promptHint.classList.remove("hidden");
      }
    }, 12000);
  }

  /** 複雑系精神医学（臨界減速理論）：語彙多様性（MATTR風バイグラム比率）と認知指標をローカル算出。 */
  function computeCognitiveMetrics(body) {
    const clean = (body || "").replace(/\s+/g, "");
    const chars = Array.from(clean);
    let mattr = 0;
    if (chars.length >= 4) {
      const grams = [];
      for (let i = 0; i < chars.length - 1; i++) grams.push(chars[i] + chars[i + 1]);
      const win = Math.min(40, grams.length);
      let sum = 0, cnt = 0;
      for (let i = 0; i <= grams.length - win; i++) {
        const s = new Set(grams.slice(i, i + win));
        sum += s.size / win;
        cnt++;
      }
      mattr = cnt > 0 ? sum / cnt : 0;
    }
    const bsRate = state.totalKeyCount > 0 ? (state.backspaceCount / state.totalKeyCount) : 0;
    const sec = Math.max(1, Math.round((Date.now() - state.sessionStartedTs) / 1000));
    return `pauses=${state.cognitivePauseCount},bs_rate=${bsRate.toFixed(2)},mattr=${mattr.toFixed(2)},sec=${sec}`;
  }

  function formatElapsedDuration(ms) {
    const sec = Math.max(1, Math.round(ms / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}分${s}秒` : `${s}秒`;
  }

  /** 完了時の静かな内省ミラー（文字数・所要時間＋Pennebaker因果語・セルフコンパッション絶対主義語を自然な日本語1〜2文へ統合）。 */
  function buildReflectionMirror(body, elapsedStr = "") {
    const lex = window.DAWN_LEXICON || { insight: [], absolutist: [] };
    const text = body || "";
    const charCount = Array.from(text.replace(/\n/g, "")).length;
    const insightHits = lex.insight.filter((w) => text.includes(w)).length;
    const absHits = lex.absolutist.filter((w) => text.includes(w)).length;

    const lead = elapsedStr
      ? `今朝は ${elapsedStr}かけて、${charCount}文字を静かに綴りました。`
      : `今朝は ${charCount}文字を静かに綴りました。`;

    let tail = "";
    if (insightHits >= 2) {
      tail = "因果や気づきを表す言葉が自然に含まれており、思考の整理が進んでいます。";
    } else if (absHits >= 2) {
      tail = "少し力が入っている言葉が多めでした。深呼吸して、そのまま手放しても大丈夫です。";
    } else if (state.cognitivePauseCount >= 2) {
      tail = `途中で ${state.cognitivePauseCount} 回ほど立ち止まりながら、丁寧に言葉を紡ぎました。`;
    } else if (state.affectLabel) {
      tail = `「${state.affectLabel}」という気分とともに、朝の思考をそのまま預けられました。`;
    } else {
      tail = "朝の思考をそのまま紙面へ預けられました。";
    }

    if (charCount > 600 || absHits >= 2) {
      return `${lead}${tail} 閉じる前に、ゆっくり深呼吸をひとつ。`;
    }
    return `${lead}${tail}`;
  }

  function updateDocumentTitle(mode) {
    if (mode === "unsaved") {
      document.title = "Dawn · 記録中";
    } else if (mode === "completed") {
      document.title = "Dawn · 保存完了";
    } else {
      document.title = "Dawn";
    }
  }

  function updateSunriseFromBody(immediate = false) {
    const body = getFullBody();
    const charCount = Array.from(body.replace(/\n/g, "")).length;
    if (el.charCounter) {
      if (state.settings.hideCharCount) {
        el.charCounter.textContent = "";
        el.charCounter.classList.add("hidden");
      } else {
        el.charCounter.textContent = charCount > 0 ? `${charCount}字` : "";
        el.charCounter.classList.toggle("hidden", el.editorView.classList.contains("hidden"));
      }
    }
    state.presentationProgress = window.DawnVisuals.computeProgress(body, state.presentationProgress);
    window.DawnAudio.configure({ progress: state.presentationProgress });
    window.DawnVisuals.applySunrise(state.presentationProgress, state.settings.brightness, {
      immediate,
      reducedMotion: Boolean(state.settings.reducedMotion),
      circadianLight: Boolean(state.settings.circadianLight),
    });
    // 朝が深まった節目に最初の朝鳥を鳴かし、以降は不規則スケジュールへ引き継ぐ
    if (!immediate && state.settings.birdEnabled && !state.birdMilestone1 && state.presentationProgress >= 0.42) {
      state.birdMilestone1 = true;
      window.DawnAudio.playMorningBird();
    }
  }

  function applySettingsToUi() {
    const s = state.settings;
    document.body.classList.toggle("font-serif", s.fontFamily === "serif" || !s.fontFamily);
    document.body.classList.toggle("font-handwriting", s.fontFamily === "handwriting");
    document.body.classList.toggle("font-rounded", s.fontFamily === "rounded");
    document.body.classList.toggle("font-sans", s.fontFamily === "sans");
    document.documentElement.style.setProperty("--font-size", `${s.fontSizePx}px`);
    const widthPct = Math.max(36, Math.min(68, Number(s.textWidthPct ?? 44)));
    document.documentElement.style.setProperty("--writing-width", `${widthPct}vw`);
    el.optRestriction.checked = Boolean(s.paragraphRestriction);
    el.optFade.checked = Boolean(s.fadeEnabled);
    el.optFont.value = s.fontFamily || "serif";
    el.optAutoHideUi.checked = Boolean(s.autoHideUi);
    if (el.optHideCharCount) el.optHideCharCount.checked = Boolean(s.hideCharCount);
    if (el.charCounter) {
      if (s.hideCharCount) {
        el.charCounter.textContent = "";
        el.charCounter.classList.add("hidden");
      } else {
        const curChars = Array.from(getFullBody().replace(/\n/g, "")).length;
        el.charCounter.textContent = curChars > 0 ? `${curChars}字` : "";
        el.charCounter.classList.toggle("hidden", el.editorView.classList.contains("hidden"));
      }
    }
    if (el.optAdaptivePrompt) el.optAdaptivePrompt.checked = Boolean(s.adaptivePrompt);
    if (el.optHabitAnchor) el.optHabitAnchor.value = s.habitAnchor || "";
    if (el.resumeAnchorNote) {
      if (s.habitAnchor) {
        el.resumeAnchorNote.textContent = `朝の習慣アンカー：${s.habitAnchor}`;
        el.resumeAnchorNote.classList.remove("hidden");
      } else {
        el.resumeAnchorNote.classList.add("hidden");
      }
    }
    if (el.optCircadian) el.optCircadian.checked = Boolean(s.circadianLight);
    if (!s.autoHideUi) showTopbarTemporarily();
    el.optSize.value = String(s.fontSizePx);
    el.optSizeLabel.textContent = String(s.fontSizePx);
    if (el.optTextWidth) el.optTextWidth.value = String(widthPct);
    if (el.optTextWidthLabel) el.optTextWidthLabel.textContent = String(widthPct);

    const brPct = Math.round((s.brightness || 1.0) * 100);
    el.optBrightness.value = String(brPct);
    el.optBrightnessLabel.textContent = String(brPct);

    const volPct = Math.round((s.soundVolume ?? 0.55) * 100);
    el.optSound.checked = Boolean(s.soundEnabled);
    if (el.optSoundPlayMode) el.optSoundPlayMode.value = s.soundPlayMode || "melody";
    el.optBird.checked = Boolean(s.birdEnabled);
    if (el.optAmbient) el.optAmbient.checked = Boolean(s.ambientEnabled);
    el.optSoundPattern.value = s.soundPattern || "dawn_piano";
    el.optMusicMood.value = s.musicMood || "morning_hymn";
    el.optVolume.value = String(volPct);
    el.optVolumeLabel.textContent = String(volPct);
    el.optReducedMotion.checked = Boolean(s.reducedMotion);
    el.muteToggleBtn.textContent = s.soundEnabled ? "音 ON" : "消音中";
    if (el.testTypeSoundBtn) {
      const testLabels = {
        dawn_piano: "ピアノ単音",
        harp_arpeggio: "ハープ単音",
        music_box: "チェレスタ単音",
        ambient_marimba: "マリンバ単音",
      };
      el.testTypeSoundBtn.textContent = testLabels[s.soundPattern] || "ピアノ単音";
    }

    window.DawnAudio.configure({
      enabled: Boolean(s.soundEnabled),
      birdEnabled: Boolean(s.birdEnabled),
      ambientEnabled: Boolean(s.ambientEnabled),
      volume: Number(s.soundVolume ?? 0.55),
      pattern: s.soundPattern || "dawn_piano",
      mood: s.musicMood || "morning_hymn",
      playMode: s.soundPlayMode || "melody",
      progress: state.presentationProgress,
    });
    window.DawnVisuals.applySunrise(state.presentationProgress, s.brightness, {
      reducedMotion: Boolean(s.reducedMotion),
      circadianLight: Boolean(s.circadianLight),
    });
    if (s.reducedMotion) breathing.stop();
    else breathing.notifyActivity();

    const restricted = Boolean(s.paragraphRestriction);
    el.restrictedContainer.classList.toggle("hidden", !restricted);
    el.freeContainer.classList.toggle("hidden", restricted);
    renderParagraphs();
  }

  function setStatus(text, kind) {
    el.saveStatus.textContent = text;
    el.saveStatus.className = "save-status" + (kind ? " " + kind : "");
    if (kind === "unsaved") {
      updateDocumentTitle("unsaved");
    } else if (text === "完了済み") {
      updateDocumentTitle("completed");
    } else if (!el.completedView.classList.contains("hidden")) {
      updateDocumentTitle("completed");
    } else {
      updateDocumentTitle("idle");
    }
  }

  function showError(message) {
    clearScenicTimer();
    exitScenicMode(false);
    el.errorMessage.textContent = message;
    el.errorBanner.classList.remove("hidden");
  }

  function clearError() {
    el.errorBanner.classList.add("hidden");
    el.errorMessage.textContent = "";
    scheduleScenicIdle();
  }

  function clearSaveTimers() {
    if (state.debounceTimer) { clearTimeout(state.debounceTimer); state.debounceTimer = null; }
    if (state.maxWaitTimer) { clearTimeout(state.maxWaitTimer); state.maxWaitTimer = null; }
    if (state.retryTimer) { clearTimeout(state.retryTimer); state.retryTimer = null; }
  }

  function scheduleSave() {
    const body = getFullBody();
    if (body === state.lastSavedBody) {
      state.dirty = false;
      clearSaveTimers();
      setStatus(state.revision > 0 ? "保存済み" : "待機中", "");
      return;
    }
    state.dirty = true;
    state.retryCount = 0;
    setStatus("未保存の変更あり", "unsaved");

    if (state.debounceTimer) clearTimeout(state.debounceTimer);
    state.debounceTimer = setTimeout(() => {
      state.debounceTimer = null;
      flushSave();
    }, 1000);

    if (!state.maxWaitTimer) {
      state.maxWaitTimer = setTimeout(() => {
        state.maxWaitTimer = null;
        flushSave();
      }, 2000);
    }
  }

  async function apiFetch(path, options = {}) {
    const headers = Object.assign({ "Content-Type": "application/json" }, options.headers || {});
    if (state.token) headers["X-Dawn-Token"] = state.token;
    const res = await fetch(path, Object.assign({}, options, { headers }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.message || `通信エラー (${res.status})`);
      err.code = data.code || "HTTP_ERROR";
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function flushSave() {
    if (state.isComposing) return;
    const body = getFullBody();
    if (body === state.lastSavedBody) {
      state.dirty = false;
      clearSaveTimers();
      setStatus(state.revision > 0 ? "保存済み" : "待機中", "");
      return;
    }
    if (state.saving) {
      state.queuedSave = true;
      return;
    }

    if (!state.sessionId) state.sessionId = newId();
    state.saving = true;
    state.queuedSave = false;
    setStatus("保存中...", "unsaved");

    const reqId = newId();
    try {
      const data = await apiFetch(`/api/sessions/${encodeURIComponent(state.sessionId)}/draft`, {
        method: "PUT",
        body: JSON.stringify({
          expectedRevision: state.revision,
          requestId: reqId,
          presentationProgress: state.presentationProgress,
          body,
        }),
      });
      state.revision = data.revision;
      state.lastSavedBody = body;
      state.retryCount = 0;
      clearError();

      const latestBody = getFullBody();
      if (latestBody === state.lastSavedBody) {
        state.dirty = false;
        clearSaveTimers();
        setStatus("保存済み", "");
      } else {
        state.queuedSave = true;
      }
    } catch (err) {
      setStatus("保存失敗", "error");
      showError(err.message);
      if (err.status !== 409 && state.retryCount < 2) {
        const delayMs = state.retryCount === 0 ? 2000 : 5000;
        state.retryCount += 1;
        state.retryTimer = setTimeout(() => {
          state.retryTimer = null;
          flushSave();
        }, delayMs);
      }
    } finally {
      state.saving = false;
      if (state.queuedSave) {
        state.queuedSave = false;
        flushSave();
      }
    }
  }

  async function completeWriting() {
    if (state.isComposing) return;
    const body = getFullBody();
    if (!body.trim()) {
      showError("本文が空のため完了できません。1文字以上書いてから完了してください。");
      return;
    }
    clearSaveTimers();
    if (!state.sessionId) state.sessionId = newId();
    setStatus("完了保存中...", "unsaved");
    try {
      const data = await apiFetch(`/api/sessions/${encodeURIComponent(state.sessionId)}/complete`, {
        method: "POST",
        body: JSON.stringify({
          expectedRevision: state.revision,
          requestId: newId(),
          presentationProgress: state.presentationProgress,
          affectLabel: state.affectLabel,
          cognitiveMetrics: computeCognitiveMetrics(body),
          body,
        }),
      });
      state.revision = data.revision;
      state.lastSavedBody = body;
      state.dirty = false;
      clearFacilitatorTimer();
      clearError();
      setStatus("完了済み", "");

      const pct = Math.round(state.presentationProgress * 100);
      const elapsed = formatElapsedDuration(Date.now() - state.sessionStartedTs);
      if (el.completedMeta) {
        el.completedMeta.textContent = `朝焼け ${pct}% ／ 保存ファイル：${data.fileName}`;
      }
      state.initialAffectLabel = state.affectLabel;
      state.postAffectExpanded = false;
      renderPostAffectChips();
      if (el.postAffectLabel) {
        el.postAffectLabel.textContent = "今の気持ちに近い言葉を選んでおけます";
      }
      if (el.reflectionMirror) {
        el.reflectionMirror.textContent = buildReflectionMirror(data.body, elapsed);
        el.reflectionMirror.classList.remove("hidden");
      }
      if (el.ifThenInput) el.ifThenInput.value = "";
      if (el.ifThenStatus) el.ifThenStatus.textContent = "";
      if (el.completedPreview) el.completedPreview.textContent = data.body;
      if (el.exportLink) el.exportLink.href = `/api/sessions/${encodeURIComponent(data.sessionId)}/export`;
      if (el.completedView) {
        el.completedView.querySelectorAll("details").forEach((d) => { d.open = false; });
      }

      // 1.8秒の「朝の光と静寂のクロージング儀式」を再生し、完了後に静かな完了カードを表示
      if (el.topbar) el.topbar.classList.add("ui-hidden");
      el.editorView.classList.add("hidden");
      if (el.promptHint) el.promptHint.classList.add("hidden");
      window.DawnAudio.playWindowClose();
      window.DawnVisuals.playClosingRitual(() => {
        showTopbarTemporarily();
        showView("completed");
      }, Boolean(state.settings.reducedMotion));
    } catch (err) {
      setStatus("完了失敗", "error");
      showError(err.message);
    }
  }

  function showView(name) {
    exitScenicMode(false);
    el.resumeView.classList.toggle("hidden", name !== "resume");
    el.editorView.classList.toggle("hidden", name !== "editor");
    el.completedView.classList.toggle("hidden", name !== "completed");
    el.shutdownView.classList.toggle("hidden", name !== "shutdown");
    el.completeBtn.classList.toggle("hidden", name !== "editor");
    if (el.promptBtn) el.promptBtn.classList.toggle("hidden", name !== "editor");
    if (el.charCounter) {
      el.charCounter.classList.toggle("hidden", name !== "editor" || Boolean(state.settings.hideCharCount));
    }
    if (el.topbar) el.topbar.classList.toggle("hidden", name === "shutdown");
    if (name === "completed") updateDocumentTitle("completed");
    else if (!state.dirty) updateDocumentTitle("idle");
    if (name === "editor") scheduleScenicIdle();
    else clearScenicTimer();
  }

  function startNewSession() {
    clearSaveTimers();
    clearFacilitatorTimer();
    clearError();
    window.DawnVisuals.resetWindowOpen();
    if (typeof window.DawnVisuals.rollGoldenBird === "function") {
      window.DawnVisuals.rollGoldenBird();
    }
    window.DawnAudio.setWindowClosed(false);
    if (el.promptHint) el.promptHint.classList.add("hidden");
    state.sessionId = newId();
    state.revision = 0;
    state.presentationProgress = 0;
    state.birdMilestone1 = false;
    state.birdMilestone2 = false;
    state.affectLabel = "";
    state.cognitivePauseCount = 0;
    state.backspaceCount = 0;
    state.totalKeyCount = 0;
    state.recentKeyIsBs = [];
    state.bsBrakeShown = false;
    state.sessionStartedTs = Date.now();
    state.lastKeyTs = 0;
    updatePromptButtonLabel();
    state.lastSavedBody = "";
    state.dirty = false;
    loadBodyIntoModel("");
    cyclePlaceholderSeed();
    updateCycleSeedVisibility();
    updateSunriseFromBody(true);
    breathing.notifyActivity();
    showTopbarTemporarily();
    setStatus("待機中", "");
    showView("editor");
    focusActiveEditor();
  }

  async function resumeSession(sessionId) {
    try {
      const data = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
      clearSaveTimers();
      clearError();
      window.DawnVisuals.resetWindowOpen();
      window.DawnAudio.setWindowClosed(false);
      state.sessionId = data.sessionId;
      state.revision = data.revision;
      state.presentationProgress = Number(data.presentationProgress || 0);
      state.birdMilestone1 = state.presentationProgress >= 0.42;
      state.lastSavedBody = data.body;
      state.dirty = false;
      loadBodyIntoModel(data.body);
      updateSunriseFromBody(true);
      breathing.notifyActivity();
      showTopbarTemporarily();
      setStatus("保存済み（再開）", "");
      showView("editor");
      focusActiveEditor();
    } catch (err) {
      showError(err.message);
    }
  }

  function focusActiveEditor() {
    if (state.settings.paragraphRestriction) {
      el.currentInput.focus();
    } else {
      el.fullEditor.focus();
    }
  }

  async function persistSettings(patch) {
    Object.assign(state.settings, patch);
    applySettingsToUi();
    try {
      const saved = await apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify(state.settings),
      });
      state.settings = Object.assign({}, state.settings, saved);
      applySettingsToUi();
    } catch (err) {
      showError("設定の保存に失敗しました: " + err.message);
    }
  }

  async function shutdownApp() {
    if (state.dirty) {
      await flushSave();
      if (state.dirty) {
        showError("未保存の変更があるため終了を中止しました。先に本文をコピー退避してください。");
        return;
      }
    }
    try {
      await apiFetch("/api/actions/shutdown", { method: "POST", body: "{}" });
      el.settingsDrawer.classList.add("hidden");
      clearError();
      breathing.stop();
      window.DawnAudio.suspend();
      state.dirty = false;
      el.shutdownHint.textContent = "";
      showView("shutdown");
    } catch (err) {
      showError(err.message);
    }
  }

  // イベント登録
  if (el.cycleSeedBtn) {
    el.cycleSeedBtn.addEventListener("click", () => {
      cyclePlaceholderSeed();
      el.currentInput.focus();
    });
  }

  el.currentInput.addEventListener("compositionstart", () => {
    state.isComposing = true;
    breathing.stop();
    if (el.cycleSeedBtn) {
      el.cycleSeedBtn.classList.add("is-hidden");
      const row = el.cycleSeedBtn.parentElement;
      if (row && row.classList.contains("cycle-seed-row")) row.classList.add("is-hidden");
    }
  });
  el.currentInput.addEventListener("compositionend", () => {
    state.isComposing = false;
    state.currentParagraph = el.currentInput.value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    updateCycleSeedVisibility();
    updateSunriseFromBody();
    breathing.notifyActivity();
    scheduleSave();
  });

  el.currentInput.addEventListener("keyup", (e) => {
    if (e.code && state.keyDownAt[e.code]) {
      state.lastHoldMs = Math.max(30, Math.min(350, performance.now() - state.keyDownAt[e.code]));
      delete state.keyDownAt[e.code];
    }
  });

  el.currentInput.addEventListener("keydown", (e) => {
    // 空の入力欄で Tab を押すと半覚醒連想シードを静かに切替（Doc2 推奨の低摩擦操作）
    if (e.key === "Tab" && !e.shiftKey && !state.isComposing && el.currentInput.value === "" && state.pastParagraphs.length === 0) {
      e.preventDefault();
      cyclePlaceholderSeed();
      return;
    }
    recordKeyDynamics(e);
    if (isMusicalTypingKey(e)) {
      const afterPunct = e.key === "。" || e.key === "、" || e.key === "." || e.key === ",";
      window.DawnAudio.playKeyFriction(state.lastHoldMs, e.code);
      breathing.notifyActivity(afterPunct);
      scheduleHideTopbar();
      if (el.promptHint && !el.promptHint.classList.contains("hidden")) {
        el.promptHint.classList.add("typing-dim");
      }
    }
    if (state.isComposing || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      completeWriting();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const val = el.currentInput.value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const selStart = el.currentInput.selectionStart;
      const before = val.slice(0, selStart);
      const after = val.slice(el.currentInput.selectionEnd);
      state.pastParagraphs.push(before);
      state.currentParagraph = after;
      el.currentInput.value = after;
      el.currentInput.selectionStart = 0;
      el.currentInput.selectionEnd = 0;
      renderParagraphs();
      autoResize(el.currentInput);
      updateCycleSeedVisibility();
      window.DawnAudio.playParagraphChime();
      updateSunriseFromBody();
      breathing.notifyActivity();
      scheduleSave();
    }
  });

  el.currentInput.addEventListener("input", () => {
    const val = el.currentInput.value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (!state.isComposing && val.includes("\n")) {
      const parts = val.split("\n");
      const last = parts.pop() || "";
      state.pastParagraphs.push(...parts);
      state.currentParagraph = last;
      el.currentInput.value = last;
      renderParagraphs();
      window.DawnAudio.playParagraphChime();
    } else {
      state.currentParagraph = val;
    }
    autoResize(el.currentInput);
    updateCycleSeedVisibility();
    if (!state.isComposing) {
      updateSunriseFromBody();
      breathing.notifyActivity();
      scheduleSave();
    }
  });

  el.fullEditor.addEventListener("compositionstart", () => {
    state.isComposing = true;
    breathing.stop();
  });
  el.fullEditor.addEventListener("compositionend", () => {
    state.isComposing = false;
    updateSunriseFromBody();
    breathing.notifyActivity();
    scheduleSave();
  });
  el.fullEditor.addEventListener("keydown", (e) => {
    if (isMusicalTypingKey(e)) {
      window.DawnAudio.playKeyFriction(state.lastHoldMs, e.code);
      breathing.notifyActivity();
      scheduleHideTopbar();
      if (el.promptHint && !el.promptHint.classList.contains("hidden")) {
        el.promptHint.classList.add("typing-dim");
      }
    }
    if (state.isComposing || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      completeWriting();
      return;
    }
    if (e.key === "Enter") {
      window.DawnAudio.playParagraphChime();
    }
  });
  el.fullEditor.addEventListener("input", () => {
    if (!state.isComposing) {
      updateSunriseFromBody();
      breathing.notifyActivity();
      scheduleSave();
    }
  });

  el.muteToggleBtn.addEventListener("click", () => {
    persistSettings({ soundEnabled: !state.settings.soundEnabled });
  });

  el.completeBtn.addEventListener("click", completeWriting);
  el.startNewBtn.addEventListener("click", startNewSession);
  el.newAfterCompleteBtn.addEventListener("click", startNewSession);
  el.retryBtn.addEventListener("click", () => flushSave());
  el.copyBackupBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(getFullBody());
      setStatus("本文をクリップボードへコピーしました", "");
    } catch {
      showError("コピーに失敗しました。テキストを選択して Ctrl+C で退避してください。");
    }
  });

  el.settingsBtn.addEventListener("click", () => {
    clearScenicTimer();
    exitScenicMode(false);
    showTopbarTemporarily();
    el.promptDrawer.classList.add("hidden");
    el.settingsDrawer.classList.remove("hidden");
  });
  el.closeSettingsBtn.addEventListener("click", () => {
    el.settingsDrawer.classList.add("hidden");
    scheduleScenicIdle();
  });
  el.settingsDrawer.addEventListener("click", (e) => {
    if (e.target === el.settingsDrawer) {
      el.settingsDrawer.classList.add("hidden");
      scheduleScenicIdle();
    }
  });

  // 2段階・高解像度感情ラベリング（きっかけドロワー内「今の気分」タブ）
  function renderAffectGroups() {
    if (!el.affectGroupList) return;
    el.affectGroupList.textContent = "";
    AFFECT_GROUPS.forEach((grp) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "affect-group-btn" + (state.affectGroup === grp.name ? " active" : "");
      btn.textContent = grp.name;
      btn.addEventListener("click", () => {
        state.affectGroup = grp.name;
        renderAffectGroups();
        renderAffectGrid();
      });
      el.affectGroupList.appendChild(btn);
    });
  }

  function renderAffectGrid() {
    if (!el.affectGrid) return;
    el.affectGrid.textContent = "";
    const grp = AFFECT_GROUPS.find((g) => g.name === state.affectGroup) || AFFECT_GROUPS[0];
    const available = Array.isArray(window.DAWN_AFFECT_LABELS) ? window.DAWN_AFFECT_LABELS : [];
    const labels = grp.labels.filter((l) => !available.length || available.includes(l));
    labels.forEach((label) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "affect-chip" + (state.affectLabel === label ? " active" : "");
      btn.textContent = label;
      btn.addEventListener("click", () => {
        state.affectLabel = label;
        updatePromptButtonLabel();
        renderAffectGrid();
        el.promptDrawer.classList.add("hidden");
        focusActiveEditor();
      });
      el.affectGrid.appendChild(btn);
    });
  }

  if (el.clearAffectBtn) {
    el.clearAffectBtn.addEventListener("click", () => {
      state.affectLabel = "";
      updatePromptButtonLabel();
      renderAffectGrid();
      el.promptDrawer.classList.add("hidden");
      focusActiveEditor();
    });
  }
  if (el.defusionBtn) {
    el.defusionBtn.addEventListener("click", () => {
      el.promptHintText.textContent = "私は今、「〇〇」という思考を持っていることに気づいている……";
      el.promptHint.classList.remove("hidden");
      el.promptDrawer.classList.add("hidden");
      focusActiveEditor();
    });
  }

  // 完了画面の「書き終わりの気分」1タップ再ラベリング（Affect Labeling 再評価）
  function renderPostAffectChips() {
    if (!el.postAffectChips || !Array.isArray(window.DAWN_AFFECT_LABELS)) return;
    el.postAffectChips.textContent = "";
    const labels = state.postAffectExpanded
      ? window.DAWN_AFFECT_LABELS
      : window.DAWN_AFFECT_LABELS.slice(0, 6);
    if (el.postAffectMoreBtn) {
      el.postAffectMoreBtn.textContent = state.postAffectExpanded ? "たたむ" : "すべて見る";
    }
    labels.forEach((label) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "post-affect-chip" + (state.affectLabel === label ? " active" : "");
      btn.textContent = label;
      btn.addEventListener("click", async () => {
        state.affectLabel = label;
        renderPostAffectChips();
        if (el.postAffectLabel) {
          if (state.initialAffectLabel && state.initialAffectLabel !== label) {
            el.postAffectLabel.textContent = `書き終えた今の気分：「${state.initialAffectLabel}」→「${label}」`;
          } else {
            el.postAffectLabel.textContent = `書き終えた今の気分：「${label}」を記録しました`;
          }
        }
        if (state.sessionId) {
          try {
            await apiFetch(`/api/sessions/${encodeURIComponent(state.sessionId)}/closure`, {
              method: "PUT",
              body: JSON.stringify({ affectLabel: label, ifThenPlan: "" }),
            });
          } catch {
            // デモ表示時など未完了セッションでは静かに無視
          }
        }
      });
      el.postAffectChips.appendChild(btn);
    });
  }
  if (el.postAffectMoreBtn) {
    el.postAffectMoreBtn.addEventListener("click", () => {
      state.postAffectExpanded = !state.postAffectExpanded;
      renderPostAffectChips();
    });
  }

  // 完了画面の1行 If-Then プラン封印（ツァイガルニク効果の抑制）
  if (el.sealIfThenBtn && el.ifThenInput) {
    el.sealIfThenBtn.addEventListener("click", async () => {
      const plan = el.ifThenInput.value.trim();
      if (!plan || !state.sessionId) return;
      try {
        await apiFetch(`/api/sessions/${encodeURIComponent(state.sessionId)}/closure`, {
          method: "PUT",
          body: JSON.stringify({ affectLabel: state.affectLabel, ifThenPlan: plan }),
        });
        el.ifThenStatus.textContent = `「${plan}」を今日へ預けました。`;
        el.ifThenInput.value = "";
      } catch (err) {
        showError(err.message);
      }
    });
  }

  // きっかけ（12カテゴリ・120例）制御
  function getCatalogCategories(entryName) {
    const data = window.DAWN_PROMPTS;
    if (!data || !Array.isArray(data.categories)) return [];
    return data.categories.filter((c) => c.entry === entryName);
  }

  function updateFavToggleButton() {
    if (!el.promptFavToggleBtn || !state.promptCurrent) return;
    const isFav = state.favoritePromptIds.includes(state.promptCurrent.id);
    el.promptFavToggleBtn.textContent = isFav ? "★" : "☆";
  }

  function saveCustomPrompts() {
    try {
      localStorage.setItem("dawn_custom_prompts_v1", JSON.stringify(state.customPrompts));
    } catch {}
  }

  function renderCustomPrompts() {
    if (!el.customPromptList) return;
    el.customPromptList.textContent = "";
    state.customPrompts.forEach((item) => {
      const li = document.createElement("li");
      li.className = "custom-prompt-item";

      const useBtn = document.createElement("button");
      useBtn.type = "button";
      useBtn.className = "custom-prompt-use";
      useBtn.textContent = item.text;
      useBtn.title = "このきっかけで書く";
      useBtn.addEventListener("click", () => {
        state.promptCurrent = item;
        state.promptCatName = "__FAV__";
        el.promptHintText.textContent = item.text;
        el.promptHint.classList.remove("hidden", "typing-dim");
        el.promptDrawer.classList.add("hidden");
        focusActiveEditor();
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "custom-prompt-del";
      delBtn.textContent = "×";
      delBtn.title = "削除";
      delBtn.addEventListener("click", () => {
        state.customPrompts = state.customPrompts.filter((x) => x.id !== item.id);
        saveCustomPrompts();
        renderCustomPrompts();
        if (state.promptEntry === "お気に入り") {
          pickPromptFromCategory("__FAV__");
        }
      });

      li.appendChild(useBtn);
      li.appendChild(delBtn);
      el.customPromptList.appendChild(li);
    });
  }

  function addCustomPrompt() {
    if (!el.customPromptInput) return;
    const text = el.customPromptInput.value.trim();
    if (!text) return;
    const item = { id: "C-" + Date.now().toString(36), text, catName: "自分のきっかけ" };
    state.customPrompts.unshift(item);
    if (state.customPrompts.length > 30) state.customPrompts.length = 30;
    saveCustomPrompts();
    el.customPromptInput.value = "";
    state.promptCatName = "__FAV__";
    state.promptCurrent = item;
    el.promptPreviewText.textContent = `${item.text}（自分のきっかけ）`;
    updateFavToggleButton();
    renderCustomPrompts();
  }

  function pickPromptFromCategory(catName) {
    const data = window.DAWN_PROMPTS;
    if (!data) return null;
    if (catName === "__FAV__") {
      const allItems = data.categories.flatMap((c) => c.items.map((it) => ({ ...it, catName: c.name })));
      const favs = allItems.filter((it) => state.favoritePromptIds.includes(it.id));
      const pool = [...state.customPrompts, ...favs];
      if (!pool.length) {
        state.promptCurrent = null;
        el.promptPreviewText.textContent = "まだお気に入りがありません。気に入った問いの ☆ を押すか、下の1行から自分のきっかけを追加できます。";
        return null;
      }
      const chosen = pool[Math.floor(Math.random() * pool.length)];
      state.promptCatName = "__FAV__";
      state.promptCurrent = chosen;
      const tag = String(chosen.id || "").startsWith("C-") ? "自分のきっかけ" : `★お気に入り / ${chosen.id}`;
      el.promptPreviewText.textContent = `${chosen.text}（${tag}）`;
      updateFavToggleButton();
      return chosen;
    }
    const cat = data.categories.find((c) => c.name === catName);
    if (!cat || !cat.items.length) return null;
    const candidates = cat.items.filter((it) => !state.promptRecentIds.includes(it.id));
    const pool = candidates.length > 0 ? candidates : cat.items;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    state.promptRecentIds.push(chosen.id);
    if (state.promptRecentIds.length > 8) state.promptRecentIds.shift();
    state.promptCatName = cat.name;
    state.promptCurrent = chosen;
    el.promptPreviewText.textContent = `${chosen.text}（${cat.name} / ${chosen.id}）`;
    updateFavToggleButton();
    return chosen;
  }

  function renderPromptCategories() {
    if (el.entryAffectBtn) el.entryAffectBtn.classList.toggle("active", state.promptEntry === "今の気分");
    el.entryFreeBtn.classList.toggle("active", state.promptEntry === "自由な連想");
    el.entryDeepBtn.classList.toggle("active", state.promptEntry === "選んで深く考える");
    if (el.entryFavBtn) el.entryFavBtn.classList.toggle("active", state.promptEntry === "お気に入り");

    const isAffect = state.promptEntry === "今の気分";
    if (el.promptAffectPane) el.promptAffectPane.classList.toggle("hidden", !isAffect);
    if (el.promptCatalogPane) el.promptCatalogPane.classList.toggle("hidden", isAffect);

    if (isAffect) {
      if (state.affectLabel) {
        const matched = AFFECT_GROUPS.find((g) => g.labels.includes(state.affectLabel));
        if (matched) state.affectGroup = matched.name;
      }
      renderAffectGroups();
      renderAffectGrid();
      return;
    }

    const isFavTab = state.promptEntry === "お気に入り";
    if (el.customPromptBox) el.customPromptBox.classList.toggle("hidden", !isFavTab);

    el.promptCatList.textContent = "";
    if (isFavTab) {
      renderCustomPrompts();
      return;
    }
    const cats = getCatalogCategories(state.promptEntry);
    cats.forEach((cat) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cat-btn" + (state.promptCatName === cat.name ? " active" : "");
      btn.textContent = cat.name;
      btn.addEventListener("click", () => {
        state.promptCatName = cat.name;
        renderPromptCategories();
        pickPromptFromCategory(cat.name);
      });
      el.promptCatList.appendChild(btn);
    });
  }

  function openPromptDrawer(initialEntry) {
    clearScenicTimer();
    exitScenicMode(false);
    showTopbarTemporarily();
    el.settingsDrawer.classList.add("hidden");
    if (initialEntry) {
      state.promptEntry = initialEntry;
    }
    if (el.lastClosingBtn) {
      if (state.lastClosingSentence) {
        el.lastClosingBtn.textContent = `前回の結びから続ける：「${state.lastClosingSentence}」`;
        el.lastClosingBtn.classList.remove("hidden");
      } else {
        el.lastClosingBtn.classList.add("hidden");
      }
    }
    if (state.promptEntry === "お気に入り") {
      pickPromptFromCategory("__FAV__");
    } else if (state.promptEntry !== "今の気分" && !state.promptCurrent) {
      const cats = getCatalogCategories(state.promptEntry);
      if (cats.length > 0) pickPromptFromCategory(cats[0].name);
    }
    renderPromptCategories();
    el.promptDrawer.classList.remove("hidden");
  }

  el.promptBtn.addEventListener("click", () => {
    openPromptDrawer();
  });
  if (el.lastClosingBtn) {
    el.lastClosingBtn.addEventListener("click", () => {
      if (!state.lastClosingSentence) return;
      el.promptHintText.textContent = `前回の結び「${state.lastClosingSentence}」の続きは……`;
      el.promptHint.classList.remove("hidden");
      el.promptDrawer.classList.add("hidden");
      focusActiveEditor();
    });
  }
  el.closePromptBtn.addEventListener("click", () => {
    el.promptDrawer.classList.add("hidden");
    scheduleScenicIdle();
  });
  el.promptDrawer.addEventListener("click", (e) => {
    if (e.target === el.promptDrawer) {
      el.promptDrawer.classList.add("hidden");
      scheduleScenicIdle();
    }
  });
  if (el.entryAffectBtn) {
    el.entryAffectBtn.addEventListener("click", () => {
      state.promptEntry = "今の気分";
      renderPromptCategories();
    });
  }
  el.entryFreeBtn.addEventListener("click", () => {
    state.promptEntry = "自由な連想";
    const cats = getCatalogCategories(state.promptEntry);
    if (cats.length > 0) pickPromptFromCategory(cats[0].name);
    renderPromptCategories();
  });
  el.entryDeepBtn.addEventListener("click", () => {
    state.promptEntry = "選んで深く考える";
    const cats = getCatalogCategories(state.promptEntry);
    if (cats.length > 0) pickPromptFromCategory(cats[0].name);
    renderPromptCategories();
  });
  if (el.entryFavBtn) {
    el.entryFavBtn.addEventListener("click", () => {
      state.promptEntry = "お気に入り";
      renderPromptCategories();
      pickPromptFromCategory("__FAV__");
    });
  }
  if (el.promptFavToggleBtn) {
    el.promptFavToggleBtn.addEventListener("click", () => {
      if (!state.promptCurrent) return;
      const id = state.promptCurrent.id;
      const idx = state.favoritePromptIds.indexOf(id);
      if (idx >= 0) state.favoritePromptIds.splice(idx, 1);
      else state.favoritePromptIds.push(id);
      try { localStorage.setItem("dawn_fav_prompts_v1", JSON.stringify(state.favoritePromptIds)); } catch {}
      updateFavToggleButton();
    });
  }
  el.promptShuffleBtn.addEventListener("click", () => {
    if (state.promptCatName) pickPromptFromCategory(state.promptCatName);
  });
  el.promptApplyBtn.addEventListener("click", () => {
    if (!state.promptCurrent) return;
    el.promptHintText.textContent = state.promptCurrent.text;
    el.promptHint.classList.remove("hidden", "typing-dim");
    el.promptDrawer.classList.add("hidden");
    focusActiveEditor();
  });
  if (el.customPromptAddBtn) {
    el.customPromptAddBtn.addEventListener("click", addCustomPrompt);
  }
  if (el.customPromptInput) {
    el.customPromptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        addCustomPrompt();
      }
    });
  }
  el.promptNextInlineBtn.addEventListener("click", () => {
    const next = pickPromptFromCategory(state.promptCatName || "半覚醒連想");
    if (next) el.promptHintText.textContent = next.text;
  });
  el.promptCloseInlineBtn.addEventListener("click", () => {
    el.promptHint.classList.add("hidden");
    focusActiveEditor();
  });

  // 初回のユーザー操作でブラウザの Autoplay 制限を解除し、そよ風・AudioContext を自動復帰
  const unlockOnce = () => {
    if (window.DawnAudio && typeof window.DawnAudio.unlockAudio === "function") {
      window.DawnAudio.unlockAudio();
    }
    document.removeEventListener("pointerdown", unlockOnce);
    document.removeEventListener("keydown", unlockOnce);
  };
  document.addEventListener("pointerdown", unlockOnce, { passive: true });
  document.addEventListener("keydown", unlockOnce, { passive: true });

  // 意図的なマウス移動（>=12px）のみ反応し、タイピング中の微小振動によるチラつきを完全防止
  let lastMouseX = null;
  let lastMouseY = null;
  document.addEventListener("mousemove", (e) => {
    if (lastMouseX === null || lastMouseY === null) {
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      return;
    }
    const dist = Math.hypot(e.clientX - lastMouseX, e.clientY - lastMouseY);
    if (dist < 12) return;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;

    if (e.clientY < 72) {
      showTopbarTemporarily();
    }
    if (el.promptHint && (dist >= 18 || (e.target && e.target.closest && e.target.closest(".prompt-hint")))) {
      el.promptHint.classList.remove("typing-dim");
    }
  });

  // 執筆中に空や背景をクリックしたら即座に入力欄へフォーカスを戻す
  document.addEventListener("click", (e) => {
    if (el.editorView.classList.contains("hidden")) return;
    if (!el.settingsDrawer.classList.contains("hidden") || !el.promptDrawer.classList.contains("hidden")) return;
    const t = e.target;
    if (t && (t.closest("button") || t.closest("a") || t.closest("input") || t.closest("select") || t.closest("textarea") || t.closest(".topbar") || t.closest(".prompt-hint"))) {
      return;
    }
    focusActiveEditor();
  });

  // 完了画面の全文コピー＆キーボードショートカット（Alt+M / Alt+P / Alt+S / Esc）
  if (el.copyCompletedBtn) {
    el.copyCompletedBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(el.completedPreview.textContent || "");
        el.copyCompletedBtn.textContent = "コピーしました";
        setTimeout(() => { el.copyCompletedBtn.textContent = "本文をコピー"; }, 1800);
      } catch {}
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!el.settingsDrawer.classList.contains("hidden")) el.settingsDrawer.classList.add("hidden");
      if (!el.promptDrawer.classList.contains("hidden")) el.promptDrawer.classList.add("hidden");
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = (e.key || "").toLowerCase();
      if (k === "m") {
        e.preventDefault();
        persistSettings({ soundEnabled: !state.settings.soundEnabled });
      } else if (k === "p") {
        e.preventDefault();
        el.promptBtn.click();
      } else if (k === "s") {
        e.preventDefault();
        el.settingsBtn.click();
      } else if (k === "t" && !el.editorView.classList.contains("hidden")) {
        e.preventDefault();
        const picked = pickPromptFromCategory("認知のトランジション");
        if (picked && el.promptHint && el.promptHintText) {
          el.promptHintText.textContent = picked.text;
          el.promptHint.classList.remove("hidden", "typing-dim");
        }
      }
    }
  });
  el.shutdownBtn.addEventListener("click", shutdownApp);
  el.shutdownFromSettingsBtn.addEventListener("click", shutdownApp);
  el.closeTabBtn.addEventListener("click", () => {
    window.close();
    el.shutdownHint.textContent = "ブラウザの仕様で自動で閉じられない場合は、そのままタブの × ボタンで閉じてください。";
  });

  el.optRestriction.addEventListener("change", () => {
    const nextRestricted = el.optRestriction.checked;
    const currentFull = getFullBody();
    state.settings.paragraphRestriction = nextRestricted;
    loadBodyIntoModel(currentFull);
    persistSettings({ paragraphRestriction: nextRestricted });
    focusActiveEditor();
  });
  el.optFade.addEventListener("change", () => persistSettings({ fadeEnabled: el.optFade.checked }));
  el.optFont.addEventListener("change", () => persistSettings({ fontFamily: el.optFont.value }));
  el.optAutoHideUi.addEventListener("change", () => persistSettings({ autoHideUi: el.optAutoHideUi.checked }));
  if (el.optHideCharCount) {
    el.optHideCharCount.addEventListener("change", () => persistSettings({ hideCharCount: el.optHideCharCount.checked }));
  }
  if (el.optAdaptivePrompt) {
    el.optAdaptivePrompt.addEventListener("change", () => persistSettings({ adaptivePrompt: el.optAdaptivePrompt.checked }));
  }
  if (el.optHabitAnchor) {
    el.optHabitAnchor.addEventListener("change", () => persistSettings({ habitAnchor: el.optHabitAnchor.value.trim() }));
  }
  if (el.optCircadian) {
    el.optCircadian.addEventListener("change", () => persistSettings({ circadianLight: el.optCircadian.checked }));
  }
  el.optBird.addEventListener("change", () => persistSettings({ birdEnabled: el.optBird.checked }));
  if (el.optAmbient) {
    el.optAmbient.addEventListener("change", () => persistSettings({ ambientEnabled: el.optAmbient.checked }));
  }
  el.optSize.addEventListener("input", () => {
    el.optSizeLabel.textContent = el.optSize.value;
    persistSettings({ fontSizePx: Number(el.optSize.value) });
  });
  if (el.optTextWidth) {
    el.optTextWidth.addEventListener("input", () => {
      if (el.optTextWidthLabel) el.optTextWidthLabel.textContent = el.optTextWidth.value;
      persistSettings({ textWidthPct: Number(el.optTextWidth.value) });
    });
  }
  el.optBrightness.addEventListener("input", () => {
    el.optBrightnessLabel.textContent = el.optBrightness.value;
    persistSettings({ brightness: Number(el.optBrightness.value) / 100 });
  });
  el.optSound.addEventListener("change", () => persistSettings({ soundEnabled: el.optSound.checked }));
  if (el.optSoundPlayMode) {
    el.optSoundPlayMode.addEventListener("change", () => {
      persistSettings({ soundPlayMode: el.optSoundPlayMode.value });
      window.DawnAudio.playKeyFriction(85, "KeyG");
    });
  }
  el.optSoundPattern.addEventListener("change", () => {
    persistSettings({ soundPattern: el.optSoundPattern.value });
    window.DawnAudio.playParagraphChime();
  });
  el.optMusicMood.addEventListener("change", () => {
    persistSettings({ musicMood: el.optMusicMood.value });
    window.DawnAudio.playParagraphChime();
  });
  el.optVolume.addEventListener("input", () => {
    el.optVolumeLabel.textContent = el.optVolume.value;
    persistSettings({ soundVolume: Number(el.optVolume.value) / 100 });
  });
  el.optVolume.addEventListener("change", () => {
    window.DawnAudio.playKeyFriction();
  });
  el.testTypeSoundBtn.addEventListener("click", () => {
    window.DawnAudio.playKeyFriction();
  });
  el.testDropSoundBtn.addEventListener("click", () => {
    window.DawnAudio.playParagraphChime();
  });
  el.optReducedMotion.addEventListener("change", () => {
    persistSettings({ reducedMotion: el.optReducedMotion.checked });
  });

  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  function formatFriendlyDate(iso) {
    try {
      const d = new Date(iso);
      const now = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const dayDiff = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
      if (dayDiff === 0) return `今日 ${hhmm}`;
      if (dayDiff === 1) return `昨日 ${hhmm}`;
      return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
    } catch {
      return iso;
    }
  }

  async function init() {
    try {
      const boot = await apiFetch("/api/bootstrap");
      state.token = boot.token || "";
      state.lastClosingSentence = boot.lastClosingSentence || "";
      state.settings = Object.assign({}, state.settings, boot.settings || {});
      applySettingsToUi();

      if (Array.isArray(boot.drafts) && boot.drafts.length > 0) {
        const renderDraftList = (items) => {
          el.draftList.textContent = "";
          if (!items.length) {
            startNewSession();
            return;
          }
          items.forEach((d) => {
            const li = document.createElement("li");
            li.className = "draft-item";

            const info = document.createElement("div");
            info.className = "draft-info";
            const meta = document.createElement("div");
            meta.className = "draft-meta";
            meta.textContent = `${formatFriendlyDate(d.startedAt)}（${d.charCount}文字）`;
            info.appendChild(meta);
            if (d.preview) {
              const prev = document.createElement("div");
              prev.className = "draft-preview";
              prev.textContent = d.preview;
              info.appendChild(prev);
            }

            const actions = document.createElement("div");
            actions.className = "draft-actions";
            const resumeBtn = document.createElement("button");
            resumeBtn.type = "button";
            resumeBtn.className = "ghost-btn";
            resumeBtn.textContent = "続きから";
            resumeBtn.addEventListener("click", () => resumeSession(d.sessionId));

            const archiveBtn = document.createElement("button");
            archiveBtn.type = "button";
            archiveBtn.className = "minimal-btn";
            archiveBtn.title = "一覧から片付ける（ファイルは復旧フォルダへ安全退避）";
            archiveBtn.textContent = "片付ける";
            archiveBtn.addEventListener("click", async () => {
              try {
                await apiFetch(`/api/sessions/${encodeURIComponent(d.sessionId)}/draft`, { method: "DELETE" });
                const remaining = items.filter((x) => x.sessionId !== d.sessionId);
                renderDraftList(remaining);
              } catch (err) {
                showError(err.message);
              }
            });

            actions.appendChild(resumeBtn);
            actions.appendChild(archiveBtn);
            li.appendChild(info);
            li.appendChild(actions);
            el.draftList.appendChild(li);
          });
        };
        renderDraftList(boot.drafts);
        showView("resume");
      } else {
        startNewSession();
      }

      // 検証用クエリ（通常利用時は無視）：?demoChars=300&demoPrompt=1&demoHideUi=1&demoClose=1&demoFont=handwriting
      const qs = new URLSearchParams(window.location.search);
      if (qs.has("demoFont")) {
        state.settings.fontFamily = qs.get("demoFont");
        applySettingsToUi();
      }
      if (qs.has("demoChars")) {
        const n = Math.max(0, Number(qs.get("demoChars") || 0));
        const sample = "静かな朝の光が、少しずつ山の向こうから満ちてくる。".repeat(Math.ceil(n / 24)).slice(0, n);
        const lines = [];
        for (let i = 0; i < sample.length; i += 42) lines.push(sample.slice(i, i + 42));
        loadBodyIntoModel(lines.join("\n"));
        updateSunriseFromBody(true);
      }
      if (qs.has("demoProgress")) {
        const dp = Number(qs.get("demoProgress"));
        if (Number.isFinite(dp)) {
          state.presentationProgress = Math.max(0, Math.min(1, dp));
          window.DawnAudio.configure({ progress: state.presentationProgress });
          window.DawnVisuals.applySunrise(state.presentationProgress, state.settings.brightness, {
            immediate: true,
            reducedMotion: Boolean(state.settings.reducedMotion),
            circadianLight: Boolean(state.settings.circadianLight),
          });
        }
      }
      if (qs.get("demoPrompt") === "1") {
        const p = pickPromptFromCategory("注意回復と環境知覚");
        if (p) {
          el.promptHintText.textContent = p.text;
          el.promptHint.classList.remove("hidden");
        }
      }
      if (qs.get("demoHideUi") === "1" && el.topbar) {
        el.topbar.style.transition = "none";
        el.topbar.classList.add("ui-hidden");
      }
      if (qs.get("demoLife") === "1") {
        window.DawnVisuals.setDemoBirdState(Number(qs.get("demoBirdSpot") || 0), qs.get("demoBirdSing") === "1");
        window.DawnVisuals.spawnFishJump(true);
      }
      if (qs.get("demoBird") === "1") {
        window.DawnVisuals.setDemoBirdState(
          Number(qs.get("demoBirdSpot") || 0),
          qs.get("demoBirdSing") === "1",
          qs.get("demoBirdMode") || "perched"
        );
      }
      if (qs.get("demoPromptDrawer") === "1") {
        openPromptDrawer("自由な連想");
      }
      if (qs.get("demoAffect") === "1") {
        openPromptDrawer("今の気分");
      }
      if (qs.get("demoFish") === "1") {
        const fishT = qs.has("demoFishT") ? Number(qs.get("demoFishT")) : 0.45;
        window.DawnVisuals.setDemoFishState(Number.isFinite(fishT) ? fishT : 0.45);
      }
      if (qs.get("demoSettings") === "1") {
        showTopbarTemporarily();
        el.settingsDrawer.classList.remove("hidden");
      }
      if (qs.has("demoCloseProgress")) {
        if (el.topbar) { el.topbar.style.transition = "none"; el.topbar.classList.add("ui-hidden"); }
        el.editorView.classList.add("hidden");
        window.DawnVisuals.setWindowCloseProgress(Number(qs.get("demoCloseProgress") || 0));
      }
      const populateDemoCompleted = () => {
        if (el.completedMeta) {
          el.completedMeta.textContent = "朝焼け 94% ／ 保存ファイル：2026-11-26_demo.md";
        }
        const sampleTxt = getFullBody() || "静かな朝の光が、少しずつ山の向こうから満ちてくる。なぜなら心が落ち着いているからだ。";
        state.initialAffectLabel = "ぼんやり半覚醒";
        state.affectLabel = "穏やかな余韻";
        state.postAffectExpanded = false;
        renderPostAffectChips();
        if (el.postAffectLabel) {
          el.postAffectLabel.textContent = "今の気持ちに近い言葉を選んでおけます";
        }
        if (el.reflectionMirror) {
          el.reflectionMirror.textContent = buildReflectionMirror(sampleTxt, "8分12秒");
          el.reflectionMirror.classList.remove("hidden");
        }
        if (el.completedPreview) el.completedPreview.textContent = sampleTxt;
        if (el.exportLink) el.exportLink.href = "#";
        showTopbarTemporarily();
        showView("completed");
      };
      if (qs.get("demoClose") === "1") {
        if (el.topbar) { el.topbar.style.transition = "none"; el.topbar.classList.add("ui-hidden"); }
        el.editorView.classList.add("hidden");
        window.DawnVisuals.playClosingRitual(() => {
          if (qs.get("demoCompleted") === "1") {
            populateDemoCompleted();
          }
        }, true);
      } else if (qs.get("demoCompleted") === "1") {
        window.DawnVisuals.playClosingRitual(() => {
          populateDemoCompleted();
        }, true);
      }
    } catch (err) {
      showError("初期化に失敗しました: " + err.message);
    }
  }

  init();
})();
