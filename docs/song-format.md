# Song file format, v2

One JSON document per project, stored in IndexedDB and exported as `.song.json`. `example.song.json` is a version 1 file, kept as the migration fixture; opening it migrates it to version 2.

## Principles

| Principle | Consequence |
| --- | --- |
| Store what the user chose, derive the rest | Chord names, resolved pitches, mono suppression, swing timing and section counts are computed on load and never saved |
| IDs, never raw values | `"meter": "7/8-2-2-3"`, `"chord": "bVII"`, `"mode": "dorian"`. Widening a rail later adds an ID and never invalidates old files |
| One time unit | Integer ticks, 480 per quarter note, relative to the section start. Bar length in ticks follows the section's meter (4/4 = 1920, 6/8 = 1440, 7/8 = 1680) |
| Sections are definitions | The arrangement lists instances that point at a definition. `×3` is a count of instances, not a stored field |

## Top-level keys

| Key | Holds |
| --- | --- |
| `format`, `format_version`, `rails_version` | `"song"`, file layout version, and the version of the allowed-ID lists |
| `id`, `title`, `created_at`, `updated_at` | Identity and timestamps |
| `settings` | `minor_dominant` (project toggle), `master_volume` |
| `soundfonts` | Manifest of `{ hash, name }`. The files are stored separately by hash |
| `lanes` | Song-wide lanes: instrument, zones, mixer, mono/poly, register |
| `patterns` | Pattern library for this project, so the file is self-contained |
| `tonic`, `mode`, `bpm` | The song's key and tempo. Every section follows them |
| `progression` | Optional. The song's chord progression: `{ bars, chords }`, `bars` of 4/4 (1-16) and chords in the same form a section holds. Sections follow it unless they have `own_chords` |
| `sections` | Section definitions: meter, chords, clips, and the section's changes to the song's key and tempo |
| `arrangement` | Ordered instances: `{ id, section, leads }`, plus optional `density`, `activity`, `dynamics`, `intensity` and `register` |

## Lanes

| Field | Notes |
| --- | --- |
| `role` | `kit`, `bass`, `pad`, `arp`, `comp`, `lead`. Sets defaults when the lane is created |
| `instrument` | Soundfont: `{ backend, sf, program, bank?, drums? }`, where `bank` (0-127, default 0) picks a variation bank inside the file. MIDI out: `{ backend, port, channel, program }` |
| `zones` | Keyboard zones claimed, such as `"asd"`. A lead claims two |
| `volume`, `pan` | 0-127, sent as CC 7 and CC 10 |
| `latency_ms` | Per-lane offset |
| `mono` | `{ on, priority: "last" \| "lowest" \| "highest", legato }`. Applied at playback, so notes are never deleted |
| `register` | MIDI note range for nearest-voicing |
| `swing` (kit), `swing_follow` (others) | Preset ID, or a flag to follow the kit |
| `feel` | Optional preset ID: `exact` (the default when absent), `light`, `loose`, `drifting` or `live`. How loosely the lane is played. Rails version 2; `drifting` (a slow wander in timing and loudness) and `live` (that, plus a rare late or missing off-beat note) are rails version 6 |
| `accent` | Optional: `none` (the default when absent), `downbeat`, `metric`, `backbeat` or `offbeat`. Scales the lane's velocities by place in the bar at playback. Rails version 5 |
| `hold` | Optional: `cut` (the default when absent) or `ring`. With `ring`, a note that reaches the end of a section sounds on into the next until the lane's next note, for at most one 4/4 bar (1920 ticks). Not used by the kit. Rails version 7 |
| `lead_scale` (leads) | Optional: `full` (the default when absent) or `pentatonic`. Which scale degrees the lane's keys and suggested melodies use. Stored notes are not limited by it. Rails version 2 |
| `pads`, `choke` (kit) | Ten MIDI note numbers, and groups of pad slots that cut each other |

MIDI port names are machine-specific. On import, a port that isn't found shows "device not found" on the lane and mutes it.

## Sections

| Field | Notes |
| --- | --- |
| `name`, `bars` | Any whole number of bars |
| `meter` | Shared by every instance |
| `transpose` | Optional. Semitones above or below the song's key, -11 to 11. A key change for one instance is a baked section with a `transpose` |
| `variant_of` | Optional. On a trial copy made by "Make four variants": the ID of the section it is a variant of. Rails version 7 |
| `mode` | Optional. A mode of its own for this section; absent means the song's mode |
| `tempo` | Optional. `{ unit, by }` with `unit` `bpm` or `percent`: the section plays at the song's BPM plus `by`, or changed by `by` percent. The result is held between 20 and 300 |
| `ramp_to_next` | Tempo ramp into the next section |
| `own_chords` | Optional. True when the section has chords of its own. Without it, in a song with a `progression`, the section's `chords` are that progression laid out over its length, round and round, and are rewritten whenever the progression or the section's length changes |
| `chords` | `{ start, len, chord }`, plus optional `quality` (`maj` or `min`, the `!` override), `ext` (7 or 9), `sus`, `add9`, `inv` (0-2). `chord` is `I`-`VII`, a borrowed ID, or `rest`. Case is derived from the mode and not stored |
| `clips` | Per lane: `{ pattern, start, len }`. Clips that share a `pattern` ID are linked. Make unique clones the pattern |

Rule for shrinking a section: chords and clips that start at or after the new end are kept but inactive, and they sound again if the section grows.

## Patterns

