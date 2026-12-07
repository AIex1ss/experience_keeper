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
      const caps = () => DATA.capsule.map((s) => {
        const name = CAPSULE_SECTIONS[s.key];
        const n = name ? DATA.records.filter((r) => r.section === name).length : 0;
        return s.name + '=' + n;
      }).join(' ');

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
      out.capsuleAfterAdd = caps();
      check('запись добавлена', out.recordsAfterAdd === out.recordsBefore + 1);
      check('новая запись сверху',
        document.querySelector('#records .record-title').textContent === 'TEST-NEW');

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

module.exports = { runUiTest, runMemoryTest, runProgressTest, runKnowledgeTest };
