// Распознавание голоса на этом компьютере: локальный Whisper через
// @huggingface/transformers. Работает в главном процессе, без ключей и без
// отправки аудио в сеть; модель один раз скачивается в папку данных.
//
// Окно присылает PCM 16 кГц (Int16 little-endian в base64), получает текст.

'use strict';

const MODEL_ID = 'onnx-community/whisper-base';
const TARGET_SAMPLE_RATE = 16000;
const MIN_SECONDS = 0.25;
const MAX_SECONDS = 60;
// 60 секунд при 16 кГц Int16 — около 2,56 млн символов base64.
// Запас до 8 МБ нужен только для нестандартной частоты из проверок.
const MAX_BASE64_CHARS = 8 * 1024 * 1024;
const MIN_PEAK = 0.002;
const MAX_TEXT_LENGTH = 4000;

let transcriberPromise = null;
let transcriberCacheDir = '';

function friendlyModelError() {
  return 'Не удалось загрузить модель распознавания речи. Проверьте интернет и попробуйте ещё раз.';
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

function decodeBase64Pcm16(text) {
  if (typeof text !== 'string') {
    return { ok: false, error: 'Некорректные данные записи.' };
  }
  if (!text) {
    return { ok: false, error: 'Запись пустая — скажите что-нибудь.' };
  }
  if (text.length > MAX_BASE64_CHARS) {
    return { ok: false, error: 'Запись слишком длинная — до 60 секунд.' };
  }
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    return { ok: false, error: 'Повреждённые данные записи. Попробуйте записать ещё раз.' };
  }

  let bytes;
  try {
    bytes = Buffer.from(text, 'base64');
  } catch (err) {
    return { ok: false, error: 'Повреждённые данные записи. Попробуйте записать ещё раз.' };
  }
  if (!bytes.length || bytes.length % 2 !== 0) {
    return { ok: false, error: 'Повреждённые данные записи. Попробуйте записать ещё раз.' };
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

function normalizeResult(output) {
  const text = output && typeof output.text === 'string'
    ? output.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_LENGTH)
    : '';
  if (!text) {
    return { ok: false, error: 'Речь не распознана — попробуйте ещё раз.' };
  }
  return { ok: true, text: text };
}

async function transcribeSamples(samples, options) {
  const opts = options || {};
  if (!(samples instanceof Float32Array)) {
    return { ok: false, error: 'Некорректные данные записи.' };
  }
  const rate = opts.sampleRate === undefined ? TARGET_SAMPLE_RATE : Number(opts.sampleRate);
  if (!Number.isFinite(rate) || rate < 8000 || rate > 96000) {
    return { ok: false, error: 'Неподдерживаемая частота записи.' };
  }

  const duration = samples.length / rate;
  if (duration < MIN_SECONDS) {
    return { ok: false, error: 'Слишком короткая запись — скажите хотя бы пару слов.' };
  }
  if (duration > MAX_SECONDS + 0.05) {
    return { ok: false, error: 'Запись слишком длинная — до 60 секунд.' };
  }
  if (audioPeak(samples) < MIN_PEAK) {
    return { ok: false, error: 'Слишком тихо — проверьте микрофон и попробуйте ещё раз.' };
  }

  const mono = rate === TARGET_SAMPLE_RATE
    ? samples
    : resampleLinear(samples, rate, TARGET_SAMPLE_RATE);

  // Тестовый путь: проверки могут подставить свою функцию вместо модели.
  if (typeof opts.transcriber === 'function') {
    try {
      const output = await opts.transcriber(mono);
      return normalizeResult(output);
    } catch (err) {
      return { ok: false, error: 'Не удалось распознать речь. Попробуйте ещё раз.' };
    }
  }

  if (!opts.cacheDir) {
    return { ok: false, error: 'Не удалось подготовить распознавание речи.' };
  }

  let transcriber;
  try {
    transcriber = await getTranscriber(opts.cacheDir);
  } catch (err) {
    console.log('VOICE: model load failed ' + String(err && err.message ? err.message : err).slice(0, 300));
    return { ok: false, error: friendlyModelError() };
  }

  try {
    const output = await transcriber(mono, {
      language: 'russian',
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5
    });
    return normalizeResult(output);
  } catch (err) {
    console.log('VOICE: transcribe failed ' + String(err && err.message ? err.message : err).slice(0, 300));
    return { ok: false, error: 'Не удалось распознать речь. Попробуйте ещё раз.' };
  }
}

async function transcribePcm16Base64(base64, options) {
  const opts = options || {};
  const decoded = decodeBase64Pcm16(base64);
  if (!decoded.ok) return decoded;
  const rate = opts.sampleRate === undefined ? TARGET_SAMPLE_RATE : Number(opts.sampleRate);
  return transcribeSamples(decoded.samples, {
    sampleRate: rate,
    cacheDir: opts.cacheDir,
    transcriber: opts.transcriber
  });
}

module.exports = {
  MODEL_ID,
  TARGET_SAMPLE_RATE,
  MIN_SECONDS,
  MAX_SECONDS,
  MAX_BASE64_CHARS,
  MIN_PEAK,
  decodeBase64Pcm16,
  resampleLinear,
  audioPeak,
  transcribeSamples,
  transcribePcm16Base64
};
