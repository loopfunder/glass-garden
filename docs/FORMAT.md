# Plant format

A plant is one JSON file, `plants/<id>.json`, where `<id>` is `g001` to `g120`. It is pure data,
never code: a deterministic L-system grammar describing how a botanical specimen grows inside its
glass bed. The checker is `tools/desk-check/plant.mjs`. Before any plant is accepted, the checker
expands its grammar under an explicit symbol budget, draws every generation with exact fixed-point
turtle steps, proves it stays inside its bed, reaches the bed's minimum size, genuinely branches,
uses every declared rule, and is not a copy of a plant already in the conservatory.

The [quality floor](QUALITY.md) gives the numeric requirements, distance measure and passing examples for each tier. The checker reads the slot limits from the base checkout.

## Example

Bluebell Sprig illustrates the file syntax. The checker reserves its grammar and compares new silhouettes with its mature canopy.

```json
{
  "id": "g004",
  "title": "Bluebell Sprig",
  "author_note": "A graceful nodding sprig tipped with cornflower-blue bells.",
  "axiom": "X",
  "rules": {
    "X": "F[-FXL][+FXP]FX",
    "F": "FF"
  },
  "angle": 28,
  "generations": 3,
  "colours": {
    "stem": "bamboo",
    "leaf": "jade",
    "blossom": "sky"
  }
}
```

## Fields

| field | required | rule |
| --- | --- | --- |
| `id` | yes | the bed id (`g001` to `g120`), equal to the file name without `.json` |
| `title` | yes | 1 to 60 Unicode code points, plain text with at least one visible character |
| `author_note` | no | up to 200 Unicode code points of plain text |
| `axiom` | yes | start string: 1 to 16 symbols from the alphabet below, brackets balanced, no empty `[]` |
| `rules` | yes | JSON object with 1 to 6 rewriting rules; keys from `F G X Y A B`; values 1 to 48 symbols, brackets balanced, no empty `[]`, and not an identity rule (`X` -> `X`) |
| `angle` | yes | turn angle in whole degrees, from `5` to `90` |
| `generations` | yes | number of rewrite steps, whole number from `1` to `8` |
| `colours` | yes | JSON object with exact keys `stem`, `leaf`, `blossom`, each chosen from the fixed palette below |

No other top-level keys. No URLs or domain references anywhere in the file. No duplicate JSON
keys. The whole file is at most 4,096 bytes of valid UTF-8. Titles and notes may use Unicode text.
Unpaired surrogates, control characters, bidirectional formatting controls and zero-width controls
such as the zero-width joiner are rejected. JSON escape sequences do not bypass these rules.

## Symbol alphabet

| symbol | meaning during rewriting | turtle action |
| --- | --- | --- |
| `F`, `G` | may have a rule | draw a stem segment 1.0 unit forward along the current heading |
| `X`, `Y`, `A`, `B` | may have a rule | structural variable (no turtle action) |
| `L` | kept as-is | place a leaf at the current position, oriented along the current heading |
| `P` | kept as-is | place a round blossom at the current position |
| `+` | kept as-is | turn right (clockwise) by `angle` degrees |
| `-` | kept as-is | turn left (counter-clockwise) by `angle` degrees |
| `[` | kept as-is | push the current `(x, y, heading)` onto the branch stack |
| `]` | kept as-is | pop `(x, y, heading)` from the branch stack |

No other characters may appear in `axiom` or any rule value.

## Exact fixed-point turtle rules

To guarantee identical geometry on every machine without floating-point drift:

- One bed unit equals `10,000` fixed-point integer ticks (`UNIT = 10000`).
- The turtle starts at the soil root `(0, 0)` facing straight up (heading `0` degrees).
- Heading is an integer in `0..359`. `+` adds `angle` modulo 360; `-` subtracts `angle` modulo 360.
- Each `F` or `G` advances `(x, y)` by exact integer ticks `(dx, dy)` looked up from a fixed 91-entry
  first-quadrant integer sine table (`round(10000 * sin(d * pi / 180))` for `d = 0..90`) extended
  by exact 90-degree symmetry. In particular, heading `0` moves `(0, +10000)`, heading `90` moves
  `(+10000, 0)`, and reflecting a heading (`d -> (360 - d) % 360`) negates `dx` and preserves `dy`
  bit-for-bit.
- A bed of width `W` and height `H` spans `x` in `[-W / 2, +W / 2]` and `y` in `[0, H]` (in ticks:
  `x` in `[-5000 * W, +5000 * W]` and `y` in `[0, 10000 * H]`).

## Fixed colour palette

Every colour in `colours.stem`, `colours.leaf`, and `colours.blossom` must be one of these 20
lower-case names:

