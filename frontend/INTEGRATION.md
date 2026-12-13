# Интеграция фронтенда с Backend / DM / Image API

Актуальная спецификация интеграции между клиентом (`frontend/`) и FastAPI-сервером (`server/`) для всех ролей команды.

---

## 1. Подключённые REST и SSE эндпоинты (`frontend/js/api.js`)

Все защищённые запросы отправляются на `/api/...` с заголовком `X-User-Code` (берётся из `localStorage.getItem('user_code')`). Ошибки `422` (массив объектов `detail` от Pydantic) и строковые `detail` (`400`/`401`/`403`/`404`/`409`/`503`/`504`) форматируются на клиенте через `formatApiErrorDetail`.

| Метод | URL | Тело / назначение |
|---|---|---|
| `GET` | `/api/health` | Проверка готовности сервера (`{"status": "ok"}`) |
| `POST` | `/api/auth/register` | `{ username, email, password }` → `{ user_code, profile }` (`409` при дубликате `email` или `username`) |
| `POST` | `/api/auth/login` | `{ email, password }` → `{ user_code, profile }` |
| `GET` | `/api/auth/me` | Профиль текущего пользователя (`UserProfileResponse`) |
| `PUT` | `/api/users/profile` | `{ username }` или `{ avatar_url }` (`username: null` сохраняет текущий ник) |
| `GET` | `/api/users/settings` | Получение сохранённых настроек `{ theme, language }` |
| `PUT` | `/api/users/settings` | `{ theme, language }` — синхронизация языка и темы для UI и промпта Мастера |
| `GET` | `/api/characters` | Список героев пользователя (`CharacterRecord[]`, DS1 `schemaVersion: 2` + `appearance`) |
| `POST` | `/api/characters` | Создание героя (`CharacterPayload` c `appearance`, `stats`, `inventory`, `traits`, `abilities`) |
| `PUT` | `/api/characters/{id}` | Обновление героя |
| `DELETE` | `/api/characters/{id}` | Удаление героя (`204`) |
| `GET` | `/api/campaigns` | Список кампаний пользователя |
| `GET` | `/api/campaigns/{id}` | Загрузка `meta` и серверного журнала при восстановлении кампании |
| `POST` | `/api/campaigns` | `{ name, tone, difficulty }` |
| `PATCH` | `/api/campaigns/{id}` | `{ name?, tone?, difficulty? }` — обновление метаданных владельцем (в т.ч. из лобби) |
| `DELETE` | `/api/campaigns/{id}` | Удаление кампании (`204`) |
| `POST` | `/api/campaigns/{id}/journal` | `{ message: { role, content } }` — запись хода в `journal.json` |
| `GET` | `/api/campaigns/{id}/checkpoints` | Список серверных чекпоинтов кампании (до 12 слотов) |
| `POST` | `/api/campaigns/{id}/checkpoint` | `{ id?, label?, is_auto?, snapshot? }` — серверный снапшот в `camp_{id}/checkpoints/*.json` |
| `POST` | `/api/campaigns/{id}/checkpoints/{cp_id}/restore` | Откат серверного `journal.json` и синхронизация `campaign_rev`/`scene_state` к выбранному чекпоинту (только владелец) |
| `DELETE` | `/api/campaigns/{id}/checkpoints/{cp_id}` | Удаление слота чекпоинта (`204`, только владелец) |
| `POST` | `/api/rooms` | `{ is_public, name?, campaign_id?, hero_name?, hero_class?, avatar_url? }` |
| `GET` | `/api/rooms/public` | Обезличенный список открытых комнат: `{ room_code, name, is_public, players_count, max_players, created_at }` |
| `GET` | `/api/rooms/{code}` | Детали комнаты для участника (`host_player_id`, `my_player_id`, `is_host`, `started`, `players`, `ready_players`, `players_info`, `messages`, `game_messages`, `scene_state`, `campaign_id`; без утечки `user_code`) |
| `POST` | `/api/rooms/join` | `{ room_code, hero_name?, hero_class?, avatar_url?, hp?, max_hp? }` |
| `POST` | `/api/rooms/{code}/ready` | `{ ready?, hero_name?, hero_class?, avatar_url?, hp?, max_hp? }` — статус готовности игрока |
| `POST` | `/api/rooms/{code}/start` | Запуск похода хостом (`started = true`) для синхронного перехода гостей в игру |
| `POST` | `/api/rooms/{code}/state` | Синхронизация HP игрока (`hp`, `max_hp`) и общей сцены (`scene_image`, `scene_caption`, `location_name`, `active_enemy`, `initiative`, `pending_check`) |
| `POST` | `/api/rooms/{code}/chat` | `{ text, sender?, channel?: "lobby" \| "game" }` — сообщение в чат лобби или чат отряда в игре |
| `POST` | `/api/rooms/{code}/leave` | Выход из комнаты; при выходе хоста или последнего участника комната закрывается и удаляется |
| `POST` | `/api/dice/roll` | `{ sides }` (допустимы `2..100`) → `{ sides, result, parts? }` |
| `POST` | `/api/ai/complete` | `{ campaign_id, messages, context }` → SSE (`text/event-stream`) или JSON (`AICompleteResponse`) |
| `GET` | `/api/ai/status` | Статистика очередей `gpu_limiter` и кэша изображений |
| `POST` | `/api/images/generate-portrait` | `{ name?, race, classId, appearance?, description?, seed?, width?, height? }` → `{ url, cached, prompt, kind, title }` |
| `POST` | `/api/images/generate-scene` | `{ prompt, kind?, title?, subtitle?, negative_prompt?, hero_avatar_url?, hero_appearance?, hero_in_scene?, seed?, width?, height? }` |

