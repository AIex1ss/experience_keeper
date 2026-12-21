// Питомец на столе: клик по нему открывает пузырь мини-чата, перетаскивание
// мышью двигает его по экрану, во время ходьбы он шагает, а если долго
// стоит — садится.
//
// Окном, шагами, перетаскиванием и местом питомца внутри окна управляет
// главный процесс: он присылает 'pet:moving' и 'pet:layout'. Здесь — вид,
// пузырь и захват мыши.
//
// Мышь: пока курсор не над питомцем, окно прозрачно для кликов. Как только
// курсор над ним, говорим главному процессу «принимай мышь» — иначе по
// питомцу не щёлкнуть.

const petEl = document.getElementById('pet');
const bubble = document.getElementById('bubble');
const bubbleName = document.getElementById('bubble-name');
const bubbleList = document.getElementById('bubble-list');
const bubbleNote = document.getElementById('bubble-note');
const bubbleError = document.getElementById('bubble-error');
const input = document.getElementById('bubble-input');
const form = document.getElementById('bubble-form');
const sendButton = document.getElementById('bubble-send');

// Сколько стоим, прежде чем сесть, и сколько сообщений показывать в пузыре.
const SIT_AFTER_MS = 6000;
const SHOWN_MESSAGES = 4;

let data = null;
let bubbleOpen = false;
let pointerInside = false;
let moving = false;
let sending = false;
let sitTimer = null;
let noteShown = false;
// Последнее известное положение курсора в окне. Нужно, чтобы после закрытия
// пузыря знать, где курсор на самом деле, а не где он был при открытии.
let lastX = -1;
let lastY = -1;

// В проверке --pet-test события мыши шлёт сам тест; настоящую мышь на
// рабочем столе не слушаем, иначе курсор над окном сбивает его состояние.
const TEST_MOUSE = !!(window.keeper && window.keeper.petTest);

// Перетаскивание: нажали на питомца, сдвинули дальше порога — окно поехало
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
  petEl.classList.toggle('is-sitting', on);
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
  return !!(node && node.closest && node.closest('.pet'));
}

/* ===== данные и пузырь ===== */

// Питомец стоит внутри окна-колонны (на всю высоту рабочего стола) и у краёв
// экрана сдвигается внутри него. Здесь — переставляем питомца и пузырь по
// присланным координатам.
function applyLayout(layout) {
  if (!layout) return;
  petEl.style.left = Math.round(layout.left) + 'px';
  petEl.style.top = Math.round(layout.top) + 'px';
  petEl.style.right = 'auto';
  petEl.style.bottom = 'auto';
  layoutBubble();
}

// Пузырь встаёт над питомцем, если сверху места не меньше, иначе под ним.
// По горизонтали прижимается к правому краю питомца, но не вылезает из окна.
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

async function loadData() {
  if (!window.keeper) return;
  data = await window.keeper.load();
}

function renderBubble() {
  bubbleList.innerHTML = '';

  const messages = data && Array.isArray(data.messages) ? data.messages : [];
  if (!messages.length) {
    bubbleList.append(el('div', 'bubble-empty', 'Пока пусто. Напишите первым.'));
    layoutBubble();
    return;
  }

  for (const message of messages.slice(-SHOWN_MESSAGES)) {
    const row = el('div', 'bubble-msg', message.text);
    if (message.time) row.append(el('span', 'bubble-msg-time', message.time));
    bubbleList.append(row);
  }

  bubbleList.scrollTop = bubbleList.scrollHeight;
  layoutBubble();
}

function renderBubbleName() {
  if (!data || !data.pet) {
    bubbleName.textContent = 'Питомец';
    return;
  }
  const day = typeof data.pet.day === 'number' ? ' · день ' + data.pet.day : '';
  bubbleName.textContent = data.pet.name + day;
}

