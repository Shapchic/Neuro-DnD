# Neuro D&D

**Neuro D&D** — настольная ролевая игра (D&D / тёмное фэнтези) с AI-Мастером подземелий, генерацией портретов и иллюстраций сцен, а также кооперативным мультиплеером.

Стек: **Python + FastAPI**, **SQLite (WAL)**, **чистый HTML/CSS/JS (SPA)**, **Ollama (Qwen)** для текста и **ComfyUI (Qwen Image 2.1 Turbo)** для изображений.

---

## Команда разработки

- **`gtx1650g6` (Велибеков Нариман) — Тимлид / разработчик БД:** стартовый каркас проекта, миграция хранения данных (пользователи, сессии, герои, кампании, журнал и чекпоинты) на SQLite (`WAL`, `server/db/*`) и unit-тесты БД, упорядочивание структуры репозитория, ревью и слияние PR в `main`.
- **`Shapchic` (Шапошников Антон) — Бэкенд-разработчик:** перевод AI-агента с Gemini на локальный Qwen, серверное API и сквозная интеграция с фронтендом/SSE, неблокирующий async I/O и `InMemoryRoomStore`, серверный откат чекпоинтов (`/restore`), безопасность (закрытие IDOR, изоляция `user_code` и кэша, лимитеры) и интеграционные автотесты.
- **`zGERMANTz` (Циопич Максим) — Фронтенд-разработчик (UI/UX):** декомпозиция монолитного `index.html` в модульную SPA-архитектуру (30+ JS/CSS-модулей) с офлайн-ассетами (Tailwind, WOFF2, WebP), dark fantasy редизайн (темы, 3D-гримуар, SVG `d20`, карта пути, лут-уведомления, саундтрек и UI SFX), локализация RU/EN, мобильный интерфейс и клиентские unit-тесты.
- **`carsonxman` (Данилов Всеволод) — AI/ML-разработчик:** настройка пайплайнов Ollama (`/api/chat`) и ComfyUI, кастомные портреты и сохранение внешности героя в сценах (`TextEncodeQwenImage21`), автогенерация локаций (`768×432`), координация общей VRAM, защита от переполнения контекста (`HTTP 400`), фильтр отказов, парсинг игровых механик HP и профильные тесты.

---

## Возможности

- **AI-Мастер (Ollama / Qwen):** потоковая генерация ответов (SSE), ведение истории кампании, проверки характеристик и броски кубиков (`d2`–`d100`), отслеживание HP, инвентаря, способностей, врагов и локаций.
- **Генерация изображений (ComfyUI):** портреты героев, локации, враги и предметы с сохранением внешности героя в сцене (референс-генерация `TextEncodeQwenImage21`), дисковый LRU-кэш и координация общей VRAM между Ollama и ComfyUI.
- **Аккаунты и сессии (SQLite):** регистрация, вход, Bearer-сессии с TTL и отзывом (`logout` / `logout-all`), профили и настройки пользователей.
- **Герои, кампании и сохранения (SQLite):** создание и редактирование персонажей, ведение журнала кампании, ручные и автоматические чекпоинты (ротация до 12 слотов) с откатом состояния.
- **Кооператив:** публичные и приватные комнаты по коду, лобби с готовностью, чат комнаты/партии, синхронизация сцен, HP и ходов кампании.

---

## Структура проекта

