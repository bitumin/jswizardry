// Updates, from an installed copy of Wizardry 8:
//
// - public/src/data/items.js: the names of the items, as the game spells them (the notes after them are kept);
// - public/portraits/portraits.png: the portraits a character can have, side by side in one picture.
//
//     node tools/extract-game-data.mjs "/path/to/Wizardry 8"
//
// The folder is the one that holds Wiz8.exe.
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {deflateSync} from 'node:zlib'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const [gameDir] = process.argv.slice(2)
if (!gameDir) {
    console.error('Usage: node tools/extract-game-data.mjs "/path/to/Wizardry 8"')
    process.exit(1)
}
const publicDir = resolve(dirname(fileURLToPath(import.meta.url)), '../public')

// --- The archive of the game: a header, the files and, at its end, a directory of fixed-size entries ---

const ARCHIVE_ENTRY_COUNT_OFFSET = 0x200
const ARCHIVE_ENTRY_SIZE = 280
const ARCHIVE_NAME_SIZE = 256

const archive = readFileSync(join(gameDir, 'Data', 'DATA.SLF'))
const entryCount = archive.readInt32LE(ARCHIVE_ENTRY_COUNT_OFFSET)
const directory = archive.length - entryCount * ARCHIVE_ENTRY_SIZE
const archiveFiles = new Map()
for (let i = 0; i < entryCount; i++) {
    const entry = directory + i * ARCHIVE_ENTRY_SIZE
    const name = archive.toString('latin1', entry, entry + ARCHIVE_NAME_SIZE).split('\0')[0].toUpperCase()
    archiveFiles.set(name, {offset: archive.readUInt32LE(entry + ARCHIVE_NAME_SIZE), size: archive.readUInt32LE(entry + ARCHIVE_NAME_SIZE + 4)})
}

/** @returns {Buffer|undefined} A file of the archive, by its path in it (any case). */
function archiveFile(path) {
    const file = archiveFiles.get(path.toUpperCase())
    return file && archive.subarray(file.offset, file.offset + file.size)
}

// --- Item names: the item database is a count and one record per item, which starts with its name ---

const ITEM_RECORD_SIZE = 0x10d
const ITEM_NAME_LENGTH = 30 // UTF-16 characters; a name of that length has no closing zero.

const itemDatabase = archiveFile('DATABASES\\ITEMS.DBS')
const itemCount = itemDatabase.readUInt32LE(0)
const itemName = id => {
    const start = 4 + id * ITEM_RECORD_SIZE
    return itemDatabase.toString('utf16le', start, start + ITEM_NAME_LENGTH * 2).split('\0')[0].trim()
}

const itemsPath = join(publicDir, 'src/data/items.js')
let renamed = 0
const itemsSource = readFileSync(itemsPath, 'utf8').replace(/^(\s*)(0x[0-9a-f]+): "((?:[^"\\]|\\.)*)"/gm, (line, indent, id, name) => {
    const number = Number(id)
    const real = number < itemCount ? itemName(number) : ''
    if (!real || JSON.stringify(real) === `"${name}"`) {
        return line
    }
    renamed++
    return `${indent}${id}: ${JSON.stringify(real)}`
})
writeFileSync(itemsPath, itemsSource)
console.log(`${itemCount} items in the game; ${renamed} names corrected in ${itemsPath}`)

// --- Portraits ---

// The portraits by the number a saved game gives them. The large one of each is PORTRAITS\LARGE\L<name>.STI.
const PORTRAITS = [
    'hummf', 'hummn', 'hummm', 'humm1', 'humm2', 'humm3', 'humff', 'humfn', 'humfm', 'humf1', 'humf2', 'humf3',
    'elfmf', 'elfmn', 'elfmm', 'elfff', 'elffn', 'elffm', 'dwarfmf', 'dwarfmn', 'dwarfmm', 'dwarfff', 'dwarffn', 'dwarffm',
    'gnomemn', 'gnomemm', 'gnomeff', 'gnomefn', 'hobmf', 'hobmn', 'hobff', 'hobfn', 'fairymf', 'fairymm', 'fairyff', 'fairyfn',
    'lizmf', 'lizmn', 'lizff', 'lizfn', 'dracmf', 'dracmn', 'dracff', 'dracfn', 'felpmf', 'felpmn', 'felpff', 'felpfn',
    'rawmn', 'rawmm', 'rawff', 'rawfn', 'mookmf', 'mookmn', 'mookff', 'mookfn', 'ninmf', 'ninff', 'mook',
    'trynm1', 'trynm2', 'trynm3', 'trang', 'umpani', 'sexus', 'urq', 'RFS-81', 'madras', 'sparkle', 'myles', 'Vi', 'drazic',
    'tantris', 'rodan', 'glumph', 'saxx', 'humm4', 'humf4', 'elfm1', 'elff1',
]
const PORTRAIT_COLUMNS = 10 // Must agree with PORTRAITS in public/src/data/fields.js.
const SHRINK = 2 // The pictures are stored at half their size.

