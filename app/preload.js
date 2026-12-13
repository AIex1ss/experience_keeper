// Мост между окнами и системой.
// Окна не имеют прямого доступа к диску: всё, что им разрешено, перечислено здесь.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('keeper', {
  version: '0.6.0',
  stage: 'капсула',

  // Прочитать сохранённые данные. null — данных ещё нет, это первый запуск.
  load: () => ipcRenderer.invoke('store:load'),

  // Записать данные целиком. Возвращает true, если запись удалась.
  save: (data) => ipcRenderer.invoke('store:save', data),

  // Путь к файлу данных — чтобы показать его в интерфейсе.
  dataPath: () => ipcRenderer.invoke('store:path'),

  // Собрать капсулу и сохранить её туда, куда укажет человек.
  exportCapsule: (data) => ipcRenderer.invoke('capsule:export', data)
});
