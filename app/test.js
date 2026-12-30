// Проверка хранилища без человека.
// Запуск: electron . --ui-test
//
// Что делает: печатает состояние файла ДО правок, потом в окне меняет одну
// галочку «делиться» и отправляет сообщение, ждёт записи на диск и печатает
// состояние ПОСЛЕ. Запустив второй раз, видно, пережили ли правки перезапуск.

function summary(data) {
  if (!data || !Array.isArray(data.records)) return null;
  return {
    records: data.records.length,
    firstShare: data.records.length ? data.records[0].shareable : null,
    messages: Array.isArray(data.messages) ? data.messages.length : null
  };
}

async function runUiTest({ mainWindow, app, store }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  await wait(2500); // дать окну загрузиться и отрисоваться

  console.log('TEST: file=' + store.file());
  console.log('TEST: before=' + JSON.stringify(summary(store.load())));

  await mainWindow.webContents.executeJavaScript(`
    document.querySelector('[data-screen="knowledge"]').click();
    document.querySelector('#records .share input').click();
    document.querySelector('[data-screen="chat"]').click();
    document.getElementById('chat-input').value = 'Проверка записи на диск';
    document.getElementById('chat-send').click();
    true;
  `);

  await wait(1500); // ждём отложенную запись

  console.log('TEST: after=' + JSON.stringify(summary(store.load())));
  app.quit();
}

// Проверка памяти: поиск по словам и выдача найденного в разговоре.
// Запуск: electron . --memory-test
async function runMemoryTest({ mainWindow, app }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  await wait(2500);

  const result = await mainWindow.webContents.executeJavaScript(`(() => {
    document.querySelector('[data-screen="chat"]').click();

    document.getElementById('chat-input').value = 'что помогло со сроками отчёта';
    document.getElementById('chat-send').click();

    const cards = document.querySelectorAll('.memory-card');
    const last = cards[cards.length - 1];

    const afterSearch = {
      cards: cards.length,
      head: last.querySelector('.memory-head').textContent,
      titles: Array.from(last.querySelectorAll('.memory-title')).map((n) => n.textContent),
      foot: Array.from(last.querySelectorAll('.memory-foot')).map((n) => n.textContent)
    };

    return { afterSearch };
  })()`);

  console.log('MEMORY: search=' + JSON.stringify(result.afterSearch));

  // Снимок карточки поиска — чтобы проверить её глазами.
  // Окно поднимаем наверх: скрытое окно не перерисовывается и снимок будет старым.
  mainWindow.show();
  mainWindow.focus();
  await wait(500);

  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const image = await mainWindow.webContents.capturePage();
  const file = path.join(os.tmpdir(), 'keeper_memory_search.png');
  fs.writeFileSync(file, image.toPNG());
  console.log('SHOT: ' + file);

  const afterAll = await mainWindow.webContents.executeJavaScript(`(() => {
    document.getElementById('memory-all').click();
    const all = document.querySelectorAll('.memory-card');
    const allLast = all[all.length - 1];

    // Заодно проверяем, что поиск в «Знаниях» работает тем же модулем.
    document.querySelector('[data-screen="knowledge"]').click();
    const box = document.getElementById('search');
    box.value = 'срок';
    box.dispatchEvent(new Event('input'));
    const found = document.querySelectorAll('#records .record').length;
    box.value = '';
    box.dispatchEvent(new Event('input'));
    const restored = document.querySelectorAll('#records .record').length;

    return {
      cards: all.length,
      head: allLast.querySelector('.memory-head').textContent,
      items: allLast.querySelectorAll('.memory-item').length,
      knowledgeFound: found,
      knowledgeRestored: restored
    };
  })()`);

  console.log('MEMORY: all=' + JSON.stringify(afterAll));
  app.quit();
}

// Проверка оценки и коллекции: опыт, стадия, веса записей, карточки питомцев.
// Запуск: electron . --progress-test
async function runProgressTest({ mainWindow, app }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  await wait(2500);

  const result = await mainWindow.webContents.executeJavaScript(`(() => {
    const xp = PROGRESS.totalXp(DATA.records);
    const stage = PROGRESS.stageFor(xp);

    const perRecord = PROGRESS.scoreAll(DATA.records).map((item) => ({
      title: item.record.title,
      total: item.score.total,
      novelty: item.score.novelty,
      concreteness: item.score.concreteness,
      verifiability: item.score.verifiability,
      applicability: item.score.applicability
    }));

    document.querySelector('[data-screen="pets"]').click();
    const cards = document.querySelectorAll('.pet-card');

    return {
      xp: xp,
      stage: stage.name,
      stageIndex: stage.index,
      next: stage.nextName,
      nextFrom: stage.nextFrom,
      perRecord: perRecord,
      petCards: cards.length,
      lockedCards: document.querySelectorAll('.pet-card.locked').length,
      currentBadge: (document.querySelector('.badge-now') || {}).textContent
    };
  })()`);

  console.log('PROGRESS: ' + JSON.stringify(result));
  app.quit();
}

// Проверка знаний: правка, новая запись, удаление в два клика, сохранность
// черновика при поиске, пересчёт опыта и капсулы, совпадение диска с памятью.
// Запуск: electron . --knowledge-test
//
// Тест возвращает записи в исходное состояние: после прогона файл не испорчен.
async function runKnowledgeTest({ mainWindow, app, store }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  await wait(2500);

  let result = null;

  try {
    // Открываем форму правки и снимаем её отдельным шагом:
    // снимок делает главный процесс, а не страница.
    await mainWindow.webContents.executeJavaScript(`
      document.querySelector('[data-screen="knowledge"]').click();
      const editButton = document.querySelector('#records .link-btn');
      if (editButton) editButton.click();
      true;
    `);
    await wait(300);

    mainWindow.show();
    mainWindow.focus();
    await wait(300);

    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const image = await mainWindow.webContents.capturePage();
    const shot = path.join(os.tmpdir(), 'keeper_knowledge_edit.png');
    fs.writeFileSync(shot, image.toPNG());
    console.log('SHOT: ' + shot);

    result = await mainWindow.webContents.executeJavaScript(`(async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

      const out = { checks: [] };
      const check = (name, ok, extra) => {
        out.checks.push({ name: name, ok: !!ok, extra: extra });
      };

      // Счётчики разделов капсулы в том же виде, как их считает приложение.
      const caps = () => DATA.capsule.map((s) => s.name + '=' + capsuleCount(s)).join(' ');

      document.querySelector('[data-screen="knowledge"]').click();

      const first = DATA.records[0];
      out.recordsBefore = DATA.records.length;
      out.xpBefore = PROGRESS.totalXp(DATA.records);
      out.capsuleBefore = caps();

      if (!first) {
        out.emptyList = true;
        out.signature = [];
        return out;
      }

      const original = { title: first.title, body: first.body, section: first.section };

      // 1. Правка: форма уже открыта, меняем заголовок и текст.
      const form = document.querySelector('#record-editor .record-form');
      check('форма открыта', !!form);
      const fields = form.querySelectorAll('input, textarea');
      fields[0].value = 'TEST-EDITED';
      fields[1].value = 'Текст после правки';
      form.querySelector('.btn-primary').click();
      await wait(200);
      check('правка в данных', first.title === 'TEST-EDITED', first.title);
      check('правка на экране',
        document.querySelector('#records .record-title').textContent === 'TEST-EDITED');

      // 2. Черновик не пропадает, пока набираешь поиск.
      document.querySelector('#records .link-btn').click();
      await wait(100);
      const draft = document.querySelector('#record-editor .record-form');
      if (draft) {
        draft.querySelector('input').value = 'ЧЕРНОВИК';
        const box = document.getElementById('search');
        box.value = 'срок';
        box.dispatchEvent(new Event('input'));
        await wait(100);
        const still = document.querySelector('#record-editor .record-form');
        check('форма пережила поиск', !!still);
        check('черновик цел', !!still && still.querySelector('input').value === 'ЧЕРНОВИК');
        box.value = '';
        box.dispatchEvent(new Event('input'));
        await wait(100);
        const cancelDraft = document.querySelector('#record-editor .form-actions .btn:not(.btn-primary)');
        if (cancelDraft) cancelDraft.click();
        await wait(100);
      } else {
        check('форма пережила поиск', false, 'форма не открылась');
      }

      // 2.5. Сохранение при активном поиске: запись уходит из вида,
      // но приложение обязано сказать, что она сохранена.
      document.querySelector('#records .link-btn').click();
      await wait(100);
      const noteForm = document.querySelector('#record-editor .record-form');
      noteForm.querySelector('input').value = 'Скрытая правка';
      const searchBox = document.getElementById('search');
      searchBox.value = 'понедельник';
      searchBox.dispatchEvent(new Event('input'));
      await wait(100);
      document.querySelector('#record-editor .record-form .btn-primary').click();
      await wait(200);
      out.noteText = document.getElementById('records-note').textContent;
      check('сказано, что сохранённое скрыто', out.noteText.length > 0, out.noteText);
      searchBox.value = '';
      searchBox.dispatchEvent(new Event('input'));
      await wait(100);
      check('надпись снялась после сброса поиска',
        document.getElementById('records-note').textContent === '');

      // 3. Новая запись.
      document.getElementById('add-record').click();
      await wait(100);
      const addForm = document.querySelector('#record-editor .record-form');
      check('форма новой записи открыта', !!addForm);
      const addFields = addForm.querySelectorAll('input, textarea');
      addFields[0].value = 'TEST-NEW';
      addFields[1].value = 'Новая запись из теста';
      addForm.querySelector('.btn-primary').click();
      await wait(200);
      out.recordsAfterAdd = DATA.records.length;
      out.xpAfterAdd = PROGRESS.totalXp(DATA.records);
      check('запись добавлена', out.recordsAfterAdd === out.recordsBefore + 1);
      check('новая запись сверху',
        document.querySelector('#records .record-title').textContent === 'TEST-NEW');

      // Отмечаем новую запись «делиться» — иначе в капсулу она не попадёт
      // и пересчёт счётчиков не проверить.
      document.querySelector('#records .share input').click();
      await wait(150);
      out.capsuleAfterAdd = caps();
      check('новая запись в капсуле', out.capsuleAfterAdd !== out.capsuleBefore,
        out.capsuleBefore + ' -> ' + out.capsuleAfterAdd);

      // 4. Пустая запись не сохраняется.
      document.getElementById('add-record').click();
      await wait(100);
      const emptyForm = document.querySelector('#record-editor .record-form');
      emptyForm.querySelector('.btn-primary').click();
      await wait(100);
      out.emptyError = (document.querySelector('.form-error') || {}).textContent;
      check('пустая не сохранена', DATA.records.length === out.recordsAfterAdd);
      check('причина показана', !!out.emptyError);
      const cancelEmpty = document.querySelector('#record-editor .form-actions .btn:not(.btn-primary)');
      if (cancelEmpty) cancelEmpty.click();
      await wait(100);
      check('форма закрылась', !document.querySelector('#record-editor .record-form'));

      // 5. Удаление в два клика.
      const del = document.querySelector('#records .link-danger');
      del.click();
      out.armedText = del.textContent;
      check('первый клик спросил', DATA.records.length === out.recordsAfterAdd);
      del.click();
      await wait(200);
      out.recordsAfterDelete = DATA.records.length;
      out.xpAfterDelete = PROGRESS.totalXp(DATA.records);
      out.capsuleAfterDelete = caps();
      check('запись удалена', out.recordsAfterDelete === out.recordsBefore);
      check('опыт пересчитан', out.xpAfterDelete < out.xpAfterAdd,
        out.xpAfterAdd + ' -> ' + out.xpAfterDelete);
      check('капсула пересчитана', out.capsuleAfterDelete !== out.capsuleAfterAdd,
        out.capsuleAfterAdd + ' -> ' + out.capsuleAfterDelete);

      // 6. Длинное слово без пробелов не должно ломать список.
      first.title = 'LONG-' + 'я'.repeat(400);
      afterChange();
      await wait(100);
      const recordsBox = document.getElementById('records');
      out.longWordSizes = recordsBox.scrollWidth + ' / ' + recordsBox.clientWidth;
      check('длинное слово переносится',
        recordsBox.scrollWidth <= recordsBox.clientWidth + 1, out.longWordSizes);

      // 7. Возвращаем запись как была: тест не портит файл.
      first.title = original.title;
      first.body = original.body;
      first.section = original.section;
      afterChange();
      await wait(100);

      out.signature = DATA.records.map((r) => [r.title, r.section, r.body]);
      out.failed = out.checks.filter((c) => !c.ok).map((c) => c.name);
      return out;
    })()`);

    console.log('KNOWLEDGE: ' + JSON.stringify(result));

    // Снимок надписи «сохранено, но не видно»: проверяем раскладку.
    // Текст подставляем прямо в элемент — данные при этом не трогаем.
    await mainWindow.webContents.executeJavaScript(`
      document.getElementById('records-note').textContent =
        'Сохранено: «Скрытая правка» — сейчас не видно: мешает поиск или фильтр.';
      true;
    `);
    await wait(150);
    const noteImage = await mainWindow.webContents.capturePage();
    const noteShot = path.join(os.tmpdir(), 'keeper_knowledge_note.png');
    fs.writeFileSync(noteShot, noteImage.toPNG());
    console.log('SHOT: ' + noteShot);

    await wait(1200); // ждём отложенную запись на диск
    const disk = store.load();
    const diskRecords = disk && Array.isArray(disk.records)
      ? disk.records.map((r) => [r.title, r.section, r.body])
      : null;

    console.log('KNOWLEDGE: disk=' + JSON.stringify({
      summary: summary(disk),
      diskMatchesScreen: JSON.stringify(diskRecords) === JSON.stringify(result.signature)
    }));
  } catch (err) {
    console.log('KNOWLEDGE: FAILED ' + (err && err.message ? err.message : err));
  } finally {
    app.quit();
  }
}