---

## 2. Распределение данных (API / Сервер / Кэш)

- **В модель (`POST /api/ai/complete`)** уходит **скользящее окно из последних 8 реплик** (`messages`) + структурированный объект `context` (`location`, `active_enemy`, `has_scene_image`, `hero` с `appearance` и `avatar_url`).
- **На сервер (`data/users/...`)** пишутся профили, настройки, герои (`characters.json`), метаданные кампаний (`meta.json`), журнал (`journal.json`) и серверные чекпоинты (`checkpoints/*.json`). Состояние активных комнат хранится в `InMemoryRoomStore` с отложенным сбросом в `data/rooms.json`.
- **В браузерный кэш (`localStorage` / `sessionStorage`)** кладётся быстрый UI-слой: громкость/фон костра, восстановление активной сессии после `F5` и локальный кэш чекпоинтов (крупные inline base64 > 60 KB отсекаются).

---

## 3. Стриминг ответов Мастера (SSE / NDJSON)

В `POST /api/ai/complete` фронтенд отправляет `Accept: text/event-stream, application/x-ndjson, application/json`. Сервер в `server/api/ai.py` поддерживает оба режима:

1. **SSE (`Content-Type: text/event-stream` — основной режим):**
   ```text
   data: {"token": "Туман "}
   data: {"token": "сгущается над мостом..."}
   data: {"done": true, "text": "...", "meta": {"hp_delta": -2, "roll_sides": 20, "roll_reason": "Ловкость"}, "image": "/data/images/bridge.png", "images": [...]}
   ```
   - На сервере слот `gpu_limiter` захватывается до открытия потока (при перегрузке возвращается `HTTP 503` с `(HTTP 503)` в `detail`) и освобождается через `_SlotGuardedStream` + `BackgroundTask`.
   - Блок ```` ```json ... ``` ```` удерживается lookbehind-буфером на сервере и не утекает пользователю во время потоковой печати.
   - При одноразовом сбое `500/502/503` Ollama до начала вывода токенов выполняется автоматический повтор (`OLLAMA_TRANSIENT_RETRY_DELAY`).
2. **Обычный JSON (`Accept: application/json`)** и **NDJSON** также поддерживаются.

---

## 4. Контракт ответа Мастера (`POST /api/ai/complete`)

Фронтенд (`frontend/js/game.js` + `frontend/js/image_display.js`) запрещает игроку вручную менять HP, бросать произвольные кубы, редактировать черты, инвентарь и способности. Всем этим управляет блок `meta` из ответа сервера.

### Поддерживаемые поля `response.meta`

```json
{
  "hp": 18,
  "hp_delta": -4,

  "roll_sides": 20,
  "roll_reason": "Проверка скрытности",
  "roll_dc": 14,

  "inventory_add": [
    "Ключ от башни",
    { "name": "Меч Рыцаря", "equipped": true, "image": "/data/images/sword.png" }
  ],
  "inventory_remove": ["Фляга с Эстусом"],

  "abilities_add": [
    { "name": "Копьё молнии", "image": "/data/images/lightning.png" }
  ],
  "abilities_remove": ["Вспышка углей"],
  "ability_image": "/data/images/custom_ability.png",
  "item_image": "/data/images/custom_item.png",

  "initiative": [
    { "name": "Сигвард", "roll": 17, "is_current": true },
    { "name": "Полый рыцарь", "roll": 12, "is_current": false }
  ],

  "journal": "Открыты ворота в нижний город",
  "location": "Разрушенный мост",

  "hero_in_scene": true,
  "location_image_prompt": "stone bridge over misty abyss at dusk",
  "location_image": "/data/images/bridge.png",
  "enemy_image_prompt": "undead hollow knight in battered armor",
  "enemy_image": "/data/images/hollow_knight.png",
  "enemy_name": "Полый рыцарь",
  "enemy_defeated": false,
  "prop_image_prompt": "ancient stone altar with glowing runes",
  "prop_image": "/data/images/altar.png",
  "prop_name": "Древний алтарь",
  "item_image_prompt": "ornate iron dungeon key",
  "ability_image_prompt": "golden lightning spear spell"
}
```

