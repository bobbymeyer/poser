# Layered Composer

A browser tool for rapidly creating starting points for compositions. It writes a rough, complete sketch of a song in seconds and hands it to your DAW as MIDI. Static site, no accounts, no server.

**It makes starting points, not finished music.** The goal is to get past the blank page quickly: a form, chords, a groove, a bass line and a melody that hang together well enough to build on. Everything it produces is meant to be changed.

- **What it is for:** trying ideas fast, picking one worth keeping, and exporting it.
- **What it is not for:** detailed note editing, mixing, sound design or final output. Those happen in the DAW, after export.
- **The built-in sounds** are only there so you can hear the sketch while choosing. They are not meant to be the sound of the finished piece.

- [`HANDOFF.md`](HANDOFF.md): the brief, settled decisions, and build order
- [`docs/song-format.md`](docs/song-format.md): file-format spec, with [`docs/example.song.json`](docs/example.song.json)
- [`docs/mockups/`](docs/mockups): UI mockups (open `Main.dc.html` first)

## What it does

One screen (`src/app/App.jsx`, `src/app/Sketch.jsx`):

1. **Generate.** Pick a style (pop / rock, dance, hip-hop, ballad, shuffle, bossa) and a form (full song, verse and chorus, AABA, one loop), set the key and tempo, and press Generate. You get a whole song: sections with chords, drums with fills, a bass line, two chord parts, a melody, and a build across the song (a quiet intro, verses that hold back, loud choruses, a soft bridge). Generate again for another; Undo brings the last one back.
2. **Fiddle, from above.** The song has chords of its own, shown above the grid; sections follow them, the way they follow the song's key and tempo, unless they are given their own (`src/editor/progressionOps.js`). Click a section to open it: change a chord from the dropdown under it (the section then goes its own way, and "Use song chords" brings it back), ask for other chords, change its length, key or tempo, repeat, move or delete it. Each cell of the grid sets how much a part plays in a section (the bar) and how hard (the tag). ↻ on a part swaps it for another across the song; "Another build" redraws who plays where.
3. **Export MIDI.** One track per part, with tempo. Notes are refined in the DAW, not here. Bounce to WAV, song files and the song list are under More.

The generator is `src/editor/generate.js`: `generateSong`, and the swaps `rerollChords`, `rerollLane`, `rerollShape`, `resetShape`, `addPart`. It builds an ordinary song document from the factory patterns, so the resolver, MIDI export, storage and file format are unchanged.

### What was removed from the interface

The app used to be a detailed editor. The Patterns view (step and drum editors, the piano roll, recording and the keyboard overlay, the sound panel, the mode strip) and the library dialogs are gone from the interface. Their pure operations remain in `src/editor/` with their tests, and several feed the generator (melody writing, texture, chords), but nothing on screen reaches the rest. **The sections below from "Phase 2" on describe that earlier editor**; read them as notes on the code in `src/core/` and `src/editor/`, not on the current screen. Songs made in the earlier editor still open, play and export.

## Run

```bash
npm install
npm run dev
```

Open the printed URL for the app. `/player/` (phase 1 test page) and `/spike/` (phase 0) are still there. Run the unit tests with `npm test`.

The built-in sounds ship in `public/soundfonts/` as two cuts of one SoundFont: `basic.sf2` (drums, bass, electric piano, guitar; about 1.3 MB) loads first, and `full.sf2` (every instrument the styles use; about 5 MB) loads behind it and takes over. `tools/trim-soundfont.mjs` makes both from the source file; see `public/soundfonts/README.txt` for where that came from.

## Phase 2 app (`src/app/`, `src/editor/`, `src/storage/`)

A section view with the chord lane only. Type degrees, hear them, change key and mode, and it is saved in the browser.

| Part | Where | Notes |
| --- | --- | --- |
| Chord editing | `src/editor/chordOps.js` | Pure functions: typing at the caret, delete, split, shared-edge drag, extension ladder, inversion. Blocks always tile with no gaps |
| New project | `src/editor/template.js` | One empty 8-bar section, with role defaults for the kit, bass and pad lanes |
| UI | `src/app/` | React. `project.js` holds the song, caret, sticky length and undo history |
| Live playback | `src/audio/engine.js`, `player.js` | The section loops; edits swap in without moving the playhead, and sounding chords are re-struck |
| Storage | `src/storage/` | Dexie autosave to IndexedDB after every change; `.song.json` save and open through the File System Access API, with download and upload as the fallback |

Mode audition: press a mode in the row and drag. The loop keeps playing in the mode under the pointer, changed blocks turn amber and show what they were, and releasing commits.

## Phase 3 pattern lanes

A new project has kit, bass and pad lanes already playing factory patterns, so typing chords gives a full groove. Select a lane to edit it.

