import {
    CHARACTER_SIZE, CHARACTER_SLOTS, EMPTY_ITEM_ID, fields, ITEM_LAYOUT, ITEM_LISTS, ITEM_SIZE, PARTY_MIN_SIZE,
    RECRUITED_SLOTS, SPELL_COUNT, SPELLS_OFFSET,
} from '../data/fields.js'

// The original game writes "RIFF" files; the Wizardry 1.2.8 fan patch writes the same layout as "WIZ8".
const SIGNATURES = {RIFF: 'original', WIZ8: '1.2.8'}
const DIRECTORY_OFFSET = 10 // Signature, two bytes, size of the data, number of segments.
const SEGMENT_HEADER_SIZE = 10 // Code, two bytes, size.
const PARTY_SEGMENT = 'GSTA'
const MAX_SEGMENTS = 100000 // Sanity bound: a save has a few hundred.

// 1.2.8 made room for more spells by keeping one byte per spell instead of four.
const SPELL_FORMATS = {original: 'i32', '1.2.8': 'u8'}
const SPELL_KNOWN = 1
// In 1.2.8 a spell the character could learn but does not know is 0xff; 0 is one that is out of reach.
const SPELL_UNKNOWN = {original: 0, '1.2.8': 0xff}

// format -> [size in bytes, signed]
const INTEGERS = {
    u8: [1, false],
    i32: [4, true], u32: [4, false],
}

function getField(fieldId) {
    const field = Object.hasOwn(fields, fieldId) ? fields[fieldId] : undefined
    if (!field) {
        throw new Error(`Unknown field ${fieldId}`)
    }
    return field
}

function range(format) {
    const [size, signed] = INTEGERS[format]
    const span = 2 ** (size * 8)
    return signed ? {min: -span / 2, max: span / 2 - 1} : {min: 0, max: span - 1}
}

/** @returns {number} NaN for anything that is not a whole number written in digits. */
const toNumber = value => typeof value === 'number' ? value : /^\s*[-+]?\d+\s*$/.test(String(value)) ? Number(value) : NaN

/**
 * Reads and edits a Wizardry 8 saved game (.SAV), or a character that was exported from the game (.CHR): a file
 * with one character and no party, whose character is in slot 0.
 *
 * The party and its characters are fixed-size records inside one segment of the file, so every field
 * (data/fields.js) and every item is overwritten in place, and anything this class does not know about is
 * carried over untouched. The party inventory has room for 500 items: adding and removing them moves items
 * inside that room, never the rest of the file.
 *
 * Characters are addressed by their slot (0 to 7): recruited characters use the first two, the characters the
 * player made the other six.
 */
export class SavEditor {
    #bytes
    #view
    #variant = ''
    #party = -1 // Offset of the party record.
    #characters = [] // Offset of every character record.
    #isValid = false

    /**
     * @param {ArrayBuffer|Uint8Array} data Contents of the SAV file. Edits are made in place.
     */
    constructor(data) {
        this.#bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
        this.#view = new DataView(this.#bytes.buffer, this.#bytes.byteOffset, this.#bytes.byteLength)
        this.#isValid = this.#parse()
    }

    /** @returns {boolean} */
    get isValid() {
        return this.#isValid
    }

    /** @returns {boolean} Whether the file has a party: gold and a shared inventory. An exported character has none. */
    get hasParty() {
        return this.#party !== -1
    }

    /** @returns {'original'|'1.2.8'|''} Which version of the game wrote the file. */
    get variant() {
        return this.#variant
    }

    /** @returns {Uint8Array} The (edited) file contents. */
    toUint8Array() {
        return this.#bytes
    }

    /** @returns {number[]} The slots that hold a character of the party: recruited ones first. */
    get slots() {
        this.#requireValid()
        if (!this.hasParty) {
            return [0]
        }
        const created = Math.min(Math.max(0, this.read('createdPartyCount')), CHARACTER_SLOTS - RECRUITED_SLOTS)
        const recruited = Math.min(Math.max(0, this.read('totalPartyCount') - created), RECRUITED_SLOTS)
        return [
            ...Array.from({length: recruited}, (_, index) => index),
            ...Array.from({length: created}, (_, index) => RECRUITED_SLOTS + index),
        ]
    }

    // --- Fields ---

    /**
     * @param {string} fieldId Key of data/fields.js
     * @param {number} [slot] Required for the fields of a character
     * @returns {number|string}
     */
    read(fieldId, slot) {
        const field = getField(fieldId)
        const offset = this.#base(field.scope, slot) + field.offset
        return field.format === 'utf16' ? this.#getText(offset, field.units) : this.#getInteger(offset, field.format)
    }

    /** @returns {{min: number, max: number}} What a numeric field can hold. */
    range(fieldId) {
        const field = getField(fieldId)
        if (!INTEGERS[field.format]) {
            throw new Error(`Field ${fieldId} is not a number`)
        }
        return range(field.format)
    }

