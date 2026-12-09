# Доработки Linux-редакции

Это [cpa-jedi/herdr-prodsovet-linux](https://github.com/cpa-jedi/herdr-prodsovet-linux) — самостоятельная Linux-редакция [Dan4eck/herdr-prodsovet](https://github.com/Dan4eck/herdr-prodsovet) на базе v0.7.0. Код для macOS и Windows сохранён. Код распространяется по лицензии Apache-2.0; сторонние материалы и маскоты указаны в [NOTICE](NOTICE) и `licenses/`.

## Linux-порт

**Что делает**

- Добавляет поддержку Linux в `install.py` и во все пять модов (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`), а также раскладку клавиш `keys.linux.json` (как на Windows, но без `Ctrl+T`, который используют оболочка и `fzf`; новый терминал — `Ctrl+Shift+T`).
- Реализует системные действия в `mods/my-files/system.py` и `mods/my-files/file-ops.py`: буфер обмена через `wl-copy`/`wl-paste` (при заданном `WAYLAND_DISPLAY`), `xclip` или `xsel`; безопасное переименование без перезаписи через `renameat2` (`RENAME_NOREPLACE`); удаление в Корзину через `gio trash` (иначе `trash-put` или `kioclient`); открытие файлов и разрешённых ссылок (`http(s)://`, `vscode://`, `obsidian://`) через `xdg-open` с отказом для программ, скриптов и ярлыков запуска; показ файла в файловом менеджере через D-Bus `org.freedesktop.FileManager1.ShowItems` (иначе открытие папки через `xdg-open`).
- Подхватывает иконки VS Code и Obsidian из их `.desktop`-файлов (включая Flatpak и Snap) через `mods/file-tab/app-icon.py` и рисует картинки в предпросмотре Markdown (`mods/file-tab/image-size.py` читает размеры из заголовков файлов).
- Поддерживает форк разговоров Claude Code на Linux (включая установку через npm `node` и `~/.local/share/claude/versions/<x.y.z>`), названия сессий Antigravity через `/proc/<pid>/fd` (`mods/prodsovet/antigravity-titles.py`), кнопку «Выбрать…» вместо `Finder…` вне macOS и подсказку темы коммита через `claude -p` (Haiku, без инструментов, MCP-серверов и пользовательских настроек), если Codex не установлен.

**Как включить / настроить**

- Установите `git`, `python3`, `ripgrep`, `xdg-utils` (`xdg-open`), `libglib2.0-bin` (`gio`) и программу буфера обмена (`xclip` или `xsel` на X11, `wl-clipboard` на Wayland); при запуске `install.py` назовёт недостающие пакеты.
- Выполните `python3 install.py --apply` и переключите оформление: `herdr-app do layout.switch --name PA-Advanced`.

**Ограничения**

- Проверено на Linux Mint 22.3 (Cinnamon, X11, Nemo) с Herdr App 0.1.20 и Core 0.1.23.
- Wayland, GNOME, KDE и Codex на Linux (включая форк Codex на Linux) не проверялись.

## Лимиты Claude через statusLine Claude Code

**Что делает**

- Показывает в статус-баре 5-часовой (`5Ч`) и 7-дневный (`7Д`) лимиты Claude на любой ОС без чтения OAuth-токена и без сетевых запросов к Anthropic из самого пакета.
- Скрипт `mods/prodsovet/claude-statusline.py` получает `rate_limits` от Claude Code через stdin, сохраняет их в `~/.cache/herdr-prodsovet/claude-limits.json` (или `$XDG_CACHE_HOME`) и выводит для Claude Code строку вида `Model · 5h N% · 7d N%`.
- `mods/prodsovet/limits.py` на всех системах сначала читает этот файл кэша и сбрасывает прошедшие окна в `0%`. Чтение токена из связки ключей осталось только на macOS и используется лишь при отсутствии файла кэша; на Linux и Windows токен не читается.

**Как включить / настроить**

- Включите лимиты при установке (`--with-limits` либо `"claude": true` в `~/.config/herdr-app/mods/prodsovet/limits.local.json`).
- Добавьте в `~/.claude/settings.json` (установщик не меняет настройки Claude Code):
  ```json
  "statusLine": {"type": "command", "command": "python3 ~/.config/herdr-app/mods/prodsovet/claude-statusline.py"}
  ```

**Ограничения**

- Числа обновляются только пока запущена сессия Claude Code и он передаёт `rate_limits`.
- Без настройки `statusLine` лимиты Claude на Linux и Windows не отображаются.

## Траты CloseRouter (Hermes)

**Что делает**

- Показывает в статус-баре расходы и баланс CloseRouter для пользователей Hermes Agent: списанную сумму за сегодня (`D`), за 7 дней (`7D`) и за 30 дней (`30D`) по местному часовому поясу, а также баланс (`BAL`); при наведении видны токены и число запросов.
- `mods/prodsovet/closerouter.py` находит первый провайдер в `~/.hermes/config.yaml` (или `$HERMES_HOME`) с `base_url` на `api.closerouter.dev`, берёт его `key_env` из окружения или `~/.hermes/.env` и раз в ~3 минуты, пока виден статус-бар, запрашивает `GET /v1/usage` и `GET /v1/credits` на `https://api.closerouter.dev/v1`.

**Как включить / настроить**

- По умолчанию выключено. Укажите `"closerouter": true` в `~/.config/herdr-app/mods/prodsovet/limits.local.json` (шаблон есть в `mods/prodsovet/limits.example.json`), если в Hermes уже настроен провайдер CloseRouter и ключ.

**Ограничения**

- Показываются траты по всему аккаунту CloseRouter (по всем ключам сразу), а не по отдельному агенту или сессии.
- Данные обновляются только пока отображается статус-бар и при наличии рабочего провайдера CloseRouter с ключом в конфигурации Hermes.

## Настройка размеров отдельных частей через `appearance.local.json`

**Что делает**

- Позволяет задать свои размеры текста, отступы, шрифты, цвета и размеры отдельных блоков разметки (`blocks` — по `id` блока в px от 8 до 2000, например высоту статус-бара `status` или ширину `sidebar`) в `~/.config/herdr-app/appearance.local.json`, не трогая файлы пакета.
- `sync_appearance.py` накладывает эти значения поверх `appearance_profiles.json` и записывает обновлённые контрольные суммы в квитанцию `.herdr-prodsovet-install.json`. Установщик `install.py` автоматически применяет `appearance.local.json` после каждой установки и `--update`, поэтому обновление не считает такие файлы изменёнными вручную.

**Как включить / настроить**

- Создайте `~/.config/herdr-app/appearance.local.json`, например:
  ```json
  {"PA-Advanced": {"text": {"status": {"body": 13}}, "blocks": {"status": 26}}}
  ```
- Запустите `python3 ~/.config/herdr-app/sync_appearance.py`. Чтобы вернуться к оформлению пакета, удалите файл и снова запустите скрипт.

**Ограничения**

- Переопределять можно только те поля, которые уже есть в `appearance_profiles.json`, с тем же типом значения; опечатки, неверные типы и неизвестные `id` блоков отклоняются.
- `blocks` принимает значения от `8` до `2000` px и действует только на блоки разметки со свойством `size`; стандартные элементы самого Herdr сохраняют собственные правила размеров.

## Вкладка АРХИВ (ARCHIVE)

**Что делает**

- Добавляет в `PA-Advanced` вкладку `АРХИВ` (`ARCHIVE`) рядом с `ПРОЕКТЫ` и `СЕССИИ` и хранит закрытые сессии и терминалы 90 дней в `~/.config/herdr-app/data/prodsovet/archive.json` (до 1 МБ).
- Сохраняет закрытые вкладки и панели, закрытые пространства, выход агента по `/exit` (замеченный при открытом окне Herdr), сбои и перезапуски, а также завершённые терминалы, которые ещё помнит `herdr-core` (`hc ls --all`, `hc get`). Субагенты сворачиваются под карточкой родителя.
- Кнопки на карточке: **Возобновить** продолжает разговор Claude Code, Antigravity или Hermes (`--resume <id>`) с распознанными долгоживущими флагами в последней папке; **Запустить заново** запускает агента в той же папке, если ID сессии не найден; **Открыть терминал** открывает там новый shell для обычного терминала или другой программы; **Скрыть** переносит карточку в список скрытых (кнопка **Вернуть** возвращает обратно), ничего не удаляя из `herdr-core`.
- `mods/prodsovet/sessions.py` ищет ID сессий только на чтение в локальных метаданных агентов (файлы Claude Code в `~/.claude`, открытые блокировки Antigravity через `/proc/<pid>/fd` или `lsof` и `~/.gemini/antigravity-cli/history.jsonl`, таблица `sessions` в `state.db` Hermes). ID, подобранный только по папке и времени, помечается знаком `?` («продолжит разговор?»).

**Как включить / настроить**

- Встроено в `PA-Advanced` (мод `prodsovet`), отдельной настройки не требует. Нужна версия Herdr с поддержкой `hc`, `readTextFile` и `writeTextFile`.

**Ограничения**

- Выход через `/exit` при закрытом окне Herdr фиксируется как обычное закрытие при закрытии вкладки; на Windows `/exit` виден только после закрытия самого терминала.
- Помощник (субагент), родителя которого не удалось прочитать из `herdr-core` при импорте, может не попасть в архив.
- На удалённых машинах поиск ID не выполняется — кнопка **Возобновить** запускает агента там заново.
- По данным [VALIDATION.md](VALIDATION.md), механизм проверен автотестами и живыми пробами ядра и резолвера на Linux Mint 22.3; кнопки вкладки в живом окне Herdr, восстановление после падения core, удалённые машины, macOS и Windows вживую ещё не проверялись.

## Планируется

Следующие доработки будут добавляться сюда.
