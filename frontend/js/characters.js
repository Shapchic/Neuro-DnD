// Классы, расы и характеристики в духе Dark Souls 1
// Черты фиксированы (раса + класс); стартовые способности и снаряжение задаются классом
// и изменяются только в ходе кампании через ответы Мастера.

import { state } from './state.js';

export const BONUS_STAT_POINTS = 4;

export const STAT_META = [
  { key: 'vitality', label: 'Живучесть', labelEn: 'Vitality', short: 'ЖИВ', shortEn: 'VIT' },
  { key: 'attunement', label: 'Учёность', labelEn: 'Attunement', short: 'УЧН', shortEn: 'ATT' },
  { key: 'endurance', label: 'Выносливость', labelEn: 'Endurance', short: 'ВЫН', shortEn: 'END' },
  { key: 'strength', label: 'Сила', labelEn: 'Strength', short: 'СИЛ', shortEn: 'STR' },
  { key: 'dexterity', label: 'Ловкость', labelEn: 'Dexterity', short: 'ЛОВ', shortEn: 'DEX' },
  { key: 'intelligence', label: 'Интеллект', labelEn: 'Intelligence', short: 'ИНТ', shortEn: 'INT' },
  { key: 'faith', label: 'Вера', labelEn: 'Faith', short: 'ВЕР', shortEn: 'FTH' },
];

const RACE_NAMES_EN = {
  human: 'Human (Astora)',
  elf: 'Elf (Carim)',
  dwarf: 'Dwarf (Catarina)',
  hollow: 'Hollow Undead',
  tiefling: 'Tiefling (Izalith)',
  halforc: 'Half-Orc (Berenike)',
};

const CLASS_NAMES_EN = {
  warrior: 'Warrior',
  knight: 'Knight',
  wanderer: 'Wanderer',
  thief: 'Thief',
  bandit: 'Bandit',
  hunter: 'Hunter',
  sorcerer: 'Sorcerer',
  pyromancer: 'Pyromancer',
  cleric: 'Cleric',
  deprived: 'Deprived',
};

export function getStatLabel(statObj) {
  return state.language === 'en' ? statObj.labelEn || statObj.label : statObj.label;
}

export function getStatShort(statObj) {
  return state.language === 'en' ? statObj.shortEn || statObj.short : statObj.short;
}

export const RACES = [
  {
    id: 'human',
    name: 'Человек (Астора)',
    tag: 'Астора',
    bonus: 'Решимость смертных',
    image: '/assets/art/cards/race_human.webp',
    trait: 'Решимость смертных',
    traitImage: '/assets/art/cards/trait_human.webp',
  },
  {
    id: 'elf',
    name: 'Эльф (Карима)',
    tag: 'Карим',
    bonus: 'Сумеречное зрение',
    image: '/assets/art/cards/race_elf.webp',
    trait: 'Сумеречное зрение',
    traitImage: '/assets/art/cards/trait_elf.webp',
  },
  {
    id: 'dwarf',
    name: 'Дварф (Катарины)',
    tag: 'Катарина',
    bonus: 'Каменная стойкость',
    image: '/assets/art/cards/race_dwarf.webp',
    trait: 'Каменная стойкость',
    traitImage: '/assets/art/cards/trait_dwarf.webp',
  },
  {
    id: 'hollow',
    name: 'Опустошённый',
    tag: 'Нежить',
    bonus: 'Печать Тьмы',
    image: '/assets/art/cards/race_hollow.webp',
    trait: 'Печать Тьмы',
    traitImage: '/assets/art/cards/trait_hollow.webp',
  },
  {
    id: 'tiefling',
    name: 'Тифлинг (Изалита)',
    tag: 'Изалит',
    bonus: 'Кровь древнего пламени',
    image: '/assets/art/cards/race_tiefling.webp',
    trait: 'Кровь древнего пламени',
    traitImage: '/assets/art/cards/trait_tiefling.webp',
  },
  {
    id: 'halforc',
    name: 'Полуорк (Беренике)',
    tag: 'Беренике',
    bonus: 'Неукротимая мощь',
    image: '/assets/art/cards/race_halforc.webp',
    trait: 'Неукротимая мощь',
    traitImage: '/assets/art/cards/trait_halforc.webp',
  },
];

