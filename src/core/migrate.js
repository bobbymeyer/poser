// Format migrations. Each entry takes a song at that format_version and returns it one version on.
// `migrate` runs them in order, so a file from any older build opens in this one.

import { FORMAT_VERSION, DEGREES, TONICS } from "./rails.js";

const MIGRATIONS = {
  // 1 -> 2: degree chord IDs are stored in upper case, as the spec always said (version 1 files in
  // the wild hold "vi"). Lower-case "iv" was the borrowed minor iv and stays as it is.
  1(song) {
    const fix = (id) => (id !== "iv" && DEGREES.includes(String(id).toUpperCase()) ? String(id).toUpperCase() : id);
    const sections = Object.fromEntries(Object.entries(song.sections || {}).map(([sid, s]) =>
      [sid, { ...s, chords: (s.chords || []).map((c) => ({ ...c, chord: fix(c.chord) })) }]));
    return { ...song, sections, format_version: 2 };
  },
  // 2 -> 3: key and tempo move to the song. The song takes those of its first section, and every
  // section keeps only its difference: semitones (the nearest way round), its mode if it is
  // another one, and a BPM change. Nothing sounds different.
  2(song) {
    const first = song.sections?.[song.arrangement?.[0]?.section] ?? Object.values(song.sections || {})[0] ?? {};
    const tonic = first.tonic ?? "C", mode = first.mode ?? "ionian", bpm = first.bpm ?? 112;
    const sections = Object.fromEntries(Object.entries(song.sections || {}).map(([sid, { tonic: t, mode: m, bpm: b, ...rest }]) => {
      const transpose = ((TONICS[t] - TONICS[tonic] + 18) % 12) - 6;
      if (!(t in TONICS)) rest.tonic = t; // left in place so that validation names it
      else if (transpose) rest.transpose = transpose;
      if (m !== mode) rest.mode = m;
      if (b !== bpm) rest.tempo = { unit: "bpm", by: b - bpm };
      return [sid, rest];
    }));
    const { format, format_version, rails_version, id, title, ...others } = song;
    return { format, format_version: 3, rails_version, id, title, tonic, mode, bpm, ...others, sections };
  },
  // 3 -> 4: the song can hold a chord progression that sections follow. An older song has
  // none, so every section simply keeps the chords it has. Nothing sounds different.
  3(song) {
    return { ...song, format_version: 4 };
  },
};

/** @returns `{ song, from }` where `from` is the version the file arrived in. Never mutates. */
export function migrate(song) {
  const from = song.format_version;
  let cur = song;
  while (cur.format_version < FORMAT_VERSION) {
    const step = MIGRATIONS[cur.format_version];
    if (!step) throw new Error(`No migration from format ${cur.format_version}`);
    cur = step(cur);
  }
  return { song: cur, from };
}
