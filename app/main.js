// Главный процесс приложения.
// Здесь создаются окна: обычное окно приложения и прозрачный слой с питомцем.

const { app, BrowserWindow, screen, Menu, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const { createStore } = require('./store');
const { buildCapsule } = require('./capsule');

// Вывод в консоль не должен ронять приложение: если терминал закрыли или
// вывод шёл в оборванный канал, запись в поток даёт EPIPE. Проверки печатают
// много и умирают от этого прямо в конце, показывая окно ошибки.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', () => { /* писать больше некуда — молча продолжаем */ });
}

let mainWindow = null;
let petWindow = null;

// Файл данных: папка приложения в профиле Windows.
const store = createStore(path.join(app.getPath('userData'), 'data.json'));

// Размер рабочего стола без панели задач (в CSS-пикселях, с учётом масштаба Windows).
// workArea, а не workAreaSize: у неё есть x и y — по ним окно питомца ставится
// к правому нижнему углу, а не в центр экрана.
const area = () => screen.getPrimaryDisplay().workArea;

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

// Питомец на столе. Окно прозрачное и большое: в нём умещаются и сам питомец,
// и пузырь мини-чата над ним (пузырь с текстом и примечанием — до 280 px).
// Размеры общие для главного процесса и проверок.
const PET_WIDTH = 420;
const PET_HEIGHT = 500;

// Ходьба: шаг раз в 40 мс по 2 пикселя. Пауза между переходами — 9–16 секунд.
const PET_STEP_MS = 40;
const PET_STEP_PX = 2;
const PET_PAUSE_MIN = 9000;
const PET_PAUSE_MAX = 16000;
const PET_MARGIN = 8;

const petState = {
  hover: false,   // курсор над питомцем
  bubble: false,  // открыт пузырь чата
  dragging: false, // питомца тащат мышью
  dragStart: null, // границы окна в начале перетаскивания
  moving: false,  // идёт переход
  walking: true,  // разрешена ли ходьба настройкой
  dir: -1,
  left: 0,        // сколько пикселей осталось пройти
  pauseUntil: 0,
  stoppedByHover: false,
  stoppedByBubble: false,
  stoppedByDrag: false,
  timer: null
};

// Переключатель «Питомец ходит по рабочему столу» из настроек.
// Настройки ещё нет — считаем, что ходить можно.
function walkingEnabled(data) {
  const list = data && Array.isArray(data.settings) ? data.settings : [];
  const item = list.find((setting) => setting && setting.key === 'desktop');
  return !item || item.enabled !== false;
}

// Сказать остальным окнам, что файл данных изменился: пусть перечитают,
// иначе их следующее сохранение затрёт чужую запись.
function notifyDataChanged(sender) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.webContents !== sender && !win.webContents.isDestroyed()) {
      win.webContents.send('data:changed');
    }
  }
}

// Сообщения чата — единственное, что пишут оба окна. Если главное окно
// сохраняет свою копию без свежего сообщения питомца, дописываем пропущенное
// с диска, а не затираем. Считаем копии: два одинаковых сообщения за одну
// минуту — не дубль, их не склеиваем.
function mergeMessages(incoming, disk) {
  if (!incoming || typeof incoming !== 'object') return;
  if (!disk || !Array.isArray(disk.messages)) return;
  if (!Array.isArray(incoming.messages)) incoming.messages = [];

  const key = (message) => [message && message.from, message && message.time,
    message && message.text].join('\u0001');

  const left = new Map();
  for (const message of incoming.messages) {
    const k = key(message);
    left.set(k, (left.get(k) || 0) + 1);
  }

  for (const message of disk.messages) {
    const k = key(message);
    const count = left.get(k) || 0;
    if (count > 0) {
      left.set(k, count - 1); // такая копия уже есть во входящих
      continue;
    }
    incoming.messages.push(message);
  }
}

