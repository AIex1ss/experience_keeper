// Главный процесс приложения.
// Здесь создаются окна: обычное окно приложения и прозрачный слой с питомцем.

const { app, BrowserWindow, screen, Menu, ipcMain, dialog, safeStorage, shell, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { createStore } = require('./store');
const { createSecretStore } = require('./secret');
const ai = require('./ai');
const voice = require('./voice');
const { buildCapsule } = require('./capsule');
const { createPetAssets, SLOTS: PET_ASSET_SLOTS } = require('./pet-assets');
const i18n = require('./i18n');
const tr = i18n.t;

// Вывод в консоль не должен ронять приложение: если терминал закрыли или
// вывод шёл в оборванный канал, запись в поток даёт EPIPE. Проверки печатают
// много и умирают от этого прямо в конце, показывая окно ошибки.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', () => { /* писать больше некуда — молча продолжаем */ });
}

let mainWindow = null;

// Папка данных должна оставаться одной и той же и в исходниках, и в сборке,
// даже если у установленной программы другое отображаемое имя. app.setName()
// путь userData уже не меняет, поэтому задаём его явно до создания хранилища.
// Ключ --user-data-dir (изолированные самопроверки) уважаем и не перебиваем.
if (!process.argv.some((arg) => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='))) {
  app.setPath('userData', path.join(app.getPath('appData'), 'experience-keeper'));
}

// Файл данных: папка приложения в профиле Windows.
const store = createStore(path.join(app.getPath('userData'), 'data.json'));
// Язык интерфейса из сохранённых данных; до первого сохранения — русский.
i18n.setLanguage(store.load() && store.load().language);

// Ключ нейросети лежит отдельно от данных и только в зашифрованном виде.
const secretStore = createSecretStore(path.join(app.getPath('userData'), 'ai-key.bin'), safeStorage);

// Картинки своих питомцев лежат файлами рядом с data.json.
const petAssets = createPetAssets(path.join(app.getPath('userData'), 'pets'));

function isMainSender(event) {
  return !!(event && mainWindow && !mainWindow.isDestroyed() &&
    event.sender === mainWindow.webContents);
}

// Размер рабочего стола без панели задач (в CSS-пикселях, с учётом масштаба Windows).
// workArea, а не workAreaSize: у неё есть x и y — по ним окно питомца ставится
// к правому нижнему углу, а не в центр экрана.
const area = () => screen.getPrimaryDisplay().workArea;

// Внешние ссылки из интерфейса: открываем только сайт OpenRouter и только
// в системном браузере, а не новым окном Electron.
function openExternalSafe(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && parsed.hostname === 'openrouter.ai') {
      shell.openExternal(parsed.href).catch(() => {});
    }
  } catch (err) {
    // Некорректный адрес — ничего не открываем.
  }
}

// Фон окна под выбранную тему — чтобы при переключении и запуске не мигало.
function themeBackground(theme) {
  return theme === 'dark' ? '#121413' : '#F4F1EA';
}