```text
Neuro-DnD/
├── server/
│   ├── main.py                  # Точка входа FastAPI, lifespan, раздача фронтенда и /data/images
│   ├── api/                     # REST & SSE эндпоинты
│   │   ├── auth.py              # Регистрация, вход, Bearer-сессии, logout / logout-all
│   │   ├── users.py             # Профиль и настройки пользователя
│   │   ├── characters.py        # CRUD персонажей
│   │   ├── campaigns.py         # Кампании, журнал ходов, чекпоинты и восстановление
│   │   ├── rooms.py             # Мультиплеерные комнаты, лобби, чат и синхронизация сцены
│   │   ├── ai.py                # AI-Мастер (Ollama /api/chat, SSE-стриминг, парсинг метаданных)
│   │   ├── images.py            # Генерация портретов и сцен (ComfyUI + кэш + VRAM handoff)
│   │   └── dice.py              # Серверные броски кубиков
│   ├── core/                    # Конфиг, Pydantic-модели, безопасность, лимитер GPU, room_store
│   ├── db/                      # Слой SQLite (WAL): database.py и репозитории
│   │   ├── database.py          # Подключение, PRAGMA WAL/FK, схема таблиц
│   │   ├── users_repo.py        # Таблица users
│   │   ├── sessions_repo.py     # Таблица user_sessions
│   │   ├── characters_repo.py   # Таблица characters
│   │   └── campaigns_repo.py    # Таблицы campaigns, journal_entries, checkpoints
│   ├── game_logic/              # Правила, броски и промпты DM (prompts/system_prompt.txt)
│   ├── workflows/               # Графы ComfyUI (qwen_api.json)
│   └── utils/                   # Логирование, клиент ComfyUI (image.py) и LRU-кэш изображений
├── frontend/                    # SPA-клиент (HTML/CSS/JS, без сборщика)
├── data/                        # Локальные данные (в .gitignore)
│   ├── neuro_dnd.db             # База данных SQLite (имя настраивается в .env -> DATABASE_NAME)
│   ├── rooms.json               # Снимок активных комнат из InMemoryRoomStore
│   ├── images/                  # Сгенерированные и закэшированные изображения
│   ├── cache/                   # Индекс LRU-кэша изображений (image_cache_index.json)
│   └── logs/                    # Логи сервера (server.log)
├── scripts/                     # Утилиты диагностики и ручные скрипты проверки AI
├── tests/                       # Автотесты (pytest)
├── setup.bat / run_dev.bat      # Установка и запуск под Windows
└── .env.example                 # Шаблон переменных окружения
```

---

## Хранение данных

### SQLite (`data/neuro_dnd.db`, режим `WAL`, `foreign_keys = ON`)
База и таблицы создаются автоматически при первом запуске сервера. Имя файла задаётся в `.env` через `DATABASE_NAME` (или полным путём `DATABASE_PATH`).

- **`users`** — аккаунты, профили, `user_code`, хэши паролей и настройки (`theme`, `language`).
- **`user_sessions`** — активные Bearer-сессии (хранятся только `SHA-256` хэши токенов, TTL, отзыв, `ON DELETE CASCADE`).
- **`characters`** — персонажи пользователей (основные поля + `details_json` для характеристик, инвентаря, черт и способностей).
- **`campaigns`** — метаданные кампаний и участники.
- **`journal_entries`** — история ходов кампании (append-only вставка с `seq AUTOINCREMENT`).
- **`checkpoints`** — ручные и автоматические сохранения (`meta_json`, `journal_json`, `snapshot_json`, ротация до 12 слотов на кампанию).

### Файловое хранилище (`data/`)
- **`data/rooms.json`** — персистентный снимок активных комнат (`InMemoryRoomStore` с отложенной записью и сбросом при остановке сервера).
- **`data/images/`** и **`data/cache/image_cache_index.json`** — сгенерированные PNG и индекс LRU-кэша с лимитом по размеру.

---

## Быстрый старт (Windows)

### 1. Клонирование и установка
```bash
git clone https://github.com/Shapchic/Neuro-DnD.git
cd Neuro-DnD
setup.bat
```
`setup.bat` создаст `.venv`, установит зависимости из `requirements.txt`, создаст `.env` из `.env.example` (если `.env` ещё нет) и проверит доступность AI-сервисов.

