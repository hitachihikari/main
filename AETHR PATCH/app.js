/**
 * AETHER PATCH — Modular Ambient Drone Synthesizer (Pure Web Audio API)
 * ---------------------------------------------------------------------
 * 構成:
 *  1. 定数・コード定義・モジュール仕様
 *  2. Web Audio エンジン（各モジュールのDSP生成・更新・接続・破棄）
 *  3. パッチンググラフ管理（分岐・合流・ゼロ遅延ループ防止・プリセット）
 *  4. キャンバスUI描画・ドラッグ移動・ベジェ曲線ケーブル描画
 *  5. リアルタイムオシロスコープ & LFO LEDアニメーション & PWA登録
 */

(() => {
  'use strict';

  /* =====================================================================
     1. 定数・コード定義・モジュール定義
     ===================================================================== */

  // アンビエント向けテンションコード（基準オクターブ 0 でのMIDIノート配列・各5声）
  const CHORD_LIBRARY = {
    'Cmaj9':     [48, 55, 59, 62, 64], // C3, G3, B3, D4, E4
    'Dm9':       [50, 57, 60, 64, 65], // D3, A3, C4, E4, F4
    'Em7':       [52, 55, 59, 62, 67], // E3, G3, B3, D4, G4
    'Em9':       [52, 55, 59, 62, 66], // E3, G3, B3, D4, F#4
    'Fmaj7#11':  [53, 57, 60, 64, 71], // F3, A3, C4, E4, B4
    'Gsus4':     [43, 50, 55, 60, 62], // G2, D3, G3, C4, D4
    'Gadd9':     [43, 50, 57, 59, 62], // G2, D3, A3, B3, D4
    'Am9':       [45, 52, 55, 59, 60], // A2, E3, G3, B3, C4
    'Bbmaj9':    [46, 53, 57, 60, 62], // Bb2, F3, A3, C4, D4
    'F#m11':     [42, 49, 52, 57, 59], // F#2, C#3, E3, A3, B3
    'Cm9':       [48, 55, 58, 62, 63], // C3, G3, Bb3, D4, Eb4
    'Ebmaj9':    [51, 55, 58, 62, 65], // Eb3, G3, Bb3, D4, F4
    'Abmaj7#11': [44, 51, 55, 58, 62], // Ab2, Eb3, G3, Bb3, D4
    'Fm9':       [41, 48, 51, 55, 56], // F2, C3, Eb3, G3, Ab3
  };

  // アンビエント向けコード進行プリセット
  const CHORD_PROGRESSIONS = {
    off: {
      label: 'Off（単一コード固定）',
      chords: null,
    },
    canon: {
      label: 'Ethereal Drift（王道アンビエント）',
      chords: ['Cmaj9', 'Gsus4', 'Am9', 'Fmaj7#11'],
    },
    floating: {
      label: 'Floating Lydian（浮遊・下降）',
      chords: ['Fmaj7#11', 'Em9', 'Dm9', 'Cmaj9'],
    },
    nocturne: {
      label: 'Midnight Nocturne（夜想曲）',
      chords: ['Am9', 'Fmaj7#11', 'Cmaj9', 'Gadd9'],
    },
    horizon: {
      label: 'Distant Horizon（シネマティック）',
      chords: ['Bbmaj9', 'Cmaj9', 'Dm9', 'Am9'],
    },
    velvet: {
      label: 'Velvet Minor（深いマイナー）',
      chords: ['Cm9', 'Abmaj7#11', 'Ebmaj9', 'Bbmaj9'],
    },
    mist: {
      label: 'Twilight Mist（静謐・ドリーミー）',
      chords: ['Fmaj7#11', 'Gadd9', 'Em9', 'Am9'],
    },
    generative: {
      label: 'Generative Drift（自動生成）',
      chords: 'generative',
    },
  };

  // Generative Drift 用の和声遷移マップ（自然につながる近親和音へ遷移）
  const GENERATIVE_TRANSITIONS = {
    'Cmaj9':    ['Am9', 'Fmaj7#11', 'Em9', 'Gsus4'],
    'Am9':      ['Fmaj7#11', 'Dm9', 'Em7', 'Cmaj9'],
    'Fmaj7#11': ['Em9', 'Gadd9', 'Dm9', 'Cmaj9'],
    'Dm9':      ['Gsus4', 'Gadd9', 'Cmaj9', 'Am9'],
    'Em9':      ['Am9', 'Fmaj7#11', 'Cmaj9', 'Dm9'],
    'Em7':      ['Am9', 'Fmaj7#11', 'Dm9', 'Cmaj9'],
    'Gsus4':    ['Cmaj9', 'Am9', 'Fmaj7#11', 'Gadd9'],
    'Gadd9':    ['Cmaj9', 'Am9', 'Em9', 'Fmaj7#11'],
  };

  // 音声ケーブルのカラーパレット（視認性向上のため接続ごとにローテーション）
  const AUDIO_CABLE_COLORS = ['#38bdf8', '#34d399', '#2dd4bf', '#60a5fa', '#f59e0b'];
  const CV_CABLE_COLOR = '#c084fc';

  // モジュール種別ごとのメタ情報とデフォルトパラメータ
  const MODULE_DEFS = {
    synth: {
      title: 'Chord Synth',
      deletable: false,
      bypassable: false,
      jacks: [
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' }
      ],
      defaults: () => ({
        chord: 'Cmaj9',
        progression: 'canon',
        syncMode: 'sync', // 'sync'（BPM小節同期） | 'free'（秒指定）
        bars: 2,          // Syncモード時の小節数（1小節 = 4拍 / 8ステップ）
        interval: 8.0,    // Freeモード時の切替間隔（秒）
        glide: 0.8,
        octave: 0,
        waveform: 'sawtooth',
        detune: 14,
      }),
    },
    master: {
      title: 'Master Out',
      deletable: false,
      bypassable: false,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' }
      ],
      defaults: () => ({
        volume: 0.78,
      }),
    },
    filter: {
      title: 'Filter',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
        { id: 'cutoffCv', label: 'Cutoff CV', dir: 'in', signal: 'cv' },
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        filterType: 'lowpass',
        cutoffNorm: 0.52, // 対数スケール 0..1 -> 60Hz..12000Hz (0.52 ≈ 940Hz)
        resonance: 2.6,
      }),
    },
    delay: {
      title: 'PingPong Delay',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
        { id: 'timeCv', label: 'Time CV', dir: 'in', signal: 'cv' },
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        time: 0.44,
        feedback: 0.54,
        mix: 0.42,
      }),
    },
    reverb: {
      title: 'Space Reverb',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        decay: 4.6,
        mix: 0.55,
      }),
    },
    chorus: {
      title: 'Chorus / Phaser',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        mode: 'chorus',
        rate: 0.42,
        depth: 0.62,
        mix: 0.5,
      }),
    },
    distortion: {
      title: 'Overdrive',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        drive: 0.35,
        mix: 0.4,
      }),
    },
    tremolo: {
      title: 'Tremolo / Pan',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'in', label: 'In', dir: 'in', signal: 'audio' },
        { id: 'rateCv', label: 'Rate CV', dir: 'in', signal: 'cv' },
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        mode: 'autopan',
        rate: 0.32,
        depth: 0.65,
      }),
    },
    lfo: {
      title: 'LFO Modulator',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'cvOut', label: 'CV Out', dir: 'out', signal: 'cv' },
      ],
      defaults: () => ({
        waveform: 'sine',
        rate: 0.14,
        depth: 0.55,
      }),
    },
    rhythm: {
      title: 'Rhythm Pulse',
      deletable: true,
      bypassable: true,
      jacks: [
        { id: 'out', label: 'Out', dir: 'out', signal: 'audio' },
      ],
      defaults: () => ({
        pattern: 'chill',
        bpm: 78,
        toneNorm: 0.58,
        level: 0.65,
        kickOn: true,
        percOn: true,
        hatOn: true,
      }),
    },
  };

  // シンプルなアンビエント向け 8 ステップ・リズムパターン
  const RHYTHM_PATTERNS = {
    chill: {
      label: 'Chill Pulse（定番チル）',
      kick: [1, 0, 0, 0, 0, 0, 1, 0],
      perc: [0, 0, 0, 0, 1, 0, 0, 0],
      hat:  [0, 0, 1, 0, 0, 0, 1, 1],
    },
    heartbeat: {
      label: 'Heartbeat（静かな鼓動）',
      kick: [1, 0, 0, 0, 1, 0, 0, 0],
      perc: [0, 0, 0, 0, 0, 0, 0, 0],
      hat:  [0, 0, 1, 0, 0, 0, 1, 0],
    },
    dub: {
      label: 'Ambient Dub（ダブ風）',
      kick: [1, 0, 0, 1, 0, 0, 0, 0],
      perc: [0, 0, 0, 0, 0, 0, 1, 0],
      hat:  [0, 0, 1, 0, 1, 0, 1, 1],
    },
    brush: {
      label: 'Soft Brush（軽やか・キックなし）',
      kick: [0, 0, 0, 0, 0, 0, 0, 0],
      perc: [0, 0, 1, 0, 0, 0, 1, 0],
      hat:  [1, 0, 1, 1, 1, 0, 1, 0],
    },
    minimal: {
      label: 'Minimal 4/4（規則的パルス）',
      kick: [1, 0, 1, 0, 1, 0, 1, 0],
      perc: [0, 0, 0, 0, 0, 1, 0, 0],
      hat:  [0, 1, 0, 1, 0, 1, 0, 1],
    },
  };

  /* =====================================================================
     ユーティリティ関数
     ===================================================================== */

  const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);
  const normToCutoff = (norm) => 60 * Math.pow(200, Math.max(0, Math.min(1, norm)));
  const normToRhythmTone = (norm) => 350 * Math.pow(24, Math.max(0, Math.min(1, norm)));
  const formatFreq = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`);
  const formatPct = (v) => `${Math.round(v * 100)}%`;

  let idCounter = 1;
  const nextId = (prefix) => `${prefix}_${idCounter++}`;

  /* =====================================================================
     アプリケーション状態
     ===================================================================== */

  const state = {
    audioCtx: null,
    isPlaying: false,
    modules: new Map(), // id -> ModuleModel
    cables: [],         // { id, fromMod, fromJack, toMod, toJack, signal, color }
    cableColorIdx: 0,
    dragNode: null,     // モジュール移動ドラッグ中データ
    dragCable: null,    // ケーブル接続ドラッグ中データ
    scopeCanvas: null,  // Master Out 内オシロスコープ要素
    toastTimer: null,
    // 共通マスタートランスポート（Rhythm BPM と Chord 小節同期の基準クロック）
    transport: {
      bpm: 78,
      totalStep: 0,
      stepsSinceChord: 0,
      nextStepTime: 0,
      chordStartTime: 0,
    },
    // コード進行スケジューラ状態
    progression: {
      stepIndex: 0,
      elapsed: 0,
      lastTick: performance.now(),
      ui: null, // { box, pillsWrap, barFill, chordSelect, octaveSeg, updateBarsLabel }
    },
  };

  // DOM 参照
  const dom = {
    audioToggleBtn: document.getElementById('audioToggleBtn'),
    audioToggleIcon: document.getElementById('audioToggleIcon'),
    audioToggleLabel: document.getElementById('audioToggleLabel'),
    audioStatusLed: document.getElementById('audioStatusLed'),
    addModuleSelect: document.getElementById('addModuleSelect'),
    presetSelect: document.getElementById('presetSelect'),
    autoLayoutBtn: document.getElementById('autoLayoutBtn'),
    clearCablesBtn: document.getElementById('clearCablesBtn'),
    helpToggleBtn: document.getElementById('helpToggleBtn'),
    helpModal: document.getElementById('helpModal'),
    helpCloseBtn: document.getElementById('helpCloseBtn'),
    workspace: document.getElementById('workspace'),
    canvasStage: document.getElementById('canvasStage'),
    cablesGroup: document.getElementById('cablesGroup'),
    dragCablePath: document.getElementById('dragCablePath'),
    nodesLayer: document.getElementById('nodesLayer'),
    toast: document.getElementById('toast'),
  };

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.remove('visible');
    }, 2400);
  }

  /* =====================================================================
     2. Web Audio エンジン（各モジュールのDSP生成・更新・破棄）
     ===================================================================== */

  /**
   * 滑らかに AudioParam を変更するヘルパー（プチノイズ防止・時刻指定対応）
   */
  function rampParam(param, value, timeConstant = 0.03, atTime = null) {
    if (!state.audioCtx || !param) return;
    const t = atTime !== null ? atTime : state.audioCtx.currentTime;
    param.setTargetAtTime(value, t, timeConstant);
  }

  /**
   * リバーブ用のステレオ・インパルス応答（IR）をアルゴリズム生成
   */
  function createReverbImpulse(ctx, decaySeconds) {
    const rate = ctx.sampleRate;
    const duration = Math.max(0.4, Math.min(8.5, decaySeconds));
    const length = Math.floor(rate * duration);
    const buffer = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      const damp = 0.28 + ch * 0.04; // 左右でわずかに異なる高域減衰で広がりを演出
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const white = Math.random() * 2 - 1;
        // 簡易ワンポールLPFで耳障りな高域を抑える
        lp = lp + damp * (white - lp);
        // 立ち上がりの短いフェードイン＋自然な指数減衰
        const attack = Math.min(1, i / (rate * 0.018));
        const env = Math.pow(1 - t, 2.6) * attack;
        data[i] = lp * env * 0.85;
      }
    }
    return buffer;
  }

  /**
   * オーバードライブ用ソフトクリッピング波形カーブ生成
   */
  function createDriveCurve(drive) {
    const samples = 1024;
    const curve = new Float32Array(samples);
    const k = 1 + drive * 28;
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * k) / Math.tanh(k);
    }
    return curve;
  }

  /**
   * パーカッション用ショート・ホワイトノイズバッファをキャッシュ生成
   */
  let sharedNoiseBuffer = null;
  function getNoiseBuffer(ctx) {
    if (sharedNoiseBuffer && sharedNoiseBuffer.sampleRate === ctx.sampleRate) {
      return sharedNoiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    sharedNoiseBuffer = buf;
    return buf;
  }

  /**
   * Rhythm Pulse：1ステップ分のソフトなパーカッション音をWeb Audio合成
   */
  function triggerRhythmStep(ctx, mod, stepIdx, time) {
    const a = mod.audio;
    if (!a || !a.bus) return;
    const p = mod.params;
    const pat = RHYTHM_PATTERNS[p.pattern] || RHYTHM_PATTERNS.chill;

    // 1. Soft Kick（丸みのあるディープ・サインキック）
    if (p.kickOn && pat.kick[stepIdx]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(118, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.55, time + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.28);

      osc.connect(gain);
      gain.connect(a.bus);
      osc.start(time);
      osc.stop(time + 0.3);
    }

    // 2. Soft Wood Rim / Perc（控えめな有機的リムクリック）
    if (p.percOn && pat.perc[stepIdx]) {
      const osc = ctx.createOscillator();
      const bp = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(760, time);
      osc.frequency.exponentialRampToValueAtTime(420, time + 0.045);

      bp.type = 'bandpass';
      bp.frequency.value = 950;
      bp.Q.value = 2.4;

      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.24, time + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.075);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(a.bus);
      osc.start(time);
      osc.stop(time + 0.09);
    }

    // 3. Air Hat / Brush（繊細なハイパス・ブラシハット）
    if (p.hatOn && pat.hat[stepIdx]) {
      const src = ctx.createBufferSource();
      src.buffer = getNoiseBuffer(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6200;

      const gain = ctx.createGain();
      const accent = stepIdx % 2 === 0 ? 0.12 : 0.075;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(accent, time + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

      src.connect(hp);
      hp.connect(gain);
      gain.connect(a.bus);
      src.start(time);
      src.stop(time + 0.07);
    }

    // ステップLEDの点灯タイミングを音声発音時刻に同期
    const delayMs = Math.max(0, (time - ctx.currentTime) * 1000);
    setTimeout(() => {
      if (!mod.stepEls) return;
      mod.stepEls.forEach((dot, i) => dot.classList.toggle('current', i === stepIdx));
    }, delayMs);
  }

  /**
   * エフェクト共通のバイパス＋入出力ラッパー構造を生成
   */
  function createBypassWrapper(ctx) {
    const input = ctx.createGain();
    const activeGain = ctx.createGain();
    const bypassGain = ctx.createGain();
    const output = ctx.createGain();

    input.connect(bypassGain);
    bypassGain.connect(output);
    activeGain.connect(output);

    activeGain.gain.value = 1;
    bypassGain.gain.value = 0;

    return { input, activeGain, bypassGain, output };
  }

  /**
   * モジュールモデルに対応する Web Audio ノード群を生成
   */
  function createAudioModule(mod) {
    const ctx = state.audioCtx;
    if (!ctx) return null;

    const p = mod.params;
    let audio = null;

    if (mod.type === 'synth') {
      // --- Chord Drone Oscillator（5声 × デチューン2基 = 10オシレータ）---
      const out = ctx.createGain();
      const warmFilter = ctx.createBiquadFilter();
      warmFilter.type = 'lowpass';
      warmFilter.frequency.value = 10500;
      warmFilter.Q.value = 0.5;
      warmFilter.connect(out);

      const voices = [];
      const pans = [-0.55, -0.25, 0, 0.25, 0.55];
      const notes = CHORD_LIBRARY[p.chord] || CHORD_LIBRARY['Cmaj9'];

      notes.forEach((midi, idx) => {
        const voiceGain = ctx.createGain();
        voiceGain.gain.value = 0.082; // クリップしない控えめなヘッドルーム
        const panner = ctx.createStereoPanner();
        panner.pan.value = pans[idx % pans.length];
        voiceGain.connect(panner);
        panner.connect(warmFilter);

        const oscA = ctx.createOscillator();
        const oscB = ctx.createOscillator();
        oscA.type = p.waveform;
        oscB.type = p.waveform;
        const freq = midiToFreq(midi + p.octave * 12);
        oscA.frequency.value = freq;
        oscB.frequency.value = freq;
        oscA.detune.value = -p.detune - idx * 0.7;
        oscB.detune.value = p.detune + idx * 0.7;

        oscA.connect(voiceGain);
        oscB.connect(voiceGain);
        oscA.start();
        oscB.start();

        voices.push({ oscA, oscB, voiceGain, panner });
      });

      audio = {
        jacks: { out },
        voices,
        warmFilter,
        dispose() {
          voices.forEach(({ oscA, oscB }) => {
            try { oscA.stop(); oscB.stop(); } catch (_) {}
            try { oscA.disconnect(); oscB.disconnect(); } catch (_) {}
          });
          try { out.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'master') {
      // --- Master Out（安全リミッター＋フェード＋ボリューム＋アナライザー）---
      const input = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.2;

      const fadeGain = ctx.createGain();
      // 起動時やプリセット切替時は 0 から開始してポップノイズを防止
      fadeGain.gain.value = 0;

      const volGain = ctx.createGain();
      volGain.gain.value = p.volume;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.85;

      input.connect(compressor);
      compressor.connect(fadeGain);
      fadeGain.connect(volGain);
      volGain.connect(analyser);
      analyser.connect(ctx.destination);

      audio = {
        jacks: { in: input },
        fadeGain,
        volGain,
        analyser,
        dispose() {
          try { input.disconnect(); analyser.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'filter') {
      // --- Filter（Lowpass / Highpass + Cutoff CV変調入力）---
      const wrap = createBypassWrapper(ctx);
      const biquad = ctx.createBiquadFilter();
      biquad.type = p.filterType;
      biquad.frequency.value = normToCutoff(p.cutoffNorm);
      biquad.Q.value = p.resonance;

      // CV入力は detune に接続（±2オクターブ変調。負の周波数にならず安全）
      const cutoffCv = ctx.createGain();
      cutoffCv.gain.value = 2400;
      cutoffCv.connect(biquad.detune);

      wrap.input.connect(biquad);
      biquad.connect(wrap.activeGain);

      audio = {
        jacks: { in: wrap.input, cutoffCv, out: wrap.output },
        wrap,
        biquad,
        dispose() {
          try { wrap.output.disconnect(); cutoffCv.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'delay') {
      // --- Stereo Ping-Pong Delay（L→R→L反復＋温かみのあるLPF帰還）---
      const wrap = createBypassWrapper(ctx);
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();

      const delayL = ctx.createDelay(2.0);
      const delayR = ctx.createDelay(2.0);
      delayL.delayTime.value = p.time;
      delayR.delayTime.value = p.time;

      const panL = ctx.createStereoPanner();
      const panR = ctx.createStereoPanner();
      panL.pan.value = -0.82;
      panR.pan.value = 0.82;

      const fbLtoR = ctx.createGain();
      const fbRtoL = ctx.createGain();
      const fbStage = Math.sqrt(Math.min(0.88, Math.max(0, p.feedback)));
      fbLtoR.gain.value = fbStage;
      fbRtoL.gain.value = fbStage;

      // フィードバック経路にテープ風のローパスフィルタを挿入
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 3600;

      // Time CV入力（±25ms程度の揺らぎでテープエコー風の変調）
      const timeCv = ctx.createGain();
      timeCv.gain.value = 0.024;
      timeCv.connect(delayL.delayTime);
      timeCv.connect(delayR.delayTime);

      wrap.input.connect(dryGain);
      dryGain.connect(wrap.activeGain);

      wrap.input.connect(delayL);
      delayL.connect(panL);
      panL.connect(wetGain);

      delayL.connect(fbLtoR);
      fbLtoR.connect(damp);
      damp.connect(delayR);
      delayR.connect(panR);
      panR.connect(wetGain);

      delayR.connect(fbRtoL);
      fbRtoL.connect(delayL);

      wetGain.connect(wrap.activeGain);

      dryGain.gain.value = 1 - p.mix * 0.65;
      wetGain.gain.value = p.mix;

      audio = {
        jacks: { in: wrap.input, timeCv, out: wrap.output },
        wrap,
        dryGain,
        wetGain,
        delayL,
        delayR,
        fbLtoR,
        fbRtoL,
        dispose() {
          try {
            fbLtoR.disconnect();
            fbRtoL.disconnect();
            wrap.output.disconnect();
            timeCv.disconnect();
          } catch (_) {}
        },
      };
    } else if (mod.type === 'reverb') {
      // --- Space Reverb（アルゴリズム生成IRによるConvolver）---
      const wrap = createBypassWrapper(ctx);
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx, p.decay);

      wrap.input.connect(dryGain);
      dryGain.connect(wrap.activeGain);

      wrap.input.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(wrap.activeGain);

      dryGain.gain.value = 1 - p.mix * 0.55;
      wetGain.gain.value = p.mix * 1.15;

      audio = {
        jacks: { in: wrap.input, out: wrap.output },
        wrap,
        dryGain,
        wetGain,
        convolver,
        irTimer: null,
        dispose() {
          clearTimeout(this.irTimer);
          try { wrap.output.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'chorus') {
      // --- Chorus / Phaser 切替モジュレーション ---
      const wrap = createBypassWrapper(ctx);
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const chorusBus = ctx.createGain();
      const phaserBus = ctx.createGain();

      // 共通内部LFO
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = p.rate;

      // Chorus ブランチ（逆位相ステレオ変調ディレイ）
      const delayL = ctx.createDelay(0.1);
      const delayR = ctx.createDelay(0.1);
      delayL.delayTime.value = 0.018;
      delayR.delayTime.value = 0.023;
      const depthL = ctx.createGain();
      const depthR = ctx.createGain();
      depthL.gain.value = p.depth * 0.0065;
      depthR.gain.value = -p.depth * 0.0065;
      lfo.connect(depthL);
      lfo.connect(depthR);
      depthL.connect(delayL.delayTime);
      depthR.connect(delayR.delayTime);

      const panL = ctx.createStereoPanner();
      const panR = ctx.createStereoPanner();
      panL.pan.value = -0.7;
      panR.pan.value = 0.7;

      wrap.input.connect(delayL);
      wrap.input.connect(delayR);
      delayL.connect(panL);
      delayR.connect(panR);
      panL.connect(chorusBus);
      panR.connect(chorusBus);

      // Phaser ブランチ（4段オールパスフィルタ＋フィードバック）
      const stages = [];
      const phaserDepth = ctx.createGain();
      phaserDepth.gain.value = p.depth * 1800;
      lfo.connect(phaserDepth);

      let prev = wrap.input;
      for (let i = 0; i < 4; i++) {
        const ap = ctx.createBiquadFilter();
        ap.type = 'allpass';
        ap.frequency.value = 500 + i * 380;
        ap.Q.value = 1.4;
        phaserDepth.connect(ap.detune);
        prev.connect(ap);
        prev = ap;
        stages.push(ap);
      }
      // ゼロ遅延ループ回避のため 4ms の微小ディレイ経由でフィードバック
      const phaserFb = ctx.createGain();
      phaserFb.gain.value = 0.36;
      const phaserFbDelay = ctx.createDelay(0.05);
      phaserFbDelay.delayTime.value = 0.004;
      prev.connect(phaserFb);
      phaserFb.connect(phaserFbDelay);
      phaserFbDelay.connect(stages[0]);
      prev.connect(phaserBus);

      // モード選択ゲイン
      chorusBus.gain.value = p.mode === 'chorus' ? 1 : 0;
      phaserBus.gain.value = p.mode === 'phaser' ? 1 : 0;

      wrap.input.connect(dryGain);
      dryGain.connect(wrap.activeGain);
      chorusBus.connect(wetGain);
      phaserBus.connect(wetGain);
      wetGain.connect(wrap.activeGain);

      dryGain.gain.value = 1 - p.mix * 0.5;
      wetGain.gain.value = p.mix;

      lfo.start();

      audio = {
        jacks: { in: wrap.input, out: wrap.output },
        wrap,
        dryGain,
        wetGain,
        chorusBus,
        phaserBus,
        lfo,
        depthL,
        depthR,
        phaserDepth,
        dispose() {
          try { lfo.stop(); lfo.disconnect(); } catch (_) {}
          try { phaserFb.disconnect(); wrap.output.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'distortion') {
      // --- Warm Overdrive / Distortion ---
      const wrap = createBypassWrapper(ctx);
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      const preGain = ctx.createGain();
      const shaper = ctx.createWaveShaper();
      const tone = ctx.createBiquadFilter();
      const postGain = ctx.createGain();

      shaper.curve = createDriveCurve(p.drive);
      shaper.oversample = '2x';
      tone.type = 'lowpass';
      tone.frequency.value = 4600 - p.drive * 1800;

      preGain.gain.value = 1 + p.drive * 4.5;
      postGain.gain.value = 1 / (1 + p.drive * 1.15);

      wrap.input.connect(dryGain);
      dryGain.connect(wrap.activeGain);

      wrap.input.connect(preGain);
      preGain.connect(shaper);
      shaper.connect(tone);
      tone.connect(postGain);
      postGain.connect(wetGain);
      wetGain.connect(wrap.activeGain);

      dryGain.gain.value = 1 - p.mix * 0.7;
      wetGain.gain.value = p.mix;

      audio = {
        jacks: { in: wrap.input, out: wrap.output },
        wrap,
        dryGain,
        wetGain,
        preGain,
        shaper,
        tone,
        postGain,
        dispose() {
          try { wrap.output.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'tremolo') {
      // --- Tremolo / AutoPan（周期的な音量・定位のうねり）---
      const wrap = createBypassWrapper(ctx);
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = p.rate;

      // AutoPan ブランチ
      const panner = ctx.createStereoPanner();
      const panDepth = ctx.createGain();
      panDepth.gain.value = p.depth * 0.92;
      lfo.connect(panDepth);
      panDepth.connect(panner.pan);

      const autopanBus = ctx.createGain();
      wrap.input.connect(panner);
      panner.connect(autopanBus);
      autopanBus.connect(wrap.activeGain);

      // Tremolo ブランチ（常に正のゲイン範囲 1-depth .. 1.0 で変調）
      const tremVca = ctx.createGain();
      tremVca.gain.value = 1 - p.depth * 0.48;
      const tremDepth = ctx.createGain();
      tremDepth.gain.value = p.depth * 0.48;
      lfo.connect(tremDepth);
      tremDepth.connect(tremVca.gain);

      const tremBus = ctx.createGain();
      wrap.input.connect(tremVca);
      tremVca.connect(tremBus);
      tremBus.connect(wrap.activeGain);

      autopanBus.gain.value = p.mode === 'autopan' ? 1 : 0;
      tremBus.gain.value = p.mode === 'tremolo' ? 1 : 0;

      // Rate CV入力
      const rateCv = ctx.createGain();
      rateCv.gain.value = 2.5;
      rateCv.connect(lfo.frequency);

      lfo.start();

      audio = {
        jacks: { in: wrap.input, rateCv, out: wrap.output },
        wrap,
        lfo,
        panDepth,
        tremVca,
        tremDepth,
        autopanBus,
        tremBus,
        dispose() {
          try { lfo.stop(); lfo.disconnect(); } catch (_) {}
          try { rateCv.disconnect(); wrap.output.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'lfo') {
      // --- LFO Modulator（CV信号出力モジュール）---
      const osc = ctx.createOscillator();
      osc.type = p.waveform;
      osc.frequency.value = p.rate;

      const depthGain = ctx.createGain();
      depthGain.gain.value = mod.bypassed ? 0 : p.depth;

      const cvOut = ctx.createGain();
      cvOut.gain.value = 1;

      osc.connect(depthGain);
      depthGain.connect(cvOut);
      osc.start();

      audio = {
        jacks: { cvOut },
        osc,
        depthGain,
        dispose() {
          try { osc.stop(); osc.disconnect(); } catch (_) {}
          try { cvOut.disconnect(); } catch (_) {}
        },
      };
    } else if (mod.type === 'rhythm') {
      // --- Rhythm Pulse（シンプルアンビエント・パーカッション音源）---
      const bus = ctx.createGain();
      const toneFilter = ctx.createBiquadFilter();
      toneFilter.type = 'lowpass';
      toneFilter.frequency.value = normToRhythmTone(p.toneNorm);
      toneFilter.Q.value = 0.7;

      const levelGain = ctx.createGain();
      levelGain.gain.value = p.level;

      const out = ctx.createGain();
      out.gain.value = mod.bypassed ? 0 : 1;

      bus.connect(toneFilter);
      toneFilter.connect(levelGain);
      levelGain.connect(out);

      audio = {
        jacks: { out },
        bus,
        toneFilter,
        levelGain,
        out,
        stepIndex: 0,
        nextNoteTime: ctx.currentTime + 0.05,
        dispose() {
          try { bus.disconnect(); out.disconnect(); } catch (_) {}
        },
      };
    }

    mod.audio = audio;
    // 初期バイパス状態を即座に反映
    if (mod.type === 'lfo' && mod.audio) {
      mod.audio.depthGain.gain.value = mod.bypassed ? 0 : mod.params.depth;
    } else if (mod.type === 'rhythm' && mod.audio) {
      mod.audio.out.gain.value = mod.bypassed ? 0 : 1;
    } else if (mod.audio?.wrap) {
      mod.audio.wrap.activeGain.gain.value = mod.bypassed ? 0 : 1;
      mod.audio.wrap.bypassGain.gain.value = mod.bypassed ? 1 : 0;
    }
    return audio;
  }

  /**
   * バイパス状態を Web Audio ノードへ反映
   */
  function applyBypassAudio(mod) {
    if (!mod.audio) return;
    if (mod.type === 'lfo') {
      rampParam(mod.audio.depthGain.gain, mod.bypassed ? 0 : mod.params.depth, 0.03);
      return;
    }
    if (mod.type === 'rhythm') {
      rampParam(mod.audio.out.gain, mod.bypassed ? 0 : 1, 0.025);
      if (mod.bypassed && mod.stepEls) {
        mod.stepEls.forEach((dot) => dot.classList.remove('current'));
      }
      return;
    }
    if (mod.audio.wrap) {
      rampParam(mod.audio.wrap.activeGain.gain, mod.bypassed ? 0 : 1, 0.025);
      rampParam(mod.audio.wrap.bypassGain.gain, mod.bypassed ? 1 : 0, 0.025);
    }
  }

  /**
   * パラメータ変更を Web Audio ノードへリアルタイム反映
   */
  function syncModuleParamAudio(mod, key, atTime = null) {
    if (!mod.audio || !state.audioCtx) return;
    const p = mod.params;
    const a = mod.audio;

    if (mod.type === 'synth') {
      const notes = CHORD_LIBRARY[p.chord] || CHORD_LIBRARY['Cmaj9'];
      const glideTc = Math.max(0.03, (p.glide ?? 0.8) * 0.38);
      a.voices.forEach((v, idx) => {
        if (key === 'chord' || key === 'octave') {
          const freq = midiToFreq(notes[idx] + p.octave * 12);
          // Glide値に応じた滑らかなポルタメントで和音を溶け合わせる
          rampParam(v.oscA.frequency, freq, key === 'chord' ? glideTc : 0.08, atTime);
          rampParam(v.oscB.frequency, freq, key === 'chord' ? glideTc : 0.08, atTime);
        }
        if (key === 'waveform') {
          v.oscA.type = p.waveform;
          v.oscB.type = p.waveform;
        }
        if (key === 'detune') {
          rampParam(v.oscA.detune, -p.detune - idx * 0.7, 0.03);
          rampParam(v.oscB.detune, p.detune + idx * 0.7, 0.03);
        }
      });
    } else if (mod.type === 'master') {
      if (key === 'volume') rampParam(a.volGain.gain, p.volume, 0.03);
    } else if (mod.type === 'filter') {
      if (key === 'filterType') a.biquad.type = p.filterType;
      if (key === 'cutoffNorm') rampParam(a.biquad.frequency, normToCutoff(p.cutoffNorm), 0.03);
      if (key === 'resonance') rampParam(a.biquad.Q, p.resonance, 0.03);
    } else if (mod.type === 'delay') {
      if (key === 'time') {
        rampParam(a.delayL.delayTime, p.time, 0.06);
        rampParam(a.delayR.delayTime, p.time, 0.06);
      }
      if (key === 'feedback') {
        const stage = Math.sqrt(Math.min(0.88, Math.max(0, p.feedback)));
        rampParam(a.fbLtoR.gain, stage, 0.03);
        rampParam(a.fbRtoL.gain, stage, 0.03);
      }
      if (key === 'mix') {
        rampParam(a.dryGain.gain, 1 - p.mix * 0.65, 0.03);
        rampParam(a.wetGain.gain, p.mix, 0.03);
      }
    } else if (mod.type === 'reverb') {
      if (key === 'decay') {
        // IR再生成はドラッグ負荷を抑えるためデバウンス
        clearTimeout(a.irTimer);
        a.irTimer = setTimeout(() => {
          if (state.audioCtx && mod.audio) {
            mod.audio.convolver.buffer = createReverbImpulse(state.audioCtx, mod.params.decay);
          }
        }, 120);
      }
      if (key === 'mix') {
        rampParam(a.dryGain.gain, 1 - p.mix * 0.55, 0.03);
        rampParam(a.wetGain.gain, p.mix * 1.15, 0.03);
      }
    } else if (mod.type === 'chorus') {
      if (key === 'mode') {
        rampParam(a.chorusBus.gain, p.mode === 'chorus' ? 1 : 0, 0.03);
        rampParam(a.phaserBus.gain, p.mode === 'phaser' ? 1 : 0, 0.03);
      }
      if (key === 'rate') rampParam(a.lfo.frequency, p.rate, 0.04);
      if (key === 'depth') {
        rampParam(a.depthL.gain, p.depth * 0.0065, 0.03);
        rampParam(a.depthR.gain, -p.depth * 0.0065, 0.03);
        rampParam(a.phaserDepth.gain, p.depth * 1800, 0.03);
      }
      if (key === 'mix') {
        rampParam(a.dryGain.gain, 1 - p.mix * 0.5, 0.03);
        rampParam(a.wetGain.gain, p.mix, 0.03);
      }
    } else if (mod.type === 'distortion') {
      if (key === 'drive') {
        a.shaper.curve = createDriveCurve(p.drive);
        rampParam(a.preGain.gain, 1 + p.drive * 4.5, 0.03);
        rampParam(a.postGain.gain, 1 / (1 + p.drive * 1.15), 0.03);
        rampParam(a.tone.frequency, 4600 - p.drive * 1800, 0.03);
      }
      if (key === 'mix') {
        rampParam(a.dryGain.gain, 1 - p.mix * 0.7, 0.03);
        rampParam(a.wetGain.gain, p.mix, 0.03);
      }
    } else if (mod.type === 'tremolo') {
      if (key === 'mode') {
        rampParam(a.autopanBus.gain, p.mode === 'autopan' ? 1 : 0, 0.03);
        rampParam(a.tremBus.gain, p.mode === 'tremolo' ? 1 : 0, 0.03);
      }
      if (key === 'rate') rampParam(a.lfo.frequency, p.rate, 0.04);
      if (key === 'depth') {
        rampParam(a.panDepth.gain, p.depth * 0.92, 0.03);
        rampParam(a.tremVca.gain, 1 - p.depth * 0.48, 0.03);
        rampParam(a.tremDepth.gain, p.depth * 0.48, 0.03);
      }
    } else if (mod.type === 'lfo') {
      if (key === 'waveform') a.osc.type = p.waveform;
      if (key === 'rate') rampParam(a.osc.frequency, p.rate, 0.04);
      if (key === 'depth' && !mod.bypassed) rampParam(a.depthGain.gain, p.depth, 0.03);
    } else if (mod.type === 'rhythm') {
      if (key === 'toneNorm') rampParam(a.toneFilter.frequency, normToRhythmTone(p.toneNorm), 0.03);
      if (key === 'level') rampParam(a.levelGain.gain, p.level, 0.03);
      if (key === 'bpm') setMasterBpm(p.bpm, mod.id);
    }
  }

  /**
   * オーディオの再生／停止（フェードイン・フェードアウト制御）
   */
  async function toggleAudioPlayback() {
    if (!state.audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new AudioCtx();
      // 既存の全モジュールとケーブルを実体化
      state.modules.forEach((mod) => createAudioModule(mod));
      state.cables.forEach((cable) => connectAudioCable(cable));
    }

    if (state.audioCtx.state === 'suspended') {
      await state.audioCtx.resume();
    }

    state.isPlaying = !state.isPlaying;
    if (state.isPlaying && state.audioCtx) {
      // 再生開始時にマスタートランスポートを小節頭（1拍目）にリセットして同期開始
      const startAt = state.audioCtx.currentTime + 0.05;
      state.transport.totalStep = 0;
      state.transport.stepsSinceChord = 0;
      state.transport.nextStepTime = startAt;
      state.transport.chordStartTime = startAt;
      state.progression.elapsed = 0;
    }

    const master = findMasterModule();
    if (master && master.audio) {
      const now = state.audioCtx.currentTime;
      const g = master.audio.fadeGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      if (state.isPlaying) {
        // 0.85秒かけて滑らかにフェードイン
        g.linearRampToValueAtTime(1.0, now + 0.85);
      } else {
        // 0.55秒かけて滑らかにフェードアウト
        g.linearRampToValueAtTime(0.0, now + 0.55);
      }
    }

    updatePlaybackUI();
  }

  function findMasterModule() {
    for (const mod of state.modules.values()) {
      if (mod.type === 'master') return mod;
    }
    return null;
  }

  function findSynthModule() {
    for (const mod of state.modules.values()) {
      if (mod.type === 'synth') return mod;
    }
    return null;
  }

  /**
   * 共通マスターBPMを更新し、全 Rhythm Pulse と Chord Synth の表示を同期
   */
  function setMasterBpm(bpm, sourceModId = null) {
    const clamped = Math.max(40, Math.min(180, Math.round(bpm)));
    state.transport.bpm = clamped;

    state.modules.forEach((m) => {
      if (m.type === 'rhythm' && m.id !== sourceModId) {
        m.params.bpm = clamped;
        if (m.bpmInput) m.bpmInput.value = clamped;
        if (m.bpmValEl) m.bpmValEl.textContent = `${clamped} BPM`;
      }
    });

    if (state.progression.ui?.updateBarsLabel) {
      state.progression.ui.updateBarsLabel();
    }
  }

  /**
   * 指定小節数を現在BPMでの秒数表記付き文字列にフォーマット
   */
  function formatBarsLabel(bars) {
    const b = Math.max(1, Math.round(bars));
    const sec = (60 / state.transport.bpm) * 4 * b;
    return `${b} ${b === 1 ? 'Bar' : 'Bars'} (${sec.toFixed(1)} s · ${state.transport.bpm} BPM)`;
  }

  /**
   * コード進行：指定コード（および任意のオクターブ）へ切り替え、UIと音源を同期
   * @param {number|null} atTime Web Audio 予約時刻（指定時は小節頭にサンプル精度で同期）
   */
  function applySynthChord(synth, chordName, stepIndex = null, nextOctave = null, atTime = null) {
    if (!synth || !CHORD_LIBRARY[chordName]) return;
    synth.params.chord = chordName;
    if (nextOctave !== null) {
      synth.params.octave = nextOctave;
    }
    if (stepIndex !== null) {
      state.progression.stepIndex = stepIndex;
    }
    state.progression.elapsed = 0;

    // 音源の切替は指定時刻（小節頭）で即座にスケジュール
    syncModuleParamAudio(synth, 'chord', atTime);

    const ctx = state.audioCtx;
    if (atTime !== null && ctx) {
      state.transport.chordStartTime = atTime;
    } else {
      // 手動ジャンプ時は次の小節頭まで拍を崩さずにカウントを再始動
      state.transport.stepsSinceChord = 0;
      if (ctx) state.transport.chordStartTime = ctx.currentTime;
    }

    // UI 表示の更新は発音時刻に合わせて同期
    const syncUI = () => {
      if (state.progression.ui?.chordSelect) {
        state.progression.ui.chordSelect.value = chordName;
      }
      if (nextOctave !== null && state.progression.ui?.octaveSeg) {
        state.progression.ui.octaveSeg.querySelectorAll('.seg-btn').forEach((btn) => {
          btn.classList.toggle('active', Number(btn.dataset.value) === nextOctave);
        });
      }
      updateProgressionStepUI(synth);
    };

    const delayMs = atTime !== null && ctx ? Math.max(0, (atTime - ctx.currentTime) * 1000) : 0;
    if (delayMs > 4) {
      setTimeout(syncUI, delayMs);
    } else {
      syncUI();
    }
  }

  /**
   * コード進行：次のコードへ進める（固定ループ／ジェネレーティブ自動生成）
   */
  function advanceChordProgression(synth, atTime = null) {
    if (!synth) return;
    const progKey = synth.params.progression;
    const prog = CHORD_PROGRESSIONS[progKey];
    if (!prog || !prog.chords) return;

    if (prog.chords === 'generative') {
      const candidates = GENERATIVE_TRANSITIONS[synth.params.chord] || ['Cmaj9', 'Am9', 'Fmaj7#11', 'Dm9'];
      const nextChord = candidates[Math.floor(Math.random() * candidates.length)];
      // 自動生成モードではオクターブ（-1 / 0 / +1）もランダムにジャンプさせる
      const octaves = [-1, 0, 1];
      const nextOctave = octaves[Math.floor(Math.random() * octaves.length)];
      applySynthChord(synth, nextChord, null, nextOctave, atTime);
    } else {
      const nextIdx = (state.progression.stepIndex + 1) % prog.chords.length;
      applySynthChord(synth, prog.chords[nextIdx], nextIdx, null, atTime);
    }
  }

  /**
   * コード進行のステップ表示（クリック可能な和音ピル）を再描画
   */
  function updateProgressionStepUI(synth) {
    const ui = state.progression.ui;
    if (!ui || !synth) return;

    const progKey = synth.params.progression;
    const prog = CHORD_PROGRESSIONS[progKey];
    const isOff = !prog || !prog.chords;

    ui.box.classList.toggle('hidden', isOff);
    if (isOff) return;

    ui.pillsWrap.innerHTML = '';

    if (prog.chords === 'generative') {
      const octText = synth.params.octave > 0 ? '+1' : String(synth.params.octave);
      const badge = document.createElement('span');
      badge.className = 'prog-pill active prog-gen-badge';
      badge.textContent = `${synth.params.chord} (${octText} Oct)`;

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'prog-pill prog-next-btn';
      nextBtn.textContent = 'Next ↻';
      nextBtn.title = '次のコード＆オクターブへランダム移行';
      nextBtn.addEventListener('click', () => advanceChordProgression(synth));

      ui.pillsWrap.append(badge, nextBtn);
    } else {
      prog.chords.forEach((chordName, idx) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `prog-pill${idx === state.progression.stepIndex ? ' active' : ''}`;
        pill.textContent = chordName;
        pill.title = `${chordName} へジャンプ`;
        pill.addEventListener('click', () => applySynthChord(synth, chordName, idx));
        ui.pillsWrap.appendChild(pill);
      });
    }
  }

  function updatePlaybackUI() {
    const playing = state.isPlaying;
    dom.audioToggleBtn.classList.toggle('playing', playing);
    dom.audioToggleBtn.setAttribute('aria-pressed', String(playing));
    dom.audioToggleIcon.textContent = playing ? '■' : '▶';
    dom.audioToggleLabel.textContent = playing ? 'Audio Stop' : 'Audio Start';
    dom.audioStatusLed.classList.toggle('active', playing);

    const synthBtn = document.querySelector('.synth-play-btn');
    if (synthBtn) {
      synthBtn.classList.toggle('playing', playing);
      synthBtn.textContent = playing ? '■ Drone Active（停止）' : '▶ Drone Start（再生）';
    }

    if (!playing) {
      state.modules.forEach((mod) => {
        if (mod.type === 'rhythm' && mod.stepEls) {
          mod.stepEls.forEach((dot) => dot.classList.remove('current'));
        }
      });
    }
  }

  /* =====================================================================
     3. パッチンググラフ管理（モジュール追加/削除・ケーブル接続/切断）
     ===================================================================== */

  function connectAudioCable(cable) {
    if (!state.audioCtx) return;
    const srcMod = state.modules.get(cable.fromMod);
    const dstMod = state.modules.get(cable.toMod);
    if (!srcMod?.audio || !dstMod?.audio) return;

    const srcNode = srcMod.audio.jacks[cable.fromJack];
    const dstNode = dstMod.audio.jacks[cable.toJack];
    if (srcNode && dstNode) {
      try {
        srcNode.connect(dstNode);
      } catch (err) {
        console.warn('Audio connect failed:', err);
      }
    }
  }

  function disconnectAudioCable(cable) {
    if (!state.audioCtx) return;
    const srcMod = state.modules.get(cable.fromMod);
    const dstMod = state.modules.get(cable.toMod);
    if (!srcMod?.audio || !dstMod?.audio) return;

    const srcNode = srcMod.audio.jacks[cable.fromJack];
    const dstNode = dstMod.audio.jacks[cable.toJack];
    if (srcNode && dstNode) {
      try {
        srcNode.disconnect(dstNode);
      } catch (_) {}
    }
  }

  /**
   * ゼロ遅延フィードバックループ検出（Delayを含まない循環を防止）
   */
  function wouldCreateZeroDelayCycle(fromModId, toModId) {
    if (fromModId === toModId) return true;
    const visited = new Set();
    const stack = [toModId];

    while (stack.length > 0) {
      const curr = stack.pop();
      if (curr === fromModId) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);

      const mod = state.modules.get(curr);
      // Delayモジュールを通過する経路は遅延バッファがあるため安全
      if (mod && mod.type === 'delay') continue;

      for (const c of state.cables) {
        if (c.signal === 'audio' && c.fromMod === curr) {
          stack.push(c.toMod);
        }
      }
    }
    return false;
  }

  /**
   * ケーブルを1本追加（検証・Audio接続・SVG再描画）
   */
  function addCable(fromMod, fromJack, toMod, toJack, silent = false) {
    const srcModObj = state.modules.get(fromMod);
    const dstModObj = state.modules.get(toMod);
    if (!srcModObj || !dstModObj) return false;

    const srcJackDef = MODULE_DEFS[srcModObj.type].jacks.find((j) => j.id === fromJack);
    const dstJackDef = MODULE_DEFS[dstModObj.type].jacks.find((j) => j.id === toJack);
    if (!srcJackDef || !dstJackDef) return false;

    // 方向・信号種別の一致チェック
    if (srcJackDef.dir !== 'out' || dstJackDef.dir !== 'in') return false;
    if (srcJackDef.signal !== dstJackDef.signal) {
      if (!silent) showToast('Audio端子とCV端子は接続できません');
      return false;
    }

    // 同一モジュール間の接続禁止
    if (fromMod === toMod) {
      if (!silent) showToast('同じモジュール同士は接続できません');
      return false;
    }

    // 重複ケーブルチェック
    const duplicate = state.cables.some(
      (c) => c.fromMod === fromMod && c.fromJack === fromJack && c.toMod === toMod && c.toJack === toJack
    );
    if (duplicate) {
      if (!silent) showToast('すでに接続されています');
      return false;
    }

    // ゼロ遅延ループ防止（Audio信号のみ）
    if (srcJackDef.signal === 'audio' && wouldCreateZeroDelayCycle(fromMod, toMod)) {
      if (!silent) showToast('ゼロ遅延ループは接続できません（Delayを経由してください）');
      return false;
    }

    const color =
      srcJackDef.signal === 'cv'
        ? CV_CABLE_COLOR
        : AUDIO_CABLE_COLORS[state.cableColorIdx++ % AUDIO_CABLE_COLORS.length];

    const cable = {
      id: nextId('cable'),
      fromMod,
      fromJack,
      toMod,
      toJack,
      signal: srcJackDef.signal,
      color,
    };

    state.cables.push(cable);
    connectAudioCable(cable);
    renderCables();
    updateJackConnectedStates();
    return true;
  }

  /**
   * ケーブルをID指定で切断
   */
  function removeCable(cableId) {
    const idx = state.cables.findIndex((c) => c.id === cableId);
    if (idx === -1) return;
    const [removed] = state.cables.splice(idx, 1);
    disconnectAudioCable(removed);
    renderCables();
    updateJackConnectedStates();
  }

  /**
   * 特定端子に接続されたケーブルをすべて切断（右クリック・ダブルクリック用）
   */
  function disconnectJack(modId, jackId) {
    const targets = state.cables.filter(
      (c) =>
        (c.fromMod === modId && c.fromJack === jackId) ||
        (c.toMod === modId && c.toJack === jackId)
    );
    if (targets.length === 0) return;

    targets.forEach((c) => {
      disconnectAudioCable(c);
      const idx = state.cables.indexOf(c);
      if (idx !== -1) state.cables.splice(idx, 1);
    });
    renderCables();
    updateJackConnectedStates();
    showToast(`${targets.length}本のケーブルを切断しました`);
  }

  /**
   * モジュールを追加しキャンバスに描画
   */
  function addModule(type, x, y, customParams = {}, customId = null) {
    const def = MODULE_DEFS[type];
    if (!def) return null;

    const id = customId || nextId(type);
    const mod = {
      id,
      type,
      x,
      y,
      bypassed: false,
      params: { ...def.defaults(), ...customParams },
      audio: null,
      el: null,
      ledEl: null,
    };

    state.modules.set(id, mod);
    if (state.audioCtx) {
      createAudioModule(mod);
    }

    renderModuleNode(mod);
    return mod;
  }

  /**
   * モジュールを削除（接続ケーブルとAudioノードを安全に解放）
   */
  function removeModule(modId) {
    const mod = state.modules.get(modId);
    if (!mod || !MODULE_DEFS[mod.type].deletable) return;

    // 関連ケーブルをすべて切断
    const attached = state.cables.filter((c) => c.fromMod === modId || c.toMod === modId);
    attached.forEach((c) => disconnectAudioCable(c));
    state.cables = state.cables.filter((c) => c.fromMod !== modId && c.toMod !== modId);

    if (mod.audio && typeof mod.audio.dispose === 'function') {
      mod.audio.dispose();
    }
    if (mod.el) {
      mod.el.remove();
    }
    state.modules.delete(modId);

    renderCables();
    updateJackConnectedStates();
  }

  /**
   * 現在のパッチを全クリア（プリセット切替用）
   */
  function clearAllModules() {
    state.cables.forEach((c) => disconnectAudioCable(c));
    state.cables = [];

    state.modules.forEach((mod) => {
      if (mod.audio && typeof mod.audio.dispose === 'function') {
        mod.audio.dispose();
      }
      if (mod.el) mod.el.remove();
    });
    state.modules.clear();
    state.scopeCanvas = null;
    state.progression.ui = null;
    state.progression.stepIndex = 0;
    state.progression.elapsed = 0;
    state.cableColorIdx = 0;
    dom.cablesGroup.innerHTML = '';
  }

  /* =====================================================================
     4. キャンバスUI描画・ノード操作・ベジェ曲線ケーブル描画
     ===================================================================== */

  /**
   * モジュールカードのDOMを構築してキャンバスへ配置
   */
  function renderModuleNode(mod) {
    const def = MODULE_DEFS[mod.type];
    const el = document.createElement('div');
    el.className = `module-node type-${mod.type}`;
    el.dataset.modId = mod.id;
    el.style.left = `${mod.x}px`;
    el.style.top = `${mod.y}px`;

    // --- ヘッダー（ドラッグハンドル・バイパス・削除ボタン）---
    const header = document.createElement('div');
    header.className = 'module-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'module-title-wrap';
    const led = document.createElement('span');
    led.className = 'module-led';
    mod.ledEl = led;
    const title = document.createElement('span');
    title.className = 'module-title';
    title.textContent = def.title;
    titleWrap.append(led, title);
    header.appendChild(titleWrap);

    const actions = document.createElement('div');
    actions.className = 'module-actions';

    if (def.bypassable) {
      const bypassBtn = document.createElement('button');
      bypassBtn.className = 'mod-btn';
      bypassBtn.type = 'button';
      bypassBtn.title = 'バイパス切替';
      bypassBtn.textContent = '⏻';
      bypassBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      bypassBtn.addEventListener('click', () => {
        mod.bypassed = !mod.bypassed;
        el.classList.toggle('bypassed', mod.bypassed);
        bypassBtn.classList.toggle('bypass-active', mod.bypassed);
        applyBypassAudio(mod);
      });
      actions.appendChild(bypassBtn);
    }

    if (def.deletable) {
      const delBtn = document.createElement('button');
      delBtn.className = 'mod-btn delete-btn';
      delBtn.type = 'button';
      delBtn.title = 'モジュールを削除';
      delBtn.textContent = '×';
      delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      delBtn.addEventListener('click', () => removeModule(mod.id));
      actions.appendChild(delBtn);
    }

    header.appendChild(actions);
    header.addEventListener('pointerdown', (e) => startNodeDrag(e, mod));
    el.appendChild(header);

    // --- パラメータコントロール部 ---
    const body = document.createElement('div');
    body.className = 'module-body';
    buildModuleControls(mod, body);
    el.appendChild(body);

    // --- パッチ端子（In / CV In / Out / CV Out）---
    const jacksBar = document.createElement('div');
    jacksBar.className = 'module-jacks';

    const inputsCol = document.createElement('div');
    inputsCol.className = 'jacks-col inputs';
    const outputsCol = document.createElement('div');
    outputsCol.className = 'jacks-col outputs';

    def.jacks.forEach((j) => {
      const item = document.createElement('div');
      item.className = 'jack-item';
      item.dataset.modId = mod.id;
      item.dataset.jackId = j.id;
      item.dataset.dir = j.dir;
      item.dataset.signal = j.signal;
      item.title = `${j.label} (${j.signal.toUpperCase()} ${j.dir.toUpperCase()}) — ドラッグで接続 / 右クリック・ダブルクリックで切断`;

      const socket = document.createElement('span');
      socket.className = 'jack-socket';
      const label = document.createElement('span');
      label.className = 'jack-label';
      label.textContent = j.label;

      if (j.dir === 'in') {
        item.append(socket, label);
        inputsCol.appendChild(item);
      } else {
        item.append(label, socket);
        outputsCol.appendChild(item);
      }

      // 端子ドラッグでパッチ接続開始
      item.addEventListener('pointerdown', (e) => startCableDrag(e, mod.id, j));
      // 右クリックまたはダブルクリックで接続解除
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        disconnectJack(mod.id, j.id);
      });
      item.addEventListener('dblclick', (e) => {
        e.preventDefault();
        disconnectJack(mod.id, j.id);
      });
    });

    if (inputsCol.childElementCount > 0) jacksBar.appendChild(inputsCol);
    if (outputsCol.childElementCount > 0) jacksBar.appendChild(outputsCol);
    el.appendChild(jacksBar);

    mod.el = el;
    dom.nodesLayer.appendChild(el);
  }

  /**
   * UIパーツ生成ヘルパー群（スライダー・セレクト・セグメント切替）
   */
  function addSlider(container, mod, key, label, min, max, step, formatter) {
    const row = document.createElement('div');
    row.className = 'param-row';

    const labelRow = document.createElement('div');
    labelRow.className = 'param-label-row';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    const valEl = document.createElement('span');
    valEl.className = 'param-val';
    valEl.textContent = formatter(mod.params[key]);
    labelRow.append(nameEl, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'param-slider';
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = mod.params[key];
    input.addEventListener('input', () => {
      const val = parseFloat(input.value);
      mod.params[key] = val;
      valEl.textContent = formatter(val);
      syncModuleParamAudio(mod, key);
    });

    row.append(labelRow, input);
    container.appendChild(row);
  }

  function addSelect(container, mod, key, label, options) {
    const row = document.createElement('div');
    row.className = 'param-row';

    const labelRow = document.createElement('div');
    labelRow.className = 'param-label-row';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    labelRow.appendChild(nameEl);

    const sel = document.createElement('select');
    sel.className = 'param-select';
    options.forEach(({ value, text }) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      if (String(mod.params[key]) === String(value)) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      mod.params[key] = sel.value;
      syncModuleParamAudio(mod, key);
    });

    row.append(labelRow, sel);
    container.appendChild(row);
  }

  function addSegmented(container, mod, key, label, options, isNumeric = false) {
    const row = document.createElement('div');
    row.className = 'param-row';

    const labelRow = document.createElement('div');
    labelRow.className = 'param-label-row';
    const nameEl = document.createElement('span');
    nameEl.textContent = label;
    labelRow.appendChild(nameEl);

    const seg = document.createElement('div');
    seg.className = 'segmented';

    options.forEach(({ value, text }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seg-btn';
      btn.dataset.value = String(value);
      btn.textContent = text;
      if (mod.params[key] === value) btn.classList.add('active');
      btn.addEventListener('click', () => {
        mod.params[key] = isNumeric ? Number(value) : value;
        seg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        syncModuleParamAudio(mod, key);
        if (mod.type === 'synth' && key === 'octave') {
          updateProgressionStepUI(mod);
        }
      });
      seg.appendChild(btn);
    });

    row.append(labelRow, seg);
    container.appendChild(row);
    return seg;
  }

  /**
   * モジュール種別ごとのパラメータUIを生成
   */
  function buildModuleControls(mod, body) {
    if (mod.type === 'synth') {
      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = `synth-play-btn${state.isPlaying ? ' playing' : ''}`;
      playBtn.textContent = state.isPlaying ? '■ Drone Active（停止）' : '▶ Drone Start（再生）';
      playBtn.addEventListener('click', () => toggleAudioPlayback());
      body.appendChild(playBtn);

      // コード選択（手動変更・自動進行の現在値も同期表示）
      const chordRow = document.createElement('div');
      chordRow.className = 'param-row';
      const chordLabel = document.createElement('div');
      chordLabel.className = 'param-label-row';
      chordLabel.innerHTML = '<span>Chord（和音）</span>';
      const chordSelect = document.createElement('select');
      chordSelect.className = 'param-select';
      Object.keys(CHORD_LIBRARY).forEach((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        if (mod.params.chord === name) opt.selected = true;
        chordSelect.appendChild(opt);
      });
      chordSelect.addEventListener('change', () => {
        applySynthChord(mod, chordSelect.value);
      });
      chordRow.append(chordLabel, chordSelect);
      body.appendChild(chordRow);

      // コード進行（自動変化）セレクタ
      const progRow = document.createElement('div');
      progRow.className = 'param-row';
      const progLabel = document.createElement('div');
      progLabel.className = 'param-label-row';
      progLabel.innerHTML = '<span>Progression（自動進行）</span>';
      const progSelect = document.createElement('select');
      progSelect.className = 'param-select';
      Object.entries(CHORD_PROGRESSIONS).forEach(([key, info]) => {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = info.label;
        if (mod.params.progression === key) opt.selected = true;
        progSelect.appendChild(opt);
      });
      progRow.append(progLabel, progSelect);
      body.appendChild(progRow);

      // コード進行ステップ表示＆タイミング調整パネル（Off時は非表示）
      const progBox = document.createElement('div');
      progBox.className = 'progression-box';

      const pillsWrap = document.createElement('div');
      pillsWrap.className = 'prog-pills';

      const barTrack = document.createElement('div');
      barTrack.className = 'prog-bar-track';
      const barFill = document.createElement('div');
      barFill.className = 'prog-bar-fill';
      barTrack.appendChild(barFill);

      progBox.append(pillsWrap, barTrack);

      // BPM同期（小節単位） / Free（秒指定） 切替トグル
      const syncSeg = document.createElement('div');
      syncSeg.className = 'segmented';
      [
        { value: 'sync', text: 'BPM Sync（小節）' },
        { value: 'free', text: 'Free（秒）' },
      ].forEach(({ value, text }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `seg-btn${mod.params.syncMode === value ? ' active' : ''}`;
        btn.textContent = text;
        btn.addEventListener('click', () => {
          mod.params.syncMode = value;
          syncSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          updateTimingModeVisibility();
          state.progression.elapsed = 0;
          state.transport.stepsSinceChord = 0;
          if (state.audioCtx) state.transport.chordStartTime = state.audioCtx.currentTime;
          requestAnimationFrame(() => renderCables());
        });
        syncSeg.appendChild(btn);
      });
      progBox.appendChild(syncSeg);

      // Sync用：小節数スライダー（現在BPMに応じた秒数を併記）
      const barsRow = document.createElement('div');
      barsRow.className = 'param-row';
      const barsLabelRow = document.createElement('div');
      barsLabelRow.className = 'param-label-row';
      const barsName = document.createElement('span');
      barsName.textContent = 'Interval（小節）';
      const barsValEl = document.createElement('span');
      barsValEl.className = 'param-val';
      barsValEl.textContent = formatBarsLabel(mod.params.bars);
      barsLabelRow.append(barsName, barsValEl);

      const barsInput = document.createElement('input');
      barsInput.type = 'range';
      barsInput.className = 'param-slider';
      barsInput.min = 1;
      barsInput.max = 8;
      barsInput.step = 1;
      barsInput.value = mod.params.bars;
      barsInput.addEventListener('input', () => {
        mod.params.bars = parseInt(barsInput.value, 10);
        barsValEl.textContent = formatBarsLabel(mod.params.bars);
      });
      barsRow.append(barsLabelRow, barsInput);
      progBox.appendChild(barsRow);

      // Free用：秒指定スライダー
      const freeRowWrap = document.createElement('div');
      addSlider(freeRowWrap, mod, 'interval', 'Interval（秒）', 2, 24, 0.5, (v) => `${v.toFixed(1)} s`);
      progBox.appendChild(freeRowWrap);

      const updateTimingModeVisibility = () => {
        const isSync = mod.params.syncMode === 'sync';
        barsRow.style.display = isSync ? '' : 'none';
        freeRowWrap.style.display = isSync ? 'none' : '';
      };
      updateTimingModeVisibility();

      addSlider(progBox, mod, 'glide', 'Glide（移行の滑らかさ）', 0.1, 3.0, 0.1, (v) => `${v.toFixed(1)} s`);
      body.appendChild(progBox);

      state.progression.ui = {
        box: progBox,
        pillsWrap,
        barFill,
        chordSelect,
        updateBarsLabel: () => {
          barsValEl.textContent = formatBarsLabel(mod.params.bars);
        },
      };
      state.progression.stepIndex = 0;
      state.progression.elapsed = 0;

      // 初期コード進行に同期
      const initProg = CHORD_PROGRESSIONS[mod.params.progression];
      if (initProg && Array.isArray(initProg.chords)) {
        const idx = initProg.chords.indexOf(mod.params.chord);
        state.progression.stepIndex = idx >= 0 ? idx : 0;
      }
      updateProgressionStepUI(mod);

      progSelect.addEventListener('change', () => {
        mod.params.progression = progSelect.value;
        state.progression.stepIndex = 0;
        state.progression.elapsed = 0;
        state.transport.stepsSinceChord = 0;
        if (state.audioCtx) state.transport.chordStartTime = state.audioCtx.currentTime;
        const chosen = CHORD_PROGRESSIONS[mod.params.progression];
        if (chosen && Array.isArray(chosen.chords)) {
          applySynthChord(mod, chosen.chords[0], 0);
        } else {
          updateProgressionStepUI(mod);
        }
        // カード高さ変化に合わせてケーブル位置を再計算
        requestAnimationFrame(() => renderCables());
      });

      const octaveSeg = addSegmented(
        body,
        mod,
        'octave',
        'Octave',
        [
          { value: -1, text: '-1 Oct' },
          { value: 0, text: '0' },
          { value: 1, text: '+1 Oct' },
        ],
        true
      );
      state.progression.ui.octaveSeg = octaveSeg;

      addSelect(body, mod, 'waveform', 'Waveform', [
        { value: 'sine', text: 'Sine（サイン波）' },
        { value: 'triangle', text: 'Triangle（三角波）' },
        { value: 'sawtooth', text: 'Sawtooth（ノコギリ波）' },
        { value: 'square', text: 'Square（矩形波）' },
      ]);

      addSlider(body, mod, 'detune', 'Detune（厚み）', 0, 40, 0.5, (v) => `${v.toFixed(1)} ct`);
    } else if (mod.type === 'master') {
      const canvas = document.createElement('canvas');
      canvas.className = 'scope-canvas';
      canvas.width = 220;
      canvas.height = 54;
      state.scopeCanvas = canvas;
      body.appendChild(canvas);

      addSlider(body, mod, 'volume', 'Master Volume', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'filter') {
      addSegmented(body, mod, 'filterType', 'Filter Type', [
        { value: 'lowpass', text: 'Lowpass' },
        { value: 'highpass', text: 'Highpass' },
      ]);
      addSlider(body, mod, 'cutoffNorm', 'Cutoff', 0, 1, 0.005, (v) => formatFreq(normToCutoff(v)));
      addSlider(body, mod, 'resonance', 'Resonance (Q)', 0.1, 16, 0.1, (v) => v.toFixed(1));
    } else if (mod.type === 'delay') {
      addSlider(body, mod, 'time', 'Delay Time', 0.05, 1.5, 0.01, (v) => `${Math.round(v * 1000)} ms`);
      addSlider(body, mod, 'feedback', 'Feedback', 0, 0.88, 0.01, formatPct);
      addSlider(body, mod, 'mix', 'Dry / Wet', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'reverb') {
      addSlider(body, mod, 'decay', 'Decay', 0.5, 8.0, 0.1, (v) => `${v.toFixed(1)} s`);
      addSlider(body, mod, 'mix', 'Dry / Wet', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'chorus') {
      addSegmented(body, mod, 'mode', 'Mode', [
        { value: 'chorus', text: 'Chorus' },
        { value: 'phaser', text: 'Phaser' },
      ]);
      addSlider(body, mod, 'rate', 'Rate', 0.05, 5.0, 0.05, (v) => `${v.toFixed(2)} Hz`);
      addSlider(body, mod, 'depth', 'Depth', 0, 1, 0.01, formatPct);
      addSlider(body, mod, 'mix', 'Dry / Wet', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'distortion') {
      addSlider(body, mod, 'drive', 'Drive', 0, 1, 0.01, formatPct);
      addSlider(body, mod, 'mix', 'Dry / Wet', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'tremolo') {
      addSegmented(body, mod, 'mode', 'Mode', [
        { value: 'autopan', text: 'AutoPan' },
        { value: 'tremolo', text: 'Tremolo' },
      ]);
      addSlider(body, mod, 'rate', 'Rate', 0.05, 8.0, 0.05, (v) => `${v.toFixed(2)} Hz`);
      addSlider(body, mod, 'depth', 'Depth', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'lfo') {
      addSelect(body, mod, 'waveform', 'Waveform', [
        { value: 'sine', text: 'Sine' },
        { value: 'triangle', text: 'Triangle' },
        { value: 'sawtooth', text: 'Sawtooth' },
        { value: 'square', text: 'Square' },
      ]);
      addSlider(body, mod, 'rate', 'Rate', 0.03, 5.0, 0.01, (v) => `${v.toFixed(2)} Hz`);
      addSlider(body, mod, 'depth', 'Depth', 0, 1, 0.01, formatPct);
    } else if (mod.type === 'rhythm') {
      // 8ステップ視覚インジケーター
      const stepsBar = document.createElement('div');
      stepsBar.className = 'rhythm-steps';
      mod.stepEls = [];
      for (let i = 0; i < 8; i++) {
        const dot = document.createElement('span');
        dot.className = 'rhythm-step';
        stepsBar.appendChild(dot);
        mod.stepEls.push(dot);
      }
      body.appendChild(stepsBar);

      const refreshStepMarkers = () => {
        const pat = RHYTHM_PATTERNS[mod.params.pattern] || RHYTHM_PATTERNS.chill;
        mod.stepEls.forEach((dot, i) => {
          const hit =
            (mod.params.kickOn && pat.kick[i]) ||
            (mod.params.percOn && pat.perc[i]) ||
            (mod.params.hatOn && pat.hat[i]);
          dot.classList.toggle('has-hit', Boolean(hit));
        });
      };

      // パターン選択
      const patRow = document.createElement('div');
      patRow.className = 'param-row';
      const patLabel = document.createElement('div');
      patLabel.className = 'param-label-row';
      patLabel.innerHTML = '<span>Pattern</span>';
      const patSel = document.createElement('select');
      patSel.className = 'param-select';
      Object.entries(RHYTHM_PATTERNS).forEach(([key, info]) => {
        const opt = document.createElement('option');
        opt.value = key;
        opt.textContent = info.label;
        if (mod.params.pattern === key) opt.selected = true;
        patSel.appendChild(opt);
      });
      patSel.addEventListener('change', () => {
        mod.params.pattern = patSel.value;
        refreshStepMarkers();
      });
      patRow.append(patLabel, patSel);
      body.appendChild(patRow);

      // Kick / Perc / Hat 個別ON-OFFトグル
      const toggles = document.createElement('div');
      toggles.className = 'rhythm-toggles';
      [
        { key: 'kickOn', label: 'Kick' },
        { key: 'percOn', label: 'Perc' },
        { key: 'hatOn', label: 'Hat' },
      ].forEach(({ key, label }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `rhythm-toggle${mod.params[key] ? ' active' : ''}`;
        btn.textContent = label;
        btn.addEventListener('click', () => {
          mod.params[key] = !mod.params[key];
          btn.classList.toggle('active', mod.params[key]);
          refreshStepMarkers();
        });
        toggles.appendChild(btn);
      });
      body.appendChild(toggles);

      refreshStepMarkers();

      // Tempo (BPM) スライダー（全リズム＆Chord Synth の Sync と連動）
      const bpmRow = document.createElement('div');
      bpmRow.className = 'param-row';
      const bpmLabelRow = document.createElement('div');
      bpmLabelRow.className = 'param-label-row';
      const bpmName = document.createElement('span');
      bpmName.textContent = 'Tempo (BPM Sync)';
      const bpmValEl = document.createElement('span');
      bpmValEl.className = 'param-val';
      bpmValEl.textContent = `${Math.round(mod.params.bpm)} BPM`;
      bpmLabelRow.append(bpmName, bpmValEl);

      const bpmInput = document.createElement('input');
      bpmInput.type = 'range';
      bpmInput.className = 'param-slider';
      bpmInput.min = 55;
      bpmInput.max = 135;
      bpmInput.step = 1;
      bpmInput.value = mod.params.bpm;
      bpmInput.addEventListener('input', () => {
        const val = parseInt(bpmInput.value, 10);
        mod.params.bpm = val;
        bpmValEl.textContent = `${val} BPM`;
        setMasterBpm(val, mod.id);
      });
      bpmRow.append(bpmLabelRow, bpmInput);
      body.appendChild(bpmRow);
      mod.bpmInput = bpmInput;
      mod.bpmValEl = bpmValEl;

      addSlider(body, mod, 'toneNorm', 'Tone（明るさ）', 0, 1, 0.01, (v) => formatFreq(normToRhythmTone(v)));
      addSlider(body, mod, 'level', 'Level', 0, 1, 0.01, formatPct);
    }
  }

  /* ---------------- モジュールのドラッグ移動 ---------------- */

  function startNodeDrag(e, mod) {
    if (e.button !== 0) return;
    e.preventDefault();

    const stageRect = dom.canvasStage.getBoundingClientRect();
    state.dragNode = {
      mod,
      offsetX: e.clientX - stageRect.left - mod.x,
      offsetY: e.clientY - stageRect.top - mod.y,
    };
    mod.el.classList.add('dragging');
  }

  /* ---------------- パッチケーブルのドラッグ接続 ---------------- */

  function getStageCoords(clientX, clientY) {
    const rect = dom.canvasStage.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  function getJackCenter(modId, jackId) {
    const mod = state.modules.get(modId);
    if (!mod || !mod.el) return null;
    const jackEl = mod.el.querySelector(`.jack-item[data-jack-id="${jackId}"] .jack-socket`);
    if (!jackEl) return null;

    const stageRect = dom.canvasStage.getBoundingClientRect();
    const r = jackEl.getBoundingClientRect();
    return {
      x: r.left - stageRect.left + r.width / 2,
      y: r.top - stageRect.top + r.height / 2,
    };
  }

  /**
   * 2点間を重力でたわんだモジュラー風3次ベジェ曲線に変換
   */
  function buildCablePathD(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    const sag = Math.min(130, 28 + dist * 0.22);
    const cpOffset = Math.max(40, Math.abs(dx) * 0.35);

    const cx1 = x1 + (dx >= 0 ? cpOffset : -cpOffset * 0.4);
    const cy1 = y1 + sag;
    const cx2 = x2 - (dx >= 0 ? cpOffset : -cpOffset * 0.4);
    const cy2 = y2 + sag;

    return `M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`;
  }

  function startCableDrag(e, modId, jackDef) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const startPos = getJackCenter(modId, jackDef.id);
    if (!startPos) return;

    state.dragCable = {
      modId,
      jackDef,
      startPos,
    };

    dom.dragCablePath.classList.toggle('cv-preview', jackDef.signal === 'cv');
    dom.dragCablePath.setAttribute('d', buildCablePathD(startPos.x, startPos.y, startPos.x, startPos.y));

    // 接続可能な相手端子をハイライト
    const targetDir = jackDef.dir === 'out' ? 'in' : 'out';
    document.querySelectorAll('.jack-item').forEach((el) => {
      const compatible =
        el.dataset.dir === targetDir &&
        el.dataset.signal === jackDef.signal &&
        el.dataset.modId !== modId;
      el.classList.toggle('compatible-target', compatible);
    });
  }

  /**
   * ドロップ座標付近の最も近い互換端子を検索（スナップ判定 28px）
   */
  function findNearestCompatibleJack(clientX, clientY, dragInfo) {
    const targetDir = dragInfo.jackDef.dir === 'out' ? 'in' : 'out';
    let best = null;
    let bestDist = 30;

    document.querySelectorAll('.jack-item.compatible-target').forEach((el) => {
      const socket = el.querySelector('.jack-socket');
      const r = socket.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const d = Math.hypot(clientX - cx, clientY - cy);
      if (d < bestDist && el.dataset.dir === targetDir) {
        bestDist = d;
        best = {
          modId: el.dataset.modId,
          jackId: el.dataset.jackId,
        };
      }
    });

    return best;
  }

  // グローバルポインター移動・解放ハンドラ
  window.addEventListener('pointermove', (e) => {
    if (state.dragNode) {
      const { mod, offsetX, offsetY } = state.dragNode;
      const stageRect = dom.canvasStage.getBoundingClientRect();
      const nx = Math.max(12, e.clientX - stageRect.left - offsetX);
      const ny = Math.max(12, e.clientY - stageRect.top - offsetY);
      mod.x = nx;
      mod.y = ny;
      mod.el.style.left = `${nx}px`;
      mod.el.style.top = `${ny}px`;
      renderCables();
    } else if (state.dragCable) {
      const curr = getStageCoords(e.clientX, e.clientY);
      const { startPos } = state.dragCable;
      dom.dragCablePath.setAttribute('d', buildCablePathD(startPos.x, startPos.y, curr.x, curr.y));
    }
  });

  function cancelActiveDrags() {
    if (state.dragNode) {
      state.dragNode.mod.el.classList.remove('dragging');
      state.dragNode = null;
      expandStageIfNeeded();
    }
    if (state.dragCable) {
      dom.dragCablePath.setAttribute('d', '');
      document.querySelectorAll('.jack-item.compatible-target').forEach((el) => {
        el.classList.remove('compatible-target');
      });
      state.dragCable = null;
    }
  }

  window.addEventListener('pointerup', (e) => {
    if (state.dragCable) {
      const dragInfo = state.dragCable;
      const target = findNearestCompatibleJack(e.clientX, e.clientY, dragInfo);
      if (target) {
        if (dragInfo.jackDef.dir === 'out') {
          addCable(dragInfo.modId, dragInfo.jackDef.id, target.modId, target.jackId);
        } else {
          addCable(target.modId, target.jackId, dragInfo.modId, dragInfo.jackDef.id);
        }
      }
    }
    cancelActiveDrags();
  });

  window.addEventListener('pointercancel', cancelActiveDrags);

  /**
   * すべての接続済みケーブルをSVGで再描画
   */
  function renderCables() {
    const svgNS = 'http://www.w3.org/2000/svg';
    dom.cablesGroup.innerHTML = '';

    state.cables.forEach((cable) => {
      const p1 = getJackCenter(cable.fromMod, cable.fromJack);
      const p2 = getJackCenter(cable.toMod, cable.toJack);
      if (!p1 || !p2) return;

      const d = buildCablePathD(p1.x, p1.y, p2.x, p2.y);

      const g = document.createElementNS(svgNS, 'g');
      g.setAttribute('class', 'cable-group');

      const shadow = document.createElementNS(svgNS, 'path');
      shadow.setAttribute('class', 'cable-shadow');
      shadow.setAttribute('d', d);

      const wire = document.createElementNS(svgNS, 'path');
      wire.setAttribute('class', `cable-wire${cable.signal === 'cv' ? ' cv-wire' : ''}`);
      wire.setAttribute('stroke', cable.color);
      wire.setAttribute('d', d);

      // クリックしやすい透明の太い当たり判定パス
      const hit = document.createElementNS(svgNS, 'path');
      hit.setAttribute('class', 'cable-hit');
      hit.setAttribute('d', d);
      hit.addEventListener('click', (e) => {
        e.stopPropagation();
        removeCable(cable.id);
      });

      const title = document.createElementNS(svgNS, 'title');
      title.textContent = 'クリックしてケーブルを切断';
      g.append(title, shadow, wire, hit);
      dom.cablesGroup.appendChild(g);
    });
  }

  /**
   * 接続中端子の点灯表示を更新
   */
  function updateJackConnectedStates() {
    const connectedKeys = new Set();
    state.cables.forEach((c) => {
      connectedKeys.add(`${c.fromMod}:${c.fromJack}`);
      connectedKeys.add(`${c.toMod}:${c.toJack}`);
    });

    document.querySelectorAll('.jack-item').forEach((el) => {
      const key = `${el.dataset.modId}:${el.dataset.jackId}`;
      el.classList.toggle('connected', connectedKeys.has(key));
    });
  }

  function expandStageIfNeeded() {
    let maxX = 1450;
    let maxY = 820;
    state.modules.forEach((m) => {
      maxX = Math.max(maxX, m.x + 320);
      maxY = Math.max(maxY, m.y + 320);
    });
    dom.canvasStage.style.minWidth = `${maxX}px`;
    dom.canvasStage.style.minHeight = `${maxY}px`;
  }

  /* =====================================================================
     プリセット定義（初期パッチ含む）
     ===================================================================== */

  function loadPreset(presetKey) {
    clearAllModules();

    // プリセット切替時に再生中であればケーブル接続完了後に滑らかにフェードイン
    const finalizePresetAudio = () => {
      if (state.isPlaying && state.audioCtx) {
        const now = state.audioCtx.currentTime;
        state.transport.totalStep = 0;
        state.transport.stepsSinceChord = 0;
        state.transport.nextStepTime = now + 0.05;
        state.transport.chordStartTime = now + 0.05;
        const master = findMasterModule();
        if (master?.audio) {
          master.audio.fadeGain.gain.cancelScheduledValues(now);
          master.audio.fadeGain.gain.setValueAtTime(0, now);
          master.audio.fadeGain.gain.linearRampToValueAtTime(1.0, now + 0.35);
        }
      }
    };

    if (presetKey === 'celestial') {
      setMasterBpm(78);
      // 初期サンプルパッチ:
      // [Chord Synth] -> [Lowpass Filter] -> [PingPong Delay] -> [Space Reverb] -> [Master Out]
      //                  ↑ [LFO] (Cutoff CV 変調)
      const synth = addModule('synth', 42, 64, {
        chord: 'Cmaj9',
        progression: 'canon',
        syncMode: 'sync',
        bars: 2,
        interval: 8.0,
        glide: 0.9,
        octave: 0,
        waveform: 'sawtooth',
        detune: 14,
      });
      const filter = addModule('filter', 362, 64, { filterType: 'lowpass', cutoffNorm: 0.48, resonance: 3.2 });
      const delay = addModule('delay', 648, 64, { time: 0.46, feedback: 0.56, mix: 0.42 });
      const reverb = addModule('reverb', 934, 64, { decay: 5.2, mix: 0.58 });
      const master = addModule('master', 1220, 64, { volume: 0.78 });
      const lfo = addModule('lfo', 368, 368, { waveform: 'sine', rate: 0.12, depth: 0.52 });

      requestAnimationFrame(() => {
        addCable(synth.id, 'out', filter.id, 'in', true);
        addCable(filter.id, 'out', delay.id, 'in', true);
        addCable(delay.id, 'out', reverb.id, 'in', true);
        addCable(reverb.id, 'out', master.id, 'in', true);
        addCable(lfo.id, 'cvOut', filter.id, 'cutoffCv', true);
        finalizePresetAudio();
      });
    } else if (presetKey === 'dubPulse') {
      setMasterBpm(78);
      // リズム付きアンビエント・ダブ構成（78 BPM・2小節同期）:
      // [Chord Synth] -> [Lowpass Filter] -> [Space Reverb] ──┬-> [Master Out]
      // [Rhythm Pulse] ┬──────────────────────> [Master Out]  ┘
      //                └-> [PingPong Delay] ──────────────────┘
      const synth = addModule('synth', 36, 48, {
        chord: 'Am9',
        progression: 'nocturne',
        syncMode: 'sync',
        bars: 2,
        interval: 8.0,
        glide: 0.9,
        octave: 0,
        waveform: 'sawtooth',
        detune: 14,
      });
      const filter = addModule('filter', 356, 48, { filterType: 'lowpass', cutoffNorm: 0.46, resonance: 3.0 });
      const reverb = addModule('reverb', 652, 48, { decay: 5.0, mix: 0.56 });

      const rhythm = addModule('rhythm', 356, 344, {
        pattern: 'chill',
        bpm: 78,
        toneNorm: 0.56,
        level: 0.66,
      });
      // 78 BPM の8分音符（約0.385秒）に合わせたダブディレイ
      const delay = addModule('delay', 652, 344, { time: 0.38, feedback: 0.48, mix: 0.62 });
      const master = addModule('master', 964, 180, { volume: 0.78 });

      requestAnimationFrame(() => {
        addCable(synth.id, 'out', filter.id, 'in', true);
        addCable(filter.id, 'out', reverb.id, 'in', true);
        addCable(reverb.id, 'out', master.id, 'in', true);

        addCable(rhythm.id, 'out', master.id, 'in', true);
        addCable(rhythm.id, 'out', delay.id, 'in', true);
        addCable(delay.id, 'out', master.id, 'in', true);
        finalizePresetAudio();
      });
    } else if (presetKey === 'parallel') {
      // 分岐・合流サンプルパッチ:
      // [Chord Synth] ┬-> [Lowpass Filter] -> [Space Reverb] ────────┬-> [Master Out]
      //               └-> [Chorus] -> [PingPong Delay] -> [AutoPan] ┘
      const synth = addModule('synth', 36, 120, {
        chord: 'Fmaj7#11',
        progression: 'floating',
        interval: 9.0,
        glide: 1.2,
        octave: 0,
        waveform: 'triangle',
        detune: 18,
      });
      const filter = addModule('filter', 356, 52, { filterType: 'lowpass', cutoffNorm: 0.45, resonance: 2.2 });
      const reverb = addModule('reverb', 664, 52, { decay: 6.4, mix: 0.72 });

      const chorus = addModule('chorus', 356, 338, { mode: 'phaser', rate: 0.25, depth: 0.72, mix: 0.65 });
      const delay = addModule('delay', 646, 338, { time: 0.58, feedback: 0.62, mix: 0.52 });
      const tremolo = addModule('tremolo', 936, 338, { mode: 'autopan', rate: 0.28, depth: 0.75 });
      const master = addModule('master', 1226, 180, { volume: 0.75 });

      requestAnimationFrame(() => {
        addCable(synth.id, 'out', filter.id, 'in', true);
        addCable(filter.id, 'out', reverb.id, 'in', true);
        addCable(reverb.id, 'out', master.id, 'in', true);

        addCable(synth.id, 'out', chorus.id, 'in', true);
        addCable(chorus.id, 'out', delay.id, 'in', true);
        addCable(delay.id, 'out', tremolo.id, 'in', true);
        addCable(tremolo.id, 'out', master.id, 'in', true);
        finalizePresetAudio();
      });
    } else if (presetKey === 'warmTape') {
      // 歪み＋テープ揺らぎドローン
      const synth = addModule('synth', 36, 68, {
        chord: 'Am9',
        progression: 'nocturne',
        interval: 10.0,
        glide: 1.4,
        octave: -1,
        waveform: 'sawtooth',
        detune: 16,
      });
      const drive = addModule('distortion', 356, 68, { drive: 0.34, mix: 0.42 });
      const filter = addModule('filter', 638, 68, { filterType: 'lowpass', cutoffNorm: 0.42, resonance: 4.0 });
      const delay = addModule('delay', 920, 68, { time: 0.36, feedback: 0.58, mix: 0.48 });
      const reverb = addModule('reverb', 920, 352, { decay: 5.8, mix: 0.62 });
      const master = addModule('master', 1208, 200, { volume: 0.76 });
      const lfo = addModule('lfo', 644, 362, { waveform: 'triangle', rate: 0.18, depth: 0.45 });

      requestAnimationFrame(() => {
        addCable(synth.id, 'out', drive.id, 'in', true);
        addCable(drive.id, 'out', filter.id, 'in', true);
        addCable(filter.id, 'out', delay.id, 'in', true);
        addCable(delay.id, 'out', reverb.id, 'in', true);
        addCable(reverb.id, 'out', master.id, 'in', true);
        addCable(lfo.id, 'cvOut', filter.id, 'cutoffCv', true);
        addCable(lfo.id, 'cvOut', delay.id, 'timeCv', true);
        finalizePresetAudio();
      });
    } else {
      // 最小構成（単一コード固定・自由にパッチングを試す用）
      const synth = addModule('synth', 90, 120, {
        chord: 'Gsus4',
        progression: 'off',
        octave: 0,
        waveform: 'sine',
        detune: 10,
      });
      const master = addModule('master', 560, 140, { volume: 0.78 });
      requestAnimationFrame(() => {
        addCable(synth.id, 'out', master.id, 'in', true);
        finalizePresetAudio();
      });
    }

    expandStageIfNeeded();
    updatePlaybackUI();
  }

  /**
   * キャンバス上のノードを左から右へ自動整列
   */
  function autoLayoutModules() {
    const mods = Array.from(state.modules.values());
    const synth = mods.find((m) => m.type === 'synth');
    const master = mods.find((m) => m.type === 'master');
    const lfos = mods.filter((m) => m.type === 'lfo');
    const rhythms = mods.filter((m) => m.type === 'rhythm');
    const effects = mods.filter(
      (m) => m.type !== 'synth' && m.type !== 'master' && m.type !== 'lfo' && m.type !== 'rhythm'
    );

    let x = 42;
    const topY = 64;
    if (synth) {
      synth.x = x;
      synth.y = topY;
      x += 320;
    }

    effects.forEach((mod, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      mod.x = x + col * 284;
      mod.y = topY + row * 310;
    });

    if (master) {
      const effectCols = Math.min(4, effects.length);
      master.x = x + effectCols * 284;
      master.y = topY;
    }

    rhythms.forEach((mod, i) => {
      mod.x = 362 + i * 276;
      mod.y = topY + 320;
    });

    lfos.forEach((mod, i) => {
      mod.x = 362 + (rhythms.length + i) * 268;
      mod.y = topY + 320;
    });

    state.modules.forEach((m) => {
      m.el.style.left = `${m.x}px`;
      m.el.style.top = `${m.y}px`;
    });

    expandStageIfNeeded();
    renderCables();
    showToast('モジュールを整列しました');
  }

  /* =====================================================================
     5. オシロスコープ描画・LFO LEDアニメーション・イベント初期化
     ===================================================================== */

  function startVisualLoop() {
    let timeData = null;

    function tick(ts) {
      // Master Out オシロスコープ描画
      if (state.scopeCanvas) {
        const c = state.scopeCanvas;
        const ctx2d = c.getContext('2d');
        const w = c.width;
        const h = c.height;

        ctx2d.fillStyle = '#080b12';
        ctx2d.fillRect(0, 0, w, h);

        // センターライン
        ctx2d.strokeStyle = 'rgba(148, 163, 184, 0.14)';
        ctx2d.lineWidth = 1;
        ctx2d.beginPath();
        ctx2d.moveTo(0, h / 2);
        ctx2d.lineTo(w, h / 2);
        ctx2d.stroke();

        const master = findMasterModule();
        if (master?.audio?.analyser && state.audioCtx) {
          const analyser = master.audio.analyser;
          if (!timeData || timeData.length !== analyser.fftSize) {
            timeData = new Uint8Array(analyser.fftSize);
          }
          analyser.getByteTimeDomainData(timeData);

          ctx2d.strokeStyle = state.isPlaying ? '#34d399' : '#475569';
          ctx2d.lineWidth = 1.8;
          ctx2d.beginPath();
          const slice = w / timeData.length;
          for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            const y = h / 2 + v * (h * 0.44);
            if (i === 0) ctx2d.moveTo(0, y);
            else ctx2d.lineTo(i * slice, y);
          }
          ctx2d.stroke();
        }
      }

      // LFOモジュールのLEDをレートに同期させて明滅
      const sec = ts * 0.001;
      state.modules.forEach((mod) => {
        if (mod.type === 'lfo' && mod.ledEl) {
          if (mod.bypassed) {
            mod.ledEl.style.opacity = '';
          } else {
            const phase = (Math.sin(sec * Math.PI * 2 * mod.params.rate) + 1) * 0.5;
            mod.ledEl.style.opacity = String(0.25 + phase * 0.75);
          }
        }
      });

      // コード進行プログレスバーを滑らかに更新（Sync / Free 両対応）
      const synth = findSynthModule();
      if (synth && state.progression.ui?.barFill) {
        let ratio = 0;
        if (synth.params.syncMode === 'sync') {
          if (state.isPlaying && state.audioCtx) {
            const barSec = (60 / state.transport.bpm) * 4;
            const totalSec = Math.max(0.5, (synth.params.bars || 2) * barSec);
            const elapsedSec = Math.max(0, state.audioCtx.currentTime - state.transport.chordStartTime);
            ratio = Math.min(1, elapsedSec / totalSec);
          }
        } else {
          const interval = Math.max(0.5, synth.params.interval || 8);
          ratio = Math.min(1, state.progression.elapsed / interval);
        }
        state.progression.ui.barFill.style.width = `${(ratio * 100).toFixed(1)}%`;
      }

      requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);

    // Free（秒指定）モード用タイマー（バックグラウンドタブ対応）
    state.progression.lastTick = performance.now();
    setInterval(() => {
      const now = performance.now();
      const dt = (now - state.progression.lastTick) / 1000;
      state.progression.lastTick = now;

      const synth = findSynthModule();
      if (!state.isPlaying || !synth || synth.params.progression === 'off') return;
      if (synth.params.syncMode === 'sync') return;

      state.progression.elapsed += dt;
      const interval = Math.max(1.0, synth.params.interval || 8);
      if (state.progression.elapsed >= interval) {
        advanceChordProgression(synth);
      }
    }, 100);

    // 統合マスタートランスポート（25ms間隔・100ms先読み）
    // Rhythm Pulse の全ステップと Chord Synth の小節頭切替を Web Audio 時刻で完全同期
    setInterval(() => {
      const ctx = state.audioCtx;
      if (!ctx) return;

      const tr = state.transport;
      if (!state.isPlaying) {
        tr.nextStepTime = ctx.currentTime + 0.05;
        return;
      }

      // 長時間バックグラウンド等で遅延が溜まった場合は現在時刻へ再同期
      if (tr.nextStepTime < ctx.currentTime - 0.25) {
        tr.nextStepTime = ctx.currentTime + 0.04;
      }

      const stepSec = 60 / Math.max(40, tr.bpm) / 2; // 8分音符（8ステップ = 1小節）
      while (tr.nextStepTime < ctx.currentTime + 0.1) {
        const stepTime = tr.nextStepTime;
        const stepInBar = tr.totalStep % 8;

        // 1) アクティブな Rhythm Pulse モジュールを同一クロックで発音
        state.modules.forEach((mod) => {
          if (mod.type === 'rhythm' && mod.audio && !mod.bypassed) {
            triggerRhythmStep(ctx, mod, stepInBar, stepTime);
          }
        });

        // 2) Chord Synth（BPM Sync モード）を小節の1拍目（stepInBar === 0）で正確に切替
        const synth = findSynthModule();
        if (synth && synth.params.progression !== 'off' && synth.params.syncMode === 'sync') {
          const chordSteps = Math.max(1, Math.round(synth.params.bars || 2)) * 8;
          if (tr.stepsSinceChord >= chordSteps && stepInBar === 0) {
            tr.stepsSinceChord = 0;
            advanceChordProgression(synth, stepTime);
          }
          tr.stepsSinceChord += 1;
        }

        tr.nextStepTime += stepSec;
        tr.totalStep += 1;
      }
    }, 25);
  }

  /* ---------------- トップバー＆グローバルイベント ---------------- */

  dom.audioToggleBtn.addEventListener('click', () => toggleAudioPlayback());

  function handleAddEffect() {
    const type = dom.addModuleSelect.value;
    if (!type) {
      showToast('追加するエフェクトを選択してください');
      return;
    }

    // 現在の表示領域の中央付近に少しずらしながら配置
    const scrollX = dom.workspace.scrollLeft;
    const scrollY = dom.workspace.scrollTop;
    const jitter = (state.modules.size % 5) * 26;
    const x = Math.max(40, scrollX + 340 + jitter);
    const y = Math.max(40, scrollY + 260 + jitter);

    const customParams = type === 'rhythm' ? { bpm: state.transport.bpm } : {};
    const mod = addModule(type, x, y, customParams);
    if (mod) {
      expandStageIfNeeded();
      const hint = type === 'rhythm' ? '（Out を Master Out や Delay へ接続してください）' : '';
      showToast(`${MODULE_DEFS[type].title} を追加しました${hint}`);
    }
    dom.addModuleSelect.value = '';
  }

  dom.addModuleSelect.addEventListener('change', () => {
    if (dom.addModuleSelect.value) handleAddEffect();
  });

  dom.presetSelect.addEventListener('change', () => {
    loadPreset(dom.presetSelect.value);
    showToast('プリセットを読み込みました');
  });

  dom.autoLayoutBtn.addEventListener('click', autoLayoutModules);

  dom.clearCablesBtn.addEventListener('click', () => {
    if (state.cables.length === 0) return;
    state.cables.forEach((c) => disconnectAudioCable(c));
    state.cables = [];
    renderCables();
    updateJackConnectedStates();
    showToast('すべてのケーブルを切断しました');
  });

  // ヘルプモーダル開閉
  dom.helpToggleBtn.addEventListener('click', () => dom.helpModal.classList.remove('hidden'));
  dom.helpCloseBtn.addEventListener('click', () => dom.helpModal.classList.add('hidden'));
  dom.helpModal.addEventListener('click', (e) => {
    if (e.target === dom.helpModal) dom.helpModal.classList.add('hidden');
  });

  window.addEventListener('resize', () => renderCables());
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => renderCables());
  }

  // PWA Service Worker 登録（HTTP/HTTPS/localhost 環境下）
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('SW registration skipped:', err);
      });
    });
  }

  // アプリ起動時に初期サンプルパッチを構築し描画ループ開始
  loadPreset('celestial');
  startVisualLoop();
})();
