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

// Питомец на столе. Окно прозрачное: в нём умещаются и сам питомец,
// и пузырь мини-чата рядом с ним (пузырь с текстом и примечанием — до 280 px).
// По высоте окно — колонна на весь рабочий стол. Так по вертикали окно
// не двигается вовсе: питомец едет внутри него, и окно с питомцем никогда
// не переставляются одновременно. Иначе на середине экрана раскладка
// скачком меняла сторону пузыря, и на мгновение было видно двух питомцев.
const PET_WIDTH = 420;
const PET_HEIGHT = 500; // меньше этого окно не делаем: питомец + пузырь
const PET_SIZE = 150;
const PET_OFFSET_X = PET_WIDTH - 24 - PET_SIZE; // 246

// Ходьба: тик раз в 16 мс, скорость 50 px/с — как раньше (2 px за 40 мс).
// Дробный остаток копится, чтобы на 60-герцовом экране не было ступенек.
const PET_TICK_MS = 16;
const PET_SPEED_PX_PER_SEC = 50;
const PET_PAUSE_MIN = 9000;
const PET_PAUSE_MAX = 16000;

// Перетаскивание: окно двигаем не чаще раза в кадр. Быстрая мышь присылает
// сотни событий в секунду, и setBounds на каждое — лишняя работа и дрожание.
const DRAG_STEP_MS = 16;

// Доводка после отпускания на границе мониторов: питомец плавно доезжает
// целиком до монитора, где его большая часть. ~12 кадров по 16 мс.
const SETTLE_STEP_MS = 16;
const SETTLE_STEPS = 12;

const petState = {
  hover: false,   // курсор над питомцем
  bubble: false,  // открыт пузырь чата
  dragging: false, // питомца тащат мышью
  dragStart: null, // положение питомца в начале перетаскивания (физ. пиксели)
  dragCursor: null, // положение курсора в начале перетаскивания (физ. пиксели)
  dragTarget: null, // последняя точка курсора, ждущая кадра
  dragTimer: null,
  moving: false,  // идёт переход
  walking: true,  // разрешена ли ходьба настройкой
  dir: -1,
  runLeft: 0,     // сколько пикселей осталось пройти
  walkCarry: 0,   // дробный остаток шага ходьбы
  walkLast: 0,    // время прошлого тика ходьбы
  pauseUntil: 0,
  stoppedByHover: false,
  stoppedByBubble: false,
  stoppedByDrag: false,
  settling: false, // идёт доводка после отпускания на границе мониторов
  settleTimer: null,
  timer: null,
  // Где питомец на экране (верхний левый угол) и где он внутри окна.
  // Физические пиксели — для расчётов и перехода между мониторами с разным
  // масштабом; petX/petY — те же координаты в DIP текущего монитора (логи).
  physX: 0,
  physY: 0,
  scale: 1,
  displayId: 0,
  work: null,
  displayInfo: null,
  petX: 0,
  petY: 0,
  offsetX: PET_OFFSET_X,
  offsetY: 0
};