### 2. Настройка `.env`
По умолчанию `.env.example` настроен на **локальный запуск (`localhost`)**. Основные параметры:
```ini
# --- AI Inference Services (localhost by default) ---
QWEN_API_URL=http://127.0.0.1:11434/api/generate
QWEN_TEXT_MODEL=qwen2.5:7b
QWEN_TIMEOUT=120.0

COMFYUI_SERVER_ADDRESS=127.0.0.1:8188
COMFYUI_API_URL=http://127.0.0.1:8188
# COMFYUI_FALLBACK_IP=
COMFYUI_TIMEOUT=180.0
QWEN_IMAGE_MODEL=qwen_image_2.1_turbo_Q4_K_M.gguf

# --- Security ---
SECRET_KEY=change_me_in_production

# --- Database (SQLite WAL) ---
DATABASE_NAME=neuro_dnd.db
# DATABASE_PATH=data/neuro_dnd.db
SESSION_TTL_DAYS=30

# --- Concurrency & Image Cache ---
MAX_CONCURRENT_TEXT_GENERATIONS=2
MAX_CONCURRENT_IMAGE_GENERATIONS=1
ENABLE_IMAGE_CACHE=true
MAX_IMAGE_CACHE_MB=1024
```
> Если Ollama и ComfyUI запущены на другой машине (в локальной сети или через Tailscale), просто замените `127.0.0.1` в `.env` на адрес удалённого хоста.

### 3. Запуск сервера
```bash
run_dev.bat
```
После запуска доступны:
- **Игра (Web UI):** `http://localhost:8000/`
- **Swagger / API Docs:** `http://localhost:8000/docs`
- **Health check:** `http://localhost:8000/api/health`
- **Статус очередей AI и кэша:** `http://localhost:8000/api/ai/status`

---

## Локальное развёртывание AI-сервисов (Ollama и ComfyUI)

Чтобы поднять проект полностью на своей машине без чужого хоста и Tailscale, нужны локально запущенные **Ollama** (обязательно для AI-Мастера) и **ComfyUI** (опционально — для генерации портретов и сцен; если ComfyUI не запущен, игра продолжает работать в текстовом режиме без ошибок).

### 1. Текстовая модель (Ollama) — что стоит за `qwen-text`
Имя `qwen-text`, которое использовалось на общем хосте команды, — это локальный алиас в Ollama поверх инструктивной модели семейства **Qwen 2.5 / Qwen 3** с поддержкой русского языка и JSON-вывода.

