// Локальное распознавание речи TinyASR через WASM: загрузка моделей по языку,
// проверка размера и SHA-256, кэш в папке данных и расшифровка 16 кГц PCM.
// Работает в главном процессе, без ключей и без сети во время распознавания.
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const RUNTIME_DIR = path.join(__dirname, 'tinyasr');
const UPSTREAM_COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
const MODEL_BASE_URL = 'https://raw.githubusercontent.com/dkaraush/tinyasr/' +
  UPSTREAM_COMMIT + '/models/';

const RUNTIME_FILES = Object.freeze({
  wasm: Object.freeze(['tinyasr-relaxed.wasm', 'tinyasr.wasm']),
  vad: 'silero_vad.onnx.gz',
  para: 'tinypar.tpar.gz',
  license: 'LICENSE'
});

// Модели с закреплённого коммита tinyasr: имя файла, размер и SHA-256.
const MODELS = Object.freeze({
  'en-ru-uk': Object.freeze({
    file: 'en-ru-uk.tzf.gz',
    size: 33400935,
    sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'
  }),
  'fr-de': Object.freeze({
    file: 'fr-de.tzf.gz',
    size: 32274593,
    sha256: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226'
  }),
  'en-es-it-pt': Object.freeze({
    file: 'en-es-it-pt.tzf.gz',
    size: 32201841,
    sha256: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20'
  }),
  zh: Object.freeze({
    file: 'zh.tzf.gz',
    size: 37248441,
    sha256: '5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea'
  })
});

// Язык интерфейса приложения -> модель и код языка для tinyasr.
const LANGUAGES = Object.freeze({
  ru: Object.freeze({ model: 'en-ru-uk', lang: 'ru' }),
  en: Object.freeze({ model: 'en-ru-uk', lang: 'en' }),
  de: Object.freeze({ model: 'fr-de', lang: 'de' }),
  es: Object.freeze({ model: 'en-es-it-pt', lang: 'es' }),
  zh: Object.freeze({ model: 'zh', lang: 'zh-Hans' })
});

const DEFAULT_BEAM = 4;
const FILE_CHUNK = 80000;
const ERR_BUFFER = 512;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function languageFor(code) {
  return LANGUAGES[String(code || '').toLowerCase()] || LANGUAGES.ru;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function resolveFetch(options) {
  if (options && typeof options.fetchImpl === 'function') return options.fetchImpl;
  try {
    const electron = require('electron');
    if (electron && electron.net && typeof electron.net.fetch === 'function') {
      return electron.net.fetch.bind(electron.net);
    }
  } catch (err) {
    // Node без Electron — берём встроенный fetch.
  }
  return globalThis.fetch;
}

// Возвращает проверенное содержимое модели из кэша или скачивает её с
// закреплённого коммита tinyasr и сохраняет только после сверки SHA-256.
async function ensureModelFile(modelKey, cacheDir, options) {
  const spec = MODELS[modelKey];
  if (!spec) throw new Error('unknown tinyasr model: ' + modelKey);
  const dir = String(cacheDir || '');
  if (!dir) throw new Error('cacheDir is empty');
  const target = path.join(dir, spec.file);

  let cached = null;
  try {
    cached = fs.readFileSync(target);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (cached && cached.length === spec.size && sha256(cached) === spec.sha256) {
    return cached;
  }
  if (cached) {
    console.log('TINYASR: cached model is damaged, downloading again: ' + spec.file);
  }

  const fetchFn = resolveFetch(options);
  if (typeof fetchFn !== 'function') throw new Error('model download is unavailable');
  const response = await fetchFn(MODEL_BASE_URL + spec.file);
  if (!response || !response.ok) {
    throw new Error('model download failed: HTTP ' + (response ? response.status : '?'));
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length !== spec.size || sha256(buffer) !== spec.sha256) {
    throw new Error('model download failed checksum: ' + spec.file + ' bytes=' + buffer.length);
  }

  fs.mkdirSync(dir, { recursive: true });
  const tmp = target + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, buffer);
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch (ignored) { /* уже удалён */ }
    throw err;
  }
  return buffer;
}

let bundledPromise = null;

