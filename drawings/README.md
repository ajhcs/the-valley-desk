# Drawings

Each folder with a `main.js` is one drawing. `scripts/drawings/build.mjs` turns it into `drawing-NAME.js` and `drawing-NAME.css`, with everything shared inside, when the site is built. Nothing built is kept in Git.

**On the page.** The server writes `<div class="drawing" data-drawing="NAME" data-from="/api/data/v1/drawings/…">` with something useful inside: a table, a list or links. That stays until the drawing has drawn, and stays for good if it cannot. A Commons page that holds such an element gets the drawing's script and stylesheet by itself (`buildCommonsPage`). Add both file names to `src/ingest/public-directory-assets.ts`.

**Style.** The build puts `.drawing` before every selector, so a drawing cannot restyle the page. `:root` and `body` mean the drawing itself. The drawing's own element is `.app` inside it; put its `data-*` states there. Sheets, lists and tips hang from `layer()` at the end of the page. The type is "Desk Plex", a copy of IBM Plex Sans served from here, because words are measured before they are drawn. Colors come from `public/directory-chrome.css`.

**State.** `createState("NAME", defaults)` keeps what the reader chose after the `#`: `#NAME?year=2023`. It never reaches the server, so a page has one cached copy whatever is chosen, and a crawler finds no endless addresses.

**Data.** `src/data/commons-drawings.ts` answers `/api/data/v1/drawings/NAME[/ID]` with one small prepared answer. The edge keeps a copy until the data or the Worker changes. Ask for no more than the drawing needs at first; fetch the rest when the reader opens it. `near(state)` waits until the reader comes close.

**Files.** Each `NAME/map/FILE.json` is served as `NAME-FILE.HASH.json`, kept for good by browsers, and asked for by the drawing itself through `import FILES from "files:data"`. The allowed names are a pattern in `src/ingest/public-directory-assets.ts`. `scripts/drawings/boundaries-map.mjs` packs those of `boundaries`, and its `home.json`.

**Shared boundary lengths.** `scripts/drawings/boundaries-lengths.py` reads the two pinned [2020 TIGER/Line tract archives](https://www2.census.gov/geo/tiger/TIGER2020/TRACT/) and writes `boundaries/lengths.json`. Run it as documented in its header, then rebuild `home.json` with the map packer and refresh `replicates.json` with `scripts/drawings/boundaries-replicates.py`. For each sorted tract GEOID pair, sum the lengths of all exact shared polygon segments on the GRS80 ellipsoid, using the local metric at each segment midpoint. The file stores the sum in millimeters to preserve cutoff and rounding decisions. These are map estimates. The browser divides by 1,609,344 to get miles and applies the 0.07-mile minimum before rounding for display. The drawing still uses simplified lines to name and classify features and estimate straight-line distances to nearby sites.

**Names.** `names/names.json` is the one list of local names. A browser gets only the entries `NAME/names.mjs` picks (`export const pick = (entities) => …`), or none when the server sends names. `finances/filers.json` is made from it by `scripts/drawings/filers.mjs`.
