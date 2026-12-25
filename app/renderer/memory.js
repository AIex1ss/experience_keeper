// Поиск по записям — «память» питомца без модели.
//
// Что умеет: находить записи по словам из вопроса, по разделу (тегу)
// и по дате. Русские слова склоняются, поэтому сравниваем не целиком,
// а по первым четырём буквам: «сроки», «сроков» и «срок» — одно и то же.
//
// Никакого понимания смысла здесь нет и быть не может: это поиск по словам.
// На этапе 9 перед моделью появится тот же список найденного — она уже
// прочитает его и ответит своими словами.

const STOPWORDS = [
  'что', 'как', 'это', 'мне', 'меня', 'тебя', 'тебе', 'ты', 'вы', 'вас',
  'вам', 'я', 'мы', 'он', 'она', 'они', 'но', 'или', 'для', 'про', 'обо',
  'об', 'из', 'на', 'по', 'со', 'не', 'ни', 'же', 'бы', 'ли', 'уже', 'ещё',
  'еще', 'там', 'тут', 'вот', 'всё', 'все', 'был', 'была', 'было', 'были',
  'есть', 'быть', 'может', 'можно', 'надо', 'очень', 'этот', 'эта', 'эти'
];

const MONTHS = [
  'янв', 'фев', 'мар', 'апр', 'май', 'июн',
  'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'
];

// Слова длиной 1–2 буквы и служебные отбрасываем: они есть в любом тексте.
function tokenize(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-zа-яё0-9]+/i)
    .filter((word) => word.length > 2 && STOPWORDS.indexOf(word) === -1);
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

// Дата в записи выглядит как «14 ноя». Совпадением считаем номер дня
// или начало названия месяца.
function scoreDate(record, word) {
  const date = String(record.date).toLowerCase();
  if (date.indexOf(word) !== -1) return 2;

  for (const month of MONTHS) {
    if (word.indexOf(month) === 0 && date.indexOf(month) !== -1) return 2;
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