function getBundled() {
  if (!bundledPromise) {
    const loading = Promise.resolve().then(() => ({
      vad: zlib.gunzipSync(fs.readFileSync(path.join(RUNTIME_DIR, RUNTIME_FILES.vad))),
      para: zlib.gunzipSync(fs.readFileSync(path.join(RUNTIME_DIR, RUNTIME_FILES.para)))
    }));
    bundledPromise = loading;
    loading.catch(() => {
      if (bundledPromise === loading) bundledPromise = null;
    });
  }
  return bundledPromise;
}

let runtimePromise = null;

function getRuntime() {
  if (!runtimePromise) {
    const loading = (async () => {
      let lastError = null;
      for (const name of RUNTIME_FILES.wasm) {
        try {
          const bytes = fs.readFileSync(path.join(RUNTIME_DIR, name));
          const { instance } = await WebAssembly.instantiate(bytes, {
            env: { now: () => performance.now() / 1000 }
          });
          return { exports: instance.exports, wasm: name };
        } catch (err) {
          lastError = err;
        }
      }
      throw lastError || new Error('tinyasr wasm is missing');
    })();
    runtimePromise = loading;
    loading.catch(() => {
      if (runtimePromise === loading) runtimePromise = null;
    });
  }
  return runtimePromise;
}

function memoryOf(ex) {
  return new Uint8Array(ex.memory.buffer);
}

function put(ex, bytes) {
  const len = bytes.length;
  const ptr = ex.tinyasr_alloc(len);
  if (!ptr) throw new Error('tinyasr_alloc failed');
  memoryOf(ex).set(bytes, ptr);
  return { ptr, len };
}

function allocZeroed(ex, size) {
  const ptr = ex.tinyasr_alloc(size);
  if (!ptr) throw new Error('tinyasr_alloc failed');
  memoryOf(ex)[ptr] = 0;
  return { ptr, len: size };
}

function release(ex, block) {
  if (block && block.ptr) ex.tinyasr_dealloc(block.ptr, block.len);
}

function readCString(ex, ptr) {
  if (!ptr) return '';
  const mem = memoryOf(ex);
  let end = ptr;
  while (end < mem.length && mem[end]) end += 1;
  return decoder.decode(mem.subarray(ptr, end));
}

function loadModelBytes(runtime, modelBytes, bundled) {
  const ex = runtime.exports;
  let asr = null;
  let vad = null;
  let err = null;
  let modelPtr = 0;
  try {
    asr = put(ex, modelBytes);
    vad = put(ex, bundled.vad);
    err = allocZeroed(ex, ERR_BUFFER);
    const loaded = ex.tinyasr_load(asr.ptr, asr.len, vad.ptr, vad.len, err.ptr, err.len);
    if (!loaded) throw new Error('tinyasr_load: ' + (readCString(ex, err.ptr) || 'failed'));
    modelPtr = loaded;
    release(ex, asr); asr = null;
    release(ex, vad); vad = null;
    release(ex, err); err = null;

    const para = put(ex, bundled.para);
    const paraErr = allocZeroed(ex, ERR_BUFFER);
    let paraOk = 0;
    let paraMessage = '';
    try {
      paraOk = ex.tinyasr_set_para(modelPtr, para.ptr, para.len, paraErr.ptr, paraErr.len);
      if (!paraOk) paraMessage = readCString(ex, paraErr.ptr) || 'failed';
    } finally {
      release(ex, para);
      release(ex, paraErr);
    }
    if (!paraOk) throw new Error('tinyasr_set_para: ' + paraMessage);

    const langs = [];
    const count = ex.tinyasr_lang_count(modelPtr);
    for (let i = 0; i < count; i += 1) {
      langs.push(readCString(ex, ex.tinyasr_lang(modelPtr, i)));
    }
    return { ptr: modelPtr, langs: langs };
  } catch (err2) {
    if (modelPtr) {
      try { ex.tinyasr_free(modelPtr); } catch (ignored) { /* уже освобождена */ }
    }
    throw err2;
  } finally {
    release(ex, asr);
    release(ex, vad);
    release(ex, err);
  }
}

let activeModel = null;
let loadingPromise = null;

function freeActiveModel() {
  if (!activeModel) return;
  try {
    activeModel.runtime.exports.tinyasr_free(activeModel.ptr);
  } catch (err) {
    // Модель уже освобождена — забываем указатель.
  }
  activeModel = null;
}

