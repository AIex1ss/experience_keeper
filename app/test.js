// Проверка хранилища без человека.
// Запуск: electron . --ui-test
//
// Что делает: печатает состояние файла ДО правок, потом в окне меняет одну
// галочку «делиться» и отправляет сообщение, ждёт записи на диск и печатает
// состояние ПОСЛЕ. Запустив второй раз, видно, пережили ли правки перезапуск.

function summary(data) {
  if (!data) return null;
  return {
    records: data.records.length,
    firstShare: data.records[0].shareable,
    messages: data.messages.length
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

module.exports = { runUiTest, runMemoryTest, runProgressTest };
