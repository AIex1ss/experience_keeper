// Отрисовка экранов и связь с хранилищем.
//
// Порядок работы:
//   1. при запуске просим у main данные с диска;
//   2. нет файла — берём образец из data.js и сразу сохраняем его;
//   3. любое изменение (галочка, переключатель, сообщение) уходит на диск
//      с небольшой задержкой, чтобы не писать файл на каждый клик.

let DATA = DEFAULT_DATA;
let saveTimer = null;

// Свои питомцы: какие ассеты удалось загрузить с диска (id → слоты с data URL).
const petAssetCache = new Map();
const PET_SLOTS = [
  {
    key: 'base',
    name: 'Питомец',
    hint: 'Основной вид — обязателен. Из него собирается питомец, если для действия нет отдельной картинки.',
    required: true
  },
  { key: 'idle', name: 'Простой', hint: 'Анимация ожидания, когда питомец стоит.' },
  { key: 'blink', name: 'Моргание', hint: 'Короткая анимация глаз; показывается в покое.' },
  { key: 'walk', name: 'Ходьба', hint: 'Анимация шага, пока питомец идёт по рабочему столу.' },
  { key: 'sit', name: 'Сидит', hint: 'Вид или анимация, когда питомец отдыхает.' }
];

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

function petAlbumNames(slots) {
  const have = slots || {};
  return PET_SLOTS.filter((slot) => have[slot.key]).map((slot) => slot.name.toLowerCase());
}

// Рисунок питомца в карточке и на экране «Питомец»: у своего — картинка
// из ассетов, у встроенного — прежний SVG с его цветами.
function fillPetArt(container, pet, size) {
  container.innerHTML = '';
  const slots = pet && pet.custom ? petAssetCache.get(pet.id) : null;
  if (slots && slots.base) {
    const img = document.createElement('img');
    img.className = 'pet-art-img';
    img.src = slots.base;
    img.alt = pet.name || 'Питомец';
    img.width = size;
    img.height = size;
    img.draggable = false;
    container.append(img);
    return;
  }
  container.innerHTML = petSvg(pet.colorTop, pet.colorBottom, size);
}

