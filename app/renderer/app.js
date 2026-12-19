// Отрисовка экранов и связь с хранилищем.
//
// Порядок работы:
//   1. при запуске просим у main данные с диска;
//   2. нет файла — берём образец из data.js и сразу сохраняем его;
//   3. любое изменение (галочка, переключатель, сообщение) уходит на диск
//      с небольшой задержкой, чтобы не писать файл на каждый клик.

let DATA = DEFAULT_DATA;
let saveTimer = null;

// --- помощники ---
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Русское склонение: 1 запись, 2 записи, 5 записей.
function plural(n, forms) {
  const tail = n % 100;
  if (tail >= 11 && tail <= 14) return forms[2];
  const last = n % 10;
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

function countText(n, forms) {
  return n + ' ' + plural(n, forms);
}

// Запись на диск с задержкой: 400 мс после последнего изменения.
function saveSoon() {
  if (!window.keeper) return; // в браузере без Electron сохранять некуда
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    window.keeper.save(DATA).catch((err) => {
      console.error('SAVE FAILED', err);
    });
  }, 400);
}

// Срочно дописать отложенное сохранение — перед тем как перечитать файл.
async function flushSave() {
  if (!window.keeper || !saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    await window.keeper.save(DATA);
  } catch (err) {
    console.error('SAVE FAILED', err);
  }
}

/* ================= боковое меню ================= */

function renderSidebar() {
  const xp = PROGRESS.totalXp(DATA.records);
  const stage = PROGRESS.stageFor(xp);

  document.getElementById('side-name').textContent = DATA.pet.name;
  document.getElementById('side-status').textContent = stage.name + ' · опыт ' + xp;
}

function wireNav() {
  const navItems = document.querySelectorAll('.nav-item');
  for (const item of navItems) {
    item.addEventListener('click', () => {
      const name = item.dataset.screen;

      for (const other of navItems) other.classList.remove('active');
      item.classList.add('active');

      for (const screen of document.querySelectorAll('.screen')) {
        screen.classList.remove('active');
      }
      document.getElementById('screen-' + name).classList.add('active');
    });
  }
}

/* ================= питомец ================= */

// Рисунок питомца: одна и та же форма, разные цвета — для коллекции.
// id градиента уникальный, иначе карточки перекрасят друг друга.
let svgSeq = 0;

function petSvg(top, bottom, size) {
  svgSeq += 1;
  const id = 'petgrad' + svgSeq;

  return '<svg viewBox="0 0 200 200" width="' + size + '" height="' + size +
    '" role="img" aria-label="Питомец">' +
    '<defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="' + top + '"/>' +
    '<stop offset="1" stop-color="' + bottom + '"/>' +
    '</linearGradient></defs>' +
    '<ellipse cx="100" cy="184" rx="54" ry="7" fill="#000" opacity=".07"/>' +
    '<path d="M100 26c34 0 58 27 58 60 0 38-26 66-58 66s-58-28-58-66c0-33 24-60 58-60z" fill="url(#' + id + ')"/>' +
    '<ellipse cx="100" cy="140" rx="34" ry="24" fill="#DFF3E6" opacity=".55"/>' +
    '<ellipse cx="78" cy="92" rx="10" ry="12" fill="#20302A"/>' +
    '<ellipse cx="122" cy="92" rx="10" ry="12" fill="#20302A"/>' +
    '<circle cx="81" cy="88" r="3.4" fill="#fff"/><circle cx="125" cy="88" r="3.4" fill="#fff"/>' +
    '<path d="M92 114q8 8 16 0" stroke="#20302A" stroke-width="3" fill="none" stroke-linecap="round"/>' +
    '<ellipse cx="66" cy="110" rx="8" ry="5" fill="#F2A5A5" opacity=".5"/>' +
    '<ellipse cx="134" cy="110" rx="8" ry="5" fill="#F2A5A5" opacity=".5"/>' +
    '<path d="M100 26c0-10 6-16 14-18-2 10-6 15-14 18z" fill="' + bottom + '"/>' +
    '</svg>';
}

