// Зашифрованное хранилище ключа нейросети.
// Ключ шифрует Windows (DPAPI) через safeStorage Electron: на диск попадает
// только шифр. Открытый ключ не пишется в файл данных и не отдаётся окнам —
// его читает только главный процесс.

const fs = require('fs');
const path = require('path');

function createSecretStore(filePath, safeStorage) {
  async function available() {
    try {
      if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
        return await safeStorage.isAsyncEncryptionAvailable();
      }
      return safeStorage.isEncryptionAvailable();
    } catch (err) {
      return false;
    }
  }

  function exists() {
    return fs.existsSync(filePath);
  }

  async function save(value) {
    if (!(await available())) {
      const err = new Error('Шифрование Windows недоступно');
      err.code = 'NO_ENCRYPTION';
      throw err;
    }
    if (typeof value !== 'string' || !value) {
      const err = new Error('Пустой ключ');
      err.code = 'EMPTY_KEY';
      throw err;
    }

    const encrypted = typeof safeStorage.encryptStringAsync === 'function'
      ? await safeStorage.encryptStringAsync(value)
      : safeStorage.encryptString(value);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + '.tmp';
    try {
      fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch (ignored) { /* временного могло не быть */ }
      throw err;
    }
  }

  // Вернуть ключ или null, если его нет. Не расшифровался — это ошибка:
  // молча считать ключ отсутствующим нельзя, иначе непонятно, что чинить.
  async function load() {
    let bytes;
    try {
      bytes = fs.readFileSync(filePath);
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
    if (!(await available())) {
      const err = new Error('Шифрование Windows недоступно');
      err.code = 'NO_ENCRYPTION';
      throw err;
    }
    try {
      let value;
      if (typeof safeStorage.decryptStringAsync === 'function') {
        const decrypted = await safeStorage.decryptStringAsync(bytes);
        value = typeof decrypted === 'string' ? decrypted : decrypted && decrypted.result;
      } else {
        value = safeStorage.decryptString(bytes);
      }
      return typeof value === 'string' && value ? value : null;
    } catch (err) {
      const bad = new Error('Сохранённый ключ не удалось расшифровать');
      bad.code = 'DECRYPT_FAILED';
      throw bad;
    }
  }

  function clear() {
    try {
      fs.unlinkSync(filePath);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    try {
      fs.unlinkSync(filePath + '.tmp');
    } catch (ignored) { /* временного могло не быть */ }
  }

  return { available, exists, save, load, clear, file: () => filePath };
}

module.exports = { createSecretStore };
