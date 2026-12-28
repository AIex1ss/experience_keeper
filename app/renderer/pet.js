// Питомец на столе: клик по нему открывает пузырь мини-чата, перетаскивание
// мышью двигает его по экрану, во время ходьбы он шагает, а если долго
// стоит — садится.
//
// На каждом мониторе — своя неподвижная прозрачная подложка во весь рабочий
// стол (её создаёт главный процесс). Питомец рисуется в той подложке, чей
// рабочий стол он пересекает; на границе мониторов — сразу в двух, каждая
// обрезает его по своему краю. Внутри подложки питомец едет CSS-трансформацией
// дробными пикселями: шаг ведёт requestAnimationFrame прямо здесь, поэтому
// ходьба плавная и не зависит от таймера главного процесса.
//
// Мышь: подложка во весь монитор не должна перехватывать чужие клики. Пока
// курсор не над питомцем или пузырём, она прозрачна для кликов; как только
// курсор над ними — говорим главному процессу «принимай мышь».

const petEl = document.getElementById('pet');
const bubble = document.getElementById('bubble');
const bubbleName = document.getElementById('bubble-name');
const bubbleList = document.getElementById('bubble-list');
const bubbleNote = document.getElementById('bubble-note');
const bubbleError = document.getElementById('bubble-error');
const input = document.getElementById('bubble-input');
const form = document.getElementById('bubble-form');
const sendButton = document.getElementById('bubble-send');
const petBuiltin = document.getElementById('pet-builtin');
const petGradTop = document.getElementById('pet-grad-top');
const petGradBottom = document.getElementById('pet-grad-bottom');
const PET_IMG = {
  base: document.getElementById('pet-img-base'),
  idle: document.getElementById('pet-img-idle'),
  blink: document.getElementById('pet-img-blink'),
  walk: document.getElementById('pet-img-walk'),
  sit: document.getElementById('pet-img-sit')
};

// Сколько стоим, прежде чем сесть, и сколько сообщений показывать в пузыре.
const SIT_AFTER_MS = 6000;
const SHOWN_MESSAGES = 4;

const I18N = window.KeeperI18n;
if (window.keeper && window.keeper.initialLanguage) {
  I18N.setLanguage(window.keeper.initialLanguage);
}
function t(source, vars) { return I18N.t(source, vars); }
function petDisplayName() { return I18N.petName(data); }

let data = null;
let bubbleOpen = false;
let pointerInside = false;
let moving = false;
let sitting = false;
let sending = false;
let sitTimer = null;
let waitingReply = false;
let bubbleNotice = '';
let bubbleNoticeError = false;
// Свой питомец: текущая карточка, ассеты действий и какую картинку видно.
let currentPet = null;
let currentSlots = {};
let activePetAction = '';
let blinkTick = null;
let blinkOffTimer = null;
let blinkOn = false;
// Последнее известное положение курсора в окне. Нужно, чтобы после закрытия
// пузыря знать, где курсор на самом деле, а не где он был при открытии.
let lastX = -1;
let lastY = -1;
// Нужно ли этому окну принимать мышь (курсор над питомцем/пузырём, нажатие,
// перетаскивание). Сообщаем главному процессу только при смене.
let hitNeed = false;

// В проверке --pet-test события мыши шлёт сам тест; настоящую мышь на
// рабочем столе не слушаем, иначе курсор над окном сбивает его состояние.
const TEST_MOUSE = !!(window.keeper && window.keeper.petTest);

// Перетаскивание: нажали на питомца, сдвинули дальше порога — питомец поехал
// за курсором. Короткий сдвиг считается кликом и открывает пузырь.
const DRAG_THRESHOLD_PX = 4;
let pressing = false;
let dragging = false;
let pressX = 0;
let pressY = 0;
let pressPointer = null;
let suppressClick = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setSitting(on) {
  sitting = !!on;
  petEl.classList.toggle('is-sitting', sitting);
  refreshPetSprite();
}

// Отметить активность: питомец встаёт, таймер посадки начинается заново.
function touch() {
  setSitting(false);
  clearTimeout(sitTimer);
  sitTimer = setTimeout(() => {
    if (!moving && !bubbleOpen) setSitting(true);
  }, SIT_AFTER_MS);
}