function currentPet() {
  return DATA.pets.find((p) => p.current) || DATA.pets[0];
}

function renderPet() {
  const xp = PROGRESS.totalXp(DATA.records);
  const stage = PROGRESS.stageFor(xp);
  const pet = currentPet();

  document.getElementById('pet-day').textContent = 'день ' + DATA.pet.day;
  document.getElementById('pet-name').textContent = DATA.pet.name;
  document.getElementById('pet-stage').textContent =
    stage.name + ' · стадия ' + (stage.index + 1) + ' из ' + stage.total;

  document.getElementById('pet-portrait').innerHTML =
    petSvg(pet.colorTop, pet.colorBottom, 132);

  // Полоска показывает путь внутри текущей стадии, а не от нуля.
  const bar = document.getElementById('pet-bar');
  const labelLeft = document.getElementById('pet-xp');
  const labelRight = document.getElementById('pet-left');

  if (stage.nextFrom === null) {
    bar.style.width = '100%';
    labelLeft.textContent = 'опыт ' + xp;
    labelRight.textContent = 'максимальная стадия';
  } else {
    const width = (xp - stage.from) / (stage.nextFrom - stage.from) * 100;
    bar.style.width = Math.max(2, Math.min(100, Math.round(width))) + '%';
    labelLeft.textContent = 'опыт ' + xp + ' из ' + stage.nextFrom;
    labelRight.textContent = 'до ' + stage.nextName + ' — ' + (stage.nextFrom - xp);
  }

  const quality = document.getElementById('quality');
  quality.innerHTML = '';
  for (const q of PROGRESS.averages(DATA.records)) {
    const row = el('div', 'quality-row');
    row.append(el('span', '', q.name));
    const barBox = el('span', 'bar');
    const fill = el('i');
    fill.style.width = q.value + '%';
    barBox.append(fill);
    row.append(barBox);
    quality.append(row);
  }

  // «Как он вырос»: не выдуманные события, а записи, которые дали больше опыта.
  const growth = document.getElementById('growth');
  growth.innerHTML = '';

  for (const item of PROGRESS.topRecords(DATA.records, 3)) {
    const rec = el('div', 'record');
    const top = el('div', 'record-top');
    top.append(el('span', 'record-title', item.record.title),
      el('span', 'tag', 'вес ' + item.score.total + ' из 12'));
    rec.append(top, el('div', 'record-body',
      item.record.section + ' · ' + item.record.date));
    growth.append(rec);
  }

  if (!DATA.records.length) {
    growth.append(el('div', 'empty', 'Пока нет записей — расти не из чего.'));
  }
}

/* ================= питомцы (коллекция) ================= */

function renderPets() {
  const grid = document.getElementById('pets-grid');
  grid.innerHTML = '';

  const unlocked = DATA.pets.filter((p) => p.unlocked).length;
  document.getElementById('pets-hint').textContent =
    'открыто: ' + unlocked + ' из ' + DATA.pets.length;

  for (const pet of DATA.pets) {
    const card = el('div', 'pet-card');
    if (!pet.unlocked) card.classList.add('locked');

    const art = el('div', 'pet-card-art');
    art.innerHTML = petSvg(pet.colorTop, pet.colorBottom, 96);

    const top = el('div', 'pet-card-top');
    const badge = pet.current
      ? el('span', 'badge badge-now', 'ваш питомец')
      : pet.unlocked
        ? el('span', 'badge', 'открыт')
        : el('span', 'badge badge-locked', 'скоро');
    top.append(el('span', 'pet-card-name', pet.name), badge);

    card.append(art, top,
      el('div', 'pet-card-species', pet.species + ' · ' + pet.character),
      el('div', 'pet-card-text', pet.text));

    grid.append(card);
  }
}

/* ================= разговор ================= */

