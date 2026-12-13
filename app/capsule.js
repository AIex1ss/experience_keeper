// Капсула опыта: сборка zip из данных приложения.
//
// Состав архива:
//   manifest.json — паспорт: версия, когда собрано, владелец, что внутри;
//   <key>.jsonl  — по строке на запись, только разделы, где есть записи;
//   digest.md    — выжимка обычным текстом, чтобы вставить в любой чат.
//
// В капсулу идут только записи с галочкой «делиться» и только из включённых
// разделов: галочка — это разрешение владельца, а не украшение.
// Ничего не шифруется: капсула — обычный zip, человек может её открыть.

const JSZip = require('jszip');

const FORMAT = 'experience-keeper-capsule';
const SCHEMA_VERSION = 1;

const MONTHS = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

function dateText(iso) {
  const d = new Date(iso);
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
}

// Какой раздел записей берёт раздел капсулы. Нужно для файлов, сохранённых
// до появления поля section: без него разделы молча выпадали бы из архива.
const SECTION_BY_KEY = {
  memory: 'Память',
  knowledge: 'Знания',
  experience: 'Опыт',
  skills: 'Навык',
  mistakes: 'Ошибка',
  files: null
};

function sectionName(section) {
  if (typeof section.section === 'string' && section.section) return section.section;
  return SECTION_BY_KEY[section.key] || null;
}

// Имя файла внутри архива: только строчные латинские буквы и дефис.
// Ключ приходит из файла данных, а не из кода, — доверять ему нельзя.
function fileKey(section, index) {
  const key = String(section.key || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  return key || 'section' + index;
}

// Что войдёт, а что останется за бортом.
function collect(data) {
  const sections = [];
  const skipped = [];

  data.capsule.forEach((section, index) => {
    const name = sectionName(section);
    if (!name) return; // «Документы и фото»: файлов пока нет

    const records = data.records.filter(
      (r) => r.section === name && r.shareable === true
    );

    if (!section.enabled) {
      if (records.length) {
        skipped.push({ name: name, reason: 'раздел выключен', records: records.length });
      }
      return;
    }

    const key = fileKey(section, index);
    sections.push({ key: key, name: name, file: key + '.jsonl', records });
  });

  return { sections, skipped };
}

// Одна строка jsonl на запись. Поля явные: кто читает, тот не гадает.
function recordLine(record) {
  return JSON.stringify({
    id: record.id,
    section: record.section,
    title: record.title,
    body: record.body,
    date: record.date || '',
    source: record.source || '',
    shareable: true
  });
}

function digestText(data, sections, createdIso) {
  const lines = [];

  lines.push('# Капсула опыта');
  lines.push('');
  lines.push('Создана: ' + dateText(createdIso));
  lines.push('Питомец: ' + (data.pet && data.pet.name ? data.pet.name : '—'));
  lines.push('Собрано приложением «Хранитель опыта».');
  lines.push('');
  lines.push('Права: все права сохранены. Капсула передана владельцем,');
  lines.push('использовать её можно только в тех пределах, которые он разрешил.');
  lines.push('');

  const total = sections.reduce((sum, s) => sum + s.records.length, 0);
  if (!total) {
    lines.push('В капсуле нет записей: ни одна запись не отмечена «делиться»');
    lines.push('или все разделы выключены.');
    return lines.join('\n') + '\n';
  }

  for (const section of sections) {
    if (!section.records.length) continue;

    lines.push('## ' + section.name);
    lines.push('');

    for (const record of section.records) {
      lines.push('### ' + record.title);
      lines.push('');

      // Даты и источника может не быть — пустая строка «_ · _» выглядит поломкой.
      const meta = [record.date, record.source].filter((part) => part).join(' · ');
      if (meta) {
        lines.push('_' + meta + '_');
        lines.push('');
      }

      lines.push(record.body);
      lines.push('');
    }
  }

  return lines.join('\n');
}

function buildManifest(data, sections, createdIso) {
  const used = sections.filter((s) => s.records.length);

  return {
    format: FORMAT,
    schema: SCHEMA_VERSION,
    created: createdIso,
    owner: {
      pet: data.pet && data.pet.name ? data.pet.name : null,
      days: data.pet && typeof data.pet.day === 'number' ? data.pet.day : null
    },
    rights: {
      license: 'all-rights-reserved',
      shareableOnly: true
    },
    sections: sections.map((s) => ({
      key: s.key,
      name: s.name,
      file: s.file,
      records: s.records.length
    })),
    files: ['manifest.json', 'digest.md'].concat(used.map((s) => s.file)),
    totalRecords: sections.reduce((sum, s) => sum + s.records.length, 0)
  };
}

// Собирает архив и возвращает его в памяти: где сохранять — решает вызывающий.
async function buildCapsule(data) {
  if (!data || !Array.isArray(data.records) || !Array.isArray(data.capsule)) {
    throw new Error('нет данных для капсулы');
  }

  const createdIso = new Date().toISOString();
  const { sections, skipped } = collect(data);
  const manifest = buildManifest(data, sections, createdIso);

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('digest.md', digestText(data, sections, createdIso));

  for (const section of sections) {
    if (!section.records.length) continue;
    const text = section.records.map(recordLine).join('\n') + '\n';
    zip.file(section.file, text);
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  return {
    buffer,
    manifest,
    skipped,
    notShareable: data.records.filter((r) => r.shareable !== true).length
  };
}

module.exports = { buildCapsule, FORMAT, SCHEMA_VERSION };