function insidePet(x, y) {
  if (x < 0 || y < 0) return false;
  const node = document.elementFromPoint(x, y);
  if (!node || !node.closest) return false;
  if (node.closest('.bubble')) return false;
  return !!node.closest('.pet');
}

function insideBubble(x, y) {
  if (!bubbleOpen || x < 0 || y < 0) return false;
  const node = document.elementFromPoint(x, y);
  return !!(node && node.closest && node.closest('.bubble'));
}

/* ===== подложка, положение и ходьба ===== */

// Данные монитора этой подложки из главного процесса:
// { id, scale, work: {x,y,width,height} в физических пикселях, ... }.
let display = null;
let sizePhys = 0;   // размер питомца в физических пикселях (одинаковый на всех мониторах)
let cssSize = 0;    // тот же размер в CSS-пикселях этой подложки
let curPhysX = 0;
let curPhysY = 0;
let pendingLayout = null;

// Показать/спрятать питомца и поставить его в физическую точку. Каждая
// подложка показывает только ту часть питомца, что лежит на её рабочем столе;
// на границе мониторов две подложки рисуют свои половины в одних и тех же
// физических координатах, поэтому шва и двойника нет.
function movePetVisual(physX, physY) {
  if (!display) return;
  const scale = display.scale || 1;
  const work = display.work;
  // Допуск в 0.01 физ. пикселя: дробная арифметика перетаскивания у края
  // может дать -0.00002 px за границей, и соседняя подложка зря включала бы
  // питомца ради невидимой полоски. Настоящее пересечение больше допуска.
  const eps = 0.01;
  const intersects = physX < work.x + work.width - eps && physX + sizePhys > work.x + eps &&
    physY < work.y + work.height - eps && physY + sizePhys > work.y + eps;
  if (!intersects) {
    if (petEl.style.display !== 'none') petEl.style.display = 'none';
    return;
  }
  if (petEl.style.display === 'none') petEl.style.display = '';
  const left = (physX - work.x) / scale;
  const top = (physY - work.y) / scale;
  petEl.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
  if (bubbleOpen) layoutBubble();
}

function placePet(physX, physY, size) {
  if (Number.isFinite(size) && size > 0) sizePhys = size;
  curPhysX = physX;
  curPhysY = physY;
  if (!display) return;
  const nextCss = sizePhys / (display.scale || 1);
  if (nextCss !== cssSize) {
    cssSize = nextCss;
    petEl.style.width = cssSize + 'px';
    petEl.style.height = cssSize + 'px';
  }
  movePetVisual(physX, physY);
}

// Главный процесс прислал новое физическое положение (перетаскивание,
// доводка, смена мониторов). Свой шаг при этом отменяем: главный — источник.
function applyLayout(layout) {
  if (!layout) return;
  if (!display) {
    pendingLayout = layout;
    return;
  }
  stopLocalWalk(false);
  placePet(layout.physX, layout.physY, layout.sizePhys);
}

let walk = null;

function setWalking(on) {
  moving = !!on;
  petEl.classList.toggle('is-walking', moving);
  if (moving) {
    setSitting(false);
    clearTimeout(sitTimer);
  } else {
    touch();
  }
  refreshPetSprite();
}

// Остановить локальный шаг. sendPosition — сообщить главному точную точку,
// где питомец замер (под курсором, при открытии пузыря, при выключении ходьбы).
// reportToken — номер токена из команды главного (walk-stop): им помечается
// остановка, даже если шаг уже успел завершиться сам, чтобы главный принял
// точную конечную точку, а не ждал следующей.
function stopLocalWalk(sendPosition, reportToken) {
  let token = Number.isFinite(reportToken) ? reportToken : null;
  if (walk) {
    cancelAnimationFrame(walk.frame);
    if (token === null) token = walk.token;
    walk = null;
    setWalking(false);
  }
  if (sendPosition && window.keeper && token !== null) {
    window.keeper.petPos({ x: curPhysX, y: curPhysY, token: token });
  }
}

