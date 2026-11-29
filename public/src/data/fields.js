/*
 * Layout of the party and character records of a Wizardry 8 saved game (.SAV).
 *
 * The file is a list of segments. The one called GSTA holds the party record, then eight character records
 * and then eight smaller "extra" records, each preceded by its size (lib/SavEditor.js).
 * A character that was exported from the game (.CHR) is one character record, preceded by its size.
 *
 * Credits:
 * - Zyvr (zyvrmaccom) | https://gist.github.com/l1x/6160913
 * - anonidiot | https://github.com/anonidiot/Wizardry8Editor
 * - https://i45.narod.ru/wiz/
 *
 * Notes:
 * - Numbers are little endian; names are UTF-16.
 * - The order of characters' attributes in the file is L1-R1-L2-R2-L3-R3.
 * - An item takes 12 bytes. An empty item slot is FF FF FF FF 00 00 00 00 00 00 00 00.
 * - The party carries at most 500 items.
 * - XP tables: https://www.zimlab.com/wizardry/recovered/flamestryke/wizardry8/charinfow8/experience.html
 * - Items: https://www.tk421.net/wizardry/wiz8items.shtml
 */

// The party record grew with the patches of the game: 0x49bd bytes as the game shipped, 0x49c2 once patched.
// The file says how long it is; everything the editor reads is in the part both share.
export const PARTY_SIZE = 0x49c2
export const PARTY_MIN_SIZE = 0x1795 // Up to the end of the last thing the editor reads: the number of items.
export const CHARACTER_SIZE = 0x1862
export const CHARACTER_EXTRA_SIZE = 0x0106
export const CHARACTER_SLOTS = 8
/** Recruited characters take the first slots, the characters the player made take the rest. */
export const RECRUITED_SLOTS = 2

/**
 * The portraits a character can have, by the number the "portraitIndex" field holds: they are in one picture,
 * side by side (tools/extract-game-data.mjs).
 */
export const PORTRAITS = {count: 80, columns: 10, width: 90, height: 72, url: '/portraits/portraits.png'}

export const ITEM_SIZE = 12
export const EMPTY_ITEM_ID = -1

/** The parts of an item, from the start of its 12 bytes: [key, offset, format]. */
export const ITEM_LAYOUT = [
    ['id', 0, 'i32'],
    ['count', 4, 'u8'],
    ['charges', 5, 'u8'],
    ['identified', 6, 'u8'],
    ['flag1', 7, 'u8'],
    ['flag2', 8, 'u8'],
    ['flag3', 9, 'u8'],
    ['uncursed', 10, 'u8'],
    ['flag4', 11, 'u8'],
]

export const EQUIPMENT_SLOTS = [
    'Head', 'Misc 1', 'Misc 2', 'Cloak', 'Torso', 'Hands', 'Weapon 1 (primary)', 'Weapon 1 (secondary)',
    'Weapon 2 (primary)', 'Weapon 2 (secondary)', 'Legs', 'Feet',
]

/**
 * Lists of items: where the first one is, how many there can be and, for the party, where the number of
 * items in use is kept. The lists of a character are always full: a slot without an item holds an empty one.
 */
export const ITEM_LISTS = {
    party: {scope: 'party', offset: 0x0021, capacity: 500, counter: 0x1791},
    equipped: {scope: 'character', offset: 0x0f5d, capacity: EQUIPMENT_SLOTS.length},
    carried: {scope: 'character', offset: 0x1029, capacity: 8},
}

/** Known spells of a character: one number per spell, at this offset plus the size of a number per spell. */
export const SPELLS_OFFSET = 0x0bcd
export const SPELL_COUNT = 131

/**
 * Every field: id -> {scope, offset, format, label}, plus `units` (UTF-16 code units, the closing zero
 * included) and optionally `maxLength` for texts, and `readOnly` for the ones the editor only shows.
 * Scope "party" is relative to the party record, "character" to a character record.
 * Formats: "u8", "i32", "u32" (numbers) and "utf16".
 */
