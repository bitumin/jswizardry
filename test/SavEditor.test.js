import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SavEditor} from '../public/src/lib/SavEditor.js'
import {
    attributes, CHARACTER_EXTRA_SIZE, CHARACTER_SIZE, CHARACTER_SLOTS, conditions, fields, ITEM_LISTS, ITEM_SIZE, levels,
    PARTY_SIZE, PORTRAITS, skillGroups, SPELL_COUNT, SPELLS_OFFSET, spellResistances,
} from '../public/src/data/fields.js'
import {existsSync} from 'node:fs'
import {spells} from '../public/src/data/spells.js'
import {items} from '../public/src/data/items.js'

const PARTY_SEGMENT_SIZE = 4 + PARTY_SIZE + CHARACTER_SLOTS * (4 + CHARACTER_SIZE) + CHARACTER_SLOTS * (4 + CHARACTER_EXTRA_SIZE)
const EMPTY_ITEM = [0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0]

/**
 * Builds a saved game: a segment of filler, the party segment and a GVER segment, as the game orders them.
 * Characters are {slot, nickname, name}; items are arrays of 12 bytes.
 * @returns {{bytes: Uint8Array, party: number, characters: number[], gver: number}} The file and where things are in it.
 */
function buildSav({signature = 'RIFF', characters = [], partyItems = [], created = 0, total = created, filler = 37, partySize = PARTY_SIZE} = {}) {
    const segments = [['LVLS', filler], ['GSTA', PARTY_SEGMENT_SIZE - PARTY_SIZE + partySize], ['GVER', 8]]
    const bytes = new Uint8Array(14 + segments.reduce((size, [, length]) => size + 10 + length, 0))
    const view = new DataView(bytes.buffer)
    const ascii = (offset, text) => [...text].forEach((char, i) => bytes[offset + i] = char.charCodeAt(0))
    const utf16 = (offset, text) => [...text].forEach((char, i) => view.setUint16(offset + i * 2, char.charCodeAt(0), true))

    ascii(0, signature)
    view.setInt32(6, bytes.length - 10, true)
    view.setInt32(10, segments.length, true)
    const where = {}
    let offset = 14
    for (const [code, size] of segments) {
        ascii(offset, code)
        view.setInt32(offset + 6, size, true)
        where[code] = offset
        offset += 10 + size
    }

    const party = where.GSTA + 10 + 4
    view.setUint32(party - 4, partySize, true)
    view.setInt32(party + 0x0d, created, true)
    view.setInt32(party + 0x15, total, true)
    view.setUint32(party + 0x19, 1234, true)
    for (let i = 0; i < 500; i++) {
        bytes.set(partyItems[i] ?? EMPTY_ITEM, party + 0x21 + i * ITEM_SIZE)
    }
    view.setInt32(party + 0x1791, partyItems.length, true)

    const records = []
    for (let slot = 0; slot < CHARACTER_SLOTS; slot++) {
        const record = party + partySize + slot * (4 + CHARACTER_SIZE) + 4
        view.setUint32(record - 4, CHARACTER_SIZE, true)
        records.push(record)
        for (const list of [ITEM_LISTS.equipped, ITEM_LISTS.carried]) {
            for (let i = 0; i < list.capacity; i++) {
                bytes.set(EMPTY_ITEM, record + list.offset + i * ITEM_SIZE)
            }
        }
    }
    const extras = records.at(-1) + CHARACTER_SIZE
    for (let slot = 0; slot < CHARACTER_SLOTS; slot++) {
        view.setUint32(extras + slot * (4 + CHARACTER_EXTRA_SIZE), CHARACTER_EXTRA_SIZE, true)
    }
    for (const {slot, nickname = '', name = ''} of characters) {
        bytes[records[slot] + 4] = 1
        utf16(records[slot] + 0x05, nickname)
        utf16(records[slot] + 0x19, name)
    }
    return {bytes, party, characters: records, gver: where.GVER}
}

const cast = [
    {slot: 0, nickname: 'Vi', name: 'Vi Domina'},
    {slot: 2, nickname: 'Anna', name: 'Anna the Bold'},
    {slot: 3, nickname: 'Bob', name: 'Robert'},
]
const partyOfThree = () => buildSav({characters: cast, created: 2, total: 3})

