// "Make four variants": trial copies of a section, each differing in one thing, placed after it
// in the arrangement so they can be heard one after another. Pure functions; none of them mutate.
// After Hiller, who made each movement of a piece four times over with one setting changed.

import { lanePatterns, makeUnique, editPattern, varyPattern, thinPattern, lockRhythm, onsetSteps, chanceRhythm, restrikePattern, heldNotes, ticksIn, prune } from "./patternOps.js";
import { rng, suggestMelody, harmonise, addPassOp } from "./composeOps.js";
import { editLead } from "./liveOps.js";
import { keyed, sectionKey as keyOf } from "../core/theory.js";
import { newId } from "./arrangeOps.js";

const touch = (song) => ({ ...song, updated_at: new Date().toISOString() });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Change one lane's pattern in one section only. Null if the change did nothing. */
function repattern(song, sectionId, laneId, fn) {
  const before = lanePatterns(song.sections[sectionId], laneId).main;
  if (!before) return null;
  const next = makeUnique(song, sectionId, laneId), id = lanePatterns(next.sections[sectionId], laneId).main;
  const out = editPattern(next, id, fn);
  return same(out.song.patterns[out.id], song.patterns[before]) ? null : out.song;
}

/**
 * The single changes a variant can carry, in the order they are tried. Each takes the song with
 * the trial copy already at instance `index` and returns the changed song, or null when it does
 * not apply here (no such lane, no chords, nothing to change).
 */
const CHANGES = [
  { label: "kit varied", make(song, index, sid, seed) {
    const lane = song.lanes.find((l) => l.role === "kit");
    return lane && repattern(song, sid, lane.id, (p) => varyPattern(p, seed));
  } },
  { label: "bass on the kick", make(song, index, sid) {
    const kit = song.lanes.find((l) => l.role === "kit"), bass = song.lanes.find((l) => l.role === "bass");
    const groove = kit && song.patterns[lanePatterns(song.sections[sid], kit.id).main];
    const own = bass && song.patterns[lanePatterns(song.sections[sid], bass.id).main];
    if (!groove || !own) return null;
    return repattern(song, sid, bass.id, (p) => lockRhythm(p, onsetSteps(p, groove, 1)));
  } },
  { label: "new melody", make(song, index, sid, seed) {
    const lane = song.lanes.find((l) => l.role === "lead"), stored = song.sections[sid];
    if (!lane || !stored.chords.length) return null;
    const notes = suggestMelody(song, keyed(song, stored), lane, seed);
    if (!notes.length) return null;
    return editLead(song, index, lane.id, () => addPassOp(notes)([]));
  } },
  { label: "melody in thirds and sixths", make(song, index, sid) {
    const lane = song.lanes.find((l) => l.role === "lead"), notes = song.arrangement[index].leads?.[lane?.id]?.notes;
    if (!notes?.length || lane.mono?.on) return null;
    return editLead(song, index, lane.id, addPassOp(harmonise(song, keyed(song, song.sections[sid]), lane, notes)));
  } },
  { label: "chords struck again", make(song, index, sid) {
    const min = ticksIn(2, keyOf(song, song.sections[sid]).bpm);
    const lane = song.lanes.find((l) => ["pad", "comp"].includes(l.role) && heldNotes(song.patterns[lanePatterns(song.sections[sid], l.id).main] ?? { kind: "drum" }, min).length);
    return lane && repattern(song, sid, lane.id, (p) => restrikePattern(p, min, "pulse", 480));
  } },
  { label: "chords by chance", make(song, index, sid, seed) {
    const lane = song.lanes.find((l) => ["comp", "arp", "pad"].includes(l.role) && lanePatterns(song.sections[sid], l.id).main);
    return lane && repattern(song, sid, lane.id, (p) => chanceRhythm(p, seed, "medium"));
  } },
  { label: "kit thinned", make(song, index, sid, seed) {
    const lane = song.lanes.find((l) => l.role === "kit");
    return lane && repattern(song, sid, lane.id, (p) => thinPattern(p, seed));
  } },
  { label: "bass thinned", make(song, index, sid, seed) {
    const lane = song.lanes.find((l) => l.role === "bass");
    return lane && repattern(song, sid, lane.id, (p) => thinPattern(p, seed));
  } },
];

const unusedId = (song, prefix) => newId(prefix, (id) => !!song.sections[id] || song.arrangement.some((a) => a.id === id));