export const CLASSES = [
  {
    id: 'warrior',
    name: 'Воин',
    tag: 'Меч и щит',
    level: 4,
    baseHp: 22,
    image: '/assets/art/cards/class_warrior.webp',
    abilityImage: '/assets/art/cards/ability_warrior.webp',
    stats: { vitality: 11, attunement: 8, endurance: 12, strength: 13, dexterity: 13, intelligence: 9, faith: 9 },
    autoPriority: ['strength', 'dexterity', 'endurance', 'vitality'],
    traits: ['Закалённый ветеран', 'Чутьё клинка'],
    abilities: [
      { name: 'Рассекающий выпад', image: '/assets/art/cards/ability_warrior.webp' },
      { name: 'Парирование щитом', image: '/assets/art/cards/ability_warrior.webp' },
    ],
    inventory: [
      { name: 'Длинный меч', equipped: true, image: '/assets/art/cards/ability_warrior.webp' },
      { name: 'Щит с обогревателем', equipped: true },
      { name: 'Доспех воина', equipped: true },
      { name: 'Фляга с Эстусом', equipped: false },
    ],
  },
  {
    id: 'knight',
    name: 'Рыцарь',
    tag: 'Латник',
    level: 5,
    baseHp: 26,
    image: '/assets/art/cards/class_knight.webp',
    abilityImage: '/assets/art/cards/ability_knight.webp',
    stats: { vitality: 14, attunement: 10, endurance: 10, strength: 11, dexterity: 11, intelligence: 9, faith: 11 },
    autoPriority: ['vitality', 'endurance', 'strength', 'faith'],
    traits: ['Обет рыцаря', 'Несгибаемая броня'],
    abilities: [
      { name: 'Стойка башенного щита', image: '/assets/art/cards/ability_knight.webp' },
      { name: 'Удар эфесом', image: '/assets/art/cards/ability_knight.webp' },
    ],
    inventory: [
      { name: 'Палаш', equipped: true },
      { name: 'Башенный щит', equipped: true, image: '/assets/art/cards/ability_knight.webp' },
      { name: 'Рыцарские латы', equipped: true },
      { name: 'Фляга с Эстусом', equipped: false },
    ],
  },
  {
    id: 'wanderer',
    name: 'Странник',
    tag: 'Клинок ветра',
    level: 3,
    baseHp: 20,
    image: '/assets/art/cards/class_wanderer.webp',
    abilityImage: '/assets/art/cards/ability_wanderer.webp',
    stats: { vitality: 10, attunement: 11, endurance: 10, strength: 10, dexterity: 14, intelligence: 11, faith: 8 },
    autoPriority: ['dexterity', 'endurance', 'vitality', 'intelligence'],
    traits: ['Неутомимый скиталец', 'Лёгкая поступь'],
    abilities: [
      { name: 'Вихрь ятагана', image: '/assets/art/cards/ability_wanderer.webp' },
      { name: 'Отскок с контратакой', image: '/assets/art/cards/ability_wanderer.webp' },
    ],
    inventory: [
      { name: 'Ятаган', equipped: true, image: '/assets/art/cards/ability_wanderer.webp' },
      { name: 'Кожаный щит', equipped: true },
      { name: 'Плащ странника', equipped: true },
      { name: 'Фляга с Эстусом', equipped: false },
    ],
  },
  {
    id: 'thief',
    name: 'Вор',
    tag: 'Тень',
    level: 5,
    baseHp: 18,
    image: '/assets/art/cards/class_thief.webp',
    abilityImage: '/assets/art/cards/ability_thief.webp',
    stats: { vitality: 9, attunement: 11, endurance: 9, strength: 9, dexterity: 15, intelligence: 12, faith: 11 },
    autoPriority: ['dexterity', 'endurance', 'intelligence', 'vitality'],
    traits: ['Ловкие пальцы', 'Знаток замков'],
    abilities: [
      { name: 'Удар в спину', image: '/assets/art/cards/ability_thief.webp' },
      { name: 'Взлом отмычкой', image: '/assets/art/cards/ability_thief.webp' },
    ],
    inventory: [
      { name: 'Нож бандита', equipped: true, image: '/assets/art/cards/ability_thief.webp' },
      { name: 'Щит-мишень', equipped: true },
      { name: 'Чёрная кожаная броня', equipped: true },
      { name: 'Отмычка мастера', equipped: false },
    ],
  },
  {
    id: 'bandit',
    name: 'Разбойник',
    tag: 'Секира',
    level: 4,
    baseHp: 24,
    image: '/assets/art/cards/class_bandit.webp',
    abilityImage: '/assets/art/cards/ability_bandit.webp',
    stats: { vitality: 12, attunement: 8, endurance: 14, strength: 14, dexterity: 9, intelligence: 8, faith: 10 },
    autoPriority: ['strength', 'endurance', 'vitality', 'strength'],
    traits: ['Свирепый натиск', 'Привычен к ядам'],
    abilities: [
      { name: 'Сокрушительный замах', image: '/assets/art/cards/ability_bandit.webp' },
      { name: 'Пролом щита', image: '/assets/art/cards/ability_bandit.webp' },
    ],
    inventory: [
      { name: 'Боевой топор', equipped: true, image: '/assets/art/cards/ability_bandit.webp' },
      { name: 'Паучий щит', equipped: true },
      { name: 'Броня разбойника', equipped: true },
      { name: 'Фляга с Эстусом', equipped: false },
    ],
  },
  {
    id: 'hunter',
    name: 'Охотник',
    tag: 'Лучник',
    level: 4,
    baseHp: 21,
    image: '/assets/art/cards/class_hunter.webp',
    abilityImage: '/assets/art/cards/ability_hunter.webp',
    stats: { vitality: 11, attunement: 9, endurance: 11, strength: 12, dexterity: 14, intelligence: 9, faith: 9 },
    autoPriority: ['dexterity', 'endurance', 'vitality', 'strength'],
    traits: ['Орлиный глаз', 'Следопыт пустошей'],
    abilities: [
      { name: 'Прицельный выстрел', image: '/assets/art/cards/ability_hunter.webp' },
      { name: 'Тихое выслеживание', image: '/assets/art/cards/ability_hunter.webp' },
    ],
    inventory: [
      { name: 'Короткий лук', equipped: true, image: '/assets/art/cards/ability_hunter.webp' },
      { name: 'Короткий меч', equipped: true },
      { name: 'Кожаный доспех охотника', equipped: true },
      { name: 'Колчан стрел', equipped: false },
    ],
  },
  {
    id: 'sorcerer',
    name: 'Чародей',
    tag: 'Волшебство',
    level: 3,
    baseHp: 16,
    image: '/assets/art/cards/class_sorcerer.webp',
    abilityImage: '/assets/art/cards/ability_sorcerer.webp',
    stats: { vitality: 8, attunement: 15, endurance: 8, strength: 9, dexterity: 11, intelligence: 15, faith: 8 },
    autoPriority: ['intelligence', 'intelligence', 'attunement', 'vitality'],
    traits: ['Учёный Винхейма', 'Холодный расчёт'],
    abilities: [
      { name: 'Стрела души', image: '/assets/art/cards/ability_sorcerer.webp' },
      { name: 'Чтение древних рун', image: '/assets/art/cards/ability_sorcerer.webp' },
    ],
    inventory: [
      { name: 'Катализатор чародея', equipped: true, image: '/assets/art/cards/ability_sorcerer.webp' },
      { name: 'Кинжал', equipped: true },
      { name: 'Мантия чародея', equipped: true },
      { name: 'Фляга с Эстусом', equipped: false },
    ],
  },
  {
    id: 'pyromancer',
    name: 'Пиромант',
    tag: 'Пламя',
    level: 1,
    baseHp: 19,
    image: '/assets/art/cards/class_pyromancer.webp',
    abilityImage: '/assets/art/cards/ability_pyromancer.webp',
    stats: { vitality: 10, attunement: 12, endurance: 11, strength: 12, dexterity: 9, intelligence: 10, faith: 8 },
    autoPriority: ['attunement', 'vitality', 'endurance', 'strength'],
    traits: ['Хранитель пламени', 'Закалён болотами'],
    abilities: [
      { name: 'Огненный шар', image: '/assets/art/cards/ability_pyromancer.webp' },
      { name: 'Вспышка углей', image: '/assets/art/cards/ability_pyromancer.webp' },
    ],
    inventory: [
      { name: 'Пламя пиромантии', equipped: true, image: '/assets/art/cards/ability_pyromancer.webp' },
      { name: 'Ручной топор', equipped: true },
      { name: 'Рваная мантия', equipped: true },
      { name: 'Треснувший щит', equipped: false },
    ],
  },
  {
    id: 'cleric',
    name: 'Клирик',
    tag: 'Чудеса',
    level: 2,
    baseHp: 21,
    image: '/assets/art/cards/class_cleric.webp',
    abilityImage: '/assets/art/cards/ability_cleric.webp',
    stats: { vitality: 11, attunement: 11, endurance: 9, strength: 12, dexterity: 8, intelligence: 8, faith: 14 },
    autoPriority: ['faith', 'faith', 'vitality', 'strength'],
    traits: ['Непоколебимая вера', 'Обет Белого Пути'],
    abilities: [
      { name: 'Исцеление', image: '/assets/art/cards/ability_cleric.webp' },
      { name: 'Свет отпугивания нежити', image: '/assets/art/cards/ability_cleric.webp' },
    ],
    inventory: [
      { name: 'Боевая булава', equipped: true },
      { name: 'Холщовый талисман', equipped: true, image: '/assets/art/cards/ability_cleric.webp' },
      { name: 'Ряса клирика', equipped: true },
      { name: 'Щит Восток-Запад', equipped: false },
    ],
  },
  {
    id: 'deprived',
    name: 'Нищий',
    tag: 'Изгой',
    level: 6,
    baseHp: 20,
    image: '/assets/art/cards/class_deprived.webp',
    abilityImage: '/assets/art/cards/ability_deprived.webp',
    stats: { vitality: 11, attunement: 11, endurance: 11, strength: 11, dexterity: 11, intelligence: 11, faith: 11 },
    autoPriority: ['vitality', 'endurance', 'strength', 'dexterity'],
    traits: ['Несломленный дух', 'Ничего терять'],
    abilities: [
      { name: 'Отчаянный удар дубиной', image: '/assets/art/cards/ability_deprived.webp' },
      { name: 'Упрямое выживание', image: '/assets/art/cards/ability_deprived.webp' },
    ],
    inventory: [
      { name: 'Дубина', equipped: true, image: '/assets/art/cards/ability_deprived.webp' },
      { name: 'Дощатый щит', equipped: true },
      { name: 'Фляга с Эстусом', equipped: false },
    ],
  },
];