// Ограничить число отрезком [min, max].
function clampValue(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// Геометрия мониторов в физических пикселях. DIP-координаты Electron на
// мониторах с разным масштабом (125% и 100%) не непрерывны: на 125% один DIP
// равен 1.25 физического пикселя, а на 100% — одному. Питомца и окно считаем
// в физических пикселях, а в DIP переводим только при setBounds — иначе на
// границе мониторов окно скачет и питомец меняет место.
function displayInfo(display) {
  const scale = display.scaleFactor;
  const bounds = display.bounds;
  const workArea = display.workArea;
  const origin = screen.dipToScreenPoint({ x: bounds.x, y: bounds.y });
  return {
    id: display.id,
    scale: scale,
    dipX: bounds.x,
    dipY: bounds.y,
    dipW: bounds.width,
    dipH: bounds.height,
    physX: origin.x,
    physY: origin.y,
    physW: bounds.width * scale,
    physH: bounds.height * scale,
    dipWorkX: workArea.x,
    dipWorkY: workArea.y,
    dipWorkW: workArea.width,
    dipWorkH: workArea.height,
    work: {
      x: origin.x + (workArea.x - bounds.x) * scale,
      y: origin.y + (workArea.y - bounds.y) * scale,
      width: workArea.width * scale,
      height: workArea.height * scale
    }
  };
}

function allDisplayInfo() {
  return screen.getAllDisplays().map(displayInfo);
}

// Виртуальный рабочий стол в физических пикселях.
function virtualWorkPhys(infos) {
  const left = Math.min(...infos.map((info) => info.work.x));
  const top = Math.min(...infos.map((info) => info.work.y));
  const right = Math.max(...infos.map((info) => info.work.x + info.work.width));
  const bottom = Math.max(...infos.map((info) => info.work.y + info.work.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Пересечение прямоугольников по площади — по нему видно, на каком мониторе
// лежит большая часть питомца.
function overlapArea(rect, area) {
  const width = Math.min(rect.x + rect.width, area.x + area.width) -
    Math.max(rect.x, area.x);
  const height = Math.min(rect.y + rect.height, area.y + area.height) -
    Math.max(rect.y, area.y);
  return width > 0 && height > 0 ? width * height : 0;
}

// Монитор, которому принадлежит точка (по физическим границам). Если точка
// вне всех мониторов — ближайший.
function displayForPointPhys(x, y, infos) {
  let nearest = infos[0];
  let nearestDistance = Infinity;
  for (const info of infos) {
    if (x >= info.physX && x < info.physX + info.physW &&
        y >= info.physY && y < info.physY + info.physH) {
      return info;
    }
    const dx = Math.max(info.physX - x, 0, x - (info.physX + info.physW));
    const dy = Math.max(info.physY - y, 0, y - (info.physY + info.physH));
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = info;
    }
  }
  return nearest;
}

// Монитор, на котором лежит большая часть питомца (пересечение с рабочими
// областями). Если он над панелью задач или в промежутке между мониторами,
// смотрим, с каким монитором он совпадает по горизонтали, а иначе — ближайший.
function displayForPetPhys(rect, infos) {
  let best = null;
  let bestArea = 0;
  for (const info of infos) {
    const area = overlapArea(rect, info.work);
    if (area > bestArea) {
      best = info;
      bestArea = area;
    }
  }
  if (best) return best;

  let bestX = null;
  let bestXOverlap = 0;
  for (const info of infos) {
    const work = info.work;
    const width = Math.min(rect.x + rect.width, work.x + work.width) -
      Math.max(rect.x, work.x);
    if (width > bestXOverlap) {
      bestX = info;
      bestXOverlap = width;
    }
  }
  if (bestX) return bestX;

  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  let nearest = infos[0];
  let nearestDistance = Infinity;
  for (const info of infos) {
    const work = info.work;
    const dx = Math.max(work.x - cx, 0, cx - (work.x + work.width));
    const dy = Math.max(work.y - cy, 0, cy - (work.y + work.height));
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = info;
    }
  }
  return nearest;
}

// Куда поставить окно и питомца внутри него, чтобы питомец оказался в
// физической точке (px, py). Окно — колонна на высоту монитора; по вертикали
// оно стоит на месте, питомец едет внутри него, а по горизонтали окно едет
// за питомцем по виртуальному столу.
// allowStraddle: при перетаскивании и доводке питомец может висеть на границе
// мониторов. Пока он целиком на одном мониторе, окно держится этого монитора
// (даже во время перетаскивания). Если питомец висит на границе, монитор окна
// выбирается по центру окна — так же, как его выбирает Windows при смене
// масштаба, и питомец не прыгает. Без allowStraddle питомец целиком на
// мониторе, где его большая часть, и окно держится этого же монитора.
function petLayout(px, py, allowStraddle) {
  const infos = allDisplayInfo();
  const virt = virtualWorkPhys(infos);
  const probe = displayForPointPhys(px, py, infos);
  let info = displayForPointPhys(
    px + PET_SIZE * probe.scale * 0.5, py + PET_SIZE * probe.scale * 0.5, infos);

  // Питомец целиком помещается по горизонтали на мониторе под его центром?
  // Если да — перетаскивание ничего не меняет, окно остаётся на этом мониторе.
  let straddling = false;
  if (allowStraddle) {
    const size = PET_SIZE * info.scale;
    if (px < info.work.x || px + size > info.work.x + info.work.width) {
      straddling = true;
    }
  }

  if (straddling) {
    for (let i = 0; i < 4; i++) {
      const scale = info.scale;
      const winW = PET_WIDTH * scale;
      const winX = clampValue(px - PET_OFFSET_X * scale, virt.x, virt.x + virt.width - winW);
      const next = displayForPointPhys(winX + winW / 2, py + PET_SIZE * scale / 2, infos);
      if (next.id === info.id) break;
      info = next;
    }
  } else if (!allowStraddle) {
    for (let i = 0; i < 4; i++) {
      const size = PET_SIZE * info.scale;
      const next = displayForPetPhys({ x: px, y: py, width: size, height: size }, infos);
      if (next.id === info.id) break;
      info = next;
    }
  }

  const scale = info.scale;
  const size = PET_SIZE * scale;
  const work = info.work;
  const petY = clampValue(py, work.y, work.y + work.height - size);
  const petX = straddling
    ? clampValue(px, virt.x, virt.x + virt.width - size)
    : clampValue(px, work.x, work.x + work.width - size);

  const winW = PET_WIDTH * scale;
  const winH = Math.max(PET_HEIGHT, info.dipWorkH);
  const winY = work.y;
  let winX = clampValue(petX - PET_OFFSET_X * scale, virt.x, virt.x + virt.width - winW);
  if (!straddling) {
    // Окно целиком на том же мониторе, что и питомец. Заходить на соседний
    // монитор нельзя: Windows выбирает масштаб окна по его DIP-координате, и
    // окно с отрицательным x на основном мониторе молча переезжает на левый
    // монитор с другим масштабом.
    winX = clampValue(winX, info.physX, info.physX + info.physW - winW);
  }

  const dipWinX = Math.round(info.dipX + (winX - info.physX) / scale);
  const dipWinY = Math.round(info.dipY + (winY - info.physY) / scale);
  const actualWinPhysX = info.physX + (dipWinX - info.dipX) * scale;
  const actualWinPhysY = info.physY + (dipWinY - info.dipY) * scale;

  return {
    physX: petX,
    physY: petY,
    petX: info.dipX + (petX - info.physX) / scale,
    petY: info.dipY + (petY - info.physY) / scale,
    winX: dipWinX,
    winY: dipWinY,
    winW: PET_WIDTH,
    winH: winH,
    left: (petX - actualWinPhysX) / scale,
    top: (petY - actualWinPhysY) / scale,
    scale: scale,
    displayId: info.id,
    work: work,
    displayInfo: info
  };
}

// Поставить питомца в физическую точку и переставить окно. Если питомец
// внутри окна сдвинулся, окно об этом узнаёт: от этого зависит сторона пузыря.
function movePet(px, py, allowStraddle) {
  if (!petWindow || petWindow.isDestroyed()) return;

  const layout = petLayout(px, py, allowStraddle === true);
  petState.physX = layout.physX;
  petState.physY = layout.physY;
  petState.petX = layout.petX;
  petState.petY = layout.petY;
  petState.scale = layout.scale;
  petState.displayId = layout.displayId;
  petState.work = layout.work;
  petState.displayInfo = layout.displayInfo;

  const bounds = petWindow.getBounds();
  if (bounds.x !== layout.winX || bounds.y !== layout.winY ||
      Math.abs(bounds.width - layout.winW) > 1 ||
      Math.abs(bounds.height - layout.winH) > 1) {
    // setBounds с явными шириной и высотой: без них на дробном масштабе
    // Windows (125%) окно копит округление и раздувается (424 → 456 → 490).
    petWindow.setBounds({
      x: layout.winX,
      y: layout.winY,
      width: layout.winW,
      height: layout.winH
    }, false);
  }

  const left = Math.round(layout.left);
  const top = Math.round(layout.top);
  if (petState.offsetX !== left || petState.offsetY !== top) {
    petState.offsetX = left;
    petState.offsetY = top;
    if (!petWindow.webContents.isDestroyed()) {
      petWindow.webContents.send('pet:layout', { left: left, top: top });
    }
  }
}

// Перевести экранные координаты события мыши (DIP того монитора, на котором
// сейчас окно) в физические пиксели. Нужно и для настоящей мыши, и для
// синтетических событий проверки.
function eventToPhys(screenX, screenY) {
  if (!petWindow || petWindow.isDestroyed() || !petState.displayInfo) return null;
  if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return null;
  const info = petState.displayInfo;
  const bounds = petWindow.getBounds();
  const winPhysX = info.physX + (bounds.x - info.dipX) * info.scale;
  const winPhysY = info.physY + (bounds.y - info.dipY) * info.scale;
  return {
    x: winPhysX + (screenX - bounds.x) * info.scale,
    y: winPhysY + (screenY - bounds.y) * info.scale
  };
}

// После отпускания на границе мониторов: выбрать монитор, где большая часть
// питомца, и плавно довезти его целиком до этого монитора. Если питомец уже
// целиком на одном мониторе, ничего не делаем.
function settlePetOnDisplay() {
  if (!petWindow || petWindow.isDestroyed()) return;

  const infos = allDisplayInfo();
  const scale = petState.scale || 1;
  const info = displayForPetPhys({
    x: petState.physX, y: petState.physY,
    width: PET_SIZE * scale, height: PET_SIZE * scale
  }, infos);
  const size = PET_SIZE * info.scale;
  const startX = petState.physX;
  const startY = petState.physY;
  // Питомец уже целиком на этом мониторе? Сравниваем с допуском в полпикселя:
  // на масштабе 125% координаты дробные (шаг 1.25 px), и округление цели не
  // должно запускать доводку на ровном месте. Окно всё равно переставляем:
  // оно могло остаться на соседнем мониторе с другим масштабом, пока питомец
  // висел на границе, но большей частью был уже здесь.
  const eps = 0.5;
  const inside = startX >= info.work.x - eps &&
    startX + size <= info.work.x + info.work.width + eps &&
    startY >= info.work.y - eps &&
    startY + size <= info.work.y + info.work.height + eps;
  if (inside) {
    movePet(startX, startY, false);
    return;
  }

  const targetX = Math.round(clampValue(startX, info.work.x,
    info.work.x + info.work.width - size));
  const targetY = Math.round(clampValue(startY, info.work.y,
    info.work.y + info.work.height - size));

  if (petState.settleTimer) {
    clearTimeout(petState.settleTimer);
    petState.settleTimer = null;
  }
  petState.settling = true;
  petState.pauseUntil = Date.now() + SETTLE_STEPS * SETTLE_STEP_MS + 1500;

  let step = 0;
  const tick = () => {
    petState.settleTimer = null;
    if (!petWindow || petWindow.isDestroyed() || !petState.settling) return;
    step += 1;
    const t = Math.min(1, step / SETTLE_STEPS);
    const ease = 1 - (1 - t) * (1 - t);
    const x = Math.round(startX + (targetX - startX) * ease);
    const y = Math.round(startY + (targetY - startY) * ease);
    if (t >= 1) {
      petState.settling = false;
      movePet(targetX, targetY, false);
      return;
    }
    movePet(x, y, true);
    petState.settleTimer = setTimeout(tick, SETTLE_STEP_MS);
  };
  tick();
}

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
  // Стартовое место — правый нижний угол основного монитора, как раньше:
  // питомец в 24 px от правого края и в 12 px от нижнего. Считаем в
  // физических пикселях, затем переводим в DIP монитора.
  const primary = displayInfo(screen.getPrimaryDisplay());
  const start = petLayout(
    primary.work.x + primary.work.width - (24 + PET_SIZE) * primary.scale,
    primary.work.y + primary.work.height - (12 + PET_SIZE) * primary.scale,
    false);

  petWindow = new BrowserWindow({
    width: start.winW,
    height: start.winH,
    x: start.winX,
    y: start.winY,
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
      preload: path.join(__dirname, 'preload.js'),
      // Проверка --pet-test шлёт события мыши сама и не должна зависеть от
      // настоящего курсора на рабочем столе.
      additionalArguments: process.argv.includes('--pet-test') ? ['--pet-test'] : []
    }
  });

  petState.physX = start.physX;
  petState.physY = start.physY;
  petState.petX = start.petX;
  petState.petY = start.petY;
  petState.scale = start.scale;
  petState.displayId = start.displayId;
  petState.work = start.work;
  petState.displayInfo = start.displayInfo;
  petState.offsetX = Math.round(start.left);
  petState.offsetY = Math.round(start.top);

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
    // Окно могло открыться раньше, чем страница успела подписаться на
    // расстановку: отдаём текущее положение питомца внутри окна ещё раз.
    petWindow.webContents.send('pet:layout', {
      left: petState.offsetX,
      top: petState.offsetY
    });
    console.log('PET: loaded, visible=' + petWindow.isVisible() +
      ', bounds=' + JSON.stringify(petWindow.getBounds()) +
      ', pet=' + petState.petX + ',' + petState.petY);

    // Первые секунды питомец стоит, потом начинает ходить (если не выключено
    // в настройках).
    petState.walking = walkingEnabled(store.load());
    petState.moving = false;
    petState.stoppedByHover = false;
    petState.stoppedByBubble = false;
    petState.settling = false;
    petState.walkCarry = 0;
    petState.walkLast = Date.now();
    petState.pauseUntil = Date.now() + 4000;
    petState.timer = setInterval(walkTick, PET_TICK_MS);
  });
  petWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    console.log('PET: load failed ' + code + ' ' + desc);
  });
  petWindow.on('closed', () => {
    clearInterval(petState.timer);
    petState.timer = null;
    if (petState.dragTimer) {
      clearTimeout(petState.dragTimer);
      petState.dragTimer = null;
    }
    if (petState.settleTimer) {
      clearTimeout(petState.settleTimer);
      petState.settleTimer = null;
    }
    petState.settling = false;
    petState.dragging = false;
    petState.dragStart = null;
    petState.dragTarget = null;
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
    (petWindow ? ' x=' + petState.petX : ''));
}