export const fields = {
    // ----- Party
    createdPartyCount: {scope: 'party', offset: 0x000d, format: 'i32', label: 'PCs in Party', readOnly: true},
    totalPartyCount: {scope: 'party', offset: 0x0015, format: 'i32', label: 'Characters in Party', readOnly: true},
    gold: {scope: 'party', offset: 0x0019, format: 'u32', label: 'Gold'},
    selectedCharIdx: {scope: 'party', offset: 0x001d, format: 'i32', label: 'Selected Character Index', readOnly: true}, // 0-7
    partyItemsCount: {scope: 'party', offset: 0x1791, format: 'i32', label: 'Items in Party Inventory', readOnly: true},
    // TODO current map (0x1900), position in map (0x22a7), heading (0x22cb), portal location

    // ----- Character: recruited or created
    inParty: {scope: 'character', offset: 0x0004, format: 'u8', label: 'In Party', readOnly: true},
    nickname: {scope: 'character', offset: 0x0005, format: 'utf16', units: 10, label: 'Nickname'},
    // The record has room for 40 characters, but the game is only known to use the first 20: longer names are
    // shown, not written.
    name: {scope: 'character', offset: 0x0019, format: 'utf16', units: 40, maxLength: 19, label: 'Name'},
    currentProfession: {scope: 'character', offset: 0x0069, format: 'i32', label: 'Profession'},
    startingProfession: {scope: 'character', offset: 0x006d, format: 'i32', label: 'Starting Profession'},
    race: {scope: 'character', offset: 0x0071, format: 'i32', label: 'Race'},
    gender: {scope: 'character', offset: 0x0075, format: 'i32', label: 'Gender'},
    portraitIndex: {scope: 'character', offset: 0x0079, format: 'i32', label: 'Portrait Index'},
    personality: {scope: 'character', offset: 0x0081, format: 'i32', label: 'Personality'},
    voice: {scope: 'character', offset: 0x0085, format: 'i32', label: 'Voice'},
    level: {scope: 'character', offset: 0x0089, format: 'i32', label: 'Total Level'},

    xp: {scope: 'character', offset: 0x09ed, format: 'u32', label: 'XP (current)'},
    xpNextLevel: {scope: 'character', offset: 0x09f1, format: 'u32', label: 'XP (to next lvl)', readOnly: true},
    xpPreviousRise: {scope: 'character', offset: 0x09f5, format: 'u32', label: 'XP (for previous level rise)'},
    killsCount: {scope: 'character', offset: 0x09f9, format: 'i32', label: 'Kills'},
    deathsCount: {scope: 'character', offset: 0x09fd, format: 'i32', label: 'Deaths'},

    poisonStrength: {scope: 'character', offset: 0x0b09, format: 'i32', label: 'Poison Strength'},
    hpMax: {scope: 'character', offset: 0x0b0d, format: 'i32', label: 'HP (max)'},
    hpCurrent: {scope: 'character', offset: 0x0b11, format: 'i32', label: 'HP (current)'}, // If dead, must be 0, or it won't be revivable
    hpDrain: {scope: 'character', offset: 0x0b15, format: 'i32', label: 'HP (drain)'}, // Negative when active
    staminaMax: {scope: 'character', offset: 0x0b19, format: 'i32', label: 'Stamina (max)'},
    staminaCurrent: {scope: 'character', offset: 0x0b1d, format: 'i32', label: 'Stamina (current)'},
    staminaDrain: {scope: 'character', offset: 0x0b21, format: 'i32', label: 'Stamina (drain)'}, // Positive when active

    // Encumbrance, in tenths of a pound
    personalLoad: {scope: 'character', offset: 0x0bb9, format: 'i32', label: 'Personal Load'},
    sharedLoad: {scope: 'character', offset: 0x0bbd, format: 'i32', label: 'Shared Load'},
    encumbrance: {scope: 'character', offset: 0x0bc1, format: 'i32', label: 'Encumbrance'},
    carryCapacity: {scope: 'character', offset: 0x0bc5, format: 'i32', label: 'Carry Capacity'},
    loadCategory: {scope: 'character', offset: 0x0bc9, format: 'i32', label: 'Load Category'}, // Encumbrance penalties for combat

    strongestRealm: {scope: 'character', offset: 0x0e7d, format: 'i32', label: 'Strongest Realm'},
    // TODO healing rate, rest rate, magic points recovery, armor class, initiative
}

const toId = label => {
    const words = label.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean)
    return words.map((word, index) => index === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase()).join('')
}

/**
 * Declares one 32 bit number per label, `step` bytes apart from `offset`.
 * @returns {string[]} The ids
 */
