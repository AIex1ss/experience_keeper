// Данные по умолчанию — то, с чем приложение стартует в первый раз.
// Дальше всё живёт в файле на диске (см. store.js), а этот файл остаётся
// образцом: из него берутся записи, если файла данных ещё нет.

const DEFAULT_DATA = {
  // Оформление: 'light' или 'dark'. Меняется в «Настройках».
  theme: 'light',

  // Питомец. Опыт, стадия и качество не хранятся: они считаются
  // из записей по правилам (см. progress.js).
  pet: {
    name: 'Тим',
    day: 12
  },

  // Коллекция: текущий питомец и те, кто может появиться позже.
  pets: [
    {
      id: 'tim',
      name: 'Тим',
      species: 'Древесный',
      character: 'Спокойный',
      text: 'Первый питомец. Собирает опыт и задаёт уточняющие вопросы.',
      colorTop: '#A6DCBB',
      colorBottom: '#5DA57C',
      current: true,
      unlocked: true
    },
    {
      id: 'mira',
      name: 'Мира',
      species: 'Луговая',
      character: 'Любопытная',
      text: 'Появится, когда опыт перевалит за сотню. Любит расспрашивать о мелочах.',
      colorTop: '#BFE0F2',
      colorBottom: '#5E93B8',
      unlocked: false
    },
    {
      id: 'klyop',
      name: 'Клёп',
      species: 'Болотный',
      character: 'Ворчливый',
      text: 'Сначала проверяет, потом делает. Не терпит «примерно» и «как-нибудь».',
      colorTop: '#D8E7A8',
      colorBottom: '#8A9E4A',
      unlocked: false
    },
    {
      id: 'sonya',
      name: 'Соня',
      species: 'Ночная',
      character: 'Задумчивая',
      text: 'Замечает, что вы откладываете, и спрашивает об этом первой.',
      colorTop: '#D6C6EC',
      colorBottom: '#7C63A6',
      unlocked: false
    }
  ],

  messages: [
    { from: 'pet', text: 'Вы говорили, что отчёт по кварталу сдали на день раньше. Что помогло успеть?', time: '14:02' },
    { from: 'user', text: 'Заранее собрал данные, а не в последний день. И вынес проверку цифр отдельным шагом, чтобы не смешивать с текстом.', time: '14:04' },
    { from: 'pet', text: 'Записал: «проверка цифр — отдельный шаг, не вместе с текстом». Это правило или разовая находка?', time: '14:04' },
    { from: 'pet', text: 'И ещё: вы дважды упоминали сроки. Это привычка проверять или тревога?', time: '14:05' }
  ],

  chips: ['Рассказать про работу', 'Показать ошибку', 'Что ты обо мне знаешь?'],

  records: [
    {
      id: 'skill-check-digits',
      section: 'Навык',
      title: 'Проверка цифр отдельным шагом',
      body: 'Сначала собрать данные, потом отдельно сверить цифры — не смешивать с написанием текста.',
      date: '14 ноя',
      source: 'из разговора',
      shareable: true
    },
    {
      id: 'knowledge-deadline',
      section: 'Знания',
      title: 'Срок уточняется до старта',
      body: 'Беру задачу только после того, как понятен дедлайн и кто принимает результат.',
      date: '12 ноя',
      source: 'из разговора',
      shareable: true
    },
    {
      id: 'exp-quarter-report',
      section: 'Опыт',
      title: 'Отчёт за квартал сдан на день раньше',
      body: 'Данные собраны заранее, проверка вынесена отдельным этапом. Итог: без правок от руководителя.',
      date: '10 ноя',
      source: 'из разговора',
      shareable: false
    },
    {
      id: 'mistake-bad-news',
      section: 'Ошибка',
      title: 'Плохие новости — сразу',
      body: 'Задержал сообщение о срыве сроков на два дня. Вывод: сообщать сразу, с планом исправления.',
      date: '8 ноя',
      source: 'из разговора',
      shareable: false
    },
    {
      id: 'memory-monday',
      section: 'Память',
      title: 'Понедельник — день планирования',
      body: 'По понедельникам не назначаю встречи до 12:00: разбираю задачи на неделю.',
      date: '4 ноя',
      source: 'из разговора',
      shareable: false
    }
  ],

  // Разделы капсулы: какие есть, какой раздел записей они берут и включать
  // ли по умолчанию. Количество не хранится — считается по записям.
  capsule: [
    { key: 'memory', name: 'Память', section: 'Память', unit: 'запись', enabled: true },
    { key: 'knowledge', name: 'Знания', section: 'Знания', unit: 'запись', enabled: true },
    { key: 'experience', name: 'Опыт', section: 'Опыт', unit: 'запись', enabled: true },
    { key: 'skills', name: 'Навыки', section: 'Навык', unit: 'запись', enabled: true },
    { key: 'mistakes', name: 'Ошибки', section: 'Ошибка', unit: 'запись', enabled: false },
    { key: 'files', name: 'Документы и фото', section: null, unit: 'файл', enabled: false }
  ],

  // Нейросеть. В файле данных только несекретные настройки; ключ лежит
  // отдельно в зашифрованном виде (ai-key.bin, см. secret.js).
  ai: {
    mode: 'openrouter',
    baseUrl: '',
    model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free'
  },

  settings: [
    { key: 'export', name: 'Разрешить экспорт капсулы', enabled: true },
    { key: 'history', name: 'Хранить историю разговоров', enabled: true },
    { key: 'desktop', name: 'Питомец ходит по рабочему столу', enabled: true },
    { key: 'notices', name: 'Показывать уведомления-вопросы', enabled: true }
  ]
};
