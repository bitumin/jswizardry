import './wizardry-items.js'
import {fields} from '../data/fields.js'
import {escapeHtml} from '../lib/html.js'

const COUNTS = ['createdPartyCount', 'totalPartyCount', 'selectedCharIdx']

/**
 * <wizardry-party> edits what belongs to the whole party: its gold and the items it carries.
 * Set its `editor` (a SavEditor). Fires bubbling "fieldchange" {field} when something was written.
 */
export class WizardryParty extends HTMLElement {
    #editor = null
    #wired = false

    connectedCallback() {
        if (this.#wired) {
            return
        }
        this.#wired = true
        this.addEventListener('change', event => this.#onChange(event))
        this.addEventListener('input', event => event.target.classList?.remove('invalid'))
    }

    get editor() {
        return this.#editor
    }

    set editor(editor) {
        this.#editor = editor
        if (!editor) {
            this.replaceChildren()
            return
        }
        const fact = id => `<span>${escapeHtml(fields[id].label)}: <strong>${editor.read(id)}</strong></span>`
        this.innerHTML = `
            <div class="party-window">
                <div class="party-bar">
                    <label for="field-gold">Gold</label>
                    <input type="text" id="field-gold" class="long-input" data-field="gold" autocomplete="off">
                    <span class="party-facts">
                        ${COUNTS.map(fact).join('')}
                        <span>Saved by: <strong>${editor.variant === 'original' ? 'Wizardry 8' : 'Wizardry 1.2.8'}</strong></span>
                    </span>
                </div>
                <wizardry-items></wizardry-items>
            </div>`
        this.querySelector('[data-field="gold"]').value = String(editor.read('gold'))
        this.querySelector('wizardry-items').source = {editor, list: 'party'}
    }

    #onChange(event) {
        const control = event.target
        const field = control.dataset?.field
        if (!field || !this.#editor) {
            return
        }
        const written = this.#editor.write(field, control.value)
        control.value = String(this.#editor.read(field))
        control.classList.toggle('invalid', !written)
        if (written) {
            this.dispatchEvent(new CustomEvent('fieldchange', {bubbles: true, detail: {field}}))
        }
    }
}

customElements.define('wizardry-party', WizardryParty)
