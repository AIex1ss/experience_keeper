# tinyasr

Встроенные файлы локального распознавания речи для «Хранителя опыта».

- Источник: https://github.com/dkaraush/tinyasr
- Закреплённый коммит: `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`
- Автор: Dmytro Karaush
- Лицензия: Apache License 2.0 (см. `LICENSE`)
- Модели распознавания (`.tzf.gz`) в поставку не входят и скачиваются при первом
  использовании выбранного языка в `%APPDATA%\experience-keeper\tinyasr-model\`
  с проверкой размера и SHA-256. Источник — закреплённый коммит:
  `https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/<файл>`.

Файлы:

| Файл | Назначение |
|---|---|
| `tinyasr-relaxed.wasm`, `tinyasr.wasm` | WASM-рантайм (relaxed SIMD и запасная сборка) |
| `silero_vad.onnx.gz` | Silero VAD v5/v6 (MIT), https://github.com/snakers4/silero-vad |
| `tinypar.tpar.gz` | Модель пунктуации и разбиения на абзацы |

Веса tinyasr обучены в основном на YODAS v3 (ESPnet, CC BY 3.0):
https://huggingface.co/datasets/espnet/yodas3 — атрибуция по источникам указана
в карточке датасета.