function renderPet() {
  const xp = PROGRESS.totalXp(DATA.records);
  const stage = PROGRESS.stageFor(xp);
  const pet = currentPet();

  document.getElementById('pet-day').textContent = 'день ' + DATA.pet.day;
  document.getElementById('pet-name').textContent = pet.name || DATA.pet.name;
  document.getElementById('pet-stage').textContent =
    stage.name + ' · стадия ' + (stage.index + 1) + ' из ' + stage.total;

  fillPetArt(document.getElementById('pet-portrait'), pet, 132);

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

let petsDeleteArmedId = null;
let petsDeleteTimer = null;
let petDialogSlots = {};
let petDialogBusy = false;
let customPetSeq = 0;

function setPetsNote(text, kind) {
  const node = document.getElementById('pets-action-note');
  if (!node) return;
  node.textContent = text || '';
  node.classList.toggle('is-ok', kind === 'is-ok');
  node.classList.toggle('is-error', kind === 'is-error');
}

function makeCustomPetId() {
  let id;
  do {
    customPetSeq += 1;
    id = 'custom-' + Date.now().toString(36) + '-' + customPetSeq;
  } while ((DATA.pets || []).some((pet) => pet && pet.id === id));
  return id;
}

// Сохранить данные сразу, без отложенного таймера: создание и удаление
// питомца не должны потеряться, если окно закроют сразу после нажатия.
async function saveDataNow() {
  if (!window.keeper) {
    saveSoon();
    return true;
  }
  clearTimeout(saveTimer);
  saveTimer = null;
  const ok = await window.keeper.save(DATA);
  return ok !== false;
}

async function refreshCustomAssets() {
  petAssetCache.clear();
  if (!window.keeper || typeof window.keeper.petLoadAssets !== 'function') return;
  const pets = Array.isArray(DATA.pets) ? DATA.pets : [];
  for (const pet of pets) {
    if (!pet || !pet.custom || typeof pet.id !== 'string') continue;
    try {
      const result = await window.keeper.petLoadAssets(pet.id);
      if (result && result.ok && result.slots) petAssetCache.set(pet.id, result.slots);
    } catch (err) {
      console.error('PET ASSETS LOAD FAILED', err);
    }
  }
}

async function choosePet(id) {
  const target = (DATA.pets || []).find((pet) => pet && pet.id === id);
  if (!target || !target.unlocked) return;
  const prevPets = DATA.pets.map((pet) => Object.assign({}, pet));
  const prevName = DATA.pet ? DATA.pet.name : '';
  for (const pet of DATA.pets) pet.current = pet.id === id;
  DATA.pet.name = target.name;
  try {
    if (!(await saveDataNow())) throw new Error('данные не записались на диск');
    setPetsNote('Текущий питомец — ' + target.name + '.', 'is-ok');
    renderAll();
  } catch (err) {
    DATA.pets = prevPets;
    DATA.pet.name = prevName;
    setPetsNote('Не удалось выбрать питомца: ' + (err && err.message ? err.message : String(err)), 'is-error');
    renderAll();
  }
}

function armDeletePet(id) {
  if (petsDeleteArmedId === id) {
    clearTimeout(petsDeleteTimer);
    petsDeleteTimer = null;
    petsDeleteArmedId = null;
    removeCustomPet(id);
    return;
  }
  petsDeleteArmedId = id;
  clearTimeout(petsDeleteTimer);
  petsDeleteTimer = setTimeout(() => {
    petsDeleteTimer = null;
    petsDeleteArmedId = null;
    renderPets();
  }, 3000);
  renderPets();
}

async function removeCustomPet(id) {
  const index = DATA.pets.findIndex((pet) => pet && pet.id === id && pet.custom);
  if (index === -1) return;
  const prevPets = DATA.pets.map((pet) => Object.assign({}, pet));
  const prevName = DATA.pet ? DATA.pet.name : '';
  const removed = DATA.pets[index];
  DATA.pets.splice(index, 1);
  if (removed.current) {
    const fallback = DATA.pets.find((pet) => pet && pet.id === 'tim') ||
      DATA.pets.find((pet) => pet && pet.unlocked) || DATA.pets[0];
    if (fallback) {
      for (const pet of DATA.pets) pet.current = pet === fallback;
      DATA.pet.name = fallback.name;
    }
  }
  try {
    if (!(await saveDataNow())) throw new Error('данные не записались на диск');
  } catch (err) {
    DATA.pets = prevPets;
    DATA.pet.name = prevName;
    setPetsNote('Не удалось удалить питомца: ' + (err && err.message ? err.message : String(err)), 'is-error');
    renderAll();
    return;
  }

  petAssetCache.delete(id);
  let warning = '';
  if (window.keeper && typeof window.keeper.petDeleteAssets === 'function') {
    try {
      const result = await window.keeper.petDeleteAssets(id);
      if (result && result.ok === false) warning = result.error || 'файлы ассетов не удалены';
    } catch (err) {
      warning = err && err.message ? err.message : String(err);
    }
  }
  setPetsNote(
    warning ? 'Питомец удалён, но файлы остались: ' + warning : 'Питомец удалён.',
    warning ? 'is-error' : 'is-ok'
  );
  renderAll();
}

function renderPets() {
  const grid = document.getElementById('pets-grid');
  grid.innerHTML = '';

  const unlocked = DATA.pets.filter((p) => p.unlocked).length;
  document.getElementById('pets-hint').textContent =
    'открыто: ' + unlocked + ' из ' + DATA.pets.length;

  for (const pet of DATA.pets) {
    const card = el('div', 'pet-card');
    if (!pet.unlocked) card.classList.add('locked');
    if (pet.custom) card.classList.add('pet-card-custom');

    const art = el('div', 'pet-card-art');
    fillPetArt(art, pet, 96);

    const top = el('div', 'pet-card-top');
    const badge = pet.current
      ? el('span', 'badge badge-now', 'ваш питомец')
      : pet.unlocked
        ? el('span', 'badge', 'открыт')
        : el('span', 'badge badge-locked', 'скоро');
    top.append(el('span', 'pet-card-name', pet.name), badge);

    const species = pet.custom ? 'Свой питомец' : pet.species + ' · ' + pet.character;
    let text = pet.text;
    if (pet.custom) {
      const names = petAlbumNames(petAssetCache.get(pet.id));
      text = names.length
        ? 'Ассеты: ' + names.join(', ') + '.'
        : 'Ассеты не найдены — показывается запасной вид.';
    }
    card.append(art, top,
      el('div', 'pet-card-species', species),
      el('div', 'pet-card-text', text));

    if (pet.unlocked) {
      const actions = el('div', 'pet-card-actions');
      if (!pet.current) {
        const choose = el('button', 'btn btn-small pet-choose', 'Сделать текущим');
        choose.type = 'button';
        choose.addEventListener('click', () => choosePet(pet.id));
        actions.append(choose);
      }
      if (pet.custom) {
        const armed = petsDeleteArmedId === pet.id;
        const remove = el('button', 'link-btn link-danger pet-delete',
          armed ? 'Точно удалить?' : 'Удалить');
        if (armed) remove.classList.add('armed');
        remove.type = 'button';
        remove.addEventListener('click', () => armDeletePet(pet.id));
        actions.append(remove);
      }
      if (actions.children.length) card.append(actions);
    }

    grid.append(card);
  }
}

/* ---------- создание своего питомца ---------- */

function showPetFormError(text) {
  const node = document.getElementById('pet-form-error');
  if (node) node.textContent = text || '';
}

function updatePetDialogSave() {
  const save = document.getElementById('pet-dialog-save');
  if (!save) return;
  save.disabled = petDialogBusy;
  save.textContent = petDialogBusy ? 'Сохраняю…' : 'Создать питомца';
}

function renderPetDialogSlots() {
  const box = document.getElementById('pet-slots');
  if (!box) return;
  box.innerHTML = '';
  for (const slotDef of PET_SLOTS) {
    const asset = petDialogSlots[slotDef.key];
    const row = el('div', 'pet-slot');
    row.dataset.slot = slotDef.key;

    const preview = el('div', 'pet-slot-preview');
    if (asset && asset.dataUrl) {
      const img = document.createElement('img');
      img.src = asset.dataUrl;
      img.alt = slotDef.name;
      img.draggable = false;
      preview.append(img);
    } else {
      preview.append(el('span', 'pet-slot-empty', '—'));
    }

    const info = el('div', 'pet-slot-info');
    const name = el('div', 'pet-slot-name', slotDef.name);
    if (slotDef.required) name.append(el('span', 'pet-slot-required', 'обязательно'));
    info.append(name, el('div', 'pet-slot-hint', slotDef.hint));
    info.append(el('div', 'pet-slot-file', asset && asset.filename ? asset.filename : 'Файл не выбран'));

    const actions = el('div', 'pet-slot-actions');
    const pick = el('button', 'btn btn-small pet-slot-pick', asset ? 'Заменить' : 'Выбрать файл');
    pick.type = 'button';
    pick.dataset.slot = slotDef.key;
    pick.addEventListener('click', () => pickPetAsset(slotDef.key));
    actions.append(pick);
    if (asset) {
      const clear = el('button', 'link-btn link-danger pet-slot-clear', 'Убрать');
      clear.type = 'button';
      clear.addEventListener('click', () => {
        if (petDialogBusy) return;
        delete petDialogSlots[slotDef.key];
        renderPetDialogSlots();
        updatePetDialogSave();
      });
      actions.append(clear);
    }

    row.append(preview, info, actions);
    box.append(row);
  }
}

async function pickPetAsset(slot) {
  if (petDialogBusy) return;
  showPetFormError('');
  if (!window.keeper || typeof window.keeper.petPickAsset !== 'function') {
    showPetFormError('Выбор файлов работает только в приложении.');
    return;
  }
  try {
    const result = await window.keeper.petPickAsset(slot);
    if (!result || result.canceled) return;
    if (!result.ok) {
      showPetFormError(result.error || 'Не удалось выбрать файл.');
      return;
    }
    petDialogSlots[slot] = {
      dataUrl: result.dataUrl,
      filename: result.filename,
      ext: result.ext,
      size: result.size
    };
    renderPetDialogSlots();
    updatePetDialogSave();
  } catch (err) {
    showPetFormError('Не удалось выбрать файл: ' + (err && err.message ? err.message : String(err)));
  }
}

function openPetDialog(prefill) {
  const dialog = document.getElementById('pet-dialog');
  if (!dialog) return;
  const pre = prefill || {};
  petDialogBusy = false;
  petDialogSlots = {};
  if (pre.assets) {
    for (const slotDef of PET_SLOTS) {
      const asset = pre.assets[slotDef.key];
      if (asset && typeof asset.dataUrl === 'string' && asset.dataUrl) {
        petDialogSlots[slotDef.key] = asset;
      }
    }
  }
  const nameInput = document.getElementById('pet-name-input');
  if (nameInput) nameInput.value = typeof pre.name === 'string' ? pre.name.slice(0, 40) : '';
  const note = document.getElementById('pet-import-note');
  if (note) {
    note.textContent = pre.note || '';
    note.hidden = !pre.note;
  }
  showPetFormError('');
  renderPetDialogSlots();
  updatePetDialogSave();
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  if (nameInput) nameInput.focus();
}

function closePetDialog() {
  if (petDialogBusy) return;
  const dialog = document.getElementById('pet-dialog');
  if (!dialog) return;
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  else dialog.removeAttribute('open');
}

async function importPetSet() {
  if (!window.keeper || typeof window.keeper.petPickSet !== 'function') {
    setPetsNote('Загрузка набора работает только в приложении.', 'is-error');
    return;
  }
  setPetsNote('Выберите папку с набором питомца…', '');
  try {
    const result = await window.keeper.petPickSet();
    if (!result || result.canceled) {
      setPetsNote('', '');
      return;
    }
    if (!result.ok) {
      setPetsNote(result.error || 'Не удалось загрузить набор.', 'is-error');
      return;
    }
    setPetsNote('', '');
    const folder = typeof result.folderName === 'string'
      ? result.folderName.replace(/[_-]+/g, ' ').trim()
      : '';
    const found = PET_SLOTS
      .filter((slotDef) => result.assets && result.assets[slotDef.key])
      .map((slotDef) => slotDef.name.toLowerCase());
    const missing = [];
    if (!result.assets || !result.assets.base) missing.push('основной ассет «Питомец»');
    let note = 'Из папки загружено: ' + found.join(', ') + '.';
    if (missing.length) note += ' Не хватает: ' + missing.join(', ') + ' — добавьте вручную.';
    if (Array.isArray(result.unmatched) && result.unmatched.length) {
      const shown = result.unmatched.slice(0, 5).join(', ');
      const rest = result.unmatched.length > 5 ? ' и ещё ' + (result.unmatched.length - 5) : '';
      note += ' Не распознаны: ' + shown + rest + '.';
    }
    openPetDialog({
      name: folder ? folder.slice(0, 40) : '',
      assets: result.assets,
      note: note
    });
  } catch (err) {
    setPetsNote('Не удалось загрузить набор: ' + (err && err.message ? err.message : String(err)), 'is-error');
  }
}

async function submitPetForm(event) {
  if (event) event.preventDefault();
  if (petDialogBusy) return;
  showPetFormError('');
  const nameInput = document.getElementById('pet-name-input');
  const name = nameInput ? nameInput.value.trim() : '';
  if (!name) {
    showPetFormError('Введите имя питомца.');
    if (nameInput) nameInput.focus();
    return;
  }
  if (!petDialogSlots.base) {
    showPetFormError('Добавьте основной ассет «Питомец» — без него питомца не показать.');
    return;
  }
  if (!window.keeper || typeof window.keeper.petSaveAssets !== 'function') {
    showPetFormError('Создание питомцев работает только в приложении.');
    return;
  }

  const id = makeCustomPetId();
  const payload = {};
  for (const slotDef of PET_SLOTS) {
    if (petDialogSlots[slotDef.key]) payload[slotDef.key] = petDialogSlots[slotDef.key].dataUrl;
  }
  petDialogBusy = true;
  updatePetDialogSave();
  let rollbackAssets = false;
  const prevPets = (DATA.pets || []).map((pet) => Object.assign({}, pet));
  const prevName = DATA.pet ? DATA.pet.name : '';
  try {
    const assetResult = await window.keeper.petSaveAssets(id, payload);
    if (!assetResult || !assetResult.ok) {
      throw new Error(assetResult && assetResult.error ? assetResult.error : 'не удалось сохранить ассеты');
    }
    rollbackAssets = true;

    const pet = {
      id: id,
      name: name,
      species: 'Свой',
      character: 'Ваш',
      text: 'Ваш питомец из собственных ассетов.',
      colorTop: '#DDE7E0',
      colorBottom: '#7A9585',
      unlocked: true,
      current: true,
      custom: true,
      assets: assetResult.assets || {}
    };
    for (const item of DATA.pets) item.current = false;
    DATA.pets.push(pet);
    if (!DATA.pet) DATA.pet = {};
    DATA.pet.name = name;

    if (!(await saveDataNow())) throw new Error('данные не записались на диск');
    rollbackAssets = false; // питомец уже в data.json, откатывать нечего

    const loaded = {};
    for (const slotDef of PET_SLOTS) {
      if (petDialogSlots[slotDef.key]) loaded[slotDef.key] = petDialogSlots[slotDef.key].dataUrl;
    }
    petAssetCache.set(id, loaded);
    petDialogSlots = {};
    const dialog = document.getElementById('pet-dialog');
    if (dialog && typeof dialog.close === 'function' && dialog.open) dialog.close();
    else if (dialog) dialog.removeAttribute('open');
    setPetsNote('Питомец «' + name + '» создан и выбран текущим.', 'is-ok');
    renderAll();
  } catch (err) {
    if (rollbackAssets) {
      DATA.pets = prevPets;
      DATA.pet.name = prevName;
      try {
        await window.keeper.petDeleteAssets(id);
      } catch (ignored) { /* файлы могли не успеть появиться */ }
      renderAll();
    }
    showPetFormError('Не удалось создать питомца: ' + (err && err.message ? err.message : String(err)));
  } finally {
    petDialogBusy = false;
    updatePetDialogSave();
  }
}

function wirePets() {
  const create = document.getElementById('pet-create');
  const upload = document.getElementById('pet-upload-set');
  const dialog = document.getElementById('pet-dialog');
  const form = document.getElementById('pet-form');
  const close = document.getElementById('pet-dialog-close');
  const cancel = document.getElementById('pet-dialog-cancel');
  const canCreate = !!(window.keeper &&
    typeof window.keeper.petPickAsset === 'function' &&
    typeof window.keeper.petPickSet === 'function' &&
    typeof window.keeper.petSaveAssets === 'function');

  if (!canCreate) {
    for (const button of [create, upload]) {
      if (!button) continue;
      button.disabled = true;
      button.title = 'Свои питомцы работают только в приложении.';
    }
  } else {
    if (create) create.addEventListener('click', () => openPetDialog());
    if (upload) upload.addEventListener('click', () => importPetSet());
  }
  if (form) form.addEventListener('submit', submitPetForm);
  if (close) close.addEventListener('click', closePetDialog);
  if (cancel) cancel.addEventListener('click', closePetDialog);
  if (dialog) {
    dialog.addEventListener('cancel', (event) => {
      if (petDialogBusy) event.preventDefault();
    });
  }
}

/* ================= разговор ================= */

// Состояние разговора: последний отправленный вопрос (чтобы карточка памяти
// не пропадала при перечитывании данных), ожидание ответа и примечание.
let sentMemory = null; // { query, text, time }
let aiPending = false;
let aiNotice = '';
let chatSending = false;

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

  // Карточка памяти остаётся сразу после вопроса, к которому она относится,
  // в том числе после прихода ответа и перерисовки. Если тот же текст отправлен
  // ещё раз в ту же минуту, это новый вопрос — карточка идёт после последнего.
  let memoryAt = -1;
  if (sentMemory) {
    for (let i = DATA.messages.length - 1; i >= 0; i -= 1) {
      const m = DATA.messages[i];
      if (m.from === 'user' && m.text === sentMemory.text && m.time === sentMemory.time) {
        memoryAt = i;
        break;
      }
    }
  }
  for (let i = 0; i < DATA.messages.length; i += 1) {
    const m = DATA.messages[i];
    addMessage(m.from, m.text, m.time);
    if (i === memoryAt) scroll.append(buildMemoryCard(sentMemory.query));
  }

  if (aiPending) {
    const name = DATA.pet && DATA.pet.name ? DATA.pet.name : 'Питомец';
    scroll.append(el('div', 'msg msg-pet msg-typing', name + ' печатает…'));
  } else if (aiNotice) {
    scroll.append(el('div', 'msg msg-note', aiNotice));
  }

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
  scroll.scrollTop = scroll.scrollHeight;
}