async function getModel(languageCode, cacheDir, options) {
  const langSpec = languageFor(languageCode);
  const modelKey = langSpec.model;
  const key = path.resolve(String(cacheDir || '')) + '|' + modelKey + '|' + langSpec.lang;
  if (activeModel && activeModel.key === key) return activeModel;

  if (loadingPromise) {
    try { await loadingPromise; } catch (err) { /* предыдущая загрузка сорвалась */ }
    if (activeModel && activeModel.key === key) return activeModel;
  }

  const loading = (async () => {
    const runtime = await getRuntime();
    const bundled = await getBundled();
    const modelBytes = await ensureModelFile(modelKey, cacheDir, options);
    // В кэше и при скачивании хранится .tzf.gz; движок принимает распакованный TZF.
    const loaded = loadModelBytes(runtime, zlib.gunzipSync(modelBytes), bundled);
    if (!loaded.langs.includes(langSpec.lang)) {
      try { runtime.exports.tinyasr_free(loaded.ptr); } catch (ignored) { /* уже освобождена */ }
      throw new Error('model ' + modelKey + ' has no language ' + langSpec.lang);
    }
    freeActiveModel();
    activeModel = { key: key, model: modelKey, ptr: loaded.ptr, runtime: runtime };
    return activeModel;
  })();

  loadingPromise = loading;
  try {
    return await loading;
  } finally {
    if (loadingPromise === loading) loadingPromise = null;
  }
}

function transcribe(handle, language, samples, options) {
  if (!handle || !handle.runtime || !handle.ptr) throw new Error('tinyasr model is not loaded');
  if (!samples || !samples.length) throw new Error('empty audio');
  const ex = handle.runtime.exports;
  const opts = options || {};
  const beam = Number.isFinite(opts.beam) && opts.beam > 0 ? Math.floor(opts.beam) : DEFAULT_BEAM;
  const pieces = [];
  let langBlock = null;
  let err = null;
  let filePtr = 0;
  try {
    langBlock = put(ex, encoder.encode(String(language) + '\0'));
    err = allocZeroed(ex, ERR_BUFFER);
    filePtr = ex.tinyasr_file_new(handle.ptr, langBlock.ptr, beam, err.ptr, err.len);
    if (!filePtr) throw new Error('tinyasr_file_new: ' + (readCString(ex, err.ptr) || 'failed'));

    const drain = () => {
      for (let p = ex.tinyasr_file_next(filePtr); p; p = ex.tinyasr_file_next(filePtr)) {
        const json = readCString(ex, p);
        try {
          const parsed = JSON.parse(json);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (item && typeof item.text === 'string') pieces.push(item);
            }
          }
        } catch (parseErr) {
          pieces.push({ text: json });
        }
      }
    };

    for (let offset = 0; offset < samples.length; offset += FILE_CHUNK) {
      const part = samples.subarray(offset, Math.min(offset + FILE_CHUNK, samples.length));
      const pcmPtr = ex.tinyasr_alloc(part.length * 4);
      if (!pcmPtr) throw new Error('tinyasr_alloc failed');
      try {
        new Float32Array(ex.memory.buffer, pcmPtr, part.length).set(part);
        ex.tinyasr_file_push(filePtr, pcmPtr, part.length);
      } finally {
        ex.tinyasr_dealloc(pcmPtr, part.length * 4);
      }
      drain();
    }
    ex.tinyasr_file_finish(filePtr);
    drain();
  } finally {
    if (filePtr) {
      try { ex.tinyasr_file_free(filePtr); } catch (ignored) { /* уже освобождён */ }
    }
    release(ex, langBlock);
    release(ex, err);
  }

  const separator = /^zh(?:-|$)/i.test(String(language)) ? '' : ' ';
  return pieces.map((piece) => piece.text).join(separator).replace(/\s+/g, ' ').trim();
}

module.exports = {
  RUNTIME_DIR,
  UPSTREAM_COMMIT,
  MODEL_BASE_URL,
  RUNTIME_FILES,
  MODELS,
  LANGUAGES,
  DEFAULT_BEAM,
  languageFor,
  sha256,
  ensureModelFile,
  getModel,
  transcribe
};
