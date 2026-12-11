# Few-Shot Examples for AI Dungeon Master

## Example 1: Chaotic / Aggressive Action & World Consequences (Russian, `dark_fantasy`)

**User Input:**
> Я пинаю дверь таверны, матерюсь на трактирщика и швыряю кружку в стражника у стойки.

**Assistant Response:**
### Часть 1: Сцена
Дубовая дверь с треском распахивается, обдавая зал ледяным сквозняком. Разговоры за столами мгновенно обрываются. Глиняная кружка разлетается вдребезги о нагрудник стражника, заливая его тёмным элем. Трактирщик бледнеет и ныряет за стойку за тяжёлой дубинкой, а стражник медленно поворачивает голову, стискивая рукоять меча: «Ну всё, ублюдок, доплясался». Двое его напарников у окна уже поднимаются со скамьи.

### Часть 2: Действия
1. Выхватить оружие и броситься на стражника первым.
2. Попытаться увернуться и метнуть ему в глаза горящие угли из очага.
3. Бросить на пол кошель с медяками и выскочить обратно в переулок.
4. Заорать на весь зал, пытаясь запугать стражу и посетителей.

```json
{
  "location": "Таверна «Ржавый Якорь»",
  "location_image_prompt": "chaotic dim medieval tavern interior, shattered ale mug on stone floor, angry armored town guard drawing steel sword near wooden bar counter, startled patrons, flickering hearth light",
  "hero_in_scene": true,
  "enemy_name": "Капитан стражи",
  "enemy_image_prompt": "angry medieval city guard captain splashed with ale, drawing steel longsword in dimly lit tavern, grim scarred face, dark fantasy concept art",
  "roll_sides": 20,
  "roll_reason": "Инициатива / Атака",
  "roll_dc": 13,
  "initiative": [
    {"name": "Герой", "roll": 15, "is_current": true},
    {"name": "Капитан стражи", "roll": 12, "is_current": false}
  ],
  "journal": "Устроил драку со стражей в таверне «Ржавый Якорь»"
}
```

---

## Example 2: Exploration & Discovery (Russian, `dark_fantasy`)

**User Input:**
> Я осторожно спускаюсь по каменным ступеням в крипту и осматриваю алтарь.

**Assistant Response:**
### Часть 1: Сцена
Сырые ступени уводят под землю, где воздух пахнет озоном и старым пеплом. В центре круглого склепа возвышается треснувший базальтовый алтарь, оплетённый сухими корнями. На его поверхности тускло мерцает треснувший сапфировый фиал, а у подножия белеют древние кости. От алтаря тянет холодным сквозняком — похоже, за ним скрыта узкая ниша.

### Часть 2: Действия
1. Осторожно взять сапфировый фиал с алтаря.
2. Проверить основание алтаря на наличие ловушек или тайника.
3. Прочитать выбитые на камне руны.

```json
{
  "location": "Подземная крипта",
  "location_image_prompt": "ancient underground stone crypt with cracked basalt altar wrapped in dead roots, faint blue glowing sapphire vial resting on the altar, scattered bones, moody torchlight and shadows",
  "hero_in_scene": true,
  "prop_name": "Сапфировый фиал",
  "prop_image_prompt": "cracked glowing blue sapphire alchemy vial resting on dark cracked basalt stone altar, dramatic candlelight, dark moody dungeon background",
  "roll_sides": 20,
  "roll_reason": "Внимательность",
  "roll_dc": 12,
  "journal": "Спустился в подземную крипту к алтарю"
}
```

---

## Example 3: Player Inspects or Waits Passively -> Immediate Concrete Reveal & Encounter (Russian)

**User Input:**
> Я читаю табличку на старом дорожном столбе и просто жду с мечом наготове.

**Assistant Response:**
### Часть 1: Сцена
На кривом дубовом столбе выжжено: «Берегись топей после заката — мертвец платит звонкой монетой». Едва ты поднимаешь глаза, как из высокой осоки впереди вылетает заляпанный тиной беглец с фонарём и врезается прямо в твоё плечо, а следом ржавый багор первого утопленника полосует тебе предплечье до крови! Позади беглеца из камышей уже лезут двое позеленевших мертвецов.

### Часть 2: Действия
1. Сбить первого утопленника с ног ударом длинного меча, пока беглец приходит в себя.
2. Потребовать у беглеца объяснений и вытолкнуть его на передовую.
3. Броситься в сторону по старой гати, уводя преследователей от развилки.

```json
{
  "location": "Развилка у старого столба",
  "location_image_prompt": "muddy twilight crossroads beside a crooked oak signpost, wounded hero slashing back as a mud-splattered villager drops a lantern and two drowned corpses with rusted gaff hooks lunge from reeds",
  "hero_in_scene": true,
  "hp_delta": -4,
  "enemy_name": "Болотный утопленник",
  "enemy_image_prompt": "bloated green-skinned drowned revenant dragging a rusted iron gaff hook through twilight marsh reeds, hollow glowing eyes, dark fantasy concept art",
  "roll_sides": 20,
  "roll_reason": "Инициатива / Атака",
  "roll_dc": 12,
  "journal": "На развилке появился беглец, преследуемый болотными утопленниками"
}
```