test('rejects anything that is not a saved game', () => {
    assert.equal(new SavEditor(new Uint8Array(0)).isValid, false)
    assert.equal(new SavEditor(new Uint8Array(4096)).isValid, false)
    const {bytes} = partyOfThree()
    assert.equal(new SavEditor(bytes).isValid, true)
    assert.equal(new SavEditor(bytes.buffer).isValid, true)

    const wrongSignature = bytes.slice()
    wrongSignature[0] = 0x58
    assert.equal(new SavEditor(wrongSignature).isValid, false)

    const noParty = bytes.slice()
    noParty[14 + 10 + 37] = 0x58 // "XSTA"
    assert.equal(new SavEditor(noParty).isValid, false)
    assert.throws(() => new SavEditor(noParty).read('gold'), /Not a saved game/)
})

test('rejects truncated or inconsistent files instead of reading out of bounds', () => {
    const {bytes, characters} = partyOfThree()
    for (const length of [8, 14, 30, 14 + 10 + 37 + 10 + 100, bytes.length - 2000, characters[7] + 10]) {
        assert.equal(new SavEditor(bytes.slice(0, length)).isValid, false, `cut at ${length}`)
    }
    const view = offset => new DataView(bytes.buffer).getInt32(offset, true)
    const patched = (offset, value) => {
        const copy = bytes.slice()
        new DataView(copy.buffer).setInt32(offset, value, true)
        return new SavEditor(copy).isValid
    }
    assert.equal(patched(10, 0), false, 'no segments')
    assert.equal(patched(10, 2 ** 30), false, 'absurd number of segments')
    assert.equal(patched(14 + 6, -5), false, 'negative segment size')
    assert.equal(patched(14 + 6, view(14 + 6) + 2 ** 24), false, 'segment larger than the file')
    assert.equal(patched(characters[5] - 4, CHARACTER_SIZE + 1), false, 'character record of another size')
})

test('finds the characters where the previous version of the editor did', () => {
    // It looked for the GVER segment and counted back from it; its fields started 5 bytes into the record.
    const {characters, gver} = partyOfThree()
    assert.equal(characters[0] + 5, gver - 0xcb77)
    assert.equal(characters[1] - characters[0], 0x1866)
})

test('accepts the files of Wizardry 1.2.8', () => {
    const editor = new SavEditor(buildSav({signature: 'WIZ8', characters: cast, created: 2, total: 3}).bytes)
    assert.equal(editor.isValid, true)
    assert.equal(editor.variant, '1.2.8')
    assert.equal(new SavEditor(partyOfThree().bytes).variant, 'original')
})

test('lists the slots in use: recruited characters first', () => {
    assert.deepEqual(new SavEditor(partyOfThree().bytes).slots, [0, 2, 3])
    assert.deepEqual(new SavEditor(buildSav({created: 6, total: 8}).bytes).slots, [0, 1, 2, 3, 4, 5, 6, 7])
    assert.deepEqual(new SavEditor(buildSav({created: 1, total: 1}).bytes).slots, [2])
    assert.deepEqual(new SavEditor(buildSav({created: 99, total: -4}).bytes).slots, [2, 3, 4, 5, 6, 7], 'nonsense counts')
})

test('reads party and character fields', () => {
    const {bytes, characters} = partyOfThree()
    const view = new DataView(bytes.buffer)
    view.setInt32(characters[2] + 0x69, 4, true) // Samurai
    view.setInt32(characters[2] + 0xe5, 77, true) // Strength
    view.setInt32(characters[2] + 0x0b15, -3, true) // HP drain
    view.setUint32(characters[2] + 0x09ed, 4000000000, true) // XP
    const editor = new SavEditor(bytes)
    assert.equal(editor.read('gold'), 1234)
    assert.equal(editor.read('totalPartyCount'), 3)
    assert.equal(editor.read('nickname', 0), 'Vi')
    assert.equal(editor.read('name', 2), 'Anna the Bold')
    assert.equal(editor.read('nickname', 5), '')
    assert.equal(editor.read('inParty', 2), 1)
    assert.equal(editor.read('currentProfession', 2), 4)
    assert.equal(editor.read('strength', 2), 77)
    assert.equal(editor.read('strength', 3), 0)
    assert.equal(editor.read('hpDrain', 2), -3)
    assert.equal(editor.read('xp', 2), 4000000000)
})

test('writes values in place and leaves the rest of the file untouched', () => {
    const {bytes, party, characters} = partyOfThree()
    const original = bytes.slice()
    const editor = new SavEditor(bytes)
    assert.equal(editor.write('gold', 999999), true)
    assert.equal(editor.write('psionicsMod', '12', 3), true)
    assert.equal(editor.write('samuraiLevel', 7, 2), true)
    assert.equal(editor.read('gold'), 999999)
    assert.equal(editor.read('psionicsMod', 3), 12)
    assert.equal(editor.read('psionicsMod', 2), 0, 'other characters are not touched')

    const changed = [...bytes].flatMap((byte, offset) => byte === original[offset] ? [] : [offset])
    assert.deepEqual(changed, [party + 0x19, party + 0x1a, party + 0x1b, characters[2] + 0x9d, characters[3] + 0x5a5])
    assert.equal(editor.toUint8Array(), bytes, 'edits are made in place')
})

