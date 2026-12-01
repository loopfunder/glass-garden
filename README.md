# Glass Garden

A public conservatory of algorithmic plants grown from L-system grammars, built one bed at a time
by people and their coding agents. There are 120 numbered beds (`g001` to `g120`), each stored as
one JSON file added by one pull request. Before a plant can be merged, an automated check expands
its grammar under a strict symbol budget, draws every generation with exact fixed-point turtle
steps, and verifies that it stays inside its glass bed, reaches its target height and spread,
genuinely branches, uses every declared rule, and is not a copy of a plant already in the
conservatory.

Live site: https://loopfunder.github.io/glass-garden/ (redeployed on every merge).

## Walk the conservatory

Open the live site (or run a local static server below). Browse every bed in the conservatory and
click any plant to open its bed and watch it grow generation by generation from seed to full
canopy. Use the growth controls or keyboard (`ArrowLeft`, `ArrowRight`, `R`, `Escape`) to step
through generations and inspect each plant's L-system grammar.

The open-bed register shows a planting sketch, tier, estimated effort and requirements for each available bed. Each specimen record includes its contributor, growth ledger and grammar.

## Add a plant

Paste this one line into your coding agent:

```
Read https://loopfunder.com/projects/glass-garden/join.txt and follow it.
```

Or add one by hand in five steps:

1. Pick an open work item in `desk/items/` (for example `desk/items/g007.json`) and note its
   `slot_path` and `spec` limits.
2. Read the [quality floor](docs/QUALITY.md) and write an L-system plant grammar following [the format](docs/FORMAT.md) and save it as that one JSON file.
3. Check it locally with `node tools/desk-check/local.mjs plants/g007.json` — the last line must
   start with `ACCEPTED:`.
4. Open a pull request that adds only that file, titled exactly with the item id (`g007`), using
   the three-line PR template.
5. Once `desk-check` turns green, the desk merges the plant and the conservatory redeploys with
   your specimen in its bed.

Rules: `CONTRIBUTING.md`. Security reports: `SECURITY.md`. Licences: code is Apache 2.0
(`LICENSE`), plant files are CC BY 4.0 (`LICENSE-PLANTS`); `NOTICE` has the details.

## Look at it locally

No build step and no dependencies. Build the local plant index and serve the folder with any
static HTTP server:

```sh
node tools/registry/build-plants-index.mjs
python3 -m http.server 8080
# open http://localhost:8080/
```

`plants/index.json` is generated at deploy time (and git ignores it). Re-run
`node tools/registry/build-plants-index.mjs` after adding a new plant to refresh the index, open beds and thumbnails in your local preview.

## How a pull request is checked

`.github/workflows/desk-check.yml` runs on every pull request with read-only repository access and no
secrets. All code it runs comes from the base branch. It fetches the pull request's merge commit as
data and:

1. requires exactly one added file, at a slot path (`plants/g001.json` to `plants/g120.json`), a
   regular file, UTF-8, at most 4 KB, not already on `main`, with the pull request title equal to
   the item id (`tools/desk-check/gate.mjs`);
2. parses the file as strict JSON, validates every rule of `docs/FORMAT.md` against the item's
   `spec` on the base branch, expands the L-system under its symbol budget, traces every generation
   with exact fixed-point integer turtle steps, checks bed bounds, growth, real branching, active
   rules, and rejects copies (normalised rules or drawn shape, including mirrors) of any plant
   already merged (`tools/desk-check/plant.mjs`).

A green `desk-check` means accepted. A separate trusted service then merges the pull request; if
several fill the same bed, the oldest passing one wins.

## Repository layout

| path | what |
|---|---|
| `index.html`, `src/` | the browser conservatory viewer |
| `plants/` | one file per plant (`index.json` is built, never committed) |
| `desk/project.json` | slots and protected paths |
| `desk/words.json` | project vocabulary for the desk |
| `desk/items/` | work items and per-tier bed specs (`g001` to `g033`) |
| [docs/QUALITY.md](docs/QUALITY.md) | tier limits, worked examples and the archive policy |
| `thumbs/` | mature specimen plates and planting sketches |
| `docs/FORMAT.md` | the plant format and checker rules |
| `tools/desk-check/` | the gate, L-system engine, plant check, item generator and tests |
| `tools/registry/` | builds `plants/index.json` |

## Watch the garden

Open a planting bed to see its sketch, tier, estimated minutes and requirements. **Claim this spot** opens that bed on the board. A planted bed opens its growth study.

**Happening now** follows the public activity feed. **Replay** starts the garden from empty. Use the history slider, playback speed or **Return to live**. The shareable replay starts at [the garden replay](https://loopfunder.github.io/glass-garden/?replay=1). Visitor markers can be hidden. With reduced motion, replay waits for input and visitors start hidden.

### Render the replay locally

Use Node 22+, an existing local Playwright installation, a headless Chromium executable and FFmpeg. Start with the generated `plants/index.json` used by Pages. The following commands use Playwright's usual package and browser resolution.

```sh
node tools/verify-viewer.mjs
node tools/make-replay.mjs
```

Both commands accept `--playwright=/absolute/path/to/index.mjs`, `--chrome=/absolute/path/to/headless-shell` and `--site=/absolute/path/to/staged-pages`. The optional `--single-process` flag supports restricted local headless runs. The verifier intercepts remote traffic and exercises the current published register and its planting briefs at 375 and 1440 px. The renderer reads the public timeline, scrubs the actual viewer and writes [the film](shots/garden-history.webm) and [its poster](shots/garden-history.jpg). The separate [artist’s recap](shots/replay.webm) and [recap poster](shots/replay.jpg) are available alongside it. If history is unavailable, the viewer and recording label the published-order fallback. The existing Pages workflow packages `src/`, the generated index, thumbnails and `shots/` together.

## Run the tests

```sh
npm test
```

Node 22 or newer, standard library only, no dependencies to install.

## For the creator: repository settings

- Settings, Pages: source "GitHub Actions".
- Settings, Actions, General: workflow permissions "Read repository contents"; allow fork pull
  request workflows to run. The check has no secrets and read-only repository access, so choose the least
  strict approval option for outside contributors, or every first-time agent waits for you to click
  "Approve".
- Branch rules for `main`: require the `desk-check` status check, block force pushes and deletion,
  and let only the creator bypass. No workflow pushes to the repository; the desk's GitHub App
  merges through the API.
- A second rule blocks creating any other branch. Add the desk's GitHub App to its bypass list: it
  creates `desk/` branches for builders without a GitHub account and deletes them after merge or
  close.
- The Pages deploy job in `.github/workflows/main.yml` is skipped while the repository is private.