// Обычное окно: меню, экраны, весь интерфейс.
function createMainWindow() {
  const { width: areaW, height: areaH } = area();
  const saved = store.load();
  const initialTheme = saved && saved.theme === 'dark' ? 'dark' : 'light';
  const initialLanguage = i18n.normalizeLanguage(saved && saved.language);

  mainWindow = new BrowserWindow({
    // Не больше рабочего стола: иначе на масштабе 125% окно не влезает в экран.
    width: Math.min(1180, areaW - 60),
    height: Math.min(780, areaH - 60),
    minWidth: 900,
    minHeight: 600,
    title: tr('Хранитель опыта'),
    backgroundColor: themeBackground(initialTheme),
    show: false, // показать, когда страница готова — чтобы не мигало белым
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      additionalArguments: ['--keeper-theme=' + initialTheme, '--keeper-lang=' + initialLanguage]
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url && url.startsWith('file://')) return;
    event.preventDefault();
    openExternalSafe(url);
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

// Питомец на столе. На каждом мониторе — своё прозрачное неподвижное окно
// во весь рабочий стол. Само окно не двигается и не меняет размер: питомец
// едет внутри него через CSS-трансформацию. Поэтому ходьба плавная, а на
// границе мониторов с разным масштабом (125% и 100%) ничего не пересчитывается
// и не мелькает: две подложки показывают свои половины питомца в одних и тех
// же физических координатах.
const PET_SIZE = 150; // размер питомца в DIP монитора с масштабом 100%
const PET_SIZE_MIN = 50;   // ползунок размера в настройках, проценты
const PET_SIZE_MAX = 200;
const PET_SIZE_DEFAULT = 100;
const PET_MARGIN_RIGHT = 24; // DIP от правого края
const PET_MARGIN_BOTTOM = 12; // DIP от нижнего края

// Размер из data.pet.size: проценты от обычных 150 DIP, шаг 10.
function normalizePetSize(value) {
  if (value === null || value === '' || typeof value === 'boolean') return PET_SIZE_DEFAULT;
  const number = Number(value);
  if (!Number.isFinite(number)) return PET_SIZE_DEFAULT;
  const stepped = Math.round(number / 10) * 10;
  return Math.max(PET_SIZE_MIN, Math.min(PET_SIZE_MAX, stepped));
}

// Физический размер питомца одинаков на всех мониторах и следует масштабу
// основного: 100% — как раньше, 150 DIP на основном мониторе.
function petSizePhysFromPercent(value) {
  const primary = displayInfo(screen.getPrimaryDisplay());
  const percent = normalizePetSize(value);
  return PET_SIZE * primary.scale * percent / 100;
}

function petSizePhysFor(data) {
  return petSizePhysFromPercent(data && data.pet ? data.pet.size : PET_SIZE_DEFAULT);
}

// Ходьба: 50 DIP/с, как раньше, но ведёт её requestAnimationFrame в окне
// монитора дробными пикселями — шаги не привязаны к таймеру главного процесса.
const PET_SPEED_PX_PER_SEC = 50;
const PET_PAUSE_MIN = 9000;
const PET_PAUSE_MAX = 16000;

// Доводка после отпускания на границе мониторов: питомец плавно доезжает
// целиком до монитора, где его большая часть. ~12 кадров по 16 мс.
const SETTLE_STEP_MS = 16;
const SETTLE_STEPS = 12;

// В --pet-test и --pets-test мышь шлёт сама проверка: настоящий курсор не должен
// двигать питомца и менять состояния подложек.
const PET_TEST_MOUSE = process.argv.includes('--pet-test') || process.argv.includes('--pets-test');

const petState = {
  hover: false,   // курсор над питомцем
  bubble: false,  // открыт пузырь чата
  dragging: false, // питомца тащат мышью
  dragStart: null, // положение питомца в начале перетаскивания (физ. пиксели)
  dragCursor: null, // положение курсора при нажатии (физ. пиксели)
  dragLastPhys: null, // последнее известное положение курсора при перетаскивании
  dragEntry: null, // подложка, из которой начали перетаскивание
  settleMousePhys: null, // курсор на момент броска (сверить после доводки)
  moving: false,  // идёт переход
  walking: true,  // разрешена ли ходьба настройкой
  pauseUntil: 0,
  stoppedByHover: false,
  stoppedByBubble: false,
  stoppedByDrag: false,
  settling: false, // идёт доводка после отпускания на границе мониторов
  settleTimer: null,
  timer: null,    // планировщик ходьбы (проверяет паузы)
  walkToken: 0,   // отменяет запоздалые сообщения шага
  walkEntry: null, // подложка, которая ведёт (или вела) последний шаг
  // Где питомец на экране (верхний левый угол, физические пиксели).
  // sizePhys — размер питомца в физических пикселях: одинаковый на всех
  // мониторах, чтобы на 100% и 125% он выглядел одного размера.
  physX: 0,
  physY: 0,
  sizePhys: 0,
  scale: 1,
  displayId: 0,
  displayInfo: null,
  petX: 0,
  petY: 0
};

// Подложки: по одной на монитор.
// { win, displayId, info, mouseNeed, pointerInside, dragging }
let petEntries = [];

// Ограничить число отрезком [min, max].
function clampValue(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// Геометрия мониторов в физических пикселях. DIP-координаты Electron на
// мониторах с разным масштабом (125% и 100%) не непрерывны: на 125% один DIP
// равен 1.25 физического пикселя, а на 100% — одному. Питомца считаем в
// физических пикселях, а подложки ставим по DIP рабочего стола один раз при
// создании — дальше их окна не двигаются и не меняют размер.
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

// Куда поставить питомца в физической точке (px, py). Питомец — квадрат
// sizePhys × sizePhys; сам он рисуется в неподвижной подложке монитора.
// allowStraddle: при перетаскивании и доводке питомец может висеть на границе
// мониторов. Пока он целиком на одном мониторе, он не выходит за его рабочую
// область. На границе — может заходить на соседний монитор, но по вертикали
// остаётся в пределах общей высоты тех мониторов, через которые висит.
// Без allowStraddle питомец целиком на мониторе под его центром.
function clampPetPos(px, py, allowStraddle) {
  const infos = allDisplayInfo();
  const virt = virtualWorkPhys(infos);
  const size = petState.sizePhys || PET_SIZE;
  const center = displayForPointPhys(px + size / 2, py + size / 2, infos);
  const work = center.work;
  const straddles = allowStraddle === true &&
    (px < work.x || px + size > work.x + work.width);

  if (straddles) {
    const x = clampValue(px, virt.x, virt.x + virt.width - size);
    let top = -Infinity;
    let bottom = Infinity;
    for (const info of infos) {
      const item = info.work;
      if (x >= item.x + item.width || x + size <= item.x) continue;
      top = Math.max(top, item.y);
      bottom = Math.min(bottom, item.y + item.height);
    }
    if (!Number.isFinite(top) || !Number.isFinite(bottom)) {
      top = work.y;
      bottom = work.y + work.height;
    }
    return {
      x: x,
      y: clampValue(py, top, Math.max(top, bottom - size)),
      info: center
    };
  }

  return {
    x: clampValue(px, work.x, Math.max(work.x, work.x + work.width - size)),
    y: clampValue(py, work.y, Math.max(work.y, work.y + work.height - size)),
    info: center
  };
}

// Запомнить положение питомца и данные монитора под его центром.
function applyPetState(pos) {
  const info = pos.info;
  petState.physX = pos.x;
  petState.physY = pos.y;
  petState.displayId = info.id;
  petState.displayInfo = info;
  petState.scale = info.scale;
  petState.work = info.work;
  petState.petX = info.dipX + (pos.x - info.physX) / info.scale;
  petState.petY = info.dipY + (pos.y - info.physY) / info.scale;
}

// Текущий монитор по центру питомца (без сдвига позиции).
function syncPetInfo() {
  const infos = allDisplayInfo();
  const size = petState.sizePhys || PET_SIZE;
  const info = displayForPointPhys(petState.physX + size / 2, petState.physY + size / 2, infos);
  applyPetState({ x: petState.physX, y: petState.physY, info: info });
}

// Разослать всем подложкам физическое положение питомца. Каждая сама решает,
// виден ли он на ней, и переводит координаты в свои CSS-пиксели.
function broadcastLayout() {
  const layout = {
    physX: petState.physX,
    physY: petState.physY,
    sizePhys: petState.sizePhys
  };
  for (const entry of petEntries) {
    if (!entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
      entry.win.webContents.send('pet:layout', layout);
    }
  }
}

// Поставить питомца в точку (зажать в допустимые края) и разослать окнам.
// Окна при этом не двигаются и не меняют размер: двигается только питомец
// внутри них, поэтому ходьба и перетаскивание не зависят от оконного
// менеджера Windows.
function movePet(px, py, allowStraddle) {
  const x = Number.isFinite(px) ? px : petState.physX;
  const y = Number.isFinite(py) ? py : petState.physY;
  const pos = clampPetPos(x, y, allowStraddle === true);
  applyPetState(pos);
  broadcastLayout();
}

// Сменить размер питомца на столе. Ноги остаются на месте, центр по
// горизонтали — тоже; если новый размер не влезает, зажимаем в рабочий стол.
// Во время шага/перетаскивания/доводки сначала аккуратно останавливаем их,
// иначе запоздалый отчёт подложки вернул бы старую позицию.
function setPetSizePhys(nextSize) {
  if (!Number.isFinite(nextSize) || nextSize <= 0) return false;
  const oldSize = petState.sizePhys;
  if (oldSize && Math.abs(nextSize - oldSize) < 0.001) return false;
  if (!oldSize) {
    petState.sizePhys = nextSize;
    return true;
  }
  if (petState.settleTimer) {
    clearTimeout(petState.settleTimer);
    petState.settleTimer = null;
  }
  petState.settling = false;
  petState.settleMousePhys = null;
  if (petState.moving) {
    stopWalk();
    petState.walkToken += 1; // запоздалый отчёт шага пришёл бы со старой точкой
    petState.pauseUntil = Date.now() + 1500;
  }
  if (petState.dragging) cancelPetDrag();

  const centerX = petState.physX + oldSize / 2;
  const bottom = petState.physY + oldSize;
  petState.sizePhys = nextSize;
  if (!petEntries.length) return true;

  const pos = clampPetPos(centerX - nextSize / 2, bottom - nextSize, false);
  applyPetState(pos);
  broadcastLayout();
  syncRealMouse();
  console.log('PET: size=' + Math.round(nextSize) + ' x=' + Math.round(petState.physX) +
    ' y=' + Math.round(petState.physY));
  return true;
}

// Экранные DIP-координаты события мыши в окне-подложке → физические пиксели.
// Окно-подложка занимает ровно рабочий стол своего монитора, поэтому
// screenX/screenY переводятся масштабом этого монитора.
function eventToPhys(entry, screenX, screenY) {
  if (!entry || !entry.info) return null;
  if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return null;
  const info = entry.info;
  return {
    x: info.work.x + (screenX - info.dipWorkX) * info.scale,
    y: info.work.y + (screenY - info.dipWorkY) * info.scale
  };
}

// После отпускания на границе мониторов: выбрать монитор, где большая часть
// питомца, и плавно довезти его целиком до этого монитора. Если питомец уже
// целиком на одном мониторе, ничего не анимируем — только ставим по месту.
function settlePetOnDisplay() {
  if (!petEntries.length || !petState.sizePhys) return;

  const infos = allDisplayInfo();
  const size = petState.sizePhys;
  const info = displayForPetPhys({
    x: petState.physX, y: petState.physY, width: size, height: size
  }, infos);
  const startX = petState.physX;
  const startY = petState.physY;
  // Допуск в полпикселя: на масштабе 125% координаты дробные (шаг 1.25 px),
  // и округление цели не должно запускать доводку на ровном месте.
  const eps = 0.5;
  const inside = startX >= info.work.x - eps &&
    startX + size <= info.work.x + info.work.width + eps &&
    startY >= info.work.y - eps &&
    startY + size <= info.work.y + info.work.height + eps;
  if (inside) {
    movePet(startX, startY, false);
    return;
  }

  // Цель не округляем до целого физического пикселя: на масштабе 125% размер
  // питомца дробный (187.5 px), и округление оставило бы полпикселя за границей
  // монитора; питомец должен встать ровно к краю рабочего стола.
  const targetX = clampValue(startX, info.work.x,
    info.work.x + info.work.width - size);
  const targetY = clampValue(startY, info.work.y,
    info.work.y + info.work.height - size);

  if (petState.settleTimer) {
    clearTimeout(petState.settleTimer);
    petState.settleTimer = null;
  }
  petState.settling = true;
  petState.pauseUntil = Date.now() + SETTLE_STEPS * SETTLE_STEP_MS + 1500;

  let step = 0;
  const tick = () => {
    petState.settleTimer = null;
    if (!petEntries.length || !petState.settling) return;
    step += 1;
    const t = Math.min(1, step / SETTLE_STEPS);
    const ease = 1 - (1 - t) * (1 - t);
    const x = startX + (targetX - startX) * ease;
    const y = startY + (targetY - startY) * ease;
    if (t >= 1) {
      petState.settling = false;
      movePet(targetX, targetY, false);
      const at = petState.settleMousePhys;
      petState.settleMousePhys = null;
      syncPetMouseAt(at, true);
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

function sendToAllWindows(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

// --- нейросеть: очередь ответов и состояние для окон ---
// Вопросы пользователя сохраняются сразу (chat:send), а ответ модели идёт
// следом в очереди: так два быстрых сообщения не перемешают историю и не
// потеряются. Пока очередь не пуста, окна показывают «печатает…».

let aiSeq = 0;
let aiPending = 0;
let aiLastError = null;
let aiChain = Promise.resolve();

function nextMessageId() {
  aiSeq += 1;
  return 'm-' + Date.now().toString(36) + '-' + aiSeq;
}

function clockTime() {
  const now = new Date();
  return String(now.getHours()).padStart(2, '0') + ':' +
    String(now.getMinutes()).padStart(2, '0');
}

function broadcastAiState() {
  sendToAllWindows('ai:state', { pending: aiPending > 0, error: aiLastError });
}

async function readAiKey() {
  try {
    return { ok: true, key: (await secretStore.load()) || '' };
  } catch (err) {
    const code = err && err.code;
    const message = code === 'NO_ENCRYPTION'
      ? tr('Шифрование Windows недоступно — сохранённый ключ прочитать нельзя.')
      : tr('Сохранённый ключ не удалось расшифровать — введите его заново в настройках.');
    return { ok: false, error: message };
  }
}

// Готова ли нейросеть к запросу. Возвращает конфиг и ключ или понятную
// причину, почему ответа не будет (её показываем вместо ответа).
async function prepareAi(data) {
  const normalized = ai.normalizeConfig(data && data.ai, i18n.getLanguage());
  if (!normalized.ok) {
    return { ok: false, notice: tr('Настройки нейросети: {error}', { error: normalized.error }) };
  }
  const keyInfo = await readAiKey();
  if (!keyInfo.ok) return { ok: false, notice: keyInfo.error };
  if (normalized.config.mode === 'openrouter' && !keyInfo.key) {
    return { ok: false, notice: tr('Ключ нейросети не задан — откройте «Настройки» → «Нейросеть».') };
  }
  return { ok: true, config: normalized.config, key: keyInfo.key };
}

function queueAiReply(targetId) {
  aiChain = aiChain.then(async () => {
    try {
      const data = store.load();
      if (!data) throw new Error(tr('файл данных не найден'));
      const prep = await prepareAi(data);
      if (!prep.ok) {
        aiLastError = prep.notice;
        return;
      }
      const built = ai.buildChatMessages(data, targetId, i18n.getLanguage());
      if (!built.ok) {
        aiLastError = built.error;
        return;
      }
      const result = await ai.chatCompletion({
        config: prep.config,
        apiKey: prep.key,
        messages: built.messages,
        maxTokens: 800,
        lang: i18n.getLanguage()
      });
      if (!result.ok) {
        aiLastError = result.error;
        return;
      }

      const fresh = store.load();
      if (!fresh || !Array.isArray(fresh.messages)) throw new Error(tr('файл данных не найден'));
      fresh.messages.push({
        id: nextMessageId(),
        from: 'pet',
        text: result.text,
        time: clockTime()
      });
      store.save(fresh);
      aiLastError = null;
      sendToAllWindows('data:changed');
    } catch (err) {
      aiLastError = tr('Не удалось получить ответ: {error}', {
        error: err && err.message ? err.message : String(err)
      });
    } finally {
      aiPending = Math.max(0, aiPending - 1);
      broadcastAiState();
    }
  });
  return aiChain;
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

// Прозрачная подложка монитора: во весь рабочий стол, без рамки, поверх всех
// окон, не в панели задач. Окно создаётся один раз и дальше не двигается и не
// меняет размер — питомец едет внутри него через CSS-трансформацию.
function createOverlay(display) {
  const info = displayInfo(display);
  const area = display.workArea;
  const win = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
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
      // Проверка --pet-test / --pets-test шлёт события мыши сама и не должна
      // зависеть от настоящего курсора на рабочем столе.
      additionalArguments: [
        '--keeper-lang=' + i18n.getLanguage()
      ].concat((process.argv.includes('--pet-test') || process.argv.includes('--pets-test'))
        ? ['--pet-test'] : [])
    }
  });

  const entry = {
    win: win, displayId: display.id, info: info,
    mouseNeed: false, pointerInside: false, dragging: false
  };
  petEntries.push(entry);

  // Уровень «поверх всего», включая полноэкранные приложения.
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Пока курсор не над питомцем или пузырём, клики проходят сквозь подложку.
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'renderer', 'pet.html'));

  // У прозрачных окон ready-to-show может не приходить, показываем после загрузки.
  win.webContents.once('did-finish-load', () => {
    if (win.isDestroyed()) return;
    win.showInactive();
    console.log('PET: overlay loaded display=' + display.id + ' scale=' + info.scale +
      ' bounds=' + JSON.stringify(win.getBounds()));
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.log('PET: load failed ' + code + ' ' + desc);
  });
  win.on('closed', () => {
    petEntries = petEntries.filter((item) => item !== entry);
    entry.pointerInside = false;
    entry.mouseNeed = false;
    if (petState.walkEntry === entry) {
      petState.walkEntry = null;
      if (petState.moving) {
        petState.moving = false;
        petState.walkToken += 1;
      }
    }
    // Окно закрылось посреди перетаскивания — не оставляем питомца
    // приклеенным к несуществующей подложке.
    if (petState.dragEntry === entry) {
      cancelPetDrag();
      if (petEntries.length && petState.sizePhys) {
        const pos = clampPetPos(petState.physX, petState.physY, false);
        applyPetState(pos);
        broadcastLayout();
      }
    }
    updateHoverFromEntries();
    syncRealMouse();
  });
  return entry;
}

// Создать подложки на все мониторы и запустить планировщик ходьбы.
function createPetWindows() {
  const primary = displayInfo(screen.getPrimaryDisplay());
  const saved = store.load();
  petState.sizePhys = petSizePhysFor(saved);
  const petDip = petState.sizePhys / primary.scale;
  petState.physX = primary.work.x + primary.work.width -
    (PET_MARGIN_RIGHT + petDip) * primary.scale;
  petState.physY = primary.work.y + primary.work.height -
    (PET_MARGIN_BOTTOM + petDip) * primary.scale;
  applyPetState({ x: petState.physX, y: petState.physY, info: primary });

  for (const display of screen.getAllDisplays()) createOverlay(display);

  // Первые секунды питомец стоит, потом начинает ходить (если не выключено
  // в настройках).
  petState.walking = walkingEnabled(saved);
  petState.moving = false;
  petState.stoppedByHover = false;
  petState.stoppedByBubble = false;
  petState.stoppedByDrag = false;
  petState.settling = false;
  petState.pauseUntil = Date.now() + 4000;

  clearInterval(petState.timer);
  petState.timer = setInterval(walkTick, 100);

  // Смена конфигурации мониторов: пересобрать подложки и вернуть питомца
  // в рабочую область.
  const sync = () => refreshPetOverlays();
  screen.on('display-added', sync);
  screen.on('display-removed', sync);
  screen.on('display-metrics-changed', sync);
}

// Пересобрать подложки после смены мониторов: убрать окна снятых мониторов,
// добавить новые, обновить размеры у изменившихся и переслать им новые данные.
function refreshPetOverlays() {
  if (!petState.sizePhys) return;
  if (petState.settleTimer) {
    clearTimeout(petState.settleTimer);
    petState.settleTimer = null;
    petState.settling = false;
    petState.settleMousePhys = null;
  }
  if (petState.moving) {
    stopWalk();
    petState.pauseUntil = Date.now() + 1500;
  }
  if (petState.dragging) cancelPetDrag();
  const displays = screen.getAllDisplays();
  const fresh = displays.map((display) => ({ display: display, info: displayInfo(display) }));
  const ids = new Set(fresh.map((item) => item.info.id));

  for (const entry of petEntries.slice()) {
    if (ids.has(entry.displayId)) continue;
    petEntries = petEntries.filter((item) => item !== entry);
    if (!entry.win.isDestroyed()) entry.win.close();
  }

  for (const item of fresh) {
    const info = item.info;
    let entry = petEntries.find((e) => e.displayId === info.id);
    if (!entry) {
      createOverlay(item.display);
      continue;
    }
    entry.info = info;
    const area = item.display.workArea;
    const bounds = entry.win.getBounds();
    if (bounds.x !== area.x || bounds.y !== area.y ||
        bounds.width !== area.width || bounds.height !== area.height) {
      entry.win.setBounds({ x: area.x, y: area.y, width: area.width, height: area.height }, false);
    }
    if (!entry.win.webContents.isDestroyed()) entry.win.webContents.send('pet:config', info);
  }

  // Питомец мог остаться за пределами рабочего стола — вернуть на монитор.
  // Перетаскивание к этому моменту уже отменено, если было.
  const pos = clampPetPos(petState.physX, petState.physY, false);
  applyPetState(pos);
  broadcastLayout();
  syncRealMouse();
}

function petEntryBySender(sender) {
  return petEntries.find((entry) =>
    !entry.win.isDestroyed() && !entry.win.webContents.isDestroyed() &&
    entry.win.webContents.id === sender.id) || null;
}

// Принимать ли мышь этому окну: только когда курсор над питомцем или пузырём
// либо питомца тащат. Иначе вся подложка прозрачна для кликов.
function updatePetIgnore(entry) {
  if (!entry || entry.win.isDestroyed()) return;
  entry.win.setIgnoreMouseEvents(!entry.mouseNeed && !entry.dragging, { forward: true });
}

// Курсор над питомцем, если хотя бы одна подложка сообщила об этом. Так
// состояния двух подложек на границе не перетирают друг друга.
function updateHoverFromEntries() {
  const inside = petEntries.some((entry) => entry.pointerInside);
  if (inside === petState.hover) return;
  petState.hover = inside;

  // Навели мышь — питомец останавливается и стоит, пока она там.
  // Убрали — идёт дальше через полторы секунды. Если он и так отдыхал,
  // отдых не укорачиваем.
  if (inside) {
    if (petState.moving) {
      stopWalk();
      petState.stoppedByHover = true;
    }
  } else if (petState.stoppedByHover) {
    petState.stoppedByHover = false;
    petState.pauseUntil = Date.now() + 1500;
  }
}

// Сообщить подложкам, где сейчас курсор (физические пиксели): каждая сама
// проверяет, над ней ли он и над питомцем/пузырём ли. Нужно после броска на
// другую подложку, после доводки и когда питомец сам идёт под неподвижную мышь.
// force — сообщить состояние, даже если у подложки оно не менялось.
function syncPetMouseAt(point, force) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
  for (const entry of petEntries) {
    if (!entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
      entry.win.webContents.send('pet:mouse-at', {
        x: point.x, y: point.y, force: force === true
      });
    }
  }
}

// Настоящий курсор в физических пикселях (для остановки, когда питомец сам
// заходит под неподвижную мышь).
function currentCursorPhys() {
  try {
    const dip = screen.getCursorScreenPoint();
    const phys = screen.dipToScreenPoint(dip);
    if (Number.isFinite(phys.x) && Number.isFinite(phys.y)) {
      return { x: phys.x, y: phys.y };
    }
  } catch (err) {
    // Нет доступного курсора — ходьбе это не мешает.
  }
  return null;
}

// Сверить состояния подложек с настоящим курсором (после смены мониторов
// или отмены перетаскивания). В проверке --pet-test настоящую мышь не берём:
// там события шлёт сама проверка.
function syncRealMouse() {
  if (PET_TEST_MOUSE) return;
  const cursor = currentCursorPhys();
  if (cursor) syncPetMouseAt(cursor, true);
}

// Отменить перетаскивание без доводки (монитор пропал, окно закрылось).
function cancelPetDrag() {
  if (!petState.dragging) return;
  const entry = petState.dragEntry;
  petState.dragging = false;
  petState.dragStart = null;
  petState.dragCursor = null;
  petState.dragLastPhys = null;
  petState.dragEntry = null;
  petState.settleMousePhys = null;
  petState.stoppedByDrag = false;
  petState.stoppedByHover = false;
  petState.pauseUntil = Date.now() + 1500;
  if (entry) {
    entry.dragging = false;
    entry.pointerInside = false;
    entry.mouseNeed = false;
    updatePetIgnore(entry);
  }
  for (const item of petEntries) {
    item.pointerInside = false;
    item.mouseNeed = false;
    updatePetIgnore(item);
  }
  petState.hover = false;
  // Сама подложка тоже должна забыть про захват: иначе её локальный
  // hitNeed останется true и следующее движение мыши не включит клики.
  if (entry && !entry.win.isDestroyed() && !entry.win.webContents.isDestroyed()) {
    entry.win.webContents.send('pet:cancel-drag');
  }
}

// Начать шаг: подложка монитора, где стоит питомец, ведёт движение сама через
// requestAnimationFrame дробными пикселями — без таймера главного процесса и
// без движения окон.
function startWalk() {
  const infos = allDisplayInfo();
  const size = petState.sizePhys;
  // Ходить питомец может только целиком на одном мониторе.
  const info = displayForPointPhys(petState.physX + size / 2, petState.physY + size / 2, infos);
  if (petState.physX < info.work.x || petState.physX + size > info.work.x + info.work.width ||
      petState.physY < info.work.y || petState.physY + size > info.work.y + info.work.height) {
    return;
  }
  const entry = petEntries.find((item) => item.displayId === info.id);
  if (!entry || entry.win.isDestroyed() || entry.win.webContents.isDestroyed()) return;

  const dir = Math.random() < 0.5 ? -1 : 1;
  const distanceDip = 220 + Math.floor(Math.random() * 260);
  const token = ++petState.walkToken;
  petState.moving = true;
  petState.walkEntry = entry;
  applyPetState({ x: petState.physX, y: petState.physY, info: info });

  entry.win.webContents.send('pet:walk', {
    token: token,
    dir: dir,
    x: petState.physX,
    y: petState.physY,
    sizePhys: size,
    remaining: distanceDip * info.scale,
    speedPhys: PET_SPEED_PX_PER_SEC * info.scale,
    minX: info.work.x,
    maxX: info.work.x + info.work.width - size
  });
  console.log('PET: moving=true x=' + petState.petX);
}

// Остановить шаг: подложка, которая его ведёт, замирает и присылает точную
// позицию (pet:pos). Новый номер токена отменяет запоздалые pet:walk-end.
// Команду получает только ведущая подложка: остальные питомца не двигали и
// прислали бы устаревшую стартовую точку.
function stopWalk() {
  if (!petState.moving) return;
  petState.moving = false;
  petState.walkToken += 1;
  const leader = petState.walkEntry;
  if (leader && !leader.win.isDestroyed() && !leader.win.webContents.isDestroyed()) {
    leader.win.webContents.send('pet:walk-stop', { token: petState.walkToken });
  }
  console.log('PET: moving=false x=' + petState.petX);
}

// Планировщик ходьбы. Сам шаг ведёт requestAnimationFrame в подложке;
// здесь только паузы, ожидание курсора/пузыря и выбор нового направления.
function walkTick() {
  if (!petState.sizePhys) return;
  // Пока питомец идёт, настоящий курсор мог стоять на месте, а питомец сам
  // подойти под него. Раз в 100 мс рассылаем его точку подложкам: та, что
  // видит питомца под курсором, сразу остановит шаг и включит приём кликов.
  if (petState.moving && !PET_TEST_MOUSE) {
    const cursor = currentCursorPhys();
    if (cursor) syncPetMouseAt(cursor, false);
  }
  if (!petState.walking) return;
  if (petState.moving) return;
  if (petState.hover || petState.bubble || petState.dragging || petState.settling) return;
  if (Date.now() < petState.pauseUntil) return;
  startWalk();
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
  const screens = ['pet', 'chat', 'knowledge', 'capsule', 'pets', 'settings', 'guide'];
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

    // Подложка с питомцем: прозрачная, снимаем только область питомца на том
    // мониторе, где лежит его большая часть.
    const shotInfos = allDisplayInfo();
    const shotSize = petState.sizePhys;
    const shotInfo = displayForPetPhys({
      x: petState.physX, y: petState.physY, width: shotSize, height: shotSize
    }, shotInfos);
    const shotEntry = petEntries.find((item) => item.displayId === shotInfo.id) || petEntries[0];
    if (shotEntry && !shotEntry.win.isDestroyed()) {
      const shotScale = shotEntry.info.scale;
      const area = shotEntry.win.getBounds();
      const left = Math.max(0, Math.floor((petState.physX - shotEntry.info.work.x) / shotScale));
      const top = Math.max(0, Math.floor((petState.physY - shotEntry.info.work.y) / shotScale));
      const right = Math.min(area.width,
        Math.ceil((petState.physX + shotSize - shotEntry.info.work.x) / shotScale));
      const bottom = Math.min(area.height,
        Math.ceil((petState.physY + shotSize - shotEntry.info.work.y) / shotScale));
      const petRect = {
        x: left,
        y: top,
        width: Math.max(1, right - left),
        height: Math.max(1, bottom - top)
      };
      const petImage = await shotEntry.win.webContents.capturePage(petRect);
      const petFile = path.join(os.tmpdir(), 'keeper_pet.png');
      fs.writeFileSync(petFile, petImage.toPNG());
      console.log('SHOT: ' + petFile + ' bounds=' + JSON.stringify(area) +
        ' pet=' + JSON.stringify(petRect) + ' overlays=' + petEntries.length +
        ' visible=' + shotEntry.win.isVisible() +
        ' topmost=' + shotEntry.win.isAlwaysOnTop());
    }

    app.quit();
  }, 2500);
}

