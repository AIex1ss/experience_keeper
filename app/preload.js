// Мост между окнами и системой.
// Окна не имеют прямого доступа к диску: всё, что им разрешено, перечислено здесь.

const { contextBridge, ipcRenderer } = require('electron');

// Тему и язык главного окна главный процесс передаёт при создании, чтобы не
// мигало светлым фоном и русскими подписями до загрузки data.json.
const themeArg = process.argv.find((arg) => arg.startsWith('--keeper-theme='));
const initialTheme = themeArg && themeArg.slice('--keeper-theme='.length) === 'dark'
  ? 'dark'
  : 'light';
const langArg = process.argv.find((arg) => arg.startsWith('--keeper-lang='));
const initialLanguage = langArg ? langArg.slice('--keeper-lang='.length) : 'ru';

contextBridge.exposeInMainWorld('keeper', {
  version: '0.8.0',
  stage: 'питомец на столе',
  initialTheme: initialTheme,
  initialLanguage: initialLanguage,

  // Проверка --pet-test шлёт события мыши сама; настоящую мышь окно питомца
  // в этом режиме не слушает, иначе курсор на рабочем столе сбивает проверку.
  petTest: process.argv.includes('--pet-test'),

  // Прочитать сохранённые данные. null — данных ещё нет, это первый запуск.
  load: () => ipcRenderer.invoke('store:load'),

  // Записать данные целиком. Возвращает true, если запись удалась.
  save: (data) => ipcRenderer.invoke('store:save', data),

  // Путь к файлу данных — чтобы показать его в интерфейсе.
  dataPath: () => ipcRenderer.invoke('store:path'),

  // Свои питомцы: выбор картинок для действий, набор из папки, запись,
  // чтение для отрисовки в обоих окнах и удаление файлов.
  petPickAsset: (slot) => ipcRenderer.invoke('pet:pick-asset', slot),
  petPickSet: () => ipcRenderer.invoke('pet:pick-set'),
  petSaveAssets: (id, slots) => ipcRenderer.invoke('pet:save-assets', { id: id, slots: slots }),
  petLoadAssets: (id) => ipcRenderer.invoke('pet:load-assets', id),
  petDeleteAssets: (id) => ipcRenderer.invoke('pet:delete-assets', id),

  // Собрать капсулу и сохранить её туда, куда укажет человек.
  exportCapsule: (data) => ipcRenderer.invoke('capsule:export', data),

  // Дописать сообщение пользователя в историю. Главный процесс сам решает,
  // можно ли спросить нейросеть, и отвечает { ok, replyPending, notice }.
  sendMessage: (message) => ipcRenderer.invoke('chat:send', message),

  // Нейросеть: ключ хранится только в главном процессе, окна его не видят.
  // aiSetKey/aiClearKey/aiStatus/aiTest возвращают { ok, ... }.
  aiSetKey: (key) => ipcRenderer.invoke('ai:set-key', key),
  aiClearKey: () => ipcRenderer.invoke('ai:clear-key'),
  aiStatus: () => ipcRenderer.invoke('ai:status'),
  aiTest: (config, key) => ipcRenderer.invoke('ai:test', { config: config, key: key }),
  onAiState: (callback) => ipcRenderer.on('ai:state', (_event, state) => callback(state)),

  // Голосовой ввод: окно шлёт PCM 16 кГц в base64, главный процесс
  // распознаёт речь локально и возвращает { ok, text } или { ok:false, error }.
  transcribeVoice: (pcm16Base64, sampleRate) =>
    ipcRenderer.invoke('voice:transcribe', { pcm16Base64: pcm16Base64, sampleRate: sampleRate }),

  // Питомец на столе: мышь над ним, курсор над питомцем/пузырём (нужно ли
  // принимать мышь этому окну), пузырь открыт, «открыть полностью».
  petPointer: (inside) => ipcRenderer.send('pet:pointer', inside),
  petHit: (need) => ipcRenderer.send('pet:hit', need),
  petBubble: (open) => ipcRenderer.send('pet:bubble', open),
  openMain: () => ipcRenderer.send('pet:open-main'),

  // Подложка при запуске: какому монитору она принадлежит и где питомец.
  petHello: () => ipcRenderer.invoke('pet:hello'),
  // Главный процесс сообщает физическое положение питомца; каждая подложка
  // сама переводит его в свои CSS-пиксели и решает, виден ли питомец у неё.
  onLayout: (callback) => ipcRenderer.on('pet:layout', (_event, layout) => callback(layout)),
  // Где сейчас курсор (физические пиксели): подложка сама проверяет, над ней ли
  // он и над питомцем/пузырём ли, чтобы не залипали приём кликов и остановка.
  onMouseAt: (callback) => ipcRenderer.on('pet:mouse-at', (_event, point) => callback(point)),
  // Данные монитора изменились (смена масштаба/рабочего стола).
  onConfig: (callback) => ipcRenderer.on('pet:config', (_event, info) => callback(info)),
  // Старт/остановка ходьбы: шаг ведёт подложка через requestAnimationFrame.
  onWalk: (callback) => ipcRenderer.on('pet:walk', (_event, command) => callback(command)),
  onWalkStop: (callback) => ipcRenderer.on('pet:walk-stop', (_event, command) => callback(command)),
  onCancelDrag: (callback) => ipcRenderer.on('pet:cancel-drag', () => callback()),
  petPos: (point) => ipcRenderer.send('pet:pos', point),
  petWalkEnd: (point) => ipcRenderer.send('pet:walk-end', point),
  // Живой показ размера питомца, пока двигают ползунок в настройках.
  petPreviewSize: (percent) => ipcRenderer.send('pet:set-size', percent),

  // Перетаскивание питомца мышью: подложки стоят на месте, поэтому передаём
  // экранные координаты события (главный процесс переводит их в физические
  // пиксели той подложки, из которой начали тащить) и точную позицию питомца.
  petDragStart: (screenX, screenY, petX, petY) => ipcRenderer.send('pet:drag-start', {
    screenX: screenX, screenY: screenY, petX: petX, petY: petY
  }),
  petDragMove: (screenX, screenY) => ipcRenderer.send('pet:drag-move', { screenX: screenX, screenY: screenY }),
  petDragEnd: (screenX, screenY) => ipcRenderer.send('pet:drag-end', {
    screenX: screenX, screenY: screenY
  }),

  // Другое окно изменило данные: перечитать файл, чтобы не перезаписать.
  onDataChanged: (callback) => ipcRenderer.on('data:changed', () => callback()),

  // Главное окно просят открыть нужный экран.
  onGoto: (callback) => ipcRenderer.on('goto', (_event, screen) => callback(screen)),

  // Язык интерфейса сменили в другом окне (основное окно → подложки питомца).
  onLanguageChanged: (callback) => ipcRenderer.on('i18n:changed', (_event, language) => callback(language))
});
