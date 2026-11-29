import {EMPTY_ITEM_ID, EQUIPMENT_SLOTS} from '../data/fields.js'
import {items} from '../data/items.js'
import {escapeHtml} from '../lib/html.js'

const NUMBER_COLUMNS = [
    ['id', 'ID', 'medium-input'],
    ['count', 'Quantity', 'short-input'],
    ['charges', 'Charges', 'short-input'],
]
const CHECK_COLUMNS = [['identified', 'Identified'], ['uncursed', 'Uncursed']]
const FLAG_COLUMNS = [['flag1', 'Flag 1'], ['flag2', 'Flag 2'], ['flag3', 'Flag 3'], ['flag4', 'Flag 4']]

const itemName = id => id === EMPTY_ITEM_ID ? '(empty)' : items[id] ?? `Unknown item ${id}`

const itemList = Object.entries(items).map(([id, name]) => ({id: Number(id), name, search: name.toLowerCase()}))
    .sort((a, b) => a.name.localeCompare(b.name))

let nextUid = 0

/**
 * <wizardry-items> is the table of a list of items. Set its `source`:
 *
 *     element.source = {editor, list: 'party'}                 // The shared inventory: items can be added and removed
 *     element.source = {editor, list: 'equipped', slot: 2}     // What a character wears: one row per body part
 *     element.source = {editor, list: 'carried', slot: 2}      // What a character carries
 *
 * A change is written to the editor at once. The button of a row opens a dialog to pick an item by name.
 * Fires bubbling "fieldchange" when something was written.
 */
export class WizardryItems extends HTMLElement {
    #source = null
    #uid = `items-${++nextUid}`
    #picking = -1 // Row the dialog is choosing an item for; the number of rows when it is for a new one.
    #wired = false

