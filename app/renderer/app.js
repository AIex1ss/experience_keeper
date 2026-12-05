// Переключение экранов в боковом меню.
// Пока вся логика здесь: нажали пункт — показали нужный экран.

const items = document.querySelectorAll('.nav-item');

for (const item of items) {
  item.addEventListener('click', () => {
    const name = item.dataset.screen;

    for (const other of items) other.classList.remove('active');
    item.classList.add('active');

    for (const screen of document.querySelectorAll('.screen')) {
      screen.classList.remove('active');
    }
    document.getElementById('screen-' + name).classList.add('active');
  });
}

// Подпись внизу: версия из preload.js — проверка, что мост между окном и main работает.
if (window.keeper) {
  console.log('KEEPER: версия ' + window.keeper.version + ', этап: ' + window.keeper.stage);
}