// Прозрачный слой с питомцем: без рамки, поверх всех окон, не в панели задач.
function createPetWindow() {
  const { x: areaX, y: areaY, width: areaW, height: areaH } = area();

  petWindow = new BrowserWindow({
    width: PET_WIDTH,
    height: PET_HEIGHT,
    x: areaX + areaW - PET_WIDTH - 20,
    y: areaY + areaH - PET_HEIGHT - 10,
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

  // Пока курсор не над питомцем, клики проходят сквозь слой: рабочий стол
  // остаётся рабочим. Когда курсор над питомцем или открыт пузырь, окно
  // начинает принимать мышь — иначе по питомцу не щёлкнуть.
  petWindow.setIgnoreMouseEvents(true, { forward: true });
  petWindow.loadFile(path.join(__dirname, 'renderer', 'pet.html'));
  // У прозрачных окон событие ready-to-show может не приходить,
  // поэтому показываем после загрузки страницы.
  petWindow.webContents.once('did-finish-load', () => {
    petWindow.showInactive();
    console.log('PET: loaded, visible=' + petWindow.isVisible() +
      ', bounds=' + JSON.stringify(petWindow.getBounds()));

    // Первые секунды питомец стоит, потом начинает ходить (если не выключено
    // в настройках).
    petState.walking = walkingEnabled(store.load());
    petState.moving = false;
    petState.stoppedByHover = false;
    petState.stoppedByBubble = false;
    petState.pauseUntil = Date.now() + 4000;
    petState.timer = setInterval(walkTick, PET_STEP_MS);
  });
  petWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    console.log('PET: load failed ' + code + ' ' + desc);
  });
  petWindow.on('closed', () => {
    clearInterval(petState.timer);
    petState.timer = null;
    petState.dragging = false;
    petState.dragStart = null;
    petWindow = null;
  });
}

// Сообщить окну питомца, что он идёт или остановился: от этого зависит
// анимация шага и посадка.
function setPetMoving(moving) {
  if (petState.moving === moving) return;
  petState.moving = moving;

  if (petWindow && !petWindow.webContents.isDestroyed()) {
    petWindow.webContents.send('pet:moving', moving);
  }
  console.log('PET: moving=' + moving +
    (petWindow ? ' x=' + petWindow.getBounds().x : ''));
}

// Один шаг ходьбы. Питомец идёт по низу экрана, у края разворачивается,
// после перехода отдыхает. Под курсором и при открытом пузыре замирает.
function walkTick() {
  if (!petWindow || petWindow.isDestroyed()) return;

  const now = Date.now();
  if (!petState.walking) return;
  if (petState.hover || petState.bubble || petState.dragging) return;
  if (now < petState.pauseUntil) return;

  if (!petState.moving) {
    petState.dir = Math.random() < 0.5 ? -1 : 1;
    petState.left = 220 + Math.floor(Math.random() * 260);
    setPetMoving(true);
  }

  const bounds = petWindow.getBounds();
  const desktop = area();
  const minX = desktop.x + PET_MARGIN;
  const maxX = desktop.x + desktop.width - bounds.width - PET_MARGIN;

  let nextX = bounds.x + petState.dir * PET_STEP_PX;
  if (nextX <= minX) {
    nextX = minX;
    petState.dir = 1;
  }
  if (nextX >= maxX) {
    nextX = maxX;
    petState.dir = -1;
  }

  // Именно setBounds с явными шириной и высотой: setPosition на дробном
  // масштабе Windows (125%) накапливает округление и раздувает окно на
  // каждом шаге — питомец уезжает за экран.
  petWindow.setBounds({
    x: Math.round(nextX),
    y: bounds.y,
    width: PET_WIDTH,
    height: PET_HEIGHT
  }, false);
  petState.left -= PET_STEP_PX;

  if (petState.left <= 0) {
    setPetMoving(false);
    petState.pauseUntil = Date.now() +
      PET_PAUSE_MIN + Math.floor(Math.random() * (PET_PAUSE_MAX - PET_PAUSE_MIN));
  }
}