function addMessage(from, text, time) {
  const scroll = document.getElementById('chat-scroll');
  const msg = el('div', 'msg msg-' + from, text);
  if (time) msg.append(el('span', 'msg-time', time));
  scroll.append(msg);
  scroll.scrollTop = scroll.scrollHeight;
  return msg;
}

function renderChat() {
  const scroll = document.getElementById('chat-scroll');
  scroll.innerHTML = '';
  for (const m of DATA.messages) addMessage(m.from, m.text, m.time);

  const chips = document.getElementById('chips');
  chips.innerHTML = '';
  for (const text of DATA.chips) {
    const chip = el('button', 'chip', text);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      document.getElementById('chat-input').value = text;
      document.getElementById('chat-input').focus();
    });
    chips.append(chip);
  }
}

let noticeShown = false;

// Карточка памяти: показывает записи, найденные по словам из вопроса.
// Это не ответ питомца, а найденное — так и подписано.
function showMemory(query) {
  const words = MEMORY.usedWords(query);
  const results = query ? MEMORY.search(DATA.records, query) : DATA.records;

  const card = el('div', 'memory-card');
  const head = query
    ? 'Память · ' + countText(results.length, ['запись', 'записи', 'записей'])
    : 'Память · всё, что помню';
  card.append(el('div', 'memory-head', head));

  if (!results.length) {
    card.append(el('div', 'memory-empty', 'По этим словам ничего не нашлось.'));
  } else {
    for (const r of results.slice(0, 6)) {
      const item = el('div', 'memory-item');
      const top = el('div', 'memory-top');
      const tag = el('span', 'tag', r.section);
      if (r.section === 'Ошибка') tag.classList.add('tag-amber');
      top.append(el('span', 'memory-title', r.title), tag);
      item.append(top, el('div', 'memory-body', r.body), el('div', 'memory-foot', r.date));
      card.append(item);
    }
    if (results.length > 6) {
      card.append(el('div', 'memory-foot', 'и ещё ' + (results.length - 6)));
    }
  }

  if (words.length) {
    card.append(el('div', 'memory-foot', 'Искал по словам: ' + words.join(', ')));
  }

  const scroll = document.getElementById('chat-scroll');
  scroll.append(card);
  // Прокручиваем к началу карточки: иначе при длинном списке видно только хвост.
  card.scrollIntoView({ block: 'start' });
}

function wireChat() {
  document.getElementById('memory-all').addEventListener('click', () => showMemory(''));

  document.getElementById('chat-send').addEventListener('click', () => {
    const input = document.getElementById('chat-input');
    const text = input.value.trim();
    if (!text) return;

    const now = new Date();
    const time = String(now.getHours()).padStart(2, '0') + ':' +
                 String(now.getMinutes()).padStart(2, '0');

    addMessage('user', text, time);
    input.value = '';

    DATA.messages.push({ from: 'user', text: text, time: time });
    saveSoon();

    // Пока модели нет, показываем найденное по словам.
    showMemory(text);

    // Честная заглушка: отвечать пока нечем, модель подключается на этапе 9.
    if (!noticeShown) {
      document.getElementById('chat-scroll').append(el('div', 'msg msg-note',
        'Ответов пока нет: питомец научится отвечать на этапе 9, когда подключим модель.'));
      noticeShown = true;
    }
  });
}

/* ================= знания ================= */

const SECTIONS = ['Все', 'Память', 'Знания', 'Опыт', 'Навык', 'Ошибка'];
// Разделы, которые можно выбрать у самой записи (без «Все»).
const RECORD_SECTIONS = SECTIONS.slice(1);

let activeSection = 'Все';
let searchText = '';
let editingId = null; // запись, открытая в форме правки
let adding = false;   // открыта форма новой записи

const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн',
  'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function todayLabel() {
  const now = new Date();
  return now.getDate() + ' ' + MONTHS_SHORT[now.getMonth()];
}

let idSeq = 0;

