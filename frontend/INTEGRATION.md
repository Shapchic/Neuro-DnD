# Интеграция фронтенда с Backend / DM / Image API

Краткая шпаргалка для команды (Роли 1, 2 и 4): какие эндпоинты уже подключены, какой формат данных ждёт клиент и где находятся временные заглушки.

---

## 1. Подключённые REST-эндпоинты (`frontend/js/api.js`)

Все запросы отправляются на `/api/...` с заголовком `X-User-Code` (берётся из `localStorage.getItem('user_code')`).

| Метод | URL | Тело / назначение |
|---|---|---|
| `POST` | `/api/auth/register` | `{ username, email, password }` |
| `POST` | `/api/auth/login` | `{ email, password }` |
| `GET` | `/api/auth/me` | Профиль текущего пользователя |
| `PUT` | `/api/users/profile` | `{ username }` или `{ avatar_url }` |
| `GET` | `/api/campaigns` | Список кампаний пользователя |
| `GET` | `/api/campaigns/{id}` | Загрузка `meta` и серверного журнала при восстановлении кампании |
| `POST` | `/api/campaigns` | `{ name, tone, difficulty }` |
| `POST` | `/api/campaigns/{id}/journal` | `{ message: { role, content } }` — запись каждого хода на сервер |
| `POST` | `/api/campaigns/{id}/checkpoint` | Серверный снапшот в `camp_{id}/checkpoints/*.json` |
| `DELETE` | `/api/campaigns/{id}` | Удаление кампании |
| `PUT` | `/api/users/settings` | `{ theme, language }` — синхронизация языка для промпта Мастера |
| `POST` | `/api/rooms` | `{ is_public, name }` |
| `GET` | `/api/rooms/public` | Список публичных комнат (экран «Войти в комнату») |
| `GET` | `/api/rooms/{code}` | Детали комнаты (поллинг лобби каждые 3.5 сек) |
| `POST` | `/api/rooms/join` | `{ room_code }` |
| `POST` | `/api/dice/roll` | `{ sides }` → `{ result }` |
| `POST` | `/api/ai/complete` | `{ campaign_id, messages, context }` → `{ text, meta, image? }` |

---

## 2. Распределение данных (API / Сервер / Кэш)

- **В модель (`POST /api/ai/complete`)** уходит только **скользящее окно из последних 8 реплик** (`messages`) + компактный структурированный объект `context` (`hero`, `location`, `active_enemy`), без раздувания промпта всей историей и биографией на каждом ходе.
- **На сервер (`data/users/...`)** пишутся ходы журнала (`POST /campaigns/{id}/journal`), серверные чекпоинты (`POST /campaigns/{id}/checkpoint`), настройки языка (`PUT /users/settings`), профили, кампании и комнаты.
- **В браузерный кэш (`localStorage` / `sessionStorage`)** кладётся только быстрый UI-слой: громкость/фон, защита от `F5`, слоты быстрого отката чекпоинтов (крупные inline base64 >60KB отсекаются, чтобы не забивать квоту) и локальный реестр персонажей до появления `/api/characters`.

---

## 3. Стриминг ответов Мастера (SSE / NDJSON) — для Роли 1 и Роли 4

Клиент в `frontend/js/api.js` (`getAiCompletion`) **уже умеет принимать потоковые ответы** без каких-либо правок на фронтенде!

- В запросе `POST /api/ai/complete` фронт отправляет заголовок `Accept: text/event-stream, application/x-ndjson, application/json`.
- Если сервер отвечает обычным `application/json` (как сейчас в `server/api/ai.py`) — работает стандартный режим.
- Если сервер перевести на потоковую генерацию (`Ollama stream: true` + FastAPI `StreamingResponse` с `media_type="text/event-stream"` или `"application/x-ndjson"`), текст начнёт печататься в сцене **сразу по словам в реальном времени**, а не ждать 20–40 секунд!

### Формат чанков, который понимает клиент

1. **SSE (`Content-Type: text/event-stream`) — рекомендуемый вариант:**
   ```text
   data: {"token": "Туман "}
   data: {"token": "сгущается над мостом..."}
   data: {"done": true, "meta": {"hp_delta": -2, "roll_sides": 20, "roll_reason": "Ловкость"}, "image": "/data/images/bridge.webp"}
   ```
2. **NDJSON (`Content-Type: application/x-ndjson`)** — те же JSON-объекты построчно (поддерживаются ключи `token`, `delta`, `chunk` и даже сырой формат Ollama `response`).
3. Если модель в потоке шлёт сырой текст с блоком ```` ```json ... ``` ```` в самом конце — клиент автоматически прячет этот блок от игрока во время печати и сам парсит его в `meta` по завершении потока.

---

## 4. Контракт ответа Мастера (`POST /api/ai/complete`)

Фронтенд (`frontend/js/game.js` + `frontend/js/image_display.js`) **запрещает игроку вручную менять HP, бросать произвольные кубы, редактировать черты, инвентарь и способности**. Всем этим управляет блок `meta` из ответа сервера (`server/api/ai.py` уже умеет вырезать блок ` ```json ... ``` ` из ответа).