export const CHARACTER_SCHEMA_VERSION = 2;

const LEGACY_CLASS_MAP = {
  ranger: 'hunter',
  rogue: 'thief',
};

// Карта соответствия названий базовых умений -> их точные картинки (исключает рассинхрон)
const ABILITY_IMAGE_BY_NAME = {};
CLASSES.forEach((cls) => {
  (cls.abilities || []).forEach((ab) => {
    if (ab?.name && ab?.image) {
      ABILITY_IMAGE_BY_NAME[ab.name.trim().toLowerCase()] = ab.image;
    }
  });
});

export function resolveAbilityImage(name, explicitImage, fallbackClassImage) {
  if (explicitImage) return explicitImage;
  const key = String(name || '').trim().toLowerCase();
  if (ABILITY_IMAGE_BY_NAME[key]) return ABILITY_IMAGE_BY_NAME[key];
  return fallbackClassImage;
}

export function getRaceObj(raceId) {
  return RACES.find((r) => r.id === raceId) || RACES[0];
}

export function getClassObj(classId) {
  const mapped = LEGACY_CLASS_MAP[classId] || classId;
  return CLASSES.find((c) => c.id === mapped) || CLASSES[0];
}

export function getFixedTraits(raceId, classId) {
  const race = getRaceObj(raceId);
  const cls = getClassObj(classId);
  return Array.from(new Set([race.trait, ...(cls.traits || [])]));
}

