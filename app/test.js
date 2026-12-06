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

module.exports = { runUiTest };