**Как клиент и бэкенд это обрабатывают:**
- `hp` / `hp_delta` (legacy `hp_change` на сервере автоматически нормализуется в `hp_delta`) — обновляет полоску здоровья и пишет запись в журнал; при `0 HP` показывается баннер **«ВЫ ПОГИБЛИ / YOU DIED»** с откатом к чекпоинту.
- `roll_sides` — открывает анимированный SVG-куб `d{sides}`; при броске вызывается `POST /api/dice/roll` (`2..100`) и результат автоматически отправляется обратно в `POST /api/ai/complete`.
- `location` — обновляет текущую сцену, карту пути и (при смене локации или отсутствии иллюстрации) автоматически подбирает/генерирует картинку локации даже если LLM не вернул `location_image_prompt`.
- `hero_in_scene` + `hero.avatar_url` / `hero.appearance` — при присутствии героя в сцене `server/api/images.py` и `server/utils/image.py` передают локальный референс-портрет в ComfyUI (`TextEncodeQwenImage21`) для сохранения внешности персонажа.
- `inventory_add` / `inventory_remove` и `abilities_add` / `abilities_remove` — обновляют инвентарь/способности и сохраняют их на сервер (`PUT /api/characters/{id}`); черты (`traits`) фиксированы.
- `initiative` — массив рисует трекер инициативы; `null` скрывает блок после боя.

---

## 5. Интеграция картинок и галереи (`frontend/js/image_display.js` ↔ `server/api/images.py`)

Модуль `frontend/js/image_display.js` экспортирует функции и глобальный хук `window.NeuroImages`, а генерация на бэкенде обслуживается модулями `server/api/images.py` и `server/utils/image.py` с кэшем `server/utils/image_cache.py` (индекс изолирован в `data/cache/image_cache_index.json`, статика раздаётся с `/data/images/`):

- `pushSceneImage({ src, type, title, subtitle })` — `type`: `'location' | 'enemy' | 'prop'`
- `setEnemyVisual({ src, name, subtitle })` — показать карточку активного врага/NPC поверх сцены
- `clearEnemyVisual()` — убрать карточку врага после победы
- `setImageLoading(isLoading, label)` — показать/скрыть индикатор генерации на рамке сцены
- `getCampaignImages()` — вернуть массив всех кадров текущей кампании
- `openImageLightbox(src, caption, gallery, startIndex)` — полноэкранный просмотр с перелистыванием
- Событие `neuro-dnd:redraw-scene` (`#redrawSceneBtn`) запускает перегенерацию текущей сцены с новым случайным `seed`.

---

## 6. Автономность и ограничения текущей версии

1. **Полная автономность фронта:** Tailwind (`/assets/vendor/tailwindcss.js`) и шрифты WOFF2 (`/assets/fonts/`, `/css/fonts.css`) лежат локально — интерфейс работает в локальной сети без доступа к интернету.
2. **Отказоустойчивость генерации сцен:** если ComfyUI недоступен или перегружен, `try_generate_scene_asset` возвращает `None`, и нарративный ход AI Мастера всё равно завершается без ошибки; при ручной генерации портрета (`POST /api/images/generate-portrait`) клиент корректно показывает ошибку `503`/`504` тостом.
3. **Модель хранения и кооператива:** исходные данные кампании принадлежат владельцу (`host_user_code`), однако участники активной комнаты (`Room` с привязанным `campaign_id`) имеют легитимный доступ на чтение `GET /api/campaigns/{id}`, запись ходов (`POST /journal`, `POST /api/ai/complete`), сохранение/просмотр чекпоинтов и синхронизацию HP/чата/сцены; изменение настроек (`PATCH`), откат (`/restore`), удаление чекпоинтов и удаление кампании (`DELETE`) разрешены только владельцу. Для ComfyUI при отключённом MagicDNS поддерживается `COMFYUI_FALLBACK_IP` (приоритет адреса: `COMFYUI_API_URL` > `COMFYUI_SERVER_ADDRESS`).
4. **Кэширование ES-модулей (рекомендация для бэкенда):** параметр `?v=4` в `frontend/index.html` сбрасывает кэш только для `style.css` и входного `app.js`, но не для внутренних импортов (`./game.js`, `./api.js`, `./pages/*`). Чтобы обновления фронта гарантированно доезжали без Ctrl+F5, рекомендуется отдавать `Cache-Control: no-cache` для `/js/*` и `/css/*` в `server/main.py`.