app.whenReady().then(() => {
  // Убираем стандартное меню Electron (File / Edit / View): в продукте его не будет.
  Menu.setApplicationMenu(null);

  // Микрофон нужен только главному окну («Разговор» → «Голос»). Пузырь
  // питомца, камера и посторонние запросы разрешения не получают.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = details && Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
    const audioOnly = permission === 'media' && mediaTypes.length > 0 &&
      mediaTypes.every((type) => type === 'audio');
    const allowed = audioOnly && !!mainWindow && !mainWindow.isDestroyed() &&
      webContents === mainWindow.webContents;
    callback(allowed);
  });
  if (typeof session.defaultSession.setPermissionCheckHandler === 'function') {
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const audioOnly = permission === 'media' && !!details && details.mediaType === 'audio';
      return audioOnly && !!mainWindow && !mainWindow.isDestroyed() &&
        webContents === mainWindow.webContents;
    });
  }

  // Окна просят данные через эти два канала. Больше им ничего не разрешено.
  ipcMain.handle('store:load', () => store.load());
  ipcMain.handle('store:save', (event, data) => {
    // Сообщения с диска, которых нет во входящей копии, не теряем.
    mergeMessages(data, store.load());
    store.save(data);

    // Смена языка интерфейса: главный процесс и все окна переходят на него
    // сразу, не дожидаясь перезапуска.
    if (data && data.language !== undefined) {
      const nextLanguage = i18n.normalizeLanguage(data.language);
      if (nextLanguage !== i18n.getLanguage()) {
        i18n.setLanguage(nextLanguage);
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setTitle(tr('Хранитель опыта'));
        }
        sendToAllWindows('i18n:changed', nextLanguage);
      }
    }

    // Смена темы сразу меняет и фон окна (видно на углах и при сворачивании).
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(themeBackground(data && data.theme));
    }

    // Настройка «Питомец ходит по рабочему столу» действует сразу.
    petState.walking = walkingEnabled(data);
    if (!petState.walking && petState.moving) stopWalk();
    // Размер питомца из настроек применяется сразу на всех мониторах.
    setPetSizePhys(petSizePhysFor(data));

    notifyDataChanged(event.sender);
    return true;
  });
  ipcMain.handle('store:path', () => store.file());

  // Свои питомцы: выбор картинок и наборов, запись файлов, чтение для обоих
  // окон и удаление. Менять ассеты может только главное окно.
  ipcMain.handle('pet:pick-asset', async (event, slot) => {
    if (!isMainSender(event)) return { ok: false, error: tr('Создавать питомцев можно только в основном окне.') };
    if (typeof slot !== 'string' || PET_ASSET_SLOTS.indexOf(slot) === -1) {
      return { ok: false, error: tr('Неизвестное действие питомца.') };
    }
    try {
      let filePath = '';
      if (process.argv.includes('--pets-test')) {
        filePath = process.env['KEEPER_PET_TEST_ASSET_' + slot.toUpperCase()] ||
          process.env.KEEPER_PET_TEST_ASSET || '';
      }
      if (!filePath) {
        const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
        const answer = await dialog.showOpenDialog(win, {
          title: tr('Выбрать ассет питомца'),
          properties: ['openFile'],
          filters: [{ name: tr('Картинки питомца (PNG, GIF, WebP)'), extensions: ['png', 'gif', 'webp', 'apng'] }]
        });
        if (answer.canceled || !answer.filePaths || !answer.filePaths.length) {
          return { ok: false, canceled: true };
        }
        filePath = answer.filePaths[0];
      }
      return petAssets.readImageFile(filePath);
    } catch (err) {
      return { ok: false, error: tr('Не удалось выбрать файл: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  });

  ipcMain.handle('pet:pick-set', async (event) => {
    if (!isMainSender(event)) return { ok: false, error: tr('Загружать набор можно только в основном окне.') };
    try {
      let folderPath = '';
      if (process.argv.includes('--pets-test')) {
        folderPath = process.env.KEEPER_PET_TEST_SET_DIR || '';
      }
      if (!folderPath) {
        const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
        const answer = await dialog.showOpenDialog(win, {
          title: tr('Загрузить набор питомца'),
          properties: ['openDirectory']
        });
        if (answer.canceled || !answer.filePaths || !answer.filePaths.length) {
          return { ok: false, canceled: true };
        }
        folderPath = answer.filePaths[0];
      }
      return petAssets.importFolder(folderPath);
    } catch (err) {
      return { ok: false, error: tr('Не удалось загрузить набор: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  });

  ipcMain.handle('pet:save-assets', (event, payload) => {
    if (!isMainSender(event)) return { ok: false, error: tr('Сохранять питомцев можно только в основном окне.') };
    try {
      return petAssets.save(payload && payload.id, payload && payload.slots);
    } catch (err) {
      return { ok: false, error: tr('Не удалось сохранить ассеты: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  });

  // Читать ассеты разрешено и подложке питомца на рабочем столе.
  ipcMain.handle('pet:load-assets', (_event, petId) => {
    try {
      return petAssets.load(petId);
    } catch (err) {
      return { ok: false, error: tr('Не удалось прочитать ассеты: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  });

  ipcMain.handle('pet:delete-assets', (event, petId) => {
    if (!isMainSender(event)) return { ok: false, error: tr('Удалять питомцев можно только в основном окне.') };
    try {
      return petAssets.remove(petId);
    } catch (err) {
      return { ok: false, error: tr('Не удалось удалить ассеты: {error}', {
        error: err && err.message ? err.message : String(err)
      }) };
    }
  });

  // Сообщение пользователя из главного окна или пузыря питомца. Дописываем
  // в файл здесь, в главном процессе: два быстрых сообщения не затрут друг
  // друга, а устаревшая копия данных из окна не перезапишет чужие правки.
  // Ответ нейросети идёт следом в очереди и приходит окнам через data:changed.
  ipcMain.handle('chat:send', async (event, message) => {
    try {
      const data = store.load();
      if (!data) return { ok: false, error: tr('файл данных не найден') };
      if (!Array.isArray(data.messages)) {
        return { ok: false, error: tr('в файле данных нет истории') };
      }

      const text = message && typeof message.text === 'string' ? message.text.trim() : '';
      if (!text) return { ok: false, error: tr('пустое сообщение') };

      const id = nextMessageId();
      data.messages.push({
        id: id,
        from: 'user',
        text: text,
        time: message && typeof message.time === 'string' ? message.time : clockTime()
      });
      store.save(data);
      notifyDataChanged(event.sender);

      const prep = await prepareAi(data);
      if (!prep.ok) {
        return { ok: true, replyPending: false, notice: prep.notice };
      }

      aiLastError = null;
      aiPending += 1;
      broadcastAiState();
      queueAiReply(id);
      return { ok: true, replyPending: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  // Ключ нейросети: окна могут только сохранить/очистить/спросить статус,
  // открытый ключ обратно в окна не возвращается.
  ipcMain.handle('ai:set-key', async (_event, key) => {
    try {
      if (typeof key !== 'string') return { ok: false, error: tr('Ключ должен быть строкой.') };
      const value = key.trim();
      if (!value) return { ok: false, error: tr('Введите ключ.') };
      if (value.length > 4096 || /\s/.test(value)) {
        return { ok: false, error: tr('Ключ должен быть одной строкой без пробелов и переводов строк.') };
      }
      if (!(await secretStore.available())) {
        return { ok: false, error: tr('Шифрование Windows недоступно — ключ не сохранён.') };
      }
      await secretStore.save(value);
      return { ok: true, hasKey: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('ai:clear-key', () => {
    try {
      secretStore.clear();
      return { ok: true, hasKey: false };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  ipcMain.handle('ai:status', async () => {
    const encryptionAvailable = await secretStore.available();
    if (!encryptionAvailable) {
      return {
        ok: true,
        encryptionAvailable: false,
        hasKey: false,
        keyError: tr('Шифрование Windows недоступно.')
      };
    }
    try {
      const key = await secretStore.load();
      return { ok: true, encryptionAvailable: true, hasKey: !!key, keyError: '' };
    } catch (err) {
      return {
        ok: true,
        encryptionAvailable: true,
        hasKey: false,
        keyError: err && err.message ? err.message : tr('Сохранённый ключ не удалось расшифровать.')
      };
    }
  });

  // «Проверить связь»: реальный короткий запрос с настройками из формы.
  // Ключ из поля не сохраняется, а пустое поле означает «взять сохранённый».
  ipcMain.handle('ai:test', async (_event, payload) => {
    try {
      const normalized = ai.normalizeConfig(payload && payload.config ? payload.config : {}, i18n.getLanguage());
      if (!normalized.ok) return { ok: false, error: normalized.error };

      const typedKey = payload && typeof payload.key === 'string' ? payload.key.trim() : '';
      if (typedKey && (typedKey.length > 4096 || /\s/.test(typedKey))) {
        return { ok: false, error: tr('Ключ должен быть одной строкой без пробелов и переводов строк.') };
      }

      let key = typedKey;
      if (!key) {
        const keyInfo = await readAiKey();
        if (!keyInfo.ok) return { ok: false, error: keyInfo.error };
        key = keyInfo.key;
      }
      if (normalized.config.mode === 'openrouter' && !key) {
        return { ok: false, error: tr('Ключ нейросети не задан — вставьте ключ OpenRouter.') };
      }

      const result = await ai.chatCompletion({
        config: normalized.config,
        apiKey: key,
        messages: [{ role: 'user', content: tr('Ответь коротко: связь есть.') }],
        // Запас токенов: моделям с размышлением нужен текст и «в уме»,
        // и в ответе, иначе 64 токена уходят на reasoning и ответ пустой.
        maxTokens: 300,
        timeoutMs: 45000,
        lang: i18n.getLanguage()
      });
      if (!result.ok) return { ok: false, error: result.error };
      return { ok: true, model: normalized.config.model };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });

  // Голосовой ввод: локальное распознавание речи в главном процессе.
  // Звук никуда не отправляется; модель TinyASR выбранного языка кэшируется в папке данных.
  ipcMain.handle('voice:transcribe', async (event, payload) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
        return { ok: false, error: tr('Голосовой ввод доступен только в основном окне.') };
      }
      if (!payload || typeof payload !== 'object') {
        return { ok: false, error: tr('Некорректные данные записи.') };
      }
      const cacheDir = path.join(app.getPath('userData'), 'tinyasr-model');
      return await voice.transcribePcm16Base64(payload.pcm16Base64, {
        sampleRate: payload.sampleRate === undefined ? 16000 : Number(payload.sampleRate),
        cacheDir: cacheDir,
        language: i18n.getLanguage()
      });
    } catch (err) {
      console.log('VOICE: failed ' + String(err && err.message ? err.message : err).slice(0, 300));
      return { ok: false, error: tr('Не удалось распознать речь. Попробуйте ещё раз.') };
    }
  });

  // Подложка при запуске спрашивает, какому монитору она принадлежит и где
  // сейчас питомец.
  ipcMain.handle('pet:hello', (event) => {
    const entry = petEntryBySender(event.sender);
    return {
      info: entry ? entry.info : null,
      physX: petState.physX,
      physY: petState.physY,
      sizePhys: petState.sizePhys || PET_SIZE
    };
  });

  // Подложка ведёт шаг сама и присылает точную позицию: при остановке под
  // курсором, при выключении ходьбы, по ходу шага и в конце. Токен отсекает
  // запоздалые сообщения от прошлого шага. Пока шаг идёт, позицию только
  // запоминаем; после остановки — зажимаем в новые границы и рассылаем всем
  // подложкам, чтобы после смены мониторов никто не остался со старой точкой.
  ipcMain.on('pet:pos', (event, point) => {
    if (petState.dragging || petState.settling) return;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    if (!petEntries.length || !Number.isFinite(petState.sizePhys)) return;
    const entry = petEntryBySender(event.sender);
    if (!entry) return;
    if (point.token !== petState.walkToken) return;
    // Позицию шага присылает только та подложка, которая его вела.
    if (entry !== petState.walkEntry) return;
    if (petState.moving) {
      petState.physX = point.x;
      petState.physY = point.y;
      syncPetInfo();
      return;
    }
    const pos = clampPetPos(point.x, point.y, false);
    applyPetState(pos);
    broadcastLayout();
  });

  // Шаг закончился сам (дошёл до конца отрезка): отдыхаем и рассылаем точную
  // конечную позицию всем подложкам.
  ipcMain.on('pet:walk-end', (event, message) => {
    if (!petState.moving || !message) return;
    const entry = petEntryBySender(event.sender);
    if (!entry || entry !== petState.walkEntry) return;
    if (message.token !== petState.walkToken) return;
    if (Number.isFinite(message.x) && Number.isFinite(message.y)) {
      petState.physX = message.x;
      petState.physY = message.y;
      syncPetInfo();
    }
    petState.moving = false;
    petState.pauseUntil = Date.now() + PET_PAUSE_MIN +
      Math.floor(Math.random() * (PET_PAUSE_MAX - PET_PAUSE_MIN));
    broadcastLayout();
    console.log('PET: moving=false x=' + petState.petX);
  });

  // Мышь над питомцем: питомец замирает, пока она там. Приём кликов включает
  // не это событие, а pet:hit (курсор над питомцем или пузырём). Состояние
  // храним по подложкам: на границе мониторов их две, и они не перетирают
  // друг друга.
  ipcMain.on('pet:pointer', (event, value) => {
    const entry = petEntryBySender(event.sender);
    if (!entry) return;
    entry.pointerInside = value === true;
    updateHoverFromEntries();
  });

  // Курсор над питомцем, пузырём или питомца тащат — этой подложке нужна
  // мышь; остальное время она прозрачна для кликов (окно во весь монитор!).
  ipcMain.on('pet:hit', (event, value) => {
    const entry = petEntryBySender(event.sender);
    if (!entry) return;
    entry.mouseNeed = value === true;
    updatePetIgnore(entry);
  });

  ipcMain.on('pet:bubble', (_event, value) => {
    const open = value === true;
    petState.bubble = open;
    if (open) {
      if (petState.moving) {
        stopWalk();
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

  // Живой показ размера, пока двигают ползунок в настройках. Менять размер
  // может только основное окно: подложка на столе не должна сама себя менять.
  ipcMain.on('pet:set-size', (event, value) => {
    if (!isMainSender(event)) return;
    setPetSizePhys(petSizePhysFromPercent(value));
  });

  // Перетаскивание: окна-подложки стоят на месте, поэтому координаты
  // переводятся масштабом той подложки, из которой начали тащить (захват мыши
  // остаётся у неё), и дальше питомец едет в физических пикселях. На границе
  // две подложки рисуют свои половины в одних и тех же физических координатах.
  ipcMain.on('pet:drag-start', (event, point) => {
    if (petState.dragging) return; // повторный старт не сбрасывает точку отсчёта
    const entry = petEntryBySender(event.sender);
    if (!entry) return;
    const cursor = eventToPhys(entry, Number(point && point.screenX), Number(point && point.screenY));
    if (!cursor) return;
    if (petState.settleTimer) {
      clearTimeout(petState.settleTimer);
      petState.settleTimer = null;
    }
    petState.settling = false;
    petState.settleMousePhys = null;
    petState.dragging = true;
    // Точная позиция от рисующей подложки: во время шага главный процесс
    // получает её с задержкой, а тащить надо от того места, где питомец виден.
    if (point && Number.isFinite(point.petX) && Number.isFinite(point.petY)) {
      petState.physX = point.petX;
      petState.physY = point.petY;
      syncPetInfo();
    }
    petState.dragStart = { x: petState.physX, y: petState.physY };
    petState.dragCursor = cursor;
    petState.dragLastPhys = cursor;
    petState.dragEntry = entry;
    entry.dragging = true;
    entry.mouseNeed = true;
    updatePetIgnore(entry);
    if (petState.moving) {
      stopWalk();
      petState.stoppedByDrag = true;
    }
    console.log('PET: drag start pet=' + JSON.stringify(petState.dragStart) +
      ' cursor=' + JSON.stringify(cursor));
  });

  ipcMain.on('pet:drag-move', (event, point) => {
    if (!petState.dragging || !petState.dragStart || !petState.dragCursor) return;
    const entry = petEntryBySender(event.sender) || petState.dragEntry;
    if (!entry) return;
    const cursor = eventToPhys(entry, Number(point && point.screenX), Number(point && point.screenY));
    if (!cursor) return;
    petState.dragLastPhys = cursor;
    const start = petState.dragStart;
    const base = petState.dragCursor;
    movePet(start.x + (cursor.x - base.x), start.y + (cursor.y - base.y), true);
  });

  ipcMain.on('pet:drag-end', (event, point) => {
    if (!petState.dragging) return;
    const source = petEntryBySender(event.sender) || petState.dragEntry;
    const entry = petState.dragEntry || source;
    const sx = Number(point && point.screenX);
    const sy = Number(point && point.screenY);
    const cursor = source && Number.isFinite(sx) && Number.isFinite(sy)
      ? eventToPhys(source, sx, sy) : null;
    const release = cursor || petState.dragLastPhys || petState.dragCursor || null;
    petState.dragging = false;
    petState.dragStart = null;
    petState.dragCursor = null;
    petState.dragLastPhys = null;
    petState.dragEntry = null;
    petState.stoppedByDrag = false;
    petState.pauseUntil = Date.now() + 1500;
    if (entry) entry.dragging = false;

    // После рывка на другую подложку старая могла остаться с мышью наперевес,
    // а новая — не принимать клики. Сбрасываем оба состояния у всех подложек
    // и заново спрашиваем их, где курсор на самом деле (forced-ответ придёт от
    // каждой, в том числе от целевой).
    for (const item of petEntries) {
      item.pointerInside = false;
      item.mouseNeed = false;
      updatePetIgnore(item);
    }
    petState.hover = false;
    petState.stoppedByHover = false;

    // Отпустили на границе мониторов — плавно доводим до того монитора,
    // где большая часть питомца. После доводки сверяем курсор ещё раз.
    petState.settleMousePhys = release;
    settlePetOnDisplay();
    if (!petState.settling) {
      const at = petState.settleMousePhys;
      petState.settleMousePhys = null;
      syncPetMouseAt(at, true);
    }

    console.log('PET: drag end pet=' + petState.petX + ',' + petState.petY +
      ' phys=' + Math.round(petState.physX) + ',' + Math.round(petState.physY) +
      ' scale=' + petState.scale + ' settling=' + petState.settling);
  });

  // Капсула: собрать архив и спросить, куда его положить.
  // Сборка идёт здесь, окно только отдаёт текущие данные.
  ipcMain.handle('capsule:export', async (event, data) => {
    try {
      const built = await buildCapsule(data, { language: i18n.getLanguage() });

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
          title: tr('Сохранить капсулу'),
          defaultPath: path.join(app.getPath('downloads'), 'capsule-' + stamp + '.zip'),
          filters: [{ name: tr('Капсула опыта'), extensions: ['zip'] }]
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
  createPetWindows();
  console.log('READY: окна созданы');

  if (process.argv.includes('--selftest')) runSelfTest();
  if (process.argv.includes('--ui-test')) require('./test').runUiTest({ mainWindow, app, store });
  if (process.argv.includes('--memory-test')) require('./test').runMemoryTest({ mainWindow, app });
  if (process.argv.includes('--progress-test')) require('./test').runProgressTest({ mainWindow, app });
  if (process.argv.includes('--knowledge-test')) require('./test').runKnowledgeTest({ mainWindow, app, store });
  if (process.argv.includes('--capsule-test')) require('./test').runCapsuleTest({ mainWindow, app, store });
  if (process.argv.includes('--pet-test')) require('./test').runPetTest({ app, store, getMain: () => mainWindow, getPetWindows: () => petEntries, petState: petState, syncPetMouseAt: syncPetMouseAt });
  if (process.argv.includes('--ai-test')) require('./test').runAiTest({ mainWindow, app, store, secretStore, ai: ai, getPetWindows: () => petEntries });
  if (process.argv.includes('--pets-test')) require('./test').runPetsTest({ mainWindow, app, store, getPetWindows: () => petEntries });
  if (process.argv.includes('--i18n-test')) require('./test').runI18nTest({ mainWindow, app, store, getPetWindows: () => petEntries });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
      createPetWindows();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
