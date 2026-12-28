// Локализация интерфейса и сообщений приложения.
// Один и тот же модуль работает в главном процессе (require) и в окнах
// (window.KeeperI18n): словари лежат в app/locales/*.js.
//
// Ключ перевода — русская строка исходника. Для русского языка возвращается
// она же (с подстановкой {name}), поэтому базовое поведение не меняется.
// В словарях других языков — те же ключи с переводом.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KeeperI18n = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const LANGUAGES = ['ru', 'en', 'zh', 'es', 'de'];
  const LANGUAGE_NAMES = {
    ru: 'Русский',
    en: 'English',
    zh: '简体中文',
    es: 'Español',
    de: 'Deutsch'
  };
  const HTML_LANG = { ru: 'ru', en: 'en', zh: 'zh-CN', es: 'es', de: 'de' };
  const WHISPER_LANGUAGE = { ru: 'russian', en: 'english', zh: 'chinese', es: 'spanish', de: 'german' };

  // Числительные для счётчиков: в каждом языке свои формы.
  const PLURAL_UNITS = {
    ru: {
      record: ['запись', 'записи', 'записей'],
      file: ['файл', 'файла', 'файлов'],
      available: ['доступна', 'доступны', 'доступно'],
      marked: ['отмеченной', 'отмеченных', 'отмеченных']
    },
    en: {
      record: ['record', 'records'], file: ['file', 'files'],
      available: ['available', 'available'], marked: ['marked', 'marked']
    },
    zh: {
      record: ['条记录'], file: ['个文件'], available: ['条可用'], marked: ['条已标记']
    },
    es: {
      record: ['registro', 'registros'], file: ['archivo', 'archivos'],
      available: ['disponible', 'disponibles'], marked: ['marcado', 'marcados']
    },
    de: {
      record: ['Eintrag', 'Einträge'], file: ['Datei', 'Dateien'],
      available: ['verfügbar', 'verfügbar'], marked: ['markiert', 'markiert']
    }
  };

  const LOCALES = {};
  if (typeof module === 'object' && module.exports) {
    LOCALES.en = require('./locales/en.js');
    LOCALES.zh = require('./locales/zh.js');
    LOCALES.es = require('./locales/es.js');
    LOCALES.de = require('./locales/de.js');
  } else if (typeof globalThis !== 'undefined' && globalThis.KEEPER_LOCALES) {
    for (const code of ['en', 'zh', 'es', 'de']) LOCALES[code] = globalThis.KEEPER_LOCALES[code] || {};
  }

  let current = 'ru';
  const missing = { en: new Set(), zh: new Set(), es: new Set(), de: new Set() };

  function normalizeLanguage(value) {
    const raw = String(value === undefined || value === null ? '' : value).trim().toLowerCase().replace(/_/g, '-');
    if (!raw) return 'ru';
    if (raw === 'zh' || raw.startsWith('zh-')) return 'zh';
    const short = raw.split('-')[0];
    return LANGUAGES.indexOf(short) !== -1 ? short : 'ru';
  }

  function setLanguage(value) {
    current = normalizeLanguage(value);
    return current;
  }

  function getLanguage() {
    return current;
  }

  // Явный язык перевода важнее текущего; undefined — значит «сейчас выбранный».
  function resolveLanguage(lang) {
    return normalizeLanguage(lang === undefined || lang === null ? current : lang);
  }

  function tr(lang, source, vars) {
    const code = resolveLanguage(lang);
    let text = source;
    let isMissing = false;
    if (code !== 'ru') {
      const table = LOCALES[code] || {};
      if (Object.prototype.hasOwnProperty.call(table, source)) text = table[source];
      else isMissing = true;
    }
    if (vars && typeof vars === 'object') {
      text = String(text).replace(/\{(\w+)\}/g, (match, key) =>
        (Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match));
    } else {
      text = String(text);
    }
    return { text: text, missing: isMissing, lang: code };
  }

  function t(source, vars) {
    const result = tr(current, source, vars);
    if (result.missing) missing[result.lang].add(String(source));
    return result.text;
  }

  function translate(lang, source, vars) {
    return tr(lang, source, vars).text;
  }

  function hasTranslation(lang, source) {
    const code = resolveLanguage(lang);
    if (code === 'ru') return true;
    return Object.prototype.hasOwnProperty.call(LOCALES[code] || {}, source);
  }

  function getMissing(lang) {
    const code = normalizeLanguage(lang);
    if (code === 'ru') return [];
    return Array.from(missing[code]);
  }

  function resetMissing() {
    for (const code of Object.keys(missing)) missing[code].clear();
  }

  function whisperLanguage(value) {
    return WHISPER_LANGUAGE[resolveLanguage(value)] || 'russian';
  }

  function pluralWord(code, n, forms) {
    if (code === 'ru') {
      const tail = n % 100;
      if (tail >= 11 && tail <= 14) return forms[2];
      const last = n % 10;
      if (last === 1) return forms[0];
      if (last >= 2 && last <= 4) return forms[1];
      return forms[2];
    }
    if (forms.length === 1) return forms[0];
    return n === 1 ? forms[0] : forms[1];
  }

  function count(n, unit, lang) {
    const code = resolveLanguage(lang);
    const table = PLURAL_UNITS[code] || PLURAL_UNITS.ru;
    const forms = table[unit] || table.record;
    return Number(n) + ' ' + pluralWord(code, Number(n), forms);
  }

  // --- даты ---
  const RU_MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн',
    'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const SHORT_MONTHS = {
    ru: RU_MONTHS_SHORT,
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    zh: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
    es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
    de: ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']
  };

  function formatShortDate(day, monthIndex, lang) {
    const code = resolveLanguage(lang);
    const months = SHORT_MONTHS[code] || SHORT_MONTHS.ru;
    if (code === 'zh') return (monthIndex + 1) + '月' + day + '日';
    return day + ' ' + months[monthIndex];
  }

  // Разбираем дату в формате любого из пяти языков, чтобы при смене языка
  // старые записи (и даты образца) показывались на новом языке.
  function parseShortDate(text) {
    const raw = String(text || '').trim();
    const zh = /^(\d{1,2})月(\d{1,2})日$/.exec(raw);
    if (zh) return { day: Number(zh[2]), month: Number(zh[1]) - 1 };
    for (const code of LANGUAGES) {
      if (code === 'zh') continue;
      const months = SHORT_MONTHS[code];
      for (let i = 0; i < months.length; i += 1) {
        const token = months[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const match = new RegExp('^(\\d{1,2})\\s+' + token + '\\.?$', 'i').exec(raw);
        if (match) return { day: Number(match[1]), month: i };
      }
    }
    return null;
  }

  function localizeDate(text, lang) {
    const parsed = parseShortDate(text);
    if (!parsed) return text;
    return formatShortDate(parsed.day, parsed.month, lang);
  }

  const LONG_MONTHS = {
    ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
      'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
    en: ['January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'],
    zh: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
    es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
      'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
    de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
      'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  };

  function formatLongDate(iso, lang) {
    const code = resolveLanguage(lang);
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso || '');
    const months = LONG_MONTHS[code] || LONG_MONTHS.ru;
    const day = d.getDate();
    const year = d.getFullYear();
    const month = months[d.getMonth()];
    if (code === 'zh') return year + '年' + month + day + '日';
    if (code === 'en') return month + ' ' + day + ', ' + year;
    if (code === 'de') return day + '. ' + month + ' ' + year;
    if (code === 'es') return day + ' de ' + month + ' de ' + year;
    return day + ' ' + month + ' ' + year;
  }

  // --- встроенные питомцы: канонические русские поля из data.js ---
  const BUILTIN_PETS = {
    tim: {
      name: 'Тим',
      species: 'Древесный',
      character: 'Спокойный',
      text: 'Первый питомец. Собирает опыт и задаёт уточняющие вопросы.'
    },
    mira: {
      name: 'Мира',
      species: 'Луговая',
      character: 'Любопытная',
      text: 'Появится, когда опыт перевалит за сотню. Любит расспрашивать о мелочах.'
    },
    klyop: {
      name: 'Клёп',
      species: 'Болотный',
      character: 'Ворчливый',
      text: 'Сначала проверяет, потом делает. Не терпит «примерно» и «как-нибудь».'
    },
    sonya: {
      name: 'Соня',
      species: 'Ночная',
      character: 'Задумчивая',
      text: 'Замечает, что вы откладываете, и спрашивает об этом первой.'
    }
  };

  function petValue(pet, field, lang) {
    if (!pet) return '';
    const value = typeof pet[field] === 'string' ? pet[field] : '';
    if (!value) return '';
    let canonical = null;
    if (!pet.custom && BUILTIN_PETS[pet.id]) {
      canonical = BUILTIN_PETS[pet.id][field] || null;
    } else if (pet.custom && (field === 'species' || field === 'character' || field === 'text')) {
      canonical = value;
    }
    if (canonical && value === canonical) return translate(lang, value);
    return value;
  }

  function petName(data, lang) {
    const pets = data && Array.isArray(data.pets) ? data.pets : [];
    const currentPet = pets.find((pet) => pet && pet.current) || pets[0] || null;
    const value = currentPet ? petValue(currentPet, 'name', lang) : '';
    if (value) return value;
    if (data && data.pet && typeof data.pet.name === 'string' && data.pet.name) {
      const builtin = Object.keys(BUILTIN_PETS).find((id) => BUILTIN_PETS[id].name === data.pet.name);
      return builtin ? translate(lang, data.pet.name) : data.pet.name;
    }
    return translate(lang, 'Питомец');
  }

  // --- образцовые записи, сообщения и подсказки из data.js ---
  const SEED_RECORDS = {
    'skill-check-digits': {
      title: 'Проверка цифр отдельным шагом',
      body: 'Сначала собрать данные, потом отдельно сверить цифры — не смешивать с написанием текста.'
    },
    'knowledge-deadline': {
      title: 'Срок уточняется до старта',
      body: 'Беру задачу только после того, как понятен дедлайн и кто принимает результат.'
    },
    'exp-quarter-report': {
      title: 'Отчёт за квартал сдан на день раньше',
      body: 'Данные собраны заранее, проверка вынесена отдельным этапом. Итог: без правок от руководителя.'
    },
    'mistake-bad-news': {
      title: 'Плохие новости — сразу',
      body: 'Задержал сообщение о срыве сроков на два дня. Вывод: сообщать сразу, с планом исправления.'
    },
    'memory-monday': {
      title: 'Понедельник — день планирования',
      body: 'По понедельникам не назначаю встречи до 12:00: разбираю задачи на неделю.'
    }
  };

  function recordTitle(record, lang) {
    const seed = record && SEED_RECORDS[record.id];
    return seed && record.title === seed.title
      ? translate(lang, seed.title) : (record && record.title) || '';
  }

  function recordBody(record, lang) {
    const seed = record && SEED_RECORDS[record.id];
    return seed && record.body === seed.body
      ? translate(lang, seed.body) : (record && record.body) || '';
  }

  const SEED_MESSAGES = new Set([
    'Вы говорили, что отчёт по кварталу сдали на день раньше. Что помогло успеть?',
    'Заранее собрал данные, а не в последний день. И вынес проверку цифр отдельным шагом, чтобы не смешивать с текстом.',
    'Записал: «проверка цифр — отдельный шаг, не вместе с текстом». Это правило или разовая находка?',
    'И ещё: вы дважды упоминали сроки. Это привычка проверять или тревога?'
  ]);

  function messageText(text, lang) {
    return SEED_MESSAGES.has(text) ? translate(lang, text) : text;
  }

  const SEED_CHIPS = new Set([
    'Рассказать про работу',
    'Показать ошибку',
    'Что ты обо мне знаешь?'
  ]);

  function chipText(text, lang) {
    return SEED_CHIPS.has(text) ? translate(lang, text) : text;
  }

  const SECTION_SOURCES = new Set(['Все', 'Память', 'Знания', 'Опыт', 'Навык', 'Ошибка']);
  function sectionLabel(name, lang) {
    return SECTION_SOURCES.has(name) ? translate(lang, name) : name;
  }

  const SOURCE_SOURCES = new Set(['из разговора', 'добавлено вручную']);
  function sourceLabel(source, lang) {
    return SOURCE_SOURCES.has(source) ? translate(lang, source) : source;
  }

  const SETTING_SOURCES = {
    export: 'Разрешить экспорт капсулы',
    history: 'Хранить историю разговоров',
    desktop: 'Питомец ходит по рабочему столу',
    notices: 'Показывать уведомления-вопросы'
  };

  function settingName(setting, lang) {
    if (!setting) return '';
    const source = SETTING_SOURCES[setting.key] || setting.name || '';
    return source ? translate(lang, source) : '';
  }

  const CAPSULE_NAMES = {
    memory: 'Память',
    knowledge: 'Знания',
    experience: 'Опыт',
    skills: 'Навыки',
    mistakes: 'Ошибки',
    files: 'Документы и фото'
  };

  function capsuleSectionName(section, lang) {
    if (!section) return '';
    const source = CAPSULE_NAMES[section.key] || section.name || '';
    return source ? translate(lang, source) : '';
  }

  function capsuleUnit(section) {
    return section && section.unit === 'файл' ? 'file' : 'record';
  }

  // Копия записи для поиска и показа: поля переведены, исходник не меняется.
  function localizedRecord(record, lang) {
    if (!record) return record;
    return Object.assign({}, record, {
      title: recordTitle(record, lang),
      body: recordBody(record, lang),
      section: sectionLabel(record.section, lang),
      date: localizeDate(record.date, lang),
      source: sourceLabel(record.source, lang)
    });
  }

  // --- статичная разметка: data-i18n / data-i18n-html / атрибуты ---
  function applyI18n(root) {
    if (typeof document === 'undefined') return;
    const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
    for (const node of scope.querySelectorAll('[data-i18n]')) {
      node.textContent = t(node.getAttribute('data-i18n'));
    }
    for (const node of scope.querySelectorAll('[data-i18n-html]')) {
      node.innerHTML = t(node.getAttribute('data-i18n-html'));
    }
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      for (const node of scope.querySelectorAll('[data-i18n-' + attr + ']')) {
        node.setAttribute(attr, t(node.getAttribute('data-i18n-' + attr)));
      }
    }
    if (document.documentElement) document.documentElement.lang = HTML_LANG[current] || 'ru';
  }

  return {
    LANGUAGES: LANGUAGES,
    LANGUAGE_NAMES: LANGUAGE_NAMES,
    HTML_LANG: HTML_LANG,
    normalizeLanguage: normalizeLanguage,
    setLanguage: setLanguage,
    getLanguage: getLanguage,
    t: t,
    translate: translate,
    hasTranslation: hasTranslation,
    getMissing: getMissing,
    resetMissing: resetMissing,
    whisperLanguage: whisperLanguage,
    locale: function () { return current; },
    shortMonths: function (lang) {
      return (SHORT_MONTHS[resolveLanguage(lang)] || SHORT_MONTHS.ru).slice();
    },
    formatShortDate: formatShortDate,
    formatLongDate: formatLongDate,
    localizeDate: localizeDate,
    parseShortDate: parseShortDate,
    count: count,
    settingName: settingName,
    capsuleSectionName: capsuleSectionName,
    capsuleUnit: capsuleUnit,
    localizedRecord: localizedRecord,
    petValue: petValue,
    petName: petName,
    recordTitle: recordTitle,
    recordBody: recordBody,
    messageText: messageText,
    chipText: chipText,
    sectionLabel: sectionLabel,
    sourceLabel: sourceLabel,
    applyI18n: applyI18n
  };
});