export function getBaseStatsForClass(classId) {
  const cls = getClassObj(classId);
  return { ...cls.stats };
}

export function getUsedBonusPoints(stats, classId) {
  const base = getBaseStatsForClass(classId);
  return STAT_META.reduce((sum, s) => {
    const val = Number(stats?.[s.key] ?? base[s.key]);
    return sum + Math.max(0, val - base[s.key]);
  }, 0);
}

export function getRemainingBonusPoints(stats, classId) {
  return Math.max(0, BONUS_STAT_POINTS - getUsedBonusPoints(stats, classId));
}

// Реальное автораспределение свободных очков по приоритетам класса DS1
export function autoAllocateStats(classId) {
  const cls = getClassObj(classId);
  const next = { ...cls.stats };
  const prio = cls.autoPriority || ['vitality', 'endurance', 'strength', 'dexterity'];
  for (let i = 0; i < BONUS_STAT_POINTS; i++) {
    const key = prio[i % prio.length];
    next[key] = (next[key] || 10) + 1;
  }
  return next;
}

export function normalizeAbility(ab, fallbackImage = null) {
  if (typeof ab === 'string') {
    const name = ab.trim();
    return name ? { name, image: resolveAbilityImage(name, null, fallbackImage) } : null;
  }
  if (ab && typeof ab === 'object' && ab.name) {
    const name = String(ab.name).trim();
    return name ? { name, image: resolveAbilityImage(name, ab.image || null, fallbackImage) } : null;
  }
  return null;
}

