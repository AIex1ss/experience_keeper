// Хранилище: один файл JSON на диске.
// Читаем при запуске, пишем при каждом изменении. Запись атомарная:
// сначала во временный файл, потом переименование — иначе сбой посреди
// записи оставит обрезанный JSON и все данные пропадут.

const fs = require('fs');
const path = require('path');

function createStore(filePath) {
  // Чтение. Файла нет — это первый запуск, возвращаем null.
  function load() {
    let text;
    try {
      text = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }

    try {
      return JSON.parse(text);
    } catch (err) {
      // Файл битый: откладываем в сторону, чтобы не потерять, и стартуем с чистого.
      const broken = filePath + '.broken';
      fs.renameSync(filePath, broken);
      console.log('STORE: файл повреждён, отложен в ' + broken);
      return null;
    }
  }

  function save(data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  return { load, save, file: () => filePath };
}

module.exports = { createStore };
