# phase 1 core (`src/core/`)

| Module | Does |
| --- | --- |
| `rails.js` | The closed ID lists: tonics, modes, meters, grids, swing presets, chord IDs, roles |
| `theory.js` | Chords from degrees, names and numerals, extension ladder, borrowed palette, voicing, lead pitches, swing warp |
| `resolve.js` | Song document to timed notes: arrangement, stepped tempo map, patterns, choke, leads, mono filter |
| `midi.js` | `.mid` export (format 1: conductor track plus one track per audible lane) |
| `schema.js`, `validate.js` | JSON Schema checked with Ajv, then cross-reference checks. Errors name the field that failed |

`player/index.html` loads a song file, validates it, plays it through `src/audio/player.js`, and exports the `.mid`.

Rules the handoff left open, as implemented (each is one small place in the code if it needs to change):

| Topic | Rule |
| --- | --- |
| Minor dominant | With the project toggle on, a minor triad on degree 5 becomes major (V in Aeolian, Dorian). `quality` overrides it per chord |
| Chord ID case | Version 1 files may hold lower-case degrees (`vi`); the migration upper-cases them. Lower-case `iv` is always the borrowed minor iv |
| Borrowed chords | `bIII`, `bVI`, `bVII`, `iv` come from the parallel Aeolian. `V/V` and `V/vi` are dominants a fifth above the mode's degree 5 and 6 |
| Pattern tone indices | Count up the voiced chord from the bottom and wrap an octave past its top, so index 4 is the octave on a triad and the seventh on a seventh chord |
| Voicing | Bass lanes put the chord's bass tone at the bottom of the register. Other lanes take the close-position inversion nearest the previous chord. Voice leading restarts each section so linked instances sound identical |
| Held steps | A pattern step held across a chord change is re-voiced at the change |
| Swing | A time warp from the kit's preset, at 16ths if the kit's main (first) pattern uses a 1/16 or finer grid, otherwise at 8ths. Fills ride the same warp. Applies to the kit and lanes with `swing_follow`; triplet-grid patterns and leads are left alone |
| Mono | A note either takes over when it starts or stays silent; a cut note does not come back. On a tie, `last` prefers the newer pass |
| Tempo | BPM counts quarter notes in every meter. `ramp_to_next` is read but ignored (ramps are deferred) |