export function normalizeCharacter(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyDraft('knight');
  const race = getRaceObj(raw.race);
  const cls = getClassObj(raw.classId);
  const isLegacy = Number(raw.schemaVersion || 0) < CHARACTER_SCHEMA_VERSION;

  // Миграция старых персонажей (до перехода на систему DS1) — полностью приводим к набору класса
  const rawStats = raw.stats || {};
  const hasDs1Keys = typeof rawStats.vitality === 'number' && typeof rawStats.endurance === 'number';
  let stats;
  if (!isLegacy && hasDs1Keys) {
    stats = {};
    STAT_META.forEach((s) => {
      const base = cls.stats[s.key];
      stats[s.key] = Math.max(base, Number(rawStats[s.key] ?? base));
    });
    if (getUsedBonusPoints(stats, cls.id) > BONUS_STAT_POINTS) {
      stats = { ...cls.stats };
    }
  } else {
    stats = { ...cls.stats };
  }

  const abilities =
    !isLegacy && Array.isArray(raw.abilities) && raw.abilities.length > 0
      ? raw.abilities.map((a) => normalizeAbility(a, cls.abilityImage)).filter(Boolean)
      : cls.abilities.map((a) => ({ ...a }));

  const inventory =
    !isLegacy && Array.isArray(raw.inventory) && raw.inventory.length > 0
      ? raw.inventory.map((i) => ({
          name: String(i.name || i),
          equipped: Boolean(i.equipped),
          image: i.image || null,
        }))
      : cls.inventory.map((i) => ({ ...i }));

  return {
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: raw.id || null,
    name: String(raw.name || ''),
    race: race.id,
    classId: cls.id,
    level: Number(isLegacy ? cls.level : raw.level || cls.level || 1),
    avatarUrl: raw.avatarUrl || '',
    appearance: String(raw.appearance || ''),
    description: String(raw.description || ''),
    stats,
    inventory,
    // Черты всегда фиксированы по расе и классу
    traits: getFixedTraits(race.id, cls.id),
    abilities,
    // Опциональная картинка новой способности/предмета, выданная Мастером в игре
    customAbilityImage: isLegacy ? null : raw.customAbilityImage || null,
    customAbilityLabel: isLegacy ? null : raw.customAbilityLabel || null,
  };
}

// 4 тематические мини-карточки для листа персонажа: Раса, Класс, Черта, Способность
export function getCharacterCardSlots(char) {
  const norm = normalizeCharacter(char);
  const race = getRaceObj(norm.race);
  const cls = getClassObj(norm.classId);
  const primaryAbility = norm.abilities[0] || { name: cls.abilities[0]?.name || 'Умение', image: cls.abilityImage };
  const isEn = state.language === 'en';

  return [
    {
      kind: isEn ? 'Race' : 'Раса',
      title: getRaceName(race.id),
      image: race.image,
      locked: true,
    },
    {
      kind: isEn ? 'Class' : 'Класс',
      title: getClassName(cls.id),
      image: cls.image,
      locked: true,
    },
    {
      kind: isEn ? 'Trait' : 'Черта',
      title: race.trait,
      image: race.traitImage,
      locked: true,
    },
    {
      kind: norm.customAbilityLabel
        ? isEn
          ? 'Master’s Gift'
          : 'Дар Мастера'
        : isEn
        ? 'Ability'
        : 'Способность',
      title: norm.customAbilityLabel || primaryAbility.name,
      image: norm.customAbilityImage || primaryAbility.image || cls.abilityImage,
      locked: false,
    },
  ];
}

function storageKey(userCode) {
  return `neuro_dnd_characters_${userCode || 'guest'}`;
}

