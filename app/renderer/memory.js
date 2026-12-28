// Поиск по записям — «память» питомца без модели.
//
// Что умеет: находить записи по словам из вопроса, по разделу (тегу)
// и по дате. Русские слова склоняются, поэтому сравниваем не целиком,
// а по первым четырём буквам: «сроки», «сроков» и «срок» — одно и то же.
// Для других языков интерфейса слова тоже делятся по буквам и цифрам,
// а иероглифы ищутся посимвольно: пробелов между словами в китайском нет.
//
// Никакого понимания смысла здесь нет и быть не может: это поиск по словам.

const STOPWORDS = new Set([
  'что', 'как', 'это', 'мне', 'меня', 'тебя', 'тебе', 'ты', 'вы', 'вас',
  'вам', 'я', 'мы', 'он', 'она', 'они', 'но', 'или', 'для', 'про', 'обо',
  'об', 'из', 'на', 'по', 'со', 'не', 'ни', 'же', 'бы', 'ли', 'уже', 'ещё',
  'еще', 'там', 'тут', 'вот', 'всё', 'все', 'был', 'была', 'было', 'были',
  'есть', 'быть', 'может', 'можно', 'надо', 'очень', 'этот', 'эта', 'эти',
  // English
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how', 'why',
  'when', 'who', 'are', 'was', 'were', 'you', 'your', 'have', 'has', 'had',
  'not', 'but', 'about', 'into', 'can', 'could', 'would', 'should', 'did',
  // Español
  'que', 'como', 'para', 'con', 'por', 'una', 'uno', 'unos', 'unas', 'los',
  'las', 'del', 'al', 'es', 'son', 'fue', 'era', 'mi', 'mis', 'tu', 'tus',
  'su', 'sus', 'pero', 'más', 'mas', 'muy', 'cuando', 'donde', 'sobre',
  // Deutsch
  'der', 'die', 'das', 'und', 'oder', 'mit', 'für', 'fur', 'von', 'auf',
  'ein', 'eine', 'einen', 'einem', 'einer', 'ist', 'sind', 'war', 'waren',
  'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'nicht', 'aber', 'auch',
  'wie', 'was', 'wer', 'wo', 'wann', 'dass', 'noch', 'schon', 'sehr',
  // 中文: служебные и частые иероглифы, без которых поиск был бы шумным
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '们', '和', '与',
  '就', '都', '也', '不', '吗', '呢', '啊', '呀', '把', '被', '给', '对',
  '从', '到', '这', '那', '个', '有', '会', '能', '要', '去', '来', '过',
  '着', '得', '地', '很', '还', '又', '里', '中', '上', '下', '一', '二'
]);

const MONTH_SETS = [
  ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'],
  ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
  ['jan', 'feb', 'mär', 'mar', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez']
];

// Слова длиной 1–2 буквы и служебные отбрасываем: они есть в любом тексте.
function tokenize(text) {
  const chunks = String(text).toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (const chunk of chunks) {
    if (/^[\p{Script=Han}]+$/u.test(chunk)) {
      for (const char of chunk) {
        if (!STOPWORDS.has(char)) out.push(char);
      }
      continue;
    }
    if (STOPWORDS.has(chunk)) continue;
    if (/^\d+$/.test(chunk)) {
      if (chunk.length >= 2) out.push(chunk);
      continue;
    }
    if (chunk.length > 2) out.push(chunk);
  }
  return out;
}

// Общая часть слова: первые четыре буквы. Короче — всё слово целиком.
function stem(word) {
  return word.slice(0, 4);
}

function hasStem(haystack, word) {
  const text = String(haystack).toLowerCase();
  return text.indexOf(stem(word)) !== -1;
}

// Сколько «весит» запись для этого слова.
function scoreWord(record, word) {
  let score = 0;
  if (hasStem(record.title, word)) score += 3;
  if (hasStem(record.section, word)) score += 2;
  if (hasStem(record.body, word)) score += 1;
  return score;
}

// Дата в записи выглядит как «14 ноя», «14 Nov» или «11月14日».
// Совпадением считаем день или начало названия месяца на любом языке.
function scoreDate(record, word) {
  const date = String(record.date).toLowerCase();
  if (date.indexOf(word) !== -1) return 2;

  for (const months of MONTH_SETS) {
    for (const month of months) {
      if (word.indexOf(month) === 0 && date.indexOf(month) !== -1) return 2;
    }
  }
  return 0;
}

// Главная функция: на вход записи и строка вопроса, на выход — найденное
// по убыванию совпадения. Пустой вопрос — вернуть всё.
function search(records, query) {
  const words = tokenize(query);
  if (!words.length) return records.slice();

  const scored = [];
  for (const record of records) {
    let score = 0;
    for (const word of words) {
      score += scoreWord(record, word);
      score += scoreDate(record, word);
    }
    if (score > 0) scored.push({ record, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.record);
}

// Слова, которые реально участвовали в поиске — их показываем в карточке,
// чтобы было видно, по чему искали.
function usedWords(query) {
  return tokenize(query);
}

const MEMORY = { search, usedWords };

// Главный процесс берёт этот же поиск для контекста модели (см. ai.js).
if (typeof module !== 'undefined' && module.exports) module.exports = MEMORY;