// Карточка памяти: показывает записи, найденные по словам из вопроса.
// Это не ответ питомца, а найденное — так и подписано.
function buildMemoryCard(query) {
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
  return card;
}

function showMemory(query) {
  const card = buildMemoryCard(query);
  const scroll = document.getElementById('chat-scroll');
  scroll.append(card);
  // Прокручиваем к началу карточки: иначе при длинном списке видно только хвост.
  card.scrollIntoView({ block: 'start' });
}

function wireChat() {
  document.getElementById('memory-all').addEventListener('click', () => showMemory(''));

  document.getElementById('chat-send').addEventListener('click', async () => {
    const input = document.getElementById('chat-input');
    const text = input.value.trim();
    if (!text) return;

    const now = new Date();
    const time = String(now.getHours()).padStart(2, '0') + ':' +
                 String(now.getMinutes()).padStart(2, '0');

    input.value = '';
    aiNotice = '';
    sentMemory = { query: text, text: text, time: time };
    addMessage('user', text, time);
    showMemory(text);

    if (!window.keeper) {
      DATA.messages.push({ from: 'user', text: text, time: time });
      aiNotice = 'Нейросеть работает только в приложении.';
      saveSoon();
      return;
    }

    chatSending = true;
    try {
      const answer = await window.keeper.sendMessage({ text: text, time: time });
      if (!answer || !answer.ok) {
        sentMemory = null;
        aiPending = false;
        aiNotice = 'Не записалось: ' + (answer && answer.error ? answer.error : 'неизвестная ошибка');
        input.value = text;
        renderChat();
        return;
      }

      aiPending = answer.replyPending === true;
      aiNotice = answer.notice || '';
      await reloadData();
    } catch (err) {
      sentMemory = null;
      aiPending = false;
      aiNotice = 'Не записалось: ' + (err && err.message ? err.message : String(err));
      input.value = text;
      renderChat();
    } finally {
      chatSending = false;
    }
  });
}

