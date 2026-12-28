// Свои ассеты питомцев: картинки действий лежат файлами в папке данных,
// а в data.json хранится только описание питомца. Окнам отдаются готовые
// data URL — так их можно показать и в главном окне, и в подложке на столе.
//
// Слоты действий: base (питомец), idle (простой), blink (моргание),
// walk (ходьба), sit (сидит). Основной ассет обязателен, остальные — по желанию.

const fs = require('fs');
const path = require('path');
const i18n = require('./i18n');

function tr(source, vars) {
  return i18n.t(source, vars);
}

const SLOTS = ['base', 'idle', 'blink', 'walk', 'sit'];
const EXTENSIONS = ['png', 'gif', 'webp'];
const MIME = { png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
const PET_ID_RE = /^custom-[a-z0-9-]{1,48}$/;

// Имена файлов для загрузки набора из папки. Русские и английские варианты.
const SLOT_ALIASES = {
  base: ['base', 'pet', 'main', 'питомец', 'основной', 'основной вид'],
  idle: ['idle', 'stay', 'stand', 'простой', 'ожидание', 'покой'],
  blink: ['blink', 'blinking', 'моргание', 'моргает'],
  walk: ['walk', 'walking', 'go', 'ходьба', 'ходит', 'шаг'],
  sit: ['sit', 'sitting', 'сидит', 'сидение', 'посадка']
};

function normalizeStem(text) {
  return String(text).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

const SLOT_BY_STEM = new Map();
for (const slot of SLOTS) {
  for (const alias of SLOT_ALIASES[slot]) {
    SLOT_BY_STEM.set(normalizeStem(alias), slot);
  }
}

// Формат определяется по сигнатуре файла, а не по расширению: так
// переименованный mpg или битый файл не попадёт в ассеты.
function detectKind(buffer) {
  if (!buffer || buffer.length < 6) return null;
  if (buffer.length >= 8 &&
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
      buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return 'png';
  }
  const head = buffer.slice(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif';
  if (head.slice(0, 4) === 'RIFF' && head.slice(8, 12) === 'WEBP') return 'webp';
  return null;
}

function dataUrlFor(buffer, kind) {
  return 'data:' + MIME[kind] + ';base64,' + buffer.toString('base64');
}

function readImageFile(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    return { ok: false, error: tr('Не удалось открыть файл.') };
  }
  if (!stat.isFile()) return { ok: false, error: tr('Это не файл.') };
  if (stat.size <= 0) return { ok: false, error: tr('Файл пустой.') };
  if (stat.size > MAX_FILE_BYTES) {
    return { ok: false, error: tr('Файл больше 8 МБ — выберите картинку поменьше.') };
  }
  let buffer;
  try {
    buffer = fs.readFileSync(filePath);
  } catch (err) {
    return { ok: false, error: tr('Не удалось прочитать файл.') };
  }
  const kind = detectKind(buffer);
  if (!kind) return { ok: false, error: tr('Формат не поддержан: нужны PNG, GIF или WebP.') };
  return {
    ok: true,
    dataUrl: dataUrlFor(buffer, kind),
    filename: path.basename(filePath),
    ext: kind,
    mime: MIME[kind],
    size: buffer.length
  };
}

function parseDataUrl(text) {
  if (typeof text !== 'string') return { ok: false, error: tr('Некорректный ассет.') };
  if (text.length > MAX_FILE_BYTES * 2 + 64) {
    return { ok: false, error: tr('Картинка больше 8 МБ — выберите поменьше.') };
  }
  const match = /^data:image\/(?:png|gif|webp|apng);base64,([A-Za-z0-9+/=]+)$/.exec(text);
  if (!match) return { ok: false, error: tr('Некорректный формат ассета.') };
  let buffer;
  try {
    buffer = Buffer.from(match[1], 'base64');
  } catch (err) {
    return { ok: false, error: tr('Повреждённые данные картинки.') };
  }
  if (!buffer.length) return { ok: false, error: tr('Пустая картинка.') };
  if (buffer.length > MAX_FILE_BYTES) {
    return { ok: false, error: tr('Картинка больше 8 МБ — выберите поменьше.') };
  }
  const kind = detectKind(buffer);
  if (!kind) return { ok: false, error: tr('Формат не поддержан: нужны PNG, GIF или WebP.') };
  return { ok: true, buffer: buffer, kind: kind };
}

function createPetAssets(rootDir) {
  function petDir(id) {
    return path.join(rootDir, id);
  }

  function save(id, slotsByUrl) {
    if (typeof id !== 'string' || !PET_ID_RE.test(id)) {
      return { ok: false, error: tr('Некорректный идентификатор питомца.') };
    }
    if (!slotsByUrl || typeof slotsByUrl !== 'object') {
      return { ok: false, error: tr('Не переданы ассеты питомца.') };
    }

    const parsed = {};
    let total = 0;
    for (const slot of SLOTS) {
      const value = slotsByUrl[slot];
      if (value === undefined || value === null || value === '') continue;
      const result = parseDataUrl(value);
      if (!result.ok) return { ok: false, error: result.error };
      total += result.buffer.length;
      if (total > MAX_TOTAL_BYTES) {
        return { ok: false, error: tr('Набор больше 24 МБ — уменьшите картинки.') };
      }
      parsed[slot] = result;
    }
    if (!parsed.base) return { ok: false, error: tr('Нужен основной ассет «Питомец».') };

    const target = petDir(id);
    const temp = target + '.tmp';
    try {
      fs.mkdirSync(rootDir, { recursive: true });
      fs.rmSync(temp, { recursive: true, force: true });
      fs.mkdirSync(temp, { recursive: true });
      const assets = {};
      for (const slot of SLOTS) {
        if (!parsed[slot]) continue;
        const filename = slot + '.' + parsed[slot].kind;
        fs.writeFileSync(path.join(temp, filename), parsed[slot].buffer);
        assets[slot] = filename;
      }
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(temp, target);
      return { ok: true, assets: assets, totalBytes: total };
    } catch (err) {
      try { fs.rmSync(temp, { recursive: true, force: true }); } catch (ignored) { /* могло не быть */ }
      return { ok: false, error: tr('Не удалось сохранить ассеты: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  }

  // Прочитать сохранённые ассеты питомца. Файлы ищем по известным слотам
  // и расширениям, поэтому лишние файлы в папке не показываются.
  function load(id) {
    if (typeof id !== 'string' || !PET_ID_RE.test(id)) {
      return { ok: false, error: tr('Некорректный идентификатор питомца.') };
    }
    let entries;
    try {
      entries = fs.readdirSync(petDir(id), { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') return { ok: true, slots: {} };
      return { ok: false, error: tr('Не удалось прочитать ассеты питомца.') };
    }

    const slots = {};
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      for (const slot of SLOTS) {
        if (slots[slot]) continue;
        for (const ext of EXTENSIONS) {
          if (entry.name !== slot + '.' + ext) continue;
          try {
            const filePath = path.join(petDir(id), entry.name);
            const stat = fs.statSync(filePath);
            if (stat.size > MAX_FILE_BYTES) break;
            const buffer = fs.readFileSync(filePath);
            const kind = detectKind(buffer);
            if (kind) slots[slot] = dataUrlFor(buffer, kind);
          } catch (err) { /* битый файл просто не показываем */ }
          break;
        }
      }
    }
    return { ok: true, slots: slots };
  }

  function remove(id) {
    if (typeof id !== 'string' || !PET_ID_RE.test(id)) {
      return { ok: false, error: tr('Некорректный идентификатор питомца.') };
    }
    try {
      fs.rmSync(petDir(id), { recursive: true, force: true });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: tr('Не удалось удалить файлы: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  }

  // Набор из папки: файлы с именами действий (pet.png, walk.gif, ...).
  // Можно раскладывать по вложенным папкам — ищем до четвёртого уровня.
  function importFolder(folderPath) {
    let stat;
    try {
      stat = fs.statSync(folderPath);
    } catch (err) {
      return { ok: false, error: tr('Папка не найдена.') };
    }
    if (!stat.isDirectory()) return { ok: false, error: tr('Выберите папку с набором питомца.') };

    const slots = {};
    const unmatched = [];
    let total = 0;
    let seenImages = 0;
    let tooBig = false;

    const walk = (dir, depth) => {
      if (tooBig || depth > 4) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      for (const entry of entries) {
        if (tooBig) return;
        if (entry.name.startsWith('.')) continue;
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (['.png', '.gif', '.webp', '.apng'].indexOf(ext) === -1) continue;
        seenImages += 1;
        if (seenImages > 300) continue;
        const stem = normalizeStem(path.basename(entry.name, path.extname(entry.name)));
        const slot = SLOT_BY_STEM.get(stem);
        if (!slot || slots[slot]) {
          if (unmatched.length < 20) unmatched.push(entry.name);
          continue;
        }
        const image = readImageFile(full);
        if (!image.ok) {
          if (unmatched.length < 20) unmatched.push(entry.name);
          continue;
        }
        if (total + image.size > MAX_TOTAL_BYTES) {
          tooBig = true;
          return;
        }
        slots[slot] = image;
        total += image.size;
      }
    };
    walk(folderPath, 0);

    if (tooBig) return { ok: false, error: tr('Набор больше 24 МБ — уменьшите картинки.') };
    if (!Object.keys(slots).length) {
      return {
        ok: false,
        error: tr('В папке не нашлось подходящих картинок. Назовите файлы pet, idle, blink, walk, sit (по-русски: питомец, простой, моргание, ходьба, сидит).')
      };
    }
    return {
      ok: true,
      folderName: path.basename(folderPath),
      assets: slots,
      unmatched: unmatched,
      totalBytes: total
    };
  }

  return {
    save: save,
    load: load,
    remove: remove,
    readImageFile: readImageFile,
    importFolder: importFolder
  };
}

module.exports = {
  createPetAssets: createPetAssets,
  SLOTS: SLOTS,
  MAX_FILE_BYTES: MAX_FILE_BYTES,
  MAX_TOTAL_BYTES: MAX_TOTAL_BYTES
};
