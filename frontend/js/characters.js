export const RACES = [
  { id: 'human', name: 'Человек', tag: 'Человек', bonus: 'Универсальный путник' },
  { id: 'elf', name: 'Эльф', tag: 'Эльф', bonus: '+2 Ловкость' },
  { id: 'dwarf', name: 'Дварф', tag: 'Дварф', bonus: '+2 Выносливость' },
  { id: 'hollow', name: 'Опустошённый', tag: 'Нежить', bonus: 'Стойкость к проклятиям' },
  { id: 'tiefling', name: 'Тифлинг', tag: 'Тифлинг', bonus: '+2 Харизма' },
  { id: 'halforc', name: 'Полуорк', tag: 'Полуорк', bonus: '+2 Сила' },
];

export const CLASSES = [
  {
    id: 'knight',
    name: 'Рыцарь Пепла',
    tag: 'Воин',
    baseHp: 24,
    stats: { strength: 15, dexterity: 10, constitution: 14, intelligence: 9, wisdom: 11, charisma: 11 },
    inventory: [
      { name: 'Побитый шлем', equipped: true },
      { name: 'Длинный клинок', equipped: true },
      { name: 'Стальные перчатки', equipped: true },
      { name: 'Фляга с углями', equipped: false },
    ],
    abilities: ['Парирование', 'Стойка щита', 'Разжечь костёр'],
    traits: ['Упрямство в бою', 'Бдителен в темноте'],
  },
  {
    id: 'pyromancer',
    name: 'Пиромант',
    tag: 'Пламя',
    baseHp: 18,
    stats: { strength: 10, dexterity: 11, constitution: 12, intelligence: 14, wisdom: 13, charisma: 10 },
    inventory: [
      { name: 'Перчатка пиромантии', equipped: true },
      { name: 'Рваная мантия пепла', equipped: true },
      { name: 'Топор странника', equipped: false },
    ],
    abilities: ['Огненный шар', 'Вспышка пепла', 'Сопротивление жару'],
    traits: ['Тяга к огню', 'Говорит с углями'],
  },
  {
    id: 'ranger',
    name: 'Следопыт',
    tag: 'Охотник',
    baseHp: 20,
    stats: { strength: 11, dexterity: 16, constitution: 12, intelligence: 10, wisdom: 13, charisma: 8 },
    inventory: [
      { name: 'Тисовый лук', equipped: true },
      { name: 'Плащ с капюшоном', equipped: true },
      { name: 'Охотничий кинжал', equipped: true },
      { name: 'Масляный фонарь', equipped: false },
    ],
    abilities: ['Меткий выстрел', 'Бесшумный шаг', 'Выслеживание'],
    traits: ['Не доверяет сундукам', 'Одиночка'],
  },
  {
    id: 'sorcerer',
    name: 'Чародей',
    tag: 'Тайная магия',
    baseHp: 16,
    stats: { strength: 8, dexterity: 11, constitution: 10, intelligence: 16, wisdom: 14, charisma: 11 },
    inventory: [
      { name: 'Посох лунного кристалла', equipped: true },
      { name: 'Потёртый гримуар', equipped: true },
      { name: 'Кольцо концентрации', equipped: false },
    ],
    abilities: ['Стрела души', 'Магический щит', 'Чтение рун'],
    traits: ['Холодный расчёт', 'Одержим древними знаниями'],
  },
  {
    id: 'cleric',
    name: 'Клирик',
    tag: 'Чудеса',
    baseHp: 21,
    stats: { strength: 12, dexterity: 9, constitution: 13, intelligence: 10, wisdom: 16, charisma: 12 },
    inventory: [
      { name: 'Боевая булава', equipped: true },
      { name: 'Колокольчик талисман', equipped: true },
      { name: 'Священная реликвия', equipped: false },
    ],
    abilities: ['Исцеление ран', 'Молния копья', 'Изгнание нежити'],
    traits: ['Хранит обет', 'Сострадателен к павшим'],
  },
  {
    id: 'rogue',
    name: 'Вор теней',
    tag: 'Скрытность',
    baseHp: 18,
    stats: { strength: 9, dexterity: 16, constitution: 10, intelligence: 12, wisdom: 10, charisma: 14 },
    inventory: [
      { name: 'Парные кинжалы', equipped: true },
      { name: 'Отмычки мастера', equipped: true },
      { name: 'Дымовая склянка', equipped: false },
    ],
    abilities: ['Удар в спину', 'Взлом замков', 'Уклонение'],
    traits: ['Быстрые руки', 'Всегда ищет запасной выход'],
  },
];

export const STAT_META = [
  { key: 'strength', label: 'Сила' },
  { key: 'dexterity', label: 'Ловкость' },
  { key: 'constitution', label: 'Выносливость' },
  { key: 'intelligence', label: 'Интеллект' },
  { key: 'wisdom', label: 'Мудрость' },
  { key: 'charisma', label: 'Харизма' },
];

export const TOTAL_STAT_POINTS = 74;

function storageKey(userCode) {
  return `neuro_dnd_characters_${userCode || 'guest'}`;
}

export function loadCharacters(userCode) {
  try {
    const raw = localStorage.getItem(storageKey(userCode));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCharacters(userCode, list) {
  localStorage.setItem(storageKey(userCode), JSON.stringify(list));
}

export function computeMaxHp(clsId, constitution) {
  const cls = CLASSES.find((c) => c.id === clsId) || CLASSES[0];
  const conMod = Math.floor((Number(constitution || 10) - 10) / 2);
  return Math.max(10, cls.baseHp + conMod * 3);
}

export function buildCharacterTags(char) {
  const tags = [];
  const race = RACES.find((r) => r.id === char.race);
  const cls = CLASSES.find((c) => c.id === char.classId);

  if (race) tags.push(race.tag);
  if (cls) tags.push(cls.tag);

  const s = char.stats || {};
  if ((s.strength || 0) >= 15) tags.push('Богатырь');
  if ((s.dexterity || 0) >= 15) tags.push('Тень');
  if ((s.constitution || 0) >= 15) tags.push('Несокрушимый');
  if ((s.intelligence || 0) >= 15) tags.push('Мудрец');
  if ((s.wisdom || 0) >= 15) tags.push('Провидец');
  if ((s.charisma || 0) >= 15) tags.push('Дипломат');

  if ((char.inventory || []).length >= 5) tags.push('Снаряжён');
  if ((char.traits || []).length > 0) {
    const firstWord = char.traits[0].trim().split(/\s+/)[0];
    if (firstWord && firstWord.length >= 4 && !tags.includes(firstWord)) {
      tags.push(firstWord);
    }
  }

  return Array.from(new Set(tags)).slice(0, 7);
}

export function createEmptyDraft(classId = 'knight') {
  const cls = CLASSES.find((c) => c.id === classId) || CLASSES[0];
  return {
    id: null,
    name: '',
    race: 'human',
    classId: cls.id,
    level: 1,
    avatarUrl: '',
    description: '',
    stats: { ...cls.stats },
    inventory: cls.inventory.map((i) => ({ ...i })),
    traits: [...cls.traits],
    abilities: [...cls.abilities],
  };
}

export function getRaceName(raceId) {
  return (RACES.find((r) => r.id === raceId) || RACES[0]).name;
}

export function getClassName(classId) {
  return (CLASSES.find((c) => c.id === classId) || CLASSES[0]).name;
}