// Один тик ходьбы. Питомец идёт по экрану на своей высоте, у края монитора
// разворачивается, после перехода отдыхает. Под курсором и при открытом
// пузыре замирает. Скорость постоянная (50 px/с), а дробный остаток копится
// между тиками: на 60-герцовом экране шаги мелкие и без рывков.
function walkTick() {
  if (!petWindow || petWindow.isDestroyed()) return;

  const now = Date.now();
  const elapsed = petState.walkLast ? Math.min(now - petState.walkLast, 100) : PET_TICK_MS;
  petState.walkLast = now;

  if (!petState.walking) return;
  if (petState.hover || petState.bubble || petState.dragging || petState.settling) {
    petState.walkCarry = 0;
    return;
  }
  if (now < petState.pauseUntil) {
    petState.walkCarry = 0;
    return;
  }

  if (!petState.moving) {
    petState.dir = Math.random() < 0.5 ? -1 : 1;
    petState.runLeft = 220 + Math.floor(Math.random() * 260);
    setPetMoving(true);
  }

  petState.walkCarry += PET_SPEED_PX_PER_SEC * elapsed / 1000;
  const step = Math.floor(petState.walkCarry);
  if (step < 1) return;
  petState.walkCarry -= step;

  // Шаг считаем в DIP (50 px/с), а двигаем в физических пикселях текущего
  // монитора: на 125% один DIP — это 1.25 физического пикселя.
  const scale = petState.scale || 1;
  const work = petState.work || displayInfo(screen.getPrimaryDisplay()).work;
  const minX = work.x;
  const maxX = work.x + work.width - PET_SIZE * scale;

  let nextX = petState.physX + petState.dir * step * scale;
  if (nextX <= minX) {
    nextX = minX;
    petState.dir = 1;
  }
  if (nextX >= maxX) {
    nextX = maxX;
    petState.dir = -1;
  }

  movePet(nextX, petState.physY);
  petState.runLeft -= step;

  if (petState.runLeft <= 0) {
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
      petWindow.setIgnoreMouseEvents(
        !open && !petState.hover && !petState.dragging, { forward: true });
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

  // Перетаскивание питомца: он едет за курсором до самых краёв рабочего
  // стола. Координаты курсора считаем в физических пикселях: так питомец
  // одинаково следует за мышью на мониторах с разным масштабом (125% и 100%)
  // и не прыгает на границе. Окно при этом может упереться в край — тогда
  // питомец сдвигается внутри окна. Высота запоминается: после отпускания
  // он ходит там же.
  ipcMain.on('pet:drag-start', (_event, point) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (petState.dragging) return; // повторный старт не сбрасывает точку отсчёта
    const cursor = eventToPhys(Number(point && point.screenX), Number(point && point.screenY));
    if (!cursor) return;
    if (petState.settleTimer) {
      clearTimeout(petState.settleTimer);
      petState.settleTimer = null;
    }
    petState.settling = false;
    petState.dragging = true;
    petState.dragStart = { x: petState.physX, y: petState.physY };
    petState.dragCursor = cursor;
    petState.dragTarget = null;
    if (petState.moving) {
      setPetMoving(false);
      petState.stoppedByDrag = true;
    }
    console.log('PET: drag start pet=' + JSON.stringify(petState.dragStart) +
      ' cursor=' + JSON.stringify(cursor));
  });

  ipcMain.on('pet:drag-move', (_event, point) => {
    if (!petWindow || petWindow.isDestroyed()) return;
    if (!petState.dragging || !petState.dragStart || !petState.dragCursor) return;
    const cursor = eventToPhys(Number(point && point.screenX), Number(point && point.screenY));
    if (!cursor) return;

    const start = petState.dragStart;
    const base = petState.dragCursor;
    petState.dragTarget = {
      x: start.x + (cursor.x - base.x),
      y: start.y + (cursor.y - base.y)
    };

    // Кадр уже занят: последнюю точку заберём, когда он закончится.
    if (petState.dragTimer) return;

    movePet(petState.dragTarget.x, petState.dragTarget.y, true);
    petState.dragTimer = setTimeout(() => {
      petState.dragTimer = null;
      if (petState.dragging && petState.dragTarget) {
        movePet(petState.dragTarget.x, petState.dragTarget.y, true);
      }
    }, DRAG_STEP_MS);
  });

  ipcMain.on('pet:drag-end', () => {
    if (!petState.dragging) return;
    petState.dragging = false;
    petState.dragStart = null;
    petState.dragCursor = null;
    petState.stoppedByDrag = false;
    petState.pauseUntil = Date.now() + 1500;

    // Последняя точка курсора могла ждать следующего кадра — ставим сразу,
    // чтобы питомец не остался на пиксель позади мыши.
    if (petState.dragTimer) {
      clearTimeout(petState.dragTimer);
      petState.dragTimer = null;
    }
    if (petState.dragTarget && petWindow && !petWindow.isDestroyed()) {
      movePet(petState.dragTarget.x, petState.dragTarget.y, true);
    }
    petState.dragTarget = null;

    // Отпустили на границе мониторов — плавно доводим до того монитора,
    // где большая часть питомца.
    settlePetOnDisplay();

    if (petWindow && !petWindow.isDestroyed()) {
      // Курсор мог отстать от окна на быстром движении: после отпускания
      // снова пропускаем клики, если мышь не над питомцем и пузырь закрыт.
      petWindow.setIgnoreMouseEvents(
        !petState.hover && !petState.bubble && !petState.dragging, { forward: true });
      console.log('PET: drag end pet=' + petState.petX + ',' + petState.petY +
        ' phys=' + Math.round(petState.physX) + ',' + Math.round(petState.physY) +
        ' scale=' + petState.scale +
        ' window=' + JSON.stringify(petWindow.getBounds()));
    }
  });

  // Текущее положение питомца внутри окна: нужно окну при запуске.
  ipcMain.handle('pet:layout-get', () => ({
    left: petState.offsetX,
    top: petState.offsetY
  }));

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
