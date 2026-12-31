# development

- [`HANDOFF.md`](../HANDOFF.md): the brief, settled decisions, and build order
- [`docs/song-format.md`](song-format.md): file-format spec, with [`docs/example.song.json`](example.song.json)
- [`docs/mockups/`](mockups): UI mockups (open `Main.dc.html` first)

## run

```bash
npm install
npm run dev
```

Open the printed URL for the app. `/player/` (phase 1 test page) and `/spike/` (phase 0) are still there. Run the unit tests with `npm test`.

The built-in sounds ship in `public/soundfonts/` as two cuts of one SoundFont: `basic.sf2` (drums, bass, electric piano, guitar; about 1.3 MB) loads first, and `full.sf2` (every instrument the styles use; about 5 MB) loads behind it and takes over. `tools/trim-soundfont.mjs` makes both from the source file; see `public/soundfonts/README.txt` for where that came from.

## deploy

`.github/workflows/pages.yml` tests, builds and publishes `dist` to GitHub Pages on every push to `main`, and can be run by hand. bobbymeyer.com proxies `/poser/` to that deploy. Pages has to be switched on once under Settings -> Pages -> Source: GitHub Actions.

## phase 0 spike (`spike/index.html`)

One HTML page that answers the three risk questions from the handoff:

| Question | How the page tests it |
| --- | --- |
| Does a lookahead scheduler hold tempo? | Plays the example song's verse (kit + bass) on a loop. A worker timer wakes every 25 ms and schedules the next 120 ms on the audio clock. Counters show late events, smallest lead time, and longest timer gap |
| Does the same stream work over Web MIDI? | Enable MIDI out, pick a port, tick both outputs. MIDI timestamps are mapped from the audio clock, so both outputs follow one clock. Each output has a latency offset in ms |
| Is laptop key rollover and input latency acceptable? | Twelve three-key zones turn green when all three keys register at once. Keys play notes. Latency cards show key event delay and audio latency; tapping Space along with the loop measures the offset by ear |

Scheduling uses `spessasynth_lib`'s `{ time }` option for sample-accurate note events and `MIDIOutput.send(data, timestamp)` for MIDI.