test('clamps out of range values and refuses non numbers', () => {
    const editor = new SavEditor(partyOfThree().bytes)
    editor.write('gold', -5)
    assert.equal(editor.read('gold'), 0)
    editor.write('gold', 2 ** 40)
    assert.equal(editor.read('gold'), 2 ** 32 - 1)
    editor.write('strength', 2 ** 40, 2)
    assert.equal(editor.read('strength', 2), 2 ** 31 - 1)
    editor.write('strength', 55.9, 2)
    assert.equal(editor.read('strength', 2), 55)
    for (const junk of ['', 'abc', '12abc', '1e3', NaN, Infinity, null, undefined]) {
        assert.equal(editor.write('strength', junk, 2), false, `${junk} is not a number`)
    }
    assert.equal(editor.read('strength', 2), 55)
    assert.deepEqual(editor.range('gold'), {min: 0, max: 2 ** 32 - 1})
    assert.throws(() => editor.range('name'), /not a number/)
})

test('refuses unknown or read only fields and invalid slots', () => {
    const editor = new SavEditor(partyOfThree().bytes)
    assert.throws(() => editor.read('nope'), /Unknown field/)
    assert.throws(() => editor.write('constructor', 1, 2), /Unknown field/)
    assert.throws(() => editor.write('totalPartyCount', 5), /read only/)
    assert.throws(() => editor.write('xpNextLevel', 5, 2), /read only/)
    for (const slot of [undefined, -1, 8, 1.5, '2']) {
        assert.throws(() => editor.read('strength', slot), /Invalid character slot/)
    }
})

test('renames characters, keeping what follows the name in the record', () => {
    const {bytes, characters} = partyOfThree()
    const editor = new SavEditor(bytes)
    assert.equal(editor.write('nickname', 'Zoë', 2), true)
    assert.equal(editor.read('nickname', 2), 'Zoë')
    assert.equal(editor.read('name', 2), 'Anna the Bold')
    assert.equal(editor.write('name', 'Al', 2), true)
    assert.equal(editor.read('name', 2), 'Al')
    // The rest of the old name is still there after the closing zero: the game ignores it, so the editor does too.
    assert.equal(bytes[characters[2] + 0x19 + 6], 'a'.charCodeAt(0))

    assert.equal(editor.write('nickname', '123456789', 2), true)
    assert.equal(editor.write('nickname', '1234567890', 2), false, 'no room for the closing zero')
    assert.equal(editor.write('nickname', '', 2), false)
    assert.equal(editor.write('nickname', 'a\nb', 2), false)
    assert.equal(editor.write('name', 'x'.repeat(19), 2), true)
    assert.equal(editor.write('name', 'x'.repeat(20), 2), false)
    assert.equal(editor.read('nickname', 2), '123456789')
})

test('teaches and forgets spells', () => {
    const {bytes, characters} = partyOfThree()
    const editor = new SavEditor(bytes)
    assert.equal(editor.knowsSpell(5, 2), false)
    editor.setSpell(5, true, 2)
    editor.setSpell(SPELL_COUNT, true, 2)
    assert.equal(editor.knowsSpell(5, 2), true)
    assert.equal(bytes[characters[2] + SPELLS_OFFSET + 5 * 4], 1)
    assert.equal(bytes[characters[2] + SPELLS_OFFSET + SPELL_COUNT * 4], 1)
    editor.setSpell(5, false, 2)
    assert.equal(editor.knowsSpell(5, 2), false)
    assert.throws(() => editor.knowsSpell(0, 2), /Invalid spell/)
    assert.throws(() => editor.setSpell(SPELL_COUNT + 1, true, 2), /Invalid spell/)
})

test('keeps one byte per spell in Wizardry 1.2.8 files', () => {
    const {bytes, characters} = buildSav({signature: 'WIZ8', characters: cast, created: 2, total: 3})
    const editor = new SavEditor(bytes)
    bytes[characters[2] + SPELLS_OFFSET + 7] = 0xff // Learnable, not known
    assert.equal(editor.knowsSpell(7, 2), false)
    editor.setSpell(7, true, 2)
    assert.equal(bytes[characters[2] + SPELLS_OFFSET + 7], 1)
    assert.equal(bytes[characters[2] + SPELLS_OFFSET + 8], 0, 'the next spell is not touched')
    editor.setSpell(7, false, 2)
    assert.equal(bytes[characters[2] + SPELLS_OFFSET + 7], 0xff)
})

