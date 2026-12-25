# ProdAdvice Advanced (PA-Advanced) для Herdr

[English](README.md) · Русский

> **Linux-редакция.** Это [cpa-jedi/herdr-prodsovet-linux](https://github.com/cpa-jedi/herdr-prodsovet-linux),
> самостоятельная редакция [ProdAdvice / herdr-prodsovet](https://github.com/Dan4eck/herdr-prodsovet) от Dan4eck.
> Добавлены: Linux как третья платформа, лимиты Claude через строку состояния самого Claude Code (без токена),
> подсказки коммитов через Claude Code, если нет Codex, траты CloseRouter в строке состояния для пользователей
> Hermes и личные размеры в `appearance.local.json`, которые переживают обновления. Код для macOS и Windows
> сохранён. Автор оригинала к этой редакции отношения не имеет; об ошибках пишите сюда, а не ему.

Подробно об отличиях от оригинала v0.7.0 — в [IMPROVEMENTS.ru.md](IMPROVEMENTS.ru.md).

**Every agent, under its project.** Каждый агент - при своём проекте.

Оформление для [Herdr](https://github.com/herdrdev/herdr-app) на macOS,
Windows и Linux: проекты и сессии агентов в одной боковой панели, анимированные агенты,
вкладки с файлами, файловый менеджер, Git, GitHub и поиск по проекту. Интерфейс
на русском и английском.

![Иллюстрация PA-Advanced с вымышленными данными, не снимок экрана](preview.png)

## Быстрый старт

Нужны macOS, [Herdr](https://github.com/herdrdev/herdr-app) 0.1.18 (откройте его
хотя бы раз; v0.7.0 проверен с App 0.1.18 и Core 0.1.22), `python3` и `rg` (`brew install ripgrep`).

```sh
git clone https://github.com/cpa-jedi/herdr-prodsovet-linux
cd herdr-prodsovet-linux
git checkout v0.7.0-linux.9                  # последний релиз, см. Releases
python3 install.py --apply           # или --apply --with-limits, см. ниже
herdr-app do layout.switch --name PA-Advanced
```

Готово. Переключать оформления можно и через Cmd+Shift+L.

Строку **Copy** из Gallery лучше не использовать: она ведёт на `main`, а при
копировании layouts и mods теряются темы, миниатюры, клавиши и квитанция обновления.

- `python3 install.py` без `--apply` только показывает план и ничего не пишет.
- `--with-limits` включает лимиты Claude, Codex и Antigravity в статус-баре. Для
  Claude берутся числа, которые сам Claude Code отдаёт своей строке состояния
  (без токена, на любой системе), а без неё, только на macOS, читается токен
  Claude Code из связки ключей. Для Antigravity вызывается установленный `agy`,
  подробнее в [ACCESS.md](ACCESS.md).
- Если ваше сочетание клавиш уже занято, установщик остановится; добавьте
  `--skip-conflicting-keys`, чтобы оставить свои.

### Windows

Порт под Windows есть с v0.5.0, но релиз v0.7.0 на Windows нативно не
проверялся: проверен на macOS.

Нужны Windows 10/11 x64, [Herdr](https://herdr.dev/download/) 0.1.18 (откройте
его хотя бы раз), [Python 3](https://www.python.org/downloads/) и `rg`. В
PowerShell:

```powershell
winget install BurntSushi.ripgrep.MSVC   # если rg ещё нет; затем перезапустите Herdr
git clone https://github.com/cpa-jedi/herdr-prodsovet-linux
cd herdr-prodsovet-linux
git checkout v0.7.0-linux.9                      # последний релиз
py install.py --apply                    # или --apply --with-limits (Codex и Antigravity)
herdr-app do layout.switch --name PA-Advanced
```

Обновление и удаление те же, только `py` вместо `python3`. На Windows:

- клавиши свои: Cmd заменяется на Ctrl+Shift, как в самом Herdr (таблица ниже);
- удаление идёт в Корзину Windows, «Показать в Проводнике» вместо Finder;
- «Открыть в» запускает VS Code и Obsidian по их ссылкам `vscode://` и
  `obsidian://`; программы и скрипты (`.exe`, `.bat`, `.ps1`…) отсюда не
  запускаются, для них есть «Показать в Проводнике»;
- `--with-limits` включает лимиты Codex и Antigravity: лимиты Claude на Windows не
  переносились, подробнее в [ACCESS.md](ACCESS.md);
- в PA-Advanced маковский шрифт Bodoni 72 заменяется системным; PA-Light
  выглядит так же, как на Mac (его шрифты встроены в Herdr).

### Linux

Linux поддерживается в этой редакции. Проверено на Linux Mint 22.3
(Cinnamon, X11) с Herdr App 0.1.20 и Core 0.1.23; Wayland, GNOME и KDE не
запускались.

Нужны [Herdr](https://herdr.dev/download/) (откройте его хотя бы раз), `git`,
`python3`, `rg`, `gio` и `xdg-open` (буфер обмена и ссылки `https://` работают
через встроенный API Herdr, отдельные утилиты вроде `xclip`/`wl-clipboard` не
нужны). На Debian, Ubuntu и Mint:

```sh
sudo apt install git ripgrep
git clone https://github.com/cpa-jedi/herdr-prodsovet-linux
cd herdr-prodsovet-linux
git checkout v0.7.0-linux.9                  # тег релиза
python3 install.py --apply           # или --apply --with-limits
herdr-app do layout.switch --name PA-Advanced
```

`gio` (пакет `libglib2.0-bin`) и `xdg-open` (`xdg-utils`) обычно уже стоят;
установщик назовёт всё, чего не хватает. На Linux:

- буфер обмена и ссылки `https://` работают через встроенный API Herdr (без `wl-copy`/`xclip` в раскладке без `prodsovet`-статуса и `my-files` возврат прежнего буфера после вставки из всплывающего окна пропускается);
- клавиши как на Windows, но без Ctrl+T: его используют оболочка и fzf в
  терминале, новый терминал — Ctrl+Shift+T;
- удаление идёт в обычную Корзину (`gio trash`), файл можно восстановить;
  «Показать в папке» открывает файловый менеджер с выделенным файлом;
- «Открыть в» запускает VS Code и Obsidian по ссылкам `vscode://` и
  `obsidian://`, их иконки берутся из установленных приложений; программы и
  скрипты отсюда не запускаются;
- форк разговора проверен с Claude Code; Codex на Linux не запускался;
- `--with-limits` включает лимиты Claude (через строку состояния Claude Code,
  см. [ACCESS.md](ACCESS.md)), Codex и Antigravity.

### Обновление

Из той же папки:

```sh
git fetch --tags
git checkout v0.7.0-linux.9                  # номер нового релиза
python3 install.py --update --apply
```

Если вы правили файлы пакета, обновление остановится до записи и назовёт их.
Исключение - файлы оформлений, потому что Herdr хранит в них размеры панелей: если
релиз меняет оформление, ставится новое, а ваше остаётся рядом как
`….json.before-update`. `limits.local.json` сохраняется. Что изменилось - в
[CHANGELOG.md](CHANGELOG.md).

### Удаление

```sh
python3 install.py --uninstall --apply
```

Перед этим переключитесь на другое оформление.

## Два оформления

| | **PA-Advanced** (рекомендуем) | **PA-Light** |
|---|---|---|
| Боковая панель | ПРОЕКТЫ / СЕССИИ | Spaces + Мастерская |
| Открыть проект | Cmd+N: компьютер → сессия → папка | как в Herdr |
| Справа | Файлы, Changes, GitHub, Issues, Бэклог + блок Лимиты | Файлы, Changes + блок Лимиты |
| Вид | чёрно-белый, квадратные рамки, пиксельные иконки | исходный тёмный, скруглённый |

**Панель «Бэклог» (`TASKS`).** В PA-Advanced рядом с Файлами, Changes, GitHub и Issues
доступна компактная вкладка задач из файла `BACKLOG.local.md` (или другого
`BACKLOG.<имя>.local.md` в той же папке) в корне текущего проекта (Git-репозитория или
обычной папки вне Git; для worktree — корень основной копии):
быстрое добавление в `## Новые`, разделы (`Новые`, `Потом`, прочие заголовки `##`,
свёрнутый по умолчанию `Сделано`), переключение статуса (`новая → в работе → готово → новая`,
перенос готовых в `## Сделано`), тег `(выпуск …)` у готовых задач, счётчик не готовых и
бережная атомарная запись (меняется только затронутая строка, остальное сохраняется байт в
байт). Выбранный список запоминается на вкладку проекта: имя открытого списка в панели
раскрывает меню со всеми списками и, на локальной машине, пунктом «Новый список…», а агент
может выбрать список своей вкладки командой `team/backlog.py list|current|use`. Подробнее о чтении и записи —
в [ACCESS.md](ACCESS.md).

**Блок «Лимиты» (`#limits`).** Вынесен из нижней строки состояния в отдельную сворачиваемую
секцию справа (остаётся видимой, даже когда скрыты Файлы / Changes / GitHub / Задачи).
Настройки лежат в `~/.config/herdr-app/data/prodsovet/limits-panel.json` (с учётом `$HERDR_APP_HOME`;
если файла нет, создаётся автоматически):

```json
{
  "version": 1,
  "agents": ["claude", "codex", "antigravity"],
  "providers": [
    { "id": "cr", "type": "closerouter", "name": "CloseRouter", "enabled": true },
    { "id": "hermes", "type": "hermes-local", "name": "Hermes", "enabled": true }
  ]
}
```

- `agents`: порядок и набор строк агентов (`claude`, `codex`, `antigravity`; показываются только включённые в `limits.local.json`).
- `providers`: список провайдеров трат и токенов (`closerouter`, `hermes-local`), порядок, свои `name`, флаг `enabled` и опциональный `path` к `state.db` для `hermes-local` (по умолчанию `~/.hermes/state.db`, чтение строго read-only без чтения текстов и секретов). Неизвестные `type` безопасно игнорируются.

В обоих есть файлы, редактор, превью Markdown и локальных картинок на macOS и Linux
(`png`, `jpg`/`jpeg`, `gif`, `webp`, `svg`, `ico` — вписаны без растягивания, с именем, размером
и разрешением; больше 20 МБ — только подпись и кнопки открытия), поиск, Changes с подсказкой текста коммита,
анимированные агенты, статус-бар и форк разговора. У каждого есть тёмная и
дневная тема (`…-Night`, `…-Day`). Новое появляется в PA-Advanced.

## Темы

`install.py` устанавливает в папку `themes/` Herdr 38 тем (доступны в **Settings → Look**, выбранная вами тема не меняется):

Пока тем так много, окно Settings в Herdr 0.1.21 может показать ошибку `interrupted`; помогает открыть окно
заново. На терминалы и выбранную тему это не влияет, причина в самом Herdr.

- **Темы оформлений PA:** `PA-Advanced-Night`, `PA-Advanced-Day`, `PA-Light-Night`, `PA-Light-Day`
- **Catppuccin** (MIT, `licenses/Catppuccin-MIT.txt`): `Catppuccin Latte` (светлая), `Catppuccin Frappe`, `Catppuccin Macchiato`, `Catppuccin Mocha` (тёмные)
- **Tokyo Night** (Apache-2.0, `licenses/TokyoNight-Apache-2.0.txt`): `Tokyo Night`, `Tokyo Night Storm`, `Tokyo Night Moon` (тёмные), `Tokyo Night Day` (светлая)
- **Everforest** (MIT, `licenses/Everforest-MIT.txt`): `Everforest Dark` (medium, тёмная), `Everforest Light` (medium, светлая)
- **Rosé Pine** (MIT, `licenses/RosePine-MIT.txt`): `Rose Pine Moon` (тёмная), `Rose Pine Dawn` (светлая)
- **Gruvbox Material** (MIT, `licenses/GruvboxMaterial-MIT.txt`): `Gruvbox Material Dark` (medium, тёмная), `Gruvbox Material Light` (medium, светлая)
- **Nord** (MIT, `licenses/Nord-MIT.txt`): `Nord` (тёмная)
- **Dracula** (MIT, `licenses/Dracula-MIT.txt`): `Dracula` (тёмная)
- **Kanagawa** (MIT, `licenses/Kanagawa-MIT.txt`): `Kanagawa Wave` (тёмная), `Kanagawa Lotus` (светлая)
- **Atom One** (MIT, `licenses/AtomOne-MIT.txt`): `One Dark` (тёмная), `One Light` (светлая)
- **Solarized** (MIT, `licenses/Solarized-MIT.txt`): `Solarized Dark` (тёмная), `Solarized Light` (светлая)
- **Ayu** (MIT, `licenses/Ayu-MIT.txt`): `Ayu Mirage` (тёмная), `Ayu Light` (светлая)
- **Night Owl** (MIT, `licenses/NightOwl-MIT.txt`): `Night Owl` (тёмная), `Light Owl` (светлая)
- **Nightfox** (MIT, `licenses/Nightfox-MIT.txt`): `Nightfox` (тёмная), `Dayfox` (светлая)
- **GitHub** (MIT, `licenses/GitHubVSCodeTheme-MIT.txt`, `licenses/PrimerPrimitives-MIT.txt`): `GitHub Dark Dimmed` (тёмная), `GitHub Light` (светлая)
- **Flexoki** (MIT, `licenses/Flexoki-MIT.txt`): `Flexoki Dark` (тёмная), `Flexoki Light` (светлая)
- **Alabaster** (MIT, `licenses/Alabaster-MIT.txt`): `Alabaster` (светлая)
- **PaperColor** (MIT, `licenses/PaperColor-MIT.txt`): `PaperColor Light` (светлая)

Подсказку текста коммита пишет ваш Codex CLI, если он установлен, а без него —
ваш Claude Code (`claude -p` с Haiku, без инструментов). Фрагменты диффа уходят
через ваш аккаунт, и только пока панель Changes на экране.

**Проекты в PA-Advanced.** На вкладке ПРОЕКТЫ сессии сгруппированы по проектам,
worktree висят на линии своего проекта, текущая сессия подсвечена на ней.
Вкладка СЕССИИ — общий список, по статусу или в своём порядке (перетаскиванием).
`+` у проекта запускает сессию, терминал или worktree.

Перетащите файл или папку из дерева в нужный терминал, чтобы вставить путь.
Открытый файл можно перетащить за имя в редакторе. При переносе локального
файла в удалённый терминал Herdr скопирует файл на ту машину.

## Клавиши

| Где | macOS | Windows, Linux | Что делает |
|---|---|---|---|
| Везде | Cmd+T, Cmd+D / Cmd+Shift+D | Ctrl+Shift+T, Ctrl+Shift+O / Ctrl+Shift+E | терминал, сплит вправо / вниз в корне проекта |
| Везде | Cmd+N | Ctrl+Shift+N | открыть проект (PA-Advanced) |
| Везде | Cmd+P | Ctrl+Shift+K | выбор сессии (PA-Advanced) |
| Везде | Cmd+Shift+O | Ctrl+Shift+S | поиск по проекту |
| Терминал | Cmd+Shift+F | Ctrl+Shift+Y | форк текущего разговора Claude Code / Codex |
| Дерево файлов | F2, Cmd+N / Cmd+Shift+N | F2, Ctrl+N / Ctrl+Shift+N | переименовать, новый файл / папка |
| Дерево файлов | Cmd+C / X / V, Cmd+Backspace | Ctrl+C / X / V, Delete | копировать / вырезать / вставить, в Корзину |
| Дерево файлов | Enter | Enter | отправить путь агенту |
| Поиск | Cmd+Enter, Option+Enter | Ctrl+Enter, Alt+Enter | путь агенту, открыть в приложении |
| Редактор | Cmd+S | Ctrl+S | сохранить |

На Windows клавиши взяты из `keys.windows.json`, на Linux из `keys.linux.json`
(без Ctrl+T), на Mac из `keys.json`.

## Что внутри

Вкладка **АРХИВ** рядом с ПРОЕКТАМИ и СЕССИЯМИ хранит закрытые сессии и терминалы 90 дней,
включая выход агента через `/exit`. «Возобновить» продолжает тот же разговор Claude Code,
Antigravity или Hermes в последней папке с исходными флагами (или открывает там терминал),
«Скрыть» убирает карточку в «Скрытые». Что читается для поиска ID сессии — в [ACCESS.md](ACCESS.md).

Пять модов, которые работают вместе: **prodsovet** (панели, агенты, вкладки,
GitHub, статус-бар), **my-files** (файловый менеджер), **file-tab** (редактор и
Markdown), **find** (поиск через ripgrep), **session_fork** (форк разговора).

Буфер обмена, Корзина, файловый менеджер и открытие файлов системные. На Mac
это `pbcopy`, `trash` и `open`, на Windows — Windows API через
`mods/my-files/system.py` и `file-ops.py`, на Linux — встроенный буфер обмена и
`open_url` Herdr, а для локальных файлов, `vscode://`/`obsidian://`, корзины и
файлового менеджера те же скрипты используют `gio trash`, `xdg-open` (с запасным
`gio open`) и D-Bus файлового менеджера. Моды запускают программы и работают с
вашими файлами; что именно и куда — в [ACCESS.md](ACCESS.md).

## Команда агентов

Роли из окна OPEN PROJECT (блок 03 ROLES) хранятся в `roles.json`, а мод держит рядом
`roles-rules.md`. Claude Code, Codex, Antigravity и Hermes читают этот файл из своих
глобальных инструкций, поэтому правила привязаны к роли, а не к агенту: переназначили
оркестратора, помощника или ревьюера, и следующая задача пойдёт по новой роли. В файле:
протокол задач (`ACK` / `DONE` / `BLOCKED`, файлы задач и отчётов), отдельный worktree
каждому, кто пишет код, короткое ревью (только дифф, проверки один раз за раунд, до 4
раундов, новая сессия ревьюера на каждую задачу), лимиты и уборка.

Правый клик по строке проекта в `ПРОЕКТАХ` → «Роли агентов…» открывает тот же редактор ролей, моделей и уровней для этого проекта, не открывая проект и вкладку.

Формат `roles.json` версии 2 позволяет одному агенту иметь несколько ролей в одном
проекте и задать модель и уровень для каждой роли: значение — строка роли, `null`
(без роли в этом проекте) или объект `{ "roles": ["orchestrator", "helper"],
"models": { "orchestrator": { "model": "claude-opus-5-6", "effort": "high" },
"helper": { "model": "claude-sonnet-5-6" } } }` (файлы версии 1 по-прежнему
читаются и перезаписываются как версия 2). В окне `OPEN PROJECT` (блок `03 РОЛИ`)
кнопки ролей работают как переключатели нескольких ролей, «Не назначена» снимает все
роли (`null`), «По умолчанию» относится ко всей записи агента, а под строкой агента
для каждой выбранной роли раскрывается компактная строка с полем модели, кнопками
уровня (повторный клик снимает) и до 5 подсказок моделей; первая локальная сессия
запускается с флагами основной роли (`launchSpec`) и показывает модель и уровень в
подписи под папкой. Сразу под блоком ролей для локальных проектов (не для домашней
папки; на удалённых машинах скрыто) находится блок `СКИЛЛЫ CLAUDE`: список скиллов из
`~/.claude/skills/*/SKILL.md` и `<проект>/.claude/skills/*/SKILL.md` с переключателем
«Вкл» / «По /имени» (`user-invocable-only`) / «Выкл», который при нажатии «Начать проект»
атомарно пишется в `<проект>/.claude/settings.local.json` (`skillOverrides`), не трогая
чужие ключи и битый JSON. В боковой панели `SESSIONS` у агента с несколькими ролями
показывается основная роль и `+<N>` (все роли с моделями — в подсказке), терминал с
родителем показывает единственную не-оркестраторскую роль, а клик по записи с
несколькими ролями ничего не меняет («Несколько ролей — меняются в OPEN PROJECT»).
Если у агента несколько ролей, сессия,
открытая пользователем, берёт `orchestrator`, если он есть в списке (иначе первую по
порядку `orchestrator, helper, reviewer`), а сессия, запущенная ведущим с задачей,
берёт роль из файла задачи (она должна быть в списке, иначе `BLOCKED`; если роль не
названа — `helper`, если он есть, иначе `reviewer`). Оркестратор передаёт
`models[<роль>]` флагами до команды агента (параметры `hc run`): `claude` —
`--model M --effort E`, `codex` — `-m M -c model_reasoning_effort="E"`, `agy` —
`--model M --effort E`, `pi` — `--model M --thinking E`, `hermes` — `-m M` (уровень
не передаётся); без модели агент запускается с флагами по умолчанию. Codex с моделью
запускают полным путём программы, `"$(command -v codex)" --no-daemon`: короткое имя
`codex` занято шаблоном `hc`, и всё после него становится текстом задачи.

В `mods/prodsovet/team/` лежат три программы:

- `agent-limits.py [агент]` показывает лимиты Claude, Codex, Antigravity и Hermes (Claude
  только из локального файла `claude-statusline.py`, без macOS Keychain и OAuth-токена;
  CloseRouter и любые API-ключи не трогает; при отсутствии файла выводит `NO DATA`;
  для Hermes показывает общие окна OpenAI от Codex и вердикт по ним), какие сессии Codex
  и из каких папок тратили общий лимит OpenAI (помечая `⚠` тяжёлые активные сессии по
  порогу `codexSessionWarnTokens` из `limits-panel.json`, по умолчанию `5000000`, `0` —
  выключено, без изменения кода выхода), и выходит с кодом `0` (давать работу),
  `1` (не давать) или `2` (нет данных). В блоке LIMITS при наличии тяжёлых активных
  сессий Codex рядом со словом «Codex» появляется маленький значок `⚠` (без отдельной
  строки и без сдвига колонок и полос; в подсказке — проект, путь, терминал, время
  старта, токены и факт отправки), а сервис лимитов раз в сессию и на каждое удвоение
  (`5M`, `10M`, `20M`, …) отправляет ведущему мягкое предупреждение через `hc send`
  (не прерывать текущий шаг, записать итог в отчёт/файл задачи, затем закрыть сессию и
  продолжать в новой), запоминая только id сессий и пороги в `codex-guard.json`.
- `hc-approve.py <терминал>...` один раз одобряет рутинные запросы разрешений помощника
  (чтение без шаблонов секретов, запросы `Write`/`Edit`/`trust` внутри безопасных корней
  и команды без рискованных шаблонов, у которых распознанные абсолютные, `~/` и
  относительные пути записи/удаления остаются внутри безопасных корней) и
  останавливается с кодом `3` на рискованных (`sudo`, push, секреты, системные папки,
  запись/удаление вне безопасных корней, нераспознанные запросы), чтобы решали вы.
  Безопасные корни собираются из Git-проекта и worktree наблюдаемых терминалов,
  `~/agent-handoff`, `/tmp`, `TMPDIR` и `--root`, причём `HOME`, `/` и их симлинки
  исключаются из всех источников одинаково; относительные пути записи/удаления
  разрешаются относительно `cwd` терминала (а пути с `..` при неизвестном `cwd`
  считаются вне корней).
- `backlog.py list|current|use <имя>` показывает списки бэклога проекта, печатает абсолютный
  путь выбранного файла (при отсутствии — путь основного и предупреждение в stderr) или
  выбирает `BACKLOG.<имя>.local.md` (`<имя>` — `[a-z0-9-]{1,32}`, не `local`/`main`;
  основной — `main`/`local`) для вкладки проекта текущего терминала. Берёт `$HC_TERMINAL_ID`
  через `hc get` (`cwd` и метка `herdr.space`) и атомарно сохраняет выбор в
  `data/prodsovet/backlogs.json` под блокировкой.

### AFK Mode

Кнопка с кружкой в строке проекта на вкладке ПРОЕКТЫ (проекты этого компьютера) открывает AFK Mode:
выберите 2, 5, 10 или любое число часов от 1 до 24 и нажмите «Старт». В этом проекте откроется новый
ведущий Claude Code (если ваша вкладка в подпапке проекта — в этой подпапке): он берёт задачи `-[ ]` из «Новые» своего списка, не ждёт вас, сливает и ставит
готовое в основную локальную ветку и в конце даёт сводку; в строке видно, до какого времени, а
«Выключить» завершает режим раньше. Повторный «Старт» продолжает открытую AFK-сессию этой вкладки проекта; чтобы начать с чистой, закройте вкладку AFK. Отдельная кнопка на 30, 60 или 90 минут разрешает агентам push,
с режимом или без него: `team/afk.py push` отправляет ветку основной копии только в её upstream из
настроек Git (адрес виден в панели до нажатия), без force и тегов; нет upstream — нет кнопки.
Установку вне проекта может не пустить личный запрет в ваших настройках Claude.

## Подробнее

- [RECIPE.md](RECIPE.md) — как всё устроено: форк разговоров, подсказки
  коммитов, ограничения, установщик в деталях.
- [APPEARANCE.md](APPEARANCE.md) — шрифты, цвета, размеры.
- [VALIDATION.md](VALIDATION.md) — что и как проверено.
- [PUBLISHING.md](PUBLISHING.md) — разработка (`python3 dev.py`) и релизы.

Код под Apache-2.0; сторонние материалы и маскоты — в [NOTICE](NOTICE) и
`licenses/`. Неофициальный проект сообщества.

Если пакет экономит вам время, звезда на GitHub помогает другим найти его в Herdr
Gallery.