function makeId() {
  // Счётчик защищает от двух записей в одну миллисекунду.
  idSeq += 1;
  return 'rec-' + Date.now().toString(36) + '-' + idSeq;
}

// Любое изменение записей: сохранить, обновить счётчики, опыт питомца, капсулу.
// Опыт и стадия считаются из записей, поэтому после правки или удаления
// они меняются сами — принудительно пересчитывать не нужно.
function afterChange(redraw) {
  saveSoon();
  renderKnowledgeHead();
  renderSidebar();
  renderPet();
  renderCapsule();
  if (redraw !== false) renderRecords();
}

// Форма для правки и для новой записи: одна и та же.
function recordForm(record, onSave, onCancel) {
  const form = el('div', 'record-form');

  const title = document.createElement('input');
  title.className = 'form-input';
  title.placeholder = 'Заголовок';
  title.value = record.title;

  const section = document.createElement('select');
  section.className = 'form-input';
  // Незнакомый раздел из старого файла показываем как есть, а не подменяем
  // молча первым пунктом списка.
  const names = RECORD_SECTIONS.slice();
  if (record.section && names.indexOf(record.section) === -1) names.push(record.section);

  for (const name of names) {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    if (name === record.section) option.selected = true;
    section.append(option);
  }

  const body = document.createElement('textarea');
  body.className = 'form-input form-body';
  body.placeholder = 'Что запомнить';
  body.value = record.body;

  const error = el('div', 'form-error', '');

  const actions = el('div', 'form-actions');
  const save = el('button', 'btn btn-primary btn-small', 'Сохранить');
  const cancel = el('button', 'btn btn-small', 'Отмена');
  save.type = 'button';
  cancel.type = 'button';

  const submit = () => {
    const newTitle = title.value.trim();
    const newBody = body.value.trim();
    // Пустая запись бесполезна: она ничего не помнит и не даёт опыта.
    if (!newTitle || !newBody) {
      error.textContent = 'Нужны и заголовок, и текст.';
      return;
    }
    onSave({ title: newTitle, body: newBody, section: section.value });
  };

  save.addEventListener('click', submit);
  cancel.addEventListener('click', onCancel);
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') onCancel();
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit();
  });

  actions.append(save, cancel);
  form.append(title, section, body, error, actions);
  return form;
}

// Видна ли запись при текущем поиске и фильтре.
function recordIsVisible(record) {
  if (activeSection !== 'Все' && record.section !== activeSection) return false;
  if (!searchText) return true;
  return MEMORY.search([record], searchText).length > 0;
}

// После сохранения запись может оказаться за пределами фильтра или поиска.
// Тогда честно говорим, что она сохранена, а не оставляем человека гадать.
function noteIfHidden(record) {
  const note = document.getElementById('records-note');
  note.textContent = recordIsVisible(record)
    ? ''
    : 'Сохранено: «' + record.title + '» — сейчас не видно: мешает поиск или фильтр.';
}

// Форма живёт отдельно от списка. Поиск и фильтр перерисовывают только
// карточки, поэтому набранный в форме текст не пропадает.
function renderEditor() {
  const box = document.getElementById('record-editor');
  box.innerHTML = '';

  let record = null;
  let mode = null;

  if (adding) {
    mode = 'new';
    record = {
      title: '',
      body: '',
      section: activeSection === 'Все' ? 'Опыт' : activeSection
    };
  } else if (editingId) {
    record = DATA.records.find((r) => r.id === editingId) || null;
    mode = record ? 'edit' : null;
    if (!record) editingId = null; // запись удалили, пока форма была открыта
  }

  if (!record) {
    renderRecords(); // форма закрылась — вернуть карточку в список
    return;
  }

  const close = () => {
    adding = false;
    editingId = null;
    renderEditor();
  };

  const onSave = (values) => {
    if (mode === 'new') {
      const created = {
        id: makeId(),
        section: values.section,
        title: values.title,
        body: values.body,
        date: todayLabel(),
        source: 'добавлено вручную',
        shareable: false
      };
      DATA.records.unshift(created);
      close();
      afterChange();
      noteIfHidden(created);
      return;
    }

    // Запись ищем в текущих DATA: пока форма была открыта, файл мог
    // перечитаться (питомец дописал сообщение), и прежний объект уже не в DATA.
    const target = DATA.records.find((r) => r.id === editingId) || record;
    target.title = values.title;
    target.body = values.body;
    target.section = values.section;
    close();
    afterChange();
    noteIfHidden(target);
  };

  const card = el('div', 'record editing');
  card.append(recordForm(record, onSave, close));
  box.append(card);
  renderRecords(); // открытая в форме запись из списка убирается

  // Курсор в заголовок — только при открытии формы, а не при каждой отрисовке.
  const firstInput = card.querySelector('input');
  if (firstInput) firstInput.focus();
}

