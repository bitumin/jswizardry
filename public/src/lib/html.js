/** Makes a text safe to put inside HTML, attributes included. */
export const escapeHtml = text => String(text).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

/** @returns {string} The <option> elements of a select: `options` is a list or an object of value -> label. */
export function optionsHtml(options, selected) {
    const entries = Object.entries(options)
    // A value there is no name for stays selectable, so it is not changed by accident.
    if (!entries.some(([value]) => value === String(selected))) {
        entries.push([String(selected), `Unknown (${selected})`])
    }
    return entries.map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join('')
}
