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

// Проверка питомца на столе: ходьба, размер окна, замирание под курсором,
// перетаскивание мышью, посадка, пузырь чата, запись и синхронизация сообщений,
// «Открыть полностью», выключение ходьбы настройкой.
// Запуск: electron . --pet-test
async function runPetTest({ app, store, getMain, getPet, petState }) {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { screen } = require('electron');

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

  try {
    await wait(1500);

    const pet = getPet();
    const main = getMain();

    // Окно питомца показывается после загрузки страницы: на холодном старте
    // это может занять больше полутора секунд. Ждём, а не считаем по часам.
    let petReady = false;
    for (let i = 0; i < 50 && !petReady; i += 1) {
      if (pet && !pet.isDestroyed() && pet.isVisible()) petReady = true;
      else await wait(200);
    }
    check('окно питомца создано', petReady);
    check('окно поверх всех', !!pet && pet.isAlwaysOnTop());

    const workArea = screen.getPrimaryDisplay().workArea;

    // Положение самого питомца на экране: окно большое, питомец внутри него
    // может стоять в разных местах (у краёв экрана окно упирается), поэтому
    // ходьбу и перетаскивание проверяем по питомцу, а не по окну.
    const petOnScreen = async () => {
      const bounds = pet.getBounds();
      const rect = await pet.webContents.executeJavaScript(`(() => {
        const box = document.getElementById('pet').getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
      })()`);
      return {
        left: Math.round(bounds.x + rect.left), top: Math.round(bounds.y + rect.top),
        right: Math.round(bounds.x + rect.right), bottom: Math.round(bounds.y + rect.bottom)
      };
    };

    // Увести мышь в точку окна мимо питомца: он может стоять в любом месте,
    // в том числе в самом углу, где раньше было пусто.
    const mouseAway = () => pet.webContents.executeJavaScript(`(() => {
      const p = document.getElementById('pet').getBoundingClientRect();
      const points = [[4, 4], [innerWidth - 4, 4], [4, innerHeight - 4], [innerWidth - 4, innerHeight - 4]];
      for (const point of points) {
        const x = point[0];
        const y = point[1];
        if (x < p.left || x > p.right || y < p.top || y > p.bottom) {
          document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
          return { x: x, y: y };
        }
      }
      return null;
    })()`);

    const startX = (await petOnScreen()).left;
    let moved = false;
    for (let i = 0; i < 60 && !moved; i += 1) {
      await wait(200);
      if ((await petOnScreen()).left !== startX) moved = true;
    }
    check('питомец пошёл', moved, startX + ' -> ' + (await petOnScreen()).left);
    check('главный процесс знает про шаг', petState.moving === true);

    // Окно не должно расти на шагах: на дробном масштабе Windows (125%)
    // setPosition копил округление и раздувал окно, питомец уезжал за экран.
    const sizeA = pet.getBounds();
    await wait(1500);
    const sizeB = pet.getBounds();
    check('окно не растёт при ходьбе',
      Math.abs(sizeB.width - sizeA.width) <= 1 && Math.abs(sizeB.height - sizeA.height) <= 1,
      sizeA.width + 'x' + sizeA.height + ' -> ' + sizeB.width + 'x' + sizeB.height);
    check('окно не уехало за нижний край рабочего стола',
      sizeB.y + sizeB.height <= workArea.y + workArea.height + 1,
      'bottom=' + (sizeB.y + sizeB.height) + ' workBottom=' + (workArea.y + workArea.height));
    check('окно не уехало за боковые края',
      sizeB.x >= workArea.x && sizeB.x + sizeB.width <= workArea.x + workArea.width + 1,
      'x=' + sizeB.x + ' w=' + sizeB.width);

    // Мышь над питомцем: считает сам питомец (elementFromPoint), а не проверка.
    await pet.webContents.executeJavaScript(`(() => {
      const box = document.getElementById('pet').getBoundingClientRect();
      document.dispatchEvent(new MouseEvent('mousemove', {
        clientX: Math.round(box.left + box.width / 2),
        clientY: Math.round(box.top + box.height / 2),
        bubbles: true
      }));
      return true;
    })()`);
    await wait(300);
    check('мышь над питомцем включает приём кликов', petState.hover === true);

    const frozenX = (await petOnScreen()).left;
    await wait(1200);
    check('под курсором питомец стоит',
      (await petOnScreen()).left === frozenX, frozenX + ' -> ' + (await petOnScreen()).left);

    // Посадка: шесть секунд без движения. Ждём класс, а не ровно 6.6 с:
    // под нагрузкой таймер окна может сработать позже.
    const sitStart = Date.now();
    let sitting = false;
    while (!sitting && Date.now() - sitStart < 10000) {
      await wait(200);
      sitting = await pet.webContents.executeJavaScript(
        `document.getElementById('pet').classList.contains('is-sitting')`);
    }
    check('после простоя садится', sitting, 'через ' + (Date.now() - sitStart) + ' мс');

    // Снимок посадки — чтобы посмотреть глазами, а не по классу.
    pet.show();
    pet.focus();
    await wait(300);
    sitPath = path.join(os.tmpdir(), 'keeper_pet_sitting.png');
    fs.writeFileSync(sitPath, (await pet.webContents.capturePage()).toPNG());

    // Убираем мышь — питомец встаёт и идёт дальше.
    await mouseAway();
    await wait(400);
    check('без курсора приём кликов выключается', petState.hover === false);

    // Сколько питомец прошёл за отведённое время: сумма сдвигов, а не разница
    // концов — у края экрана он разворачивается, и концы могут сойтись.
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
    // Сначала наводим мышь на питомца: окно начинает принимать мышь и замирает.
    await pet.webContents.executeJavaScript(`(() => {
      const box = document.getElementById('pet-body').getBoundingClientRect();
      window.__dragPoint = {
        x: Math.round(box.left + box.width / 2),
        y: Math.round(box.top + box.height / 2)
      };
      document.dispatchEvent(new MouseEvent('mousemove', {
        clientX: window.__dragPoint.x,
        clientY: window.__dragPoint.y,
        bubbles: true
      }));
      return true;
    })()`);
    await wait(300);
    check('перед перетаскиванием мышь над питомцем', petState.hover === true);

    const dragWork = workArea;
    const clampX = (v) => Math.min(Math.max(v, dragWork.x),
      dragWork.x + dragWork.width - 420);
    const windowHeight = Math.max(500, dragWork.height);

    const dragBefore = pet.getBounds();
    const petBefore = await petOnScreen();

    // Синтетические события указателя: смещение считается по screenX/screenY,
    // как у настоящей мыши. Короткий сдвиг в 2 px — ещё не перетаскивание.
    const dragSmall = await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      const pt = window.__dragPoint;
      const ev = (type, x, y, extra) => new PointerEvent(type, Object.assign({
        bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse',
        isPrimary: true, button: 0, buttons: 1,
        clientX: pt.x, clientY: pt.y, screenX: x, screenY: y
      }, extra || {}));
      window.__dragEv = ev;
      body.dispatchEvent(ev('pointerdown', 1000, 1000));
      body.dispatchEvent(ev('pointermove', 1002, 1001));
      return document.getElementById('pet').classList.contains('is-dragging');
    })()`);
    await wait(150);
    check('короткий сдвиг ещё не тянет', dragSmall === false && petState.dragging === false);
    check('короткий сдвиг не двигает окно',
      pet.getBounds().x === dragBefore.x && pet.getBounds().y === dragBefore.y);

    // Сдвиг на 120 влево и 90 вверх: окно едет за курсором.
    const dragBig = await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(window.__dragEv('pointermove', 880, 910));
      return document.getElementById('pet').classList.contains('is-dragging');
    })()`);
    await wait(200);
    const dragMid = pet.getBounds();
    check('сдвиг дальше порога начинает перетаскивание',
      dragBig === true && petState.dragging === true);
    // У правого края окно уже упирается: первые пиксели хода питомца уходят
    // на сдвиг внутри окна, поэтому окно проходит от 96 до 120 из 120 пикселей.
    const winDx = dragBefore.x - dragMid.x;
    check('окно едет за курсором по горизонтали',
      winDx >= 96 && winDx <= 120,
      dragBefore.x + ' -> ' + dragMid.x + ' (сдвиг окна ' + winDx + ')');
    // Окно — колонна на всю высоту: по вертикали оно стоит на месте, питомец
    // едет внутри него. Поэтому скачка раскладки на середине экрана нет.
    check('окно по вертикали стоит на месте при перетаскивании',
      dragMid.y === dragWork.y && dragBefore.y === dragWork.y,
      dragBefore.y + ' -> ' + dragMid.y + ' (рабочий стол ' + dragWork.y + ')');
    check('при перетаскивании окно того же размера',
      Math.abs(dragMid.width - 420) <= 1 && Math.abs(dragMid.height - windowHeight) <= 1,
      dragMid.width + 'x' + dragMid.height + ' (ждали 420x' + windowHeight + ')');

    // Главное: едет сам питомец, а не только окно.
    const petMid = await petOnScreen();
    check('питомец едет за курсором',
      petMid.left === petBefore.left - 120 && petMid.top === petBefore.top - 90,
      JSON.stringify(petBefore) + ' -> ' + JSON.stringify(petMid));

    // Второй указатель во время перетаскивания не сбивает состояние.
    const secondPointer = await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      const pt = window.__dragPoint;
      const ev = (type, id, x, y, extra) => new PointerEvent(type, Object.assign({
        bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch',
        isPrimary: true, button: 0, buttons: 1,
        clientX: pt.x, clientY: pt.y, screenX: x, screenY: y
      }, extra || {}));
      body.dispatchEvent(ev('pointerdown', 8, 900, 900));
      body.dispatchEvent(ev('pointermove', 8, 100, 100));
      body.dispatchEvent(ev('pointerup', 8, 100, 100, { buttons: 0 }));
      return document.getElementById('pet').classList.contains('is-dragging');
    })()`);
    await wait(150);
    const afterSecond = pet.getBounds();
    check('второй указатель не сбивает перетаскивание',
      secondPointer === true && petState.dragging === true &&
      afterSecond.x === dragMid.x && afterSecond.y === dragMid.y,
      'dragging=' + petState.dragging + ' ' + JSON.stringify(afterSecond));

    await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(window.__dragEv('pointerup', 880, 910, { buttons: 0 }));
      return true;
    })()`);
    await wait(200);
    check('после отпускания перетаскивание завершено',
      petState.dragging === false && petState.dragStart === null);
    const dragAfter = pet.getBounds();
    check('после отпускания окно осталось на месте',
      dragAfter.x === dragMid.x && dragAfter.y === dragMid.y,
      dragMid.x + ',' + dragMid.y + ' -> ' + dragAfter.x + ',' + dragAfter.y);

    // Отпущенная мышь порождает click — он не должен открывать пузырь.
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(400);
    const hiddenAfterDrag = await pet.webContents.executeJavaScript(
      `document.getElementById('bubble').hidden`);
    check('клик сразу после перетаскивания не открывает пузырь',
      hiddenAfterDrag === true && petState.bubble === false);

    // Следующий обычный клик снова работает.
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(400);
    check('следующий клик открывает пузырь', petState.bubble === true);
    await pet.webContents.executeJavaScript(`document.getElementById('bubble-close').click()`);
    await wait(300);

    // У краёв экрана окно упирается и не уезжает за рабочий стол.
    await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      const ev = window.__dragEv;
      body.dispatchEvent(ev('pointerdown', 500, 500));
      body.dispatchEvent(ev('pointermove', 50000, 50000));
      return true;
    })()`);
    await wait(200);
    const edgeBR = pet.getBounds();
    const petBR = await petOnScreen();
    check('окно не уезжает за правый нижний край',
      edgeBR.x === dragWork.x + dragWork.width - 420 &&
      edgeBR.y === dragWork.y,
      JSON.stringify(edgeBR));
    check('питомца можно дотащить до правого края',
      Math.abs(petBR.right - (dragWork.x + dragWork.width)) <= 1, JSON.stringify(petBR));
    check('питомца можно дотащить до нижнего края',
      Math.abs(petBR.bottom - (dragWork.y + dragWork.height)) <= 1, JSON.stringify(petBR));

    // Тянем ровно до левого верхнего угла основного монитора, а не за него:
    // за его пределами уже второй монитор, и питомец ушёл бы туда. Смещение
    // считается от точки нажатия (dragStart — в физических пикселях), а не
    // от текущего положения: питомец мог успеть пройти пару пикселей.
    const primaryScale = screen.getPrimaryDisplay().scaleFactor;
    const edgeDragStart = petState.dragStart;
    const toLeftTopX = 500 - (edgeDragStart.x / primaryScale - dragWork.x);
    const toLeftTopY = 500 - (edgeDragStart.y / primaryScale - dragWork.y);
    await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(window.__dragEv('pointermove', ${toLeftTopX}, ${toLeftTopY}));
      return true;
    })()`);
    await wait(200);
    const edgeTL = pet.getBounds();
    const petTL = await petOnScreen();
    // У левого края окно целиком остаётся на основном мониторе: заходить на
    // соседний монитор нельзя — Windows выбирает масштаб окна по его
    // DIP-координате, и окно с отрицательным x переезжает на левый монитор с
    // другим масштабом. Питомец при этом всё равно у самого края (едет внутри
    // окна).
    check('окно у левого края остаётся на основном мониторе',
      edgeTL.x === dragWork.x && edgeTL.y === dragWork.y &&
      edgeTL.height === dragWork.height,
      JSON.stringify(edgeTL));
    check('питомца можно дотащить до левого края',
      Math.abs(petTL.left - dragWork.x) <= 1, JSON.stringify(petTL));
    check('питомца можно дотащить до верхнего края',
      Math.abs(petTL.top - dragWork.y) <= 1, JSON.stringify(petTL));
    const virtualLeftDip = Math.min(
      ...screen.getAllDisplays().map((d) => d.workArea.x));
    check('окно у левого края не выходит за виртуальный стол и правый нижний край',
      edgeTL.x >= virtualLeftDip && edgeTL.y >= dragWork.y &&
      edgeTL.x + edgeTL.width <= dragWork.x + dragWork.width + 1 &&
      edgeTL.y + edgeTL.height <= dragWork.y + dragWork.height + 1,
      JSON.stringify(edgeTL) + ' work=' + JSON.stringify(dragWork));

    await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(window.__dragEv('pointerup', ${toLeftTopX}, ${toLeftTopY}, { buttons: 0 }));
      return true;
    })()`);
    await wait(200);
    // Браузер после отпускания мыши присылает click — пузырь не должен открыться.
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(300);
    const hiddenAfterEdgeDrag = await pet.webContents.executeJavaScript(
      `document.getElementById('bubble').hidden`);
    check('после перетаскивания к краю click не открывает пузырь',
      hiddenAfterEdgeDrag === true && petState.bubble === false);

    // Снимок: питомец в перетащенном месте, а не в привычном углу.
    pet.show();
    await wait(250);
    dragPath = path.join(os.tmpdir(), 'keeper_pet_dragged.png');
    fs.writeFileSync(dragPath, (await pet.webContents.capturePage()).toPNG());

    // Убираем мышь: питомец идёт дальше на той высоте, куда его положили.
    await mouseAway();
    await wait(300);
    check('после перетаскивания мышь вне питомца', petState.hover === false);
    const dragWalkStart = await petOnScreen();
    const dragWalkMoved = await walkDistance(2600);
    const dragWalkPet = await petOnScreen();
    check('после перетаскивания питомец снова ходит', dragWalkMoved >= 30, dragWalkMoved);
    check('ходит на той высоте, куда его положили',
      dragWalkPet.top === dragWalkStart.top,
      dragWalkPet.top + ' / ' + dragWalkStart.top);
    const dragWalk = pet.getBounds();
    check('окно не выросло после перетаскивания',
      Math.abs(dragWalk.width - 420) <= 1 && Math.abs(dragWalk.height - windowHeight) <= 1,
      dragWalk.width + 'x' + dragWalk.height);

    // Клик по питомцу открывает пузырь.
    await pet.webContents.executeJavaScript(
      `document.getElementById('pet').click()`);
    await wait(600);

    const bubble = await pet.webContents.executeJavaScript(`(() => {
      const box = document.getElementById('bubble').getBoundingClientRect();
      const close = document.getElementById('bubble-close').getBoundingClientRect();
      const hit = document.elementFromPoint(
        Math.round(close.left + close.width / 2),
        Math.round(close.top + close.height / 2));
      return {
        hidden: document.getElementById('bubble').hidden,
        name: document.getElementById('bubble-name').textContent,
        sitting: document.getElementById('pet').classList.contains('is-sitting'),
        input: !!document.getElementById('bubble-input'),
        top: Math.round(box.top), bottom: Math.round(box.bottom),
        left: Math.round(box.left), right: Math.round(box.right),
        w: innerWidth, h: innerHeight,
        closeHit: !!(hit && hit.closest('#bubble-close'))
      };
    })()`);

    check('клик открывает пузырь', bubble.hidden === false);
    check('в пузыре имя питомца', bubble.name.length > 0, bubble.name);
    check('в пузыре есть поле ввода', bubble.input);
    check('при пузыре не сидит', bubble.sitting === false);
    check('главный процесс знает про пузырь', petState.bubble === true);

    // Пузырь должен целиком помещаться в окне: иначе шапка и крестик срезаны.
    const insideWindow = (b) => b.top >= 0 && b.bottom <= b.h && b.left >= 0 && b.right <= b.w;
    check('пузырь целиком в окне', insideWindow(bubble),
      'top=' + bubble.top + ' bottom=' + bubble.bottom + ' h=' + bubble.h);
    check('крестик доступен для клика', bubble.closeHit);

    // Повторный клик по питомцу закрывает пузырь, а не закрывает и тут же
    // открывает заново: mousedown по питомцу пузырь не трогает, решает click.
    const toggleClose = await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
      body.click();
      return { hidden: document.getElementById('bubble').hidden };
    })()`);
    await wait(300);
    check('повторный клик по питомцу закрывает пузырь',
      toggleClose.hidden === true && petState.bubble === false, JSON.stringify(toggleClose));

    // Открываем снова для следующих проверок раскладки.
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(400);
    const reopened = await pet.webContents.executeJavaScript(
      `document.getElementById('bubble').hidden === false`);
    check('пузырь снова открывается кликом по питомцу',
      reopened === true && petState.bubble === true);

    // Питомец стоит у верхнего края: пузырь должен открыться под ним,
    // а не обрезаться сверху.
    const bubblePet = await pet.webContents.executeJavaScript(`(() => {
      const b = document.getElementById('bubble').getBoundingClientRect();
      const p = document.getElementById('pet').getBoundingClientRect();
      return {
        bubbleTop: Math.round(b.top), bubbleLeft: Math.round(b.left),
        bubbleRight: Math.round(b.right), petTop: Math.round(p.top),
        petBottom: Math.round(p.bottom), w: innerWidth
      };
    })()`);
    check('у верхнего края пузырь открывается под питомцем',
      bubblePet.bubbleTop >= bubblePet.petBottom, JSON.stringify(bubblePet));
    check('пузырь не вылезает за боковые края окна',
      bubblePet.bubbleLeft >= 0 && bubblePet.bubbleRight <= bubblePet.w,
      JSON.stringify(bubblePet));

    // Когда питомец в нижней части экрана, пузырь встаёт сверху, и над
    // питомцем ровно 20 px: пузырь — ребёнок питомца, его низ отсчитывается
    // от питомца, а не от низа окна.
    const lowerTop = windowHeight - 260;
    const gapBubble = await pet.webContents.executeJavaScript(`(() => {
      window.applyLayout({ left: 246, top: ${lowerTop} });
      const b = document.getElementById('bubble').getBoundingClientRect();
      const p = document.getElementById('pet').getBoundingClientRect();
      return {
        gap: Math.round(p.top - b.bottom), bubbleTop: Math.round(b.top),
        petTop: Math.round(p.top), left: Math.round(b.left),
        right: Math.round(b.right), w: innerWidth
      };
    })()`);
    check('сверху пузырь стоит над питомцем с зазором 20 px',
      gapBubble.gap === 20 && gapBubble.bubbleTop >= 0 &&
      gapBubble.left >= 0 && gapBubble.right <= gapBubble.w,
      JSON.stringify(gapBubble));
    // Вернуть питомца туда, где он на самом деле (главный процесс не двигался).
    await pet.webContents.executeJavaScript(
      `window.keeper.petLayout().then((layout) => window.applyLayout(layout))`);

    // Пустая история: пузырь всё равно раскладывается, а не остаётся над
    // питомцем по умолчанию и не уезжает за окно.
    const savedAll = store.load();
    store.save(Object.assign({}, savedAll, { messages: [] }));
    await pet.webContents.executeJavaScript(`document.getElementById('bubble-close').click()`);
    await wait(250);
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(500);
    const emptyBubble = await pet.webContents.executeJavaScript(`(() => {
      const b = document.getElementById('bubble').getBoundingClientRect();
      const p = document.getElementById('pet').getBoundingClientRect();
      const close = document.getElementById('bubble-close').getBoundingClientRect();
      const hit = document.elementFromPoint(
        Math.round(close.left + close.width / 2),
        Math.round(close.top + close.height / 2));
      return {
        empty: !!document.querySelector('#bubble-list .bubble-empty'),
        top: Math.round(b.top), bottom: Math.round(b.bottom),
        left: Math.round(b.left), right: Math.round(b.right),
        petBottom: Math.round(p.bottom), w: innerWidth, h: innerHeight,
        closeHit: !!(hit && hit.closest('#bubble-close'))
      };
    })()`);
    check('с пустой историей пузырь под питомцем',
      emptyBubble.empty && emptyBubble.top >= emptyBubble.petBottom,
      JSON.stringify(emptyBubble));
    check('с пустой историей пузырь целиком в окне', insideWindow(emptyBubble),
      JSON.stringify(emptyBubble));
    check('с пустой историей крестик доступен для клика', emptyBubble.closeHit);
    await pet.webContents.executeJavaScript(`document.getElementById('bubble-close').click()`);
    await wait(250);
    store.save(savedAll);
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(500);

    // Сообщение из пузыря уходит в ту же историю, что и в главном окне.
    const before = store.load();
    initialMessages = before.messages.length;

    await pet.webContents.executeJavaScript(`(() => {
      document.getElementById('bubble-input').value = '${TEST_FROM_BUBBLE}';
      document.getElementById('bubble-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(900);

    const after = store.load();
    const last = after.messages[after.messages.length - 1];
    check('сообщение записано на диск',
      after.messages.length === initialMessages + 1 &&
      last.text === TEST_FROM_BUBBLE,
      after.messages.length + ' / ' + initialMessages);

    const shown = await pet.webContents.executeJavaScript(`(() => {
      const rows = document.querySelectorAll('#bubble-list .bubble-msg');
      const box = document.getElementById('bubble').getBoundingClientRect();
      return {
        last: rows.length ? rows[rows.length - 1].textContent : '',
        note: !document.getElementById('bubble-note').hidden,
        top: Math.round(box.top), bottom: Math.round(box.bottom),
        left: Math.round(box.left), right: Math.round(box.right),
        w: innerWidth, h: innerHeight
      };
    })()`);
    check('сообщение видно в пузыре',
      shown.last.indexOf(TEST_FROM_BUBBLE) !== -1, shown.last);
    check('сказано, что ответов пока нет', shown.note);
    check('пузырь с примечанием целиком в окне', insideWindow(shown),
      'top=' + shown.top + ' bottom=' + shown.bottom + ' h=' + shown.h);

    // Двойное нажатие «отправить» не должно записать сообщение дважды.
    const beforeDouble = store.load().messages.length;
    await pet.webContents.executeJavaScript(`(() => {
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

    pet.show();
    pet.focus();
    await wait(400);
    shotPath = path.join(os.tmpdir(), 'keeper_pet_bubble.png');
    fs.writeFileSync(shotPath, (await pet.webContents.capturePage()).toPNG());

    // Сбой записи: текст не теряется, ошибка видна, мусор не остаётся.
    const dataFile = store.file();
    const backup = dataFile + '.petbak';
    fs.renameSync(dataFile, backup);
    await pet.webContents.executeJavaScript(`(() => {
      document.getElementById('bubble-input').value = 'Без файла данных';
      document.getElementById('bubble-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await wait(700);

    const errState = await pet.webContents.executeJavaScript(`(() => ({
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
    const errGeom = await pet.webContents.executeJavaScript(`(() => {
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
    await pet.webContents.executeJavaScript(`(() => {
      document.getElementById('bubble-input').value = '';
      const box = document.getElementById('bubble-error');
      box.textContent = '';
      box.hidden = true;
      return true;
    })()`);

    // Курсор ушёл, пока пузырь был открыт; закрываем Esc — окно должно
    // снова пропускать клики, а не «залипнуть» на приёме мыши.
    await mouseAway();
    await pet.webContents.executeJavaScript(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await wait(400);
    check('Esc закрывает пузырь', petState.bubble === false);
    check('после закрытия пузыря окно снова пропускает клики',
      petState.hover === false);

    // Гонка задержки 400 мс: сообщение из главного окна и сразу из пузыря.
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(500);

    const beforeRace = store.load().messages.length;
    await main.webContents.executeJavaScript(`(() => {
      document.getElementById('chat-input').value = '${TEST_RACE_MAIN}';
      document.getElementById('chat-send').click();
      return true;
    })()`);
    await wait(120);
    await pet.webContents.executeJavaScript(`(() => {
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
    await pet.webContents.executeJavaScript(
      `document.getElementById('bubble-open').click()`);
    await wait(800);

    check('«Открыть полностью» показывает окно', main.isVisible());
    const screenId = await main.webContents.executeJavaScript(
      `document.querySelector('.screen.active').id`);
    check('открылся разговор', screenId === 'screen-chat', screenId);

    const bubbleHidden = await pet.webContents.executeJavaScript(
      `document.getElementById('bubble').hidden`);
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

    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(500);
    await pet.webContents.executeJavaScript(`(() => {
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

    // Регресс: перетаскивание через середину экрана по высоте. Раньше на
    // середине окно скачком переставлялось на 316 px, и питомец на мгновение
    // оказывался в двух местах. Теперь окно-колонна по вертикали не двигается
    // вовсе: питомец едет внутри него, а окно и питомец не переставляются
    // одновременно — двойнику взяться неоткуда.
    // Навести мышь на питомца, чтобы он остановился и не убежал между замерами.
    await pet.webContents.executeJavaScript(`(() => {
      const box = document.getElementById('pet-body').getBoundingClientRect();
      document.dispatchEvent(new MouseEvent('mousemove', {
        clientX: Math.round(box.left + box.width / 2),
        clientY: Math.round(box.top + box.height / 2),
        bubbles: true
      }));
      return true;
    })()`);
    await wait(200);
    check('перед перетаскиванием через середину пузырь открыт', petState.bubble === true);
    const crossStart = await petOnScreen();
    const crossMax = dragWork.height - 150;
    const crossSteps = [200, 350, 500, crossMax, 300, 0];
    const clampTop = (v) => Math.round(Math.min(Math.max(v, 0), crossMax));
    const crossLog = [];
    await pet.webContents.executeJavaScript(`(() => {
      const body = document.getElementById('pet-body');
      const pt = window.__dragPoint;
      const ev = (type, x, y, extra) => new PointerEvent(type, Object.assign({
        bubbles: true, cancelable: true, pointerId: 9, pointerType: 'mouse',
        isPrimary: true, button: 0, buttons: 1,
        clientX: pt.x, clientY: pt.y, screenX: x, screenY: y
      }, extra || {}));
      window.__crossEv = ev;
      body.dispatchEvent(ev('pointerdown', 4000, 4000));
      return true;
    })()`);
    await wait(60);
    for (const step of crossSteps) {
      await pet.webContents.executeJavaScript(`(() => {
        document.getElementById('pet-body').dispatchEvent(
          window.__crossEv('pointermove', 4000, ${4000 + step}));
        return true;
      })()`);
      await wait(60);
      crossLog.push({
        step: step,
        windowY: pet.getBounds().y,
        pet: await petOnScreen()
      });
    }
    await pet.webContents.executeJavaScript(`(() => {
      document.getElementById('pet-body').dispatchEvent(
        window.__crossEv('pointerup', 4000, ${4000 + crossSteps[crossSteps.length - 1]}, { buttons: 0 }));
      return true;
    })()`);
    await wait(150);
    const crossEnd = await petOnScreen();
    await mouseAway();
    await wait(150);
    const crossBubbleHidden = await pet.webContents.executeJavaScript(
      `document.getElementById('bubble').hidden`);
    check('перетаскивание с открытым пузырём закрывает пузырь',
      petState.bubble === false && crossBubbleHidden === true,
      'bubble=' + petState.bubble + ' hidden=' + crossBubbleHidden);
    check('через середину экрана окно ни разу не сдвинулось по вертикали',
      crossLog.every((row) => row.windowY === dragWork.y),
      JSON.stringify(crossLog.map((row) => row.windowY)) + ' стол=' + dragWork.y);
    check('через середину экрана питомец шёл ровно за курсором',
      crossLog.every((row) =>
        row.pet.top === crossStart.top + clampTop(row.step) &&
        row.pet.left === crossStart.left),
      JSON.stringify(crossLog.map((row) => row.pet.top)) + ' старт=' + crossStart.top);
    check('после перетаскивания через середину питомец на месте',
      crossEnd.top === crossStart.top && crossEnd.left === crossStart.left,
      JSON.stringify(crossStart) + ' -> ' + JSON.stringify(crossEnd));

    // Настройка «Питомец ходит по рабочему столу» выключает ходьбу.
    // Перед этим — крестик: открываем пузырь заново, его закрыло перетаскивание.
    // Первый клик после перетаскивания проглатывается (это отпущенная мышь),
    // поэтому кликаем дважды, как пришлось бы человеку.
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(100);
    await pet.webContents.executeJavaScript(`document.getElementById('pet').click()`);
    await wait(400);
    check('пузырь снова открыт перед проверкой крестика', petState.bubble === true);
    await pet.webContents.executeJavaScript(
      `document.getElementById('bubble-close').click()`);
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
      (await petOnScreen()).left === offX, offX + ' -> ' + (await petOnScreen()).left);

    await main.webContents.executeJavaScript(`(async () => {
      const d = await window.keeper.load();
      d.settings.find((s) => s.key === 'desktop').enabled = true;
      await window.keeper.save(d);
      return true;
    })()`);
    await wait(300);
    check('ходьба включается обратно', petState.walking === true);

    const sizeEnd = pet.getBounds();
    check('окно не выросло за всю проверку',
      Math.abs(sizeEnd.width - sizeB.width) <= 1 && Math.abs(sizeEnd.height - sizeB.height) <= 1,
      sizeB.width + 'x' + sizeB.height + ' -> ' + sizeEnd.width + 'x' + sizeEnd.height);

    // Второй монитор: питомца можно перетащить через границу. Пока тащат, он
    // может висеть на границе; после отпускания доводка ставит его целиком на
    // монитор, где большая часть, и окно-колонна берёт высоту этого монитора.
    // Геометрия — в физических пикселях: у мониторов может быть разный масштаб
    // (125% и 100%), а DIP-координаты Electron между ними не непрерывны.
    const allDisplays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();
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
        physW: bounds.width * scale,
        physH: bounds.height * scale,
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
    const pArea = primaryDisplay.workArea;
    const oArea = otherDisplay ? otherDisplay.workArea : null;
    const onLeft = !!oArea && oArea.x + oArea.width === pArea.x;
    const onRight = !!oArea && pArea.x + pArea.width === oArea.x;
    let secondMonitor = 'нет второго монитора';
    if (otherDisplay && (onLeft || onRight)) {
      secondMonitor = 'проверен';
      const boundaryPhys = onLeft ? pInfo.work.x : pInfo.work.x + pInfo.work.width;
      const boundary = onLeft ? pArea.x : pArea.x + pArea.width;
      // Пока питомец висит на границе, окно принадлежит тому монитору, где
      // его центр: слева от основного — левому, справа — основному.
      const straddleScale = onLeft ? oInfo.scale : pInfo.scale;
      const otherMajorPhysX = boundaryPhys - 75 * straddleScale + (onLeft ? -1 : 1);
      const primaryMajorPhysX = boundaryPhys - 75 * straddleScale + (onLeft ? 1 : -1);
      const otherMajorDipX = boundary - 75 + (onLeft ? -1 : 1) / straddleScale;
      const primaryMajorDipX = boundary - 75 + (onLeft ? 1 : -1) / straddleScale;
      const otherEdgeDipX = onLeft ? oArea.x + oArea.width - 150 : oArea.x;
      const primaryEdgeDipX = onLeft ? pArea.x : pArea.x + pArea.width - 150;
      const virtualLeft = Math.min(...allDisplays.map((d) => d.workArea.x));
      const virtualRight = Math.max(...allDisplays.map((d) => d.workArea.x + d.workArea.width));

      // Останавливаем ходьбу: наводим мышь на питомца.
      await pet.webContents.executeJavaScript(`(() => {
        const box = document.getElementById('pet-body').getBoundingClientRect();
        document.dispatchEvent(new MouseEvent('mousemove', {
          clientX: Math.round(box.left + box.width / 2),
          clientY: Math.round(box.top + box.height / 2),
          bubbles: true
        }));
        return true;
      })()`);
      await wait(250);

      // Потянуть питомца в физическую точку (targetPhysX, targetPhysY).
      // Синтетические события мыши задаём в DIP того монитора, где окно
      // сейчас: смещение умножается на его масштаб и даёт сдвиг в физических
      // пикселях. Возвращаем экранные координаты, чтобы тем же событием
      // отпустить кнопку.
      const dragToPhys = async (targetPhysX, targetPhysY) => {
        const scale = petState.scale;
        const dx = (targetPhysX - petState.physX) / scale;
        const dy = (targetPhysY - petState.physY) / scale;
        const sx = 4000 + dx;
        const sy = 4000 + dy;
        await pet.webContents.executeJavaScript(`(() => {
          const body = document.getElementById('pet-body');
          body.dispatchEvent(window.__dragEv('pointerdown', 4000, 4000));
          body.dispatchEvent(window.__dragEv('pointermove', ${sx}, ${sy}));
          return true;
        })()`);
        await wait(150);
        return { sx: sx, sy: sy };
      };
      const releaseAt = async (sx, sy) => {
        await pet.webContents.executeJavaScript(`(() => {
          document.getElementById('pet-body').dispatchEvent(
            window.__dragEv('pointerup', ${sx}, ${sy}, { buttons: 0 }));
          return true;
        })()`);
        await wait(500);
      };

      // Питомец сейчас в левом верхнем углу основного монитора.
      const mmYPhys = Math.min(Math.max(petState.physY, oInfo.work.y),
        oInfo.work.y + oInfo.work.height - 150 * oInfo.scale);
      const mmYDip = oArea.y + (mmYPhys - oInfo.work.y) / oInfo.scale;

      // Цель — центр питомца на 1 px за границей: большая часть уже на другом
      // мониторе, но питомец ещё висит на границе.
      const mmDrag = await dragToPhys(otherMajorPhysX, mmYPhys);
      const mmAcross = await petOnScreen();
      check('на границе мониторов питомец висит на двух',
        mmAcross.left < boundary && mmAcross.right > boundary &&
        Math.abs(mmAcross.left - otherMajorDipX) <= 1,
        JSON.stringify(mmAcross) + ' граница=' + boundary + ' ждали left=' + otherMajorDipX);
      await releaseAt(mmDrag.sx, mmDrag.sy);
      const mmSettled = await petOnScreen();
      const mmBounds = pet.getBounds();
      const insideOther = mmSettled.left >= oArea.x &&
        mmSettled.right <= oArea.x + oArea.width &&
        mmSettled.top >= oArea.y && mmSettled.bottom <= oArea.y + oArea.height;
      check('питомца можно перетащить на второй монитор',
        insideOther && Math.abs(mmSettled.left - otherEdgeDipX) <= 1,
        JSON.stringify(mmSettled) + ' ждали left=' + otherEdgeDipX + ' монитор=' + JSON.stringify(oArea));
      check('доводка ставит питомца целиком на монитор с большей частью',
        petState.settling === false && Math.abs(mmSettled.left - otherEdgeDipX) <= 1 &&
        Math.abs(mmSettled.top - mmYDip) <= 1,
        JSON.stringify(mmSettled) + ' ждали top=' + mmYDip);
      check('окно-колонна на втором мониторе берёт его высоту',
        Math.abs(mmBounds.width - 420) <= 1 &&
        Math.abs(mmBounds.height - Math.max(500, oArea.height)) <= 1 &&
        mmBounds.y === oArea.y,
        JSON.stringify(mmBounds) + ' ждали 420x' + Math.max(500, oArea.height) + ' y=' + oArea.y);
      check('окно на втором мониторе не выходит за виртуальный стол',
        mmBounds.x >= virtualLeft && mmBounds.x + mmBounds.width <= virtualRight,
        JSON.stringify(mmBounds) + ' стол=' + virtualLeft + '..' + virtualRight);

      // Обратно на основной монитор — тоже через границу и с доводкой.
      const backYPhys = Math.min(Math.max(petState.physY, pInfo.work.y),
        pInfo.work.y + pInfo.work.height - 150 * pInfo.scale);
      const backYDip = pArea.y + (backYPhys - pInfo.work.y) / pInfo.scale;
      const backDrag = await dragToPhys(primaryMajorPhysX, backYPhys);
      const backAcross = await petOnScreen();
      check('обратно на границе питомец снова на двух мониторах',
        backAcross.left < boundary && backAcross.right > boundary &&
        Math.abs(backAcross.left - primaryMajorDipX) <= 1,
        JSON.stringify(backAcross) + ' граница=' + boundary + ' ждали left=' + primaryMajorDipX);
      await releaseAt(backDrag.sx, backDrag.sy);
      const mmBack = await petOnScreen();
      const mmBackBounds = pet.getBounds();
      const insidePrimary = mmBack.left >= pArea.x &&
        mmBack.right <= pArea.x + pArea.width &&
        mmBack.top >= pArea.y && mmBack.bottom <= pArea.y + pArea.height;
      check('питомец возвращается на основной монитор',
        insidePrimary && Math.abs(mmBack.left - primaryEdgeDipX) <= 1,
        JSON.stringify(mmBack) + ' ждали left=' + primaryEdgeDipX + ' монитор=' + JSON.stringify(pArea));
      check('окно-колонна вернулось на высоту основного монитора',
        Math.abs(mmBackBounds.height - Math.max(500, pArea.height)) <= 1 &&
        mmBackBounds.y === pArea.y,
        JSON.stringify(mmBackBounds));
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
      workArea: workArea,
      secondMonitor: secondMonitor,
      checks: checks,
      failed: checks.filter((c) => !c.ok).map((c) => c.name)
    }));
  } catch (err) {
    console.log('PETTEST: FAILED ' + (err && err.message ? err.message : err) +
      ' checks=' + JSON.stringify(checks));
  } finally {
    app.quit();
  }
}

module.exports = { runUiTest, runMemoryTest, runProgressTest, runKnowledgeTest, runCapsuleTest, runPetTest };