// Одна запись в обычном виде: заголовок, текст, дата, «делиться», правка, удаление.
function recordCard(r) {
  const rec = el('div', 'record');

  const top = el('div', 'record-top');
  const tag = el('span', 'tag', r.section);
  if (r.section === 'Ошибка') tag.classList.add('tag-amber');
  top.append(el('span', 'record-title', r.title), tag);

  const foot = el('div', 'record-foot');
  foot.append(el('span', '', r.date + ' · ' + r.source));

  const actions = el('div', 'record-actions');

  const label = el('label', 'share');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = r.shareable;
  box.addEventListener('change', () => {
    r.shareable = box.checked;
    afterChange(false); // список не перерисовываем: галочку только что нажали
  });
  label.append(box, document.createTextNode(' делиться'));

  const edit = el('button', 'link-btn', 'Изменить');
  edit.type = 'button';
  edit.addEventListener('click', () => {
    editingId = r.id;
    adding = false;
    renderEditor();
  });

  // Удаление в два клика: первый спрашивает, второй удаляет.
  // Через четыре секунды кнопка возвращается в исходное состояние.
  const remove = el('button', 'link-btn link-danger', 'Удалить');
  remove.type = 'button';
  let armed = false;
  let timer = null;

  const disarm = () => {
    armed = false;
    remove.textContent = 'Удалить';
    remove.classList.remove('armed');
  };

  remove.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      remove.textContent = 'Точно удалить?';
      remove.classList.add('armed');
      clearTimeout(timer);
      timer = setTimeout(disarm, 4000);
      return;
    }
    clearTimeout(timer);
    const index = DATA.records.indexOf(r);
    if (index !== -1) DATA.records.splice(index, 1);
    // Удалили ту самую запись, что открыта в форме, — форму закрываем.
    if (editingId === r.id) {
      editingId = null;
      renderEditor();
    }
    afterChange();
  });

  actions.append(label, edit, remove);
  foot.append(actions);

  rec.append(top, el('div', 'record-body', r.body), foot);
  return rec;
}

function renderFilters() {
  const filters = document.getElementById('filters');
  filters.innerHTML = '';

  for (const section of SECTIONS) {
    const chip = el('button', 'filter', section);
    chip.type = 'button';
    if (section === activeSection) chip.classList.add('active');
    chip.addEventListener('click', () => {
      activeSection = section;
      renderFilters();
      renderRecords();
    });
    filters.append(chip);
  }
}

function renderRecords() {
  const list = document.getElementById('records');
  list.innerHTML = '';
  // Надпись «сохранено, но не видно» относится к прошлому действию.
  document.getElementById('records-note').textContent = '';

  const inSection = (r) => activeSection === 'Все' || r.section === activeSection;
  const found = (searchText ? MEMORY.search(DATA.records, searchText) : DATA.records)
    .filter(inSection);

  // Запись, открытая в форме, в списке не показывается: иначе она видна дважды.
  const cards = found.filter((r) => r.id !== editingId);
  for (const r of cards) list.append(recordCard(r));

  if (!cards.length && !editingId) {
    const untouched = !searchText && activeSection === 'Все';
    list.append(el('div', 'empty', untouched
      ? 'Записей пока нет. Нажмите «Новая запись».'
      : 'Ничего не найдено.'));
  }
}

