// Голосовой ввод в окне разговора: запись с микрофона и подготовка PCM 16 кГц.
// Само распознавание идёт в главном процессе (voice.js, TinyASR) — сюда модель
// не грузится, а звук не уходит в сеть: в окно возвращается только текст.

(function () {
  'use strict';

  const TARGET_RATE = 16000;
  const MAX_SECONDS = 60;

  function translate(source) {
    return window.KeeperI18n ? window.KeeperI18n.t(source) : source;
  }

  // Линейная передискретизация: если AudioContext не дал 16 кГц, приводим сами.
  // Для короткой фразы этого достаточно, а лишних зависимостей не нужно.
  function resampleLinear(input, fromRate, toRate) {
    if (!(fromRate > 0) || !(toRate > 0)) {
      throw new Error(translate('Неподдерживаемая частота записи.'));
    }
    if (fromRate === toRate) return input;
    if (!input || !input.length) return new Float32Array(0);

    const ratio = fromRate / toRate;
    const outLength = Math.max(0, Math.floor(input.length / ratio));
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i += 1) {
      const pos = i * ratio;
      const a = Math.floor(pos);
      const b = Math.min(input.length - 1, a + 1);
      const fraction = pos - a;
      out[i] = input[a] * (1 - fraction) + input[b] * fraction;
    }
    return out;
  }

  // Float32 [-1..1] -> Int16 little-endian -> base64.
  // В main.js тот же формат декодируется обратно; WAV-заголовок не нужен.
  function encodePcm16Base64(samples) {
    if (!samples || !samples.length) return '';
    const bytes = new Uint8Array(samples.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < samples.length; i += 1) {
      let value = Number(samples[i]);
      if (!Number.isFinite(value)) value = 0;
      if (value > 1) value = 1;
      else if (value < -1) value = -1;
      const int16 = value < 0
        ? Math.round(value * 32768)
        : Math.round(value * 32767);
      view.setInt16(i * 2, Math.max(-32768, Math.min(32767, int16)), true);
    }

    let binary = '';
    const chunk = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      binary += String.fromCharCode.apply(
        null, bytes.subarray(offset, Math.min(bytes.length, offset + chunk))
      );
    }
    return btoa(binary);
  }

  function concatChunks(chunks, totalLength) {
    const out = new Float32Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  async function startCapture() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const err = new Error(translate('Микрофон недоступен в этом окне.'));
      err.name = 'NotSupportedError';
      throw err;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });

    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    let ctx = null;
    let source = null;
    let analyser = null;
    let processor = null;
    let sink = null;
    let levelBuffer = null;

    try {
      if (!AudioCtor) throw new Error(translate('Нет доступа к аудио.'));
      // Просим сразу 16 кГц — распознавание работает с такой частотой. Если система
      // не дала, браузер использует свою частоту, а мы передискретизируем в stop().
      try {
        ctx = new AudioCtor({ sampleRate: TARGET_RATE });
      } catch (ignored) {
        ctx = new AudioCtor();
      }
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch (ignored) { /* попробуем писать как есть */ }
      }

      source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      // Короткий буфер уменьшает потерю последних миллисекунд речи в момент
      // нажатия «Остановить»: ScriptProcessor отдаёт данные только целыми буферами.
      processor = ctx.createScriptProcessor(512, 1, 1);
      sink = ctx.createGain();
      sink.gain.value = 0; // звук с микрофона не выводим в динамики

      const chunks = [];
      let totalLength = 0;
      let active = true;
      const recordedRate = ctx.sampleRate || TARGET_RATE;

      processor.onaudioprocess = (event) => {
        if (!active) return;
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        chunks.push(copy);
        totalLength += copy.length;
      };

      source.connect(analyser);
      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);

      function cleanup() {
        try { processor.onaudioprocess = null; } catch (ignored) { /* уже нет */ }
        try { analyser.disconnect(); } catch (ignored) { /* уже нет */ }
        try { source.disconnect(); } catch (ignored) { /* уже нет */ }
        try { processor.disconnect(); } catch (ignored) { /* уже нет */ }
        try { sink.disconnect(); } catch (ignored) { /* уже нет */ }
        try { stream.getTracks().forEach((track) => track.stop()); } catch (ignored) { /* уже нет */ }
        if (ctx) {
          try { ctx.close(); } catch (ignored) { /* уже нет */ }
        }
      }

      return {
        sampleRate: TARGET_RATE,
        // Текущая громкость для живой дорожки в окне (RMS, 0..1).
        getLevel() {
          if (!active || !analyser) return 0;
          try {
            if (!levelBuffer) levelBuffer = new Float32Array(analyser.fftSize);
            analyser.getFloatTimeDomainData(levelBuffer);
            let sum = 0;
            for (let i = 0; i < levelBuffer.length; i += 1) {
              const value = levelBuffer[i];
              sum += value * value;
            }
            return Math.sqrt(sum / levelBuffer.length);
          } catch (ignored) {
            return 0;
          }
        },
        stop() {
          if (!active) return null;
          active = false;
          cleanup();

          const raw = concatChunks(chunks, totalLength);
          const mono = recordedRate === TARGET_RATE
            ? raw
            : resampleLinear(raw, recordedRate, TARGET_RATE);
          return {
            pcm16Base64: encodePcm16Base64(mono),
            sampleRate: TARGET_RATE,
            durationMs: Math.round(mono.length / TARGET_RATE * 1000)
          };
        },
        cancel() {
          if (!active) return;
          active = false;
          cleanup();
        }
      };
    } catch (err) {
      try { stream.getTracks().forEach((track) => track.stop()); } catch (ignored) { /* уже нет */ }
      if (ctx) {
        try { ctx.close(); } catch (ignored) { /* уже нет */ }
      }
      throw err;
    }
  }

  window.KeeperVoice = {
    TARGET_RATE: TARGET_RATE,
    MAX_SECONDS: MAX_SECONDS,
    resampleLinear: resampleLinear,
    encodePcm16Base64: encodePcm16Base64,
    startCapture: startCapture
  };
})();