function startLocalWalk(command) {
  if (!display) return;
  stopLocalWalk(false);
  sizePhys = command.sizePhys;
  curPhysX = command.x;
  curPhysY = command.y;
  placePet(curPhysX, curPhysY, sizePhys);
  setWalking(true);
  walk = {
    token: command.token,
    dir: command.dir < 0 ? -1 : 1,
    remaining: command.remaining,
    speed: command.speedPhys,
    minX: command.minX,
    maxX: command.maxX,
    last: performance.now(),
    syncAt: performance.now() + 200,
    frame: 0
  };
  walk.frame = requestAnimationFrame(walkFrame);
}

// Кадр шага: время берём из requestAnimationFrame, поэтому при обычной
// частоте кадров скорость ровная (шаг кадра не больше 50 мс), а координаты
// остаются дробными (без округления).
function walkFrame(now) {
  const state = walk;
  if (!state) return;
  const dt = Math.min(0.05, Math.max(0, (now - state.last) / 1000));
  state.last = now;

  let travel = state.speed * dt;
  while (travel > 1e-9 && state.remaining > 1e-9) {
    const dir = state.dir;
    const room = dir < 0 ? curPhysX - state.minX : state.maxX - curPhysX;
    if (room <= 1e-9) {
      state.dir = -dir;
      continue;
    }
    const step = Math.min(travel, room, state.remaining);
    curPhysX += dir * step;
    travel -= step;
    state.remaining -= step;
    if (room - step <= 1e-9 && state.remaining > 1e-9) state.dir = -dir;
  }

  movePetVisual(curPhysX, curPhysY);

  if (state.remaining <= 1e-9) {
    walk = null;
    setWalking(false);
    if (window.keeper) {
      window.keeper.petWalkEnd({
        token: state.token, x: curPhysX, y: curPhysY, dir: state.dir
      });
    }
    return;
  }

  if (now >= state.syncAt) {
    state.syncAt = now + 200;
    if (window.keeper) {
      window.keeper.petPos({ x: curPhysX, y: curPhysY, token: state.token });
    }
  }
  state.frame = requestAnimationFrame(walkFrame);
}

/* ===== данные и пузырь ===== */

// Пузырь встаёт над питомцем, если сверху места не меньше, иначе под ним.
// По горизонтали прижимается к правому краю питомца, но не вылезает из
// рабочего стола этого монитора (окно-подложка равна ему).
function layoutBubble() {
  if (!bubbleOpen) return;

  const pet = petEl.getBoundingClientRect();
  const winW = window.innerWidth;
  const winH = window.innerHeight;
  const gap = 20;
  const width = bubble.offsetWidth || 300;

  let left = pet.right - width;
  left = Math.max(0, Math.min(left, winW - width));
  bubble.style.left = Math.round(left - pet.left) + 'px';
  bubble.style.right = 'auto';

  const above = pet.top - gap;
  const below = winH - pet.bottom - gap;
  bubble.style.maxHeight = Math.round(Math.max(above, below, 120)) + 'px';

  if (above >= below) {
    bubble.style.top = 'auto';
    // bottom считается от низа питомца (пузырь — его ребёнок), а не от низа
    // окна: над питомцем остаётся ровно gap, где бы в окне он ни стоял.
    bubble.style.bottom = Math.round(pet.height + gap) + 'px';
  } else {
    bubble.style.top = Math.round(pet.bottom + gap - pet.top) + 'px';
    bubble.style.bottom = 'auto';
  }
}