function renderKnowledgeHead() {
  const shareableCount = DATA.records.filter((r) => r.shareable === true).length;
  document.getElementById('knowledge-count').textContent =
    countText(DATA.records.length, ['запись', 'записи', 'записей']) +
    ' · ' + countText(shareableCount, ['доступна', 'доступны', 'доступно']) + ' для капсулы';
}

function wireKnowledge() {
  document.getElementById('search').addEventListener('input', (event) => {
    searchText = event.target.value.trim().toLowerCase();
    renderRecords();
  });

  document.getElementById('add-record').addEventListener('click', () => {
    adding = true;
    editingId = null;
    renderEditor();
  });
}

/* ================= капсула ================= */

// В капсулу идёт только отмеченное «делиться» и только из включённых разделов.
// Считаем по факту: удалил запись или снял галочку — счётчик уменьшился.
function capsuleCount(section) {
  if (!section.section) return 0;
  return DATA.records.filter(
    (r) => r.section === section.section && r.shareable === true
  ).length;
}

function capsuleChosen() {
  let chosen = 0;
  for (const section of DATA.capsule) {
    if (section.enabled) chosen += capsuleCount(section);
  }
  return chosen;
}

function updateCapsuleSummary() {
  const chosen = capsuleChosen();
  const total = DATA.records.filter((r) => r.shareable === true).length;
  const summary = document.getElementById('capsule-summary');
  const save = document.getElementById('capsule-save');

  if (chosen === 0) {
    summary.innerHTML = total === 0
      ? 'Пока нечего выгружать: ни одна запись не отмечена «делиться».'
      : 'Отмеченные записи есть, но их разделы выключены.';
    save.disabled = true;
    return;
  }

  summary.innerHTML =
    'В капсулу войдёт <b>' + chosen + '</b> из ' +
    countText(total, ['отмеченной', 'отмеченных', 'отмеченных']) +
    '. Выжимка <b>digest.md</b> собирается всегда.';
  save.disabled = false;
}

function renderCapsule() {
  const rows = document.getElementById('capsule-rows');
  rows.innerHTML = '';

  for (const section of DATA.capsule) {
    const row = el('div', 'cap-row');

    const name = el('span', 'cap-name', section.name);
    const forms = section.unit === 'файл'
      ? ['файл', 'файла', 'файлов']
      : ['запись', 'записи', 'записей'];
    name.append(el('span', 'cap-count', countText(capsuleCount(section), forms)));

    const label = el('label', 'switch');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = section.enabled;
    box.addEventListener('change', () => {
      section.enabled = box.checked;
      updateCapsuleSummary();
      saveSoon();
    });
    label.append(box, el('span'));

    row.append(name, label);
    rows.append(row);
  }

  updateCapsuleSummary();
}

// Кнопка «Скачать капсулу»: собрать архив и попросить место для сохранения.
// Сборка — в главном процессе (capsule.js), окно только отдаёт данные.
function wireCapsule() {
  const button = document.getElementById('capsule-save');
  const result = document.getElementById('capsule-result');
  const label = button.textContent;

  button.addEventListener('click', async () => {
    if (button.disabled) return;

    if (!window.keeper) {
      result.textContent = 'Экспорт работает только в приложении.';
      return;
    }

    button.disabled = true;
    button.textContent = 'Собираю…';
    result.textContent = '';

    try {
      const answer = await window.keeper.exportCapsule(DATA);
      if (answer.canceled) {
        result.textContent = 'Сохранение отменено.';
      } else if (answer.saved) {
        result.textContent = 'Сохранено: ' + answer.path +
          ' · записей: ' + answer.records;
      } else {
        result.textContent = 'Не получилось: ' + (answer.error || 'неизвестная ошибка');
      }
    } catch (err) {
      result.textContent = 'Не получилось: ' + (err && err.message ? err.message : err);
    }

    button.textContent = label;
    updateCapsuleSummary(); // вернёт кнопку в нужное состояние
  });
}