// Показать главное окно и открыть в нём нужный экран.
function openMainWindow(screenName) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('goto', screenName);
    });
    return;
  }

  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  mainWindow.webContents.send('goto', screenName);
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
  ipcMain.handle('store:save', (event, data) => {
    // Сообщения с диска, которых нет во входящей копии, не теряем.
    mergeMessages(data, store.load());
    store.save(data);

    // Настройка «Питомец ходит по рабочему столу» действует сразу.
    petState.walking = walkingEnabled(data);
    if (!petState.walking && petState.moving) setPetMoving(false);

    notifyDataChanged(event.sender);
    return true;
  });
  ipcMain.handle('store:path', () => store.file());

  // Сообщение из пузыря питомца. Дописываем в файл здесь, в главном процессе:
  // два быстрых сообщения не затрут друг друга, а окно не перезапишет чужие
  // изменения своей устаревшей копией данных.
  ipcMain.handle('chat:append', (event, message) => {
    try {
      const data = store.load();
      if (!data) return { ok: false, error: 'файл данных не найден' };
      if (!Array.isArray(data.messages)) {
        return { ok: false, error: 'в файле данных нет истории' };
      }

      const text = message && typeof message.text === 'string' ? message.text.trim() : '';
      if (!text) return { ok: false, error: 'пустое сообщение' };

      data.messages.push({
        from: 'user',
        text: text,
        time: message && typeof message.time === 'string' ? message.time : ''
      });
      store.save(data);
      notifyDataChanged(event.sender);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  // Мышь над питомцем: включаем и выключаем приём кликов.
  ipcMain.on('pet:pointer', (event, value) => {
    const inside = value === true;
    petState.hover = inside;
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.setIgnoreMouseEvents(
        !inside && !petState.bubble && !petState.dragging, { forward: true });
    }

    // Навели мышь — питомец останавливается и стоит, пока она там.
    // Убрали — идёт дальше через полторы секунды. Если он и так отдыхал,
    // отдых не укорачиваем.
    if (inside) {
      if (petState.moving) {
        setPetMoving(false);
        petState.stoppedByHover = true;
      }
    } else if (petState.stoppedByHover) {
      petState.stoppedByHover = false;
      petState.pauseUntil = Date.now() + 1500;
    }
  });

  // Пузырь чата открыт: окно принимает мышь целиком, даже если курсор ушёл.
  ipcMain.on('pet:bubble', (_event, value) => {
    const open = value === true;
    petState.bubble = open;
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.setIgnoreMouseEvents(!open && !petState.hover, { forward: true });
    }

    if (open) {
      if (petState.moving) {
        setPetMoving(false);
        petState.stoppedByBubble = true;
      }
    } else if (petState.stoppedByBubble) {
      petState.stoppedByBubble = false;
      petState.pauseUntil = Date.now() + 1500;
    }
  });

  // «Открыть полностью» из пузыря.
  ipcMain.on('pet:open-main', () => {
    console.log('PET: open main window');
    openMainWindow('chat');
  });

  // Перетаскивание питомца: окно едет за курсором, оставаясь в пределах
  // рабочего стола. Высота запоминается: после отпускания питомец ходит
  // влево-вправо там, куда его положили.
  ipcMain.on('pet:drag-start', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (petState.dragging) return; // повторный старт не сбрасывает точку отсчёта
    petState.dragging = true;
    petState.dragStart = petWindow.getBounds();
    if (petState.moving) {
      setPetMoving(false);
      petState.stoppedByDrag = true;
    }
    console.log('PET: drag start ' + JSON.stringify(petState.dragStart));
  });

  ipcMain.on('pet:drag-move', (_event, delta) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (!petState.dragging || !petState.dragStart) return;
    const dx = Number(delta && delta.dx);
    const dy = Number(delta && delta.dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;

    const desktop = area();
    const start = petState.dragStart;
    const maxX = Math.max(desktop.x, desktop.x + desktop.width - PET_WIDTH);
    const maxY = Math.max(desktop.y, desktop.y + desktop.height - PET_HEIGHT);
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

    petWindow.setBounds({
      x: Math.round(clamp(start.x + dx, desktop.x, maxX)),
      y: Math.round(clamp(start.y + dy, desktop.y, maxY)),
      width: PET_WIDTH,
      height: PET_HEIGHT
    }, false);
  });

  ipcMain.on('pet:drag-end', () => {
    if (!petState.dragging) return;
    petState.dragging = false;
    petState.dragStart = null;
    petState.stoppedByDrag = false;
    petState.pauseUntil = Date.now() + 1500;
    if (petWindow && !petWindow.isDestroyed()) {
      // Курсор мог отстать от окна на быстром движении: после отпускания
      // снова пропускаем клики, если мышь не над питомцем и пузырь закрыт.
      petWindow.setIgnoreMouseEvents(!petState.hover && !petState.bubble, { forward: true });
      console.log('PET: drag end ' + JSON.stringify(petWindow.getBounds()));
    }
  });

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
  if (process.argv.includes('--pet-test')) require('./test').runPetTest({ app, store, getMain: () => mainWindow, getPet: () => petWindow, petState: petState });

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