    /**
     * Writes a field. Out of range numbers are clamped to what the field can hold.
     * @returns {boolean} False (and nothing written) when the value is not a number, or is a text that is
     *     empty or does not fit.
     */
    write(fieldId, value, slot) {
        const field = getField(fieldId)
        if (field.readOnly) {
            throw new Error(`Field ${fieldId} is read only`)
        }
        const offset = this.#base(field.scope, slot) + field.offset
        return field.format === 'utf16'
            ? this.#setText(offset, field.units, field.maxLength ?? field.units - 1, value)
            : this.#setInteger(offset, field.format, value)
    }

    // --- Known spells ---

    /** @returns {boolean} */
    knowsSpell(spellId, slot) {
        return this.#getInteger(this.#spellOffset(spellId, slot), SPELL_FORMATS[this.#variant]) === SPELL_KNOWN
    }

    /** Teaches a spell to a character, or makes them forget it. */
    setSpell(spellId, known, slot) {
        const value = known ? SPELL_KNOWN : SPELL_UNKNOWN[this.#variant]
        this.#setInteger(this.#spellOffset(spellId, slot), SPELL_FORMATS[this.#variant], value)
    }

    // --- Items ---
    // Lists: "party" (the shared inventory), "equipped" and "carried" (of a character; always full, a slot
    // without an item holds an empty one).

    /** @returns {number} How many items the list holds now. */
    itemCount(list, slot) {
        const {counter, capacity} = this.#itemList(list)
        if (counter === undefined) {
            return capacity
        }
        return Math.min(capacity, Math.max(0, this.#getInteger(this.#base('party', slot) + counter, 'i32')))
    }

    /** @returns {number} How many items the list has room for. */
    itemCapacity(list) {
        return this.#itemList(list).capacity
    }

    /** @returns {{id: number, count: number, charges: number, identified: number, uncursed: number, flag1: number, flag2: number, flag3: number, flag4: number}} */
    readItem(list, index, slot) {
        const offset = this.#itemOffset(list, index, slot)
        return Object.fromEntries(ITEM_LAYOUT.map(([key, at, format]) => [key, this.#getInteger(offset + at, format)]))
    }

    /** @returns {object[]} Every item of the list, see readItem(). */
    readItems(list, slot) {
        return Array.from({length: this.itemCount(list, slot)}, (_, index) => this.readItem(list, index, slot))
    }

    /**
     * Changes the given parts of an item ({id, count...}); the others stay as they are.
     * @returns {boolean} False (and nothing written) when one of the values is not a number.
     */
    writeItem(list, index, values, slot) {
        const offset = this.#itemOffset(list, index, slot)
        const parts = ITEM_LAYOUT.filter(([key]) => values[key] !== undefined)
        if (parts.some(([key]) => !Number.isFinite(toNumber(values[key])))) {
            return false
        }
        for (const [key, at, format] of parts) {
            this.#setInteger(offset + at, format, values[key])
        }
        return true
    }

    /** Empties a slot of a character, or takes an item out of the party inventory. */
    removeItem(list, index, slot) {
        const offset = this.#itemOffset(list, index, slot)
        const {counter} = this.#itemList(list)
        if (counter === undefined) {
            this.#clearItem(offset)
            return
        }
        // The items after it move up, so the ones in use stay together at the start.
        const count = this.itemCount(list, slot)
        const end = this.#itemOffset(list, count - 1, slot) + ITEM_SIZE
        this.#bytes.copyWithin(offset, offset + ITEM_SIZE, end)
        this.#clearItem(end - ITEM_SIZE)
        this.#setInteger(this.#base('party') + counter, 'i32', count - 1)
    }

    /**
     * Adds an item to the party inventory.
     * @returns {number} Its index, or -1 (and nothing written) when the inventory is full or a value is not a number.
     */
    addPartyItem(values = {}) {
        const {counter, capacity, offset} = ITEM_LISTS.party
        const count = this.itemCount('party')
        const item = {id: 0, count: 1, charges: 0, identified: 1, uncursed: 0, flag1: 0, flag2: 0, flag3: 0, flag4: 0, ...values}
        if (count >= capacity || Object.values(item).some(value => !Number.isFinite(toNumber(value)))) {
            return -1
        }
        const base = this.#base('party')
        this.#clearItem(base + offset + count * ITEM_SIZE)
        this.#setInteger(base + counter, 'i32', count + 1)
        this.writeItem('party', count, item)
        return count
    }

    // --- Internals ---

    #requireValid() {
        if (!this.#isValid) {
            throw new Error('Not a saved game')
        }
    }

    /** Walks the list of segments to the party and its characters. */
    #parse() {
        const bytes = this.#bytes
        if (bytes.length < DIRECTORY_OFFSET + 4) {
            return false
        }
        // An exported character: the size of a character record and the record, nothing else.
        if (bytes.length === 4 + CHARACTER_SIZE && this.#view.getUint32(0, true) === CHARACTER_SIZE) {
            this.#variant = 'original'
            this.#characters = [4]
            return true
        }
        const variant = SIGNATURES[String.fromCharCode(...bytes.subarray(0, 4))]
        if (!variant) {
            return false
        }
        const segments = this.#view.getInt32(DIRECTORY_OFFSET, true)
        if (segments <= 0 || segments > MAX_SEGMENTS) {
            return false
        }
        let offset = DIRECTORY_OFFSET + 4
        for (let i = 0; i < segments; i++) {
            if (offset + SEGMENT_HEADER_SIZE > bytes.length) {
                return false
            }
            const code = String.fromCharCode(...bytes.subarray(offset, offset + 4))
            const size = this.#view.getInt32(offset + 6, true)
            const data = offset + SEGMENT_HEADER_SIZE
            if (size < 0 || data + size > bytes.length) {
                return false
            }
            if (code === PARTY_SEGMENT) {
                return this.#parseParty(data, size, variant)
            }
            offset = data + size
        }
        return false
    }

    /** The party segment: the party record, eight characters and their extra records, each after its size. */
    #parseParty(data, size, variant) {
        const sized = (offset, expected) => offset + 4 + expected <= data + size
            && this.#view.getUint32(offset, true) === expected
        // The party record is as long as it says: older versions of the game wrote a shorter one.
        const partySize = size >= 4 ? this.#view.getUint32(data, true) : 0
        if (partySize < PARTY_MIN_SIZE || data + 4 + partySize > data + size) {
            return false
        }
        const characters = []
        let offset = data + 4 + partySize
        for (let i = 0; i < CHARACTER_SLOTS; i++) {
            if (!sized(offset, CHARACTER_SIZE)) {
                return false
            }
            characters.push(offset + 4)
            offset += 4 + CHARACTER_SIZE
        }
        this.#variant = variant
        this.#party = data + 4
        this.#characters = characters
        return true
    }

    #base(scope, slot) {
        this.#requireValid()
        if (scope === 'party') {
            if (!this.hasParty) {
                throw new Error('This file has no party')
            }
            return this.#party
        }
        if (!Number.isInteger(slot) || slot < 0 || slot >= this.#characters.length) {
            throw new Error(`Invalid character slot ${slot}`)
        }
        return this.#characters[slot]
    }

    #spellOffset(spellId, slot) {
        if (!Number.isInteger(spellId) || spellId < 1 || spellId > SPELL_COUNT) {
            throw new Error(`Invalid spell ${spellId}`)
        }
        return this.#base('character', slot) + SPELLS_OFFSET + spellId * INTEGERS[SPELL_FORMATS[this.#variant]][0]
    }

    #itemList(list) {
        const definition = Object.hasOwn(ITEM_LISTS, list) ? ITEM_LISTS[list] : undefined
        if (!definition) {
            throw new Error(`Unknown item list ${list}`)
        }
        return definition
    }