/* ================= голосовой ввод ================= */

// Запись идёт в окне (renderer/voice.js), распознавание — в главном процессе
// (Whisper, voice.js). Распознанный текст вставляется в поле сообщения, а не
// отправляется сам: человек может проверить его и исправить.
let voiceRecorder = null;
let voiceStarting = false;
let voiceTranscribing = false;
let voiceTimer = null;
let voiceStartedAt = 0;
let voiceFrame = null;
const VOICE_BAR_COUNT = 28;
const voiceLevels = [];
let voiceBars = [];

function setVoiceStatus(text, kind) {
  const node = document.getElementById('voice-status');
  if (!node) return;
  node.textContent = text || '';
  node.hidden = !text;
  node.classList.toggle('is-error', kind === 'is-error');
  node.classList.toggle('is-ok', kind === 'is-ok');
  node.classList.toggle('is-recording', kind === 'is-recording');
}

function setVoiceTrackVisible(visible) {
  const track = document.getElementById('voice-track');
  const input = document.getElementById('chat-input');
  const row = document.getElementById('chat-input-row');
  const mic = document.getElementById('chat-voice');
  const stop = document.getElementById('voice-stop');
  if (track) track.hidden = !visible;
  if (input) input.hidden = !!visible;
  if (mic) mic.hidden = !!visible;
  if (stop) stop.hidden = !visible;
  if (row) row.classList.toggle('is-recording', !!visible);
}

function updateVoiceWave() {
  if (voiceFrame) {
    window.cancelAnimationFrame(voiceFrame);
    voiceFrame = null;
  }
  if (!voiceRecorder) return;

  const elapsed = Math.max(0, Date.now() - voiceStartedAt);
  const time = document.getElementById('voice-time');
  if (time) {
    const seconds = Math.floor(elapsed / 1000);
    time.textContent = Math.floor(seconds / 60) + ':' +
      String(seconds % 60).padStart(2, '0');
  }

  let level = 0;
  if (typeof voiceRecorder.getLevel === 'function') {
    try {
      level = Number(voiceRecorder.getLevel());
      if (!Number.isFinite(level)) level = 0;
    } catch (err) {
      level = 0;
    }
  }
  voiceLevels.push(Math.max(0, Math.min(1, level * 12)));
  while (voiceLevels.length > VOICE_BAR_COUNT) voiceLevels.shift();

  const offset = VOICE_BAR_COUNT - voiceLevels.length;
  for (let i = 0; i < voiceBars.length; i += 1) {
    const value = i >= offset ? voiceLevels[i - offset] : 0;
    const height = 0.16 + 0.84 * Math.min(1, value);
    voiceBars[i].style.transform = 'scaleY(' + height.toFixed(2) + ')';
  }
  voiceFrame = window.requestAnimationFrame(updateVoiceWave);
}

