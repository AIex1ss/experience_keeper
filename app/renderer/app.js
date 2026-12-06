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
  document.getElementById('side-name').textContent = DATA.pet.name;
  document.getElementById('side-status').textContent =
    DATA.pet.stage + ' · опыт ' + DATA.pet.xp + ' из ' + DATA.pet.xpMax;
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

function renderPet() {
  document.getElementById('pet-day').textContent = 'день ' + DATA.pet.day;
  document.getElementById('pet-name').textContent = DATA.pet.name;
  document.getElementById('pet-stage').textContent =
    DATA.pet.stage + ' · стадия ' + DATA.pet.stageIndex + ' из ' + DATA.pet.stagesTotal;

  const petBar = document.getElementById('pet-bar');
  petBar.style.width = Math.round(DATA.pet.xp / DATA.pet.xpMax * 100) + '%';
  document.getElementById('pet-xp').textContent = 'опыт ' + DATA.pet.xp + ' из ' + DATA.pet.xpMax;
  document.getElementById('pet-left').textContent =
    'до следующей стадии — ' + (DATA.pet.xpMax - DATA.pet.xp);

  const quality = document.getElementById('quality');
  quality.innerHTML = '';
  for (const q of DATA.quality) {
    const row = el('div', 'quality-row');
    row.append(el('span', '', q.name));
    const bar = el('span', 'bar');
    const fill = el('i');
    fill.style.width = q.value + '%';
    bar.append(fill);
    row.append(bar);
    quality.append(row);
  }

  const growth = document.getElementById('growth');
  growth.innerHTML = '';
  for (const g of DATA.growth) {
    const rec = el('div', 'record');
    const top = el('div', 'record-top');
    top.append(el('span', 'record-title', g.title), el('span', 'tag', g.tag));
    rec.append(top, el('div', 'record-body', g.text));
    growth.append(rec);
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
  renderSettings();
}

async function boot() {
  if (window.keeper) {
    const saved = await window.keeper.load();
    if (saved) {
      DATA = saved;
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
