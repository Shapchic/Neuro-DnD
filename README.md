# Neuro D&D

**Neuro D&D** — настольная ролевая игра (D&D / тёмное фэнтези) с AI-Мастером подземелий, генерацией портретов и иллюстраций сцен, а также кооперативным мультиплеером.

Стек: **Python + FastAPI**, **SQLite (WAL)**, **чистый HTML/CSS/JS (SPA)**, **Ollama (Qwen)** для текста и **ComfyUI (Qwen Image 2.1 Turbo)** для изображений.

---

## Возможности

- **AI-Мастер (Ollama / Qwen):** потоковая генерация ответов (SSE), ведение истории кампании, проверки характеристик и броски кубиков (`d4`–`d100`), отслеживание HP, инвентаря, способностей, врагов и локаций.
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
│   └── utils/                   # Логирование с ротацией и LRU-кэш изображений
├── frontend/                    # SPA-клиент (HTML/CSS/JS, без сборщика)
├── data/                        # Локальные данные (в .gitignore)
│   ├── neuro_dnd.db             # База данных SQLite (имя настраивается в .env -> DATABASE_NAME)
│   ├── rooms.json               # Снимок активных комнат из InMemoryRoomStore
│   ├── images/                  # Сгенерированные и закэшированные изображения
│   ├── cache/                   # Индекс LRU-кэша изображений (image_cache_index.json)
│   └── logs/                    # Логи сервера (server.log)
├── tests/                       # Автотесты (pytest)
├── image.py                     # Клиент ComfyUI (HTTP + WebSocket + референс-генерация)
├── check_services.py            # Диагностика доступности Ollama, ComfyUI и FastAPI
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
Основные параметры в `.env`:
```ini
# --- AI Inference Services (Tailscale) ---
QWEN_API_URL=http://100.126.92.69:11434/api/generate
QWEN_TEXT_MODEL=qwen-text
QWEN_TIMEOUT=120.0

COMFYUI_SERVER_ADDRESS=mrskele.tail5c1221.ts.net
COMFYUI_API_URL=https://mrskele.tail5c1221.ts.net
COMFYUI_FALLBACK_IP=100.126.92.69
COMFYUI_TIMEOUT=180.0
QWEN_IMAGE_MODEL=qwen_image_2.1_turbo_Q4_K_M.gguf

# --- Security ---
SECRET_KEY=change_me_in_production
PASSWORD_SALT=change_me_in_production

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
> Для работы с удалёнными Ollama и ComfyUI должен быть включён **Tailscale**.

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

## Диагностика и тестирование

Проверка подключения к Ollama, ComfyUI и локальному FastAPI:
```bash
.venv\Scripts\python.exe check_services.py
```

Запуск автотестов:
```bash
.venv\Scripts\pip.exe install -r requirements-dev.txt
.venv\Scripts\pytest.exe -v
```

Клиентские unit-тесты также доступны по адресу `http://localhost:8000/tests/test.html`.