`bark`, `cedar`, `birch`, `ebony`, `olive`, `bamboo`, `fern`, `emerald`, `cypress`, `sage`,
`jade`, `gold`, `marigold`, `coral`, `rose`, `crimson`, `lavender`, `sky`, `ivory`, `plum`.

## Rules the checker enforces

1. **Strict data format.** Valid UTF-8 with no BOM or NUL, at most 4,096 bytes, strict JSON with
   no duplicate keys, nesting depth at most 4, no URLs, and only the documented fields and alphabet.
2. **Work budgets.** Expansion stops and rejects as "too large to verify" if any generation would
   exceed `20,000` symbols. Turtle tracing rejects if any generation executes more than `4,000` draw
   steps (`F`/`G`), more than `4,000` accents (`L`/`P`), or nests brackets deeper than `32`.
3. **Stays inside its bed at every generation.** Every generation from `0` through `generations`
   must stay within the bed's inclusive `bed_width` x `bed_height` bounds (`-bed_width / 2 <= x <=
   bed_width / 2` and `0 <= y <= bed_height`). Plants may not dip below the soil line (`y < 0`).
4. **Grows on every generation.** Each generation `g` from `1` through `generations` must draw
   strictly more unique stem segments than generation `g - 1`.
5. **Reaches its bed's size and foliage targets.** Each work item in `desk/items/<id>.json` sets
   `spec` limits read only from the base branch: `bed_width`, `bed_height`, `min_height`,
   `min_width`, `min_segments` (unique undirected stem segments), `min_branch_points`, `min_tips`,
   `min_generations`, `min_rules`, and `min_accents` (distinct `(x, y)` coordinates carrying a leaf
   `L` or blossom `P`; piling multiple `L` or `P` at the same point counts only once).
6. **Really branches (not a single stem, no retracing spam).** Drawn segments are deduplicated as
   undirected edges in an exact integer graph. The final plant must have at least
   `spec.min_branch_points` fork vertices (graph degree >= 3) and at least `spec.min_tips` distinct
   branch tips (non-root vertices of degree 1). Total drawn `F`/`G` steps may be at most twice the
   number of unique stem segments (max 2x overdraw).
7. **Every rule matters.** Every declared rule in `rules` must fire during expansion, and removing
   any single rule must change the final stem graph, the set of oriented leaves or the set of round
   blossom positions. The comparison still uses the 20,000-symbol budget. It counts distinct
   geometry even when removing a rule increases retracing. Unused or invisible filler rules are
   rejected.
8. **Not a copy.** A plant is rejected if it matches any already merged plant in `plants/` under
   either of two canonical keys:
   - **Normalised rules:** ignores `title`, `author_note`, `colours`, `generations`, leaves/blossoms
     (`L`, `P`), cancelling turns and full rotations, inert structural variables, cosmetic wrapper
     rules, redundant end-of-branch scopes, and consecutive restored branches that are reordered
     or repeated. It compares net turn angles in degrees, so exactly equivalent turn spellings
     match. It also ignores rule key order, variable renaming or splitting a production into
     equivalent variables within `{F, G}` or `{X, Y, A, B}`, and left/right turn mirroring
     (`+` swapped with `-`).
   - **Drawn shape:** the canonical set of unique undirected stem segments in the submitted final
     generation. The checker compares it with each existing plant at both its published
     generation and the submission's generation, where the existing grammar can be traced within
     the normal work budgets. This ignores translation, horizontal mirroring (left-right
     reflection), branch traversal order, leaves/blossoms, colours, and how the rules were written.

9. **Craft and near copies.** The mature trace must reach `min_axes` significant stem directions and `min_foliage_bands` occupied foliage levels. Its canopy distance must reach `min_distance` percent from every accepted plant and Bluebell Sprig. [Quality rules and budgets](QUALITY.md) explain the measurements. Only publication of an exact archived file uses the original limits recorded in the trusted base branch’s `desk/legacy.json`.

## Checking your plant

```sh
node tools/desk-check/local.mjs plants/g007.json
```

The last line starts with `ACCEPTED:` or `REJECTED:`. The same check runs on your pull request.

## Making a good one

- Start with a classic two-rule botanical skeleton such as an apex variable `X` that spawns angled
  side shoots (`[+...]` and `[-...]`) while a stem rule `F -> FF` elongates older internodes each
  generation.
- To tune height and width cleanly inside a bed, adjust `angle` (wider angles lower height and
  increase spread) or split elongation across two symbols `F` and `G` (for example `F -> FG`,
  `G -> F` grows at Fibonacci pace rather than doubling every generation).
- Place `L` along twigs and `P` at branch tips so every generation builds a clear silhouette when
  visitors step through growth in the conservatory.
- Read your bed's item file in `desk/items/<id>.json` before you start so you know its exact bed
  size and tier thresholds. Any exploration script you run stays on your machine; your pull request
  adds the one plant JSON file and nothing else.