function showError(message) {
  bubbleError.textContent = 'Не записалось: ' + message + '. Текст остался в поле.';
  // Полный текст — во всплывающей подсказке: в пузыре он обрезан до двух строк,
  // иначе длинная ошибка выталкивает крестик за пределы окна.
  bubbleError.title = bubbleError.textContent;
  bubbleError.hidden = false;
  layoutBubble();
}

async function openBubble() {
  bubbleOpen = true;
  bubble.hidden = false;
  bubbleError.hidden = true;
  setSitting(false);
  clearTimeout(sitTimer);
  window.keeper.petBubble(true);

  await loadData();
  renderBubbleName();
  renderBubble();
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
    const answer = await window.keeper.appendMessage({ text: text, time: time });
    if (!answer || !answer.ok) {
      // Текст не очищаем: человек не должен набирать его заново.
      showError(answer && answer.error ? answer.error : 'неизвестная ошибка');
      return;
    }

    // Пока сообщение шло, человек мог начать печатать следующее — его не стираем.
    if (input.value.trim() === text) input.value = '';

    await loadData();
    renderBubbleName();
    renderBubble();
    if (!noteShown) {
      noteShown = true;
      bubbleNote.hidden = false;
    }
    layoutBubble();
  } catch (err) {
    showError(err && err.message ? err.message : String(err));
  } finally {
    sending = false;
    sendButton.disabled = false;
    input.focus();
  }
}

/* ===== мышь ===== */

document.addEventListener('mousemove', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  lastX = event.clientX;
  lastY = event.clientY;
  if (bubbleOpen) return; // пузырь открыт — окно и так принимает мышь

  const inside = insidePet(lastX, lastY);
  if (inside === pointerInside) return;

  pointerInside = inside;
  if (window.keeper) window.keeper.petPointer(inside);
  if (inside) touch();
});

document.addEventListener('mouseleave', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  lastX = -1;
  lastY = -1;
  if (bubbleOpen || !pointerInside) return;
  pointerInside = false;
  if (window.keeper) window.keeper.petPointer(false);
});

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
  setSitting(false);
  clearTimeout(sitTimer);
  petEl.classList.add('is-dragging');
  // Сначала сообщаем главному процессу, что тащим: иначе petPointer(false)
  // из closeBubble выключит приём мыши посреди перетаскивания.
  if (window.keeper) window.keeper.petDragStart(pressX, pressY);
  // Взяли питомца на руки — пузырь закрываем: он привязан к месту питомца,
  // а таскают его обычно в другое.
  if (bubbleOpen) closeBubble();
}

function endPress() {
  if (!pressing) return;
  pressing = false;
  pressPointer = null;
  if (!dragging) return;

  dragging = false;
  petEl.classList.remove('is-dragging');
  suppressClick = true; // click придёт сразу после pointerup
  if (window.keeper) window.keeper.petDragEnd();
  touch();
}

// Захват указателя: пока кнопка нажата, движения мыши приходят питомцу,
// даже если курсор обогнал окно или упёрся в край экрана.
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
  endPress();
});
petEl.addEventListener('pointercancel', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  endPress();
});
petEl.addEventListener('lostpointercapture', (event) => {
  if (TEST_MOUSE && event.isTrusted) return;
  endPress();
});

// Клик мимо пузыря закрывает его: окно в этот момент принимает мышь целиком.
// Клик по самому питомцу закрывает пузырь в обработчике click: если закрыть
// его здесь, на mousedown, то следующий click по питомцу откроет пузырь заново.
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
    window.keeper.onLayout(applyLayout);
    applyLayout(await window.keeper.petLayout());

    await loadData();
    renderBubbleName();

    window.keeper.onMoving((value) => {
      moving = !!value;
      petEl.classList.toggle('is-walking', moving);
      if (moving) {
        setSitting(false);
        clearTimeout(sitTimer);
      } else {
        touch();
      }
    });

    // Главное окно сохранило что-то своё — перечитываем, чтобы не разойтись.
    window.keeper.onDataChanged(async () => {
      await loadData();
      renderBubbleName();
      if (bubbleOpen) renderBubble();
    });
  }

  touch();
}

boot();