function applyTheme() {
  const dark = !!(data && data.theme === 'dark');
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

// Какую картинку показывать у своего питомца прямо сейчас. Нет отдельного
// ассета для действия — остаётся основной вид.
function desiredPetAction() {
  const has = (key) => !!(currentSlots && typeof currentSlots[key] === 'string' && currentSlots[key]);
  const custom = !!(currentPet && currentPet.custom && has('base'));
  if (!custom) return 'builtin';
  if (dragging) return 'base';
  if (sitting) return has('sit') ? 'sit' : 'base';
  if (moving) return has('walk') ? 'walk' : 'base';
  if (blinkOn && has('blink')) return 'blink';
  if (has('idle')) return 'idle';
  return 'base';
}

function showPetLayer(action) {
  if (action === activePetAction) return;
  activePetAction = action;
  const custom = action !== 'builtin';
  // У SVG нет свойства hidden: присваивание создаёт поле, а атрибут не ставит,
  // и встроенный питомец остаётся виден под картинкой своего питомца.
  if (petBuiltin) petBuiltin.toggleAttribute('hidden', custom);
  for (const key of Object.keys(PET_IMG)) {
    const img = PET_IMG[key];
    if (!img) continue;
    img.hidden = !(custom && key === action);
  }
  petEl.classList.toggle('is-idle', custom && (action === 'idle' || action === 'blink'));
}

function refreshPetSprite() {
  showPetLayer(desiredPetAction());
}

function clearBlinkLoops() {
  if (blinkTick) {
    clearInterval(blinkTick);
    blinkTick = null;
  }
  if (blinkOffTimer) {
    clearTimeout(blinkOffTimer);
    blinkOffTimer = null;
  }
  blinkOn = false;
}

function applyPetSkin() {
  clearBlinkLoops();
  activePetAction = '';
  const slots = currentSlots || {};
  const has = (key) => typeof slots[key] === 'string' && slots[key].length > 0;
  const custom = !!(currentPet && currentPet.custom && has('base'));

  if (petGradTop && petGradBottom && currentPet) {
    if (typeof currentPet.colorTop === 'string') petGradTop.setAttribute('stop-color', currentPet.colorTop);
    if (typeof currentPet.colorBottom === 'string') petGradBottom.setAttribute('stop-color', currentPet.colorBottom);
  }

  for (const key of Object.keys(PET_IMG)) {
    const img = PET_IMG[key];
    if (!img) continue;
    const url = custom && has(key) ? slots[key] : '';
    if (url) {
      if (img.dataset.src !== url) {
        img.dataset.src = url;
        img.src = url;
      }
    } else {
      img.removeAttribute('src');
      delete img.dataset.src;
    }
    img.hidden = true;
  }

  petEl.classList.toggle('custom-pet', custom);
  for (const name of ['idle', 'blink', 'walk', 'sit']) {
    petEl.classList.toggle('has-' + name, custom && has(name));
  }
  if (petBuiltin) {
    petBuiltin.toggleAttribute('hidden', custom);
    if (currentPet && currentPet.name) {
      petBuiltin.setAttribute('aria-label', I18N.petValue(currentPet, 'name') || t('Питомец'));
    }
  }

  if (custom && has('blink')) {
    blinkTick = setInterval(() => {
      if (!custom || moving || sitting || dragging || !has('blink')) return;
      blinkOn = true;
      refreshPetSprite();
      if (blinkOffTimer) clearTimeout(blinkOffTimer);
      blinkOffTimer = setTimeout(() => {
        blinkOffTimer = null;
        blinkOn = false;
        refreshPetSprite();
      }, 650);
    }, 5000);
  }
  refreshPetSprite();
}

// Номер последней загрузки: если данные поменялись ещё раз, пока читались
// картинки, старый ответ не должен перетереть новый питомец и его ассеты.
let petLoadSeq = 0;

async function loadCurrentPet() {
  const seq = ++petLoadSeq;
  const pets = data && Array.isArray(data.pets) ? data.pets : [];
  const pet = pets.find((item) => item && item.current) || pets[0] || null;
  let slots = {};
  if (pet && pet.custom && window.keeper && typeof window.keeper.petLoadAssets === 'function') {
    try {
      const result = await window.keeper.petLoadAssets(pet.id);
      if (result && result.ok && result.slots) slots = result.slots;
    } catch (err) {
      slots = {};
    }
  }
  if (seq !== petLoadSeq) return;
  currentPet = pet;
  currentSlots = slots || {};
  applyPetSkin();
}

async function loadData() {
  if (!window.keeper) return;
  data = await window.keeper.load();
  if (data && data.language) I18N.setLanguage(data.language);
  applyTheme();
  await loadCurrentPet();
}

function renderBubble() {
  bubbleList.innerHTML = '';

  const messages = data && Array.isArray(data.messages) ? data.messages : [];
  if (messages.length) {
    for (const message of messages.slice(-SHOWN_MESSAGES)) {
      const from = message.from === 'pet' ? 'pet' : 'user';
      const row = el('div', 'bubble-msg bubble-msg-' + from,
        I18N.messageText(message.text));
      if (message.time) row.append(el('span', 'bubble-msg-time', message.time));
      bubbleList.append(row);
    }
  } else {
    bubbleList.append(el('div', 'bubble-empty', t('Пока пусто. Напишите первым.')));
  }

  if (waitingReply) {
    bubbleList.append(el('div', 'bubble-typing', t('{name} печатает…', {
      name: petDisplayName()
    })));
  }

  if (bubbleNotice && !waitingReply) {
    bubbleNote.textContent = bubbleNotice;
    bubbleNote.classList.toggle('is-error', bubbleNoticeError);
    bubbleNote.hidden = false;
  } else {
    bubbleNote.hidden = true;
    bubbleNote.classList.remove('is-error');
  }

  bubbleList.scrollTop = bubbleList.scrollHeight;
  layoutBubble();
}

function renderBubbleName() {
  const name = petDisplayName();
  bubbleName.textContent = data && data.pet && typeof data.pet.day === 'number'
    ? t('{name} · день {day}', { name: name, day: data.pet.day })
    : name;
}

function showError(message) {
  bubbleError.textContent = t('Не записалось: {error}. Текст остался в поле.', {
    error: message
  });
  // Полный текст — во всплывающей подсказке: в пузыре он обрезан до двух строк,
  // иначе длинная ошибка выталкивает крестик за пределы окна.
  bubbleError.title = bubbleError.textContent;
  bubbleError.hidden = false;
  layoutBubble();
}

// Обновить статичные подписи и заголовок пузыря на текущем языке.
function applyLanguage() {
  I18N.applyI18n(document);
  if (currentPet) {
    if (currentPet.name) {
      petBuiltin.setAttribute('aria-label', I18N.petValue(currentPet, 'name') || t('Питомец'));
    }
  }
  renderBubbleName();
  if (bubbleOpen) renderBubble();
}

async function openBubble() {
  bubbleOpen = true;
  bubble.hidden = false;
  bubbleError.hidden = true;
  setSitting(false);
  clearTimeout(sitTimer);
  stopLocalWalk(true);
  window.keeper.petBubble(true);

  await loadData();
  renderBubbleName();
  renderBubble();
  updateHit();
  input.focus();
}

function closeBubble() {
  if (!bubbleOpen) return;
  bubbleOpen = false;
  bubble.hidden = true;
  bubbleError.hidden = true;

  // Курсор мог уйти, пока пузырь был открыт: смотрим, где он сейчас.
  // Если забыть это, окно остаётся принимать клики по всей площади.
  pointerInside = lastX >= 0 && insidePet(lastX, lastY);
  window.keeper.petBubble(false);
  window.keeper.petPointer(pointerInside);
  touch();
  updateHit();
}

// Сообщение дописывает главный процесс: так два быстрых сообщения не затрут
// друг друга, а устаревшая копия данных из окна не перезапишет чужие правки.
async function sendMessage() {
  if (sending) return; // второе нажатие, пока первое ещё пишется

  const text = input.value.trim();
  if (!text) return;

  const now = new Date();
  const time = String(now.getHours()).padStart(2, '0') + ':' +
               String(now.getMinutes()).padStart(2, '0');

  sending = true;
  sendButton.disabled = true;
  bubbleError.hidden = true;

  try {
    const answer = await window.keeper.sendMessage({ text: text, time: time });
    if (!answer || !answer.ok) {
      // Текст не очищаем: человек не должен набирать его заново.
      showError(answer && answer.error ? answer.error : t('неизвестная ошибка'));
      return;
    }

    // Пока сообщение шло, человек мог начать печатать следующее — его не стираем.
    if (input.value.trim() === text) input.value = '';

    waitingReply = answer.replyPending === true;
    bubbleNotice = answer.notice || '';
    bubbleNoticeError = false;

    await loadData();
    renderBubbleName();
    renderBubble();
  } catch (err) {
    showError(err && err.message ? err.message : String(err));
  } finally {
    sending = false;
    sendButton.disabled = false;
    input.focus();
  }
}

// Состояние очереди нейросети из главного процесса: пока идёт ответ —
// «печатает…», ошибка показывается под историей, а не вместо ответа.
function handleAiState(state) {
  if (!state) return;
  waitingReply = state.pending === true;
  if (waitingReply) {
    bubbleNotice = '';
    bubbleNoticeError = false;
  } else if (state.error) {
    bubbleNotice = state.error;
    bubbleNoticeError = true;
  } else {
    bubbleNotice = '';
    bubbleNoticeError = false;
  }
  if (bubbleOpen) renderBubble();
}

/* ===== мышь ===== */

// Сказать главному процессу, принимать ли мышь этому окну. Подложка занимает
// весь монитор, поэтому принимать мышь можно только пока курсор над питомцем
// или пузырём (либо идёт нажатие/перетаскивание). force — сообщить состояние,
// даже если локально оно не менялось (после сброса состояний главным).
function updateHit(force) {
  const overPet = lastX >= 0 && insidePet(lastX, lastY);
  const overBubble = insideBubble(lastX, lastY);
  const need = overPet || overBubble || pressing || dragging;
  if (!force && need === hitNeed) return;
  hitNeed = need;
  if (window.keeper) window.keeper.petHit(need);
}

document.addEventListener('mousemove', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  lastX = event.clientX;
  lastY = event.clientY;

  if (!bubbleOpen) {
    const inside = insidePet(lastX, lastY);
    if (inside !== pointerInside) {
      pointerInside = inside;
      if (window.keeper) window.keeper.petPointer(inside);
      if (inside) touch();
    }
  }
  updateHit();
});

