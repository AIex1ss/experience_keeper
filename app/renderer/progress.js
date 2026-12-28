// Оценка опыта и рост питомца — по правилам, без модели.
//
// У каждой записи четыре оси, по 0–3:
//   новизна        — сколько слов в ней не встречается в других записях;
//   конкретность   — есть ли числа и достаточная длина;
//   проверяемость  — есть ли дата, источник, числа;
//   применимость   — есть ли действия: «сначала», «проверить», «сообщать».
//
// Вес записи = сумма осей (0–12). Опыт питомца = сумма весов всех записей.
// Это грубая оценка по формальным признакам: она не понимает смысл,
// а считает то, что можно посчитать. На этапе 9 ту же роль займёт модель,
// а правила останутся запасным вариантом.

const STAGES = [
  { name: 'Детёныш', from: 0 },
  { name: 'Подросток', from: 60 },
  { name: 'Взрослый', from: 150 }
];

const ACTION_WORDS = [
  // Русские слова — как раньше, дальше слова других языков интерфейса:
  'сначала', 'потом', 'затем', 'делать', 'сообщать', 'проверять', 'проверк',
  'вынести', 'вынес', 'беру', 'брать', 'не смешивать', 'правило', 'вывод',
  'отдельным', 'отдельно', 'сразу',
  // English
  'first', 'then', 'afterwards', 'do', 'report', 'tell', 'check', 'verify',
  'separate', 'rule', 'conclusion', 'immediately', 'right away', 'before',
  // Español
  'primero', 'luego', 'después', 'hacer', 'avisar', 'informar', 'comprobar',
  'revisar', 'separado', 'por separado', 'regla', 'conclusión', 'inmediatamente',
  // Deutsch
  'zuerst', 'dann', 'danach', 'machen', 'melden', 'berichten', 'prüfen',
  'überprüfen', 'getrennt', 'regel', 'schlussfolgerung', 'sofort',
  // 中文
  '先', '然后', '再', '做', '告知', '报告', '检查', '核对', '分开', '单独',
  '规则', '结论', '立即', '马上'
];

function wordsOf(text) {
  const value = String(text).toLowerCase();
  const out = [];
  const chunks = value.match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu) || [];
  for (const chunk of chunks) {
    if (/^[\p{Script=Han}]+$/u.test(chunk)) {
      // В китайском нет пробелов между словами: для оценки берём каждый иероглиф.
      for (const char of chunk) out.push(char);
    } else if (chunk.length > 2) {
      out.push(chunk);
    }
  }
  return out;
}

// Сколько осей набирает одна запись в сравнении с остальными.
function scoreRecord(record, all) {
  const others = all.filter((r) => r !== record);
  const otherWords = new Set();
  for (const r of others) {
    for (const word of wordsOf(r.title + ' ' + r.body)) otherWords.add(word);
  }

  const ownWords = wordsOf(record.title + ' ' + record.body);
  let fresh = 0;
  for (const word of ownWords) {
    if (!otherWords.has(word)) fresh += 1;
  }
  const share = ownWords.length ? fresh / ownWords.length : 0;
  const novelty = share > 0.7 ? 3 : share > 0.5 ? 2 : share > 0.3 ? 1 : 0;

  const text = record.title + ' ' + record.body;
  const digits = (text.match(/\d/g) || []).length;
  const concreteness = Math.min(3,
    (digits >= 2 ? 2 : digits === 1 ? 1 : 0) + (text.length > 70 ? 1 : 0));

  const verifiability = Math.min(3,
    (record.date ? 1 : 0) + (record.source ? 1 : 0) + (digits ? 1 : 0));

  const lower = text.toLowerCase();
  const actions = ACTION_WORDS.filter((word) => lower.indexOf(word) !== -1).length;
  const applicability = Math.min(3,
    (actions >= 2 ? 2 : actions === 1 ? 1 : 0) + (text.length > 70 ? 1 : 0));

  return {
    novelty,
    concreteness,
    verifiability,
    applicability,
    total: novelty + concreteness + verifiability + applicability
  };
}

function scoreAll(records) {
  return records.map((record) => ({ record, score: scoreRecord(record, records) }));
}

function totalXp(records) {
  return scoreAll(records).reduce((sum, item) => sum + item.score.total, 0);
}

// Текущая стадия и сколько осталось до следующей.
function stageFor(xp) {
  let index = 0;
  for (let i = 0; i < STAGES.length; i++) {
    if (xp >= STAGES[i].from) index = i;
  }

  const current = STAGES[index];
  const next = STAGES[index + 1] || null;

  return {
    index,
    name: current.name,
    from: current.from,
    nextName: next ? next.name : null,
    nextFrom: next ? next.from : null,
    total: STAGES.length
  };
}

// Средние значения по осям в процентах — для полосок на экране питомца.
function averages(records) {
  if (!records.length) {
    return [
      { name: 'Новизна', value: 0 },
      { name: 'Конкретность', value: 0 },
      { name: 'Проверяемость', value: 0 },
      { name: 'Применимость', value: 0 }
    ];
  }

  const scores = scoreAll(records).map((item) => item.score);
  const avg = (key) => scores.reduce((sum, s) => sum + s[key], 0) / scores.length;

  return [
    { name: 'Новизна', value: Math.round(avg('novelty') / 3 * 100) },
    { name: 'Конкретность', value: Math.round(avg('concreteness') / 3 * 100) },
    { name: 'Проверяемость', value: Math.round(avg('verifiability') / 3 * 100) },
    { name: 'Применимость', value: Math.round(avg('applicability') / 3 * 100) }
  ];
}

// Самые «тяжёлые» записи: что дало питомцу больше всего опыта.
function topRecords(records, limit) {
  return scoreAll(records)
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, limit);
}

const PROGRESS = { STAGES, scoreAll, totalXp, stageFor, averages, topRecords };