function run(offset, step, labels, {suffix = '', describe = label => label} = {}) {
    return labels.map((label, index) => {
        const id = toId(label) + suffix
        fields[id] = {scope: 'character', offset: offset + index * step, format: 'i32', label: describe(label)}
        return id
    })
}

/** As run(), with a second number right after each one: its modifier. @returns {{label, base, mod}[]} */
function withModifiers(offset, step, labels, suffix = '') {
    const base = run(offset, step, labels, {suffix})
    const mod = run(offset + 4, step, labels, {suffix: `${suffix}Mod`, describe: label => `${label} (mod)`})
    return labels.map((label, index) => ({label, base: base[index], mod: mod[index]}))
}

export const PROFESSIONS = [
    'Fighter', 'Lord', 'Valkyrie', 'Ranger', 'Samurai', 'Ninja', 'Monk', 'Rogue', 'Gadgeteer', 'Bard', 'Priest',
    'Alchemist', 'Bishop', 'Psionic', 'Mage',
]

export const RACES = [
    'Human', 'Elf', 'Dwarf', 'Gnome', 'Hobbit', 'Faerie', 'Lizardman', 'Dracon', 'Felpurr', 'Rawulf', 'Mook',
    'Trynnie', 'T\'Rang', 'Umpani', 'Rapax', 'Android',
]

export const GENDERS = ['Male', 'Female']

export const REALMS = ['Fire', 'Water', 'Air', 'Earth', 'Mental', 'Divine']

export const levels = run(0x008d, 4, PROFESSIONS, {suffix: 'Level', describe: label => `${label} Level`})

export const attributes = withModifiers(0x00e5, 0x14, [
    'Strength', 'Intelligence', 'Piety', 'Vitality', 'Dexterity', 'Speed', 'Senses',
])

const SKILL_STEP = 0x26

/** Skills follow each other in the record, in these groups: [{label, skills: [{label, base, mod}]}]. */
export const skillGroups = [
    ['Weapon Skills', ['Sword', 'Axe', 'Polearm', 'Mace & Flail', 'Dagger', 'Staff & Wand', 'Shield', 'Modern Weapon', 'Bow', 'Throw & Sling']],
    ['Physical Skills', ['Lock & Trap', 'Stealth', 'Music', 'Pick Pocket', 'Martial Art', 'Scouting', 'Close Combat', 'Range Combat', 'Dual Weapon']],
    ['Academic Skills', ['Critical Strike', 'Artifact', 'Mythology', 'Communication', 'Engineering']],
    ['Magic Skills', ['Wizardry', 'Divinity', 'Alchemy', 'Psionics', 'Fire Magic', 'Water Magic', 'Air Magic', 'Earth Magic', 'Mental Magic', 'Divine Magic']],
    ['Special Skills', ['Power Strike', 'Power Cast', 'Iron Will', 'Iron Skin', 'Reflextion', 'Snake Speed', 'Eagle Eye']],
].reduce((groups, [label, names]) => {
    const offset = 0x019f + groups.flatMap(group => group.skills).length * SKILL_STEP
    return [...groups, {label, skills: withModifiers(offset, SKILL_STEP, names)}]
}, [])

export const conditions = run(0x0a01, 4, [
    'Normal', 'Drained', 'Diseased', 'Irritated', 'Nauseated', 'Slowed', 'Afraid', 'Poisoned', 'Silenced', 'Hexed',
    'Enthralled', 'Insane', 'Blind', 'Turncoat', 'Webbed', 'Asleep', 'Paralyzed', 'Unconscious', 'Dead', 'Missing',
], {suffix: 'Condition'})

/** Spell points per realm (the game calculates them). */
export const spellPoints = REALMS.map((label, index) => {
    const [max] = run(0x0b25 + index * 4, 4, [label], {suffix: 'SpellPointsMax', describe: realm => `${realm} Spell Points (max)`})
    const [current] = run(0x0b45 + index * 4, 4, [label], {suffix: 'SpellPointsCurrent', describe: realm => `${realm} Spell Points (current)`})
    return {label, max, current}
})

export const knownSpellCounts = run(0x0e5d, 4, REALMS, {suffix: 'SpellsKnown', describe: realm => `Known ${realm} Spells`})

export const spellResistances = withModifiers(0x0edd, 0x10, REALMS, 'Resistance')