document.addEventListener('mouseleave', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  lastX = -1;
  lastY = -1;
  if (!bubbleOpen && pointerInside) {
    pointerInside = false;
    if (window.keeper) window.keeper.petPointer(false);
  }
  updateHit();
});

// То же, что mousemove, но по координатам курсора, которые присылает главный
// процесс: питомец может сам подойти под неподвижный курсор или переехать на
// другую подложку после броска, а события мыши при этом не приходят.
function syncMouseAt(phys) {
  if (!display || !phys || !Number.isFinite(phys.x) || !Number.isFinite(phys.y)) return;
  const force = phys.force === true;
  const scale = display.scale || 1;
  const x = (phys.x - display.work.x) / scale;
  const y = (phys.y - display.work.y) / scale;
  const insideWin = x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
  lastX = insideWin ? x : -1;
  lastY = insideWin ? y : -1;

  if (!bubbleOpen) {
    const inside = insideWin && insidePet(lastX, lastY);
    // Сначала точная позиция шага, потом «под курсором»: главный примет
    // позицию по текущему токену, а затем остановит шаг новым токеном.
    if (inside && walk) stopLocalWalk(true);
    if (force || inside !== pointerInside) {
      pointerInside = inside;
      if (window.keeper) window.keeper.petPointer(inside);
      if (inside) touch();
    }
  }
  updateHit(force);
}

