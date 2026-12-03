# Layered Composer

A browser tool for rapidly creating starting points for compositions. It writes a rough, complete sketch of a song in seconds and hands it to your DAW as MIDI. Static site, no accounts, no server.

**It makes starting points, not finished music.** The goal is to get past the blank page quickly: a form, chords, a groove, a bass line and a melody that hang together well enough to build on. Everything it produces is meant to be changed.

- **What it is for:** trying ideas fast, picking one worth keeping, and exporting it.
- **What it is not for:** detailed note editing, mixing, sound design or final output. Those happen in the DAW, after export.
- **The built-in sounds** are only there so you can hear the sketch while choosing. They are not meant to be the sound of the finished piece.

- [`HANDOFF.md`](HANDOFF.md): the brief, settled decisions, and build order
- [`docs/song-format.md`](docs/song-format.md): file-format spec, with [`docs/example.song.json`](docs/example.song.json)
- [`docs/mockups/`](docs/mockups): UI mockups of the earlier editor (open `Main.dc.html` first)
- [`docs/earlier-editor.md`](docs/earlier-editor.md): notes on the earlier, detailed editor and the code it left behind

## What it does

One screen (`src/app/App.jsx`, `src/app/Sketch.jsx`):

1. **Generate.** Pick a style (pop / rock, dance, hip-hop, ballad, shuffle, bossa) and a form (full song, verse and chorus, AABA, one loop), set the key and tempo, and press Generate. You get a whole song: sections with chords, drums with fills, a bass line, two chord parts, a melody, and a build across the song (a quiet intro, verses that hold back, loud choruses, a soft bridge). Generate again for another; Undo brings the last one back.
2. **Fiddle, from above.** The song has chords of its own, shown above the grid; sections follow them, the way they follow the song's key and tempo, unless they are given their own (`src/editor/progressionOps.js`). Click a section to open it: change a chord from the dropdown under it (the section then goes its own way, and "Use song chords" brings it back), ask for other chords, change its length, key or tempo, repeat, move or delete it. Each cell of the grid sets how much a part plays in a section (the bar) and how hard (the tag). ↻ on a part swaps it for another across the song; "Another build" redraws who plays where.
3. **Export MIDI.** One track per part, with tempo. Notes are refined in the DAW, not here. Bounce to WAV, song files and the song list are under More.

The generator is `src/editor/generate.js`: `generateSong`, and the swaps `rerollChords`, `rerollLane`, `rerollShape`, `resetShape`, `addPart`. It builds an ordinary song document from the factory patterns, so the resolver, MIDI export, storage and file format are unchanged.

### What was removed from the interface

The app used to be a detailed editor. The Patterns view (step and drum editors, the piano roll, recording and the keyboard overlay, the sound panel, the mode strip) and the library dialogs are gone from the interface. Their pure operations remain in `src/editor/` with their tests, and several feed the generator (melody writing, texture, chords), but nothing on screen reaches the rest. Songs made in the earlier editor still open, play and export. The notes written while that editor was built are in [`docs/earlier-editor.md`](docs/earlier-editor.md).

## Run

```bash
npm install
npm run dev
```

Open the printed URL for the app. `/player/` (phase 1 test page) and `/spike/` (phase 0) are still there. Run the unit tests with `npm test`.

The built-in sounds ship in `public/soundfonts/` as two cuts of one SoundFont: `basic.sf2` (drums, bass, electric piano, guitar; about 1.3 MB) loads first, and `full.sf2` (every instrument the styles use; about 5 MB) loads behind it and takes over. `tools/trim-soundfont.mjs` makes both from the source file; see `public/soundfonts/README.txt` for where that came from.

## Deploy

`.github/workflows/pages.yml` tests, builds and publishes `dist` to GitHub Pages on every push to `main`, and can be run by hand. bobbymeyer.com proxies `/poser/` to that deploy. Pages has to be switched on once under Settings -> Pages -> Source: GitHub Actions.

## Phase 0 spike (`spike/index.html`)

One HTML page that answers the three risk questions from the handoff:

| Question | How the page tests it |
| --- | --- |
| Does a lookahead scheduler hold tempo? | Plays the example song's verse (kit + bass) on a loop. A worker timer wakes every 25 ms and schedules the next 120 ms on the audio clock. Counters show late events, smallest lead time, and longest timer gap |
| Does the same stream work over Web MIDI? | Enable MIDI out, pick a port, tick both outputs. MIDI timestamps are mapped from the audio clock, so both outputs follow one clock. Each output has a latency offset in ms |
| Is laptop key rollover and input latency acceptable? | Twelve three-key zones turn green when all three keys register at once. Keys play notes. Latency cards show key event delay and audio latency; tapping Space along with the loop measures the offset by ear |

Scheduling uses `spessasynth_lib`'s `{ time }` option for sample-accurate note events and `MIDIOutput.send(data, timestamp)` for MIDI.

## Phase 1 core (`src/core/`)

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
