// Отрисовка экранов из data.js.
// Задача этапа 1: экраны наполнены, переключаются и фильтруются.
// Данные ненастоящие; чтение с диска появится на этапе 2.

// --- маленький помощник: создать элемент с текстом и классами ---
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

/* ================= боковое меню ================= */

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

document.getElementById('side-name').textContent = DATA.pet.name;
document.getElementById('side-status').textContent =
  DATA.pet.stage + ' · опыт ' + DATA.pet.xp + ' из ' + DATA.pet.xpMax;

/* ================= питомец ================= */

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
for (const g of DATA.growth) {
  const rec = el('div', 'record');
  const top = el('div', 'record-top');
  top.append(el('span', 'record-title', g.title), el('span', 'tag', g.tag));
  rec.append(top, el('div', 'record-body', g.text));
  growth.append(rec);
}

/* ================= разговор ================= */

const chatScroll = document.getElementById('chat-scroll');

function addMessage(from, text, time) {
  const msg = el('div', 'msg msg-' + from, text);
  if (time) msg.append(el('span', 'msg-time', time));
  chatScroll.append(msg);
  chatScroll.scrollTop = chatScroll.scrollHeight;
  return msg;
}

for (const m of DATA.messages) addMessage(m.from, m.text, m.time);

const chips = document.getElementById('chips');
for (const text of DATA.chips) {
  const chip = el('button', 'chip', text);
  chip.type = 'button';
  chip.addEventListener('click', () => {
    document.getElementById('chat-input').value = text;
    document.getElementById('chat-input').focus();
  });
  chips.append(chip);
}

let noticeShown = false;
document.getElementById('chat-send').addEventListener('click', () => {
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text) return;

  const now = new Date();
  const time = String(now.getHours()).padStart(2, '0') + ':' +
               String(now.getMinutes()).padStart(2, '0');

  addMessage('user', text, time);
  input.value = '';

  // Честная заглушка: отвечать пока нечем, модель подключается на этапе 9.
  if (!noticeShown) {
    chatScroll.append(el('div', 'msg msg-note',
      'Ответов пока нет: питомец научится отвечать на этапе 9, когда подключим модель.'));
    noticeShown = true;
  }
});

/* ================= знания ================= */

const SECTIONS = ['Все', 'Память', 'Знания', 'Опыт', 'Навык', 'Ошибка'];
let activeSection = 'Все';
let searchText = '';

const filters = document.getElementById('filters');
for (const section of SECTIONS) {
  const chip = el('button', 'filter', section);
  chip.type = 'button';
  if (section === activeSection) chip.classList.add('active');
  chip.addEventListener('click', () => {
    activeSection = section;
    for (const other of filters.children) other.classList.remove('active');
    chip.classList.add('active');
    renderRecords();
  });
  filters.append(chip);
}

document.getElementById('search').addEventListener('input', (event) => {
  searchText = event.target.value.trim().toLowerCase();
  renderRecords();
});

function renderRecords() {
  const list = document.getElementById('records');
  list.innerHTML = '';

  const found = DATA.records.filter((r) => {
    const bySection = activeSection === 'Все' || r.section === activeSection;
    const byText = !searchText ||
      (r.title + ' ' + r.body).toLowerCase().includes(searchText);
    return bySection && byText;
  });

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
    label.append(box, document.createTextNode(' делиться'));

    foot.append(label);
    rec.append(top, el('div', 'record-body', r.body), foot);
    list.append(rec);
  }
}

renderRecords();

const shareableCount = DATA.records.filter((r) => r.shareable).length;
document.getElementById('knowledge-count').textContent =
  countText(DATA.records.length, ['запись', 'записи', 'записей']) +
  ' · ' + shareableCount + ' доступны для капсулы';

/* ================= капсула ================= */

const capsuleRows = document.getElementById('capsule-rows');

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
  });
  label.append(box, el('span'));

  row.append(name, label);
  capsuleRows.append(row);
}

updateCapsuleSummary();

/* ================= настройки ================= */

const settingsRows = document.getElementById('settings-rows');

for (const setting of DATA.settings) {
  const row = el('div', 'cap-row');

  const label = el('label', 'switch');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = setting.enabled;
  label.append(box, el('span'));

  row.append(el('span', 'cap-name', setting.name), label);
  settingsRows.append(row);
}