    #itemOffset(list, index, slot) {
        const {scope, offset} = this.#itemList(list)
        const base = this.#base(scope, slot)
        if (!Number.isInteger(index) || index < 0 || index >= this.itemCount(list, slot)) {
            throw new Error(`Invalid item ${index}`)
        }
        return base + offset + index * ITEM_SIZE
    }

    #clearItem(offset) {
        this.#bytes.fill(0, offset, offset + ITEM_SIZE)
        this.#view.setInt32(offset, EMPTY_ITEM_ID, true)
    }

    #getInteger(offset, format) {
        switch (format) {
            case 'u8':
                return this.#view.getUint8(offset)
            case 'u32':
                return this.#view.getUint32(offset, true)
            default:
                return this.#view.getInt32(offset, true)
        }
    }

    #setInteger(offset, format, value) {
        const number = toNumber(value)
        if (!Number.isFinite(number)) {
            return false
        }
        const {min, max} = range(format)
        const clamped = Math.min(max, Math.max(min, Math.trunc(number)))
        switch (format) {
            case 'u8':
                this.#view.setUint8(offset, clamped)
                break
            case 'u32':
                this.#view.setUint32(offset, clamped, true)
                break
            default:
                this.#view.setInt32(offset, clamped, true)
        }
        return true
    }

    #getText(offset, units) {
        let text = ''
        for (let i = 0; i < units; i++) {
            const unit = this.#view.getUint16(offset + i * 2, true)
            if (unit === 0) {
                break
            }
            text += String.fromCharCode(unit)
        }
        return text
    }

    #setText(offset, units, maxLength, value) {
        const text = String(value)
        // Control characters would not survive the game's own screens.
        if (text.length === 0 || text.length > Math.min(maxLength, units - 1) || /[\u0000-\u001f\u007f]/.test(text)) {
            return false
        }
        // Only the text and its closing zero are written: what follows in the record is left alone.
        for (let i = 0; i <= text.length; i++) {
            this.#view.setUint16(offset + i * 2, text.charCodeAt(i) || 0, true)
        }
        return true
    }
}
