// Мост между окнами и системой.
// Окна не имеют прямого доступа к диску: всё, что им разрешено, перечислено здесь.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('keeper', {
  version: '0.7.1',
  stage: 'питомец на столе',

  // Проверка --pet-test шлёт события мыши сама; настоящую мышь окно питомца
  // в этом режиме не слушает, иначе курсор на рабочем столе сбивает проверку.
  petTest: process.argv.includes('--pet-test'),

  // Прочитать сохранённые данные. null — данных ещё нет, это первый запуск.
  load: () => ipcRenderer.invoke('store:load'),

  // Записать данные целиком. Возвращает true, если запись удалась.
  save: (data) => ipcRenderer.invoke('store:save', data),

  // Путь к файлу данных — чтобы показать его в интерфейсе.
  dataPath: () => ipcRenderer.invoke('store:path'),

  // Собрать капсулу и сохранить её туда, куда укажет человек.
  exportCapsule: (data) => ipcRenderer.invoke('capsule:export', data),

  // Дописать сообщение пользователя в историю (из пузыря питомца).
  // Ответ: { ok: true } или { ok: false, error: '...' }.
  appendMessage: (message) => ipcRenderer.invoke('chat:append', message),

  // Питомец на столе: мышь над ним, пузырь открыт, «открыть полностью».
  petPointer: (inside) => ipcRenderer.send('pet:pointer', inside),
  petBubble: (open) => ipcRenderer.send('pet:bubble', open),
  openMain: () => ipcRenderer.send('pet:open-main'),

  // Перетаскивание питомца мышью: окно едет за курсором. Передаём экранные
  // координаты события: главный процесс переводит их в физические пиксели,
  // чтобы питомец одинаково шёл за мышью на мониторах с разным масштабом.
  petDragStart: (screenX, screenY) => ipcRenderer.send('pet:drag-start', { screenX: screenX, screenY: screenY }),
  petDragMove: (screenX, screenY) => ipcRenderer.send('pet:drag-move', { screenX: screenX, screenY: screenY }),
  petDragEnd: () => ipcRenderer.send('pet:drag-end'),

  // Где питомец стоит внутри окна: у краёв экрана он сдвигается, а окно
  // остаётся на месте. Окну это нужно для пузыря чата.
  petLayout: () => ipcRenderer.invoke('pet:layout-get'),
  onLayout: (callback) => ipcRenderer.on('pet:layout', (_event, layout) => callback(layout)),

  // Питомец пошёл или остановился — для анимации шага и посадки.
  onMoving: (callback) => ipcRenderer.on('pet:moving', (_event, moving) => callback(moving)),

  // Другое окно изменило данные: перечитать файл, чтобы не перезаписать.
  onDataChanged: (callback) => ipcRenderer.on('data:changed', () => callback()),

  // Главное окно просят открыть нужный экран.
  onGoto: (callback) => ipcRenderer.on('goto', (_event, screen) => callback(screen))
});
