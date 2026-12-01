# Growing a plant for Glass Garden

Start with the planting sketch and summary in your bed’s item file. Choose where the main stem divides, how the smaller branches differ from it, and where a visitor will see foliage along the stem. The sketch suggests a habit. You choose the species, colour and grammar.

## The three beds

Read each row as a minimum except for the bed dimensions, which are the enclosing walls. The size targets apply to the mature plant. Every generation must fit the walls and grow more unique segments than the preceding generation.

| Requirement | Starter | Standard | Showcase |
| --- | ---: | ---: | ---: |
| Points | 1 | 3 | 6 |
| Bed width × height | 32 × 32 | 48 × 48 | 64 × 64 |
| Mature height × width | 14 × 8 | 24 × 12 | 38 × 20 |
| Unique stem segments | 60 | 150 | 420 |
| Forks with three or more neighbours | 8 | 24 | 72 |
| Tips beyond the root | 12 | 30 | 90 |
| Rewrite generations | 2 | 3 | 4 |
| Rules with visible effects | 1 | 2 | 2 |
| Distinct leaf or blossom sites | 12 | 36 | 90 |
| Significant stem directions | 4 | 5 | 6 |
| Occupied foliage bands out of eight | 3 | 4 | 4 |
| Minimum canopy distance | 14% | 14% | 14% |

A starter can use one productive rule if it builds a branching structure. A standard plant needs a secondary scale of growth that a visitor can follow from bough to twig. A showcase has enough room for a substantial trunk, several main limbs and a crown with finer subdivisions.

**Stem directions** measure how the wood spreads. The checker groups unique, undirected segments by the nearest 15° axis over a half-turn. Two segments must share an axis for it to count. Drawing the same edge again contributes nothing.

**Foliage bands** measure where the leaves and flowers appear. The checker divides the height from soil to apex into eight equal bands. A mark on a boundary enters the upper band, and a mark at the apex enters band eight. A leaf and a blossom at the same site occupy one band and one site. A fern can meet the floor entirely with leaves.

**Canopy distance** measures where the wood is concentrated. The checker fits each mature stem drawing to an eight-by-eight grid. Each unique segment contributes equal mass, split between the four grid points nearest its midpoint. The score is half the sum of the absolute differences between the two normalized grids, multiplied by 100. It uses the smaller score from the original and horizontally mirrored views. Zero means that all mass lines up. Fourteen percent means at least that fraction has to move between cells. Uniform stretching, extra marks and palette changes alone do little to move mass. Change the scaffold if the checker names a neighbour. The worked Bluebell Sprig in the format guide is also a reference. Its normalized branching pattern stays reserved when the angle changes.

## Six worked specimens

| Tier | Passing design | Rejected design |
| --- | --- | --- |
| Starter | Foxglove Lanterns has 78 segments, 13 forks and leaves or bells on six levels. Its bent side shoots bring the span to 8.11. [Grammar](../test/fixtures/canopies/g007.json) | Bell Ladder has 48 segments and three forks. Extending the cane leaves it five forks short. [Grammar](../test/fixtures/canopies/lazy-g007.json) |
| Standard | Solomon’s Silver Bells arches a leader over recursively divided side sprays. At age five it has 370 segments and 121 accent sites. [Grammar](../test/fixtures/canopies/g014.json) | Bare Seal grows the same network of wood but leaves only five accent sites. The bed needs 36. [Grammar](../test/fixtures/canopies/lazy-g014.json) |
| Showcase | Courtyard Rain Tree’s raised crown has 150 forks, 224 tips and 284 accent sites. Its full 42.15-unit height fits the glass. [Grammar](../test/fixtures/canopies/g024.json) | Small Rain Tree fits the bed and reaches the height target. Its 276 segments and 44 forks fall short of 420 and 72. [Grammar](../test/fixtures/canopies/lazy-g024.json) |

## Check your file

Save your grammar at the slot path given in the item. For bed g007 run the following from the project root.

```sh
node tools/desk-check/local.mjs plants/g007.json
```

Read the measured and required values in the first rejection, revise the grammar and run the command again. A passing final line begins with `ACCEPTED:`. To try the starter witness in place, run `node tools/desk-check/plant.mjs test/fixtures/canopies/g007.json`. The local command compares with the plants currently in your checkout. CI uses the item spec and the neighbours from the event’s trusted base branch.

## Work limits and archived plants

Each file is at most 4,096 bytes. Expansion runs at most eight rewrites with 20,000 symbols per generation. A normal trace allows 4,000 stem steps, 4,000 accents and a stack of 32. The six possible single-rule omissions each get the existing bounded effect check. Richness and craft use the capped mature trace. Measuring directions takes one pass over its unique stems, and measuring foliage levels takes one pass over its accent marks. The distance calculation deposits at most four weights per stem, then compares 64 grid cells twice for each of at most 120 catalogue plants and one format example. The existing exact grammar, shape, growth, overdraw and bounds rules also apply. [Full format](FORMAT.md)

The six original files are recorded by bed ID, original limits and SHA-256 in the base branch’s `desk/legacy.json`. When publishing the collection, the registry checks those exact files under their recorded rules. A new submission to a reopened bed always faces the current floor. Archived plants continue to participate in every contributor’s copy and distance checks.