    connectedCallback() {
        if (this.#wired) {
            return
        }
        this.#wired = true
        this.addEventListener('change', event => this.#onChange(event))
        this.addEventListener('click', event => this.#onClick(event))
        this.#render()
    }

    get source() {
        return this.#source
    }

    set source(source) {
        this.#source = source
        if (this.#wired) {
            this.#render()
        }
    }

    get #isParty() {
        return this.#source.list === 'party'
    }

    #render() {
        if (!this.#source) {
            this.replaceChildren()
            return
        }
        const {editor, list, slot} = this.#source
        const records = editor.readItems(list, slot)
        const heading = [
            this.#isParty ? '#' : 'Slot', 'Item', ...NUMBER_COLUMNS.map(([, label]) => label),
            ...CHECK_COLUMNS.map(([, label]) => label), ...FLAG_COLUMNS.map(([, label]) => label), '',
        ]
        this.innerHTML = `
            ${this.#isParty ? `
                <div class="records-toolbar">
                    <button data-role="add">Add item&hellip;</button>
                    <span class="records-count" role="status"></span>
                </div>` : ''}
            <div class="sunken-panel records-panel">
                <table>
                    <thead><tr>${heading.map(label => `<th>${label}</th>`).join('')}</tr></thead>
                    <tbody>${records.map((record, index) => this.#rowHtml(record, index)).join('')}</tbody>
                </table>
            </div>
            <dialog class="window picker-dialog" aria-label="Choose an item">
                <div class="title-bar">
                    <div class="title-bar-text">Choose an item</div>
                    <div class="title-bar-controls"><button aria-label="Close" data-role="picker-cancel"></button></div>
                </div>
                <div class="window-body picker-body">
                    <input type="text" class="picker-search" placeholder="Search by name" aria-label="Search by name" autocomplete="off" spellcheck="false">
                    <select class="picker-list" size="16" aria-label="Items"></select>
                    <div class="picker-buttons">
                        <button class="default" data-role="picker-ok">OK</button>
                        <button data-role="picker-cancel">Cancel</button>
                    </div>
                </div>
            </dialog>`
        const dialog = this.querySelector('dialog')
        dialog.querySelector('.picker-search').addEventListener('input', () => this.#filterPicker())
        dialog.querySelector('.picker-list').addEventListener('dblclick', () => this.#pick())
        dialog.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target.matches('.picker-search, .picker-list')) {
                event.preventDefault()
                this.#pick()
            }
        })
        this.#updateCount()
    }

    #rowHtml(record, index) {
        const empty = record.id === EMPTY_ITEM_ID
        const disabled = empty ? ' disabled' : ''
        const check = ([key, label]) => {
            const id = `${this.#uid}-${index}-${key}`
            return `<td class="record-check"><input type="checkbox" id="${id}" data-part="${key}"${record[key] ? ' checked' : ''}${disabled}>
                        <label for="${id}"><span class="visually-hidden">${label}</span></label></td>`
        }
        const number = ([key, label, cssClass = 'shorter-input']) => `
            <td><input type="text" class="${cssClass}" data-part="${key}" value="${empty && key !== 'id' ? '' : record[key]}"
                       aria-label="${label}" autocomplete="off"${key === 'id' ? '' : disabled}></td>`
        return `
            <tr data-index="${index}"${empty ? ' class="empty-slot"' : ''}>
                <th scope="row">${this.#isParty ? index + 1 : escapeHtml(this.#slotLabel(index))}</th>
                <td class="record-pick"><button data-role="pick" title="Choose an item">&hellip;</button>
                    <span class="item-name">${escapeHtml(itemName(record.id))}</span></td>
                ${NUMBER_COLUMNS.map(number).join('')}
                ${CHECK_COLUMNS.map(check).join('')}
                ${FLAG_COLUMNS.map(number).join('')}
                <td><button class="record-remove" data-role="remove" aria-label="Remove" title="Remove"${disabled}>&times;</button></td>
            </tr>`
    }

    #slotLabel(index) {
        return this.#source.list === 'equipped' ? EQUIPMENT_SLOTS[index] : `Carried ${index + 1}`
    }

    #updateCount() {
        const count = this.querySelector('.records-count')
        if (count) {
            const {editor} = this.#source
            const used = editor.itemCount('party')
            const capacity = editor.itemCapacity('party')
            count.textContent = `${used} of ${capacity} items`
            this.querySelector('[data-role="add"]').disabled = used >= capacity
        }
    }

    /** Draws a row again from what the file holds. */
    #refreshRow(index) {
        const {editor, list, slot} = this.#source
        const row = this.querySelector(`tr[data-index="${index}"]`)
        const template = document.createElement('template')
        template.innerHTML = this.#rowHtml(editor.readItem(list, index, slot), index)
        row.replaceWith(template.content)
    }

    #changed() {
        this.dispatchEvent(new CustomEvent('fieldchange', {bubbles: true, detail: {field: 'items'}}))
    }

    #onChange(event) {
        const control = event.target
        const part = control.dataset?.part
        const row = control.closest('tr[data-index]')
        if (!part || !row) {
            return
        }
        const {editor, list, slot} = this.#source
        const index = Number(row.dataset.index)
        const value = control.type === 'checkbox' ? Number(control.checked) : control.value
        if (part === 'id') {
            this.#setItem(index, value)
        } else if (editor.writeItem(list, index, {[part]: value}, slot)) {
            this.#changed()
        }
        this.#refreshRow(index)
    }

    /** Puts another item in a row. A slot that was empty gets one identified item. */
    #setItem(index, id) {
        const {editor, list, slot} = this.#source
        const wasEmpty = editor.readItem(list, index, slot).id === EMPTY_ITEM_ID
        const number = /^\s*\d+\s*$/.test(String(id)) ? Number(id) : NaN // An item has a number from 0 up.
        if (Number.isNaN(number)) {
            return
        }
        editor.writeItem(list, index, wasEmpty ? {id: number, count: 1, identified: 1} : {id: number}, slot)
        this.#changed()
    }

    #onClick(event) {
        const role = event.target.closest('[data-role]')?.dataset.role
        if (!role) {
            return
        }
        const {editor, list, slot} = this.#source
        const index = Number(event.target.closest('tr[data-index]')?.dataset.index)
        if (role === 'pick') {
            this.#openPicker(index, editor.readItem(list, index, slot).id)
        } else if (role === 'add') {
            this.#openPicker(editor.itemCount('party'), EMPTY_ITEM_ID)
        } else if (role === 'remove') {
            editor.removeItem(list, index, slot)
            this.#changed()
            if (this.#isParty) {
                this.#render() // The rows after it moved up.
            } else {
                this.#refreshRow(index)
            }
        } else if (role === 'picker-ok') {
            this.#pick()
        } else if (role === 'picker-cancel') {
            this.querySelector('dialog').close()
        }
    }

    #openPicker(index, currentId) {
        this.#picking = index
        const dialog = this.querySelector('dialog')
        const search = dialog.querySelector('.picker-search')
        search.value = ''
        this.#filterPicker(currentId)
        dialog.showModal()
        search.focus()
    }

    #filterPicker(selectedId) {
        const list = this.querySelector('.picker-list')
        const words = this.querySelector('.picker-search').value.toLowerCase().split(/\s+/).filter(Boolean)
        const matches = itemList.filter(item => words.every(word => item.search.includes(word)))
        list.innerHTML = matches.map(item => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join('')
        if (selectedId !== undefined && matches.some(item => item.id === selectedId)) {
            list.value = String(selectedId)
        } else if (matches.length) {
            list.selectedIndex = 0
        }
    }

    #pick() {
        const dialog = this.querySelector('dialog')
        const list = dialog.querySelector('.picker-list')
        if (list.value === '') {
            return
        }
        const {editor} = this.#source
        const index = this.#picking
        dialog.close()
        if (this.#isParty && index === editor.itemCount('party')) {
            if (editor.addPartyItem({id: Number(list.value)}) !== -1) {
                this.#changed()
                this.#render()
                this.querySelector('tbody tr:last-child')?.scrollIntoView({block: 'nearest'})
            }
            return
        }
        this.#setItem(index, list.value)
        this.#refreshRow(index)
    }
}

customElements.define('wizardry-items', WizardryItems)