test('reads and changes the items of the party', () => {
    const {bytes, party} = buildSav({
        characters: cast, created: 2, total: 3,
        partyItems: [[7, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0], [0x32, 0x03, 0, 0, 5, 9, 0, 1, 2, 3, 1, 4]],
    })
    const editor = new SavEditor(bytes)
    assert.equal(editor.itemCount('party'), 2)
    assert.equal(editor.itemCapacity('party'), 500)
    assert.deepEqual(editor.readItem('party', 1), {
        id: 0x332, count: 5, charges: 9, identified: 0, flag1: 1, flag2: 2, flag3: 3, uncursed: 1, flag4: 4,
    })
    assert.equal(editor.readItems('party').length, 2)

    assert.equal(editor.writeItem('party', 1, {count: 300, identified: 1}), true)
    assert.deepEqual([editor.readItem('party', 1).count, editor.readItem('party', 1).identified], [255, 1])
    assert.equal(editor.readItem('party', 1).id, 0x332, 'parts that are not given stay')
    assert.equal(editor.writeItem('party', 1, {id: 'sword'}), false)
    assert.throws(() => editor.readItem('party', 2), /Invalid item/)
    assert.throws(() => editor.readItem('bank', 0), /Unknown item list/)

    assert.equal(editor.addPartyItem({id: 3, count: 2}), 2)
    assert.equal(editor.itemCount('party'), 3)
    assert.deepEqual(editor.readItem('party', 2), {
        id: 3, count: 2, charges: 0, identified: 1, flag1: 0, flag2: 0, flag3: 0, uncursed: 0, flag4: 0,
    })
    assert.equal(editor.addPartyItem({id: 'x'}), -1)

    editor.removeItem('party', 0)
    assert.equal(editor.itemCount('party'), 2)
    assert.deepEqual(editor.readItems('party').map(item => item.id), [0x332, 3])
    assert.deepEqual([...bytes.subarray(party + 0x21 + 2 * ITEM_SIZE, party + 0x21 + 3 * ITEM_SIZE)], EMPTY_ITEM)
    assert.equal(new DataView(bytes.buffer).getInt32(party + 0x1791, true), 2)
})

test('never puts more items in the party inventory than it has room for', () => {
    const {bytes, party} = partyOfThree()
    const editor = new SavEditor(bytes)
    const after = bytes.slice(party + 0x1791 + 4)
    for (let i = 0; i < 500; i++) {
        assert.equal(editor.addPartyItem({id: i}), i)
    }
    assert.equal(editor.addPartyItem({id: 1}), -1)
    assert.equal(editor.itemCount('party'), 500)
    assert.deepEqual(bytes.slice(party + 0x1791 + 4), after, 'nothing past the inventory was written')
    editor.removeItem('party', 499)
    editor.removeItem('party', 0)
    assert.equal(editor.itemCount('party'), 498)
    assert.equal(editor.readItem('party', 0).id, 1)
    assert.deepEqual(bytes.slice(party + 0x1791 + 4), after)
})

test('reads and changes the items of a character', () => {
    const {bytes, characters} = partyOfThree()
    const editor = new SavEditor(bytes)
    assert.equal(editor.itemCount('equipped', 2), 12)
    assert.equal(editor.itemCount('carried', 2), 8)
    assert.equal(editor.readItem('equipped', 0, 2).id, -1)

    editor.writeItem('equipped', 11, {id: 0x331, count: 1, identified: 1}, 2)
    editor.writeItem('carried', 7, {id: 4, count: 3}, 2)
    assert.equal(new DataView(bytes.buffer).getInt32(characters[2] + 0x0f5d + 11 * 12, true), 0x331)
    assert.equal(new DataView(bytes.buffer).getInt32(characters[2] + 0x1029 + 7 * 12, true), 4)
    assert.equal(editor.readItem('carried', 7, 3).id, -1, 'other characters are not touched')

    editor.removeItem('carried', 7, 2)
    assert.deepEqual([...bytes.subarray(characters[2] + 0x1029 + 7 * 12, characters[2] + 0x1029 + 8 * 12)], EMPTY_ITEM)
    assert.equal(editor.itemCount('carried', 2), 8, 'a character always has all of its slots')
    assert.throws(() => editor.readItem('carried', 8, 2), /Invalid item/)
    assert.throws(() => editor.readItem('carried', 0), /Invalid character slot/)
})

