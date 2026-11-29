import './jsee-tabs.js'
import './wizardry-items.js'
import {
    attributes, fields, GENDERS, levels, PROFESSIONS, RACES, REALMS, RECRUITED_SLOTS, skillGroups, spellPoints,
    spellResistances,
} from '../data/fields.js'
import {spells} from '../data/spells.js'
import {escapeHtml, optionsHtml} from '../lib/html.js'

const OPTIONS = {currentProfession: PROFESSIONS, startingProfession: PROFESSIONS, race: RACES, gender: GENDERS}
const LONG_FIELDS = new Set(['xp', 'xpNextLevel'])

const input = (id, label = fields[id].label) => `
    <input type="text" id="field-${id}" data-field="${id}" autocomplete="off" spellcheck="false"
           aria-label="${escapeHtml(label)}"${LONG_FIELDS.has(id) ? ' class="long-input"' : ''}${fields[id].readOnly ? ' disabled' : ''}>`

const row = (id, label = fields[id].label) => `
    <label for="field-${id}">${escapeHtml(label)}</label>${OPTIONS[id] ? `<select id="field-${id}" data-field="${id}"></select>` : input(id)}`

const rows = ids => ids.map(id => row(id)).join('')

const fieldset = (legend, content, cssClass = '') => `
    <fieldset><legend>${escapeHtml(legend)}</legend><div class="field-grid ${cssClass}">${content}</div></fieldset>`

const pairHeadings = (first, second) => `
    <span></span><span class="column-heading">${first}</span><span class="column-heading">${second}</span>`

/** Rows of a label and two numbers: [{label, base, mod}] or any other two keys. */
const pairs = (list, first = 'base', second = 'mod', headings = ['Base', 'Mod']) => pairHeadings(...headings) + list.map(entry => `
    <label for="field-${entry[first]}">${escapeHtml(entry.label)}</label>${input(entry[first])}${input(entry[second])}`).join('')

/** The spells of each realm, lowest level first. */
const spellsByRealm = REALMS.map(realm => ({
    realm,
    spells: Object.entries(spells)
        .filter(([, spell]) => spell.realm === realm)
        .map(([id, spell]) => ({id: Number(id), ...spell}))
        .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)),
}))

const spellCheck = spell => `
    <div class="spell"><input type="checkbox" id="spell-${spell.id}" data-spell="${spell.id}">
        <label for="spell-${spell.id}" title="${escapeHtml(spell.name)}: level ${spell.level}, costs ${spell.cost}">${escapeHtml(spell.name)}</label></div>`

const PANELS = {
    general: `
        <div class="panel-column">
            ${fieldset('Character', rows(['currentProfession', 'startingProfession', 'race', 'gender', 'portraitIndex', 'personality', 'voice']))}
            ${fieldset('Experience', rows(['xp', 'xpNextLevel', 'killsCount', 'deathsCount']))}
        </div>
        <div class="panel-column">
            ${fieldset('Health', pairHeadings('Current', 'Max') + `
                <label for="field-hpCurrent">Hit points</label>${input('hpCurrent')}${input('hpMax')}
                <label for="field-staminaCurrent">Stamina</label>${input('staminaCurrent')}${input('staminaMax')}`, 'pairs')}
            ${fieldset('Attributes', pairs(attributes), 'pairs')}
        </div>
        ${fieldset('Levels', row('level') + '<hr class="field-separator">'
            + levels.map((id, index) => row(id, PROFESSIONS[index])).join(''))}`,
    skills: `<div class="group-columns">${skillGroups.map(group => fieldset(group.label, pairs(group.skills), 'pairs')).join('')}</div>`,
    magic: `
        <div class="panel-column">
            ${fieldset('Spell Resistance', pairs(spellResistances), 'pairs')}
            ${fieldset('Spell Points', pairs(spellPoints, 'current', 'max', ['Current', 'Max']), 'pairs')}
        </div>
        <fieldset class="spells"><legend>Known Spells</legend>
            <div class="spell-realms">${spellsByRealm.map(({realm, spells: list}) => `
                <div class="spell-realm"><strong>${realm}</strong>${list.map(spellCheck).join('')}</div>`).join('')}
            </div>
        </fieldset>`,
    items: `
        <div class="item-tables">
            <h3 class="table-title">Equipped Items</h3><wizardry-items data-list="equipped"></wizardry-items>
            <h3 class="table-title">Carried Items</h3><wizardry-items data-list="carried"></wizardry-items>
        </div>`,
}

/**
 * <wizardry-character> edits the characters of a saved game: set its `editor` (a SavEditor) and it lists the
 * characters of the party and shows a tab per group of fields of the one that is picked. `slot` is the
 * character on screen. A change is written to the editor at once; a value the file cannot hold is put back to
 * what it was, and a number that is too large or too small becomes the nearest one that fits.
 *
 * Events (bubbling): "fieldchange" {field, slot}, "characterchange" {slot}, "tabchange" {index}.
 */
export class WizardryCharacter extends HTMLElement {
    #editor = null
    #slot = -1
    #activeTab = 0
    #wired = false