petEl.addEventListener('click', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  if (event.target.closest('.bubble')) return;
  // После перетаскивания клик — это просто отпущенная мышь, пузырь не нужен.
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  if (bubbleOpen) {
    closeBubble();
    return;
  }
  openBubble();
});

/* ===== перетаскивание ===== */

function startDrag() {
  dragging = true;
  stopLocalWalk(false);
  setSitting(false);
  clearTimeout(sitTimer);
  petEl.classList.add('is-dragging');
  refreshPetSprite();
  updateHit();
  // Сначала сообщаем главному процессу, что тащим, и точку, где питомец
  // сейчас виден: во время шага главный мог ещё не получить свежую позицию.
  if (window.keeper) window.keeper.petDragStart(pressX, pressY, curPhysX, curPhysY);
  // Взяли питомца на руки — пузырь закрываем: он привязан к месту питомца,
  // а таскают его обычно в другое.
  if (bubbleOpen) closeBubble();
}

function endPress(screenX, screenY) {
  if (!pressing) return;
  pressing = false;
  pressPointer = null;
  if (!dragging) {
    updateHit();
    return;
  }

  dragging = false;
  petEl.classList.remove('is-dragging');
  refreshPetSprite();
  suppressClick = true; // click придёт сразу после pointerup
  // Координаты отпускания нужны главному, чтобы разослать подложкам, где
  // теперь курсор: после рывка на другой монитор перетаскивали одну подложку,
  // а мышь над питомцем должна принимать уже другая.
  if (window.keeper) window.keeper.petDragEnd(screenX, screenY);
  touch();
}

// Главный процесс отменил перетаскивание (например, пропал монитор):
// отпускаем захват и заново сверяем, нужна ли этому окну мышь.
function cancelLocalDrag() {
  pressing = false;
  pressPointer = null;
  if (dragging) {
    dragging = false;
    petEl.classList.remove('is-dragging');
    refreshPetSprite();
    suppressClick = true;
  }
  updateHit(true);
}

