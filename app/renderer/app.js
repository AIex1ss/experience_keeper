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
    window.keeper.save(DATA).catch((err) => {
      console.error('SAVE FAILED', err);
    });
  }, 400);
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
let activeSection = 'Все';
let searchText = '';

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

  const inSection = (r) => activeSection === 'Все' || r.section === activeSection;
  const found = (searchText ? MEMORY.search(DATA.records, searchText) : DATA.records)
    .filter(inSection);

  if (!found.length) {
    list.append(el('div', 'empty', 'Ничего не найдено.'));
    return;
  }

  for (const r of found) {
    const rec = el('div', 'record');

    const top = el('div', 'record-top');
    const tag = el('span', 'tag', r.section);
    if (r.section === 'Ошибка') tag.classList.add('tag-amber');
    top.append(el('span', 'record-title', r.title), tag);

    const foot = el('div', 'record-foot');
    foot.append(el('span', '', r.date + ' · ' + r.source));

    const label = el('label', 'share');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = r.shareable;
    box.addEventListener('change', () => {
      r.shareable = box.checked;
      renderKnowledgeHead();
      saveSoon();
    });
    label.append(box, document.createTextNode(' делиться'));

    foot.append(label);
    rec.append(top, el('div', 'record-body', r.body), foot);
    list.append(rec);
  }
}

function renderKnowledgeHead() {
  const shareableCount = DATA.records.filter((r) => r.shareable).length;
  document.getElementById('knowledge-count').textContent =
    countText(DATA.records.length, ['запись', 'записи', 'записей']) +
    ' · ' + shareableCount + ' доступны для капсулы';
}

function wireKnowledge() {
  document.getElementById('search').addEventListener('input', (event) => {
    searchText = event.target.value.trim().toLowerCase();
    renderRecords();
  });
}

/* ================= капсула ================= */

function updateCapsuleSummary() {
  let chosen = 0;
  for (const section of DATA.capsule) {
    if (section.enabled) chosen += section.count;
  }
  const total = DATA.capsule.reduce((sum, s) => sum + s.count, 0);

  document.getElementById('capsule-summary').innerHTML =
    'В капсулу войдёт <b>' + chosen + '</b> из ' + total +
    '. Выжимка <b>digest.md</b> собирается всегда.';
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
    name.append(el('span', 'cap-count', countText(section.count, forms)));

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

async function boot() {
  if (window.keeper) {
    const saved = await window.keeper.load();
    if (saved) {
      DATA = saved;
      // Файл, сохранённый до появления коллекции, не знает про DATA.pets.
      if (!DATA.pets) DATA.pets = DEFAULT_DATA.pets;
      if (!DATA.pet) DATA.pet = DEFAULT_DATA.pet;
    } else {
      // Первый запуск: сохраняем образец, чтобы файл данных появился сразу.
      await window.keeper.save(DATA);
    }
  }

  wireNav();
  wireChat();
  wireKnowledge();
  renderAll();
}

boot();