    connectedCallback() {
        if (this.#wired) {
            return
        }
        this.#wired = true
        this.addEventListener('change', event => this.#onChange(event))
        this.addEventListener('input', event => event.target.classList?.remove('invalid'))
        this.addEventListener('tabchange', event => {
            this.#activeTab = event.detail.index
        })
    }

    get editor() {
        return this.#editor
    }

    set editor(editor) {
        this.#editor = editor
        this.#slot = this.#validSlot(this.#slot)
        this.#build()
    }

    /** @returns {number} Slot of the character on screen, -1 when the party is empty. */
    get slot() {
        return this.#slot
    }

    set slot(slot) {
        this.#slot = this.#validSlot(slot)
        const selector = this.querySelector('.character-selector')
        if (selector && this.#slot !== -1) {
            selector.value = String(this.#slot)
            this.#renderCharacter()
        }
    }

    get activeTab() {
        return this.#activeTab
    }

    set activeTab(index) {
        const tabs = this.querySelector('jsee-tabs')
        if (tabs) {
            tabs.active = index
        }
        this.#activeTab = tabs ? tabs.active : Math.max(0, Math.trunc(index) || 0)
    }

    /** @returns {number} The slot when a character of the party is in it, else the first created character (or recruited one). */
    #validSlot(slot) {
        const slots = this.#editor?.slots ?? []
        return slots.includes(slot) ? slot : slots.find(candidate => candidate >= RECRUITED_SLOTS) ?? slots[0] ?? -1
    }

    #displayName(slot) {
        return this.#editor.read('nickname', slot) || this.#editor.read('name', slot) || `Character ${slot + 1}`
    }

    #build() {
        if (!this.#editor || this.#slot === -1) {
            this.innerHTML = this.#editor ? '<p class="empty-party">This saved game has no characters in the party.</p>' : ''
            return
        }
        const slots = this.#editor.slots
        const option = slot => `<option value="${slot}">${escapeHtml(this.#displayName(slot))}</option>`
        const recruited = slots.filter(slot => slot < RECRUITED_SLOTS)
        const created = slots.filter(slot => slot >= RECRUITED_SLOTS)
        this.innerHTML = `
            <div class="character-window">
                <div class="character-column">
                    <label for="field-nickname">Nickname</label>
                    <input type="text" id="field-nickname" data-field="nickname" maxlength="${fields.nickname.units - 1}" autocomplete="off" spellcheck="false">
                    <label for="field-name">Name</label>
                    <input type="text" id="field-name" data-field="name" maxlength="${fields.name.maxLength}" autocomplete="off" spellcheck="false">
                    <label for="character-selector">Character</label>
                    <select id="character-selector" class="character-selector" size="10">
                        ${created.length ? `<optgroup label="Created">${created.map(option).join('')}</optgroup>` : ''}
                        ${recruited.length ? `<optgroup label="Recruited">${recruited.map(option).join('')}</optgroup>` : ''}
                    </select>
                </div>
                <jsee-tabs class="tabs-column" active="${this.#activeTab}">
                    <section data-label="General">${PANELS.general}</section>
                    <section data-label="Skills">${PANELS.skills}</section>
                    <section data-label="Magic">${PANELS.magic}</section>
                    <section data-label="Items">${PANELS.items}</section>
                </jsee-tabs>
            </div>`
        this.#activeTab = this.querySelector('jsee-tabs').active
        this.querySelector('.character-selector').value = String(this.#slot)
        this.#renderCharacter()
    }

    /** Fills every control with the values of the character on screen. */
    #renderCharacter() {
        for (const control of this.querySelectorAll('[data-field]')) {
            this.#show(control)
        }
        for (const check of this.querySelectorAll('[data-spell]')) {
            check.checked = this.#editor.knowsSpell(Number(check.dataset.spell), this.#slot)
        }
        for (const table of this.querySelectorAll('wizardry-items')) {
            table.source = {editor: this.#editor, list: table.dataset.list, slot: this.#slot}
        }
    }

    /** Puts the value of the file in a control. */
    #show(control) {
        const field = control.dataset.field
        const value = this.#editor.read(field, this.#slot)
        if (control instanceof HTMLSelectElement) {
            control.innerHTML = optionsHtml(OPTIONS[field], value)
        }
        control.value = String(value)
        control.classList.remove('invalid')
    }

    #onChange(event) {
        const control = event.target
        if (!this.#editor || this.#slot === -1) {
            return
        }
        if (control.classList.contains('character-selector')) {
            this.#slot = this.#validSlot(Number(control.value))
            this.#renderCharacter()
            this.dispatchEvent(new CustomEvent('characterchange', {bubbles: true, detail: {slot: this.#slot}}))
            return
        }
        const field = control.dataset?.field
        const spell = control.dataset?.spell
        if (spell) {
            this.#editor.setSpell(Number(spell), control.checked, this.#slot)
        } else if (field) {
            const written = this.#editor.write(field, control.value, this.#slot)
            this.#show(control)
            control.classList.toggle('invalid', !written)
            if (!written) {
                return
            }
            if (field === 'nickname' || field === 'name') {
                this.querySelector(`.character-selector option[value="${this.#slot}"]`).textContent = this.#displayName(this.#slot)
            }
        } else {
            return
        }
        this.dispatchEvent(new CustomEvent('fieldchange', {bubbles: true, detail: {field: field ?? 'spells', slot: this.#slot}}))
    }
}

customElements.define('wizardry-character', WizardryCharacter)