Перед историей ходов клиент автоматически прикладывает карточку активного героя (имя, раса, класс, текущее/макс. HP, 7 статов, инвентарь, черты, способности).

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

  "location_image": "/data/images/bridge.png",
  "enemy_image": "/data/images/hollow_knight.png",
  "enemy_name": "Полый рыцарь",
  "enemy_defeated": false,
  "prop_image": "/data/images/altar.png",
  "prop_name": "Древний алтарь"
}
```

**Как клиент это обрабатывает:**
- `hp` или `hp_delta` — обновляет полоску здоровья и пишет запись в журнал. Когда HP падает до `0`, автоматически срабатывает полноэкранный баннер **«ВЫ ПОГИБЛИ / YOU DIED»** с траурным аккордом и кнопкой быстрого отката к последнему костру-чекпоинту.
- `roll_sides` — открывает в правой панели анимированный 2D/SVG куб `d{sides}` с кнопкой `Бросить d{sides}`. Когда игрок нажимает её, куб прокручивается, клиент дёргает `POST /api/dice/roll` (подсвечивая крит 20 и провал 1) и **автоматически отправляет результат броска обратно в `POST /api/ai/complete`**, чтобы сюжет продолжился.
- `location` — обновляет подпись текущей сцены и автоматически добавляет узел в **Карту пути** (`#locationMapHost`) в левой колонке игры.
- `inventory_add` / `inventory_remove` и `abilities_add` / `abilities_remove` — меняют инвентарь и способности активного героя. Если передана картинка (`image` / `ability_image` / `item_image`), обновляется 4-я карточка героя («Способность / Дар Мастера»). **Черты (`traits`) не меняются** — они фиксированы по расе и классу.
- `initiative` — массив рисует трекер инициативы; `null` скрывает блок после боя.
- Картинки принимаются в любом формате: полный URL, путь `/data/images/...`, `data:image/...` или чистый base64.

---

## 5. Интеграция картинок и галереи (`frontend/js/image_display.js`)

Для стыковки с **Ролью 1** (`image_gallery.js`) и **Ролью 2** (`server/api/image_routes.py`) модуль экспортирует функции и глобальный хук `window.NeuroImages`:

- `pushSceneImage({ src, type, title, subtitle })` — `type`: `'location' | 'enemy' | 'prop'`
- `setEnemyVisual({ src, name, subtitle })` — показать карточку активного врага/NPC поверх сцены
- `clearEnemyVisual()` — убрать карточку врага после победы
- `setImageLoading(isLoading, label)` — показать/скрыть индикатор генерации на рамке сцены
- `getCampaignImages()` — вернуть массив всех кадров текущей кампании (для галереи Роли 1)
- `openImageLightbox(src, caption, gallery, startIndex)` — открыть полноэкранный просмотр с перелистыванием

---

## 6. Где сейчас стоят заглушки на фронтенде (куда подключать новые API)

1. **Генерация портрета героя (`#stubGenerateAvatar`)**
   - Файл: `frontend/js/app.js` (обработчик `on('stubGenerateAvatar', 'click', ...)`).
   - Что заменить: вместо `showToast(...)` сделать вызов эндпоинта генерации (например, `POST /api/images/generate-portrait` с `{ name, race, classId, description }`), записать полученный URL/base64 в `draft.avatarUrl` и вызвать `refreshDraftAvatar()`.

2. **Хранилище персонажей (`frontend/js/characters.js`)**
   - Сейчас персонажи хранятся в `localStorage` (`loadCharacters` / `saveCharacters`) по ключу `neuro_dnd_characters_{userCode}`.
   - Когда на бэке появятся CRUD-ручки (`/api/characters`), достаточно заменить вызовы `loadCharacters` / `saveCharacters` в `app.js` и `game.js` на методы из `api.js` (структура объекта героя описана в `normalizeCharacter`).

3. **Чекпоинты кампаний (`frontend/js/state.js`)**
   - Сейчас слоты чекпоинтов (до 12 шт. на кампанию + откат) хранятся в `localStorage` (`neuro_dnd_checkpoints_{userCode}`).
   - Если понадобится серверное хранение — заменить `listCampaignCheckpoints`, `saveCampaignCheckpoint`, `restoreCampaignCheckpoint`, `deleteCampaignCheckpointSlot`.

4. **Чат лобби и статус готовности других игроков (`frontend/js/app.js`, `frontend/js/pages/campaign.js`)**
   - Поллинг `GET /api/rooms/{code}` работает каждые 3.5 сек.
   - Клиент **уже умеет подхватывать расширенные поля комнаты**, если Роль 4 добавит их в ответ `GET /api/rooms/{code}`:
     - `players_info`: `[{ user_code, username, hero_name, hero_class, avatar_url, ready }]` — покажет реальные имена, классы и готовность спутников;
     - `ready_players`: `["user_code_1", ...]` — упрощённый список готовых игроков;
     - `messages`: `[{ sender, text, timestamp }]` — автоматически синхронизирует общий чат лобби.
   - Отправка сообщений чата (`#lobbyChatForm`) и переключение готовности (`#toggleReady`) сейчас локальные — при появлении `POST /api/rooms/{code}/ready` и `POST /api/rooms/{code}/chat` подключаются в этих двух обработчиках.

---

## 7. Заметки по текущему бэкенду и оффлайн-режим

1. **Полная автономность фронта**: Tailwind (`/assets/vendor/tailwindcss.js`) и шрифты WOFF2 (`/assets/fonts/`, `css/fonts.css`) лежат локально — сайт полностью работает без доступа в интернет (удобно для защиты в локальной сети).
2. **`server/api/rooms.py` — порядок роутов**:
   `@router.get("/{room_code}")` сейчас объявлен **выше** `@router.get("/public")`, поэтому запрос `GET /api/rooms/public` перехватывается как `room_code="public"` и отдаёт `404`. Достаточно перенести `/public` выше `/{room_code}` — блок публичных комнат на фронте заработает автоматически.
3. **`server/api/auth.py` — проверка уникальности никнейма**:
   Сейчас проверяется только дубликат `email`. Фронтенд уже готов обрабатывать ответ `409` с упоминанием `username` в `detail`, если добавить проверку уникальности ника на бэке.