// Проверка капсулы: сборка архива, состав, обратное чтение, пустой случай.
// Запуск: electron . --capsule-test
async function runCapsuleTest({ mainWindow, app, store }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const JSZip = require('jszip');
  const { buildCapsule } = require('./capsule');

  const checks = [];
  const check = (name, ok, extra) => checks.push({ name: name, ok: !!ok, extra: extra });

  try {
    await wait(2500);

    // Что видит человек на экране капсулы.
    const ui = await mainWindow.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-screen="capsule"]').click();
      return {
        buttonDisabled: document.getElementById('capsule-save').disabled,
        summary: document.getElementById('capsule-summary').textContent,
        rows: Array.from(document.querySelectorAll('#capsule-rows .cap-row'))
          .map((row) => row.textContent),
        hasExport: typeof window.keeper.exportCapsule === 'function'
      };
    })()`);

    check('мост экспорта подключён', ui.hasExport);
    check('в сводке есть число', /\d/.test(ui.summary), ui.summary);
    check('в сводке нет двойного числа', !/\d+\s+\d+/.test(ui.summary), ui.summary);
    check('разделов капсулы шесть', ui.rows.length === 6, ui.rows.length);

    // Отмеченных записей может не оказаться (например, после --ui-test).
    // Для проверки выгрузки отмечаем одну в памяти: на диск это не пишется.
    const prepared = await mainWindow.webContents.executeJavaScript(`(() => {
      if (!DATA.records.some((r) => r.shareable) && DATA.records.length) {
        DATA.records[0].shareable = true;
        renderCapsule();
      }
      return {
        marked: DATA.records.filter((r) => r.shareable).length,
        disabled: document.getElementById('capsule-save').disabled
      };
    })()`);

    check('есть что выгружать', prepared.marked > 0, prepared.marked);
    check('кнопка доступна, когда есть записи', prepared.disabled === false);

    // Данные берём с экрана: именно они уходят в экспорт.
    const data = await mainWindow.webContents.executeJavaScript(
      `JSON.parse(JSON.stringify(DATA))`);
    check('данные прочитаны', !!data && Array.isArray(data.records));
    if (!data) throw new Error('нет данных на экране');

    // Полный путь: нажатие кнопки → сборка → запись → надпись в окне.
    const file = process.env.KEEPER_CAPSULE_TEST_PATH ||
      path.join(os.tmpdir(), 'keeper_capsule_test.zip');
    check('место для проверки задано', !!process.env.KEEPER_CAPSULE_TEST_PATH);

    // Экспорт не должен ничего писать в файл данных.
    const dataFile = store.file();
    const look = () => (fs.existsSync(dataFile)
      ? fs.statSync(dataFile).size + ':' + fs.statSync(dataFile).mtimeMs
      : 'нет');
    const dataBefore = look();

    if (fs.existsSync(file)) fs.unlinkSync(file);
    await mainWindow.webContents.executeJavaScript(
      `document.getElementById('capsule-save').click()`);

    let resultText = '';
    for (let i = 0; i < 40 && !resultText; i += 1) {
      await wait(150);
      resultText = await mainWindow.webContents.executeJavaScript(
        `document.getElementById('capsule-result').textContent`);
    }

    check('файл появился на диске', fs.existsSync(file));
    check('в окне сказано, что сохранено',
      resultText.indexOf('Сохранено:') === 0, resultText);
    check('в надписи путь к файлу', resultText.indexOf(file) !== -1);

    const saveDisabled = await mainWindow.webContents.executeJavaScript(
      `document.getElementById('capsule-save').disabled`);
    check('кнопка снова доступна', saveDisabled === false);
    check('экспорт не тронул файл данных', look() === dataBefore, look());

    mainWindow.show();
    mainWindow.focus();
    await wait(600);
    const shot = await mainWindow.webContents.capturePage();
    const shotPath = path.join(os.tmpdir(), 'keeper_capsule.png');
    fs.writeFileSync(shotPath, shot.toPNG());

    // Факт, а не лог: zip начинается с байтов PK.
    const head = fs.readFileSync(file).subarray(0, 2).toString('latin1');
    check('это zip по сигнатуре', head === 'PK', head);
    check('файл не пустой', fs.statSync(file).size > 200, fs.statSync(file).size);

    const reopened = await JSZip.loadAsync(fs.readFileSync(file));
    const names = Object.keys(reopened.files);
    check('есть manifest.json', names.indexOf('manifest.json') !== -1);
    check('есть digest.md', names.indexOf('digest.md') !== -1);

    const manifest = JSON.parse(await reopened.file('manifest.json').async('string'));
    const digest = await reopened.file('digest.md').async('string');

    const enabled = data.capsule.filter((s) => s.enabled && s.section);
    const expected = data.records.filter((r) => {
      if (r.shareable !== true) return false;
      return enabled.some((s) => s.section === r.section);
    });

    check('счётчик совпадает с отмеченными',
      manifest.totalRecords === expected.length,
      manifest.totalRecords + ' / ' + expected.length);
    check('формат в паспорте', manifest.format === 'experience-keeper-capsule');
    check('права отмечены',
      !!manifest.rights && manifest.rights.shareableOnly === true);

    let lines = 0;
    let allShareable = true;
    const titles = [];

    for (const section of manifest.sections) {
      if (!section.records) continue;
      const text = await reopened.file(section.file).async('string');
      for (const line of text.trim().split('\n')) {
        const record = JSON.parse(line);
        lines += 1;
        if (record.shareable !== true) allShareable = false;
        titles.push(record.title);
      }
    }

    check('в jsonl только отмеченные', allShareable);
    check('строк столько же, сколько в паспорте',
      lines === manifest.totalRecords, lines + ' / ' + manifest.totalRecords);

    const missing = titles.filter((title) => digest.indexOf(title) === -1);
    check('в выжимке все заголовки', missing.length === 0, missing.join(', '));

    // Запись без галочки не должна всплыть в выжимке.
    const hidden = data.records.filter(
      (r) => r.shareable !== true && titles.indexOf(r.title) === -1);
    const leakedTitles = hidden.filter((r) => digest.indexOf(r.title) !== -1);
    check('неотмеченные не попали в выжимку',
      leakedTitles.length === 0, leakedTitles.map((r) => r.title).join(', '));

    const excluded = data.capsule.filter((s) => !s.enabled && s.section);
    const leaked = excluded.filter((s) => names.indexOf(s.key + '.jsonl') !== -1);
    check('выключенные разделы не попали',
      leaked.length === 0, leaked.map((s) => s.name).join(', '));

    // Пустой случай: ни одной отмеченной записи.
    const noneShared = JSON.parse(JSON.stringify(data));
    for (const record of noneShared.records) record.shareable = false;

    const empty = await buildCapsule(noneShared);
    const emptyZip = await JSZip.loadAsync(empty.buffer);
    const emptyNames = Object.keys(emptyZip.files).sort();
    const emptyDigest = await emptyZip.file('digest.md').async('string');

    check('пустая капсула собирается', empty.manifest.totalRecords === 0);
    check('в пустой только паспорт и выжимка',
      emptyNames.join(',') === 'digest.md,manifest.json', emptyNames.join(','));
    check('в пустой выжимке сказано, что пусто',
      emptyDigest.indexOf('нет записей') !== -1);

    // Файл, сохранённый до появления поля section: разделы не должны выпасть.
    const legacy = JSON.parse(JSON.stringify(data));
    for (const section of legacy.capsule) delete section.section;
    const legacyBuilt = await buildCapsule(legacy);
    check('старый формат данных собирается',
      legacyBuilt.manifest.totalRecords === expected.length,
      legacyBuilt.manifest.totalRecords + ' / ' + expected.length);

    console.log('CAPSULE: ' + JSON.stringify({
      file: file,
      size: fs.statSync(file).size,
      shot: shotPath,
      totalRecords: manifest.totalRecords,
      files: names,
      checks: checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name)
    }));
  } catch (err) {
    console.log('CAPSULE: FAILED ' + (err && err.message ? err.message : err) +
      ' checks=' + JSON.stringify(checks));
  } finally {
    app.quit();
  }
}

// Проверка питомца на столе: неподвижные подложки на каждый монитор, плавная
// ходьба через requestAnimationFrame, замирание под курсором, перетаскивание
// (в том числе через границу мониторов с разным масштабом), посадка, пузырь
// чата, запись и синхронизация сообщений, «Открыть полностью», выключение
// ходьбы настройкой.
// Запуск: electron . --pet-test
async function runPetTest({ app, store, getMain, getPetWindows, petState, syncPetMouseAt }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { screen } = require('electron');
  // Снимок файлов данных до проверки: даже при сбое посреди неё возвращаем
  // всё байт-в-байт (на свежем профиле файла ещё нет — его не должно остаться).
  const dataFile0 = store.file();
  const fileSnapshot = new Map();
  for (const file of [dataFile0, dataFile0 + '.petbak', dataFile0 + '.tmp', dataFile0 + '.broken']) {
    fileSnapshot.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
  }

  const checks = [];
  const check = (name, ok, extra) => checks.push({ name: name, ok: !!ok, extra: extra });

  const TEST_FROM_BUBBLE = 'Проверка с рабочего стола';
  const TEST_DOUBLE = 'Двойное нажатие';
  const TEST_RACE_MAIN = 'Гонка: из окна';
  const TEST_RACE_PET = 'Гонка: из пузыря';
  const TEST_EDIT_PET = 'Сообщение при открытой форме';
  const TEST_EDIT_TITLE = 'Проверка с рабочим столом (правка)';

  let sitPath = '';
  let shotPath = '';
  let dragPath = '';
  let initialMessages = 0;

  // Живые подложки: по одной на монитор.
  const liveEntries = () => (getPetWindows() || []).filter((e) => e && !e.win.isDestroyed());
  const boundsSnapshot = () => liveEntries().map((e) => ({
    id: e.displayId,
    bounds: JSON.stringify(e.win.getBounds())
  }));
  const boundsUnchanged = (snapshot) => {
    const now = liveEntries();
    return snapshot.every((item) => {
      const e = now.find((x) => x.displayId === item.id);
      return !!e && JSON.stringify(e.win.getBounds()) === item.bounds;
    });
  };

  // Что показывает подложка: где её питомец в CSS-пикселях окна и в физических
  // пикселях экрана. Скрытый питомец (display:none) считается невидимым.
  const readView = async (entry) => {
    const raw = await entry.win.webContents.executeJavaScript(`(() => {
      const el = document.getElementById('pet');
      const box = el.getBoundingClientRect();
      const b = document.getElementById('bubble');
      const bbox = b.getBoundingClientRect();
      return {
        shown: el.style.display !== 'none' && box.width > 0,
        left: box.left, top: box.top, right: box.right, bottom: box.bottom,
        width: box.width, height: box.height,
        walking: el.classList.contains('is-walking'),
        sitting: el.classList.contains('is-sitting'),
        dragging: el.classList.contains('is-dragging'),
        bubbleHidden: b.hidden,
        bubble: {
          top: Math.round(bbox.top), bottom: Math.round(bbox.bottom),
          left: Math.round(bbox.left), right: Math.round(bbox.right)
        },
        w: innerWidth, h: innerHeight
      };
    })()`);
    const info = entry.info;
    const scale = info.scale || 1;
    return {
      entry: entry,
      info: info,
      shown: raw.shown,
      raw: raw,
      phys: {
        left: info.work.x + raw.left * scale,
        top: info.work.y + raw.top * scale,
        right: info.work.x + raw.right * scale,
        bottom: info.work.y + raw.bottom * scale,
        width: raw.width * scale,
        height: raw.height * scale
      }
    };
  };

  const petViews = async () => {
    const out = [];
    for (const entry of liveEntries()) out.push(await readView(entry));
    return out;
  };

  // Видимая часть питомца: объединение физических прямоугольников всех
  // подложек, которые его сейчас рисуют. На границе мониторов это две
  // подложки с одинаковыми физическими координатами.
  const petOnScreen = async () => {
    const views = (await petViews()).filter((v) => v.shown);
    if (!views.length) {
      return {
        left: NaN, top: NaN, right: NaN, bottom: NaN, width: 0, height: 0,
        count: 0, views: []
      };
    }
    const left = Math.min(...views.map((v) => v.phys.left));
    const top = Math.min(...views.map((v) => v.phys.top));
    const right = Math.max(...views.map((v) => v.phys.right));
    const bottom = Math.max(...views.map((v) => v.phys.bottom));
    return {
      left: left, top: top, right: right, bottom: bottom,
      width: right - left, height: bottom - top,
      count: views.length, views: views
    };
  };

  // Подложка, на которой лежит большая часть питомца (после доводки — его
  // единственный монитор).
  const activeView = async () => {
    const views = (await petViews()).filter((v) => v.shown);
    if (!views.length) return null;
    const areaOf = (v) => {
      const w = v.info.work;
      const ix = Math.max(0, Math.min(v.phys.right, w.x + w.width) - Math.max(v.phys.left, w.x));
      const iy = Math.max(0, Math.min(v.phys.bottom, w.y + w.height) - Math.max(v.phys.top, w.y));
      return ix * iy;
    };
    let best = views[0];
    let bestArea = areaOf(best);
    for (const v of views.slice(1)) {
      const area = areaOf(v);
      if (area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  };

  // Выполнить код в подложке, где сейчас виден питомец.
  const petJs = async (code) => {
    const view = await activeView();
    if (!view) throw new Error('питомец нигде не виден');
    return view.entry.win.webContents.executeJavaScript(code);
  };

  // Синтетические события мыши/указателя берегутся от настоящей мыши: в
  // проверке TEST_MOUSE включён в pet.js и события с isTrusted игнорируются.
  const hoverPet = async () => {
    const view = await activeView();
    if (!view) return null;
    await view.entry.win.webContents.executeJavaScript(`(() => {
      const box = document.getElementById('pet-body').getBoundingClientRect();
      document.dispatchEvent(new MouseEvent('mousemove', {
        clientX: Math.round(box.left + box.width / 2),
        clientY: Math.round(box.top + box.height / 2),
        bubbles: true
      }));
      return true;
    })()`);
    return view;
  };

  // Увести курсор в свободный угол каждой подложки: мышь точно вне питомца.
  const mouseAway = async () => {
    for (const entry of liveEntries()) {
      await entry.win.webContents.executeJavaScript(`(() => {
        const p = document.getElementById('pet').getBoundingClientRect();
        const points = [[4, 4], [innerWidth - 4, 4], [4, innerHeight - 4], [innerWidth - 4, innerHeight - 4]];
        for (const point of points) {
          const x = point[0];
          const y = point[1];
          if (x < p.left || x > p.right || y < p.top || y > p.bottom) {
            document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
            return true;
          }
        }
        return false;
      })()`);
    }
  };

  // Отправить указатель в подложку entry. screenX/screenY — в DIP её монитора.
  const sendPointer = async (entry, type, id, sx, sy, extra) => {
    await entry.win.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(new PointerEvent('${type}', Object.assign({
        bubbles: true, cancelable: true, pointerId: ${Number(id)}, pointerType: 'mouse',
        isPrimary: true, button: 0, buttons: ${type === 'pointerup' ? 0 : 1},
        clientX: 10, clientY: 10, screenX: ${sx}, screenY: ${sy}
      }, ${JSON.stringify(extra || {})})));
      return true;
    })()`);
  };

  // Потянуть питомца из подложки originView так, чтобы его левый верхний угол
  // физически оказался в (targetPhysX, targetPhysY). Кнопка остаётся нажатой —
  // отпускает dragRelease. Возвращает экранные координаты для отпускания.
  // Курсор ведём через центр питомца, как настоящая мышь: тогда после отпускания
  // он действительно над питомцем на той подложке, куда его перетащили.
  const dragToPhys = async (targetPhysX, targetPhysY, originView) => {
    const view = originView || await activeView();
    if (!view) throw new Error('нечего тащить: питомец не виден');
    const info = view.info;
    const scale = info.scale || 1;
    const start = view.phys;
    const half = (start.width || 0) / 2;
    const halfCss = half / scale;
    const toScreen = (physX, physY) => ({
      x: info.dipWorkX + (physX - info.work.x) / scale,
      y: info.dipWorkY + (physY - info.work.y) / scale
    });
    const base = toScreen(start.left + half, start.top + half);
    const end = toScreen(targetPhysX + half, targetPhysY + half);
    const sx = end.x;
    const sy = end.y;
    await view.entry.win.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      const ev = (type, x, y, buttons) => new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse',
        isPrimary: true, button: 0, buttons: buttons, clientX: ${halfCss}, clientY: ${halfCss},
        screenX: x, screenY: y
      });
      body.dispatchEvent(ev('pointerdown', ${base.x}, ${base.y}, 1));
      body.dispatchEvent(ev('pointermove', ${sx}, ${sy}, 1));
      return true;
    })()`);
    await wait(180);
    return {
      view: view, entry: view.entry, scale: scale, sx: sx, sy: sy,
      baseSx: base.x, baseSy: base.y, start: start
    };
  };

  const dragRelease = async (drag) => {
    await drag.entry.win.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse',
        isPrimary: true, button: 0, buttons: 0, clientX: 10, clientY: 10,
        screenX: ${drag.sx}, screenY: ${drag.sy}
      }));
      return true;
    })()`);
    await wait(520);
  };

  // Снимок области вокруг питомца и пузыря на той подложке, где питомец виден.
  const capturePetShot = async (file) => {
    const view = await activeView();
    const rect = await view.entry.win.webContents.executeJavaScript(`(() => {
      const p = document.getElementById('pet').getBoundingClientRect();
      let left = p.left, top = p.top, right = p.right, bottom = p.bottom;
      const b = document.getElementById('bubble');
      if (!b.hidden) {
        const bb = b.getBoundingClientRect();
        left = Math.min(left, bb.left);
        top = Math.min(top, bb.top);
        right = Math.max(right, bb.right);
        bottom = Math.max(bottom, bb.bottom);
      }
      const pad = 14;
      left = Math.max(0, Math.floor(left - pad));
      top = Math.max(0, Math.floor(top - pad));
      right = Math.min(innerWidth, Math.ceil(right + pad));
      bottom = Math.min(innerHeight, Math.ceil(bottom + pad));
      return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
    })()`);
    const image = await view.entry.win.webContents.capturePage(rect);
    fs.writeFileSync(file, image.toPNG());
  };

  const readBubble = () => petJs(`(() => {
    const b = document.getElementById('bubble');
    const box = b.getBoundingClientRect();
    const p = document.getElementById('pet').getBoundingClientRect();
    const close = document.getElementById('bubble-close').getBoundingClientRect();
    const hit = document.elementFromPoint(
      Math.round(close.left + close.width / 2),
      Math.round(close.top + close.height / 2));
    const rows = document.querySelectorAll('#bubble-list .bubble-msg');
    return {
      hidden: b.hidden,
      name: document.getElementById('bubble-name').textContent,
      input: !!document.getElementById('bubble-input'),
      sitting: document.getElementById('pet').classList.contains('is-sitting'),
      empty: !!document.querySelector('#bubble-list .bubble-empty'),
      last: rows.length ? rows[rows.length - 1].textContent : '',
      note: !document.getElementById('bubble-note').hidden,
      top: Math.round(box.top), bottom: Math.round(box.bottom),
      left: Math.round(box.left), right: Math.round(box.right),
      petTop: Math.round(p.top), petBottom: Math.round(p.bottom),
      w: innerWidth, h: innerHeight,
      closeHit: !!(hit && hit.closest('#bubble-close'))
    };
  })()`);

  const insideWindow = (b) => b.top >= 0 && b.bottom <= b.h && b.left >= 0 && b.right <= b.w;

  try {
    await wait(1500);

    const main = getMain();

    // Подложки показываются после загрузки страницы: на холодном старте это
    // может занять больше полутора секунд. Ждём, а не считаем по часам.
    let overlaysReady = false;
    for (let i = 0; i < 50 && !overlaysReady; i += 1) {
      const list = liveEntries();
      if (list.length && list.every((e) => e.win.isVisible())) overlaysReady = true;
      else await wait(200);
    }

    const displays = screen.getAllDisplays();
    const overlayList = liveEntries();
    check('подложка создана на каждый монитор',
      overlaysReady && overlayList.length === displays.length,
      overlayList.length + ' / ' + displays.length);
    check('подложки поверх всех окон',
      overlayList.length > 0 && overlayList.every((e) => e.win.isAlwaysOnTop()));
    const boundsFit = overlayList.every((entry) => {
      const display = displays.find((d) => d.id === entry.displayId);
      if (!display) return false;
      const b = entry.win.getBounds();
      return b.x === display.workArea.x && b.y === display.workArea.y &&
        b.width === display.workArea.width && b.height === display.workArea.height;
    });
    check('подложка занимает ровно рабочий стол монитора', boundsFit,
      JSON.stringify(overlayList.map((e) => ({ id: e.displayId, bounds: e.win.getBounds() }))));

    const initialBounds = boundsSnapshot();
    const primaryDisplay = screen.getPrimaryDisplay();
    const primaryEntry = overlayList.find((e) => e.displayId === primaryDisplay.id);
    const pWork = primaryEntry.info.work; // физический рабочий стол основного монитора
    const primaryScale = primaryEntry.info.scale;
    const petSizePhys = 150 * primaryScale; // 150 CSS px на основном мониторе
    const pArea = primaryDisplay.workArea;

    // ===== Размер и ходьба =====
    const firstPet = await petOnScreen();
    check('подложка рисует питомца одного физического размера',
      firstPet.count === 1 &&
      Math.abs(firstPet.width - petSizePhys) <= 1 &&
      Math.abs(firstPet.height - petSizePhys) <= 1,
      JSON.stringify({ width: firstPet.width, height: firstPet.height, ждали: petSizePhys }));

    const startX = firstPet.left;
    let moved = false;
    for (let i = 0; i < 60 && !moved; i += 1) {
      await wait(200);
      if (Math.abs((await petOnScreen()).left - startX) > 0.5) moved = true;
    }
    check('питомец пошёл', moved, startX + ' -> ' + (await petOnScreen()).left);
    check('главный процесс знает про шаг', petState.moving === true);

    // Плавность: смотрим, как питомец двигается по кадрам requestAnimationFrame.
    const walkerView = await activeView();
    const smooth = await walkerView.entry.win.webContents.executeJavaScript(`new Promise((resolve) => {
      const el = document.getElementById('pet');
      const samples = [];
      const t0 = performance.now();
      function frame(now) {
        const box = el.getBoundingClientRect();
        samples.push([now, box.left]);
        if (now - t0 < 1200) requestAnimationFrame(frame);
        else resolve(samples);
      }
      requestAnimationFrame(frame);
    })`);
    let smoothDist = 0;
    let movingFrames = 0;
    let fractional = 0;
    let maxStep = 0;
    for (let i = 1; i < smooth.length; i += 1) {
      const step = Math.abs(smooth[i][1] - smooth[i - 1][1]);
      smoothDist += step;
      if (step > 0.001) movingFrames += 1;
      if (step > maxStep) maxStep = step;
      if (Math.abs(smooth[i][1] - Math.round(smooth[i][1])) > 0.05) fractional += 1;
    }
    const smoothSpan = smooth.length > 1 ? smooth[smooth.length - 1][0] - smooth[0][0] : 0;
    check('ходьба идёт кадрами requestAnimationFrame',
      smooth.length >= 30 && smoothSpan >= 600 && smoothSpan <= 1800,
      'кадров=' + smooth.length + ' мс=' + Math.round(smoothSpan));
    check('ходьба плавная: дробные шаги без рывков',
      smoothDist >= 35 && smoothDist <= 110 && movingFrames >= smooth.length * 0.6 &&
      fractional >= 5 && maxStep <= 6,
      'путь=' + smoothDist.toFixed(1) + ' макс.шаг=' + maxStep.toFixed(2) +
      ' сдвигов=' + movingFrames + '/' + smooth.length + ' дробных=' + fractional);

    check('подложки не двигаются и не меняют размер при ходьбе',
      boundsUnchanged(initialBounds));
    const walkNow = await petOnScreen();
    check('во время ходьбы питомец в пределах рабочего стола',
      walkNow.count === 1 && walkNow.left >= pWork.x - 1 &&
      walkNow.right <= pWork.x + pWork.width + 1 &&
      walkNow.top >= pWork.y - 1 && walkNow.bottom <= pWork.y + pWork.height + 1,
      JSON.stringify({ left: walkNow.left, top: walkNow.top, count: walkNow.count }));

    // Питомец сам заходит под неподвижную мышь: главный раз в 100 мс шлёт
    // подложкам точку курсора. Питомец должен остановиться, а подложка —
    // начать принимать клики без движения мыши.
    const stillView = await activeView();
    const stillEntry = liveEntries().find((e) => e.displayId === stillView.info.id);
    const stillPet = await petOnScreen();
    syncPetMouseAt({
      x: stillPet.left + stillPet.width / 2,
      y: stillPet.top + stillPet.height / 2
    }, false);
    await wait(300);
    check('питомец останавливается под неподвижным курсором',
      petState.hover === true && petState.moving === false && stillEntry.mouseNeed === true,
      'hover=' + petState.hover + ' moving=' + petState.moving +
      ' need=' + stillEntry.mouseNeed);
    const stillAfter = await petOnScreen();
    check('остановка под неподвижным курсором не отбрасывает питомца назад',
      stillAfter.count === 1 &&
      Math.abs(stillAfter.left - stillPet.left) <= 10 &&
      Math.abs(stillAfter.top - stillPet.top) <= 2,
      'до=' + stillPet.left + ',' + stillPet.top +
      ' после=' + stillAfter.left + ',' + stillAfter.top);
    await mouseAway();
    await wait(250);
    check('после ухода неподвижного курсора приём кликов выключается',
      petState.hover === false && liveEntries().every((e) => !e.mouseNeed),
      'hover=' + petState.hover + ' need=' + liveEntries().map((e) => e.mouseNeed).join(','));

    // После паузы питомец идёт снова. Открытие пузыря на ходу тоже должно
    // останавливать его на месте, а не отбрасывать к началу шага.
    const resumeStart = Date.now();
    let resumed = false;
    while (!resumed && Date.now() - resumeStart < 2500) {
      await wait(100);
      if (petState.moving) resumed = true;
    }
    check('после ухода курсора питомец снова идёт', resumed);
    const stepStartLeft = resumed ? (await petOnScreen()).left : 0;
    let farFromStart = false;
    const farStart = Date.now();
    while (resumed && !farFromStart && Date.now() - farStart < 3000) {
      await wait(80);
      if (Math.abs((await petOnScreen()).left - stepStartLeft) >= 25) farFromStart = true;
    }
    check('шаг увёл питомца от места старта', farFromStart);
    const bubbleBefore = await petOnScreen();
    await petJs(`document.getElementById('pet').click()`);
    await wait(300);
    const bubbleAfter = await petOnScreen();
    check('пузырь на ходу останавливает питомца без прыжка назад',
      petState.bubble === true && petState.moving === false &&
      bubbleAfter.count === 1 &&
      Math.abs(bubbleAfter.left - bubbleBefore.left) <= 10 &&
      Math.abs(bubbleAfter.top - bubbleBefore.top) <= 2,
      'до=' + bubbleBefore.left + ' после=' + bubbleAfter.left +
      ' moving=' + petState.moving + ' bubble=' + petState.bubble);
    await petJs(`document.getElementById('bubble-close').click()`);
    await wait(250);

    // ===== Мышь над питомцем и посадка =====
    await hoverPet();
    await wait(300);
    check('мышь над питомцем включает приём кликов', petState.hover === true);

    const frozenX = (await petOnScreen()).left;
    await wait(1200);
    check('под курсором питомец стоит',
      Math.abs((await petOnScreen()).left - frozenX) <= 0.5,
      frozenX + ' -> ' + (await petOnScreen()).left);

    // Посадка: шесть секунд без движения. Ждём класс, а не ровно 6.6 с.
    const sitStart = Date.now();
    let sitting = false;
    while (!sitting && Date.now() - sitStart < 10000) {
      await wait(200);
      sitting = await petJs(`document.getElementById('pet').classList.contains('is-sitting')`);
    }
    check('после простоя садится', sitting, 'через ' + (Date.now() - sitStart) + ' мс');

    // Снимок посадки — чтобы посмотреть глазами, а не по классу.
    await wait(300);
    sitPath = path.join(os.tmpdir(), 'keeper_pet_sitting.png');
    await capturePetShot(sitPath);

    // Убираем мышь — питомец встаёт и идёт дальше.
    await mouseAway();
    await wait(400);
    check('без курсора приём кликов выключается',
      petState.hover === false && liveEntries().every((e) => !e.mouseNeed),
      'hover=' + petState.hover + ' need=' + liveEntries().map((e) => e.mouseNeed).join(','));

    // Сколько питомец прошёл за отведённое время: сумма сдвигов, а не разница
    // концов — у края монитора он разворачивается, и концы могут сойтись.
    const walkDistance = async (ms) => {
      let last = (await petOnScreen()).left;
      let total = 0;
      const end = Date.now() + ms;
      while (Date.now() < end) {
        await wait(100);
        const now = (await petOnScreen()).left;
        total += Math.abs(now - last);
        last = now;
      }
      return total;
    };

    const walked = await walkDistance(2600);
    check('после паузы идёт дальше', walked >= 30, walked);

    // ===== Перетаскивание мышью =====
    await hoverPet();
    await wait(300);
    check('перед перетаскиванием мышь над питомцем', petState.hover === true);

    const dragView = await activeView();
    const dragEntry = dragView.entry;
    const dragScale = dragView.info.scale || 1;
    const petBefore = await petOnScreen();
    const boundsBeforeDrag = boundsSnapshot();

    await sendPointer(dragEntry, 'pointerdown', 7, 1000, 1000);
    await sendPointer(dragEntry, 'pointermove', 7, 1002, 1001);
    await wait(150);
    const dragSmall = await dragEntry.win.webContents.executeJavaScript(
      `document.getElementById('pet').classList.contains('is-dragging')`);
    check('короткий сдвиг ещё не тянет',
      dragSmall === false && petState.dragging === false);
    check('короткий сдвиг не двигает питомца и подложки',
      boundsUnchanged(initialBounds) &&
      Math.abs((await petOnScreen()).left - petBefore.left) <= 1 &&
      Math.abs((await petOnScreen()).top - petBefore.top) <= 1);

    // Сдвиг на 120 влево и 90 вверх в DIP подложки; в физических пикселях это
    // умножается на масштаб её монитора.
    const bigDx = 880 - 1000;
    const bigDy = 910 - 1000;
    await sendPointer(dragEntry, 'pointermove', 7, 880, 910);
    await wait(200);
    const dragBig = await dragEntry.win.webContents.executeJavaScript(
      `document.getElementById('pet').classList.contains('is-dragging')`);
    check('сдвиг дальше порога начинает перетаскивание',
      dragBig === true && petState.dragging === true);
    const petMid = await petOnScreen();
    check('питомец едет за курсором',
      Math.abs(petMid.left - (petBefore.left + bigDx * dragScale)) <= 1.5 &&
      Math.abs(petMid.top - (petBefore.top + bigDy * dragScale)) <= 1.5,
      JSON.stringify({ left: petMid.left, top: petMid.top }) + ' ждали ' +
      JSON.stringify({ left: petBefore.left + bigDx * dragScale, top: petBefore.top + bigDy * dragScale }));
    check('подложки не двигаются при перетаскивании',
      boundsUnchanged(initialBounds) && boundsUnchanged(boundsBeforeDrag));
    check('при перетаскивании питомец того же размера',
      Math.abs(petMid.width - petSizePhys) <= 1 && Math.abs(petMid.height - petSizePhys) <= 1,
      petMid.width + 'x' + petMid.height);

    // Второй указатель во время перетаскивания не сбивает состояние.
    const beforeSecond = await petOnScreen();
    await sendPointer(dragEntry, 'pointerdown', 8, 900, 900, { pointerType: 'touch' });
    await sendPointer(dragEntry, 'pointermove', 8, 100, 100, { pointerType: 'touch' });
    await sendPointer(dragEntry, 'pointerup', 8, 100, 100, { pointerType: 'touch', buttons: 0 });
    await wait(150);
    const afterSecond = await petOnScreen();
    check('второй указатель не сбивает перетаскивание',
      petState.dragging === true &&
      Math.abs(afterSecond.left - beforeSecond.left) <= 0.5 &&
      Math.abs(afterSecond.top - beforeSecond.top) <= 0.5,
      JSON.stringify(beforeSecond) + ' -> ' + JSON.stringify(afterSecond));

    await sendPointer(dragEntry, 'pointerup', 7, 880, 910);
    await wait(200);
    check('после отпускания перетаскивание завершено',
      petState.dragging === false && petState.dragStart === null);
    const petAfterRelease = await petOnScreen();
    check('после отпускания питомец остался на месте',
      Math.abs(petAfterRelease.left - petMid.left) <= 1 &&
      Math.abs(petAfterRelease.top - petMid.top) <= 1);

    // Отпущенная мышь порождает click — он не должен открывать пузырь.
    await petJs(`document.getElementById('pet').click()`);
    await wait(400);
    const hiddenAfterDrag = await petJs(`document.getElementById('bubble').hidden`);
    check('клик сразу после перетаскивания не открывает пузырь',
      hiddenAfterDrag === true && petState.bubble === false);

    // Следующий обычный клик снова работает.
    await petJs(`document.getElementById('pet').click()`);
    await wait(400);
    check('следующий клик открывает пузырь', petState.bubble === true);
    await petJs(`document.getElementById('bubble-close').click()`);
    await wait(300);

    // У краёв рабочего стола питомец упирается, а подложки стоят на месте.
    const dragBR = await dragToPhys(pWork.x + pWork.width - petSizePhys,
      pWork.y + pWork.height - petSizePhys);
    const petBR = await petOnScreen();
    check('питомца можно дотащить до правого края',
      Math.abs(petBR.right - (pWork.x + pWork.width)) <= 1,
      JSON.stringify(petBR));
    check('питомца можно дотащить до нижнего края',
      Math.abs(petBR.bottom - (pWork.y + pWork.height)) <= 1,
      JSON.stringify(petBR));
    check('подложки не меняют размер и место у края',
      boundsUnchanged(initialBounds));

    // Тянем ровно до левого верхнего угла основного монитора.
    const tlSx = dragBR.baseSx + (pWork.x - dragBR.start.left) / dragBR.scale;
    const tlSy = dragBR.baseSy + (pWork.y - dragBR.start.top) / dragBR.scale;
    await sendPointer(dragBR.entry, 'pointermove', 7, tlSx, tlSy);
    await wait(200);
    const petTL = await petOnScreen();
    check('питомца можно дотащить до левого края',
      petTL.count === 1 && petTL.views[0].info.id === primaryDisplay.id &&
      Math.abs(petTL.left - pWork.x) <= 1, JSON.stringify(petTL));
    check('питомца можно дотащить до верхнего края',
      Math.abs(petTL.top - pWork.y) <= 1, JSON.stringify(petTL));
    check('подложки не меняются у левого верхнего угла',
      boundsUnchanged(initialBounds));

    dragBR.sx = tlSx;
    dragBR.sy = tlSy;
    await dragRelease(dragBR);

    await petJs(`document.getElementById('pet').click()`);
    await wait(300);
    const hiddenAfterEdgeDrag = await petJs(`document.getElementById('bubble').hidden`);
    check('после перетаскивания к краю click не открывает пузырь',
      hiddenAfterEdgeDrag === true && petState.bubble === false,
      'hidden=' + hiddenAfterEdgeDrag + ' bubble=' + petState.bubble);

    // Снимок: питомец в перетащенном месте, а не в привычном углу.
    dragPath = path.join(os.tmpdir(), 'keeper_pet_dragged.png');
    await capturePetShot(dragPath);

    // Убираем мышь: питомец идёт дальше на той высоте, куда его положили.
    await mouseAway();
    await wait(300);
    check('после перетаскивания мышь вне питомца', petState.hover === false);
    const dragWalkStart = await petOnScreen();
    const dragWalkMoved = await walkDistance(2600);
    const dragWalkPet = await petOnScreen();
    check('после перетаскивания питомец снова ходит', dragWalkMoved >= 30, dragWalkMoved);
    check('ходит на той высоте, куда его положили',
      Math.abs(dragWalkPet.top - dragWalkStart.top) <= 1,
      dragWalkPet.top + ' / ' + dragWalkStart.top);
    check('подложки не меняются во время ходьбы после перетаскивания',
      boundsUnchanged(initialBounds));

    // ===== Пузырь: открытие, закрытие, раскладка =====
    await petJs(`document.getElementById('pet').click()`);
    await wait(600);
    const bubble = await readBubble();

    check('клик открывает пузырь', bubble.hidden === false);
    check('в пузыре имя питомца', bubble.name.length > 0, bubble.name);
    check('в пузыре есть поле ввода', bubble.input);
    check('при пузыре не сидит', bubble.sitting === false);
    check('главный процесс знает про пузырь', petState.bubble === true);
    check('пузырь целиком в окне', insideWindow(bubble),
      'top=' + bubble.top + ' bottom=' + bubble.bottom + ' h=' + bubble.h);
    check('крестик доступен для клика', bubble.closeHit);
    check('у верхнего края пузырь открывается под питомцем',
      bubble.top >= bubble.petBottom, JSON.stringify(bubble));
    check('пузырь не вылезает за боковые края окна',
      bubble.left >= 0 && bubble.right <= bubble.w, JSON.stringify(bubble));

    // Повторный клик по питомцу закрывает пузырь, а не закрывает и тут же
    // открывает заново: mousedown по питомцу пузырь не трогает, решает click.
    const toggleClose = await petJs(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
      body.click();
      return { hidden: document.getElementById('bubble').hidden };
    })()`);
    await wait(300);
    check('повторный клик по питомцу закрывает пузырь',
      toggleClose.hidden === true && petState.bubble === false, JSON.stringify(toggleClose));

    await petJs(`document.getElementById('pet').click()`);
    await wait(400);
    const reopened = await petJs(`document.getElementById('bubble').hidden === false`);
    check('пузырь снова открывается кликом по питомцу',
      reopened === true && petState.bubble === true);
    await petJs(`document.getElementById('bubble-close').click()`);
    await wait(250);

    // Когда питомец в нижней части экрана, пузырь встаёт сверху, и над
    // питомцем ровно 20 px. Кладём питомца перетаскиванием вниз.
    const lowerX = pWork.x + 400 * primaryScale;
    const lowerY = pWork.y + pWork.height - petSizePhys;
    const lowerDrag = await dragToPhys(lowerX, lowerY);
    await dragRelease(lowerDrag);
    await petJs(`document.getElementById('pet').click()`); // клик после броска — проглатывается
    await wait(250);
    await petJs(`document.getElementById('pet').click()`);
    await wait(500);
    const gapBubble = await petJs(`(() => {
      const b = document.getElementById('bubble').getBoundingClientRect();
      const p = document.getElementById('pet').getBoundingClientRect();
      return {
        gap: Math.round(p.top - b.bottom), bubbleTop: Math.round(b.top),
        petTop: Math.round(p.top), left: Math.round(b.left),
        right: Math.round(b.right), w: innerWidth, h: innerHeight,
        hidden: document.getElementById('bubble').hidden
      };
    })()`);
    check('сверху пузырь стоит над питомцем с зазором 20 px',
      gapBubble.hidden === false && gapBubble.gap === 20 && gapBubble.bubbleTop >= 0 &&
      gapBubble.left >= 0 && gapBubble.right <= gapBubble.w,
      JSON.stringify(gapBubble));

    // Пустая история: пузырь всё равно раскладывается, а не остаётся над
    // питомцем по умолчанию и не уезжает за окно.
    const savedAll = store.load();
    store.save(Object.assign({}, savedAll, { messages: [] }));
    await petJs(`document.getElementById('bubble-close').click()`);
    await wait(250);
    await petJs(`document.getElementById('pet').click()`);
    await wait(500);
    const emptyBubble = await readBubble();
    check('с пустой историей пузырь показан и над питомцем',
      emptyBubble.empty && emptyBubble.hidden === false &&
      emptyBubble.bottom <= emptyBubble.petTop,
      JSON.stringify(emptyBubble));
    check('с пустой историей пузырь целиком в окне', insideWindow(emptyBubble),
      JSON.stringify(emptyBubble));
    check('с пустой историей крестик доступен для клика', emptyBubble.closeHit);
    await petJs(`document.getElementById('bubble-close').click()`);
    await wait(250);
    store.save(savedAll);
    await petJs(`document.getElementById('pet').click()`);
    await wait(500);

    // ===== Сообщения из пузыря =====
    const before = store.load();
    initialMessages = before.messages.length;

    await petJs(`(() => {
      document.getElementById('bubble-input').value = '${TEST_FROM_BUBBLE}';
      document.getElementById('bubble-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(900);

    const after = store.load();
    const last = after.messages[after.messages.length - 1];
    check('сообщение записано на диск',
      after.messages.length === initialMessages + 1 && last.text === TEST_FROM_BUBBLE,
      after.messages.length + ' / ' + initialMessages);

    const shown = await readBubble();
    check('сообщение видно в пузыре',
      shown.last.indexOf(TEST_FROM_BUBBLE) !== -1, shown.last);
    check('сказано, что нужен ключ нейросети', shown.note);
    check('пузырь с примечанием целиком в окне', insideWindow(shown),
      'top=' + shown.top + ' bottom=' + shown.bottom + ' h=' + shown.h);

    // Двойное нажатие «отправить» не должно записать сообщение дважды.
    const beforeDouble = store.load().messages.length;
    await petJs(`(() => {
      document.getElementById('bubble-input').value = '${TEST_DOUBLE}';
      const form = document.getElementById('bubble-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(900);
    const afterDouble = store.load();
    check('двойная отправка записывает одно сообщение',
      afterDouble.messages.length === beforeDouble + 1,
      afterDouble.messages.length + ' / ' + (beforeDouble + 1));

    await wait(300);
    shotPath = path.join(os.tmpdir(), 'keeper_pet_bubble.png');
    await capturePetShot(shotPath);

    // Сбой записи: текст не теряется, ошибка видна, мусор не остаётся.
    const dataFile = store.file();
    const backup = dataFile + '.petbak';
    fs.renameSync(dataFile, backup);
    await petJs(`(() => {
      document.getElementById('bubble-input').value = 'Без файла данных';
      document.getElementById('bubble-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(700);

    const errState = await petJs(`(() => ({
      error: !document.getElementById('bubble-error').hidden,
      text: document.getElementById('bubble-input').value,
      note: !document.getElementById('bubble-note').hidden
    }))()`);
    check('без файла данных текст остаётся в поле',
      errState.text === 'Без файла данных', errState.text);
    check('ошибка записи показана', errState.error);
    check('файл данных не создан наугад', !fs.existsSync(dataFile));
    check('временный файл убран', !fs.existsSync(dataFile + '.tmp'));

    // Длинная ошибка не должна выталкивать пузырь за окно и прятать крестик.
    const errGeom = await petJs(`(() => {
      const box = document.getElementById('bubble-error');
      box.textContent = 'Не записалось: ' + 'очень длинная ошибка '.repeat(30) +
        '. Текст остался в поле.';
      box.hidden = false;
      const bubble = document.getElementById('bubble').getBoundingClientRect();
      const close = document.getElementById('bubble-close').getBoundingClientRect();
      const hit = document.elementFromPoint(
        Math.round(close.left + close.width / 2),
        Math.round(close.top + close.height / 2));
      return {
        top: Math.round(bubble.top), bottom: Math.round(bubble.bottom),
        h: innerHeight, closeHit: !!(hit && hit.closest('#bubble-close'))
      };
    })()`);
    check('длинная ошибка не выталкивает пузырь за окно',
      errGeom.top >= 0 && errGeom.bottom <= errGeom.h, JSON.stringify(errGeom));
    check('крестик доступен и при длинной ошибке', errGeom.closeHit);

    fs.renameSync(backup, dataFile);
    await petJs(`(() => {
      document.getElementById('bubble-input').value = '';
      const box = document.getElementById('bubble-error');
      box.textContent = '';
      box.hidden = true;
      return true;
    })()`);

    // Курсор ушёл, пока пузырь был открыт; закрываем Esc — подложка должна
    // снова пропускать клики, а не «залипнуть» на приёме мыши.
    await mouseAway();
    await petJs(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await wait(400);
    check('Esc закрывает пузырь', petState.bubble === false);
    check('после закрытия пузыря подложка снова пропускает клики',
      petState.hover === false && liveEntries().every((e) => !e.mouseNeed),
      'hover=' + petState.hover + ' need=' + liveEntries().map((e) => e.mouseNeed).join(','));

    // ===== Гонка записей =====
    await petJs(`document.getElementById('pet').click()`);
    await wait(500);

    const beforeRace = store.load().messages.length;
    await main.webContents.executeJavaScript(`(() => {
      document.getElementById('chat-input').value = '${TEST_RACE_MAIN}';
      document.getElementById('chat-send').click();
      return true;
    })()`);
    await wait(120);
    await petJs(`(() => {
      document.getElementById('bubble-input').value = '${TEST_RACE_PET}';
      document.getElementById('bubble-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(1300);

    const raceData = store.load();
    const raceTexts = raceData.messages.map((m) => m.text);
    check('оба сообщения в гонке сохранены',
      raceTexts.indexOf(TEST_RACE_MAIN) !== -1 && raceTexts.indexOf(TEST_RACE_PET) !== -1,
      'main=' + (raceTexts.indexOf(TEST_RACE_MAIN) !== -1) +
      ' pet=' + (raceTexts.indexOf(TEST_RACE_PET) !== -1));
    check('гонка не задвоила сообщения',
      raceData.messages.length === beforeRace + 2,
      raceData.messages.length + ' / ' + (beforeRace + 2));

    const mainHasRace = await main.webContents.executeJavaScript(
      `document.getElementById('chat-scroll').textContent.indexOf('${TEST_RACE_MAIN}') !== -1`);
    check('главное окно показывает своё сообщение после синхронизации', mainHasRace);

    // «Открыть полностью» показывает главное окно на разговоре.
    main.hide();
    await wait(300);
    await petJs(`document.getElementById('bubble-open').click()`);
    await wait(800);

    check('«Открыть полностью» показывает окно', main.isVisible());
    const screenId = await main.webContents.executeJavaScript(
      `document.querySelector('.screen.active').id`);
    check('открылся разговор', screenId === 'screen-chat', screenId);

    const bubbleHidden = await petJs(`document.getElementById('bubble').hidden`);
    check('пузырь закрылся', bubbleHidden === true);

    // Правка записи не должна теряться, если питомец записал сообщение,
    // пока форма была открыта.
    const originalRecord = JSON.parse(JSON.stringify(store.load().records[0]));
    await main.webContents.executeJavaScript(`(() => {
      document.querySelector('.nav-item[data-screen="knowledge"]').click();
      document.querySelector('#records .record .record-actions .link-btn').click();
      return true;
    })()`);
    await wait(400);

    await petJs(`document.getElementById('pet').click()`);
    await wait(500);
    await petJs(`(() => {
      document.getElementById('bubble-input').value = '${TEST_EDIT_PET}';
      document.getElementById('bubble-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(700);

    await main.webContents.executeJavaScript(`(() => {
      const input = document.querySelector('#record-editor .record-form input.form-input');
      input.value = '${TEST_EDIT_TITLE}';
      document.querySelector('#record-editor .btn-primary').click();
      return true;
    })()`);
    // Сохранение в главном окне отложено на 400 мс; если окно на это время
    // перекрыто, таймер может сработать позже — ждём запись, а не ровно 1 с.
    let c1Data = store.load();
    let editedRecord = c1Data.records.find((r) => r.id === originalRecord.id);
    for (let i = 0; i < 15 && (!editedRecord || editedRecord.title !== TEST_EDIT_TITLE); i += 1) {
      await wait(200);
      c1Data = store.load();
      editedRecord = c1Data.records.find((r) => r.id === originalRecord.id);
    }
    const c1Main = await main.webContents.executeJavaScript(`(() => {
      const r = DATA.records.find((x) => x.id === '${originalRecord.id}') || {};
      return { title: r.title || '', timer: !!saveTimer, reloading: reloading };
    })()`);
    check('правка записи сохранилась после записи питомца',
      !!editedRecord && editedRecord.title === TEST_EDIT_TITLE,
      (editedRecord ? editedRecord.title : 'запись не найдена') +
      ' | disk=' + (editedRecord ? editedRecord.title : '-') +
      ' main=' + JSON.stringify(c1Main));
    check('сообщение питомца при открытой форме не потерялось',
      c1Data.messages.some((m) => m.text === TEST_EDIT_PET));
    const formClosed = await main.webContents.executeJavaScript(
      `document.querySelectorAll('#record-editor .record-form').length === 0`);
    check('форма правки закрылась', formClosed);

    // Регресс: перетаскивание через середину экрана по высоте с открытым
    // пузырём. Подложки стоят на месте, питомец едет внутри них дробными
    // пикселями — скачков, двойника и сдвига окон быть не должно.
    check('перед перетаскиванием через середину пузырь открыт', petState.bubble === true);
    const midView = await activeView();
    const midEntry = midView.entry;
    const midScale = midView.info.scale || 1;
    const midStart = await petOnScreen();
    const midMaxTop = pWork.y + pWork.height - petSizePhys;
    const clampTop = (v) => Math.min(Math.max(v, pWork.y), midMaxTop);
    const midOffsets = [-200, -500, -700, -300, 0, 200];
    const midLog = [];
    await sendPointer(midEntry, 'pointerdown', 9, 4000, 4000);
    await wait(60);
    for (const offset of midOffsets) {
      const sx = 4000;
      const sy = 4000 + offset / midScale;
      await sendPointer(midEntry, 'pointermove', 9, sx, sy);
      await wait(80);
      const now = await petOnScreen();
      const raw = await readView(midEntry);
      midLog.push({
        offset: offset, sx: sx, sy: sy, pet: now,
        bubbleHidden: raw.raw.bubbleHidden,
        boundsOk: boundsUnchanged(initialBounds)
      });
    }
    const lastMid = midLog[midLog.length - 1];
    await sendPointer(midEntry, 'pointerup', 9, lastMid.sx, lastMid.sy);
    await wait(150);
    const midEnd = await petOnScreen();
    await mouseAway();
    await wait(150);

    check('перетаскивание с открытым пузырём закрывает пузырь',
      petState.bubble === false && midLog.every((row) => row.bubbleHidden === true),
      'bubble=' + petState.bubble + ' hidden=' + midLog.map((r) => r.bubbleHidden).join(','));
    check('через середину экрана подложки не двигаются и не меняют размер',
      midLog.every((row) => row.boundsOk));
    const midErrors = midLog.filter((row) =>
      Math.abs(row.pet.top - clampTop(midStart.top + row.offset)) > 1.5 ||
      Math.abs(row.pet.left - midStart.left) > 1.5 ||
      row.pet.count !== 1);
    check('через середину экрана питомец шёл ровно за курсором',
      midErrors.length === 0,
      JSON.stringify(midLog.map((row) => ({
        offset: row.offset, top: row.pet.top,
        left: row.pet.left, count: row.pet.count
      }))) + ' старт=' + JSON.stringify({ left: midStart.left, top: midStart.top }));
    check('после перетаскивания через середину питомец на месте',
      Math.abs(midEnd.top - lastMid.pet.top) <= 1 &&
      Math.abs(midEnd.left - lastMid.pet.left) <= 1,
      JSON.stringify(lastMid.pet) + ' -> ' + JSON.stringify(midEnd));

    // Настройка «Питомец ходит по рабочему столу» выключает ходьбу.
    // Перед этим — крестик: открываем пузырь заново, его закрыло перетаскивание.
    // Первый клик после перетаскивания проглатывается (это отпущенная мышь),
    // поэтому кликаем дважды, как пришлось бы человеку.
    await petJs(`document.getElementById('pet').click()`);
    await wait(100);
    await petJs(`document.getElementById('pet').click()`);
    await wait(400);
    check('пузырь снова открыт перед проверкой крестика', petState.bubble === true);
    await petJs(`document.getElementById('bubble-close').click()`);
    await wait(300);
    check('крестик закрывает пузырь', petState.bubble === false);

    await main.webContents.executeJavaScript(`(async () => {
      const d = await window.keeper.load();
      d.settings.find((s) => s.key === 'desktop').enabled = false;
      await window.keeper.save(d);
      return true;
    })()`);
    await wait(2600);
    const disableInfo = await main.webContents.executeJavaScript(`(async () => {
      const d = await window.keeper.load();
      const item = d.settings.find((s) => s.key === 'desktop');
      return { diskDesktop: item ? item.enabled : 'нет',
        dataDesktop: (DATA.settings.find((s) => s.key === 'desktop') || {}).enabled,
        timer: !!saveTimer, walking: null };
    })()`);
    disableInfo.walking = petState.walking;
    check('настройка выключает ходьбу', petState.walking === false,
      JSON.stringify(disableInfo));
    check('выключенная ходьба останавливает шаг', petState.moving === false);
    const offX = (await petOnScreen()).left;
    await wait(1500);
    check('при выключенной настройке питомец стоит',
      Math.abs((await petOnScreen()).left - offX) <= 0.5,
      offX + ' -> ' + (await petOnScreen()).left);

    await main.webContents.executeJavaScript(`(async () => {
      const d = await window.keeper.load();
      d.settings.find((s) => s.key === 'desktop').enabled = true;
      await window.keeper.save(d);
      return true;
    })()`);
    await wait(300);
    check('ходьба включается обратно', petState.walking === true);

    check('подложки не менялись за всю проверку',
      boundsUnchanged(initialBounds) && liveEntries().length === displays.length);

    // ===== Второй монитор =====
    // Питомца можно перетащить через границу. Пока тащат, он висит на границе
    // и виден сразу в двух подложках в одних физических координатах; после
    // отпускания доводка ставит его целиком на монитор с большей частью.
    // Геометрия — в физических пикселях: масштабы мониторов разные (125% и 100%).
    const allDisplays = screen.getAllDisplays();
    const otherDisplay = allDisplays.find((d) => d.id !== primaryDisplay.id);
    const physInfo = (display) => {
      const scale = display.scaleFactor;
      const bounds = display.bounds;
      const workArea = display.workArea;
      const origin = screen.dipToScreenPoint({ x: bounds.x, y: bounds.y });
      return {
        scale: scale,
        physX: origin.x,
        physY: origin.y,
        work: {
          x: origin.x + (workArea.x - bounds.x) * scale,
          y: origin.y + (workArea.y - bounds.y) * scale,
          width: workArea.width * scale,
          height: workArea.height * scale
        }
      };
    };
    const pInfo = physInfo(primaryDisplay);
    const oInfo = otherDisplay ? physInfo(otherDisplay) : null;
    const oArea = otherDisplay ? otherDisplay.workArea : null;
    const onLeft = !!oArea && oArea.x + oArea.width === pArea.x;
    const onRight = !!oArea && pArea.x + pArea.width === oArea.x;
    let secondMonitor = 'нет второго монитора';
    if (otherDisplay && (onLeft || onRight)) {
      secondMonitor = 'проверен';
      const oWork = oInfo.work;
      const boundaryPhys = onLeft ? pWork.x : pWork.x + pWork.width;
      // Цель «большая часть уже на другом мониторе, но питомец ещё висит на
      // границе»: на 1 px за границей.
      const otherMajorPhysX = onLeft ? boundaryPhys - petSizePhys + 1 : boundaryPhys - 1;
      const primaryMajorPhysX = onLeft ? boundaryPhys - 1 : boundaryPhys - petSizePhys + 1;
      const otherEdgePhysX = onLeft ? oWork.x + oWork.width - petSizePhys : oWork.x;
      const primaryEdgePhysX = onLeft ? pWork.x : pWork.x + pWork.width - petSizePhys;
      const overlapTop = Math.max(pWork.y, oWork.y);
      const overlapBottom = Math.min(pWork.y + pWork.height, oWork.y + oWork.height);
      const crossY = overlapBottom - overlapTop >= petSizePhys + 20
        ? overlapTop + 100
        : overlapTop;

      // Останавливаем ходьбу: наводим мышь на питомца.
      await hoverPet();
      await wait(250);
      check('перед перетаскиванием на второй монитор мышь над питомцем',
        petState.hover === true);

      const crossDrag = await dragToPhys(otherMajorPhysX, crossY);
      const crossRect = await petOnScreen();
      check('на границе мониторов питомец виден на двух подложках',
        crossRect.count === 2 && crossRect.views.length === 2,
        'видно=' + crossRect.count + ' ' + JSON.stringify(crossRect.views.map((v) => v.info.id)));
      check('на границе подложки рисуют питомца в одних физических координатах',
        crossRect.views.every((v) =>
          Math.abs(v.phys.left - otherMajorPhysX) <= 1 &&
          Math.abs(v.phys.top - crossY) <= 1 &&
          Math.abs(v.phys.width - petSizePhys) <= 1 &&
          Math.abs(v.phys.height - petSizePhys) <= 1),
        JSON.stringify(crossRect.views.map((v) => ({
          id: v.info.id, scale: v.info.scale,
          left: v.phys.left, top: v.phys.top,
          width: v.phys.width, height: v.phys.height
        }))) + ' ждали left=' + otherMajorPhysX + ' top=' + crossY);
      check('подложки не двигаются, пока питомец висит на границе',
        boundsUnchanged(initialBounds));

      await dragRelease(crossDrag);
      const mmSettled = await petOnScreen();
      const insideOther = mmSettled.left >= oWork.x - 1 &&
        mmSettled.right <= oWork.x + oWork.width + 1 &&
        mmSettled.top >= oWork.y - 1 && mmSettled.bottom <= oWork.y + oWork.height + 1;
      check('питомца можно перетащить на второй монитор',
        insideOther && Math.abs(mmSettled.left - otherEdgePhysX) <= 0.25 &&
        mmSettled.count === 1 && mmSettled.views[0].info.id === otherDisplay.id,
        JSON.stringify(mmSettled) + ' ждали left=' + otherEdgePhysX);
      const primaryAfterCross = liveEntries().find((e) => e.displayId === primaryDisplay.id);
      const otherAfterCross = liveEntries().find((e) => e.displayId === otherDisplay.id);
      check('после броска на второй монитор мышь над питомцем на нём',
        petState.hover === true && otherAfterCross.mouseNeed === true &&
        primaryAfterCross.mouseNeed === false,
        'hover=' + petState.hover + ' основная=' + primaryAfterCross.mouseNeed +
        ' вторая=' + otherAfterCross.mouseNeed);
      await mouseAway();
      await wait(250);
      check('после ухода мыши со второго монитора клики снова сквозные',
        petState.hover === false && liveEntries().every((e) => !e.mouseNeed),
        'hover=' + petState.hover + ' need=' + liveEntries().map((e) => e.mouseNeed).join(','));
      check('доводка ставит питомца целиком на монитор с большей частью',
        petState.settling === false && Math.abs(mmSettled.left - otherEdgePhysX) <= 0.25 &&
        Math.abs(mmSettled.top - crossY) <= 0.25,
        JSON.stringify({ left: mmSettled.left, top: mmSettled.top, settling: petState.settling }));
      check('на втором мониторе питомец того же физического размера',
        Math.abs(mmSettled.width - petSizePhys) <= 1 &&
        Math.abs(mmSettled.height - petSizePhys) <= 1 &&
        Math.abs(mmSettled.views[0].phys.width - petSizePhys) <= 1,
        mmSettled.width + 'x' + mmSettled.height + ' ждали ' + petSizePhys);
      check('подложки не двигаются после доводки на второй монитор',
        boundsUnchanged(initialBounds));

      // Обратно на основной монитор — тоже через границу и с доводкой.
      const backDrag = await dragToPhys(primaryMajorPhysX, crossY);
      const backRect = await petOnScreen();
      check('обратно на границе питомец снова виден на двух подложках',
        backRect.count === 2 &&
        backRect.views.every((v) =>
          Math.abs(v.phys.left - primaryMajorPhysX) <= 1 &&
          Math.abs(v.phys.top - crossY) <= 1 &&
          Math.abs(v.phys.width - petSizePhys) <= 1),
        JSON.stringify(backRect.views.map((v) => ({
          id: v.info.id, left: v.phys.left, top: v.phys.top, width: v.phys.width
        }))) + ' ждали left=' + primaryMajorPhysX);
      await dragRelease(backDrag);
      const mmBack = await petOnScreen();
      const insidePrimary = mmBack.left >= pWork.x - 1 &&
        mmBack.right <= pWork.x + pWork.width + 1 &&
        mmBack.top >= pWork.y - 1 && mmBack.bottom <= pWork.y + pWork.height + 1;
      check('питомец возвращается на основной монитор',
        insidePrimary && Math.abs(mmBack.left - primaryEdgePhysX) <= 0.25 &&
        mmBack.count === 1 && mmBack.views[0].info.id === primaryDisplay.id,
        JSON.stringify(mmBack) + ' ждали left=' + primaryEdgePhysX);
      check('на основном мониторе размер питомца не изменился',
        Math.abs(mmBack.width - petSizePhys) <= 1 &&
        Math.abs(mmBack.height - petSizePhys) <= 1,
        mmBack.width + 'x' + mmBack.height + ' ждали ' + petSizePhys);
      const primaryAfterBack = liveEntries().find((e) => e.displayId === primaryDisplay.id);
      const otherAfterBack = liveEntries().find((e) => e.displayId === otherDisplay.id);
      check('после возврата на основной мышь над питомцем на нём',
        petState.hover === true && primaryAfterBack.mouseNeed === true &&
        otherAfterBack.mouseNeed === false,
        'hover=' + petState.hover + ' основная=' + primaryAfterBack.mouseNeed +
        ' вторая=' + otherAfterBack.mouseNeed);
    } else if (otherDisplay) {
      secondMonitor = 'второй монитор не примыкает по горизонтали';
    } else {
      secondMonitor = 'нет второго монитора';
    }

    // Убираем тестовые сообщения и возвращаем запись, чтобы не мусорить.
    const removeTexts = [TEST_FROM_BUBBLE, TEST_DOUBLE, TEST_RACE_MAIN, TEST_RACE_PET, TEST_EDIT_PET];
    const cleanup = store.load();
    cleanup.messages = cleanup.messages.filter((m) => removeTexts.indexOf(m.text) === -1);
    const back = cleanup.records.find((r) => r.id === originalRecord.id);
    if (back) {
      back.title = originalRecord.title;
      back.body = originalRecord.body;
      back.section = originalRecord.section;
    }
    store.save(cleanup);
    const finalData = store.load();
    check('история восстановлена', finalData.messages.length === initialMessages,
      finalData.messages.length + ' / ' + initialMessages);
    check('запись восстановлена',
      finalData.records.find((r) => r.id === originalRecord.id).title === originalRecord.title);

    console.log('PETTEST: ' + JSON.stringify({
      shot: shotPath,
      sitting: sitPath,
      dragged: dragPath,
      startX: startX,
      frozenX: frozenX,
      workArea: pWork,
      secondMonitor: secondMonitor,
      checks: checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name)
    }));
  } catch (err) {
    console.log('PETTEST: FAILED ' + (err && err.message ? err.message : err) +
      ' checks=' + JSON.stringify(checks));
  } finally {
    // Возвращаем файлы данных в исходное состояние даже после сбоя посреди
    // проверки (в том числе переименованный «битый» файл и временные файлы).
    try {
      for (const [file, bytes] of fileSnapshot) {
        if (bytes === null) {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } else {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, bytes);
        }
      }
    } catch (err) {
      console.log('PETTEST: cleanup failed ' + (err && err.message ? err.message : err));
    }
    app.quit();
  }
}

// Запуск: electron . --pets-test --user-data-dir=<свежая папка>
// Проверка своих питомцев: кнопки в «Питомцах», создание по одному ассету
// на действие, загрузка набора из папки, показ на экране и на столе,
// переключение, удаление в два клика и сохранность чужих файлов.
async function runPetsTest({ mainWindow, app, store, getPetWindows }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const zlib = require('zlib');

  const dataFile = store.file();
  const petsRoot = path.join(app.getPath('userData'), 'pets');
  const fileSnapshot = new Map();
  for (const file of [dataFile, dataFile + '.tmp']) {
    fileSnapshot.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
  }
  const petsRootExisted = fs.existsSync(petsRoot);
  const beforeDirs = new Set(petsRootExisted ? fs.readdirSync(petsRoot) : []);
  const envKeys = [
    'KEEPER_PET_TEST_ASSET',
    'KEEPER_PET_TEST_ASSET_BASE',
    'KEEPER_PET_TEST_ASSET_IDLE',
    'KEEPER_PET_TEST_ASSET_BLINK',
    'KEEPER_PET_TEST_ASSET_WALK',
    'KEEPER_PET_TEST_ASSET_SIT',
    'KEEPER_PET_TEST_SET_DIR'
  ];
  const prevEnv = new Map();
  for (const key of envKeys) {
    prevEnv.set(key, Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : null);
  }

  const checks = [];
  const check = (name, ok, extra) => checks.push({ name: name, ok: !!ok, extra: extra });
  const waitFor = async (predicate, timeout) => {
    const end = Date.now() + (timeout || 8000);
    while (Date.now() < end) {
      let value = false;
      try {
        value = await predicate();
      } catch (err) {
        value = false;
      }
      if (value) return true;
      await wait(100);
    }
    return false;
  };

  const mainJs = (code) => mainWindow.webContents.executeJavaScript(code);
  const petEntry = () => {
    const list = getPetWindows() || [];
    return list.find((entry) => entry && entry.win && !entry.win.isDestroyed()) || null;
  };
  const petJs = (code) => {
    const entry = petEntry();
    if (!entry) return Promise.reject(new Error('нет окна питомца'));
    return entry.win.webContents.executeJavaScript(code);
  };
  const clickInCard = (name, selector) => mainJs(`(() => {
    const cards = Array.from(document.querySelectorAll('#pets-grid .pet-card'));
    const card = cards.find((item) => {
      const label = item.querySelector('.pet-card-name');
      return label && label.textContent === ${JSON.stringify(name)};
    });
    if (!card) return false;
    const button = card.querySelector(${JSON.stringify(selector)});
    if (!button) return false;
    button.click();
    return true;
  })()`);

  // Маленькая картинка питомца для проверки: PNG собираем сами, чтобы
  // превью в проверочных снимках было видно, а не прозрачный один пиксель.
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const pngChunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const kind = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([kind, data])), 0);
    return Buffer.concat([length, kind, data, crc]);
  };
  const makePetPng = (size, top, bottom) => {
    const stride = size * 4 + 1;
    const raw = Buffer.alloc(stride * size);
    for (let y = 0; y < size; y += 1) {
      const row = y * stride;
      raw[row] = 0;
      for (let x = 0; x < size; x += 1) {
        const nx = ((x + 0.5) / size) * 2 - 1;
        const ny = ((y + 0.5) / size) * 2 - 1;
        const off = row + 1 + x * 4;
        const dist = Math.sqrt(nx * nx / 0.56 + (ny - 0.04) * (ny - 0.04) / 0.54);
        if (dist > 1.08) continue;
        if (dist > 1.01) {
          const edge = Math.min(255, Math.round(255 * (1.08 - dist) / 0.07));
          raw[off] = 48; raw[off + 1] = 58; raw[off + 2] = 50; raw[off + 3] = edge;
          continue;
        }
        const t = Math.min(1, Math.max(0, (ny + 1) / 2));
        let r = Math.round(top[0] + (bottom[0] - top[0]) * t);
        let g = Math.round(top[1] + (bottom[1] - top[1]) * t);
        let b = Math.round(top[2] + (bottom[2] - top[2]) * t);
        if (dist > 0.97) { r -= 48; g -= 48; b -= 44; }
        if (Math.abs(nx) < 0.35 && ny > 0.1 && ny < 0.48 && dist < 0.8) {
          r = Math.min(255, r + 25); g = Math.min(255, g + 25); b = Math.min(255, b + 22);
        }
        const eyeL = Math.hypot(nx + 0.25, ny + 0.06);
        const eyeR = Math.hypot(nx - 0.25, ny + 0.06);
        if (eyeL < 0.085 || eyeR < 0.085) { r = 28; g = 38; b = 34; }
        if (Math.hypot(nx + 0.23, ny + 0.085) < 0.028 || Math.hypot(nx - 0.27, ny + 0.085) < 0.028) {
          r = 255; g = 255; b = 255;
        }
        if (Math.hypot((nx + 0.47) / 0.13, (ny - 0.19) / 0.075) < 1 ||
            Math.hypot((nx - 0.47) / 0.13, (ny - 0.19) / 0.075) < 1) {
          r = Math.min(255, r + 55); g = Math.max(0, g - 10); b = Math.max(0, b - 5);
        }
        if (Math.abs(nx) < 0.14 && Math.abs(ny - 0.22 - nx * nx * 0.9) < 0.025) { r = 45; g = 55; b = 48; }
        const alpha = dist > 1.02 ? Math.round(255 * (1.08 - dist) / 0.06) : 255;
        raw[off] = r;
        raw[off + 1] = g;
        raw[off + 2] = b;
        raw[off + 3] = Math.max(0, Math.min(255, alpha));
      }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    return Buffer.concat([
      signature,
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', zlib.deflateSync(raw)),
      pngChunk('IEND', Buffer.alloc(0))
    ]);
  };

  const PNG_ONE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const GIF_ONE = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  const PNG_DATA_URL = 'data:image/png;base64,' + PNG_ONE.toString('base64');
  let fixtures = '';
  let shotDialog = '';
  let shotCollection = '';
  let shotSettings = '';
  let shotOverlay = '';

  try {
    fixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'keeper-pets-test-'));
    const catTop = [168, 221, 190];
    const catBottom = [91, 160, 121];
    const orangeTop = [245, 205, 148];
    const orangeBottom = [196, 118, 68];
    const catPng = makePetPng(128, catTop, catBottom);
    const walkPng = makePetPng(128, [190, 228, 205], [104, 170, 132]);
    const orangePng = makePetPng(128, orangeTop, orangeBottom);
    const orangeWalk = makePetPng(128, [248, 220, 176], [205, 132, 78]);
    const orangeIdle = makePetPng(128, [246, 211, 160], [198, 124, 73]);
    const orangeSit = makePetPng(128, [240, 198, 138], [187, 111, 62]);
    const singleBase = path.join(fixtures, 'cat.png');
    const singleWalk = path.join(fixtures, 'cat-walk.gif');
    const badFile = path.join(fixtures, 'bad.txt');
    fs.writeFileSync(singleBase, catPng);
    fs.writeFileSync(singleWalk, GIF_ONE);
    fs.writeFileSync(badFile, 'это не картинка');

    const setDir = path.join(fixtures, 'Набор-Барсик');
    fs.mkdirSync(path.join(setDir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(setDir, 'pet.png'), orangePng);
    fs.writeFileSync(path.join(setDir, 'простой.png'), orangeIdle);
    fs.writeFileSync(path.join(setDir, 'blink.gif'), GIF_ONE);
    fs.writeFileSync(path.join(setDir, 'ходьба.png'), orangeWalk);
    fs.writeFileSync(path.join(setDir, 'sub', 'сидит.png'), orangeSit);
    fs.writeFileSync(path.join(setDir, 'random.png'), PNG_ONE);
    fs.writeFileSync(path.join(setDir, 'notes.txt'), 'просто заметка');
    const emptySet = path.join(fixtures, 'Пустая');
    fs.mkdirSync(emptySet, { recursive: true });
    fs.writeFileSync(path.join(emptySet, 'random.png'), PNG_ONE);

    const bootOk = await waitFor(async () => await mainJs(`document.readyState === 'complete' &&
      typeof DATA !== 'undefined' && typeof refreshCustomAssets === 'function' &&
      !!document.getElementById('pet-create')`), 8000);
    check('окно приложения загружено', bootOk);
    await waitFor(async () => fs.existsSync(dataFile), 5000);
    await wait(1200);
    // Снимок данных — уже после стартовых миграций, до правок проверки.
    for (const file of [dataFile, dataFile + '.tmp']) {
      fileSnapshot.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
    }

    await mainJs(`document.querySelector('[data-screen="pets"]').click(); true`);
    const buttons = await mainJs(`(() => {
      const create = document.getElementById('pet-create');
      const upload = document.getElementById('pet-upload-set');
      return {
        create: create ? create.textContent.trim() : '',
        upload: upload ? upload.textContent.trim() : '',
        disabled: !!(create && create.disabled) || !!(upload && upload.disabled),
        api: !!(window.keeper && typeof window.keeper.petPickAsset === 'function' &&
          typeof window.keeper.petPickSet === 'function' &&
          typeof window.keeper.petSaveAssets === 'function' &&
          typeof window.keeper.petLoadAssets === 'function')
      };
    })()`);
    check('в «Питомцах» есть кнопки создания и загрузки набора',
      buttons.create === 'Создать своего питомца' &&
      buttons.upload === 'Загрузить набор питомца' &&
      !buttons.disabled && buttons.api, buttons);

    const baseline = await mainJs(`({
      pets: DATA.pets.length,
      custom: DATA.pets.filter((p) => p && p.custom).length
    })`);

    // --- 1. Создание по одному ассету на действие ---
    await mainJs(`document.getElementById('pet-create').click(); true`);
    await wait(150);
    const dialogState = await mainJs(`(() => {
      const dialog = document.getElementById('pet-dialog');
      const slots = Array.from(document.querySelectorAll('#pet-slots .pet-slot'));
      return {
        open: !!(dialog && dialog.open),
        keys: slots.map((slot) => slot.dataset.slot),
        names: slots.map((slot) => {
          const node = slot.querySelector('.pet-slot-name');
          return node ? node.textContent : '';
        }),
        baseRequired: slots.some((slot) => slot.dataset.slot === 'base' && !!slot.querySelector('.pet-slot-required'))
      };
    })()`);
    check('меню создания открывается с пятью действиями',
      dialogState.open && JSON.stringify(dialogState.keys) === JSON.stringify(['base', 'idle', 'blink', 'walk', 'sit']) &&
      dialogState.names.every((name, index) => name.indexOf(['Питомец', 'Простой', 'Моргание', 'Ходьба', 'Сидит'][index]) === 0) &&
      dialogState.baseRequired, dialogState);

    await mainJs(`document.getElementById('pet-dialog-save').click(); true`);
    await wait(100);
    let formError = await mainJs(`document.getElementById('pet-form-error').textContent`);
    const errorVisible = await mainJs(`(() => {
      const error = document.getElementById('pet-form-error');
      const dialog = document.getElementById('pet-dialog');
      if (!error || !dialog) return false;
      const er = error.getBoundingClientRect();
      const dr = dialog.getBoundingClientRect();
      return er.height > 0 && er.top >= dr.top && er.bottom <= dr.bottom;
    })()`);
    check('без имени питомец не создаётся, ошибка видна в окне',
      formError.indexOf('Введите имя') !== -1 && errorVisible &&
      await mainJs(`DATA.pets.length === ${baseline.pets} && document.getElementById('pet-dialog').open`),
      { formError, errorVisible });

    await mainJs(`document.getElementById('pet-name-input').value = 'Рыжик';
      document.getElementById('pet-dialog-save').click(); true`);
    await wait(100);
    formError = await mainJs(`document.getElementById('pet-form-error').textContent`);
    check('без основного ассета питомец не создаётся',
      formError.indexOf('основной ассет') !== -1 &&
      await mainJs(`DATA.pets.length === ${baseline.pets} && document.getElementById('pet-dialog').open`),
      formError);

    process.env.KEEPER_PET_TEST_ASSET_BASE = singleBase;
    process.env.KEEPER_PET_TEST_ASSET_WALK = singleWalk;
    process.env.KEEPER_PET_TEST_ASSET_IDLE = badFile;

    await mainJs(`document.querySelector('.pet-slot[data-slot="idle"] .pet-slot-pick').click(); true`);
    await waitFor(async () => (await mainJs(`document.getElementById('pet-form-error').textContent`)).indexOf('Формат не поддержан') !== -1, 3000);
    const badPick = await mainJs(`({
      error: document.getElementById('pet-form-error').textContent,
      preview: !!document.querySelector('.pet-slot[data-slot="idle"] .pet-slot-preview img'),
      file: document.querySelector('.pet-slot[data-slot="idle"] .pet-slot-file').textContent
    })`);
    check('неподдерживаемый файл отклоняется с понятной ошибкой',
      badPick.error.indexOf('Формат не поддержан') !== -1 && !badPick.preview && badPick.file === 'Файл не выбран', badPick);

    await mainJs(`document.querySelector('.pet-slot[data-slot="base"] .pet-slot-pick').click(); true`);
    await waitFor(async () => await mainJs(`(() => {
      const img = document.querySelector('.pet-slot[data-slot="base"] .pet-slot-preview img');
      return !!img && img.getAttribute('src').indexOf('data:image/png') === 0 &&
        document.querySelector('.pet-slot[data-slot="base"] .pet-slot-file').textContent === 'cat.png';
    })()`), 3000);
    await mainJs(`document.querySelector('.pet-slot[data-slot="walk"] .pet-slot-pick').click(); true`);
    await waitFor(async () => await mainJs(`(() => {
      const img = document.querySelector('.pet-slot[data-slot="walk"] .pet-slot-preview img');
      return !!img && img.getAttribute('src').indexOf('data:image/gif') === 0 &&
        document.querySelector('.pet-slot[data-slot="walk"] .pet-slot-file').textContent === 'cat-walk.gif';
    })()`), 3000);
    const picked = await mainJs(`({
      previews: document.querySelectorAll('#pet-slots .pet-slot-preview img').length,
      error: document.getElementById('pet-form-error').textContent,
      base: document.querySelector('.pet-slot[data-slot="base"] .pet-slot-file').textContent,
      walk: document.querySelector('.pet-slot[data-slot="walk"] .pet-slot-file').textContent
    })`);
    check('файлы выбираются по одному и показываются в превью',
      picked.previews === 2 && picked.error === '' && picked.base === 'cat.png' && picked.walk === 'cat-walk.gif', picked);

    const writeShot = async (file) => {
      mainWindow.show();
      mainWindow.focus();
      await mainJs(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
      await wait(450);
      const image = await mainWindow.webContents.capturePage();
      fs.writeFileSync(file, image.toPNG());
    };

    await mainJs(`document.getElementById('pet-dialog-save').click(); true`);
    const savedSingle = await waitFor(async () => await mainJs(`(() => {
      const dialog = document.getElementById('pet-dialog');
      const pet = DATA.pets.find((item) => item && item.current);
      return !dialog.open && DATA.pets.length === ${baseline.pets + 1} &&
        !!pet && pet.name === 'Рыжик' && pet.custom === true;
    })()`), 7000);
    check('свой питомец сохраняется и становится текущим', savedSingle);
    const created = await mainJs(`(() => {
      const pet = DATA.pets.find((item) => item && item.current);
      if (!pet) return null;
      const card = Array.from(document.querySelectorAll('#pets-grid .pet-card'))
        .find((item) => (item.querySelector('.pet-card-name') || {}).textContent === 'Рыжик');
      const cardImg = card ? card.querySelector('.pet-art-img') : null;
      const portrait = document.querySelector('#pet-portrait .pet-art-img');
      return {
        id: pet.id,
        name: pet.name,
        custom: !!pet.custom,
        assets: pet.assets || {},
        petName: DATA.pet.name,
        sidebar: document.getElementById('side-name').textContent,
        heroName: document.getElementById('pet-name').textContent,
        cardImg: !!(cardImg && cardImg.getAttribute('src').indexOf('data:image/png') === 0),
        portraitImg: !!(portrait && portrait.getAttribute('src').indexOf('data:image/png') === 0),
        note: document.getElementById('pets-action-note').textContent
      };
    })()`);
    check('карточка, портрет и подпись показывают нового питомца',
      !!created && created.custom && created.petName === 'Рыжик' && created.sidebar === 'Рыжик' &&
      created.heroName === 'Рыжик' && created.cardImg && created.portraitImg &&
      created.note.indexOf('создан') !== -1, created);

    const basePath = path.join(petsRoot, created.id, 'base.png');
    const walkPath = path.join(petsRoot, created.id, 'walk.gif');
    const baseHead = fs.existsSync(basePath) ? fs.readFileSync(basePath).slice(0, 8).toString('hex') : '';
    const walkHead = fs.existsSync(walkPath) ? fs.readFileSync(walkPath).slice(0, 6).toString('latin1') : '';
    check('файлы ассетов лежат в папке данных и совпадают по формату',
      baseHead === '89504e470d0a1a0a' && (walkHead === 'GIF87a' || walkHead === 'GIF89a'), { baseHead, walkHead });

    const diskAfterSingle = store.load();
    const diskPet = diskAfterSingle.pets.find((pet) => pet && pet.id === created.id);
    check('data.json хранит описание и имена файлов, а не сами картинки',
      !!diskPet && diskPet.custom === true && diskPet.current === true &&
      diskPet.assets && diskPet.assets.base === 'base.png' && diskPet.assets.walk === 'walk.gif' &&
      diskAfterSingle.pet.name === 'Рыжик' && JSON.stringify(diskAfterSingle).indexOf('data:image') === -1,
      diskPet);

    const overlayOn = await waitFor(async () => await petJs(`(() => {
      const pet = document.getElementById('pet');
      const base = document.getElementById('pet-img-base');
      const builtin = document.getElementById('pet-builtin');
      return !!(pet && pet.classList.contains('custom-pet') && base && builtin &&
        (base.getAttribute('src') || '').indexOf('data:image/png') === 0 &&
        builtin.hasAttribute('hidden') && getComputedStyle(builtin).display === 'none');
    })()`), 6000);
    const overlay = await petJs(`(() => {
      const pet = document.getElementById('pet');
      const visible = Array.from(document.querySelectorAll('.pet-img')).find((img) => !img.hidden);
      const base = document.getElementById('pet-img-base');
      const walk = document.getElementById('pet-img-walk');
      const builtin = document.getElementById('pet-builtin');
      return {
        custom: pet.classList.contains('custom-pet'),
        hasWalk: pet.classList.contains('has-walk'),
        active: visible ? visible.id : null,
        builtinHidden: getComputedStyle(builtin).display === 'none',
        builtinAttr: builtin.hasAttribute('hidden'),
        baseSrc: (base.getAttribute('src') || '').slice(0, 22),
        walkSrc: (walk.getAttribute('src') || '').slice(0, 22),
        bubbleName: document.getElementById('bubble-name').textContent
      };
    })()`);
    check('питомец на столе показывает свой ассет вместо встроенного',
      overlayOn && overlay.custom && overlay.builtinHidden && overlay.builtinAttr && overlay.hasWalk &&
      overlay.baseSrc.indexOf('data:image/png') === 0 && overlay.walkSrc.indexOf('data:image/gif') === 0 &&
      (overlay.active === 'pet-img-base' || overlay.active === 'pet-img-walk') &&
      overlay.bubbleName.indexOf('Рыжик') === 0, overlay);

    const walked = await waitFor(async () => await petJs(`document.getElementById('pet').classList.contains('is-walking')`), 16000);
    let walkView = null;
    if (walked) {
      walkView = await petJs(`(() => {
        const pet = document.getElementById('pet');
        const visible = Array.from(document.querySelectorAll('.pet-img')).find((img) => !img.hidden);
        return { walking: pet.classList.contains('is-walking'), active: visible ? visible.id : null };
      })()`);
    }
    check('во время ходьбы виден ассет ходьбы',
      !!(walked && walkView && walkView.walking && walkView.active === 'pet-img-walk'),
      walkView || { walked: false });

    // --- 2. Загрузка набора из папки ---
    process.env.KEEPER_PET_TEST_SET_DIR = emptySet;
    await mainJs(`document.getElementById('pet-upload-set').click(); true`);
    const emptyNoted = await waitFor(async () => await mainJs(`(() => {
      const note = document.getElementById('pets-action-note');
      return note.classList.contains('is-error') && note.textContent.indexOf('не нашлось') !== -1;
    })()`), 4000);
    const emptyFolderState = await mainJs(`({
      note: document.getElementById('pets-action-note').textContent,
      dialogOpen: document.getElementById('pet-dialog').open
    })`);
    check('папка без подходящих имён объясняет, как назвать файлы',
      emptyNoted && !emptyFolderState.dialogOpen, emptyFolderState);

    process.env.KEEPER_PET_TEST_SET_DIR = setDir;
    await mainJs(`document.getElementById('pet-upload-set').click(); true`);
    const setDialog = await waitFor(async () => await mainJs(`(() => {
      const dialog = document.getElementById('pet-dialog');
      return !!(dialog && dialog.open &&
        document.getElementById('pet-name-input').value === 'Набор Барсик' &&
        document.querySelectorAll('#pet-slots .pet-slot-preview img').length === 5);
    })()`), 5000);
    const setState = await mainJs(`({
      name: document.getElementById('pet-name-input').value,
      previews: document.querySelectorAll('#pet-slots .pet-slot-preview img').length,
      files: Array.from(document.querySelectorAll('#pet-slots .pet-slot')).map((slot) =>
        slot.querySelector('.pet-slot-file').textContent),
      note: document.getElementById('pet-import-note').textContent
    })`);
    check('набор из папки раскладывается по всем действиям за один раз',
      setDialog && setState.previews === 5 &&
      ['pet.png', 'простой.png', 'blink.gif', 'ходьба.png', 'сидит.png'].every((file) => setState.files.indexOf(file) !== -1) &&
      setState.note.indexOf('Из папки загружено') !== -1 && setState.note.indexOf('random.png') !== -1, setState);

    shotDialog = path.join(os.tmpdir(), 'keeper_pets_dialog.png');
    await writeShot(shotDialog);

    await mainJs(`document.getElementById('pet-name-input').value = 'Барсик';
      document.getElementById('pet-dialog-save').click(); true`);
    const savedSet = await waitFor(async () => await mainJs(`(() => {
      const dialog = document.getElementById('pet-dialog');
      const pet = DATA.pets.find((item) => item && item.current);
      return !dialog.open && DATA.pets.length === ${baseline.pets + 2} &&
        !!pet && pet.name === 'Барсик' && pet.custom === true &&
        DATA.pet.name === 'Барсик' && document.getElementById('side-name').textContent === 'Барсик';
    })()`), 7000);
    const savedSetState = await mainJs(`({
      petName: DATA.pet.name,
      sidebar: document.getElementById('side-name').textContent,
      diskPetName: null
    })`);
    check('набор из папки сохраняется одним питомцем', savedSet, savedSetState);
    const created2 = await mainJs(`(() => {
      const pet = DATA.pets.find((item) => item && item.current);
      return pet ? { id: pet.id, name: pet.name, assets: pet.assets || {} } : null;
    })()`);
    const barDir = created2 ? path.join(petsRoot, created2.id) : '';
    const expectedFiles = { base: 'base.png', idle: 'idle.png', blink: 'blink.gif', walk: 'walk.png', sit: 'sit.png' };
    check('у набора сохранились все пять файлов действий',
      !!created2 && created2.name === 'Барсик' &&
      Object.keys(expectedFiles).every((slot) =>
        created2.assets[slot] === expectedFiles[slot] &&
        fs.existsSync(path.join(barDir, expectedFiles[slot]))),
      created2);

    const folderOverlay = await waitFor(async () => await petJs(`(() => {
      const pet = document.getElementById('pet');
      const srcs = ['base', 'idle', 'blink', 'walk', 'sit'].map((key) => {
        const img = document.getElementById('pet-img-' + key);
        return img ? img.getAttribute('src') || '' : '';
      });
      return pet.classList.contains('custom-pet') && pet.classList.contains('has-idle') &&
        pet.classList.contains('has-blink') && pet.classList.contains('has-walk') &&
        pet.classList.contains('has-sit') && srcs.every((src) => src.indexOf('data:image/') === 0) &&
        document.getElementById('bubble-name').textContent.indexOf('Барсик') === 0;
    })()`), 6000);
    const folderSkin = await petJs(`(() => {
      const pet = document.getElementById('pet');
      return {
        classes: pet.className,
        bubbleName: document.getElementById('bubble-name').textContent,
        srcs: Object.fromEntries(['base', 'idle', 'blink', 'walk', 'sit'].map((key) => [
          key, (document.getElementById('pet-img-' + key).getAttribute('src') || '').slice(0, 22)
        ]))
      };
    })()`);
    check('на столе у набора доступны все пять действий', folderOverlay, folderSkin);

    const actionViews = await petJs(`(() => {
      const visible = () => {
        const image = Array.from(document.querySelectorAll('.pet-img')).find((img) => !img.hidden);
        return image ? image.id : null;
      };
      setWalking(false);
      setSitting(true);
      const sit = visible();
      setSitting(false);
      blinkOn = false;
      refreshPetSprite();
      const idle = visible();
      blinkOn = true;
      refreshPetSprite();
      const blink = visible();
      blinkOn = false;
      refreshPetSprite();
      const afterBlink = visible();
      return { sit: sit, idle: idle, blink: blink, afterBlink: afterBlink };
    })()`);
    check('действия «Сидит», «Простой» и «Моргание» выбираются по состоянию',
      actionViews.sit === 'pet-img-sit' && actionViews.idle === 'pet-img-idle' &&
      actionViews.blink === 'pet-img-blink' && actionViews.afterBlink === 'pet-img-idle', actionViews);

    await mainJs(`(async () => { await reloadData(); return true; })()`);
    await wait(300);
    const reloaded = await mainJs(`(() => {
      const pet = currentPet();
      const slots = petAssetCache.get(pet && pet.id) || {};
      const card = Array.from(document.querySelectorAll('#pets-grid .pet-card'))
        .find((item) => (item.querySelector('.pet-card-name') || {}).textContent === 'Барсик');
      const img = card ? card.querySelector('.pet-art-img') : null;
      return {
        name: pet && pet.name,
        petName: DATA.pet.name,
        sidebar: document.getElementById('side-name').textContent,
        base: !!slots.base,
        walk: !!slots.walk,
        sit: !!slots.sit,
        cardImg: !!(img && (img.getAttribute('src') || '').indexOf('data:image/png') === 0)
      };
    })()`);
    const diskAfterSet = store.load();
    check('после перечитывания с диска ассеты и имя остаются на месте',
      reloaded.name === 'Барсик' && reloaded.petName === 'Барсик' && reloaded.sidebar === 'Барсик' &&
      reloaded.base && reloaded.walk && reloaded.sit && reloaded.cardImg &&
      diskAfterSet.pet.name === 'Барсик', { reloaded: reloaded, diskPetName: diskAfterSet.pet && diskAfterSet.pet.name });

    shotCollection = path.join(os.tmpdir(), 'keeper_pets_collection.png');
    await writeShot(shotCollection);

    // --- 3. Размер питомца на столе ---
    const sizeUi = await mainJs(`(() => {
      document.querySelector('[data-screen="settings"]').click();
      const input = document.getElementById('pet-size');
      const hint = document.getElementById('pet-size-hint');
      const value = document.getElementById('pet-size-value');
      if (!input) return { ok: false };
      const rect = input.getBoundingClientRect();
      const card = input.closest('.card');
      return {
        type: input.type, min: input.min, max: input.max, step: input.step,
        value: input.value, label: value ? value.textContent : '',
        hint: hint ? hint.textContent.trim() : '',
        visible: !!(card && getComputedStyle(card).display !== 'none' && rect.width > 0 && rect.height > 0),
        dataSize: DATA.pet && DATA.pet.size,
        norm: [normalizePetSize(null), normalizePetSize(''), normalizePetSize('10'),
          normalizePetSize('240'), normalizePetSize('abc')]
      };
    })()`);
    check('в настройках есть ползунок размера питомца на столе',
      sizeUi.type === 'range' && sizeUi.min === '50' && sizeUi.max === '200' &&
      sizeUi.step === '10' && sizeUi.value === '100' && sizeUi.label === '100%' &&
      sizeUi.dataSize === 100 && sizeUi.visible && sizeUi.hint.indexOf('50%') !== -1 &&
      JSON.stringify(sizeUi.norm) === '[100,100,50,200,100]', sizeUi);

    shotSettings = path.join(os.tmpdir(), 'keeper_pets_settings.png');
    await writeShot(shotSettings);

    // Останавливаем ходьбу, чтобы замеры позиции не зависели от шага.
    const walkWasEnabled = await mainJs(`(async () => {
      const item = DATA.settings.find((setting) => setting && setting.key === 'desktop');
      const was = !item || item.enabled !== false;
      if (item) item.enabled = false;
      await saveDataNow();
      return was;
    })()`);
    await waitFor(async () => await petJs(`!document.getElementById('pet').classList.contains('is-walking')`), 4000);
    await wait(250);

    const sizeProbe = `(async () => {
      const hello = await window.keeper.petHello();
      const pet = document.getElementById('pet');
      const rect = pet.getBoundingClientRect();
      return {
        physX: hello.physX, physY: hello.physY, sizePhys: hello.sizePhys,
        cssWidth: parseFloat(pet.style.width) || rect.width,
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        viewW: window.innerWidth, viewH: window.innerHeight
      };
    })()`;
    const sizeBefore = await petJs(sizeProbe);

    await mainJs(`(() => {
      const input = document.getElementById('pet-size');
      input.value = '80';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    const sizeShrunk = await waitFor(async () => await petJs(`(async () => {
      const hello = await window.keeper.petHello();
      return Math.abs(hello.sizePhys - ${sizeBefore.sizePhys * 0.8}) < 0.02;
    })()`), 4000);
    const afterShrink = await petJs(sizeProbe);
    const shrinkAnchorOk =
      Math.abs((afterShrink.physX + afterShrink.sizePhys / 2) - (sizeBefore.physX + sizeBefore.sizePhys / 2)) < 1.5 &&
      Math.abs((afterShrink.physY + afterShrink.sizePhys) - (sizeBefore.physY + sizeBefore.sizePhys)) < 1.5;
    const shrinkLabel = await mainJs(`document.getElementById('pet-size-value').textContent`);
    const shrinkData = await mainJs(`DATA.pet.size`);
    check('ползунок сразу уменьшает питомца, сохраняя центр и нижний край',
      sizeShrunk && shrinkLabel === '80%' && shrinkData === 80 && shrinkAnchorOk &&
      Math.abs(afterShrink.cssWidth - sizeBefore.cssWidth * 0.8) < 0.6 &&
      Math.abs((afterShrink.physX - sizeBefore.physX) - (sizeBefore.sizePhys - afterShrink.sizePhys) / 2) < 1.5 &&
      Math.abs((afterShrink.physY - sizeBefore.physY) - (sizeBefore.sizePhys - afterShrink.sizePhys)) < 1.5,
      { before: sizeBefore, after: afterShrink, shrinkLabel, shrinkData, shrinkAnchorOk });

    const sizeSaved80 = await waitFor(async () => {
      const disk = store.load();
      return !!(disk && disk.pet && disk.pet.size === 80);
    }, 3000);
    check('размер, выставленный ползунком, дописывается в data.json', sizeSaved80,
      { diskSize: (store.load() || {}).pet });

    // Размер из сохранённых данных применяет главный процесс (без живого показа).
    await mainJs(`(async () => {
      DATA.pet.size = 150;
      await saveDataNow();
      return true;
    })()`);
    const sizeApplied = await waitFor(async () => await petJs(`(async () => {
      const hello = await window.keeper.petHello();
      return Math.abs(hello.sizePhys - ${sizeBefore.sizePhys * 1.5}) < 0.02;
    })()`), 4000);
    const afterGrow = await petJs(sizeProbe);
    const growAnchorOk =
      Math.abs((afterGrow.physX + afterGrow.sizePhys / 2) - (sizeBefore.physX + sizeBefore.sizePhys / 2)) < 1.5 &&
      Math.abs((afterGrow.physY + afterGrow.sizePhys) - (sizeBefore.physY + sizeBefore.sizePhys)) < 1.5;
    check('сохранённый размер 150% применяется к подложке с тем же якорем',
      sizeApplied && growAnchorOk &&
      Math.abs(afterGrow.cssWidth - sizeBefore.cssWidth * 1.5) < 0.6, { afterGrow, growAnchorOk });

    const sizeReloaded = await mainJs(`(async () => {
      await reloadData();
      return {
        data: DATA.pet.size,
        slider: document.getElementById('pet-size').value,
        label: document.getElementById('pet-size-value').textContent
      };
    })()`);
    const sizeReloadDisk = store.load();
    check('после перечитывания данных ползунок показывает сохранённый размер',
      sizeReloaded.data === 150 && sizeReloaded.slider === '150' &&
      sizeReloaded.label === '150%' && sizeReloadDisk.pet.size === 150,
      { ui: sizeReloaded, diskSize: sizeReloadDisk.pet.size });

    await mainJs(`(() => {
      const input = document.getElementById('pet-size');
      input.value = '240';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    const sizeMaxed = await waitFor(async () => await petJs(`(async () => {
      const hello = await window.keeper.petHello();
      return Math.abs(hello.sizePhys - ${sizeBefore.sizePhys * 2}) < 0.02;
    })()`), 4000);
    const afterMax = await petJs(sizeProbe);
    const maxLabel = await mainJs(`document.getElementById('pet-size-value').textContent`);
    const maxInside = afterMax.left >= -1 && afterMax.top >= -1 &&
      afterMax.right <= afterMax.viewW + 1 && afterMax.bottom <= afterMax.viewH + 1;
    check('ползунок ограничен 200% и большой питомец остаётся в пределах стола',
      sizeMaxed && maxLabel === '200%' && maxInside &&
      Math.abs(afterMax.cssWidth - sizeBefore.cssWidth * 2) < 0.6,
      { afterMax, maxLabel, maxInside });

    let overlayPreviewError = '';
    try {
      await petJs(`window.keeper.petPreviewSize(50); true`);
    } catch (err) {
      overlayPreviewError = String(err && err.message ? err.message : err);
    }
    await wait(250);
    const afterOverlayHack = await petJs(`(async () => (await window.keeper.petHello()).sizePhys)()`);
    check('подложка не может сама менять размер питомца',
      Math.abs(afterOverlayHack - sizeBefore.sizePhys * 2) < 0.02,
      { afterOverlayHack, overlayPreviewError });

    await mainJs(`(() => {
      const input = document.getElementById('pet-size');
      input.value = '100';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    const sizeReset = await waitFor(async () => await petJs(`(async () => {
      const hello = await window.keeper.petHello();
      return Math.abs(hello.sizePhys - ${sizeBefore.sizePhys}) < 0.02;
    })()`), 4000);
    const resetSaved = await waitFor(async () => {
      const disk = store.load();
      return !!(disk && disk.pet && disk.pet.size === 100);
    }, 3000);
    check('размер возвращается к 100% и сохраняется', sizeReset && resetSaved,
      { diskSize: (store.load() || {}).pet });

    // Снимок подложки: свой питомец без встроенного под ним.
    shotOverlay = path.join(os.tmpdir(), 'keeper_pets_overlay.png');
    const shotHello = await petJs(`window.keeper.petHello()`);
    const overlayEntries = getPetWindows() || [];
    const overlayEntry = overlayEntries.find((entry) => {
      const work = entry && entry.info && entry.info.work;
      if (!work) return false;
      const cx = shotHello.physX + shotHello.sizePhys / 2;
      const cy = shotHello.physY + shotHello.sizePhys / 2;
      return cx >= work.x && cx < work.x + work.width && cy >= work.y && cy < work.y + work.height;
    }) || overlayEntries[0] || null;
    if (overlayEntry && !overlayEntry.win.isDestroyed()) {
      await petJs(`(() => { touch(); setSitting(false); setWalking(false); refreshPetSprite(); return true; })()`);
      await wait(250);
      const info = overlayEntry.info;
      const scale = info.scale || 1;
      const bounds = overlayEntry.win.getBounds();
      const left = Math.max(0, Math.floor((shotHello.physX - info.work.x) / scale));
      const top = Math.max(0, Math.floor((shotHello.physY - info.work.y) / scale));
      const right = Math.min(bounds.width, Math.ceil((shotHello.physX + shotHello.sizePhys - info.work.x) / scale));
      const bottom = Math.min(bounds.height, Math.ceil((shotHello.physY + shotHello.sizePhys - info.work.y) / scale));
      if (right > left && bottom > top) {
        const image = await overlayEntry.win.webContents.capturePage({
          x: left, y: top, width: right - left, height: bottom - top
        });
        fs.writeFileSync(shotOverlay, image.toPNG());
      }
    }

    if (walkWasEnabled) {
      await mainJs(`(async () => {
        const item = DATA.settings.find((setting) => setting && setting.key === 'desktop');
        if (item) item.enabled = true;
        await saveDataNow();
        return true;
      })()`);
    }
    await mainJs(`document.querySelector('[data-screen="pets"]').click(); true`);

    // --- 4. Переключение и удаление ---
    const clickedRyzhik = await clickInCard('Рыжик', '.pet-choose');
    const switchedToRyzhik = await waitFor(async () => await mainJs(`(() => {
      const pet = DATA.pets.find((item) => item && item.current);
      return !!(pet && pet.name === 'Рыжик' && DATA.pet.name === 'Рыжик');
    })()`), 5000);
    const switchOverlay = await waitFor(async () =>
      (await petJs(`document.getElementById('bubble-name').textContent`)).indexOf('Рыжик') === 0, 5000);
    const switchState = await mainJs(`({
      current: (DATA.pets.find((item) => item && item.current) || {}).name,
      petName: DATA.pet.name,
      sidebar: document.getElementById('side-name').textContent
    })`);
    check('можно выбрать текущим другого своего питомца',
      clickedRyzhik && switchedToRyzhik && switchOverlay &&
      switchState.current === 'Рыжик' && switchState.petName === 'Рыжик' &&
      switchState.sidebar === 'Рыжик', switchState);

    await clickInCard('Барсик', '.pet-choose');
    const backToBarsik = await waitFor(async () => await mainJs(`(() => {
      const pet = DATA.pets.find((item) => item && item.current);
      return !!(pet && pet.name === 'Барсик' && DATA.pet.name === 'Барсик');
    })()`), 5000);
    check('возврат к питомцу из набора работает', backToBarsik);

    const deleteArmed = await clickInCard('Барсик', '.pet-delete');
    const armedSeen = await waitFor(async () => await mainJs(`(() => {
      const card = Array.from(document.querySelectorAll('#pets-grid .pet-card'))
        .find((item) => (item.querySelector('.pet-card-name') || {}).textContent === 'Барсик');
      const button = card ? card.querySelector('.pet-delete') : null;
      return !!(button && button.textContent === 'Точно удалить?' && button.classList.contains('armed'));
    })()`), 3000);
    check('первое нажатие «Удалить» только просит подтверждение',
      deleteArmed && armedSeen && fs.existsSync(barDir) &&
      await mainJs(`DATA.pets.some((pet) => pet && pet.id === ${JSON.stringify(created2.id)})`));

    await clickInCard('Барсик', '.pet-delete');
    const deletedCurrent = await waitFor(async () => await mainJs(`(() => {
      const current = DATA.pets.find((item) => item && item.current);
      return !DATA.pets.some((item) => item && item.id === ${JSON.stringify(created2.id)}) &&
        !!current && current.id === 'tim' && DATA.pet.name === 'Тим';
    })()`), 6000);
    await waitFor(async () => !fs.existsSync(barDir), 4000);
    const deleteDisk = store.load();
    const deleteState = await mainJs(`({
      pets: DATA.pets.length,
      custom: DATA.pets.filter((item) => item && item.custom).length,
      current: (DATA.pets.find((item) => item && item.current) || {}).id,
      note: document.getElementById('pets-action-note').textContent
    })`);
    check('удаление текущего питомца убирает его из данных и файлов',
      deletedCurrent && !fs.existsSync(barDir) &&
      !deleteDisk.pets.some((item) => item && item.id === created2.id) &&
      deleteDisk.pet.name === 'Тим' && deleteState.current === 'tim' &&
      deleteState.pets === baseline.pets + 1 && deleteState.note.indexOf('удалён') !== -1,
      deleteState);

    const overlayBack = await waitFor(async () => await petJs(`(() => {
      const pet = document.getElementById('pet');
      const builtin = document.getElementById('pet-builtin');
      return !pet.classList.contains('custom-pet') &&
        !builtin.hasAttribute('hidden') && getComputedStyle(builtin).display !== 'none' &&
        Array.from(document.querySelectorAll('.pet-img')).every((img) => img.hidden);
    })()`), 5000);
    const overlayBackState = await petJs(`({
      custom: document.getElementById('pet').classList.contains('custom-pet'),
      builtinHidden: getComputedStyle(document.getElementById('pet-builtin')).display === 'none',
      builtinAttr: document.getElementById('pet-builtin').hasAttribute('hidden'),
      baseSrc: document.getElementById('pet-img-base').getAttribute('src') || '',
      bubbleName: document.getElementById('bubble-name').textContent
    })`);
    check('после удаления на столе снова встроенный питомец',
      overlayBack && !overlayBackState.custom && !overlayBackState.builtinHidden && !overlayBackState.builtinAttr &&
      overlayBackState.baseSrc === '' && overlayBackState.bubbleName.indexOf('Тим') === 0, overlayBackState);

    const ryzhikDir = path.join(petsRoot, created.id);
    await clickInCard('Рыжик', '.pet-delete');
    await waitFor(async () => await mainJs(`(() => {
      const card = Array.from(document.querySelectorAll('#pets-grid .pet-card'))
        .find((item) => (item.querySelector('.pet-card-name') || {}).textContent === 'Рыжик');
      const button = card ? card.querySelector('.pet-delete') : null;
      return !!(button && button.textContent === 'Точно удалить?');
    })()`), 3000);
    await clickInCard('Рыжик', '.pet-delete');
    const deletedSecond = await waitFor(async () => await mainJs(`(() => {
      return !DATA.pets.some((item) => item && item.id === ${JSON.stringify(created.id)}) &&
        DATA.pets.length === ${baseline.pets};
    })()`), 6000);
    await waitFor(async () => !fs.existsSync(ryzhikDir), 4000);
    const finalState = await mainJs(`({
      pets: DATA.pets.length,
      custom: DATA.pets.filter((item) => item && item.custom).length,
      current: (DATA.pets.find((item) => item && item.current) || {}).id
    })`);
    check('второй питомец удалён, счётчик вернулся к исходному',
      deletedSecond && !fs.existsSync(ryzhikDir) &&
      finalState.pets === baseline.pets && finalState.custom === baseline.custom &&
      finalState.current === 'tim', finalState);

    // --- 4. Защита от опасных имён и записи из подложки ---
    const security = await mainJs(`(async () => {
      const png = ${JSON.stringify(PNG_DATA_URL)};
      const badId = await window.keeper.petSaveAssets('custom-../bad', { base: png });
      const noBase = await window.keeper.petSaveAssets('custom-test-nobase', { idle: png });
      const badLoad = await window.keeper.petLoadAssets('../bad');
      return { badId: badId, noBase: noBase, badLoad: badLoad };
    })()`);
    check('опасный id и набор без основы отклоняются',
      security.badId && security.badId.ok === false &&
      security.noBase && security.noBase.ok === false &&
      security.badLoad && security.badLoad.ok === false, security);
    check('после отказа папки питомцев не появились',
      !fs.existsSync(path.join(petsRoot, 'custom-test-nobase')) &&
      !fs.existsSync(path.join(petsRoot, 'custom-../bad')));

    let overlayDeny = null;
    try {
      overlayDeny = await petJs(`window.keeper.petSaveAssets('custom-hack', { base: ${JSON.stringify(PNG_DATA_URL)} })`);
    } catch (err) {
      overlayDeny = { ok: false, error: String(err) };
    }
    check('подложка не может записывать ассеты питомца',
      !!overlayDeny && overlayDeny.ok === false &&
      /основн/i.test(overlayDeny.error || '') &&
      !fs.existsSync(path.join(petsRoot, 'custom-hack')), overlayDeny);

    console.log('PETSTEST: ' + JSON.stringify({
      dialogShot: shotDialog,
      collectionShot: shotCollection,
      checks: checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name)
    }));
  } catch (err) {
    console.log('PETSTEST: FAILED ' + (err && err.message ? err.message : err) +
      ' checks=' + JSON.stringify(checks));
  } finally {
    for (const key of envKeys) {
      const value = prevEnv.get(key);
      if (value === null || value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      if (fixtures) fs.rmSync(fixtures, { recursive: true, force: true });
    } catch (err) {
      console.log('PETSTEST: cleanup fixtures failed ' + (err && err.message ? err.message : err));
    }
    try {
      if (fs.existsSync(petsRoot)) {
        for (const name of fs.readdirSync(petsRoot)) {
          if (!beforeDirs.has(name)) fs.rmSync(path.join(petsRoot, name), { recursive: true, force: true });
        }
        if (!petsRootExisted && fs.readdirSync(petsRoot).length === 0) fs.rmdirSync(petsRoot);
      }
    } catch (err) {
      console.log('PETSTEST: cleanup pets failed ' + (err && err.message ? err.message : err));
    }
    try {
      for (const [file, bytes] of fileSnapshot) {
        if (bytes === null) {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } else {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, bytes);
        }
      }
    } catch (err) {
      console.log('PETSTEST: cleanup data failed ' + (err && err.message ? err.message : err));
    }
    app.quit();
  }
}

// Запуск: electron . --ai-test --user-data-dir=<свежая папка>
// Проверка этапа 9 без настоящего ключа и без интернета: локальный
// OpenAI-совместимый сервер-заглушка, шифрование ключа Windows, настройки,
// «Проверить связь», ответы в «Разговоре» и пузыре питомца, ошибки API.
async function runAiTest({ mainWindow, app, store, secretStore, ai, getPetWindows }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fs = require('fs');
  const path = require('path');
  const os = require('os');
  const http = require('http');
  const { nativeTheme } = require('electron');

  const dataFile = store.file();
  const keyFile = secretStore.file();
  const voice = require('./voice');
  const tinyasr = require('./tinyasr');
  const EXPECTED_MODELS = [
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'openrouter/free',
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'z-ai/glm-5.3:free'
  ];
  const filesSnapshot = new Map();
  for (const file of [dataFile, dataFile + '.tmp', dataFile + '.broken', keyFile, keyFile + '.tmp']) {
    filesSnapshot.set(file, fs.existsSync(file) ? fs.readFileSync(file) : null);
  }

  const checks = [];
  const check = (name, ok, extra) => checks.push({ name: name, ok: !!ok, extra: extra });
  const TEST_KEY = 'sk-test-ai-secret-8f2a9c';
  const TEST_RECORD_TITLE = 'Проверка памяти для нейросети';
  const TEST_MODEL = 'test-model';

  const waitFor = async (predicate, timeout, label) => {
    const end = Date.now() + (timeout || 8000);
    while (Date.now() < end) {
      let value = false;
      try {
        value = await predicate();
      } catch (err) {
        value = false;
      }
      if (value) return true;
      await wait(100);
    }
    return false;
  };

  let server = null;
  let serverMode = 'reply';
  let replyText = 'Связь есть, я помню про сроки.';
  let delayMs = 0;
  const requests = [];

  const mainJs = (code) => mainWindow.webContents.executeJavaScript(code);
  const petEntry = () => {
    const list = getPetWindows() || [];
    return list.find((entry) => entry && entry.win && !entry.win.isDestroyed()) || null;
  };
  const petJs = (code) => {
    const entry = petEntry();
    if (!entry) return Promise.reject(new Error('нет окна питомца'));
    return entry.win.webContents.executeJavaScript(code);
  };

  try {
    server = http.createServer((req, res) => {
      let raw = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        let body = null;
        try { body = JSON.parse(raw); } catch (err) { body = null; }
        requests.push({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization || '',
          body: body
        });

        const respond = () => {
          if (res.writableEnded || res.destroyed) return;
          if (serverMode === 'unauthorized') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'Invalid API key' } }));
            return;
          }
          if (serverMode === 'forbidden') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ success: false, error: 'Access denied by security policy.' }));
            return;
          }
          if (serverMode === 'rate-limited') {
            res.writeHead(429, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              error: {
                message: 'Provider returned error',
                code: 429,
                metadata: { raw: 'google/gemma-4-31b-it:free is temporarily rate-limited upstream.' }
              }
            }));
            return;
          }
          if (serverMode === 'empty') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '' } }] }));
            return;
          }
          if (serverMode === 'length-empty') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
              choices: [{
                message: { role: 'assistant', content: null, reasoning: 'Размышляю, но лимит кончился.' },
                finish_reason: 'length'
              }]
            }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            choices: [{ message: { role: 'assistant', content: replyText } }]
          }));
        };

        if (delayMs > 0) setTimeout(respond, delayMs);
        else respond();
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = 'http://127.0.0.1:' + port + '/v1';

    const bootOk = await waitFor(async () => {
      return await mainJs(`document.readyState === 'complete' &&
        typeof DATA !== 'undefined' && Array.isArray(DATA.messages) &&
        !!document.getElementById('ai-save')`);
    }, 6000);
    check('окно приложения загружено', bootOk);
    // Даём boot дописать начальные миграции, прежде чем менять файл напрямую.
    await wait(1500);

    // Исходное состояние для проверки: чистые сообщения, одна известная запись
    // памяти, основной режим без ключа. В конце файлы вернутся как были.
    const startData = store.load();
    if (!startData) throw new Error('файл данных не создан');
    startData.messages = [];
    startData.records = [{
      id: 'ai-test-record',
      section: 'Опыт',
      title: TEST_RECORD_TITLE,
      body: 'Сроки и отчёт: проверочная запись про память и нейросеть.',
      date: '1 янв',
      source: 'проверка',
      shareable: false
    }].concat(Array.isArray(startData.records) ? startData.records : []);
    startData.ai = { mode: 'openrouter', baseUrl: '', model: ai.DEFAULT_MODEL };
    store.save(startData);
    secretStore.clear();

    await mainJs(`(async () => {
      await reloadData();
      fillAiForm();
      await refreshAiStatus();
      return true;
    })()`);
    await mainJs(`document.querySelector('[data-screen="chat"]').click()`);

    // --- 1. Настройки по умолчанию и основной режим без ключа ---
    const initialUi = await mainJs(`(() => {
      const select = document.getElementById('ai-model-select');
      return {
        openrouter: document.getElementById('ai-mode-openrouter').checked,
        custom: document.getElementById('ai-mode-custom').checked,
        urlHidden: document.getElementById('ai-url-field').hidden,
        model: document.getElementById('ai-model').value,
        modelSelect: select ? select.value : null,
        modelOptions: select ? Array.from(select.options).map((o) => o.value) : [],
        modelSelectVisible: !document.getElementById('ai-openrouter-model-field').hidden,
        customModelHidden: document.getElementById('ai-custom-model-field').hidden,
        keyType: document.getElementById('ai-key').type,
        keyValue: document.getElementById('ai-key').value,
        clearDisabled: document.getElementById('ai-clear-key').disabled,
        voiceLabel: (document.getElementById('chat-voice') || { getAttribute: () => '' }).getAttribute('aria-label') || '',
        voiceIcon: !!document.querySelector('#chat-voice svg'),
        voiceTrackHidden: document.getElementById('voice-track').hidden,
        voiceTrackBars: document.getElementById('voice-wave').children.length,
        voiceStopBtn: !!document.getElementById('voice-stop'),
        voiceStopHidden: document.getElementById('voice-stop').hidden,
        stopSquare: !!document.querySelector('#voice-stop .voice-stop-square'),
        sendLabel: (document.getElementById('chat-send') || { getAttribute: () => '' }).getAttribute('aria-label') || '',
        sendIcon: !!document.querySelector('#chat-send svg'),
        sendText: (document.getElementById('chat-send') || {}).textContent || '',
        voiceStatusHidden: document.getElementById('voice-status').hidden,
        voiceBridge: typeof window.keeper.transcribeVoice === 'function',
        voiceApi: typeof window.KeeperVoice === 'object' && !!window.KeeperVoice
      };
    })()`);
    check('по умолчанию выбран основной режим OpenRouter',
      initialUi.openrouter && !initialUi.custom && initialUi.urlHidden &&
      initialUi.modelSelectVisible && initialUi.customModelHidden,
      JSON.stringify(initialUi));
    check('по умолчанию подставлена бесплатная модель Nemotron',
      initialUi.modelSelect === ai.DEFAULT_MODEL &&
      initialUi.model === ai.DEFAULT_MODEL &&
      ai.DEFAULT_MODEL === EXPECTED_MODELS[0],
      initialUi.modelSelect + ' / ' + ai.DEFAULT_MODEL);
    check('в списке ровно пять подтверждённых бесплатных моделей',
      JSON.stringify(initialUi.modelOptions) === JSON.stringify(EXPECTED_MODELS),
      JSON.stringify(initialUi.modelOptions));
    check('поле ключа скрыто точками и пустое',
      initialUi.keyType === 'password' && initialUi.keyValue === '');
    check('без ключа кнопка очистки недоступна', initialUi.clearDisabled);
    check('кнопка голоса — иконка микрофона, дорожка и мост готовы, статус скрыт',
      initialUi.voiceLabel.indexOf('Голос') !== -1 && initialUi.voiceIcon &&
      initialUi.voiceTrackHidden && initialUi.voiceTrackBars === 28 &&
      initialUi.voiceStopBtn && initialUi.voiceStopHidden && initialUi.stopSquare &&
      initialUi.sendLabel === 'Отправить' && initialUi.sendIcon &&
      initialUi.sendText.trim() === '' && initialUi.voiceStatusHidden &&
      initialUi.voiceBridge && initialUi.voiceApi,
      JSON.stringify({ label: initialUi.voiceLabel, icon: initialUi.voiceIcon,
        trackHidden: initialUi.voiceTrackHidden, bars: initialUi.voiceTrackBars,
        stopHidden: initialUi.voiceStopHidden, sendLabel: initialUi.sendLabel,
        sendIcon: initialUi.sendIcon, bridge: initialUi.voiceBridge,
        api: initialUi.voiceApi, hidden: initialUi.voiceStatusHidden }));
    const legacyModelUi = await mainJs(`(() => {
      const select = document.getElementById('ai-model-select');
      const values = () => Array.from(select.options).map((o) => o.value);
      setAiModelSelect('old/vendor-legacy-model:free');
      const withSaved = values();
      setAiModelSelect(${JSON.stringify(ai.DEFAULT_MODEL)});
      const afterStandard = values();
      return { withSaved: withSaved, afterStandard: afterStandard, selected: select.value };
    })()`);
    check('пункт старой сохранённой модели убирается после выбора стандартной',
      legacyModelUi.withSaved.length === 6 &&
      legacyModelUi.withSaved.indexOf('old/vendor-legacy-model:free') !== -1 &&
      legacyModelUi.afterStandard.length === 5 &&
      legacyModelUi.afterStandard.indexOf('old/vendor-legacy-model:free') === -1 &&
      legacyModelUi.selected === ai.DEFAULT_MODEL,
      JSON.stringify(legacyModelUi));

    // Тёмная тема Windows не должна делать вводимый текст белым на светлом фоне.
    const prevTheme = nativeTheme.themeSource;
    let darkFields = null;
    try {
      nativeTheme.themeSource = 'dark';
      await wait(350);
      darkFields = await mainJs(`(() => {
        const probe = (id) => {
          const el = document.getElementById(id);
          const cs = getComputedStyle(el);
          return {
            color: cs.color,
            background: cs.backgroundColor,
            placeholder: getComputedStyle(el, '::placeholder').color
          };
        };
        return {
          dark: matchMedia('(prefers-color-scheme: dark)').matches,
          fields: {
            chat: probe('chat-input'),
            search: probe('search'),
            model: probe('ai-model'),
            key: probe('ai-key')
          },
          composerBg: getComputedStyle(document.getElementById('chat-input-row')).backgroundColor,
          modelSelect: (() => {
            const cs = getComputedStyle(document.getElementById('ai-model-select'));
            return { color: cs.color, background: cs.backgroundColor };
          })()
        };
      })()`);
    } finally {
      nativeTheme.themeSource = prevTheme;
    }
    await wait(250);
    check('в тёмной теме Windows текст в полях ввода остаётся тёмным',
      !!darkFields && darkFields.dark === true &&
      ['search', 'model', 'key'].every((id) => {
        const s = darkFields.fields[id];
        return s.color === 'rgb(30, 36, 31)' &&
          s.background === 'rgb(253, 252, 249)' &&
          s.placeholder === 'rgb(107, 116, 105)';
      }) &&
      darkFields.fields.chat.color === 'rgb(20, 21, 20)' &&
      darkFields.fields.chat.background === 'rgba(0, 0, 0, 0)' &&
      darkFields.fields.chat.placeholder === 'rgb(107, 116, 105)' &&
      darkFields.composerBg === 'rgb(240, 239, 236)' &&
      darkFields.modelSelect.color === 'rgb(30, 36, 31)' &&
      darkFields.modelSelect.background === 'rgb(253, 252, 249)',
      JSON.stringify(darkFields));

    // --- тема приложения: светлая / тёмная ---
    const themeUi = await mainJs(`(async () => {
      const nav = document.querySelector('.nav-item[data-screen="settings"]');
      if (nav) nav.click();
      const before = {
        theme: DATA.theme,
        rootTheme: document.documentElement.dataset.theme,
        lightChecked: document.getElementById('theme-light').checked,
        darkChecked: document.getElementById('theme-dark').checked,
        bodyBg: getComputedStyle(document.body).backgroundColor
      };
      const dark = document.getElementById('theme-dark');
      dark.checked = true;
      dark.dispatchEvent(new Event('change', { bubbles: true }));
      const after = {
        theme: DATA.theme,
        rootTheme: document.documentElement.dataset.theme,
        lightChecked: document.getElementById('theme-light').checked,
        darkChecked: document.getElementById('theme-dark').checked,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        ink: getComputedStyle(document.body).color,
        fieldBg: getComputedStyle(document.getElementById('ai-key')).backgroundColor,
        fieldInk: getComputedStyle(document.getElementById('ai-key')).color,
        composerBg: getComputedStyle(document.getElementById('chat-input-row')).backgroundColor,
        sendBg: getComputedStyle(document.getElementById('chat-send')).backgroundColor,
        scheme: getComputedStyle(document.documentElement).colorScheme
      };
      await flushSave();
      const saved = await window.keeper.load();
      const loadedTheme = saved && saved.theme;
      const light = document.getElementById('theme-light');
      light.checked = true;
      light.dispatchEvent(new Event('change', { bubbles: true }));
      const back = {
        theme: DATA.theme,
        rootTheme: document.documentElement.dataset.theme,
        lightChecked: document.getElementById('theme-light').checked,
        bodyBg: getComputedStyle(document.body).backgroundColor
      };
      await flushSave();
      return { before: before, after: after, loadedTheme: loadedTheme, back: back };
    })()`);
    check('в настройках есть переключение светлой и тёмной темы',
      themeUi.before.theme === 'light' && themeUi.before.rootTheme === 'light' &&
      themeUi.before.lightChecked && !themeUi.before.darkChecked &&
      themeUi.after.theme === 'dark' && themeUi.after.rootTheme === 'dark' &&
      !themeUi.after.lightChecked && themeUi.after.darkChecked &&
      themeUi.after.scheme === 'dark' &&
      themeUi.after.bodyBg === 'rgb(18, 20, 19)' &&
      themeUi.after.ink === 'rgb(236, 239, 234)' &&
      themeUi.after.fieldBg === 'rgb(21, 24, 22)' &&
      themeUi.after.fieldInk === 'rgb(236, 239, 234)' &&
      themeUi.after.composerBg === 'rgb(40, 44, 41)' &&
      themeUi.after.sendBg === 'rgb(242, 244, 241)' &&
      themeUi.loadedTheme === 'dark' &&
      themeUi.back.theme === 'light' && themeUi.back.rootTheme === 'light' &&
      themeUi.back.lightChecked &&
      themeUi.back.bodyBg === 'rgb(244, 241, 234)',
      JSON.stringify(themeUi));

    // --- вкладка «Инструкция» ---
    const guide = await mainJs(`(() => {
      const nav = document.querySelector('.nav-item[data-screen="guide"]');
      if (nav) nav.click();
      const screen = document.getElementById('screen-guide');
      const text = screen ? screen.textContent : '';
      return {
        activeNav: !!nav && nav.classList.contains('active'),
        activeScreen: !!screen && screen.classList.contains('active'),
        steps: screen ? screen.querySelectorAll('.guide-steps li').length : 0,
        text: text,
        links: screen ? Array.from(screen.querySelectorAll('a')).map((a) => ({
          href: a.getAttribute('href'),
          target: a.getAttribute('target'),
          rel: a.getAttribute('rel')
        })) : []
      };
    })()`);
    check('вкладка «Инструкция» открывается и даёт пошаговый план',
      guide.activeNav && guide.activeScreen && guide.steps >= 5 &&
      guide.text.indexOf('VPN') !== -1 && guide.text.indexOf('403') !== -1 &&
      guide.text.indexOf('sk-or-') !== -1 &&
      guide.text.indexOf('иконку микрофона') !== -1 &&
      guide.text.indexOf('TinyASR') !== -1 &&
      guide.text.indexOf('35 МБ') !== -1 &&
      guide.text.indexOf('Проверить связь') !== -1,
      JSON.stringify({ steps: guide.steps, active: guide.activeScreen }));
    check('в инструкции есть только разрешённая ссылка на ключи OpenRouter',
      guide.links.length >= 1 && guide.links.every((link) =>
        link.href === 'https://openrouter.ai/keys' &&
        link.target === '_blank' && String(link.rel).indexOf('noopener') !== -1),
      JSON.stringify(guide.links));
    await wait(200);
    const guideShotPath = path.join(os.tmpdir(), 'keeper_guide.png');
    const guideShot = await mainWindow.webContents.capturePage();
    fs.writeFileSync(guideShotPath, guideShot.toPNG());
    await mainJs(`document.getElementById('guide-open-settings').click()`);
    const guideToSettings = await mainJs(`({
      nav: document.querySelector('.nav-item[data-screen="settings"]').classList.contains('active'),
      screen: document.getElementById('screen-settings').classList.contains('active')
    })`);
    check('кнопка инструкции ведёт в настройки нейросети',
      guideToSettings.nav && guideToSettings.screen, JSON.stringify(guideToSettings));
    await mainJs(`document.querySelector('[data-screen="chat"]').click()`);

    // --- голосовой ввод: проверка без загрузки модели ---
    const pcmBase64 = (samples) => {
      const bytes = Buffer.alloc(samples.length * 2);
      for (let i = 0; i < samples.length; i += 1) {
        const value = Math.max(-1, Math.min(1, samples[i]));
        bytes.writeInt16LE(Math.round(value < 0 ? value * 32768 : value * 32767), i * 2);
      }
      return bytes.toString('base64');
    };
    const sine = (seconds, rate, amplitude) => {
      const count = Math.round(seconds * rate);
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i += 1) {
        samples[i] = Math.sin(2 * Math.PI * 220 * i / rate) * amplitude;
      }
      return samples;
    };

    const voiceEmpty = await mainJs(`window.keeper.transcribeVoice('', 16000)`);
    check('голосовой канал объясняет пустую запись',
      voiceEmpty && voiceEmpty.ok === false &&
      voiceEmpty.error.indexOf('пустая') !== -1, JSON.stringify(voiceEmpty));
    const voiceBadRate = await mainJs(`window.keeper.transcribeVoice('AAA=', 123)`);
    check('голосовой канал отклоняет неподдерживаемую частоту',
      voiceBadRate && voiceBadRate.ok === false &&
      voiceBadRate.error.indexOf('частот') !== -1, JSON.stringify(voiceBadRate));
    const voiceShort = await voice.transcribePcm16Base64(
      pcmBase64(sine(0.1, 16000, 0.2)), { sampleRate: 16000 });
    check('слишком короткая запись отклоняется до распознавания',
      voiceShort && voiceShort.ok === false &&
      voiceShort.error.indexOf('Слишком короткая') !== -1, JSON.stringify(voiceShort));
    const voiceQuiet = await voice.transcribePcm16Base64(
      pcmBase64(new Float32Array(16000)), { sampleRate: 16000 });
    check('тишина отклоняется, чтобы модель не выдумывала текст',
      voiceQuiet && voiceQuiet.ok === false &&
      voiceQuiet.error.indexOf('Слишком тихо') !== -1, JSON.stringify(voiceQuiet));
    check('повреждённая строка записи отклоняется',
      voice.decodeBase64Pcm16('%%%').ok === false &&
      voice.decodeBase64Pcm16('AAA=').ok === true);
    const resampled = voice.resampleLinear(new Float32Array([0, 1, 0, -1]), 8000, 16000);
    check('передискретизация 8 кГц → 16 кГц даёт верные отсчёты',
      resampled.length === 8 && Math.abs(resampled[1] - 0.5) < 1e-6 &&
      Math.abs(resampled[2] - 1) < 1e-6 && Math.abs(resampled[6] + 1) < 1e-6,
      Array.from(resampled).join(','));
    const padded = new Float32Array(16000 * 3);
    for (let i = 16000; i < 32000; i += 1) {
      padded[i] = Math.sin(2 * Math.PI * 220 * (i - 16000) / 16000) * 0.05;
    }
    const prepared = voice.preprocessSamples(padded, 16000);
    let preparedSum = 0;
    for (let i = 0; i < prepared.length; i += 1) preparedSum += prepared[i];
    const preparedPeak = voice.audioPeak(prepared);
    check('тишина по краям обрезается, тихая речь нормализуется',
      prepared.length >= 23000 && prepared.length <= 25000 &&
      Math.abs(preparedPeak - 0.9) < 0.02 &&
      Math.abs(preparedSum / prepared.length) < 0.001,
      JSON.stringify({ length: prepared.length, peak: preparedPeak,
        mean: preparedSum / prepared.length }));
    const bundled = [
      ['tinyasr-relaxed.wasm', 881201, '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d'],
      ['tinyasr.wasm', 885977, 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7'],
      ['silero_vad.onnx.gz', 1936861, '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13'],
      ['tinypar.tpar.gz', 714848, 'e8b35212b43fd673de7fd86ced813fe44a2b126132a52b1c394d227e04917f4c'],
      ['LICENSE', 11358, 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30']
    ];
    const bundledBad = bundled.filter(([name, size, hash]) => {
      const file = path.join(__dirname, 'tinyasr', name);
      if (!fs.existsSync(file)) return true;
      const bytes = fs.readFileSync(file);
      return bytes.length !== size || tinyasr.sha256(bytes) !== hash;
    }).map(([name]) => name);
    check('ресурсы TinyASR на месте и совпадают с закреплённым коммитом',
      bundledBad.length === 0, bundledBad.join(', '));
    check('распознавание использует TinyASR с моделью под язык',
      voice.ENGINE === 'tinyasr' &&
      voice.TRANSCRIBE_OPTIONS.beam === 4 &&
      tinyasr.languageFor('ru').model === 'en-ru-uk' &&
      tinyasr.languageFor('en').lang === 'en' &&
      tinyasr.languageFor('de').model === 'fr-de' &&
      tinyasr.languageFor('es').model === 'en-es-it-pt' &&
      tinyasr.languageFor('zh').lang === 'zh-Hans' &&
      tinyasr.MODEL_BASE_URL.indexOf(tinyasr.UPSTREAM_COMMIT) !== -1,
      JSON.stringify({ engine: voice.ENGINE, options: voice.TRANSCRIBE_OPTIONS }));
    let injectedLength = 0;
    let injectedOptions = null;
    const injected = await voice.transcribeSamples(sine(1, 8000, 0.2), {
      sampleRate: 8000,
      transcriber: async (audio, options) => {
        injectedLength = audio.length;
        injectedOptions = options;
        return { text: '  Привет,\n это   проверка.  ' };
      }
    });
    check('в распознавание уходит 16 кГц с кодом языка TinyASR, текст нормализуется',
      injected.ok && injected.text === 'Привет, это проверка.' &&
      injectedLength === 16000 && injectedOptions &&
      injectedOptions.language === 'ru' &&
      injectedOptions.model === 'en-ru-uk' && injectedOptions.beam === 4,
      JSON.stringify({ result: injected, length: injectedLength,
        options: injectedOptions }));
    let zhOptions = null;
    const injectedZh = await voice.transcribeSamples(sine(1, 16000, 0.2), {
      sampleRate: 16000,
      language: 'zh',
      transcriber: async (audio, options) => {
        zhOptions = options;
        return { text: ' 你好， 世界。 ' };
      }
    });
    check('китайский уходит с кодом zh-Hans и моделью zh',
      injectedZh.ok && zhOptions &&
      zhOptions.language === 'zh-Hans' && zhOptions.model === 'zh',
      JSON.stringify(zhOptions));

    const voiceUi = await mainJs(`(() => {
      const samples = new Float32Array(1600);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i / 9) * 0.5;
      const b64 = KeeperVoice.encodePcm16Base64(samples);
      const res = KeeperVoice.resampleLinear(new Float32Array([0, 1, 0, -1]), 8000, 16000);
      return {
        target: KeeperVoice.TARGET_RATE,
        maxSeconds: KeeperVoice.MAX_SECONDS,
        b64: b64,
        b64Length: b64.length,
        res: Array.from(res),
        buttonLabel: document.getElementById('chat-voice').getAttribute('aria-label') || '',
        buttonIcon: !!document.querySelector('#chat-voice svg'),
        trackHidden: document.getElementById('voice-track').hidden,
        inputHidden: document.getElementById('chat-input').hidden
      };
    })()`);
    const decodedUi = voice.decodeBase64Pcm16(voiceUi.b64);
    const uiPeak = decodedUi.ok ? voice.audioPeak(decodedUi.samples) : 0;
    check('окно кодирует звук в PCM16 16 кГц, понятный главному процессу',
      voiceUi.target === 16000 && voiceUi.maxSeconds === 60 &&
      voiceUi.b64Length === 4268 && decodedUi.ok &&
      decodedUi.samples.length === 1600 && Math.abs(uiPeak - 0.5) < 0.02 &&
      voiceUi.res.length === 8 && Math.abs(voiceUi.res[1] - 0.5) < 1e-6 &&
      Math.abs(voiceUi.res[2] - 1) < 1e-6 && Math.abs(voiceUi.res[6] + 1) < 1e-6 &&
      voiceUi.buttonLabel.indexOf('Голос') !== -1 && voiceUi.buttonIcon &&
      voiceUi.trackHidden && !voiceUi.inputHidden,
      JSON.stringify({ target: voiceUi.target, len: voiceUi.b64Length,
        samples: decodedUi.ok ? decodedUi.samples.length : 0, peak: uiPeak,
        res: voiceUi.res, label: voiceUi.buttonLabel, icon: voiceUi.buttonIcon,
        trackHidden: voiceUi.trackHidden, inputHidden: voiceUi.inputHidden }));

    const voiceTrackUi = await mainJs(`(() => {
      clearTimeout(voiceTimer);
      voiceTimer = null;
      voiceRecorder = { getLevel: () => 0.08, stop: () => null };
      updateVoiceButton();
      startVoiceTrackAnimation();
      updateVoiceWave();
      const track = document.getElementById('voice-track');
      const input = document.getElementById('chat-input');
      const row = document.getElementById('chat-input-row');
      const mic = document.getElementById('chat-voice');
      const stop = document.getElementById('voice-stop');
      const pill = document.getElementById('chat-input-row');
      const bars = document.getElementById('voice-wave').children;
      const snapshot = {
        trackHidden: track.hidden,
        inputHidden: input.hidden,
        micHidden: mic.hidden,
        stopHidden: stop.hidden,
        stopLabel: stop.getAttribute('aria-label') || '',
        stopSquare: !!document.querySelector('#voice-stop .voice-stop-square'),
        rowRecording: row.classList.contains('is-recording'),
        trackDisplay: getComputedStyle(track).display,
        trackWidth: Math.round(track.getBoundingClientRect().width),
        pillBg: getComputedStyle(pill).backgroundColor,
        pillRadius: getComputedStyle(pill).borderRadius,
        time: document.getElementById('voice-time').textContent,
        bars: bars.length,
        lastBar: bars[bars.length - 1].style.transform,
        sendDisabled: document.getElementById('chat-send').disabled
      };
      stopVoiceTrackAnimation();
      voiceRecorder = null;
      updateVoiceButton();
      return snapshot;
    })()`);
    check('во время записи поле скрыто, показана аудиодорожка, остановка на месте микрофона',
      !voiceTrackUi.trackHidden && voiceTrackUi.inputHidden &&
      voiceTrackUi.micHidden && !voiceTrackUi.stopHidden &&
      voiceTrackUi.rowRecording && voiceTrackUi.trackDisplay === 'flex' &&
      voiceTrackUi.trackWidth > 100 && voiceTrackUi.time === '0:00' &&
      voiceTrackUi.bars === 28 &&
      voiceTrackUi.lastBar !== 'scaleY(0.16)' &&
      voiceTrackUi.stopLabel.indexOf('Остановить') !== -1 &&
      voiceTrackUi.stopSquare && voiceTrackUi.pillBg === 'rgb(240, 239, 236)' &&
      voiceTrackUi.pillRadius === '28px' && voiceTrackUi.sendDisabled,
      JSON.stringify(voiceTrackUi));

    await mainJs(`(() => {
      clearTimeout(voiceTimer);
      voiceTimer = null;
      voiceRecorder = {
        stop: () => ({ pcm16Base64: 'AAA=', sampleRate: 16000, durationMs: 100 })
      };
      updateVoiceButton();
      return true;
    })()`);
    const voiceShortUi = await mainJs(`(async () => {
      await stopVoiceRecording();
      return {
        status: document.getElementById('voice-status').textContent,
        hidden: document.getElementById('voice-status').hidden,
        error: document.getElementById('voice-status').classList.contains('is-error'),
        buttonLabel: document.getElementById('chat-voice').getAttribute('aria-label') || '',
        disabled: document.getElementById('chat-voice').disabled,
        trackHidden: document.getElementById('voice-track').hidden,
        inputHidden: document.getElementById('chat-input').hidden,
        micHidden: document.getElementById('chat-voice').hidden,
        stopHidden: document.getElementById('voice-stop').hidden,
        sendDisabled: document.getElementById('chat-send').disabled
      };
    })()`);
    check('слишком короткая запись в окне не уходит в распознавание',
      !voiceShortUi.hidden && voiceShortUi.error &&
      voiceShortUi.status.indexOf('Слишком короткая') !== -1 &&
      voiceShortUi.buttonLabel.indexOf('Голос') !== -1 && !voiceShortUi.disabled &&
      voiceShortUi.trackHidden && !voiceShortUi.inputHidden &&
      !voiceShortUi.micHidden && voiceShortUi.stopHidden &&
      !voiceShortUi.sendDisabled,
      JSON.stringify(voiceShortUi));
    await mainJs(`(() => { setVoiceStatus('', ''); return true; })()`);

    const status0 = await mainJs(`window.keeper.aiStatus()`);
    check('шифрование Windows доступно', status0 && status0.encryptionAvailable === true,
      JSON.stringify(status0));
    check('ключа пока нет', status0 && status0.hasKey === false);

    const endpoint = ai.endpointFor({ mode: 'openrouter' });
    check('основной режим обращается к OpenRouter',
      endpoint === 'https://openrouter.ai/api/v1/chat/completions', endpoint);

    const shortBuilt = ai.buildChatMessages({
      messages: [{ id: 'm-short', from: 'user', text: 'и в на' }],
      records: startData.records,
      pet: { name: 'Тим' },
      pets: []
    }, 'm-short');
    check('вопрос из коротких слов получает те же записи памяти, что карточка',
      shortBuilt.ok && shortBuilt.messages[0].content.indexOf(TEST_RECORD_TITLE) !== -1);

    let before = store.load().messages.length;
    await mainJs(`(() => {
      document.getElementById('chat-input').value = 'Привет без ключа';
      document.getElementById('chat-send').click();
      return true;
    })()`);
    check('без ключа сообщение пользователя сохраняется',
      await waitFor(() => store.load().messages.length === before + 1, 3000));
    check('без ключа показано примечание про ключ',
      await waitFor(async () => {
        const text = await mainJs(`(document.querySelector('#chat-scroll .msg-note') || {}).textContent || ''`);
        return text.indexOf('Ключ нейросети не задан') !== -1;
      }, 3000));
    check('без ключа ответ нейросети не выдуман',
      store.load().messages.length === before + 1);
    check('без ключа не было запросов к API', requests.length === 0);

    // --- 2. Своя настройка: адрес, модель, ключ (через форму) ---
    await mainJs(`document.querySelector('[data-screen="settings"]').click()`);
    await mainJs(`(() => {
      document.getElementById('ai-mode-custom').click();
      const set = (id, value) => { document.getElementById(id).value = value; };
      set('ai-base-url', ${JSON.stringify(baseUrl + '/')});
      set('ai-model', ${JSON.stringify(TEST_MODEL)});
      set('ai-key', ${JSON.stringify(TEST_KEY)});
      document.getElementById('ai-save').click();
      return true;
    })()`);

    check('адрес API показывается в своём режиме',
      await mainJs(`document.getElementById('ai-url-field').hidden === false`));
    const savedConfig = await waitFor(() => {
      const d = store.load();
      return !!(d && d.ai && d.ai.mode === 'custom' && d.ai.model === TEST_MODEL &&
        fs.existsSync(keyFile));
    }, 5000);
    check('свои настройки и ключ сохранены', savedConfig);
    const customUi = await mainJs(`({
      urlVisible: !document.getElementById('ai-url-field').hidden,
      customModelVisible: !document.getElementById('ai-custom-model-field').hidden,
      listHidden: document.getElementById('ai-openrouter-model-field').hidden,
      customModel: document.getElementById('ai-model').value
    })`);
    check('в своём режиме ручное поле модели видно, список скрыт',
      customUi.urlVisible && customUi.customModelVisible && customUi.listHidden &&
      customUi.customModel === TEST_MODEL, JSON.stringify(customUi));
    const saved = store.load();
    check('адрес API нормализован без хвостового слэша',
      saved.ai.baseUrl === baseUrl, saved.ai.baseUrl);

    const diskText = fs.readFileSync(dataFile, 'utf8');
    const keyBytes = fs.readFileSync(keyFile);
    check('ключа нет открытым текстом в data.json', diskText.indexOf(TEST_KEY) === -1);
    check('ключа нет открытым текстом в файле ключа',
      !keyBytes.includes(Buffer.from(TEST_KEY)) && keyBytes.length > 0,
      'bytes=' + keyBytes.length);
    check('ключ шифруется и читается главным процессом',
      (await secretStore.load()) === TEST_KEY);
    const status1 = await mainJs(`window.keeper.aiStatus()`);
    check('статус ключа: сохранён, без открытого ключа',
      status1 && status1.hasKey === true &&
      JSON.stringify(status1).indexOf(TEST_KEY) === -1,
      JSON.stringify({ hasKey: status1 && status1.hasKey, encryptionAvailable: status1 && status1.encryptionAvailable }));
    const uiAfterSave = await mainJs(`(() => ({
      keyValue: document.getElementById('ai-key').value,
      hint: document.getElementById('ai-key-hint').textContent,
      status: document.getElementById('ai-status').textContent,
      saveDisabled: document.getElementById('ai-save').disabled
    }))()`);
    check('после сохранения поле ключа очищено, статус показывает шифрование',
      uiAfterSave.keyValue === '' && uiAfterSave.hint.indexOf('зашифрован') !== -1 &&
      uiAfterSave.status.indexOf('сохранены') !== -1 && !uiAfterSave.saveDisabled,
      JSON.stringify(uiAfterSave));
    const loadedInWindow = await mainJs(`window.keeper.load()`);
    check('ключ не попадает в данные, которые видит окно',
      JSON.stringify(loadedInWindow).indexOf(TEST_KEY) === -1);

    // --- 3. Проверить связь ---
    requests.length = 0;
    await mainJs(`document.getElementById('ai-test').click()`);
    check('проверка связи прошла',
      await waitFor(async () => {
        const text = await mainJs(`document.getElementById('ai-status').textContent`);
        return text.indexOf('Связь есть') !== -1;
      }, 5000), await mainJs(`document.getElementById('ai-status').textContent`));
    const testRequest = requests[0];
    check('проверка связи отправила запрос с ключом и моделью',
      requests.length === 1 && testRequest.url === '/v1/chat/completions' &&
      testRequest.authorization === 'Bearer ' + TEST_KEY &&
      testRequest.body && testRequest.body.model === TEST_MODEL,
      JSON.stringify({ count: requests.length, url: testRequest && testRequest.url,
        model: testRequest && testRequest.body && testRequest.body.model,
        auth: testRequest && testRequest.authorization ? 'есть' : 'нет' }));
    check('проверка связи даёт запас токенов моделям с размышлением',
      testRequest && testRequest.body && testRequest.body.max_tokens >= 256,
      'max_tokens=' + (testRequest && testRequest.body && testRequest.body.max_tokens));

    // Снимок карточки «Нейросеть» в своём режиме — для просмотра глазами.
    await mainJs(`(() => {
      const card = document.getElementById('ai-mode-openrouter').closest('.card');
      if (card) card.scrollIntoView({ block: 'start' });
      return true;
    })()`);
    await wait(250);
    const settingsShotPath = path.join(os.tmpdir(), 'keeper_ai_settings.png');
    const settingsShot = await mainWindow.webContents.capturePage();
    fs.writeFileSync(settingsShotPath, settingsShot.toPNG());

    // --- 4. Ответ в «Разговоре» с памятью и «печатает…» ---
    await mainJs(`document.querySelector('[data-screen="chat"]').click()`);
    requests.length = 0;
    serverMode = 'reply';
    replyText = 'Помню: помогла проверка памяти и сроков.';
    delayMs = 1200;
    const beforeUser = store.load().messages.filter((m) => m.from === 'user').length;
    const beforePet = store.load().messages.filter((m) => m.from === 'pet').length;
    const QUERY = 'Что помогло с проверкой памяти для нейросети?';
    await mainJs(`(() => {
      document.getElementById('chat-input').value = ${JSON.stringify(QUERY)};
      document.getElementById('chat-send').click();
      return true;
    })()`);
    check('вопрос сохраняется в историю',
      await waitFor(() => store.load().messages.filter((m) => m.from === 'user').length === beforeUser + 1, 3000));
    const typingShown = await waitFor(async () => {
      return await mainJs(`!!document.querySelector('#chat-scroll .msg-typing')`);
    }, 3000);
    check('пока ждём ответ, показано «печатает…»', typingShown);
    const replySaved = await waitFor(() => {
      const list = store.load().messages;
      const last = list[list.length - 1];
      return list.filter((m) => m.from === 'pet').length === beforePet + 1 &&
        last && last.from === 'pet' && last.text === replyText;
    }, 7000);
    check('ответ модели сохранён в историю от имени питомца', replySaved);
    await waitFor(async () => {
      const text = await mainJs(`(() => {
        const rows = document.querySelectorAll('#chat-scroll .msg-pet:not(.msg-typing)');
        return rows.length ? rows[rows.length - 1].textContent : '';
      })()`);
      return text.indexOf(replyText) !== -1;
    }, 3000);
    const chatAfterReply = await mainJs(`(() => ({
      lastPet: (() => {
        const rows = document.querySelectorAll('#chat-scroll .msg-pet:not(.msg-typing)');
        return rows.length ? rows[rows.length - 1].textContent : '';
      })(),
      memoryCard: (() => {
        const cards = document.querySelectorAll('#chat-scroll .memory-card');
        return cards.length ? cards[cards.length - 1].textContent : '';
      })(),
      hasMemoryCard: document.querySelectorAll('#chat-scroll .memory-card').length > 0,
      typing: !!document.querySelector('#chat-scroll .msg-typing')
    }))()`);
    check('ответ виден в «Разговоре»',
      chatAfterReply.lastPet.indexOf(replyText) !== -1, chatAfterReply.lastPet);
    check('карточка найденной памяти остаётся после ответа',
      chatAfterReply.hasMemoryCard &&
      chatAfterReply.memoryCard.indexOf(TEST_RECORD_TITLE) !== -1);
    check('после ответа «печатает…» исчезает', !chatAfterReply.typing);

    const chatRequest = requests[0];
    const sys = chatRequest && chatRequest.body && Array.isArray(chatRequest.body.messages)
      ? chatRequest.body.messages[0] : null;
    const sentMessages = chatRequest && chatRequest.body && Array.isArray(chatRequest.body.messages)
      ? chatRequest.body.messages.slice(1) : [];
    check('в модель ушли последние сообщения и найденная память',
      chatRequest && chatRequest.url === '/v1/chat/completions' &&
      chatRequest.authorization === 'Bearer ' + TEST_KEY &&
      chatRequest.body.model === TEST_MODEL &&
      chatRequest.body.max_tokens >= 800 &&
      !!sys && sys.role === 'system' && sys.content.indexOf(TEST_RECORD_TITLE) !== -1 &&
      sentMessages.length >= 2 &&
      sentMessages[sentMessages.length - 1].role === 'user' &&
      sentMessages[sentMessages.length - 1].content === QUERY,
      JSON.stringify({
        url: chatRequest && chatRequest.url,
        model: chatRequest && chatRequest.body && chatRequest.body.model,
        hasRecord: !!(sys && sys.content.indexOf(TEST_RECORD_TITLE) !== -1),
        history: sentMessages.length
      }));

    // --- 5. Ответ в пузыре питомца ---
    const petReady = await waitFor(async () => {
      const entry = petEntry();
      if (!entry) return false;
      const ready = await petJs(`document.readyState === 'complete' && typeof openBubble === 'function'`);
      return ready === true;
    }, 8000);
    check('окно питомца готово', petReady);
    const petVoice = await petJs(`window.keeper.transcribeVoice('', 16000)`);
    check('голосовой канал закрыт для окна питомца',
      petVoice && petVoice.ok === false &&
      petVoice.error.indexOf('основном окне') !== -1, JSON.stringify(petVoice));
    await petJs(`document.getElementById('pet').click()`);
    check('пузырь питомца открылся',
      await waitFor(() => petJs(`!document.getElementById('bubble').hidden`), 3000));

    requests.length = 0;
    serverMode = 'reply';
    replyText = 'Ответ из пузыря: всё получится.';
    delayMs = 0;
    const beforeBubblePet = store.load().messages.filter((m) => m.from === 'pet').length;
    const BUBBLE_QUERY = 'Вопрос из пузыря питомца';
    await petJs(`(() => {
      document.getElementById('bubble-input').value = ${JSON.stringify(BUBBLE_QUERY)};
      document.getElementById('bubble-send').click();
      return true;
    })()`);
    check('вопрос из пузыря получил ответ модели',
      await waitFor(() => {
        const list = store.load().messages;
        const last = list[list.length - 1];
        return list.filter((m) => m.from === 'pet').length === beforeBubblePet + 1 &&
          last && last.from === 'pet' && last.text === replyText;
      }, 7000));
    await waitFor(async () => {
      const st = await petJs(`(() => {
        const list = document.getElementById('bubble-list');
        const users = list.querySelectorAll('.bubble-msg-user');
        const pets = list.querySelectorAll('.bubble-msg-pet');
        return {
          lastUser: users.length ? users[users.length - 1].textContent : '',
          lastPet: pets.length ? pets[pets.length - 1].textContent : '',
          noteHidden: document.getElementById('bubble-note').hidden,
          typing: !!list.querySelector('.bubble-typing')
        };
      })()`);
      return st.lastPet.indexOf(replyText) !== -1 && !st.typing;
    }, 4000);
    const bubbleState = await petJs(`(() => {
      const list = document.getElementById('bubble-list');
      const users = list.querySelectorAll('.bubble-msg-user');
      const pets = list.querySelectorAll('.bubble-msg-pet');
      return {
        lastUser: users.length ? users[users.length - 1].textContent : '',
        lastPet: pets.length ? pets[pets.length - 1].textContent : '',
        noteHidden: document.getElementById('bubble-note').hidden,
        typing: !!list.querySelector('.bubble-typing')
      };
    })()`);
    check('ответ и вопрос видны в пузыре',
      bubbleState.lastUser.indexOf(BUBBLE_QUERY) !== -1 &&
      bubbleState.lastPet.indexOf(replyText) !== -1,
      JSON.stringify(bubbleState));
    check('в настроенной нейросети пузырь не пишет «нужен ключ»',
      bubbleState.noteHidden && !bubbleState.typing);

    const prevBubbleTheme = nativeTheme.themeSource;
    let bubbleDark = null;
    try {
      nativeTheme.themeSource = 'dark';
      await wait(350);
      bubbleDark = await petJs(`(() => {
        const el = document.getElementById('bubble-input');
        const cs = getComputedStyle(el);
        return {
          dark: matchMedia('(prefers-color-scheme: dark)').matches,
          color: cs.color,
          background: cs.backgroundColor,
          placeholder: getComputedStyle(el, '::placeholder').color
        };
      })()`);
    } finally {
      nativeTheme.themeSource = prevBubbleTheme;
    }
    await wait(250);
    check('в тёмной теме Windows текст в поле пузыря остаётся тёмным',
      !!bubbleDark && bubbleDark.dark === true &&
      bubbleDark.color === 'rgb(32, 48, 42)' &&
      bubbleDark.background === 'rgb(255, 255, 255)' &&
      bubbleDark.placeholder === 'rgb(123, 136, 129)',
      JSON.stringify(bubbleDark));

    const bubbleRequest = requests[0];
    const bubbleMessages = bubbleRequest && bubbleRequest.body && Array.isArray(bubbleRequest.body.messages)
      ? bubbleRequest.body.messages.slice(1) : [];
    check('в пузыре модель получила историю разговора',
      bubbleMessages.some((m) => m.role === 'assistant' && m.content.indexOf('Помню: помогла проверка') !== -1) &&
      bubbleMessages[bubbleMessages.length - 1].content === BUBBLE_QUERY,
      'история=' + bubbleMessages.length);

    // Снимок пузыря с настоящим ответом модели — для просмотра глазами.
    const bubbleRect = await petJs(`(() => {
      const b = document.getElementById('bubble').getBoundingClientRect();
      const p = document.getElementById('pet').getBoundingClientRect();
      return {
        x: Math.max(0, Math.floor(Math.min(b.left, p.left) - 8)),
        y: Math.max(0, Math.floor(Math.min(b.top, p.top) - 8)),
        width: Math.max(1, Math.ceil(Math.max(b.right, p.right) + 8) -
          Math.max(0, Math.floor(Math.min(b.left, p.left) - 8))),
        height: Math.max(1, Math.ceil(Math.max(b.bottom, p.bottom) + 8) -
          Math.max(0, Math.floor(Math.min(b.top, p.top) - 8)))
      };
    })()`);
    const bubbleShotPath = path.join(os.tmpdir(), 'keeper_ai_bubble.png');
    const bubbleShot = await petEntry().win.webContents.capturePage(bubbleRect);
    fs.writeFileSync(bubbleShotPath, bubbleShot.toPNG());

    // --- 6. Ошибка API: сообщение видно, поддельного ответа нет ---
    await mainJs(`document.querySelector('[data-screen="chat"]').click()`);
    serverMode = 'unauthorized';
    delayMs = 0;
    requests.length = 0;
    const beforeErrPet = store.load().messages.filter((m) => m.from === 'pet').length;
    const beforeErrUser = store.load().messages.filter((m) => m.from === 'user').length;
    await mainJs(`(() => {
      document.getElementById('chat-input').value = 'Вопрос с плохим ключом';
      document.getElementById('chat-send').click();
      return true;
    })()`);
    await waitFor(() => store.load().messages.filter((m) => m.from === 'user').length === beforeErrUser + 1, 3000);
    const errorShown = await waitFor(async () => {
      const text = await mainJs(`(document.querySelector('#chat-scroll .msg-note') || {}).textContent || ''`);
      return text.indexOf('Ключ не подошёл') !== -1;
    }, 5000);
    check('ошибка API показана человеку', errorShown);
    await wait(350);
    check('при ошибке API поддельный ответ не записан',
      store.load().messages.filter((m) => m.from === 'pet').length === beforeErrPet &&
      requests.length === 1);
    check('после ошибки «печатает…» исчезает',
      await mainJs(`!document.querySelector('#chat-scroll .msg-typing')`));

    serverMode = 'reply';
    replyText = 'Ответ после ошибки.';
    await mainJs(`(() => {
      document.getElementById('chat-input').value = 'Повторный вопрос';
      document.getElementById('chat-send').click();
      return true;
    })()`);
    check('после ошибки следующий запрос снова работает',
      await waitFor(() => {
        const list = store.load().messages;
        const last = list[list.length - 1];
        return last && last.from === 'pet' && last.text === replyText;
      }, 7000));
    check('примечание об ошибке снято после успешного ответа',
      await waitFor(async () => {
        const text = await mainJs(`(document.querySelector('#chat-scroll .msg-note') || {}).textContent || ''`);
        return text.indexOf('Ключ не подошёл') === -1;
      }, 3000));

    // --- 7. Своя локальная модель без ключа + очистка ключа ---
    await mainJs(`document.querySelector('[data-screen="settings"]').click()`);
    await mainJs(`(() => {
      document.getElementById('ai-clear-key').click();
      document.getElementById('ai-clear-key').click();
      return true;
    })()`);
    check('ключ очищается из файла',
      await waitFor(() => !fs.existsSync(keyFile), 4000));
    check('после очистки статус «ключа нет»',
      await waitFor(async () => {
        const status = await mainJs(`window.keeper.aiStatus()`);
        return status && status.hasKey === false;
      }, 4000));
    check('после очистки поле ключа и подсказка обновлены',
      await waitFor(async () => {
        const st = await mainJs(`({
          value: document.getElementById('ai-key').value,
          hint: document.getElementById('ai-key-hint').textContent,
          placeholder: document.getElementById('ai-key').placeholder
        })`);
        return st.value === '' && st.hint.indexOf('Ключ сохранён') === -1 &&
          st.placeholder.indexOf('сохранён') === -1;
      }, 3000));

    requests.length = 0;
    await mainJs(`document.getElementById('ai-test').click()`);
    check('своя модель без ключа проходит проверку связи',
      await waitFor(async () => {
        const text = await mainJs(`document.getElementById('ai-status').textContent`);
        return text.indexOf('Связь есть') !== -1;
      }, 5000), await mainJs(`document.getElementById('ai-status').textContent`));
    check('без ключа заголовок Authorization не отправляется',
      requests.length === 1 && requests[0].authorization === '',
      'запросов=' + requests.length);

    requests.length = 0;
    replyText = 'Локальная модель отвечает без ключа.';
    await mainJs(`document.querySelector('[data-screen="chat"]').click()`);
    await mainJs(`(() => {
      document.getElementById('chat-input').value = 'Вопрос к локальной модели';
      document.getElementById('chat-send').click();
      return true;
    })()`);
    check('своя модель без ключа отвечает в разговоре',
      await waitFor(() => {
        const list = store.load().messages;
        const last = list[list.length - 1];
        return last && last.from === 'pet' && last.text === replyText;
      }, 7000) && requests.length === 1 && requests[0].authorization === '');

    // --- 8. Возврат в основной режим и выбор модели из списка ---
    await mainJs(`document.querySelector('[data-screen="settings"]').click()`);
    await mainJs(`(() => {
      document.getElementById('ai-mode-openrouter').click();
      document.getElementById('ai-model-select').value = 'openrouter/free';
      document.getElementById('ai-save').click();
      return true;
    })()`);
    check('выбор другой модели из списка сохраняется',
      await waitFor(async () => {
        const d = store.load();
        const disabled = await mainJs(`document.getElementById('ai-save').disabled`);
        return !!(d && d.ai && d.ai.mode === 'openrouter' &&
          d.ai.model === 'openrouter/free') && disabled === false;
      }, 5000));
    await mainJs(`(() => {
      document.getElementById('ai-model-select').value = ${JSON.stringify(ai.DEFAULT_MODEL)};
      document.getElementById('ai-save').click();
      return true;
    })()`);
    check('основной режим снова сохраняется',
      await waitFor(async () => {
        const d = store.load();
        const disabled = await mainJs(`document.getElementById('ai-save').disabled`);
        return !!(d && d.ai && d.ai.mode === 'openrouter' &&
          d.ai.model === ai.DEFAULT_MODEL) && disabled === false;
      }, 5000));
    const finalUi = await mainJs(`({
      urlHidden: document.getElementById('ai-url-field').hidden,
      openrouter: document.getElementById('ai-mode-openrouter').checked,
      saveDisabled: document.getElementById('ai-save').disabled,
      listVisible: !document.getElementById('ai-openrouter-model-field').hidden,
      customModelHidden: document.getElementById('ai-custom-model-field').hidden,
      model: document.getElementById('ai-model-select').value
    })`);
    check('в основном режиме поле адреса скрыто, список моделей виден',
      finalUi.urlHidden && finalUi.openrouter && !finalUi.saveDisabled &&
      finalUi.listVisible && finalUi.customModelHidden &&
      finalUi.model === ai.DEFAULT_MODEL,
      JSON.stringify(finalUi));

    // --- 9. Понятные ошибки 403 и 429 ---
    serverMode = 'forbidden';
    const forbidden = await ai.chatCompletion({
      config: { mode: 'custom', baseUrl: baseUrl, model: TEST_MODEL },
      apiKey: TEST_KEY,
      messages: [{ role: 'user', content: 'Проверка 403' }],
      timeoutMs: 5000
    });
    check('403 политики безопасности не обвиняет ключ',
      !forbidden.ok && forbidden.error.indexOf('403') !== -1 &&
      forbidden.error.indexOf('политикой безопасности') !== -1 &&
      forbidden.error.indexOf('Ключ не подошёл') === -1,
      forbidden.error);

    serverMode = 'rate-limited';
    const limited = await ai.chatCompletion({
      config: { mode: 'custom', baseUrl: baseUrl, model: TEST_MODEL },
      apiKey: TEST_KEY,
      messages: [{ role: 'user', content: 'Проверка 429' }],
      timeoutMs: 5000
    });
    check('429 объясняет перегрузку модели и советует выбрать другую',
      !limited.ok && limited.error.indexOf('перегружена') !== -1 &&
      limited.error.indexOf('другую модель') !== -1,
      limited.error);

    serverMode = 'length-empty';
    const truncated = await ai.chatCompletion({
      config: { mode: 'custom', baseUrl: baseUrl, model: TEST_MODEL },
      apiKey: TEST_KEY,
      messages: [{ role: 'user', content: 'Проверка лимита размышления' }],
      maxTokens: 64,
      timeoutMs: 5000
    });
    check('пустой ответ из-за лимита размышления объясняется понятно',
      !truncated.ok && truncated.error.indexOf('лимит токенов на размышления') !== -1,
      truncated.error);
    serverMode = 'reply';

    console.log('AITEST: ' + JSON.stringify({
      settingsShot: settingsShotPath,
      bubbleShot: bubbleShotPath,
      guideShot: guideShotPath,
      checks: checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name)
    }));
  } catch (err) {
    console.log('AITEST: FAILED ' + (err && err.message ? err.message : err) +
      ' checks=' + JSON.stringify(checks));
  } finally {
    try {
      if (server) {
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        server.close();
      }
    } catch (err) { /* сервер уже закрыт */ }
    try {
      for (const [file, bytes] of filesSnapshot) {
        if (bytes === null) {
          if (fs.existsSync(file)) fs.unlinkSync(file);
        } else {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, bytes);
        }
      }
    } catch (err) {
      console.log('AITEST: cleanup failed ' + (err && err.message ? err.message : err));
    }
    app.quit();
  }
}

// Запуск: electron . --i18n-test --user-data-dir=<свежая папка>
// Проверка локализации: словари и разметка, смена языка в основном окне
// и пузыре питомца, сохранение выбора, перевод образцов только при показе,
// выжимка капсулы, запрос к нейросети и голосовой ввод на языке интерфейса.
// Повторный запуск на том же профиле проверяет старт на сохранённом языке.
async function runI18nTest({ mainWindow, app, store, getPetWindows }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fs = require('fs');
  const path = require('path');
  const JSZip = require('jszip');
  const i18n = require('./i18n');
  const ai = require('./ai');
  const voice = require('./voice');
  const { buildCapsule } = require('./capsule');

  const LANGS = ['en', 'zh', 'es', 'de'];
  const TINYASR_LANG = { en: 'en', zh: 'zh-Hans', es: 'es', de: 'de' };
  const SEARCH_QUERY = { en: 'quarterly', zh: '季度', es: 'trimestral', de: 'Quartalsbericht' };
  const AI_QUERY = {
    en: 'What helped with the quarterly report?',
    zh: '季度报告是怎么提前完成的？',
    es: '¿Qué ayudó con el informe trimestral?',
    de: 'Was hat beim Quartalsbericht geholfen?'
  };

  const checks = [];
  const check = (name, ok, extra) => checks.push({ name: name, ok: !!ok, extra: extra });

  const waitFor = async (predicate, timeout) => {
    const end = Date.now() + (timeout || 6000);
    while (Date.now() < end) {
      let value = false;
      try {
        value = await predicate();
      } catch (err) {
        value = false;
      }
      if (value) return true;
      await wait(100);
    }
    return false;
  };

  const mainJs = (code) => mainWindow.webContents.executeJavaScript(code);
  const petEntry = () => {
    const list = getPetWindows() || [];
    return list.find((entry) => entry && entry.win && !entry.win.isDestroyed()) || null;
  };
  const petJs = (code) => {
    const entry = petEntry();
    if (!entry) return Promise.reject(new Error('нет окна питомца'));
    return entry.win.webContents.executeJavaScript(code);
  };

  try {
    await wait(2500);

    // --- 1. Словари: одинаковый набор ключей, переводы, плейсхолдеры ---
    const dicts = {};
    for (const lang of LANGS) dicts[lang] = require('./locales/' + lang + '.js');
    const keyList = Object.keys(dicts.en);
    const sameKeys = LANGS.every((lang) => {
      const keys = Object.keys(dicts[lang]);
      return keys.length === keyList.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(dicts[lang], key));
    });
    check('во всех четырёх словарях одинаковый набор ключей', sameKeys, keyList.length + ' ключей');
    check('ключей не меньше 365', keyList.length >= 365, keyList.length);

    const emptyKeys = [];
    const sameAsSource = [];
    for (const lang of LANGS) {
      for (const [key, value] of Object.entries(dicts[lang])) {
        if (typeof value !== 'string' || !value.trim()) emptyKeys.push(lang + ':' + key);
        else if (value === key) sameAsSource.push(lang + ':' + key);
      }
    }
    check('все переводы заполнены', emptyKeys.length === 0, emptyKeys.slice(0, 5).join(' | '));
    check('переводы не повторяют русский ключ', sameAsSource.length === 0,
      sameAsSource.slice(0, 5).join(' | '));

    const placeholders = (text) => (String(text).match(/\{\w+\}/g) || []).sort().join(',');
    const badPlaceholders = [];
    for (const lang of LANGS) {
      for (const [key, value] of Object.entries(dicts[lang])) {
        if (placeholders(key) !== placeholders(value)) badPlaceholders.push(lang + ':' + key);
      }
    }
    check('плейсхолдеры {name} сохранены во всех переводах', badPlaceholders.length === 0,
      badPlaceholders.slice(0, 5).join(' | '));

    const decodeHtml = (text) => text
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&laquo;/g, '«').replace(/&raquo;/g, '»')
      .replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');
    const htmlKeys = [];
    for (const file of ['renderer/index.html', 'renderer/pet.html']) {
      const html = fs.readFileSync(path.join(__dirname, file), 'utf8');
      for (const match of html.matchAll(/data-i18n(?:-html|-placeholder|-title|-aria-label)?="([^"]*)"/g)) {
        htmlKeys.push({ file: file, key: decodeHtml(match[1]) });
      }
    }
    const missingHtml = [];
    for (const item of htmlKeys) {
      for (const lang of LANGS) {
        if (!i18n.hasTranslation(lang, item.key)) {
          missingHtml.push(lang + ':' + item.key.slice(0, 40));
        }
      }
    }
    check('все статичные подписи разметки есть в словарях',
      htmlKeys.length >= 100 && missingHtml.length === 0,
      htmlKeys.length + ' подписей, нет: ' + missingHtml.join(' | '));

    // --- 2. Числа и даты ---
    check('склонения счётчиков по языкам',
      i18n.count(1, 'record', 'en') === '1 record' &&
      i18n.count(2, 'record', 'en') === '2 records' &&
      i18n.count(1, 'record', 'zh') === '1 条记录' &&
      i18n.count(2, 'record', 'es') === '2 registros' &&
      i18n.count(2, 'record', 'de') === '2 Einträge' &&
      i18n.count(2, 'record', 'ru') === '2 записи',
      [i18n.count(1, 'record', 'en'), i18n.count(1, 'record', 'zh'),
        i18n.count(2, 'record', 'es'), i18n.count(2, 'record', 'de')].join(' | '));
    check('короткие и длинные даты на языке интерфейса',
      i18n.localizeDate('14 ноя', 'en') === '14 Nov' &&
      i18n.localizeDate('14 ноя', 'zh') === '11月14日' &&
      i18n.localizeDate('14 ноя', 'es') === '14 nov' &&
      i18n.localizeDate('14 ноя', 'de') === '14 Nov' &&
      i18n.localizeDate('11月14日', 'ru') === '14 ноя' &&
      i18n.formatLongDate('2026-11-14T10:00:00.000Z', 'en') === 'November 14, 2026' &&
      i18n.formatLongDate('2026-11-14T10:00:00.000Z', 'zh') === '2026年11月14日' &&
      i18n.formatLongDate('2026-11-14T10:00:00.000Z', 'de') === '14. November 2026',
      [i18n.localizeDate('14 ноя', 'zh'),
        i18n.formatLongDate('2026-11-14T10:00:00.000Z', 'de')].join(' | '));

    const sampleData = JSON.parse(JSON.stringify(store.load()));

    // --- 3. Старт на сохранённом языке (на первом запуске — ru) ---
    const expectedInitial = i18n.normalizeLanguage(sampleData && sampleData.language);
    const preloadInfo = await mainJs(`({
      initialLanguage: window.keeper.initialLanguage,
      hasBridge: typeof window.keeper.onLanguageChanged === 'function'
    })`);
    check('preload передал язык из сохранённых данных',
      preloadInfo.initialLanguage === expectedInitial && preloadInfo.hasBridge,
      JSON.stringify(preloadInfo));

    const initialUi = await mainJs(`(() => {
      const I = window.KeeperI18n;
      const bad = [];
      document.querySelectorAll('[data-i18n]').forEach((node) => {
        if (node.textContent !== I.t(node.getAttribute('data-i18n'))) {
          bad.push(node.getAttribute('data-i18n'));
        }
      });
      const attrBad = [];
      ['title', 'aria-label'].forEach((attr) => {
        document.querySelectorAll('[data-i18n-' + attr + ']').forEach((node) => {
          if (node.getAttribute(attr) !== I.t(node.getAttribute('data-i18n-' + attr))) {
            attrBad.push(attr + ':' + node.getAttribute('data-i18n-' + attr));
          }
        });
      });
      document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
        if (node.id === 'ai-model' || node.id === 'ai-key') return;
        if (node.getAttribute('placeholder') !== I.t(node.getAttribute('data-i18n-placeholder'))) {
          attrBad.push('placeholder:' + node.getAttribute('data-i18n-placeholder'));
        }
      });
      const htmlBad = [];
      document.querySelectorAll('[data-i18n-html]').forEach((node) => {
        const expected = I.t(node.getAttribute('data-i18n-html')).replace(/<[^>]*>/g, '');
        if (node.textContent !== expected) htmlBad.push(node.getAttribute('data-i18n-html').slice(0, 40));
      });
      return {
        title: document.title,
        htmlLang: document.documentElement.lang,
        select: document.getElementById('language-select').value,
        missing: I.getMissing('en').concat(I.getMissing('zh'), I.getMissing('es'), I.getMissing('de')),
        bad: bad.slice(0, 5),
        attrBad: attrBad.slice(0, 5),
        htmlBad: htmlBad.slice(0, 5),
        storedFirstTitle: (DATA.records[0] || {}).title,
        shownFirstTitle: (document.querySelector('#records .record-title') || {}).textContent || ''
      };
    })()`);
    const expectedInitialTitle = i18n.translate(expectedInitial, 'Хранитель опыта');
    const expectedInitialShown = sampleData.records[0]
      ? i18n.localizedRecord(sampleData.records[0], expectedInitial).title
      : '';
    check('окно стартует на сохранённом языке без русских подписей',
      initialUi.title === expectedInitialTitle &&
      mainWindow.getTitle() === expectedInitialTitle &&
      initialUi.htmlLang === i18n.HTML_LANG[expectedInitial] &&
      initialUi.select === expectedInitial &&
      initialUi.bad.length === 0 && initialUi.attrBad.length === 0 && initialUi.htmlBad.length === 0,
      JSON.stringify(initialUi));
    check('при старте нет пропущенных ключей',
      initialUi.missing.length === 0, initialUi.missing.slice(0, 5).join(' | '));
    check('на старте образец показан на языке, а в данных остался русский исходник',
      initialUi.shownFirstTitle === expectedInitialShown &&
      initialUi.storedFirstTitle === sampleData.records[0].title,
      JSON.stringify({ shown: initialUi.shownFirstTitle, stored: initialUi.storedFirstTitle }));

    const expectedInitialPetName = i18n.translate(expectedInitial, '{name} · день {day}', {
      name: i18n.petName(sampleData, expectedInitial),
      day: sampleData.pet.day
    });
    const petStarted = await waitFor(async () => {
      const info = await petJs(`({
        lang: document.documentElement.lang,
        bubbleName: document.getElementById('bubble-name').textContent,
        missing: window.KeeperI18n.getMissing('en').concat(
          window.KeeperI18n.getMissing('zh'),
          window.KeeperI18n.getMissing('es'),
          window.KeeperI18n.getMissing('de'))
      })`);
      return info.lang === i18n.HTML_LANG[expectedInitial] &&
        info.bubbleName === expectedInitialPetName &&
        info.missing.length === 0;
    }, 5000);
    check('подложка питомца стартует на сохранённом языке', petStarted,
      JSON.stringify({ lang: i18n.HTML_LANG[expectedInitial], name: expectedInitialPetName }));

    // --- 4. Переключение языка в окне и пузыре питомца ---
    const originalRecordsJson = JSON.stringify(sampleData.records.map((r) => ({
      id: r.id, title: r.title, body: r.body
    })));
    const originalTitlesJson = JSON.stringify(sampleData.records.map((r) => r.title));
    const sectionKeys = ['Все', 'Память', 'Знания', 'Опыт', 'Навык', 'Ошибка'];
    let enEdit = null;

    for (const lang of LANGS) {
      await mainJs(`(() => {
        const select = document.getElementById('language-select');
        select.value = ${JSON.stringify(lang)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);

      const expectedTitle = i18n.translate(lang, 'Хранитель опыта');
      const savedAndTitled = await waitFor(async () => {
        const disk = store.load();
        return !!(disk && disk.language === lang && mainWindow.getTitle() === expectedTitle);
      }, 6000);
      check(lang + ': язык сохранён в data.json и заголовок окна переведён', savedAndTitled,
        JSON.stringify({ diskLang: store.load() && store.load().language, title: mainWindow.getTitle() }));

      const query = SEARCH_QUERY[lang];
      const ui = await mainJs(`(() => {
        const I = window.KeeperI18n;
        const lang = ${JSON.stringify(lang)};
        const tr = (source, vars) => I.translate(lang, source, vars);
        const query = ${JSON.stringify(query)};
        const bad = [];
        document.querySelectorAll('[data-i18n]').forEach((node) => {
          if (node.textContent !== tr(node.getAttribute('data-i18n'))) {
            bad.push(node.getAttribute('data-i18n'));
          }
        });
        ['title', 'aria-label'].forEach((attr) => {
          document.querySelectorAll('[data-i18n-' + attr + ']').forEach((node) => {
            if (node.getAttribute(attr) !== tr(node.getAttribute('data-i18n-' + attr))) {
              bad.push(attr + ':' + node.getAttribute('data-i18n-' + attr));
            }
          });
        });
        document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
          if (node.id === 'ai-model' || node.id === 'ai-key') return;
          if (node.getAttribute('placeholder') !== tr(node.getAttribute('data-i18n-placeholder'))) {
            bad.push('placeholder:' + node.getAttribute('data-i18n-placeholder'));
          }
        });
        let htmlBad = 0;
        document.querySelectorAll('[data-i18n-html]').forEach((node) => {
          const expected = tr(node.getAttribute('data-i18n-html')).replace(/<[^>]*>/g, '');
          if (node.textContent !== expected) htmlBad += 1;
        });
        const card = buildMemoryCard(query);
        const found = searchSourceRecords(DATA.records, query);
        return {
          bad: bad.slice(0, 8),
          htmlBad: htmlBad,
          missing: I.getMissing(lang).slice(0, 8),
          docTitle: document.title,
          htmlLang: document.documentElement.lang,
          select: document.getElementById('language-select').value,
          sideName: document.getElementById('side-name').textContent,
          sideStatus: document.getElementById('side-status').textContent,
          petName: document.getElementById('pet-name').textContent,
          petStage: document.getElementById('pet-stage').textContent,
          petDay: document.getElementById('pet-day').textContent,
          chatHint: document.getElementById('chat-pet-hint').textContent,
          chatPlaceholder: document.getElementById('chat-input').placeholder,
          filterLabels: Array.from(document.querySelectorAll('#filters .filter')).map((n) => n.textContent),
          recordTitles: Array.from(document.querySelectorAll('#records .record-title')).map((n) => n.textContent),
          recordFeet: Array.from(document.querySelectorAll('#records .record-foot > span')).map((n) => n.textContent),
          capRows: Array.from(document.querySelectorAll('#capsule-rows .cap-row')).map((n) => n.textContent),
          chipLabels: Array.from(document.querySelectorAll('#chips .chip')).map((n) => n.textContent),
          petCards: Array.from(document.querySelectorAll('#pets-grid .pet-card')).map((cardNode) => ({
            name: cardNode.querySelector('.pet-card-name').textContent,
            species: cardNode.querySelector('.pet-card-species').textContent,
            text: cardNode.querySelector('.pet-card-text').textContent
          })),
          settingNames: Array.from(document.querySelectorAll('#settings-rows .cap-name')).map((n) => n.textContent),
          petsHint: document.getElementById('pets-hint').textContent,
          aiKeyHint: document.getElementById('ai-key-hint').textContent,
          aiKeyPlaceholder: document.getElementById('ai-key').placeholder,
          aiModelPlaceholder: document.getElementById('ai-model').placeholder,
          memoryCard: {
            head: card.querySelector('.memory-head').textContent,
            titles: Array.from(card.querySelectorAll('.memory-title')).map((n) => n.textContent),
            tags: Array.from(card.querySelectorAll('.tag')).map((n) => n.textContent),
            foot: Array.from(card.querySelectorAll('.memory-foot')).map((n) => n.textContent)
          },
          foundTitles: found.map((r) => I.recordTitle(r)),
          storedUnchanged: JSON.stringify(DATA.records.map((r) => ({
            id: r.id, title: r.title, body: r.body
          }))) === ${JSON.stringify(originalRecordsJson)},
          storedLang: DATA.language
        };
      })()`);

      check(lang + ': статичные подписи, атрибуты и HTML-тексты переведены',
        ui.bad.length === 0 && ui.htmlBad === 0, ui.bad.join(' | ') + ' htmlBad=' + ui.htmlBad);
      check(lang + ': при отрисовке не пропущено ни одного ключа',
        ui.missing.length === 0, ui.missing.join(' | '));
      check(lang + ': заголовок, lang и выбор языка совпали',
        ui.docTitle === expectedTitle && ui.htmlLang === i18n.HTML_LANG[lang] &&
        ui.select === lang && ui.storedLang === lang,
        JSON.stringify({ docTitle: ui.docTitle, htmlLang: ui.htmlLang, select: ui.select }));
      check(lang + ': сайдбар, питомец и подсказки разговора переведены',
        ui.sideName === i18n.petName(sampleData, lang) &&
        ui.petName === i18n.petName(sampleData, lang) &&
        ui.sideStatus.indexOf(i18n.translate(lang, 'Детёныш')) === 0 &&
        ui.petStage.indexOf(i18n.translate(lang, 'Детёныш')) === 0 &&
        ui.petDay === i18n.translate(lang, 'день {n}', { n: sampleData.pet.day }) &&
        ui.chatHint === i18n.translate(lang, '{name} спрашивает', {
          name: i18n.petName(sampleData, lang)
        }) &&
        ui.chatPlaceholder === i18n.translate(lang, 'Напишите ответ…'),
        JSON.stringify({
          sideName: ui.sideName, sideStatus: ui.sideStatus, petStage: ui.petStage,
          chatHint: ui.chatHint
        }));
      check(lang + ': фильтры и записи показаны на языке, данные не изменились',
        JSON.stringify(ui.filterLabels) === JSON.stringify(sectionKeys.map((s) => i18n.translate(lang, s))) &&
        JSON.stringify(ui.recordTitles.slice().sort()) === JSON.stringify(
          sampleData.records.map((r) => i18n.localizedRecord(r, lang).title).sort()) &&
        JSON.stringify(ui.recordFeet.slice().sort()) === JSON.stringify(
          sampleData.records.map((r) =>
            i18n.localizeDate(r.date, lang) + ' · ' + i18n.sourceLabel(r.source, lang)).sort()) &&
        ui.storedUnchanged === true,
        JSON.stringify({
          storedUnchanged: ui.storedUnchanged,
          filters: ui.filterLabels.slice(0, 2),
          titles: ui.recordTitles.slice(0, 2),
          feet: ui.recordFeet.slice(0, 2)
        }));
      check(lang + ': капсула, питомцы и настройки переведены',
        ui.capRows.length === 6 &&
        sampleData.capsule.every((section, index) =>
          ui.capRows[index].indexOf(i18n.capsuleSectionName(section, lang)) !== -1) &&
        JSON.stringify(ui.chipLabels) === JSON.stringify(sampleData.chips.map((c) => i18n.chipText(c, lang))) &&
        ui.petCards.length === sampleData.pets.length &&
        sampleData.pets.every((pet, index) =>
          ui.petCards[index].name === i18n.petValue(pet, 'name', lang) &&
          ui.petCards[index].species ===
            i18n.petValue(pet, 'species', lang) + ' · ' + i18n.petValue(pet, 'character', lang) &&
          ui.petCards[index].text === i18n.petValue(pet, 'text', lang)) &&
        JSON.stringify(ui.settingNames) === JSON.stringify(
          sampleData.settings.map((s) => i18n.settingName(s, lang))) &&
        ui.petsHint === i18n.translate(lang, 'открыто: {unlocked} из {total}', {
          unlocked: sampleData.pets.filter((p) => p.unlocked).length,
          total: sampleData.pets.length
        }) &&
        ui.aiKeyHint === i18n.translate(lang, 'Ключ хранится только на этом компьютере в зашифрованном виде.') &&
        ui.aiKeyPlaceholder === i18n.translate(lang, 'Вставьте ключ') &&
        ui.aiModelPlaceholder === sampleData.ai.model,
        JSON.stringify({
          capRows: ui.capRows.slice(0, 2), petCards: ui.petCards.slice(0, 1),
          settings: ui.settingNames, petsHint: ui.petsHint,
          aiKeyHint: ui.aiKeyHint, aiKeyPlaceholder: ui.aiKeyPlaceholder,
          aiModelPlaceholder: ui.aiModelPlaceholder
        }));
      const expectedMemoryTitle = i18n.translate(lang, 'Отчёт за квартал сдан на день раньше');
      check(lang + ': карточка памяти и поиск работают на языке интерфейса',
        ui.foundTitles.length === 1 && ui.foundTitles[0] === expectedMemoryTitle &&
        ui.memoryCard.head === i18n.translate(lang, 'Память · {count}', {
          count: i18n.count(1, 'record', lang)
        }) &&
        JSON.stringify(ui.memoryCard.titles) === JSON.stringify([expectedMemoryTitle]) &&
        JSON.stringify(ui.memoryCard.tags) === JSON.stringify([
          i18n.translate(lang, sampleData.records.find((r) => r.id === 'exp-quarter-report').section)
        ]) &&
        ui.memoryCard.foot[0] === i18n.localizeDate(
          sampleData.records.find((r) => r.id === 'exp-quarter-report').date, lang),
        JSON.stringify({ found: ui.foundTitles, card: ui.memoryCard }));

      if (lang === 'en') {
        enEdit = await mainJs(`(() => {
          const first = document.querySelector('#records .record');
          const editBtn = first
            ? first.querySelector('.record-actions .link-btn:not(.link-danger)')
            : null;
          if (!editBtn) return { open: false };
          editBtn.click();
          const form = document.querySelector('#record-editor .record-form');
          if (!form) return { open: false };
          const titleInput = form.querySelector('input.form-input');
          const bodyInput = form.querySelector('textarea');
          const select = form.querySelector('select');
          const info = {
            open: true,
            titleValue: titleInput.value,
            bodyValue: bodyInput.value,
            placeholders: [titleInput.placeholder, bodyInput.placeholder],
            sectionValues: Array.from(select.options).map((o) => o.value),
            sectionLabels: Array.from(select.options).map((o) => o.textContent),
            buttons: Array.from(form.querySelectorAll('.form-actions button')).map((b) => b.textContent)
          };
          const cancelBtn = form.querySelectorAll('.form-actions button')[1];
          if (cancelBtn) cancelBtn.click();
          info.closed = !document.querySelector('#record-editor .record-form');
          return info;
        })()`);
      }

      const expectedPetName = i18n.translate(lang, '{name} · день {day}', {
        name: i18n.petName(sampleData, lang),
        day: sampleData.pet.day
      });
      const petOk = await waitFor(async () => {
        const info = await petJs(`(() => {
          const I = window.KeeperI18n;
          const bad = [];
          document.querySelectorAll('#bubble [data-i18n]').forEach((node) => {
            if (node.id === 'bubble-name') return;
            if (node.textContent !== I.t(node.getAttribute('data-i18n'))) {
              bad.push(node.getAttribute('data-i18n'));
            }
          });
          return {
            lang: document.documentElement.lang,
            bubbleName: document.getElementById('bubble-name').textContent,
            openLabel: document.getElementById('bubble-open').textContent,
            placeholder: document.getElementById('bubble-input').placeholder,
            missing: I.getMissing(${JSON.stringify(lang)}).slice(0, 8),
            bad: bad.slice(0, 5)
          };
        })()`);
        return info.lang === i18n.HTML_LANG[lang] &&
          info.bubbleName === expectedPetName &&
          info.missing.length === 0 && info.bad.length === 0;
      }, 6000);
      const petInfo = await petJs(`({
        lang: document.documentElement.lang,
        bubbleName: document.getElementById('bubble-name').textContent,
        openLabel: document.getElementById('bubble-open').textContent,
        placeholder: document.getElementById('bubble-input').placeholder,
        missing: window.KeeperI18n.getMissing(${JSON.stringify(lang)}).slice(0, 8),
        bad: (() => {
          const I = window.KeeperI18n;
          const list = [];
          document.querySelectorAll('#bubble [data-i18n]').forEach((node) => {
            if (node.id === 'bubble-name') return;
            if (node.textContent !== I.t(node.getAttribute('data-i18n'))) {
              list.push(node.getAttribute('data-i18n'));
            }
          });
          return list.slice(0, 5);
        })()
      })`);
      check(lang + ': пузырь питомца перешёл на тот же язык',
        petOk && petInfo.openLabel === i18n.translate(lang, 'Открыть полностью') &&
        petInfo.placeholder === i18n.translate(lang, 'Написать…'),
        JSON.stringify(petInfo));
    }

    check('форма правки показывает канонические русские данные, а подписи по-английски',
      !!enEdit && enEdit.open === true && enEdit.closed === true &&
      enEdit.titleValue === sampleData.records[0].title &&
      enEdit.bodyValue === sampleData.records[0].body &&
      JSON.stringify(enEdit.sectionValues) === JSON.stringify(['Память', 'Знания', 'Опыт', 'Навык', 'Ошибка']) &&
      JSON.stringify(enEdit.sectionLabels) === JSON.stringify(
        ['Память', 'Знания', 'Опыт', 'Навык', 'Ошибка'].map((s) => i18n.translate('en', s))) &&
      JSON.stringify(enEdit.placeholders) === JSON.stringify([
        i18n.translate('en', 'Заголовок'), i18n.translate('en', 'Что запомнить')
      ]) &&
      JSON.stringify(enEdit.buttons) === JSON.stringify([
        i18n.translate('en', 'Сохранить'), i18n.translate('en', 'Отмена')
      ]),
      JSON.stringify(enEdit));

    const finalDisk = store.load();
    check('после переключений на диске последний язык, записи не изменились',
      finalDisk && finalDisk.language === 'de' &&
      mainWindow.getTitle() === i18n.translate('de', 'Хранитель опыта') &&
      JSON.stringify(finalDisk.records.map((r) => r.title)) === originalTitlesJson,
      JSON.stringify({ language: finalDisk && finalDisk.language, title: mainWindow.getTitle() }));
    check('главный процесс не жаловался на пропущенные ключи',
      LANGS.every((lang) => i18n.getMissing(lang).length === 0),
      LANGS.map((lang) => lang + ':' + i18n.getMissing(lang).slice(0, 3).join(',')).join(' | '));

    // --- 5. Капсула: выжимка переводится, паспорт и jsonl — канонические ---
    const capsuleData = JSON.parse(JSON.stringify(sampleData));
    capsuleData.capsule.forEach((section) => {
      if (section.section) section.enabled = true;
    });
    capsuleData.records.forEach((record) => { record.shareable = true; });
    capsuleData.pet.name = 'Рыжик';
    if (Array.isArray(capsuleData.pets)) {
      capsuleData.pets.forEach((pet) => { pet.name = 'Рыжик'; });
    }
    capsuleData.records.push({
      id: 'custom-note',
      section: 'Опыт',
      title: 'Моя личная заметка',
      body: 'Текст остаётся как есть.',
      date: '14 ноя',
      source: 'добавлено вручную',
      shareable: true
    });

    const capsuleRu = await buildCapsule(capsuleData, { language: 'ru' });
    const zipRu = await JSZip.loadAsync(capsuleRu.buffer);
    const digestRu = await zipRu.file('digest.md').async('string');
    check('русская выжимка капсулы не изменилась',
      digestRu.indexOf('# Капсула опыта') === 0 &&
      digestRu.indexOf('Отчёт за квартал сдан на день раньше') !== -1 &&
      digestRu.indexOf('## Опыт') !== -1,
      digestRu.slice(0, 120));

    for (const lang of LANGS) {
      const built = await buildCapsule(capsuleData, { language: lang });
      const zip = await JSZip.loadAsync(built.buffer);
      const digest = await zip.file('digest.md').async('string');
      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      const expSection = manifest.sections.find((s) => s.key === 'experience');
      const jsonl = expSection && expSection.records
        ? await zip.file(expSection.file).async('string')
        : '';
      const customLine = jsonl.trim().split('\n')
        .map((line) => JSON.parse(line))
        .find((record) => record.id === 'custom-note');
      const quarterlyBody = sampleData.records.find((r) => r.id === 'exp-quarter-report').body;
      check(lang + ': выжимка капсулы переведена, личные имена и заметки — как есть',
        digest.indexOf('# ' + i18n.translate(lang, 'Капсула опыта')) === 0 &&
        digest.indexOf('Питомец') === -1 &&
        digest.indexOf('Рыжик') !== -1 &&
        digest.indexOf('### ' + i18n.translate(lang, 'Отчёт за квартал сдан на день раньше')) !== -1 &&
        digest.indexOf(i18n.translate(lang, quarterlyBody)) !== -1 &&
        digest.indexOf('## ' + i18n.translate(lang, 'Опыт')) !== -1 &&
        digest.indexOf('### Моя личная заметка') !== -1 &&
        digest.indexOf('Текст остаётся как есть.') !== -1 &&
        digest.indexOf(i18n.localizeDate('14 ноя', lang)) !== -1,
        digest.slice(0, 260));
      check(lang + ': паспорт и jsonl капсулы остаются в русском каноне',
        manifest.format === 'experience-keeper-capsule' &&
        manifest.sections.find((s) => s.key === 'knowledge').name === 'Знания' &&
        expSection && expSection.name === 'Опыт' &&
        !!customLine && customLine.title === 'Моя личная заметка' &&
        customLine.section === 'Опыт' && customLine.body === 'Текст остаётся как есть.' &&
        customLine.source === 'добавлено вручную',
        JSON.stringify({
          sections: manifest.sections.map((s) => s.name + ':' + s.records),
          custom: customLine
        }));
    }

    let capsuleError = '';
    try {
      await buildCapsule({}, { language: 'en' });
    } catch (err) {
      capsuleError = err && err.message ? err.message : String(err);
    }
    check('ошибка капсулы переведена',
      capsuleError === i18n.translate('en', 'нет данных для капсулы'), capsuleError);

    // --- 6. Нейросеть: системный запрос и ошибки на языке интерфейса ---
    for (const lang of LANGS) {
      const promptData = JSON.parse(JSON.stringify(sampleData));
      promptData.messages = [
        { from: 'pet', text: sampleData.messages[0].text, time: '14:02' },
        { from: 'user', text: AI_QUERY[lang], time: '14:04' }
      ];
      const built = ai.buildChatMessages(promptData, null, lang);
      const system = built && built.ok && built.messages && built.messages[0]
        ? built.messages[0].content
        : '';
      const characterText = i18n.translate(lang, 'Твой характер: {character}.', {
        character: i18n.translate(lang, 'Спокойный').toLowerCase()
      });
      const offline = await ai.chatCompletion({
        config: { mode: 'custom', baseUrl: 'http://127.0.0.1:9/v1', model: 'test-model' },
        apiKey: 'test-key',
        messages: [{ role: 'user', content: 'test' }],
        timeoutMs: 3000,
        lang: lang,
        fetchImpl: async () => { throw new Error('offline'); }
      });
      check(lang + ': запрос к нейросети и ошибки на языке интерфейса',
        !!built && built.ok === true && built.found >= 1 &&
        system.indexOf(characterText) !== -1 &&
        system.indexOf(i18n.translate(lang, 'Отчёт за квартал сдан на день раньше')) !== -1 &&
        system.indexOf(i18n.translate(lang, '\n\nДолговременная память — записи, найденные по словам последнего вопроса:')) !== -1 &&
        built.messages[1].content === i18n.messageText(sampleData.messages[0].text, lang) &&
        built.messages[built.messages.length - 1].content === AI_QUERY[lang] &&
        ai.normalizeConfig({ mode: 'unknown' }, lang).error ===
          i18n.translate(lang, 'Неизвестный режим нейросети.') &&
        offline.ok === false &&
        offline.error === i18n.translate(lang, 'Не удалось связаться с нейросетью. Проверьте интернет и адрес API.'),
        JSON.stringify({
          found: built && built.found,
          hasCharacter: system.indexOf(characterText) !== -1,
          offline: offline.error
        }));
    }

    // --- 7. Голос: код языка TinyASR и понятные ошибки ---
    const voiceSamples = new Float32Array(32000);
    for (let i = 0; i < voiceSamples.length; i += 1) {
      voiceSamples[i] = Math.sin(i / 20) * 0.2;
    }
    for (const lang of LANGS) {
      const short = await voice.transcribeSamples(new Float32Array(100), {
        sampleRate: 16000, language: lang
      });
      let seenLanguage = '';
      const okRes = await voice.transcribeSamples(voiceSamples, {
        sampleRate: 16000,
        language: lang,
        transcriber: async (prepared, options) => {
          seenLanguage = options.language;
          return { text: 'ok' };
        }
      });
      const empty = voice.decodeBase64Pcm16('', lang);
      check(lang + ': голосовой ввод берёт код языка TinyASR и переводит ошибки',
        short.ok === false &&
        short.error === i18n.translate(lang, 'Слишком короткая запись — скажите хотя бы пару слов.') &&
        empty.ok === false &&
        empty.error === i18n.translate(lang, 'Запись пустая — скажите что-нибудь.') &&
        okRes.ok === true && okRes.text === 'ok' && seenLanguage === TINYASR_LANG[lang],
        JSON.stringify({ short: short.error, empty: empty.error, seenLanguage: seenLanguage }));
    }

    check('главный процесс не жаловался на пропущенные ключи после всех проверок',
      LANGS.every((lang) => i18n.getMissing(lang).length === 0),
      LANGS.map((lang) => lang + ':' + i18n.getMissing(lang).slice(0, 3).join(',')).join(' | '));

    console.log('I18NTEST: ' + JSON.stringify({
      initialLanguage: expectedInitial,
      finalLanguage: store.load() && store.load().language,
      checks: checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name)
    }));
  } catch (err) {
    console.log('I18NTEST: FAILED ' + (err && err.message ? err.message : err) +
      ' checks=' + JSON.stringify(checks));
  } finally {
    app.quit();
  }
}

module.exports = { runUiTest, runMemoryTest, runProgressTest, runKnowledgeTest, runCapsuleTest, runPetTest, runAiTest, runPetsTest, runI18nTest };
