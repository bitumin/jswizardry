import './wizardry-character.js'
import './wizardry-party.js'
import './jsee-window.js'
import './jsee-menubar.js'
import {SavEditor} from '../lib/SavEditor.js'
import {clearSave, loadSave, prefs, storeSave} from '../lib/storage.js'

const PERSIST_DELAY_MS = 400
const SOURCE_URL = 'https://github.com/bitumin/jswizardry'
const WINDOW_WIDTH = 980 // Width the character and party windows are designed for.
const WINDOW_HEIGHT = 600
const MIN_WINDOW_WIDTH = 320

/**
 * <wizardry-app version="1.2.3"> is the application shell: a full-viewport frame with a menu bar, a toolbar,
 * a workspace where the windows live (characters, party, welcome, about) and a status bar.
 * The About window adopts the static <article id="about"> of the page, when there is one.
 */
export class WizardryApp extends HTMLElement {
    #editor = null
    #filename = ''
    #persistTimer = 0
    #refs = {}

    connectedCallback() {
        if (this.#refs.status) {
            return
        }
        this.innerHTML = `
            <div class="window outer-window">
                <div class="title-bar">
                    <div class="title-bar-text"><span class="logo"></span> JS Wizardry Keeper - Version <span data-ref="version"></span></div>
                </div>
                <jsee-menubar data-ref="menubar"></jsee-menubar>
                <div class="toolbar-separator"></div>
                <div class="toolbar icons-toolbar">
                    <input data-ref="fileInput" type="file" accept=".sav,.chr" hidden>
                    <button data-ref="open" class="open-button" aria-label="Open" title="Open a saved game (.SAV) or an exported character (.CHR)"></button>
                    <button data-ref="save" class="save-button" aria-label="Save" title="Download the edited file" disabled></button>
                </div>
                <div class="window-body app-body">
                    <div data-ref="workspace" class="workspace sunken">
                        <jsee-window data-ref="welcome" class="welcome-window" window-title="Welcome" x="24" y="24" width="400" closable>
                            <div class="welcome">
                                <p><strong>Open a saved game to start.</strong></p>
                                <p>Pick a <code>.SAV</code> file from the <code>Saves</code> folder of Wizardry 8,
                                   or drop it anywhere on this window. Characters the game exported
                                   (<code>.CHR</code>) open too.</p>
                                <p>The file is read and edited in your browser and is never uploaded.
                                   <em>Save</em> downloads the edited copy: put it back in the <code>Saves</code> folder,
                                   and keep the original somewhere safe first.</p>
                                <p><button data-ref="welcomeOpen" class="default">Open saved game&hellip;</button></p>
                            </div>
                        </jsee-window>
                        <jsee-window data-ref="document" window-title="" x="8" y="8" width="${WINDOW_WIDTH}" height="${WINDOW_HEIGHT}" hidden>
                            <div class="document-body sunken"><wizardry-character></wizardry-character></div>
                        </jsee-window>
                        <jsee-window data-ref="party" window-title="Party" x="34" y="34" width="${WINDOW_WIDTH}" height="420" hidden>
                            <div class="document-body sunken"><wizardry-party></wizardry-party></div>
                        </jsee-window>
                    </div>
                </div>
                <div class="status-bar">
                    <div data-ref="status" class="status" role="status"></div>
                </div>
            </div>`
        for (const element of this.querySelectorAll('[data-ref]')) {
            this.#refs[element.dataset.ref] = element
        }
        this.#refs.character = this.querySelector('wizardry-character')
        this.#refs.partyEditor = this.querySelector('wizardry-party')
        document.documentElement.classList.add('jsee-running')
        this.#adoptAbout()
        this.#refs.welcome.place({width: Math.max(260, Math.min(400, this.#refs.workspace.clientWidth - 32))})
        this.#refs.welcome.activate()
        this.#refs.version.textContent = this.getAttribute('version') ?? ''

        this.#refs.open.addEventListener('click', () => this.#refs.fileInput.click())
        this.#refs.welcomeOpen.addEventListener('click', () => this.#refs.fileInput.click())
        this.addEventListener('dragover', event => {
            if (event.dataTransfer?.types.includes('Files')) {
                event.preventDefault()
            }
        })
        this.addEventListener('drop', event => {
            const [file] = event.dataTransfer?.files ?? []
            if (file) {
                event.preventDefault()
                this.loadFile(file)
            }
        })
        this.#refs.fileInput.addEventListener('change', event => {
            const [file] = event.target.files
            if (file) {
                this.loadFile(file)
            }
            event.target.value = '' // Allow re-opening the same file.
        })
        this.#refs.save.addEventListener('click', () => this.save())
        this.addEventListener('menuaction', event => this.#onMenuAction(event.detail.action))
        this.addEventListener('windowchange', () => this.#onWindowChange())
        this.#onWindowChange()
        this.addEventListener('fieldchange', () => this.#persistSoon())
        this.addEventListener('tabchange', event => prefs.set('activeTab', event.detail.index))
        this.addEventListener('characterchange', event => prefs.set('slot', event.detail.slot))

        this.#restore()
    }

    /**
     * Opens a saved game.
     * @param {File} file A .SAV file
     * @returns {Promise<boolean>} Whether the file could be opened
     */
    async loadFile(file) {
        this.#setStatus('Loading...')
        let bytes
        try {
            bytes = new Uint8Array(await file.arrayBuffer())
        } catch {
            this.#setStatus(`Could not read ${file.name}`)
            return false
        }
        if (!this.#show(bytes, file.name, {slot: -1, tab: this.#refs.character.activeTab})) {
            this.#setStatus(`${file.name} is not a Wizardry 8 saved game (.SAV) or exported character (.CHR)`)
            return false
        }
        prefs.remove('slot')
        await storeSave(this.#filename, bytes)
        return true
    }

    /** Downloads the edited file. */
    save() {
        if (!this.#editor) {
            return
        }
        const url = URL.createObjectURL(new Blob([this.#editor.toUint8Array()], {type: 'application/octet-stream'}))
        const link = document.createElement('a')
        link.href = url
        link.download = this.#filename
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 0)
        this.#persistNow()
    }

    /**
     * The page carries its "About" text as plain HTML, so it can be read without JavaScript and by search
     * engines. Here it becomes one more window of the workspace.
     */
    #adoptAbout() {
        const about = document.getElementById('about')
        if (!about) {
            return
        }
        about.querySelector(':scope > .title-bar')?.remove()
        about.classList.remove('window')
        const footer = document.querySelector('.site-footer')
        if (footer) {
            about.append(footer)
        }
        const {clientWidth, clientHeight} = this.#refs.workspace
        const width = Math.max(300, Math.min(560, clientWidth - 16))
        const x = clientWidth >= 1000 ? 448 : Math.max(8, clientWidth - width - 8)
        const y = clientWidth >= 1000 ? 24 : 250
        const frame = document.createElement('jsee-window')
        frame.setAttribute('window-title', 'About JS Wizardry Keeper')
        frame.setAttribute('closable', '')
        frame.hidden = true // Opened from the Help menu.
        frame.dataset.ref = 'about'
        frame.append(about)
        this.#refs.workspace.append(frame)
        frame.place({x, y, width, height: Math.max(240, Math.min(520, clientHeight - y - 16))})
        this.#refs.about = frame
    }

    #windows() {
        return [...this.#refs.workspace.querySelectorAll(':scope > jsee-window:not([hidden])')]
    }

    /** Keeps the menus and the row of minimized windows in step with the windows. */
    #onWindowChange() {
        const windows = this.#windows()
        windows.filter(frame => frame.state === 'minimized')
            .forEach((frame, index) => frame.style.setProperty('--tray-index', String(index)))
        this.#refs.menubar.menus = [
            {
                label: 'File',
                items: [
                    {label: 'Open Saved Game…', action: 'open'},
                    {label: 'Save', action: 'save', disabled: !this.#editor},
                ],
            },
            {label: 'Edit'},
            {label: 'View'},
            {label: 'Tools'},
            {label: 'Settings'},
            {
                label: 'Window',
                items: [
                    {label: 'Cascade', action: 'cascade'},
                    'separator',
                    ...windows.map((frame, index) => ({
                        label: `${index + 1} ${frame.windowTitle}`,
                        action: `window:${frame.dataset.ref}`,
                        checked: frame.hasAttribute('active'),
                    })),
                ],
            },
            {
                label: 'Help',
                items: [
                    {label: 'Welcome', action: 'welcome'},
                    {label: 'About JS Wizardry Keeper', action: 'about', disabled: !this.#refs.about},
                    {label: 'Source Code', action: 'source'},
                ],
            },
        ]
    }

    #onMenuAction(action) {
        if (action === 'open') {
            this.#refs.fileInput.click()
        } else if (action === 'save') {
            this.save()
        } else if (action === 'about') {
            this.#refs.about?.show()
        } else if (action === 'welcome') {
            this.#refs.welcome.show()
        } else if (action === 'source') {
            window.open(SOURCE_URL, '_blank', 'noopener')
        } else if (action === 'cascade') {
            this.#windows().forEach((frame, index) => {
                if (frame.state !== 'normal') {
                    frame.restore()
                }
                frame.place({x: 8 + index * 26, y: 8 + index * 26})
                frame.activate()
            })
        } else if (action.startsWith('window:')) {
            this.#refs[action.slice('window:'.length)]?.show()
        }
    }

    /** Places the windows of a saved game the first time one is opened. */
    #showDocumentWindows() {
        const {welcome, document: character, party, workspace} = this.#refs
        if (!character.hidden) {
            return
        }
        welcome.close()
        const {clientWidth, clientHeight} = workspace
        // A window never starts larger than the workspace: on a small screen its content scrolls inside it,
        // instead of the window and the workspace each growing a scrollbar of their own.
        const fit = (x, y, height) => ({
            width: Math.max(MIN_WINDOW_WIDTH, Math.min(WINDOW_WIDTH, clientWidth - x - 8)),
            height: Math.max(240, Math.min(height, clientHeight - y - 8)),
        })
        character.hidden = false
        party.hidden = false
        character.place(fit(8, 8, WINDOW_HEIGHT))
        party.place(fit(34, 34, 420))
        character.activate()
    }

    async #restore() {
        prefs.remove('file', 'filename') // Left behind by versions that kept the whole file in localStorage.
        this.#setStatus('Loading...')
        const saved = await loadSave()
        if (this.#editor) {
            return // A file was opened while we were waiting.
        }
        const restored = saved && this.#show(saved.bytes, saved.name, {slot: prefs.getInt('slot', -1), tab: prefs.getInt('activeTab')})
        if (!restored) {
            this.#setStatus('')
            if (saved) {
                clearSave()
            }
        }
    }

    /** @returns {boolean} False when the bytes are not a saved game; what is on screen is then left alone. */
    #show(bytes, filename, {slot, tab}) {
        const editor = new SavEditor(bytes)
        if (!editor.isValid) {
            return false
        }
        this.#editor = editor
        this.#filename = filename
        this.#refs.document.windowTitle = filename
        this.#refs.character.editor = editor
        this.#refs.character.slot = slot
        this.#refs.character.activeTab = tab
        this.#refs.partyEditor.editor = editor.hasParty ? editor : null
        this.#showDocumentWindows()
        // An exported character has no party: its window stays away.
        if (!editor.hasParty) {
            this.#refs.party.close()
        } else if (this.#refs.party.hidden) {
            this.#refs.party.show()
            this.#refs.document.activate()
        }
        this.#refs.save.disabled = false
        this.#onWindowChange()
        this.#setStatus('Ready')
        return true
    }

    #setStatus(text) {
        this.#refs.status.textContent = text || ' '
    }

    #persistSoon() {
        clearTimeout(this.#persistTimer)
        this.#persistTimer = setTimeout(() => this.#persistNow(), PERSIST_DELAY_MS)
    }

    #persistNow() {
        clearTimeout(this.#persistTimer)
        if (this.#editor) {
            storeSave(this.#filename, this.#editor.toUint8Array())
        }
    }
}

customElements.define('wizardry-app', WizardryApp)
