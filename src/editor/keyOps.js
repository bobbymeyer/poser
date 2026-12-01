// Key and tempo. The song holds them; a section holds only its changes. Pure functions; none mutate.

import { TONICS, MODES, TEMPO_UNITS, BPM_MIN, BPM_MAX } from "../core/rails.js";

const touch = (song) => ({ ...song, updated_at: new Date().toISOString() });
const withSection = (song, sectionId, fn) => {
  const section = song.sections[sectionId];
  if (!section) return song;
  const next = fn(section);
  return next === section ? song : touch({ ...song, sections: { ...song.sections, [sectionId]: next } });
};
const without = (obj, key) => { const { [key]: _, ...rest } = obj; return rest; };

/** Change the song's `tonic`, `mode` or `bpm`. Every section follows, keeping its own changes. A section whose own mode is now the song's stops storing it. */
export function setSongKey(song, { tonic = song.tonic, mode = song.mode, bpm = song.bpm }) {
  if (!(tonic in TONICS) || !(mode in MODES) || !(bpm >= BPM_MIN && bpm <= BPM_MAX)) return song;
  if (tonic === song.tonic && mode === song.mode && bpm === song.bpm) return song;
  const sections = Object.fromEntries(Object.entries(song.sections).map(([id, s]) => [id, s.mode === mode ? without(s, "mode") : s]));
  return touch({ ...song, tonic, mode, bpm, sections });
}

/** Move a section's key by `semis` semitones from the song's (-11 to 11). 0 puts it back in the song's key. */
export function setTranspose(song, sectionId, semis) {
  const to = Math.max(-11, Math.min(11, Math.round(semis)));
  return withSection(song, sectionId, (s) => ((s.transpose || 0) === to ? s : to ? { ...s, transpose: to } : without(s, "transpose")));
}

/** Give a section a mode of its own. The song's mode, or null, puts it back to following the song. */
export function setSectionMode(song, sectionId, mode) {
  if (mode !== null && !(mode in MODES)) return song;
  const own = mode === song.mode ? null : mode;
  return withSection(song, sectionId, (s) => ((s.mode ?? null) === own ? s : own ? { ...s, mode: own } : without(s, "mode")));
}

/** Change a section's tempo from the song's by `by` BPM or percent. 0 puts it back at the song's tempo. */
export function setSectionTempo(song, sectionId, by, unit = "bpm") {
  if (!TEMPO_UNITS.includes(unit) || !Number.isFinite(by)) return song;
  const amount = Math.max(-90, Math.min(300, Math.round(by * 10) / 10));
  return withSection(song, sectionId, (s) => {
    if (!amount) return s.tempo ? without(s, "tempo") : s;
    return s.tempo?.unit === unit && s.tempo.by === amount ? s : { ...s, tempo: { unit, by: amount } };
  });
}