/* ================= настройки ================= */

function renderSettings() {
  const rows = document.getElementById('settings-rows');
  rows.innerHTML = '';

  for (const setting of DATA.settings) {
    const row = el('div', 'cap-row');

    const label = el('label', 'switch');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = setting.enabled;
    box.addEventListener('change', () => {
      setting.enabled = box.checked;
      saveSoon();
    });
    label.append(box, el('span'));

    row.append(el('span', 'cap-name', setting.name), label);
    rows.append(row);
  }
}

/* ================= запуск ================= */

function renderAll() {
  renderSidebar();
  renderPet();
  renderChat();
  renderKnowledgeHead();
  renderFilters();
  renderRecords();
  renderCapsule();
  renderPets();
  renderSettings();
}

// Другое окно (питомец на столе) изменило данные: перечитываем файл, иначе
// наше следующее сохранение затёрло бы чужую запись целиком.
// Своё несохранённое сначала дописываем (главный процесс сольёт сообщения),
// и только потом читаем. Форма правки при перерисовке не закрывается: её
// черновик живёт в полях, а запись при сохранении ищется в свежих DATA.
let reloading = false;
let reloadAgain = false;

async function reloadData() {
  if (reloading) {
    reloadAgain = true;
    return;
  }

  reloading = true;
  try {
    do {
      reloadAgain = false;
      await flushSave();
      const fresh = await window.keeper.load();

      // Пока читали, могли появиться новые местные правки: если заменить DATA
      // сейчас, они пропадут. Сначала дописываем их и читаем заново.
      if (saveTimer) {
        reloadAgain = true;
        continue;
      }

      if (fresh) {
        DATA = fresh;
        renderAll();
      }
    } while (reloadAgain);
  } finally {
    reloading = false;
  }
}

async function boot() {
  if (window.keeper) {
    const saved = await window.keeper.load();
    if (saved) {
      DATA = saved;
      // Файл, сохранённый до появления коллекции, не знает про DATA.pets.
      if (!DATA.pets) DATA.pets = DEFAULT_DATA.pets;
      if (!DATA.pet) DATA.pet = DEFAULT_DATA.pet;
      // Раньше раздел назывался «Знание» — фильтр «Знания» его не находил.
      let migrated = false;
      for (const r of DATA.records) {
        if (r.section === 'Знание') {
          r.section = 'Знания';
          migrated = true;
        }
      }
      // Исправление сразу пишем на диск: иначе файл живёт в смешанном виде.
      if (migrated) saveSoon();

      // Старые файлы не знают, какой раздел записей берёт каждый раздел
      // капсулы, — дописываем по ключу.
      const capsuleSections = {
        memory: 'Память',
        knowledge: 'Знания',
        experience: 'Опыт',
        skills: 'Навык',
        mistakes: 'Ошибка',
        files: null
      };
      let sectionsMigrated = false;
      for (const section of DATA.capsule) {
        if (!('section' in section)) {
          section.section = capsuleSections[section.key] || null;
          sectionsMigrated = true;
        }
      }
      if (sectionsMigrated) saveSoon();
    } else {
      // Первый запуск: сохраняем образец, чтобы файл данных появился сразу.
      await window.keeper.save(DATA);
    }

    // Питомец на столе тоже пишет сообщения — не затираем их своим сохранением.
    window.keeper.onDataChanged(() => {
      reloadData();
    });

    // «Открыть полностью» из пузыря питомца.
    window.keeper.onGoto((screen) => {
      const item = document.querySelector('[data-screen="' + screen + '"]');
      if (item) item.click();
    });
  }

  wireNav();
  wireChat();
  wireKnowledge();
  wireCapsule();
  renderAll();
}

boot();
