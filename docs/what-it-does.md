# what it does

One screen (`src/app/App.jsx`, `src/app/Sketch.jsx`):

1. **Generate.** Pick a style (pop / rock, dance, hip-hop, ballad, shuffle, bossa) and a form (full song, verse and chorus, AABA, one loop), set the key and tempo, and press Generate. You get a whole song: sections with chords, drums with fills, a bass line, two chord parts, a melody, and a build across the song (a quiet intro, verses that hold back, loud choruses, a soft bridge). Generate again for another; Undo brings the last one back.
2. **Fiddle, from above.** The song has chords of its own, shown above the grid; sections follow them, the way they follow the song's key and tempo, unless they are given their own (`src/editor/progressionOps.js`). Click a section to open it: change a chord from the dropdown under it (the section then goes its own way, and "Use song chords" brings it back), ask for other chords, change its length, key or tempo, repeat, move or delete it. Each cell of the grid sets how much a part plays in a section (the bar) and how hard (the tag). ↻ on a part swaps it for another across the song; "Another build" redraws who plays where.
3. **Export MIDI.** One track per part, with tempo. Notes are refined in the DAW, not here. Bounce to WAV, song files and the song list are under More.

The generator is `src/editor/generate.js`: `generateSong`, and the swaps `rerollChords`, `rerollLane`, `rerollShape`, `resetShape`, `addPart`. It builds an ordinary song document from the factory patterns, so the resolver, MIDI export, storage and file format are unchanged.