Установите [Ollama](https://ollama.com/) и загрузите одну из моделей:
```bash
# Минимум (быстрее, меньше VRAM):
ollama pull qwen2.5:7b

# Альтернативы с более высоким качеством сюжета и JSON:
# ollama pull qwen3:8b
# ollama pull qwen2.5:14b
```
Далее либо укажите скачанное имя прямо в `.env` (`QWEN_TEXT_MODEL=qwen2.5:7b`), либо создайте локальный алиас `qwen-text`:
```bash
ollama cp qwen2.5:7b qwen-text
```
По умолчанию Ollama слушает `http://127.0.0.1:11434`, что уже совпадает с `.env.example`.

### 2. Генерация изображений (ComfyUI) — веса и куда их положить
Граф генерации лежит в `server/workflows/qwen_api.json` и использует архитектуру **Qwen-Image 2.1 Turbo** (8 шагов, `cfg=1.0`, сэмплер `euler / simple`). Требуются 3 файла весов:

| Компонент | Файл в `qwen_api.json` | Куда положить в ComfyUI | Откуда скачать (Hugging Face) |
|---|---|---|---|
| **UNet (GGUF Q4_K_M)** | `qwen_image_2.1_turbo_Q4_K_M.gguf` | `ComfyUI/models/unet/` *(или `models/diffusion_models/`)* | [`molbal/Qwen-Image-2.1-Turbo-GGUF`](https://huggingface.co/molbal/Qwen-Image-2.1-Turbo-GGUF) или [`Abiray/Qwen-Image-2.1-Turbo-GGUF`](https://huggingface.co/Abiray/Qwen-Image-2.1-Turbo-GGUF) *(либо официальные safetensors в [`Comfy-Org/Qwen-Image-2.1`](https://huggingface.co/Comfy-Org/Qwen-Image-2.1))* |
| **Text Encoder (CLIP)** | `qwen3vl_8b_int8_convrot.safetensors` | `ComfyUI/models/text_encoders/` *(или `models/clip/`)* | [`Comfy-Org/Qwen-Image-2.1`](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) (`text_encoders/`) или [`Comfy-Org/Qwen3-VL`](https://huggingface.co/Comfy-Org/Qwen3-VL) |
| **VAE** | `qwen_image_2.1_vae_bf16.safetensors` | `ComfyUI/models/vae/` | [`Comfy-Org/Qwen-Image-2.1`](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) (`vae/`) |

> Если вы скачали другую квантизацию (например, `Q5_K_M`, `Q8_0` или `safetensors`), просто обновите имя файла в `server/workflows/qwen_api.json` (узлы `1`, `2`, `3`) и в `QWEN_IMAGE_MODEL` в `.env`. Для `safetensors`-версии UNet замените узел `UnetLoaderGGUF` на встроенный `UNETLoader`.

### 3. Необходимые узлы ComfyUI
- **Актуальная версия [ComfyUI](https://github.com/comfyanonymous/ComfyUI):** содержит встроенные узлы `CLIPLoader` (`type="qwen_image"`), `VAELoader`, `CLIPTextEncode`, `LoadImage`, `EmptyLatentImage`, `KSampler`, `VAEDecode`, `SaveImage`, а также нативный узел **`TextEncodeQwenImage21`** (используется в `server/utils/image.py` для передачи референс-портрета героя в сцену).
- **1 кастомный пакет — [`ComfyUI-GGUF`](https://github.com/city96/ComfyUI-GGUF):** добавляет узел **`UnetLoaderGGUF`** для загрузки `.gguf`-весов. Устанавливается через ComfyUI Manager или вручную:
  ```bash
  cd ComfyUI/custom_nodes
  git clone https://github.com/city96/ComfyUI-GGUF.git
  pip install -r ComfyUI-GGUF/requirements.txt
  ```
Запустите ComfyUI локально (`python main.py --listen 127.0.0.1 --port 8188`) — адрес `http://127.0.0.1:8188` уже выставлен в `.env.example`.

### 4. Требования к видеопамяти (VRAM) и ОЗУ
Бэкенд автоматически координирует общую VRAM между Ollama и ComfyUI: перед генерацией изображения выгружает LLM из видеопамяти (`keep_alive: 0`), а перед генерацией текста освобождает кэш ComfyUI (`/free`), при лимите `MAX_CONCURRENT_IMAGE_GENERATIONS=1`. Поэтому обе модели **не обязаны помещаться в VRAM одновременно**.

| Режим запуска | Минимум VRAM | Комфортно VRAM | ОЗУ (RAM) |
|---|---|---|---|
| **Только текст (Ollama `qwen2.5:7b` / `qwen3:8b`, без ComfyUI)** | 6–8 ГБ | 12 ГБ *(под 14B-модель)* | 16 ГБ |
| **Полный режим (Ollama + ComfyUI Qwen-Image 2.1 Turbo Q4_K_M поочерёдно)** | **12 ГБ** *(например, RTX 3060 / 4070 / 5070 12 ГБ)* | 16–24 ГБ *(меньше offload в RAM при переключении)* | 16–32 ГБ |

---

## Диагностика и тестирование

Проверка подключения к Ollama, ComfyUI и локальному FastAPI:
```bash
.venv\Scripts\python.exe scripts\check_services.py
```

Запуск автотестов:
```bash
.venv\Scripts\pip.exe install -r requirements-dev.txt
.venv\Scripts\pytest.exe -v
```

Клиентские unit-тесты также доступны по адресу `http://localhost:8000/tests/test.html`.