| Part | Where | Notes |
| --- | --- | --- |
| Factory library | `src/factory/patterns.js` | Reads `library.json` (see phase 8). It began as 13 patterns in 4/4: five grooves and a fill, four bass, three pad |
| Pattern editing | `src/editor/patternOps.js` | Pure functions: lane layout (one pattern per lane, plus a kit fill on the last bar), drum cell cycling, step notes, grid and length changes, make unique |
| Drum grid | `src/app/PatternEditors.jsx` | Pads by steps. Click cycles off, normal, accent, ghost; right-click clears. Grid, swing and fill controls |
| Step editor | same file | Chord tones by steps for bass and pad. Click adds, drag holds, click removes |
| Library | same file | Hovering a pattern plays it against the running loop; clicking uses it. A groove brings its swing preset |

Editing a factory pattern first moves it to a new ID inside the song, so a song never holds an altered pattern under a factory ID, and the library always offers the original. Every clip that used the pattern follows the edit.

## Phase 4 sections and arrangement

| Part | Where | Notes |
| --- | --- | --- |
| Arrangement logic | `src/editor/arrangeOps.js` | Pure functions: add a section from a template, copy a linked instance, move, bake, remove, and a per-instance description (counts, key lift, tempo change) |
| Strip and overview | `src/app/Arrangement.jsx` | Click selects, drag moves, Alt-drag copies a linked instance. The overview shows one card per instance with chords, lane activity, and amber chips where key or tempo changes | The overview was later replaced by the song view, described further down.
| Selected instance | `src/app/project.js` | Editor state now carries the selected instance; undo restores it |
| Transport | `src/app/App.jsx`, `src/audio/engine.js` | "Loop section" loops the selected instance. "Play song" plays from it to the end, and the screen follows the instance that is playing |

Rules as built:

- Instances of one section are linked and share everything except leads. The header shows "Edits affect N instances".
- **Bake** deep-copies the section for the selected instance only, under the next free name ("Chorus 2", then "Chorus 3"). A key change is a bake followed by moving the section key up or down.
- A new section takes its key, tempo and lane patterns from the selected one and starts with no chords. Templates: Intro (4 bars), Verse, Chorus, Bridge (8), Outro (4).
- Patterns stay linked across sections and bakes until edited apart with "Make unique".
- Deleting the last instance of a section deletes the section. Undo brings it back.

## Phase 5 live play and recording

| Part | Where | Notes |
| --- | --- | --- |
| Recording logic | `src/editor/liveOps.js` | Pure functions: zones and key map, claim and release, lead keys, MIDI pitch to lead note, and `applyTake`, which applies one loop pass of playing to the song |
| Live controller | `src/app/live.js` | Turns key presses and MIDI notes into sound, and into a take while recording. Hands the take over when the loop comes round |
| Overlay and bottom bar | `src/app/Live.jsx` | Keyboard tinted by lane with the note under each key, zone assignment, record context, count-in, latency, MIDI keyboard, undo |
| Lead view | `src/app/LeadView.jsx` | A piano roll across the lane's register. Draw a note by dragging on the grid, drag a note to move or re-pitch it, drag its right edge to stretch it, right-click or ⌫ to delete it. Passes are tinted, with mute and delete per pass, and dashed outlines for notes the mono filter silences |

How it behaves:

- **Play mode** (the "Keyboard overlay" button, or `` ` ``): letter keys play their zones and arrows move the lead keys. The number row still enters chords unless a lane claims it. Other editing keys are off. Esc leaves play mode.
- **Record** (`⇧ Space`) works over "Loop section". Each loop pass is applied in one step when the loop comes round, so you hear a pass back on the next time through and one pass is one undo step.
- **Drums:** a hit replaces that pad on the nearest step of whichever pattern is playing (groove or fill). ⌥ is a ghost, ⇧ an accent. Hold ⌫ and tap a pad to erase it; with the kit lane selected while recording, ⌫ alone clears the pattern.
- **Bass and pad:** keys are chord tones 1-3. A played step replaces what was on that step. They sound against the chord under the playhead ("Follow song") or the chord before the cursor ("Pinned").
- **Editing leads:** recorded and drawn notes are edited the same way. Notes snap to the key and to the Snap grid; ⇧ allows a note outside the key. Drawn and pasted notes join the newest pass.
- **Selecting:** the Select tool (or ⌘-drag) draws a box around notes; ⇧-click adds or drops one; ⌘A takes all. Dragging a selected note moves the whole selection, in key by scale steps or with ⇧ by semitones; dragging a right edge stretches them all.
- **Selection commands:** copy, cut, paste (at the pointer), duplicate, reverse, invert (mirrored by scale steps around the first note), ÷2 and ×2 (lengths and spacing together, from the first note), quantize, delete, and a velocity slider. Arrow keys nudge in time and transpose by scale step (⇧ semitone, ⌥ octave). The clipboard lasts for the page, so notes can be pasted into another section or lane, where they take that section's key.
- **Keyboard focus:** the roll takes these keys after a click inside it and gives them back on a click elsewhere, so ⌫ and the arrows still edit chords when the roll is not in use.
- **Leads:** six keys are six scale degrees; ← → slide them along the scale, ↑ ↓ change octave, ⇧ raises a semitone. Notes snap to the quantize grid as recorded and are tagged with a pass number.
- **MIDI keyboard:** plays and records the selected lead lane (or the first one).
- **Timing:** key presses are placed where they were heard: the audio output latency is subtracted, plus the "Input latency" trim, which is saved per browser.

Recorded patterns follow the same rule as edited ones: a factory pattern becomes a copy in the song, and linked clips change together.

## Phase 6 sound sources, mixer and bounce

| Part | Where | Notes |
| --- | --- | --- |
| Lane logic | `src/editor/laneOps.js` | Pure functions: add a lane by role, delete a lane with its clips and lead notes, switch a lane between a SoundFont and MIDI out, mixer settings, and what a bounce skips |
| Engine | `src/audio/engine.js` | Loads the SoundFonts a song's lanes ask for, lists their presets, and holds MIDI access |
| SoundFont storage | `src/storage/db.js` | Files are stored in IndexedDB under `sha256:` plus their digest, the same hash the song file records |
| Sound panel | `src/app/SoundPanel.jsx` | Per lane: SoundFont and instrument, or MIDI port, channel and program; volume, pan, latency offset, voices; delete lane. Also the bounce dialog |
| Bounce | `src/audio/bounce.js` | Renders the SoundFont lanes through an `OfflineAudioContext` and encodes 44.1 kHz 16-bit stereo WAV |

How it works:

- **Several SoundFonts at once.** Each user SoundFont is loaded into the synth at its own bank offset, and a lane on it sends that bank before its program. The picker lists every bank of the file; a lane stores the bank only when it is not 0 (format version 2).
- **A SoundFont this browser does not have.** The lane plays on the factory SoundFont and is flagged "SoundFont not found", with the file name the song recorded. Loading a file puts the lane on it.
- **A MIDI port this machine does not have.** The lane is flagged "device not found" and is silent, as the spec says.
- **Mixer.** Master in the top bar; volume on each lane header; pan and latency offset in the sound panel. Dragging a slider is one undo step.
- **Bounce.** The dialog lists the audible MIDI-out lanes it will skip, renders the whole song with a 2.5 s tail, honours mute and solo, and applies the master volume.
- **Lanes.** One kit, up to two leads, any number of bass, pad, arp and comp.

## Phase 7 hardening

| Part | Where | Notes |
| --- | --- | --- |
| Migrations | `src/core/migrate.js`, `loadSong` in `validate.js` | One function per format version, run in order on every open: files, stored songs and snapshots. The format is now version 2 (see `docs/song-format.md`) |
| Song list, snapshots, backups | `src/storage/db.js` | List, duplicate and delete songs; keep the last 20 snapshots per song; remember when each song was last saved to a file; ask for persistent storage |
| One tab per song | `src/storage/tabs.js` | A `BroadcastChannel` handshake. The tab that arrives second is read-only until "Use here" takes the song over |
| Songs dialog | `src/app/Songs.jsx` | Songs in this browser, snapshots of the open one, stored SoundFonts with sizes, and whether storage is persistent |

How it behaves:

- **Opening an older file.** It is migrated, then validated; the chip says which format it came from. Saving writes the current format. The original file is not touched.
- **Newer files.** A file with a newer `format_version` is refused. A file with a newer `rails_version` opens read-only.
- **Snapshots.** One every ten minutes while a song is being edited, one before a file replaces a song already in the browser, and one before a snapshot is restored.
- **Backup chip.** "Saved locally · last backed up N days ago". It turns amber once an edited song has never been saved to a file, or not for seven days. Clicking it saves a file. Opening a song from a file counts as a backup.
- **Persistent storage** is requested after the first edit. The Songs dialog shows the answer.
- **Read-only** means edits and undo are ignored and nothing is autosaved; playback and selection still work.

## Phase 8 starter content and library

| Part | Where | Notes |
| --- | --- | --- |
| Factory library | `src/factory/library.json` | 26 patterns (grooves, three fills, bass, pad, arp, comp), 9 chord progressions, 4 ready-made sections. Read by `src/factory/patterns.js` |
| Starter song | `src/factory/starter.song.json` | Verse, Chorus, Verse, a Chorus lifted a tone, Outro: 36 bars, 80 seconds, with a melody in the choruses. A first visit opens it with a "Play the starter song" button |
| Library logic | `src/editor/libraryOps.js` | Tile a progression across a section, save chords, patterns and sections as entries, add a library section to a song, export |
| User library | `src/storage/library.js`, `src/app/Library.jsx` | Saved entries live in the `library_*` IndexedDB stores and are offered in every song |

How it works:

- **Progressions** sit under the chord lane. Hovering one plays it against the loop; clicking replaces the section's chords, repeating the progression to fill the section.
- **Ready-made sections** are in the "Add section" menu, beside the empty templates. They bring their chords, key, tempo and patterns; clips for lanes the song lacks are left out.
- **Saving:** "Save to library" on a pattern editor, "Save these chords" under the chord lane, "Save section" in the section header.
- **Library entries are frozen**, like factory ones: a song holds a copy, and editing that copy moves it to a new ID, so the library always hands out what was saved.
- **Authoring the factory content:** the Library dialog's "Export library.json" writes the factory library plus everything saved, in the format of `src/factory/library.json`. Replacing that file with the export makes the saved entries factory content. The starter song is an ordinary song file: open it, change it, "Save file", and replace `src/factory/starter.song.json`.

## Writing leads for the user (`src/editor/composeOps.js`)

Two buttons under the lead roll, "Write for me". Both are pure functions of the song and a seed.

| Button | Does |
| --- | --- |
| Suggest melody | Writes a melody across the section as a new pass: one phrase of two bars (one in a section shorter than four), then that phrase again with a new ending, a contrasting phrase on the same rhythm, and a return that ends the section |
| Develop selection | Takes the selected notes as the phrase (rounded out to whole bars) and fills the rest of the section from it the same way. It replaces the notes after the phrase |
| Sparse / Medium / Busy | How many notes "Suggest melody" writes: mostly quarters and halves, the default mix, or mostly eighths. "Develop selection" keeps the rhythm of the selected notes, so the switch does not change it |
| Try another | Replaces the last result with a different one, at the current setting |

Rules as built:

- **Chord tones where they are heard.** A note on a strong beat (the bar line and the half bar; the bar line only in 3/4), a note of a dotted quarter or longer, and the last note of each phrase are tones of the chord under them. When a phrase returns over a different chord, such notes move one scale step to fit.
- **The ending.** The last note is held and goes to the tonic if the last chord has it, otherwise to the nearest chord tone.
- **Shape.** Steps are likelier than leaps, a leap is followed by a step back, a phrase rises in its first half and falls in its second, and everything stays in the lane's register. A phrase that leaves the register is moved by octaves.
- **Contrast** keeps the rhythm and mirrors, reverses, rotates or stretches the pitches.
- **Nothing new in the file.** The result is ordinary lead notes in their own pass, so it is edited, muted and deleted like a recorded pass, and each button press is one undo step.

## Pattern variations and chord suggestions

| Part | Where | Notes |
| --- | --- | --- |
| Variations | `src/editor/patternOps.js`, the "Variations" row in `src/app/PatternEditors.jsx` | Pure functions on one pattern; the random ones take a seed |
| Next chords | `src/editor/suggestOps.js`, chips in the chord lane header (`src/app/App.jsx`) | A table of which chord follows which |

Variations, on the drum grid and the step editor:

- **Shift** slides the pattern one step earlier or later, wrapping at the end.
- **Thin** takes out about half of the least important notes: ghost hits first, then whatever sits on the weakest steps in use. Anything on the bar line stays.
- **Vary** changes about a third of the notes that are not on the bar line or the half bar. A drum hit moves one step or swaps between normal and ghost, and one ghost hit is added. A bass or pad note keeps its place and takes a neighbouring chord tone, so the rhythm is unchanged.
- **Generate fill** (kit only) writes the last-bar fill from the groove: the groove's first half, then snare and tom hits that get likelier step by step, moving from snare to high tom to low tom and ending on two accents. Pressing it again rewrites the same fill rather than adding patterns to the song.

They edit the pattern like any other edit, so linked clips follow; "Make unique" first to change one section only.

Next chords: up to three chips under "Next" in the chord lane header. Clicking one types it at the cursor; Enter types the first. The table counts what follows what in the factory progressions and sections, the progressions saved to the library, and this song's other sections, each read as a loop. What followed the last two chords counts three times as much as what followed the last one, and the chord just entered is never suggested. Rests are skipped. Chord IDs are degrees, so the suggestions do not depend on the key, and they are not adjusted for the mode.

## Velocity shape and lane feel

| Part | Where | Notes |
| --- | --- | --- |
| Shape velocity | `shapeOp` in `src/editor/liveOps.js`, a row under the lead roll | Sets the selected notes' velocities along a ramp from the first note to the last: a from value, a to value, and a curve (Even, Late, Early). Notes that start together get one velocity. One undo step |
| Feel | `FEELS` in `src/core/rails.js`, `applyFeel` in `src/core/resolve.js`, `setFeel` in `src/editor/laneOps.js`, a select in the sound panel | A lane preset: Exact, Light (up to 8 ticks and 8 velocity either way) or Loose (16 and 14); Drifting and Live are described further down |

How feel works:

- **Derived, like swing.** The stored notes do not change. The offsets are worked out in the resolver, so playback, the bounce and the `.mid` export all get them.
- **Repeatable.** An offset is fixed by the lane and the note's place in the section, with small offsets likelier than large ones. A song plays the same way every time, a note keeps its offset while others are edited, and linked instances sound identical.
- **Notes stay in step with each other.** Notes that start together move together, and a note's end moves with whatever starts there, so chords stay chords and a mono line keeps handing over cleanly.
- **On top of swing.** A swung lane is swung first.
- **Rails version 2.** Choosing a feel stamps the song with `rails_version` 2. Builds from before this change refuse such a file as using options from a newer version.

## Song forms and pentatonic leads

| Part | Where | Notes |
| --- | --- | --- |
| Song form | `SONG_FORMS` and `applySongForm` in `src/editor/libraryOps.js`, the "Song form" menu in the arrangement tools | Lays the whole song out in one step: verse and chorus with a bridge (8 sections), a short verse and chorus (4), or AABA (4) |
| Pentatonic leads | `leadDegrees` in `src/core/theory.js`, `setLeadScale` in `src/editor/laneOps.js`, the "Keys" switch on the lead roll | A lead lane setting, `lead_scale` |

Song form, as built:

- **Sections are matched by name.** A section the song already has is used as it is. Its instances keep their order and their leads, and a linked instance is added wherever the form repeats it.
- **Missing sections are made** in the key and tempo of the selected section: from the library section of that name (one you saved is preferred over the factory one), otherwise as a copy of the selected section's lanes. The bridge is made that way, with the vi IV I V progression.
- **Empty sections get chords**; a section that has chords keeps them.
- **Nothing is deleted.** Instances the form has no place for stay after it. One undo step.

Pentatonic, as built:

- **Five degrees.** 1 2 3 5 6 in the modes with a major third (Lydian, Ionian, Mixolydian), 1 3 4 5 7 in the others.
- **Lead keys.** The six keys step through those five, so the sixth key is the first an octave up, and the arrows slide along them.
- **Written melodies.** "Suggest melody" and "Develop selection" stay on the five degrees. Strong notes are still chord tones wherever the chord has one of the five.
- **Not limited:** drawing in the roll, a MIDI keyboard, and notes already stored.
- **Rails version 2**, stamped like a feel.

Limits so far: recording only over "Loop section", meter fixed at 4/4 (every factory pattern is 4/4), one pattern per lane per section (plus the kit fill), and pass mute lasts for the session.

## Texture: how much of each lane plays where (`src/editor/textureOps.js`)

Two ideas from Iannis Xenakis's *Musiques formelles*: the lanes × time grid of *Achorripsis*, and the density level with memory that drives the orchestration in his ST program. The **Texture** grid is under the cards in the Overview: lanes down, arrangement instances across.

- **Cells.** Each cell is silent, sparse, medium or full. Click a cell to step it. A cell set by hand has a heavy border.
- **Density.** Each instance can take a level from 0 (nearly empty) to 6 (everything). The level gives every lane a cell by its role: at 0 only a thinned pad plays, the bass comes in at 1, kit and arp at 2, comp at 3, and everything is full at 6. Leads always play unless their cell is set to silent. Setting a density resets the cells under it.
- **Build for me.** Gives every instance a density. The level moves from one section to the next by a step that is usually small and now and then large. A section that comes back stays as it was or grows by one. Each click gives another.
- **Scatter.** Fills every cell by chance, each on its own, so most cells come out quiet and a few dense. No section is left empty and lead lanes are left alone.
- **Loudness and register.** Two more rows above the cells. Loudness makes a whole section soft or loud by scaling every velocity. Register set to high plays the pad, comp and arp lanes an octave up.
- **Contrast.** After Xenakis's *Duel*. The rhythm lanes (kit, bass) and the chord lanes (pad, comp, arp) each draw a level per section from a table that scores every pairing, high where the two groups contrast and low where they match. A section that comes back resumes its pairing, and two different sections in a row never get the same one.
- **Linked.** After *Analogique A*. Every section gets a register (as written or high), a loudness (soft or loud) and a density (2 or 5). Each is drawn from the section before, and the rule each one follows is chosen by the other two, so the three move together instead of drifting apart. The odds are the book's. A section that comes back takes the states it had.
- **Hold, break, return.** The same linked rules, disturbed once: the song runs, is held for one or two sections on the texture with every switch flipped, jumps away from it, then settles back. It needs four or more sections and treats each one separately, repeats included.
- **Clear.** Every lane plays in full everywhere, at its written loudness and register.
- **In the section view,** a lane that is not full in the selected instance shows its level as a tag in the lane header. Click the tag to step it.

How it works:

- **Derived.** Patterns are not changed. The resolver leaves notes out, so playback, the bounce and the `.mid` export all follow the grid, and the lane rows show what is left.
- **By place in the bar, not by chance.** Medium keeps what falls on an eighth note and drops off-beat ghost hits. Sparse keeps what falls on a beat and drops every ghost hit. A pattern with nothing in those places keeps its strongest places instead, so only a silent cell silences a lane.
- **Per instance.** The grid is stored on the arrangement instance, so linked instances of one section can differ: the last chorus can be fuller than the first.
- **Rails version 3.** Setting a density, a cell, a loudness or a register stamps the song with `rails_version` 3. Earlier builds refuse such a file as using options from a newer version.

## Combining rhythms and rhythm by chance

Two more ideas from *Musiques formelles*, in a **Rhythm** row under the Variations row of both pattern editors.

- **Combine.** Pick how, pick another lane's pattern in this section (a kit one pad at a time), press Combine. *Remove where it plays* takes this pattern's notes off the other's notes, for example the bass off the kick. *Keep only where it plays* locks one to the other. *Add where it plays* and *Add in its gaps* put new notes there. In the kit editor you first pick the pad to change, and its own other pads are offered too.
- **Chance rhythm.** Rewrites where the notes fall. The gap from one note to the next is drawn so that short gaps are common and long ones rare (Xenakis's exponential law), which gives bursts with rests between them, not an even spread. Sparse, medium and busy set the average. In the kit it rewrites the chosen pad only.

How they work:

- **Compared in time.** Patterns on different grids or of different lengths combine: the other pattern loops, and a note anywhere inside one of this pattern's steps counts for that step.
- **Added notes.** A new drum hit is a normal hit. A new pitched note lasts one step and takes the chord tones the pattern last played before it.
- **Chance rhythm keeps the material.** A pitched pattern keeps what it plays, in order, and only the places change. Every note becomes one step long, so held chords turn into stabs.
- **One undo step each,** and like the variations they change the pattern everywhere it is linked.

## Song key and tempo, with changes per section (`src/editor/keyOps.js`)

The key and the tempo belong to the song. A section stores only how it differs.

- **Song.** The section header has the song's BPM, tonic and mode. Changing any of them moves every section.
- **Section tempo.** A change in BPM or in percent, shown with the tempo it comes to: a song at 110 with a bridge at −10% plays the bridge at 99. A percentage follows the song when its BPM changes; a BPM change keeps its distance.
- **Section key.** A number of semitones above or below the song's key, shown with the key it comes to: a song in C Aeolian with a section at −2 plays that section in B♭ Aeolian. Change the song to E and the section moves to D.
- **Mode.** The mode strip sets the song's mode. Tick "This section only" to give the selected section a mode of its own; untick it to put the section back on the song's mode.
- **Library sections** join the song's key and tempo when added. A section saved from a song keeps its own changes.
- **Format 3.** Older songs are converted when opened: the song takes the key and tempo of its first section and every other section keeps its difference, so nothing sounds different. Builds from before this change refuse a format 3 file.

How it works: `sectionKey(song, section)` in `src/core/theory.js` works out `{ tonic, mode, bpm }`, and `keyed` returns a section with them filled in for reading. The result is never stored.

## Note pools and the chance setting

The last two ideas from *Musiques formelles*.

**Note pools** (`src/editor/poolOps.js`), after *Herma*. The song has two or three named sets of scale degrees, A, B and optionally C. Each section can say how it combines them, and the lead keys and the suggested and developed melodies in that section keep to the result. The row is under the lead roll.

- **Pools.** Click the numbers 1-7 to put a degree in a pool or take it out. A song starts with A = 1 2 3 5 and B = 3 5 6 7. "+ C" adds a third.
- **This section.** All notes, one pool, or a combination: in both, in either, in one and not the other, in one or the other and not both, not in a pool (the scale's other degrees), and, with three pools, "in one pool only, or in all three". The notes it comes to are shown next to it.
- **Plan song.** Gives every section a combination in the order the song first plays them: the plain pools first, then things made from them, so the pools are heard before their combinations. Each press gives another order for the combinations.
- **With pentatonic.** A pentatonic lane plays the degrees the pentatonic and the pool share. Where they share nothing the pool wins.
- **Notes already written are not changed.** Pools are scale degrees, so they follow the key and the mode.
- **Rails version 4.** Using pools stamps the song with `rails_version` 4.

**Chance.** Xenakis measures how ordered a passage is and treats that as something to shape. Here it is a slider on the tools that draw by chance.

- **Texture generators** (Regular to Random, in the Texture header). In the middle the five buttons work as described above. To the left the likeliest thing always happens: Build moves one level at a time, Scatter gives every cell the average level, Contrast keeps to the best-scoring pairings, and Linked settles into a fixed cycle. To the right every outcome is as likely as any other.
- **Chance rhythm** (Even to Bursts, in the Rhythm row). In the middle gaps follow the chance law. To the left they even out until the notes are equally spaced; to the right the bursts get tighter and the rests longer, with the same number of notes on average.
- **Not stored.** The slider is a setting of the tool, not of the song. As Xenakis warns, it measures order, not quality.

## Morphing one pattern into another

From Mathews and Rosler's chapter in *Music by Computers* (1969). The **Morph** row is under the Rhythm row in both pattern editors.

- **What it does.** Pick a pattern to end on and press "Morph across this section". The lane's pattern in this section is replaced by one that starts as it was and ends as the other, changing a little each time the pattern comes round. An 8-bar section with a 1-bar pattern gets eight stages.
- **What you can morph into.** The lane's patterns in the song's other sections come first (so a verse can grow into the chorus groove), then the library's patterns for that lane.
- **Drums.** Each pad is blended on its own. A pad both patterns use has its hits slide from the old places to the new ones. A pad only one pattern uses fades out or in, least important hits first.
- **Pitched lanes.** The places, the chord tones, the octave, the velocity and how much of its gap each note fills are all blended.
- **The original is kept.** The section gets a new pattern named "A → B". Other sections that play A or B are unaffected, and the kit's fill stays.

How it works: a rhythm is treated as a function of time whose value, at any moment, is the length of a note that would land back on the pattern. A weighted mix of two such functions is still a rhythm, so the in-between stages need no special cases for patterns with different numbers of notes. Results are snapped to the finer of the two grids. The two patterns must have the same meter.

## Rhythm lock, pitch cycles and lane accents

Three more from Mathews and Rosler's chapter in *Music by Computers*.

- **Move onto its rhythm** (a fifth way to Combine, in the Rhythm row). The pattern keeps what it plays but takes its places from another lane's pattern or another kit pad: the bass onto the kick, a comp onto the pad. Each note takes the chord tones the pattern was playing at that moment, and fills as much of its gap as before. The Loose-Locked slider stops part of the way.
- **Pitch cycle** (pitched patterns, a row of its own). The rhythm repeats as it is but the pitches come round after only the first few of them, so each time they land on different notes of the rhythm. A one-bar riff of four notes with a three-pitch cycle becomes a three-bar phrase. The pattern is written out until the two line up again, up to 16 bars.
- **Accent** (per lane, next to Feel in the sound panel). How hard the lane plays by place in the bar, on top of what its pattern says: Downbeat leans on the bar line, Metric adds a lighter lean on the half bar, Backbeat leans on beats 2 and 4, Offbeat leans between the beats. It is worked out at playback like feel and swing, so patterns and lead notes are unchanged, and it applies in the bounce and the `.mid` export.

Notes:

- **Lock and pitch cycle rewrite the pattern**, one undo step each, everywhere it is linked. Use Make unique first to change one section only.
- **Accent is measured before swing**, so a swung off-beat still counts as an off-beat.
- **Rails version 5.** Choosing an accent stamps the song with `rails_version` 5.

## Melody rules, drifting feel and striking held notes again

Three more ideas from *Music by Computers* (von Foerster and Beauchamp, 1969).

- **Melody rules** (`src/editor/composeOps.js`; the "leaps up to" select in the lead's Write for me row). Suggest melody and Develop selection now write by three rules. No move inside a phrase is wider than the setting (a fourth, a fifth or an octave), and none is a tritone. A leap of a fourth or more is answered by a step back the other way. And a tendency note resolves: the 7th rises to 1 and the 4th falls to 3, in the modes where those notes sit a semitone away (so not in Aeolian). The writer leans toward the rules as it goes, then `mend` moves single notes that still break one, and of up to twelve melodies from one seed the cleanest is kept. Strong, long and last notes stay chord tones through all of this. Notes a beat or more apart count as separate phrases, and between phrases only a move wider than an octave counts. `melodyFaults` lists what a line breaks. A motif you wrote is never changed, so a development can only keep the rules as far as the motif allows.
- **Drifting and Live feels** (two more values of the lane's Feel). Drifting is Light plus a slow wander: the lane moves up to 14 ticks ahead of and behind the beat, and a little louder and softer, over a few bars. Live adds slips: about one off-beat note in 25 comes in 36 ticks late and quieter, or is left out. A note on a beat never slips, and a lead note or a note longer than a beat is never left out. Like the other feels it is worked out at playback from the lane and the note's place, so it is the same every time, in the bounce and in the `.mid` export. Choosing either stamps the song rails version 6.
- **Held notes: Strike again** (`restrikePattern` in `src/editor/patternOps.js`, `restrikeOp` in `src/editor/liveOps.js`; a row in the pitched pattern editor and in the lead editor). The row counts the notes held longer than about 2 seconds at the section's tempo. One click cuts each into repeated notes every half beat, beat or two beats: Repeat it leans on the first strike, Repeat, fading dies away, Repeat, growing builds to the note's own velocity. In a pattern, Stagger the chord instead brings a held chord's notes in one after another, lowest first, still ending together. In the lead editor the button works on the selected notes if there are any.

## A harmony voice, four variants and notes that ring over a section's end

The last three ideas taken from *Music by Computers*.

- **Harmony** (`harmonise` in `src/editor/composeOps.js`; a row in the lead editor). Add harmony writes a second voice with the line's rhythm, a third or a sixth away within the key, as a new pass. "Thirds and sixths below" picks note by note: the interval that is a tone of the chord under it, otherwise the one nearer the voice's last note. The voice keeps to the lane's register, its scale and the section's note pool, and is a little quieter. It works on the selected notes or on all of them, and can be written to this lane or to the other lead lane. A mono lane plays only one of the two voices, and the row says so.
- **Make four variants** (`src/editor/variantOps.js`; buttons in the arrangement strip's tools). One click puts up to four trial copies of the section after it in the arrangement, each with one thing changed and named for it, such as "Verse (bass on the kick)". The changes come from what the app already does: the kit varied or thinned, the bass thinned or moved onto the kick, a new melody, the melody in thirds and sixths, held chords struck again, a chord lane's rhythm by chance. Only changes that apply to the song are used, and pressing again starts from a different one. Play through them, then **Keep this variant** (it takes the original's place everywhere the original plays, keeps the original's name, and the others go) or **Discard variants**. A trial copy is an ordinary section with a `variant_of` field naming its original.
- **Section ends: Ring on** (a lane setting in the sound panel, `hold` on the lane; `resolveSong`). A note that reaches the end of a section sounds on into the next one until the lane's next note there, for at most a bar (`RING_MAX`). That gives a last melody note tied over the bar line, or a pedal note under a new section. A lane whose next section starts with a note on the first beat is unchanged, the song's last section still ends where it ends, and the kit never rings. It is worked out at playback, so the stored notes are not changed, and it applies in the bounce and the `.mid` export. Both this and `variant_of` are rails version 7.

## The song view (`src/app/Compose.jsx`)

The app opens on the whole song as a grid, one level above the notes. The view switch at the top reads **Song** and **Patterns**.

- **Sections run across, lanes run down.** Column width follows the bar count. Drag a section head to reorder; Alt-drag copies a linked instance. Add section and Song form are above the grid, next to the song's tempo and key.
- **Click a section head to open it.** The open head holds the section's name, bars, key shift and tempo shift, its chords, and its actions (Open patterns, Duplicate, Make separate, move, Make four variants, Delete). Click again, or open another, to close it.
- **Chords are edited in place.** Each chord is a block as wide as it is long. Click one for a dropdown: the seven chords of the key by numeral and name, the borrowed chords, Rest, then extension, sus, inversion, quality, length and Remove. "+ chord" adds the chord that most often comes next; "Use a progression" replaces the section's chords. The pure operations are `setChord`, `removeAt` and `append` in `src/editor/chordOps.js`.
- **Each cell sets two things for one lane in one section.** The bar is how much the lane plays (click to step silent, sparse, medium, full, as before). The tag beside it is how hard it plays: normal, loud or soft (click the tag, or Shift-click the bar). Intensity is new: `intensity` on the arrangement instance, a map from lane to `soft` or `loud`, multiplied with the section's Loudness at playback (`setIntensity`, `cycleIntensity` in `src/editor/textureOps.js`; rails version 8).
- **Notes live one level down.** A lane's name, the pattern name in the open column, or Open patterns goes to the Patterns view for that section with the lane selected. The Patterns view is the former Section view, unchanged.
- The Density, Loudness and Register rows and the generators (Build, Scatter, Contrast, Linked, Hold, break, return) moved here from the old Overview, which this view replaces.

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