/** The section a variant was made from, or null. */
export const variantOf = (song, sectionId) => song.sections[sectionId]?.variant_of ?? null;
/** How many trial variants of this section are in the song. */
export const variantCount = (song, sectionId) => Object.values(song.sections).filter((s) => s.variant_of === sectionId).length;

/**
 * Put up to four trial copies of the section at instance `index` after it. Each copy is its own
 * section, named for the one thing that differs, with the instance's leads carried over. Which
 * changes are used depends on what the song has; the seed picks among them and drives each one.
 * @returns `{ song, made }`: the new song and the labels of the variants made (possibly none)
 */
export function makeVariants(song, index, seed, count = 4) {
  const inst = song.arrangement[index], origin = variantOf(song, inst.section) ?? inst.section;
  const rand = rng(seed), made = [];
  let next = song, at = index;
  // Try the changes from a seeded starting point, so pressing again gives a different four.
  const offset = Math.floor(rand() * CHANGES.length);
  for (let i = 0; i < CHANGES.length && made.length < count; i++) {
    const change = CHANGES[(offset + i) % CHANGES.length];
    const sid = unusedId(next, "s"), iid = unusedId(next, "i");
    const section = { ...structuredClone(next.sections[inst.section]), name: `${song.sections[origin].name} (${change.label})`, variant_of: origin };
    const arrangement = [...next.arrangement];
    arrangement.splice(at + 1, 0, { ...structuredClone(inst), id: iid, section: sid });
    const trial = { ...next, sections: { ...next.sections, [sid]: section }, arrangement };
    const changed = change.make(trial, at + 1, sid, Math.floor(rand() * 2 ** 32));
    if (!changed) continue;
    next = changed; at++; made.push(change.label);
  }
  if (!made.length) return { song, made };
  return { song: touch({ ...next, rails_version: Math.max(next.rails_version, 7) }), made };
}

/** Remove every trial variant of the section `origin`, with its instances. */
export function dropVariants(song, origin) {
  const gone = new Set(Object.keys(song.sections).filter((id) => song.sections[id].variant_of === origin));
  if (!gone.size) return song;
  const sections = Object.fromEntries(Object.entries(song.sections).filter(([id]) => !gone.has(id)));
  // The patterns only the variants used go with them.
  const uses = (list) => new Set(list.flatMap((sec) => Object.values(sec.clips).flat().map((c) => c.pattern)));
  const theirs = uses([...gone].map((id) => song.sections[id])), kept = uses(Object.values(sections));
  const patterns = Object.fromEntries(Object.entries(song.patterns).filter(([id]) => !theirs.has(id) || kept.has(id)));
  return prune(touch({ ...song, sections, patterns, arrangement: song.arrangement.filter((a) => !gone.has(a.section)) }));
}

/**
 * Keep the variant at instance `index`: it takes the original section's place everywhere the
 * original plays and takes its name, the instance the variants were made from takes the
 * variant's leads, and the other variants are removed.
 * @returns `{ song, index }` with the index of the instance the variants were made from
 */
export function keepVariant(song, index) {
  const inst = song.arrangement[index], sid = inst.section, origin = variantOf(song, sid);
  if (!origin) return { song, index };
  const { variant_of, ...kept } = song.sections[sid];
  if (!song.sections[origin]) return { song: touch({ ...song, sections: { ...song.sections, [sid]: kept } }), index };
  // The instance the variants came from: the nearest one before this that plays the original.
  let source = -1;
  for (let i = index - 1; i >= 0 && source < 0; i--) if (song.arrangement[i].section === origin) source = i;
  const arrangement = song.arrangement.map((a, i) => (i === source ? { ...a, leads: structuredClone(inst.leads) } : a));
  const sections = { ...song.sections, [origin]: { ...kept, name: song.sections[origin].name } };
  let next = dropVariants({ ...song, sections, arrangement }, origin);
  // What only the replaced original used goes too.
  const used = new Set(Object.values(next.sections).flatMap((sec) => Object.values(sec.clips).flat().map((c) => c.pattern)));
  const old = Object.values(song.sections[origin].clips).flat().map((c) => c.pattern).filter((id) => !used.has(id));
  if (old.length) next = { ...next, patterns: Object.fromEntries(Object.entries(next.patterns).filter(([id]) => !old.includes(id))) };
  return { song: next, index: Math.max(0, source < 0 ? next.arrangement.findIndex((a) => a.section === origin) : source) };
}
