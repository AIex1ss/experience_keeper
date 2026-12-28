// Распознавание голоса на этом компьютере: локальный Whisper через
// @huggingface/transformers. Работает в главном процессе, без ключей и без
// отправки аудио в сеть; модель один раз скачивается в папку данных.
//
// Окно присылает PCM 16 кГц (Int16 little-endian в base64), получает текст.

'use strict';

const i18n = require('./i18n');

function tr(lang, source, vars) {
  return i18n.translate(lang, source, vars);
}

const MODEL_ID = 'onnx-community/whisper-small';
const TARGET_SAMPLE_RATE = 16000;
const MIN_SECONDS = 0.25;
const MAX_SECONDS = 60;
// 60 секунд при 16 кГц Int16 — около 2,56 млн символов base64.
// Запас до 8 МБ нужен только для нестандартной частоты из проверок.
const MAX_BASE64_CHARS = 8 * 1024 * 1024;
const MIN_PEAK = 0.002;
const MAX_TEXT_LENGTH = 4000;
const TRIM_FRAME_SECONDS = 0.025;
const TRIM_PAD_SECONDS = 0.25;
const TRIM_RELATIVE_THRESHOLD = 0.08;
const TRIM_MIN_THRESHOLD = 0.0012;
const NORMALIZE_PEAK = 0.9;

// Параметры декодирования Whisper: модель small точнее base на русском, а
// no_repeat_ngram_size и max_new_tokens не дают ей зацикливаться на тишине,
// шуме или неразборчивой речи (вместо текста раньше могло быть 25 секунд
// повторов одной фразы).
const TRANSCRIBE_OPTIONS = Object.freeze({
  language: 'russian',
  task: 'transcribe',
  chunk_length_s: 30,
  stride_length_s: 5,
  max_new_tokens: 256,
  no_repeat_ngram_size: 4,
  repetition_penalty: 1.05
});

let transcriberPromise = null;
let transcriberCacheDir = '';

function friendlyModelError(lang) {
  return tr(lang, 'Не удалось загрузить модель распознавания речи. Проверьте интернет и попробуйте ещё раз.');
}

async function getTranscriber(cacheDir) {
  const dir = String(cacheDir || '');
  if (!dir) throw new Error('cacheDir is empty');
  if (transcriberPromise && transcriberCacheDir === dir) return transcriberPromise;
  if (transcriberPromise) {
    // Другая папка кэша — перезагружаем только для проверок; в приложении она одна.
    transcriberPromise = null;
  }
  transcriberCacheDir = dir;
  const loading = (async () => {
    const mod = await import('@huggingface/transformers');
    return mod.pipeline('automatic-speech-recognition', MODEL_ID, {
      dtype: 'q8',
      device: 'cpu',
      cache_dir: dir
    });
  })();
  transcriberPromise = loading;
  loading.catch(() => {
    if (transcriberPromise === loading) {
      transcriberPromise = null;
      transcriberCacheDir = '';
    }
  });
  return loading;
}

function decodeBase64Pcm16(text, lang) {
  if (typeof text !== 'string') {
    return { ok: false, error: tr(lang, 'Некорректные данные записи.') };
  }
  if (!text) {
    return { ok: false, error: tr(lang, 'Запись пустая — скажите что-нибудь.') };
  }
  if (text.length > MAX_BASE64_CHARS) {
    return { ok: false, error: tr(lang, 'Запись слишком длинная — до 60 секунд.') };
  }
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    return { ok: false, error: tr(lang, 'Повреждённые данные записи. Попробуйте записать ещё раз.') };
  }

  let bytes;
  try {
    bytes = Buffer.from(text, 'base64');
  } catch (err) {
    return { ok: false, error: tr(lang, 'Повреждённые данные записи. Попробуйте записать ещё раз.') };
  }
  if (!bytes.length || bytes.length % 2 !== 0) {
    return { ok: false, error: tr(lang, 'Повреждённые данные записи. Попробуйте записать ещё раз.') };
  }

  const samples = new Float32Array(bytes.length / 2);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = bytes.readInt16LE(i * 2) / 32768;
  }
  return { ok: true, samples: samples };
}