test('no two fields share a byte, and all of them are inside their record', () => {
    const sizes = {u8: 1, i32: 4, u32: 4}
    const owners = {party: new Map(), character: new Map()}
    const recordSizes = {party: PARTY_SIZE, character: CHARACTER_SIZE}
    const claim = (scope, id, offset, size) => {
        assert.ok(offset >= 0 && offset + size <= recordSizes[scope], `${id} is inside the ${scope} record`)
        for (let at = offset; at < offset + size; at++) {
            assert.equal(owners[scope].get(at), undefined, `${id} overlaps ${owners[scope].get(at)} at 0x${at.toString(16)}`)
            owners[scope].set(at, id)
        }
    }
    for (const [id, field] of Object.entries(fields)) {
        if (id === 'partyItemsCount') {
            continue // Claimed below, as the counter of the party items.
        }
        claim(field.scope, id, field.offset, field.format === 'utf16' ? field.units * 2 : sizes[field.format])
    }
    for (const [name, list] of Object.entries(ITEM_LISTS)) {
        claim(list.scope, `${name} items`, list.offset, list.capacity * ITEM_SIZE)
        if (list.counter !== undefined) {
            claim(list.scope, `${name} counter`, list.counter, 4)
        }
    }
    claim('character', 'spells', SPELLS_OFFSET + 4, SPELL_COUNT * 4)
})

test('field groups are where the format puts them', () => {
    assert.equal(levels.length, 15)
    assert.equal(fields.mageLevel.offset, 0xc5)
    assert.equal(attributes.length, 7)
    assert.equal(fields.sensesMod.offset, 0x161)
    const skills = skillGroups.flatMap(group => group.skills)
    assert.equal(skills.length, 41)
    assert.equal(fields.sword.offset, 0x19f)
    assert.equal(fields.psionics.offset, 0x5a1)
    assert.equal(fields.psionicsMod.offset, 0x5a5, 'used to be 0x100 further, inside another skill')
    assert.equal(fields.eagleEye.offset, 0x78f)
    assert.equal(conditions.length, 20)
    assert.equal(fields.missingCondition.offset, 0xa4d)
    assert.equal(fields[spellResistances.at(-1).mod].offset, 0xf31)
})

test('spell and item tables fit the format', () => {
    for (const [id, spell] of Object.entries(spells)) {
        assert.ok(Number(id) >= 1 && Number(id) <= SPELL_COUNT, `spell ${id} has a place in the record`)
        assert.ok(spell.name && ['Fire', 'Water', 'Air', 'Earth', 'Mental', 'Divine'].includes(spell.realm))
    }
    assert.equal(Object.keys(items).length, 819)
    assert.equal(items[0], 'Dagger')
})

test('opens the saved games of the game as it shipped, whose party record is shorter', () => {
    const {bytes, characters} = buildSav({characters: cast, created: 2, total: 3, partySize: 0x49bd})
    const editor = new SavEditor(bytes)
    assert.equal(editor.isValid, true)
    assert.equal(editor.read('gold'), 1234)
    assert.equal(editor.read('nickname', 2), 'Anna')
    editor.write('strength', 60, 3)
    assert.equal(new DataView(bytes.buffer).getInt32(characters[3] + 0xe5, true), 60)

    const tooShort = buildSav({characters: cast, created: 2, total: 3, partySize: 0x1700})
    assert.equal(new SavEditor(tooShort.bytes).isValid, false, 'a party record without room for its items')
})

test('opens a character that the game exported', () => {
    const {bytes: save, characters} = partyOfThree()
    const file = save.slice(characters[2] - 4, characters[2] + CHARACTER_SIZE)
    const editor = new SavEditor(file)
    assert.equal(editor.isValid, true)
    assert.equal(editor.hasParty, false)
    assert.equal(new SavEditor(save).hasParty, true)
    assert.deepEqual(editor.slots, [0])
    assert.equal(editor.read('nickname', 0), 'Anna')
    assert.equal(editor.write('piety', 70, 0), true)
    assert.equal(editor.read('piety', 0), 70)
    assert.equal(editor.itemCount('carried', 0), 8)
    assert.throws(() => editor.read('gold'), /no party/)
    assert.throws(() => editor.itemCount('party'), /no party/)
    assert.throws(() => editor.read('nickname', 1), /Invalid character slot/)
    assert.equal(new SavEditor(file.subarray(0, file.length - 1)).isValid, false)
})

test('the portraits are laid out as the page expects', () => {
    assert.equal(PORTRAITS.count, 80)
    assert.equal(PORTRAITS.count % PORTRAITS.columns, 0)
    assert.ok(existsSync(new URL(`../public${PORTRAITS.url}`, import.meta.url)))
})