| Field | Notes |
| --- | --- |
| `kind` | `pitched` or `drum` |
| `meter`, `bars`, `grid`, `loop` | Grid is `1/4`, `1/8`, `1/16`, `1/16t` or `1/32`. Loop is `bar` (restarts each bar) or `free` |
| Pitched `steps` | `{ step, tones, len, vel, oct? }`. `tones` are chord-tone indices, and 4+ wrap up an octave. `len` is in steps |
| Drum `hits` | `{ step, pad, lv }`. `pad` is 1-10 and `lv` is `g` (ghost), `n` (normal) or `a` (accent) |

## Leads

Stored on the arrangement instance, never on the section. A note is `{ start, len, deg, acc, oct, vel, pass }`: scale degree 1-7, accidental -1/0/1 for chromatic passing tones, octave relative to the lane's register, and the pass number it was recorded in.

## Texture

Optional, on the arrangement instance. `density` is an integer 0-6 that gives each lane an activity level by its role (the `DENSITY_TABLE` rail). `activity` maps a lane ID to `silent`, `sparse`, `medium` or `full` and overrides the density for that lane; only cells that differ from what the density gives are stored. With neither, every lane plays in full. `dynamics` is `soft` or `loud` and scales every velocity in the instance; `register` is `high` and plays the pad, comp and arp lanes an octave up. The notes left out are worked out by the resolver and never stored. `intensity` maps a lane ID to `soft` or `loud` for that lane in that instance only; it multiplies with `dynamics` (rails version 8).

## Note pools

Optional. The song's `pools` maps `A`, `B` and `C` to lists of scale degrees 1-7. A section's `pool` is one of the `POOL_EXPRS` rail (`A`, `B`, `C`, `A&B`, `A|B`, `A-B`, `B-A`, `A^B`, `!A`, `!B`, `F`) and limits the lead keys and generated melodies in that section to the degrees the combination gives. `!` is taken against the seven scale degrees; `F` is "in exactly one pool or in all three". Stored notes are not limited by it.

## Derived, never stored

| Value | Computed from |
| --- | --- |
| Chord name and numeral case | Tonic + mode + chord ID + `minor_dominant` |
| Pitches | Chord tones in the lane's register, nearest-voiced |
| Mono suppression | Lane `mono` rule |
| Swing offsets | Swing preset and grid |
| Feel offsets | Lane `feel`, the lane ID and each note's tick and pitch. The stored notes are never moved |
| Linked-instance count | Count of arrangement entries per section |

## Operations

| Action | Effect on the data |
| --- | --- |
| Bake an instance | Deep-copies the section definition with a new ID and name (`Chorus 2`), copies the instance's leads, and repoints that instance. Other instances stay on the original |
| Make unique (pattern) | Clones the pattern under a new ID and repoints that clip |
| Mode switch | Changes the song's `mode`, or the section's own `mode`. Nothing else is rewritten |
| Song key or tempo change | Changes the song's `tonic`, `mode` or `bpm`. Sections keep their `transpose`, `mode` and `tempo`, so they keep their distance from the song |
| Delete a lane | Removes the lane, its clips, and its lead notes |

## Versioning and validation

- `format_version` increments when the layout changes. Each change ships a migration function that runs on load.

| Version | Change | Migration |
| --- | --- | --- |
| 1 | First format | |
| 2 | Degree chord IDs are always upper case (`VI`, not `vi`). Optional `bank` on SoundFont instruments | Lower-case degree IDs are upper-cased. Lower-case `iv`, the borrowed minor iv, is left alone |
| 3 | Key and tempo are the song's (`tonic`, `mode`, `bpm`). A section stores only `transpose`, `mode` and `tempo` | The song takes the key and tempo of its first section. Every section's `tonic`, `mode` and `bpm` become a `transpose` (the nearest way round), a `mode` if it differs, and a `tempo` in BPM if it differs. Nothing sounds different |
| 4 | The song can hold a chord `progression`; a section can be marked `own_chords` | Only the version number changes. An older song has no progression, so every section keeps the chords it has |
- `rails_version` increments when allowed-ID lists grow. Version 2 added the lane `feel` presets and `lead_scale`; a song is stamped 2 when a lane first takes either. Version 3 added the instance `density`, `activity`, `dynamics` and `register`; a song is stamped 3 when any of them is first set. Version 4 added `pools` and the section `pool`; a song is stamped 4 when either is first set. Version 5 added the lane `accent`. Version 6 added the `drifting` and `live` feels; a song is stamped 6 when a lane first takes one. Version 7 added the lane `hold` and the section `variant_of`. Version 8 added the instance `intensity`. A file with a higher version than the app reports "uses options from a newer version" and opens read-only.
- Validate on import against a JSON Schema ([json-schema.org](https://json-schema.org/)) with a validator such as [Ajv](https://ajv.js.org/). Reject unknown IDs and report which field failed.

## IndexedDB stores

| Store | Key | Value |
| --- | --- | --- |
| `projects` | id | The song JSON, plus `updated_at` |
| `snapshots` | project id + counter | Recent copies of the JSON |
| `soundfonts` | hash | Blob and name |
| `library_patterns`, `library_sections`, `library_progressions` | id | User-saved entries. Factory entries ship as static JSON in the app |

## Open items

| Item | Question |
| --- | --- |
| Borrowed chord IDs | v1 list: `bIII`, `bVI`, `bVII`, `iv`, `V/V`, `V/vi`. Confirm |
| Changing a section's meter | Clips use meter-tagged patterns. Options are to swap in the nearest same-role pattern, or mute unfitted clips with a warning |
| Tick resolution | 480 per quarter handles 1/32 and triplets. Revisit only if swing needs finer offsets |