function startVoiceTrackAnimation() {
  if (voiceFrame) {
    window.cancelAnimationFrame(voiceFrame);
    voiceFrame = null;
  }
  voiceStartedAt = Date.now();
  voiceLevels.length = 0;
  const time = document.getElementById('voice-time');
  if (time) time.textContent = '0:00';
  for (const bar of voiceBars) bar.style.transform = 'scaleY(0.16)';
  setVoiceTrackVisible(true);
  if (typeof window.requestAnimationFrame === 'function') {
    voiceFrame = window.requestAnimationFrame(updateVoiceWave);
  }
}

function stopVoiceTrackAnimation() {
  if (voiceFrame) {
    window.cancelAnimationFrame(voiceFrame);
    voiceFrame = null;
  }
  setVoiceTrackVisible(false);
}

function updateVoiceButton() {
  const button = document.getElementById('chat-voice');
  const stop = document.getElementById('voice-stop');
  if (button) {
    button.disabled = voiceStarting || voiceTranscribing;
    button.classList.toggle('is-busy', voiceStarting || voiceTranscribing);
    let label = 'Голосовой ввод';
    let tip = 'Голосовой ввод: записать речь и распознать её в текст';
    if (voiceStarting) {
      label = 'Включаю микрофон…';
      tip = label;
    } else if (voiceTranscribing) {
      label = 'Распознаю речь…';
      tip = label;
    }
    button.setAttribute('aria-label', label);
    button.title = tip;
  }
  if (stop) stop.disabled = voiceStarting || voiceTranscribing;

  const send = document.getElementById('chat-send');
  if (send) send.disabled = voiceStarting || !!voiceRecorder || voiceTranscribing;
}

function voiceErrorMessage(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Нет доступа к микрофону — разрешите его в настройках Windows и проверьте, что микрофон подключён.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Микрофон не найден — подключите его и попробуйте ещё раз.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Микрофон занят другим приложением — закройте его и попробуйте ещё раз.';
  }
  return 'Не удалось включить микрофон. Проверьте подключение и разрешение Windows.';
}

async function startVoiceRecording() {
  if (voiceRecorder || voiceStarting || voiceTranscribing) return;
  if (!window.keeper || typeof window.keeper.transcribeVoice !== 'function' ||
      typeof window.KeeperVoice === 'undefined') {
    setVoiceStatus('Голосовой ввод работает только в приложении.', 'is-error');
    return;
  }

  voiceStarting = true;
  updateVoiceButton();
  setVoiceStatus('Включаю микрофон…', '');
  try {
    const recorder = await window.KeeperVoice.startCapture();
    voiceStarting = false;
    voiceRecorder = recorder;
    updateVoiceButton();
    startVoiceTrackAnimation();
    setVoiceStatus('', 'is-recording');
    clearTimeout(voiceTimer);
    voiceTimer = setTimeout(() => {
      voiceTimer = null;
      if (voiceRecorder) stopVoiceRecording();
    }, window.KeeperVoice.MAX_SECONDS * 1000);
  } catch (err) {
    voiceStarting = false;
    updateVoiceButton();
    setVoiceStatus(voiceErrorMessage(err), 'is-error');
  }
}

