# JS Wizardry Keeper

Save-game editor for Wizardry 8, written in JavaScript for the browser.

It opens a saved game (`.SAV`) or an exported character (`.CHR`), edits it in memory and lets you download the
result. Nothing is uploaded.

## Get started

The app is plain HTML, CSS and JavaScript modules (web components, no framework), so there is no build
step: everything under `public/` is served as it is.

```bash
npm install
```

```bash
npm run dev
```

Navigate to [localhost:8080](http://localhost:8080). `npm install` only brings a small static file server;
any other one pointed at `public/` works too.

## Tests

```bash
npm test
```

## Deploying

The site is the `public/` folder, served as it is by Cloudflare Pages (`wrangler.toml` tells it which folder
to publish, and `public/_headers` sets caching and security headers). The canonical URL, sitemap and social
tags point at `https://jswizardry.pages.dev/`; change them in `public/index.html`, `public/sitemap.xml` and
`public/robots.txt` if the site moves.

The Pages project runs `npm run build` before it publishes. There is nothing to build, so that script runs
the tests: a push that breaks them is not deployed.

After adding or removing a JavaScript module, refresh the preload list of `index.html`:

```bash
npm run preloads
```

## Game data

Two files come from an installed copy of the game: the names of the items in `public/src/data/items.js` and
the portraits a character can have (`public/portraits/portraits.png`, 80 pictures at half their size). To
refresh them, point the tool at the folder that holds `Wiz8.exe`:

```bash
node tools/extract-game-data.mjs "/path/to/Wizardry 8"
```

## Layout

- `public/src/lib/SavEditor.js` reads and writes the SAV file (no DOM, also runs in Node). It walks the
  segments of the file to the party record and its eight character records, and edits their fields and
  items in place. Files of the Wizardry 1.2.8 fan patch (`WIZ8` instead of `RIFF`) share the layout, and so
  do the saved games of the unpatched game, whose party record is a little shorter.
- `public/src/data/` holds the field offsets and the game's item and spell tables.
- `public/src/components/` holds the custom elements: `wizardry-app` (the frame), `wizardry-character`,
  `wizardry-party`, `wizardry-items` (item tables and the item browser), `jsee-window` and `jsee-menubar`
  (window management and menus) and `jsee-tabs`. The `jsee-` ones are shared with
  [JSEE Keeper](https://github.com/bitumin/jseekeeper).

## Credits

Thanks to the following people for their work on the Wizardry 8 file formats:
- Zyvr (zyvrmaccom) | https://gist.github.com/l1x/6160913
- anonidiot | https://github.com/anonidiot/Wizardry8Editor
- https://i45.narod.ru/wiz/

## License

[GPL-3.0](https://www.gnu.org/licenses/gpl-3.0.html)

## TODOs

- [ ] Test with saved games of Wizardry 1.2.8.
- [ ] Conditions, current map and position, portal location.