const IMAGE_HEADER_SIZE = 64
const IMAGE_FLAG_RGB = 0x04

/** @returns {{width: number, height: number, rgb: Buffer}} A picture of the game that is stored as plain 16 bit colours. */
function readImage(file) {
    if (file.toString('latin1', 0, 4) !== 'STCI' || !(file.readUInt32LE(16) & IMAGE_FLAG_RGB)) {
        throw new Error('The picture is not of the expected kind')
    }
    const height = file.readUInt16LE(20)
    const width = file.readUInt16LE(22)
    const rgb = Buffer.alloc(width * height * 3)
    for (let pixel = 0; pixel < width * height; pixel++) {
        // Five bits of red, six of green, five of blue.
        const color = file.readUInt16LE(IMAGE_HEADER_SIZE + pixel * 2)
        rgb[pixel * 3] = Math.round((color >> 11) * 255 / 31)
        rgb[pixel * 3 + 1] = Math.round(((color >> 5) & 0x3f) * 255 / 63)
        rgb[pixel * 3 + 2] = Math.round((color & 0x1f) * 255 / 31)
    }
    return {width, height, rgb}
}

function crc32(bytes) {
    let crc = ~0
    for (const byte of bytes) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
        }
    }
    return ~crc >>> 0
}

/** @returns {Buffer} A PNG file of red, green and blue bytes. */
function png(width, height, rgb) {
    const chunk = (type, data) => {
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
        const frame = Buffer.alloc(body.length + 8)
        frame.writeUInt32BE(data.length, 0)
        body.copy(frame, 4)
        frame.writeUInt32BE(crc32(body), body.length + 4)
        return frame
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header.set([8, 2, 0, 0, 0], 8) // Eight bits per channel, colour, no interlacing
    const stride = width * 3 + 1
    const rows = Buffer.alloc(height * stride)
    for (let y = 0; y < height; y++) {
        // Each byte is stored as its difference to the one of the pixel on its left: it packs far better.
        rows[y * stride] = 1
        for (let x = 0; x < width * 3; x++) {
            rows[y * stride + 1 + x] = rgb[y * width * 3 + x] - (x >= 3 ? rgb[y * width * 3 + x - 3] : 0)
        }
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', header), chunk('IDAT', deflateSync(rows, {level: 9})), chunk('IEND', Buffer.alloc(0)),
    ])
}

let sheet
let cellWidth
let cellHeight
let sheetWidth
PORTRAITS.forEach((name, index) => {
    const file = archiveFile(`PORTRAITS\\LARGE\\L${name}.STI`)
    if (!file) {
        console.warn(`No large portrait for ${name}: its place is left black`)
        return
    }
    const image = readImage(file)
    if (!sheet) {
        cellWidth = image.width / SHRINK
        cellHeight = image.height / SHRINK
        sheetWidth = PORTRAIT_COLUMNS * cellWidth
        sheet = Buffer.alloc(sheetWidth * Math.ceil(PORTRAITS.length / PORTRAIT_COLUMNS) * cellHeight * 3)
    }
    const left = (index % PORTRAIT_COLUMNS) * cellWidth
    const top = Math.floor(index / PORTRAIT_COLUMNS) * cellHeight
    for (let y = 0; y < cellHeight; y++) {
        for (let x = 0; x < cellWidth; x++) {
            for (let channel = 0; channel < 3; channel++) {
                // Each pixel is the average of the ones it stands for.
                let sum = 0
                for (let dy = 0; dy < SHRINK; dy++) {
                    for (let dx = 0; dx < SHRINK; dx++) {
                        sum += image.rgb[((y * SHRINK + dy) * image.width + x * SHRINK + dx) * 3 + channel]
                    }
                }
                sheet[((top + y) * sheetWidth + left + x) * 3 + channel] = Math.round(sum / (SHRINK * SHRINK))
            }
        }
    }
})
mkdirSync(join(publicDir, 'portraits'), {recursive: true})
const portraitsPath = join(publicDir, 'portraits/portraits.png')
writeFileSync(portraitsPath, png(sheetWidth, sheet.length / 3 / sheetWidth, sheet))
console.log(`${PORTRAITS.length} portraits of ${cellWidth} x ${cellHeight} written to ${portraitsPath}`)