async function stopVoiceRecording() {
  if (!voiceRecorder || voiceTranscribing) return;
  clearTimeout(voiceTimer);
  voiceTimer = null;

  const recorder = voiceRecorder;
  voiceRecorder = null;
  stopVoiceTrackAnimation();
  let recorded = null;
  try {
    recorded = recorder.stop();
  } catch (err) {
    recorded = null;
  }

  if (!recorded || !recorded.pcm16Base64 || recorded.durationMs < 250) {
    updateVoiceButton();
    setVoiceStatus('Слишком короткая запись — скажите хотя бы пару слов и нажмите кнопку остановки.', 'is-error');
    return;
  }

  voiceTranscribing = true;
  updateVoiceButton();
  setVoiceStatus('Распознаю речь… При первом запуске скачивается модель (~250 МБ), это может занять пару минут.', '');

  try {
    const result = await window.keeper.transcribeVoice(recorded.pcm16Base64, recorded.sampleRate);
    if (!result || !result.ok) {
      setVoiceStatus(result && result.error ? result.error : 'Не удалось распознать речь. Попробуйте ещё раз.', 'is-error');
      return;
    }
    const text = typeof result.text === 'string' ? result.text.trim() : '';
    if (!text) {
      setVoiceStatus('Речь не распознана — попробуйте ещё раз.', 'is-error');
      return;
    }

    const input = document.getElementById('chat-input');
    if (input) {
      const before = input.value.trim();
      input.value = before ? before + ' ' + text : text;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    setVoiceStatus('Готово: текст вставлен в поле. Проверьте его и нажмите «Отправить».', 'is-ok');
  } catch (err) {
    console.error('VOICE FAILED', err);
    setVoiceStatus('Не удалось распознать речь. Попробуйте ещё раз.', 'is-error');
  } finally {
    voiceTranscribing = false;
    updateVoiceButton();
  }
}

function wireVoice() {
  const wave = document.getElementById('voice-wave');
  if (wave && !wave.children.length) {
    for (let i = 0; i < VOICE_BAR_COUNT; i += 1) {
      wave.appendChild(document.createElement('span'));
    }
  }
  voiceBars = wave ? Array.from(wave.children) : [];
  setVoiceTrackVisible(false);

  const stopButton = document.getElementById('voice-stop');
  if (stopButton) {
    stopButton.addEventListener('click', () => {
      if (voiceRecorder) stopVoiceRecording();
    });
  }

  const button = document.getElementById('chat-voice');
  if (!button) return;
  if (!window.keeper || typeof window.keeper.transcribeVoice !== 'function' ||
      typeof window.KeeperVoice === 'undefined') {
    updateVoiceButton();
    button.disabled = true;
    button.setAttribute('aria-label', 'Голосовой ввод недоступен');
    button.title = 'Голосовой ввод работает только в приложении.';
    return;
  }

  button.addEventListener('click', () => {
    if (voiceRecorder) stopVoiceRecording();
    else startVoiceRecording();
  });
  updateVoiceButton();

  window.addEventListener('beforeunload', () => {
    clearTimeout(voiceTimer);
    voiceTimer = null;
    if (voiceFrame) {
      window.cancelAnimationFrame(voiceFrame);
      voiceFrame = null;
    }
    if (voiceRecorder) {
      try { voiceRecorder.cancel(); } catch (err) { /* окно уже закрывается */ }
      voiceRecorder = null;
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

function normalizeTheme(value) {
  return value === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme) {
  const raw = theme === undefined ? (DATA && DATA.theme) : theme;
  const value = normalizeTheme(raw);
  document.documentElement.dataset.theme = value;
  const light = document.getElementById('theme-light');
  const dark = document.getElementById('theme-dark');
  if (light) light.checked = value === 'light';
  if (dark) dark.checked = value === 'dark';
}

function wireTheme() {
  for (const input of document.querySelectorAll('input[name="app-theme"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      DATA.theme = normalizeTheme(input.value);
      applyTheme(DATA.theme);
      saveSoon();
    });
  }
}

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
  applyTheme();
  renderPetSize();
}

// Размер питомца на столе: проценты от обычных 150 DIP, шаг 10.
const PET_SIZE_MIN = 50;
const PET_SIZE_MAX = 200;
const PET_SIZE_DEFAULT = 100;

function normalizePetSize(value) {
  if (value === null || value === '' || typeof value === 'boolean') return PET_SIZE_DEFAULT;
  const number = Number(value);
  if (!Number.isFinite(number)) return PET_SIZE_DEFAULT;
  const stepped = Math.round(number / 10) * 10;
  return Math.max(PET_SIZE_MIN, Math.min(PET_SIZE_MAX, stepped));
}

function renderPetSize() {
  const input = document.getElementById('pet-size');
  const label = document.getElementById('pet-size-value');
  if (!input) return;
  const value = normalizePetSize(DATA && DATA.pet ? DATA.pet.size : PET_SIZE_DEFAULT);
  input.value = String(value);
  if (label) label.textContent = value + '%';
}

function wirePetSize() {
  const input = document.getElementById('pet-size');
  if (!input) return;
  input.addEventListener('input', () => {
    const value = normalizePetSize(input.value);
    if (!DATA.pet) DATA.pet = {};
    DATA.pet.size = value;
    renderPetSize();
    // Пока двигают ползунок, показываем размер сразу, не дожидаясь записи.
    if (window.keeper && typeof window.keeper.petPreviewSize === 'function') {
      window.keeper.petPreviewSize(value);
    }
    saveSoon();
  });
  input.addEventListener('change', () => {
    // Отпустили ползунок — сразу сохраняем на диск, чтобы размер не потерялся.
    if (window.keeper) {
      if (!DATA.pet) DATA.pet = {};
      DATA.pet.size = normalizePetSize(input.value);
      saveDataNow();
    }
  });
}

/* ================= настройки нейросети ================= */

let aiKeyState = { encryptionAvailable: true, hasKey: false, keyError: '' };
let aiBusy = false;
let clearKeyArmed = false;
let clearKeyTimer = null;
let aiModeLast = null;

function aiFormElements() {
  return {
    openrouter: document.getElementById('ai-mode-openrouter'),
    custom: document.getElementById('ai-mode-custom'),
    model: document.getElementById('ai-model'),
    modelSelect: document.getElementById('ai-model-select'),
    openrouterModelField: document.getElementById('ai-openrouter-model-field'),
    customModelField: document.getElementById('ai-custom-model-field'),
    baseUrl: document.getElementById('ai-base-url'),
    urlField: document.getElementById('ai-url-field'),
    key: document.getElementById('ai-key'),
    keyHint: document.getElementById('ai-key-hint'),
    modeHint: document.getElementById('ai-mode-hint'),
    save: document.getElementById('ai-save'),
    test: document.getElementById('ai-test'),
    clear: document.getElementById('ai-clear-key'),
    status: document.getElementById('ai-status')
  };
}

function setAiStatus(text, kind) {
  const elStatus = document.getElementById('ai-status');
  if (!elStatus) return;
  elStatus.textContent = text || '';
  elStatus.classList.toggle('is-ok', kind === 'is-ok');
  elStatus.classList.toggle('is-error', kind === 'is-error');
}

function normalizeBaseUrlForForm(text) {
  let url;
  try {
    url = new URL(text);
  } catch (err) {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
  let pathname = url.pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  return url.origin + pathname;
}

function updateAiKeyUi() {
  const f = aiFormElements();
  if (!f.key) return;
  const has = aiKeyState.hasKey;
  f.key.placeholder = has ? 'Ключ сохранён — оставьте пустым, чтобы не менять' : 'Вставьте ключ';
  f.clear.disabled = aiBusy || (!has && !aiKeyState.keyError);
  f.clear.textContent = clearKeyArmed ? 'Точно очистить?' : 'Очистить ключ';

  let hint = '';
  if (!aiKeyState.encryptionAvailable) {
    hint = 'Шифрование Windows недоступно — ключ сохранить не получится.';
  } else if (aiKeyState.keyError) {
    hint = aiKeyState.keyError + ' Введите ключ заново.';
  } else if (has) {
    hint = 'Ключ сохранён и зашифрован средствами Windows.';
  } else {
    hint = 'Ключ хранится только на этом компьютере в зашифрованном виде.';
  }
  f.keyHint.textContent = hint;
}

// В списке ровно пять бесплатных моделей. Если в старом файле сохранена
// другая модель, показываем её отдельным пунктом, чтобы не подменить молча.
function setAiModelSelect(value) {
  const f = aiFormElements();
  if (!f.modelSelect) return;
  for (const option of Array.from(f.modelSelect.querySelectorAll('option[data-saved]'))) {
    option.remove();
  }
  const model = typeof value === 'string' ? value.trim() : '';
  if (!model) {
    if (f.modelSelect.options.length) f.modelSelect.selectedIndex = 0;
    return;
  }
  const exists = Array.from(f.modelSelect.options).some((option) => option.value === model);
  if (!exists) {
    const option = document.createElement('option');
    option.value = model;
    option.textContent = 'Сохранённая модель — ' + model;
    option.dataset.saved = 'true';
    f.modelSelect.append(option);
  }
  f.modelSelect.value = model;
}

function updateAiModeUi() {
  const f = aiFormElements();
  if (!f.custom) return;
  const custom = f.custom.checked;
  const modeNow = custom ? 'custom' : 'openrouter';

  // При переключении режима переносим выбранную модель, чтобы поле не было пустым.
  if (aiModeLast && aiModeLast !== modeNow) {
    if (modeNow === 'custom' && f.modelSelect && f.modelSelect.value) {
      f.model.value = f.modelSelect.value;
    } else if (modeNow === 'openrouter' && f.modelSelect) {
      const typed = f.model.value.trim();
      if (typed && Array.from(f.modelSelect.options).some((option) => option.value === typed)) {
        f.modelSelect.value = typed;
      }
    }
  }
  aiModeLast = modeNow;

  f.urlField.hidden = !custom;
  if (f.openrouterModelField) f.openrouterModelField.hidden = custom;
  if (f.customModelField) f.customModelField.hidden = !custom;
  f.model.placeholder = custom
    ? 'например, llama-3.3-70b-versatile'
    : DEFAULT_DATA.ai.model;
  f.modeHint.textContent = custom
    ? 'Своя: подойдёт любой сервис с OpenAI-совместимым API (OpenRouter, Groq, DeepSeek, локальная Ollama). Адрес и модель обязательны, ключ — если его требует сервис.'
    : 'Основной: OpenRouter и одна из пяти бесплатных моделей из списка. Ключ создаётся на openrouter.ai → API Keys; пошагово — во вкладке «Инструкция». Без ключа питомец не сможет отвечать. Ошибка 403 обычно значит ограничение доступа из вашей сети или региона (нужен VPN), а 429 — что бесплатная модель перегружена: попробуйте позже или выберите другую.';
  updateAiKeyUi();
}

function fillAiForm() {
  const f = aiFormElements();
  if (!f.model) return;
  const config = DATA.ai || DEFAULT_DATA.ai;
  const mode = config.mode === 'custom' ? 'custom' : 'openrouter';
  const model = typeof config.model === 'string' ? config.model : DEFAULT_DATA.ai.model;
  f.openrouter.checked = mode === 'openrouter';
  f.custom.checked = mode === 'custom';
  f.model.value = model;
  if (mode === 'openrouter') {
    setAiModelSelect(model);
  } else {
    // В своём режиме список скрыт: оставляем в нём только пять стандартных
    // моделей, а сохранённую свою показываем в текстовом поле.
    setAiModelSelect('');
    if (f.modelSelect && Array.from(f.modelSelect.options).some((option) => option.value === model)) {
      f.modelSelect.value = model;
    }
  }
  f.baseUrl.value = typeof config.baseUrl === 'string' ? config.baseUrl : '';
  aiModeLast = mode;
  updateAiModeUi();
}

function setAiBusy(busy) {
  aiBusy = busy;
  const f = aiFormElements();
  f.save.disabled = busy;
  f.test.disabled = busy;
  updateAiKeyUi();
}

async function refreshAiStatus() {
  if (!window.keeper || !window.keeper.aiStatus) {
    updateAiKeyUi();
    return aiKeyState;
  }
  try {
    const status = await window.keeper.aiStatus();
    aiKeyState = {
      encryptionAvailable: !status || status.encryptionAvailable !== false,
      hasKey: !!(status && status.hasKey),
      keyError: (status && status.keyError) || ''
    };
  } catch (err) {
    aiKeyState = {
      encryptionAvailable: false,
      hasKey: false,
      keyError: err && err.message ? err.message : ''
    };
  }
  updateAiKeyUi();
  return aiKeyState;
}

// Проверка полей формы до сохранения. В главном процессе проверка повторяется:
// DATA.ai можно сохранить только через эту форму, но старый файл тоже не должен
// ломать запрос.
function collectAiConfig() {
  const f = aiFormElements();
  const mode = f.custom.checked ? 'custom' : 'openrouter';
  const model = (mode === 'custom' ? f.model.value : (f.modelSelect ? f.modelSelect.value : '')).trim();
  if (!model) {
    return {
      ok: false,
      error: mode === 'custom' ? 'Укажите название модели.' : 'Выберите модель из списка.'
    };
  }
  if (model.length > 200 || /[\r\n]/.test(model)) {
    return { ok: false, error: 'Название модели слишком длинное или содержит перевод строки.' };
  }

  let baseUrl = f.baseUrl.value.trim();
  if (mode === 'custom') {
    if (!baseUrl) return { ok: false, error: 'Укажите адрес API.' };
    const normalized = normalizeBaseUrlForForm(baseUrl);
    if (!normalized) {
      return {
        ok: false,
        error: 'Адрес API должен начинаться с http:// или https:// и не содержать логин или параметры.'
      };
    }
    baseUrl = normalized;
  } else if (baseUrl.length > 500 || /[\r\n]/.test(baseUrl)) {
    return { ok: false, error: 'Адрес API слишком длинный или содержит перевод строки.' };
  }

  return { ok: true, config: { mode: mode, baseUrl: baseUrl, model: model } };
}

async function saveAiSettings() {
  if (!window.keeper || aiBusy) return;
  const f = aiFormElements();
  const checked = collectAiConfig();
  if (!checked.ok) {
    setAiStatus(checked.error, 'is-error');
    return;
  }

  const key = f.key.value.trim();
  if (key && (key.length > 4096 || /\s/.test(key))) {
    setAiStatus('Ключ должен быть одной строкой без пробелов и переводов строк.', 'is-error');
    return;
  }
  if (key && !aiKeyState.encryptionAvailable) {
    setAiStatus('Шифрование Windows недоступно — ключ не сохранён.', 'is-error');
    return;
  }

  setAiBusy(true);
  f.save.textContent = 'Сохраняю…';
  setAiStatus('', '');
  try {
    if (key) {
      const keyResult = await window.keeper.aiSetKey(key);
      if (!keyResult || !keyResult.ok) {
        setAiStatus(keyResult && keyResult.error ? keyResult.error : 'Не удалось сохранить ключ.', 'is-error');
        return;
      }
      f.key.value = '';
      await refreshAiStatus();
    }

    DATA.ai = checked.config;
    f.baseUrl.value = checked.config.baseUrl;
    if (checked.config.mode === 'openrouter') {
      // После сохранения стандартной модели убираем из списка временный пункт
      // старой сохранённой модели, если он был добавлен при открытии формы.
      setAiModelSelect(checked.config.model);
    }
    clearTimeout(saveTimer);
    saveTimer = null;
    const saved = await window.keeper.save(DATA);
    if (saved === false) {
      setAiStatus('Не удалось записать настройки на диск.', 'is-error');
      return;
    }
    await reloadData();
    aiNotice = '';
    if (!aiPending) renderChat();

    await refreshAiStatus();
    let keyNote = ' Ключ не задан — для своей модели без ключа это нормально.';
    if (aiKeyState.hasKey) {
      keyNote = ' Ключ зашифрован и сохранён.';
    } else if (checked.config.mode === 'openrouter') {
      keyNote = ' Ключ пока не задан — без него питомец отвечать не сможет.';
    }
    setAiStatus('Настройки сохранены.' + keyNote, 'is-ok');
  } catch (err) {
    setAiStatus('Не удалось сохранить: ' + (err && err.message ? err.message : String(err)), 'is-error');
  } finally {
    f.save.textContent = 'Сохранить';
    setAiBusy(false);
  }
}

async function testAiConnection() {
  if (!window.keeper || aiBusy) return;
  const f = aiFormElements();
  const checked = collectAiConfig();
  if (!checked.ok) {
    setAiStatus(checked.error, 'is-error');
    return;
  }
  const key = f.key.value.trim();
  if (key && (key.length > 4096 || /\s/.test(key))) {
    setAiStatus('Ключ должен быть одной строкой без пробелов и переводов строк.', 'is-error');
    return;
  }

  setAiBusy(true);
  f.test.textContent = 'Проверяю…';
  setAiStatus('Проверяю связь…', '');
  try {
    const result = await window.keeper.aiTest(checked.config, key);
    if (result && result.ok) {
      setAiStatus('Связь есть: модель «' + checked.config.model + '» ответила.', 'is-ok');
    } else {
      setAiStatus('Не получилось: ' + (result && result.error ? result.error : 'неизвестная ошибка'), 'is-error');
    }
  } catch (err) {
    setAiStatus('Не получилось: ' + (err && err.message ? err.message : String(err)), 'is-error');
  } finally {
    f.test.textContent = 'Проверить связь';
    setAiBusy(false);
  }
}

async function clearAiKey() {
  if (!window.keeper || aiBusy) return;
  const f = aiFormElements();

  if (!clearKeyArmed) {
    clearKeyArmed = true;
    updateAiKeyUi();
    clearTimeout(clearKeyTimer);
    clearKeyTimer = setTimeout(() => {
      clearKeyArmed = false;
      updateAiKeyUi();
    }, 4000);
    return;
  }

  clearTimeout(clearKeyTimer);
  clearKeyArmed = false;
  setAiBusy(true);
  try {
    const result = await window.keeper.aiClearKey();
    if (!result || !result.ok) {
      setAiStatus('Не удалось очистить ключ: ' + (result && result.error ? result.error : 'неизвестная ошибка'), 'is-error');
      return;
    }
    f.key.value = '';
    await refreshAiStatus();
    if (!aiPending && aiNotice) {
      aiNotice = '';
      renderChat();
    }
    setAiStatus('Ключ очищен.', 'is-ok');
  } catch (err) {
    setAiStatus('Не удалось очистить ключ: ' + (err && err.message ? err.message : String(err)), 'is-error');
  } finally {
    setAiBusy(false);
    updateAiKeyUi();
  }
}

function wireAiSettings() {
  const f = aiFormElements();
  if (!f.save) return;
  fillAiForm();

  if (!window.keeper) {
    f.save.disabled = true;
    f.test.disabled = true;
    f.clear.disabled = true;
    setAiStatus('Настройки нейросети работают только в приложении.', 'is-error');
    return;
  }

  f.openrouter.addEventListener('change', updateAiModeUi);
  f.custom.addEventListener('change', updateAiModeUi);
  f.save.addEventListener('click', saveAiSettings);
  f.test.addEventListener('click', testAiConnection);
  f.clear.addEventListener('click', clearAiKey);
  refreshAiStatus();
}

/* ================= инструкция ================= */

function wireGuide() {
  const button = document.getElementById('guide-open-settings');
  if (!button) return;
  button.addEventListener('click', () => {
    const item = document.querySelector('.nav-item[data-screen="settings"]');
    if (item) item.click();
  });
}

/* ================= запуск ================= */

function handleAiState(state) {
  if (!state) return;
  aiPending = state.pending === true;
  aiNotice = state.pending ? '' : (state.error || '');
  if (!chatSending) renderChat();
}

function renderAll() {
  applyTheme();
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
        await refreshCustomAssets();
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
      const current = DATA.pets.find((pet) => pet && pet.current);
      if (current && current.name && DATA.pet.name !== current.name) {
        DATA.pet.name = current.name;
        migrated = true;
      }
      if (DATA.theme !== 'dark' && DATA.theme !== 'light') {
        DATA.theme = DEFAULT_DATA.theme;
        migrated = true;
      }
      if (!DATA.pet || typeof DATA.pet !== 'object') DATA.pet = JSON.parse(JSON.stringify(DEFAULT_DATA.pet));
      const petSize = normalizePetSize(DATA.pet.size);
      if (DATA.pet.size !== petSize) {
        DATA.pet.size = petSize;
        migrated = true;
      }
      // Старый файл не знает про настройки нейросети — добавляем образец.
      // Ключ сюда не входит: он лежит отдельно в зашифрованном виде.
      if (!DATA.ai || typeof DATA.ai !== 'object') {
        DATA.ai = JSON.parse(JSON.stringify(DEFAULT_DATA.ai));
        migrated = true;
      }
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

    // «Печатает…» и ошибки нейросети: их присылает главный процесс.
    window.keeper.onAiState((state) => handleAiState(state));
  }

  await refreshCustomAssets();
  wireNav();
  wireChat();
  wireVoice();
  wireKnowledge();
  wireCapsule();
  wirePets();
  wireTheme();
  wirePetSize();
  wireAiSettings();
  wireGuide();
  renderAll();
}

boot();
