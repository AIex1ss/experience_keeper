// Главный процесс приложения.
// Здесь создаются окна: обычное окно приложения и прозрачный слой с питомцем.

const { app, BrowserWindow, screen, Menu, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { createStore } = require('./store');
const { buildCapsule } = require('./capsule');

let mainWindow = null;
let petWindow = null;

// Файл данных: папка приложения в профиле Windows.
const store = createStore(path.join(app.getPath('userData'), 'data.json'));

// Размер рабочего стола без панели задач (в CSS-пикселях, с учётом масштаба Windows).
const area = () => screen.getPrimaryDisplay().workAreaSize;

// Обычное окно: меню, экраны, весь интерфейс.
function createMainWindow() {
  const { width: areaW, height: areaH } = area();

  mainWindow = new BrowserWindow({
    // Не больше рабочего стола: иначе на масштабе 125% окно не влезает в экран.
    width: Math.min(1180, areaW - 60),
    height: Math.min(780, areaH - 60),
    minWidth: 900,
    minHeight: 600,
    title: 'Хранитель опыта',
    backgroundColor: '#F4F1EA',
    show: false, // показать, когда страница готова — чтобы не мигало белым
    webPreferences: {
      preload: path.join(__dirname, 'preload.js')
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

// Прозрачный слой с питомцем: без рамки, поверх всех окон, не в панели задач.
function createPetWindow() {
  const { width: areaW, height: areaH } = area();
  const width = 420;
  const height = 320;

  petWindow = new BrowserWindow({
    width,
    height,
    x: areaW - width - 20,
    y: areaH - height - 10,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js')
    }
  });

  // Уровень «поверх всего», включая полноэкранные приложения.
  petWindow.setAlwaysOnTop(true, 'screen-saver');
  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // Клики проходят сквозь слой: рабочий стол остаётся рабочим.
  // На этапе 7 здесь появится включение кликов над самим питомцем.
  petWindow.setIgnoreMouseEvents(true, { forward: true });
  petWindow.loadFile(path.join(__dirname, 'renderer', 'pet.html'));
  // У прозрачных окон событие ready-to-show может не приходить,
  // поэтому показываем после загрузки страницы.
  petWindow.webContents.once('did-finish-load', () => {
    petWindow.showInactive();
    console.log('PET: loaded, visible=' + petWindow.isVisible() +
      ', bounds=' + JSON.stringify(petWindow.getBounds()));
  });
  petWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    console.log('PET: load failed ' + code + ' ' + desc);
  });
  petWindow.on('closed', () => { petWindow = null; });
}

// Самопроверка без участия человека: снять оба окна в файлы и выйти.
// Запуск: electron . --selftest
function runSelfTest() {
  const fs = require('fs');
  const os = require('os');
  const screens = ['pet', 'chat', 'knowledge', 'capsule', 'pets', 'settings'];
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  setTimeout(async () => {
    // Каждый экран по очереди: нажимаем пункт меню и снимаем окно.
    for (let i = 0; i < screens.length; i++) {
      await mainWindow.webContents.executeJavaScript(
        'document.querySelectorAll(".nav-item")[' + i + '].click()');
      // На экране разговора показываем карточку памяти — она идёт в снимок.
      if (screens[i] === 'chat') {
        await mainWindow.webContents.executeJavaScript(
          'document.getElementById("memory-all").click()');
      }
      await wait(250);
      const image = await mainWindow.webContents.capturePage();
      const file = path.join(os.tmpdir(), 'keeper_screen_' + screens[i] + '.png');
      fs.writeFileSync(file, image.toPNG());
      console.log('SHOT: ' + file);
    }

    // Слой с питомцем: прозрачный, поэтому снимаем отдельно.
    const petImage = await petWindow.webContents.capturePage();
    const petFile = path.join(os.tmpdir(), 'keeper_pet.png');
    fs.writeFileSync(petFile, petImage.toPNG());
    console.log('SHOT: ' + petFile + ' bounds=' + JSON.stringify(petWindow.getBounds()) +
      ' visible=' + petWindow.isVisible() + ' topmost=' + petWindow.isAlwaysOnTop());

    app.quit();
  }, 2500);
}

app.whenReady().then(() => {
  // Убираем стандартное меню Electron (File / Edit / View): в продукте его не будет.
  Menu.setApplicationMenu(null);

  // Окна просят данные через эти два канала. Больше им ничего не разрешено.
  ipcMain.handle('store:load', () => store.load());
  ipcMain.handle('store:save', (_event, data) => {
    store.save(data);
    return true;
  });
  ipcMain.handle('store:path', () => store.file());

  // Капсула: собрать архив и спросить, куда его положить.
  // Сборка идёт здесь, окно только отдаёт текущие данные.
  ipcMain.handle('capsule:export', async (event, data) => {
    try {
      const built = await buildCapsule(data);

      // Проверкам нужен весь путь до записи файла, а окно выбора места
      // человеку не нажать. Путь для проверок задаётся переменной окружения
      // и только при запуске с ключом проверки.
      const isTest = process.argv.includes('--capsule-test');
      const testPath = isTest ? process.env.KEEPER_CAPSULE_TEST_PATH : null;
      let target = testPath || null;

      if (!target) {
        const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;

        // Дата в имени файла — местная, как и в выжимке: иначе около полуночи
        // файл получает вчерашнее число.
        const now = new Date();
        const stamp = now.getFullYear() + '-' +
          String(now.getMonth() + 1).padStart(2, '0') + '-' +
          String(now.getDate()).padStart(2, '0');

        const answer = await dialog.showSaveDialog(win, {
          title: 'Сохранить капсулу',
          defaultPath: path.join(app.getPath('downloads'), 'capsule-' + stamp + '.zip'),
          filters: [{ name: 'Капсула опыта', extensions: ['zip'] }]
        });

        if (answer.canceled || !answer.filePath) {
          return { saved: false, canceled: true };
        }
        target = answer.filePath;
      }

      // Пишем рядом и переименовываем: сбой на середине не оставит
      // недописанный архив вместо прошлой капсулы.
      const temp = target + '.tmp';
      try {
        fs.writeFileSync(temp, built.buffer);
        fs.renameSync(temp, target);
      } catch (err) {
        try { fs.unlinkSync(temp); } catch (ignored) { /* временного могло не быть */ }
        throw err;
      }

      console.log('CAPSULE: saved ' + target +
        ' records=' + built.manifest.totalRecords);

      return {
        saved: true,
        path: target,
        records: built.manifest.totalRecords,
        skippedSections: built.skipped.length
      };
    } catch (err) {
      console.log('CAPSULE: failed ' + (err && err.message ? err.message : err));
      return { saved: false, error: err && err.message ? err.message : String(err) };
    }
  });

  console.log('DATA: ' + store.file());

  const d = screen.getPrimaryDisplay();
  console.log('DISPLAY: size=' + JSON.stringify(d.size) + ' workArea=' + JSON.stringify(d.workArea) +
    ' scale=' + d.scaleFactor);

  createMainWindow();
  createPetWindow();
  console.log('READY: окна созданы');

  if (process.argv.includes('--selftest')) runSelfTest();
  if (process.argv.includes('--ui-test')) require('./test').runUiTest({ mainWindow, app, store });
  if (process.argv.includes('--memory-test')) require('./test').runMemoryTest({ mainWindow, app });
  if (process.argv.includes('--progress-test')) require('./test').runProgressTest({ mainWindow, app });
  if (process.argv.includes('--knowledge-test')) require('./test').runKnowledgeTest({ mainWindow, app, store });
  if (process.argv.includes('--capsule-test')) require('./test').runCapsuleTest({ mainWindow, app, store });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
      createPetWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
