// The song's chord progression. A section follows it unless it has chords of its own
// (`own_chords`), the same way it follows the song's key and tempo unless it changes them.
// A following section still stores its chords, laid out from the progression, so the rest
// of the app reads chords the way it always has. Pure functions; none mutate.

import { METERS } from "../core/rails.js";
import { sectionLength } from "./chordOps.js";

const BAR = METERS["4/4"].barTicks;
const touch = (song) => ({ ...song, updated_at: new Date().toISOString() });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The progression as a stand-in section, for code that reads chords from a section. */
export const asSection = (progression) => ({ name: "Song", meter: "4/4", bars: progression.bars, chords: progression.chords, clips: {} });

/** Lay a progression out over `len` ticks: round and round, the last chord cut off at the end. */
export function tile(progression, len) {
  const span = progression.bars * BAR, src = progression.chords.filter((c) => c.start < span), out = [];
  if (!src.length || span <= 0) return out;
  for (let base = 0; base < len; base += span)
    for (const c of src) {
      const start = base + c.start;
      if (start >= len) break;
      out.push({ ...c, start, len: Math.min(c.len, base + span - start, len - start) });
    }
  return out;
}

/** Whether a section takes its chords from the song. */
export const follows = (song, sectionId) => !!song.progression && !!song.sections[sectionId] && !song.sections[sectionId].own_chords;

/** Lay the song's progression out again in every section that follows it. */
export function retile(song) {
  if (!song.progression) return song;
  let changed = false;
  const sections = Object.fromEntries(Object.entries(song.sections).map(([id, s]) => {
    if (s.own_chords) return [id, s];
    const chords = tile(song.progression, sectionLength(s));
    if (same(chords, s.chords)) return [id, s];
    changed = true;
    return [id, { ...s, chords }];
  }));
  return changed ? { ...song, sections } : song;
}

/** Change the song's progression (`chords`, `bars` or both). Every section that follows it changes too. */
export function setProgression(song, patch) {
  const bars = Math.max(1, Math.min(16, Math.round(patch.bars ?? song.progression?.bars ?? 8)));
  const progression = { bars, chords: patch.chords ?? song.progression?.chords ?? [] };
  if (same(progression, song.progression)) return song;
  return touch(retile({ ...song, progression }));
}

/** Give a section chords of its own. */
export function setOwnChords(song, sectionId, chords) {
  const s = song.sections[sectionId];
  if (!s) return song;
  return touch({ ...song, sections: { ...song.sections, [sectionId]: { ...s, chords, ...(song.progression ? { own_chords: true } : {}) } } });
}

/** Put a section back to following the song's chords. */
export function followSong(song, sectionId) {
  const s = song.sections[sectionId];
  if (!s || !song.progression || !s.own_chords) return song;
  const { own_chords, ...rest } = s;
  return touch(retile({ ...song, sections: { ...song.sections, [sectionId]: rest } }));
}

/**
 * Give a song a progression taken from section `sectionId` and work out who follows it:
 * a section whose chords are already that progression laid out follows, the rest keep their own.
 */
export function adoptProgression(song, sectionId) {
  const base = song.sections[sectionId];
  if (!base) return song;
  const progression = { bars: Math.min(16, base.bars), chords: base.chords.filter((c) => c.start < sectionLength(base)) };
  const sections = Object.fromEntries(Object.entries(song.sections).map(([id, s]) => {
    const { own_chords, ...rest } = s;
    return [id, same(tile(progression, sectionLength(s)), s.chords.filter((c) => c.start < sectionLength(s))) ? { ...rest, chords: tile(progression, sectionLength(s)) } : { ...rest, own_chords: true }];
  }));
  return { ...song, progression, sections };
}