// Захват указателя: пока кнопка нажата, движения мыши приходят этой подложке,
// даже если курсор ушёл на соседний монитор.
petEl.addEventListener('pointerdown', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  if (event.button !== 0) return;
  // Второй палец или повторное нажатие во время перетаскивания не должны
  // сбивать состояние: главный процесс всё ещё ведёт первое перетаскивание.
  if (event.isPrimary === false) return;
  if (pressing || dragging) return;
  const target = event.target;
  if (target && target.closest && target.closest('.bubble')) return;
  pressing = true;
  dragging = false;
  suppressClick = false;
  pressX = event.screenX;
  pressY = event.screenY;
  pressPointer = event.pointerId;
  try {
    petEl.setPointerCapture(event.pointerId);
  } catch (ignored) {
    // Синтетическое событие в проверках без настоящего указателя — не беда:
    // движения всё равно придут на элемент, пока курсор над окном.
  }
  touch();
  updateHit();
});

petEl.addEventListener('pointermove', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  if (!pressing) return;
  if (pressPointer !== null && event.pointerId !== pressPointer) return;

  const dx = event.screenX - pressX;
  const dy = event.screenY - pressY;
  if (!dragging) {
    if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
    startDrag();
  }
  if (window.keeper) window.keeper.petDragMove(event.screenX, event.screenY);
});

petEl.addEventListener('pointerup', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  if (pressPointer !== null && event.pointerId !== pressPointer) return;
  endPress(event.screenX, event.screenY);
});
petEl.addEventListener('pointercancel', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  endPress();
});
petEl.addEventListener('lostpointercapture', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  endPress();
});

// Клик мимо пузыря закрывает его. Клик по самому питомцу закрывает пузырь в
// обработчике click: если закрыть его здесь, на mousedown, то следующий click
// по питомцу откроет пузырь заново.
document.addEventListener('mousedown', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  if (!bubbleOpen) return;
  if (event.target.closest('.pet')) return;
  closeBubble();
});

document.addEventListener('keydown', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  if (event.key === 'Escape') closeBubble();
});

document.getElementById('bubble-close').addEventListener('click', closeBubble);

form.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage();
});

document.getElementById('bubble-open').addEventListener('click', () => {
  closeBubble();
  if (window.keeper) window.keeper.openMain();
});

/* ===== запуск ===== */

async function boot() {
  if (window.keeper) {
    const hello = await window.keeper.petHello();
    if (hello && hello.info) {
      display = hello.info;
      sizePhys = hello.sizePhys;
      placePet(hello.physX, hello.physY, hello.sizePhys);
    }
    if (pendingLayout) {
      const layout = pendingLayout;
      pendingLayout = null;
      placePet(layout.physX, layout.physY, layout.sizePhys);
    }

    window.keeper.onLayout(applyLayout);
    window.keeper.onMouseAt(syncMouseAt);
    window.keeper.onConfig((info) => {
      if (!info) return;
      display = info;
      placePet(curPhysX, curPhysY, sizePhys);
    });
    window.keeper.onWalk((command) => {
      if (command) startLocalWalk(command);
    });
    window.keeper.onWalkStop((command) => {
      stopLocalWalk(true, command && command.token);
    });
    if (window.keeper.onCancelDrag) window.keeper.onCancelDrag(cancelLocalDrag);

    await loadData();
    renderBubbleName();

    // Главное окно сохранило что-то своё — перечитываем, чтобы не разойтись.
    window.keeper.onDataChanged(async () => {
      await loadData();
      renderBubbleName();
      // Настройки нейросети могли поменять — старое «нужен ключ» больше не актуально.
      if (!waitingReply && bubbleNotice) {
        bubbleNotice = '';
        bubbleNoticeError = false;
      }
      if (bubbleOpen) renderBubble();
    });
    window.keeper.onAiState((state) => handleAiState(state));
    if (window.keeper.onLanguageChanged) {
      window.keeper.onLanguageChanged((language) => {
        I18N.setLanguage(language);
        applyLanguage();
      });
    }
  }

  applyLanguage();
  touch();
}

boot();