export function loadCharacters(userCode) {
  try {
    const raw = localStorage.getItem(storageKey(userCode));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(normalizeCharacter) : [];
  } catch {
    return [];
  }
}

export function saveCharacters(userCode, list) {
  localStorage.setItem(storageKey(userCode), JSON.stringify((list || []).map(normalizeCharacter)));
}

export async function fetchAndSyncCharacters(apiClient, userCode) {
  if (!apiClient || !userCode || userCode === 'guest') {
    return loadCharacters(userCode);
  }
  const serverList = await apiClient.getCharacters();
  const normalizedServer = Array.isArray(serverList) ? serverList.map(normalizeCharacter) : [];
  if (normalizedServer.length > 0) {
    saveCharacters(userCode, normalizedServer);
    return normalizedServer;
  }

  // Если на сервере ещё нет героев, но они были в локальном кэше — мигрируем на сервер
  const localList = loadCharacters(userCode);
  if (localList.length > 0) {
    const migrated = [];
    for (const hero of localList) {
      try {
        const created = await apiClient.createCharacter(hero);
        migrated.push(normalizeCharacter(created));
      } catch {
        migrated.push(hero);
      }
    }
    saveCharacters(userCode, migrated);
    return migrated;
  }

  return [];
}

export function computeMaxHp(clsId, vitalityOrStats) {
  const cls = getClassObj(clsId);
  const vit =
    typeof vitalityOrStats === 'object' && vitalityOrStats !== null
      ? Number(vitalityOrStats.vitality ?? vitalityOrStats.constitution ?? cls.stats.vitality)
      : Number(vitalityOrStats ?? cls.stats.vitality);
  const vitBonus = (vit - 10) * 2;
  return Math.max(12, cls.baseHp + vitBonus);
}

export function buildCharacterTags(char) {
  const norm = normalizeCharacter(char);
  const race = getRaceObj(norm.race);
  const cls = getClassObj(norm.classId);
  const tags = [race.tag, cls.tag];

  const s = norm.stats || {};
  if ((s.vitality || 0) >= 14) tags.push('Стойкий');
  if ((s.strength || 0) >= 14) tags.push('Богатырь');
  if ((s.dexterity || 0) >= 14) tags.push('Клинок тени');
  if ((s.intelligence || 0) >= 14) tags.push('Мудрец');
  if ((s.faith || 0) >= 14) tags.push('Праведник');
  if ((s.attunement || 0) >= 13) tags.push('Заклинатель');
  if ((s.endurance || 0) >= 14) tags.push('Неутомимый');

  if (norm.traits[0]) tags.push(norm.traits[0]);

  return Array.from(new Set(tags)).slice(0, 7);
}

export function createEmptyDraft(classId = 'knight', raceId = 'human') {
  const race = getRaceObj(raceId);
  const cls = getClassObj(classId);
  return {
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: null,
    name: '',
    race: race.id,
    classId: cls.id,
    level: cls.level,
    avatarUrl: '',
    appearance: '',
    description: '',
    stats: { ...cls.stats },
    inventory: cls.inventory.map((i) => ({ ...i })),
    traits: getFixedTraits(race.id, cls.id),
    abilities: cls.abilities.map((a) => ({ ...a })),
    customAbilityImage: null,
    customAbilityLabel: null,
  };
}

export function applyClassAndRaceToDraft(draft, raceId, classId) {
  const race = getRaceObj(raceId ?? draft.race);
  const cls = getClassObj(classId ?? draft.classId);
  draft.schemaVersion = CHARACTER_SCHEMA_VERSION;
  draft.race = race.id;
  draft.classId = cls.id;
  draft.level = cls.level;
  draft.stats = { ...cls.stats };
  draft.inventory = cls.inventory.map((i) => ({ ...i }));
  draft.traits = getFixedTraits(race.id, cls.id);
  draft.abilities = cls.abilities.map((a) => ({ ...a }));
  draft.customAbilityImage = null;
  draft.customAbilityLabel = null;
  return draft;
}

export function getRaceName(raceId) {
  const obj = getRaceObj(raceId);
  return state.language === 'en' ? RACE_NAMES_EN[obj.id] || obj.name : obj.name;
}

export function getClassName(classId) {
  const obj = getClassObj(classId);
  return state.language === 'en' ? CLASS_NAMES_EN[obj.id] || obj.name : obj.name;
}