function resampleLinear(input, fromRate, toRate) {
  if (!(fromRate > 0) || !(toRate > 0)) {
    throw new Error('bad sample rate');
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

function audioPeak(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = Number(samples[i]);
    if (!Number.isFinite(value)) continue;
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
  }
  return peak;
}

// Отрезает тишину по краям записи, оставляя запас 0.25 с, чтобы не срезать
// тихие согласные. Это уменьшает «выдумки» Whisper на длинных паузах.
// Порог адаптивный: считается от самой громкой рамки записи (25 мс).
function trimSilence(samples, sampleRate) {
  if (!samples || !samples.length) return samples;
  const rate = Number(sampleRate) > 0 ? Number(sampleRate) : TARGET_SAMPLE_RATE;
  const frameSize = Math.max(1, Math.round(rate * TRIM_FRAME_SECONDS));
  const frameCount = Math.floor(samples.length / frameSize);
  if (frameCount < 2) return samples;

  const rms = new Float64Array(frameCount);
  let loudest = 0;
  for (let f = 0; f < frameCount; f += 1) {
    let sum = 0;
    const start = f * frameSize;
    for (let i = 0; i < frameSize; i += 1) {
      const value = samples[start + i];
      if (Number.isFinite(value)) sum += value * value;
    }
    const value = Math.sqrt(sum / frameSize);
    rms[f] = value;
    if (value > loudest) loudest = value;
  }
  if (loudest <= 0) return samples;

  const threshold = Math.max(TRIM_MIN_THRESHOLD, loudest * TRIM_RELATIVE_THRESHOLD);
  let first = -1;
  let last = -1;
  for (let f = 0; f < frameCount; f += 1) {
    if (rms[f] >= threshold) {
      if (first === -1) first = f;
      last = f;
    }
  }
  if (first === -1) return samples;

  const pad = Math.round(rate * TRIM_PAD_SECONDS);
  const start = Math.max(0, first * frameSize - pad);
  const end = Math.min(samples.length, (last + 1) * frameSize + pad);
  return end > start ? samples.subarray(start, end) : samples;
}

// Убирает постоянное смещение и приводит громкость к одному уровню: тихий
// микрофон и запись с включённым AGC не должны давать разный результат.
function preprocessSamples(samples, sampleRate) {
  if (!samples || !samples.length) return new Float32Array(0);
  const trimmed = trimSilence(samples, sampleRate);
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const value = Number.isFinite(trimmed[i]) ? trimmed[i] : 0;
    sum += value;
  }
  const mean = sum / trimmed.length;
  for (let i = 0; i < trimmed.length; i += 1) {
    const value = (Number.isFinite(trimmed[i]) ? trimmed[i] : 0) - mean;
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
  }

  const out = new Float32Array(trimmed.length);
  if (peak <= 0) return out;
  const gain = NORMALIZE_PEAK / peak;
  for (let i = 0; i < trimmed.length; i += 1) {
    const value = (Number.isFinite(trimmed[i]) ? trimmed[i] : 0) - mean;
    out[i] = value * gain;
  }
  return out;
}

function normalizeResult(output, lang) {
  const text = output && typeof output.text === 'string'
    ? output.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH)
    : '';
  if (!text) {
    return { ok: false, error: tr(lang, 'Речь не распознана — попробуйте ещё раз.') };
  }
  return { ok: true, text: text };
}

async function transcribeSamples(samples, options) {
  const opts = options || {};
  const lang = opts.language;
  if (!(samples instanceof Float32Array)) {
    return { ok: false, error: tr(lang, 'Некорректные данные записи.') };
  }
  const rate = opts.sampleRate === undefined ? TARGET_SAMPLE_RATE : Number(opts.sampleRate);
  if (!Number.isFinite(rate) || rate < 8000 || rate > 96000) {
    return { ok: false, error: tr(lang, 'Неподдерживаемая частота записи.') };
  }

  const duration = samples.length / rate;
  if (duration < MIN_SECONDS) {
    return { ok: false, error: tr(lang, 'Слишком короткая запись — скажите хотя бы пару слов.') };
  }
  if (duration > MAX_SECONDS + 0.05) {
    return { ok: false, error: tr(lang, 'Запись слишком длинная — до 60 секунд.') };
  }
  if (audioPeak(samples) < MIN_PEAK) {
    return { ok: false, error: tr(lang, 'Слишком тихо — проверьте микрофон и попробуйте ещё раз.') };
  }

  const mono = rate === TARGET_SAMPLE_RATE
    ? samples
    : resampleLinear(samples, rate, TARGET_SAMPLE_RATE);

  const prepared = preprocessSamples(mono, TARGET_SAMPLE_RATE);
  if (prepared.length < TARGET_SAMPLE_RATE * MIN_SECONDS) {
    return { ok: false, error: tr(lang, 'Слишком короткая запись — скажите хотя бы пару слов.') };
  }

  const runOptions = Object.assign({}, TRANSCRIBE_OPTIONS, {
    language: i18n.whisperLanguage(lang === undefined ? i18n.getLanguage() : lang)
  });

  // Тестовый путь: проверки могут подставить свою функцию вместо модели.
  if (typeof opts.transcriber === 'function') {
    try {
      const output = await opts.transcriber(prepared, runOptions);
      return normalizeResult(output, lang);
    } catch (err) {
      return { ok: false, error: tr(lang, 'Не удалось распознать речь. Попробуйте ещё раз.') };
    }
  }

  if (!opts.cacheDir) {
    return { ok: false, error: tr(lang, 'Не удалось подготовить распознавание речи.') };
  }

  let transcriber;
  try {
    transcriber = await getTranscriber(opts.cacheDir);
  } catch (err) {
    console.log('VOICE: model load failed ' + String(err && err.message ? err.message : err).slice(0, 300));
    return { ok: false, error: friendlyModelError(lang) };
  }

  try {
    const output = await transcriber(prepared, runOptions);
    return normalizeResult(output, lang);
  } catch (err) {
    console.log('VOICE: transcribe failed ' + String(err && err.message ? err.message : err).slice(0, 300));
    return { ok: false, error: tr(lang, 'Не удалось распознать речь. Попробуйте ещё раз.') };
  }
}

async function transcribePcm16Base64(base64, options) {
  const opts = options || {};
  const decoded = decodeBase64Pcm16(base64, opts.language);
  if (!decoded.ok) return decoded;
  const rate = opts.sampleRate === undefined ? TARGET_SAMPLE_RATE : Number(opts.sampleRate);
  return transcribeSamples(decoded.samples, {
    sampleRate: rate,
    cacheDir: opts.cacheDir,
    transcriber: opts.transcriber,
    language: opts.language
  });
}

module.exports = {
  MODEL_ID,
  TARGET_SAMPLE_RATE,
  MIN_SECONDS,
  MAX_SECONDS,
  MAX_BASE64_CHARS,
  MIN_PEAK,
  TRANSCRIBE_OPTIONS,
  decodeBase64Pcm16,
  resampleLinear,
  audioPeak,
  trimSilence,
  preprocessSamples,
  transcribeSamples,
  transcribePcm16Base64
};
