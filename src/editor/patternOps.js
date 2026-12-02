// Pattern lane editing. Pure functions; none of them mutate.
// Phase 3 layout: each lane holds one pattern across the section, and the kit may play a
// second pattern (the fill) on the last bar.

import { METERS, GRIDS } from "../core/rails.js";
import { FACTORY_BY_ID, DEFAULT_PADS } from "../factory/patterns.js";
import { rng } from "./composeOps.js";

const barOf = (x) => METERS[x.meter].barTicks;
const newId = (song) => {
  let id;
  do id = `pt_${Math.random().toString(36).slice(2, 8)}`; while (song.patterns[id] || FACTORY_BY_ID[id]);
  return id;
};
const touch = (song) => ({ ...song, updated_at: new Date().toISOString() });
/** Factory and user-library IDs are frozen: a song may hold a copy, never an altered one. */
const frozen = (id) => !!FACTORY_BY_ID[id] || id.startsWith("lib_");

/** How many clips, in any section, play this pattern. */
export const linkCount = (song, id) =>
  Object.values(song.sections).reduce((n, s) => n + Object.values(s.clips).flat().filter((c) => c.pattern === id).length, 0);

/** The lane's main and fill pattern IDs in a section. */
export function lanePatterns(section, laneId) {
  const clips = [...(section.clips[laneId] || [])].sort((a, b) => a.start - b.start);
  const main = clips[0]?.pattern ?? null, last = clips.at(-1);
  return { main, fill: clips.length > 1 && last.pattern !== main ? last.pattern : null };
}

function layout(section, main, fill) {
  const bar = barOf(section), len = section.bars * bar;
  if (!main) return [];
  if (fill && section.bars >= 2) return [{ pattern: main, start: 0, len: len - bar }, { pattern: fill, start: len - bar, len: bar }];
  return [{ pattern: main, start: 0, len }];
}

function withClips(song, sectionId, laneId, main, fill) {
  const section = song.sections[sectionId];
  const clips = { ...section.clips, [laneId]: layout(section, main, fill) };
  if (!clips[laneId].length) delete clips[laneId];
  return prune(touch({ ...song, sections: { ...song.sections, [sectionId]: { ...section, clips } } }));
}

/** Drop untouched factory copies that no clip uses any more. Edited patterns are kept. */
export function prune(song) {
  const patterns = { ...song.patterns };
  for (const id of Object.keys(patterns)) if (frozen(id) && !linkCount(song, id)) delete patterns[id];
  return { ...song, patterns };
}

/** Put a pattern on a lane. `entry` is `{ id, pattern }`; it is copied into the song if new. */
export function setLanePattern(song, sectionId, laneId, entry, slot = "main") {
  const patterns = song.patterns[entry.id] ? song.patterns : { ...song.patterns, [entry.id]: entry.pattern };
  const cur = lanePatterns(song.sections[sectionId], laneId);
  const next = { ...cur, [slot]: entry.id };
  return withClips({ ...song, patterns }, sectionId, laneId, next.main, next.fill);
}

/** Turn the last-bar fill on (with a pattern entry) or off (null). */
export function setFill(song, sectionId, laneId, entry) {
  if (entry) return setLanePattern(song, sectionId, laneId, entry, "fill");
  return withClips(song, sectionId, laneId, lanePatterns(song.sections[sectionId], laneId).main, null);
}

/** Change the bar count and lay every lane's clips out again for the new length. */
export function setBars(song, sectionId, bars) {
  const before = song.sections[sectionId];
  let next = { ...song, sections: { ...song.sections, [sectionId]: { ...before, bars } } };
  for (const laneId of Object.keys(before.clips)) {
    const { main, fill } = lanePatterns(before, laneId);
    next = withClips(next, sectionId, laneId, main, fill);
  }
  return next;
}

/**
 * Edit a pattern with `fn`. Every clip that uses it changes. A factory pattern is first
 * moved to a new ID, so a song never holds an altered pattern under a factory or library ID.
 * @returns `{ song, id }` with the pattern's (possibly new) ID.
 */
export function editPattern(song, id, fn) {
  const edited = fn(song.patterns[id]);
  if (edited === song.patterns[id]) return { song, id };
  if (!frozen(id)) return { song: touch({ ...song, patterns: { ...song.patterns, [id]: edited } }), id };
  const fresh = newId(song);
  const { [id]: _, ...rest } = song.patterns;
  const sections = Object.fromEntries(Object.entries(song.sections).map(([sid, s]) => [sid, {
    ...s,
    clips: Object.fromEntries(Object.entries(s.clips).map(([lane, list]) =>
      [lane, list.map((c) => (c.pattern === id ? { ...c, pattern: fresh } : c))])),
  }]));
  return { song: touch({ ...song, patterns: { ...rest, [fresh]: edited }, sections }), id: fresh };
}

/** Clone the lane's pattern under a new ID and point only this lane's clip at it. */
export function makeUnique(song, sectionId, laneId, slot = "main") {
  const id = lanePatterns(song.sections[sectionId], laneId)[slot];
  if (!id) return song;
  const entry = { id: newId(song), pattern: structuredClone(song.patterns[id]) };
  return setLanePattern(song, sectionId, laneId, entry, slot);
}

/** A blank pattern entry for a lane. */
export function blankPattern(song, lane) {
  const kit = lane.role === "kit";
  return { id: newId(song), pattern: {
    kind: kit ? "drum" : "pitched", role: lane.role, name: "New pattern", meter: "4/4", bars: 1, grid: kit ? "1/16" : "1/8", loop: "bar",
    ...(kit ? { hits: [] } : { steps: [] }),
  } };
}

/** Songs made before phase 3 have no kit lane; give them an empty one. */
export function ensureKit(song) {
  if (song.lanes.some((l) => l.role === "kit")) return song;
  const sf = song.soundfonts[0]?.hash ?? "";
  return { ...song, lanes: [{
    id: "l_kit", role: "kit", name: "Kit", instrument: { backend: "soundfont", sf, program: 0, drums: true },
    zones: ["zxc", "vbn", "m,."], volume: 100, pan: 64, mute: false, solo: false, latency_ms: 0,
    swing: "straight", pads: DEFAULT_PADS, choke: [[3, 4]],
  }, ...song.lanes] };
}

export const stepCount = (pattern) => (pattern.bars * barOf(pattern)) / GRIDS[pattern.grid];

// ---- drum patterns

/** Click a cell: off, normal, accent, ghost, off. */
export function cycleHit(pattern, step, pad) {
  const NEXT = { n: "a", a: "g", g: null };
  const hit = pattern.hits.find((h) => h.step === step && h.pad === pad);
  const others = pattern.hits.filter((h) => h !== hit);
  const lv = hit ? NEXT[hit.lv] : "n";
  return { ...pattern, hits: lv ? [...others, { step, pad, lv }] : others };
}

export function clearHit(pattern, step, pad) {
  const hits = pattern.hits.filter((h) => !(h.step === step && h.pad === pad));
  return hits.length === pattern.hits.length ? pattern : { ...pattern, hits };
}

// ---- pitched patterns, edited as a flat list of `{ step, tone, len, vel, oct }`

export const notesOf = (pattern) =>
  pattern.steps.flatMap((s) => s.tones.map((tone) => ({ step: s.step, tone, len: s.len, vel: s.vel, oct: s.oct || 0 })));

function withNotes(pattern, notes) {
  const groups = new Map();
  for (const n of [...notes].sort((a, b) => a.step - b.step || a.tone - b.tone)) {
    const key = `${n.step}|${n.len}|${n.vel}|${n.oct}`;
    if (!groups.has(key)) groups.set(key, { step: n.step, tones: [], len: n.len, vel: n.vel, ...(n.oct ? { oct: n.oct } : {}) });
    groups.get(key).tones.push(n.tone);
  }
  return { ...pattern, steps: [...groups.values()] };
}

const covers = (n, step, tone) => n.tone === tone && n.step <= step && step < n.step + n.len;

/** Click a cell: remove the note lying over it, or add a one-step note. */
export function toggleNote(pattern, step, tone, vel = 88) {
  const notes = notesOf(pattern);
  const hit = notes.find((n) => covers(n, step, tone));
  return withNotes(pattern, hit ? notes.filter((n) => n !== hit) : [...notes, { step, tone, len: 1, vel, oct: 0 }]);
}

/** Stretch the note that starts at (step, tone). Stops at the next note on the row and at the end. */
export function setNoteLen(pattern, step, tone, len) {
  const notes = notesOf(pattern);
  const note = notes.find((n) => n.step === step && n.tone === tone);
  if (!note) return pattern;
  const next = Math.min(stepCount(pattern), ...notes.filter((n) => n.tone === tone && n.step > step).map((n) => n.step));
  const clamped = Math.max(1, Math.min(len, next - step));
  if (clamped === note.len) return pattern;
  return withNotes(pattern, notes.map((n) => (n === note ? { ...n, len: clamped } : n)));
}

// ---- both kinds

/** Change the grid, keeping every hit at (or just before) its place in time. */
export function setGrid(pattern, grid) {
  if (grid === pattern.grid) return pattern;
  const from = GRIDS[pattern.grid], to = GRIDS[grid];
  const move = (step) => Math.floor((step * from) / to);
  if (pattern.kind === "drum") {
    const seen = new Set();
    const hits = pattern.hits.map((h) => ({ ...h, step: move(h.step) }))
      .filter((h) => !seen.has(`${h.step}|${h.pad}`) && seen.add(`${h.step}|${h.pad}`));
    return { ...pattern, grid, hits };
  }
  const seen = new Set();
  const notes = notesOf(pattern).map((n) => ({ ...n, step: move(n.step), len: Math.max(1, Math.round((n.len * from) / to)) }))
    .filter((n) => !seen.has(`${n.step}|${n.tone}`) && seen.add(`${n.step}|${n.tone}`));
  return withNotes({ ...pattern, grid }, notes);
}

/** Change the pattern length in bars. Content past the new end is dropped. */
export function setPatternBars(pattern, bars) {
  if (bars === pattern.bars) return pattern;
  const next = { ...pattern, bars }, steps = stepCount(next);
  if (pattern.kind === "drum") return { ...next, hits: pattern.hits.filter((h) => h.step < steps) };
  return withNotes(next, notesOf(pattern).filter((n) => n.step < steps).map((n) => ({ ...n, len: Math.min(n.len, steps - n.step) })));
}

/** Patch one lane (mute, solo, swing...). */
export function setLane(song, laneId, patch) {
  return touch({ ...song, lanes: song.lanes.map((l) => (l.id === laneId ? { ...l, ...patch } : l)) });
}

/** Put a library entry on a lane, taking the swing preset a groove asks for with it. */
export function applyEntry(song, sectionId, lane, entry, slot = "main") {
  const next = setLanePattern(song, sectionId, lane.id, entry, slot);
  return entry.swing && slot === "main" && lane.role === "kit" ? setLane(next, lane.id, { swing: entry.swing }) : next;
}

/** Library entries a lane can play: factory first, then patterns already edited in this song. */
export function libraryFor(song, lane, slot = "main", saved = []) {
  const kit = lane.role === "kit";
  const roles = kit ? ["kit"] : lane.role === "bass" ? ["bass"] : ["pad", "arp", "comp"];
  const fits = (p) => (p.kind === "drum") === kit && (!p.role || roles.includes(p.role));
  const factory = Object.values(FACTORY_BY_ID).filter((f) => fits(f.pattern) && !!f.fill === (slot === "fill"));
  // A lane's own role first, then the others it can play.
  factory.sort((a, b) => (b.pattern.role === lane.role) - (a.pattern.role === lane.role));
  const mine = Object.entries(song.patterns).filter(([id, p]) => !frozen(id) && fits(p))
    .map(([id, pattern]) => ({ id, pattern, tag: "in this song" }));
  return { factory, saved: saved.filter((e) => fits(e.pattern) && slot === "main"), mine };
}

// ---- variations: quick ways to get a second pattern out of a first one
// Each returns the same pattern object when there is nothing to change. The random ones take a
// seed, so one seed always gives one result.

/** How strong a step is in the bar: 3 the bar line, 2 the half bar, 1 any other beat, 0 between beats. */
function strength(pattern, step) {
  const tick = (step * GRIDS[pattern.grid]) % barOf(pattern);
  return tick === 0 ? 3 : tick % 960 === 0 ? 2 : tick % 480 === 0 ? 1 : 0;
}

const pickSome = (rand, list, share) => {
  const pool = [...list], out = [], want = Math.max(1, Math.round(list.length * share));
  while (pool.length && out.length < want) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
};

/** Slide everything `by` steps later (or earlier, if negative), wrapping round the end. A held note that reaches the end is cut there. */
export function rotatePattern(pattern, by) {
  const n = stepCount(pattern), move = (step) => (((step + by) % n) + n) % n;
  if (!(by % n)) return pattern;
  if (pattern.kind === "drum") return pattern.hits.length ? { ...pattern, hits: pattern.hits.map((h) => ({ ...h, step: move(h.step) })) } : pattern;
  if (!pattern.steps.length) return pattern;
  return withNotes(pattern, notesOf(pattern).map((x) => { const step = move(x.step); return { ...x, step, len: Math.min(x.len, n - step) }; }));
}

/**
 * Take notes out, weakest places first: ghost hits and whatever sits on the least important
 * steps the pattern uses go, about half of them. The bar line always stays.
 */
export function thinPattern(pattern, seed) {
  const rand = rng(seed), drum = pattern.kind === "drum";
  const items = drum ? pattern.hits : notesOf(pattern);
  const level = (x) => { const at = strength(pattern, x.step); return drum && x.lv === "g" && at < 3 ? -1 : at; };
  const loose = items.filter((x) => level(x) < 3);
  if (!loose.length || items.length < 2) return pattern;
  const weakest = Math.min(...loose.map(level));
  const gone = new Set(pickSome(rand, loose.filter((x) => level(x) === weakest), 0.5));
  if (gone.size === items.length) gone.delete(items[0]);
  const kept = items.filter((x) => !gone.has(x));
  return drum ? { ...pattern, hits: kept } : withNotes(pattern, kept);
}

/**
 * A close relative of the pattern. Whatever lands on the bar line or the half bar stays. Of the
 * rest, about a third change: a drum hit moves one step or swaps between normal and ghost, and
 * one ghost hit is added; a pitched note keeps its place and takes a neighbouring chord tone.
 */
export function varyPattern(pattern, seed) {
  const rand = rng(seed), n = stepCount(pattern);
  if (pattern.kind === "drum") {
    let hits = pattern.hits;
    const taken = (step, pad) => hits.some((h) => h.step === step && h.pad === pad);
    for (const hit of pickSome(rand, hits.filter((h) => strength(pattern, h.step) < 2), 0.3)) {
      const to = [hit.step - 1, hit.step + 1].filter((s) => s >= 0 && s < n && strength(pattern, s) < 2 && !taken(s, hit.pad));
      const next = to.length && rand() < 0.7 ? { ...hit, step: to[Math.floor(rand() * to.length)] } : { ...hit, lv: hit.lv === "g" ? "n" : "g" };
      hits = hits.map((h) => (h === hit ? next : h));
    }
    if (hits.length) {
      const pad = hits[Math.floor(rand() * hits.length)].pad;
      const free = Array.from({ length: n }, (_, s) => s).filter((s) => strength(pattern, s) === 0 && !taken(s, pad));
      if (free.length) hits = [...hits, { step: free[Math.floor(rand() * free.length)], pad, lv: "g" }];
    }
    return hits === pattern.hits ? pattern : { ...pattern, hits };
  }
  let notes = notesOf(pattern);
  const top = Math.max(3, ...notes.map((x) => x.tone));
  const clash = (x, tone) => notes.some((o) => o !== x && o.tone === tone && o.step < x.step + x.len && x.step < o.step + o.len);
  let changed = false;
  for (const note of pickSome(rand, notes.filter((x) => strength(pattern, x.step) < 2), 0.3)) {
    const to = [note.tone - 1, note.tone + 1].filter((t) => t >= 1 && t <= top && !clash(note, t));
    if (!to.length) continue;
    const next = { ...note, tone: to[Math.floor(rand() * to.length)] };
    notes = notes.map((x) => (x === note ? next : x));
    changed = true;
  }
  return changed ? withNotes(pattern, notes) : pattern;
}

/**
 * A one-bar drum fill made from a groove. The first half of the bar is the groove, so the fill
 * arrives in time; through the second half snare and tom hits get likelier step by step, moving
 * from snare to high tom to low tom, and the bar ends on two accents.
 */
export function makeFill(groove, seed) {
  const rand = rng(seed);
  const base = { ...groove, bars: 1, loop: "bar", name: `${groove.name || "Groove"} fill` };
  const n = stepCount(base), half = Math.floor(n / 2);
  const hits = groove.hits.filter((h) => h.step < half);
  const kicks = new Set(groove.hits.filter((h) => h.pad === 1 && h.step >= half && h.step < n).map((h) => h.step));
  for (let s = half; s < n; s++) {
    const along = (s - half) / Math.max(1, n - half - 1), ending = s >= n - 2;
    if (kicks.has(s) && !ending) hits.push({ step: s, pad: 1, lv: "n" });
    if (!ending && rand() >= 0.5 + 0.5 * along) continue;
    const pad = ending ? 8 : along < 0.4 ? 2 : along < 0.75 ? 9 : 8;
    hits.push({ step: s, pad, lv: ending || strength(base, s) > 0 ? "a" : rand() < 0.25 ? "g" : "n" });
  }
  return { ...base, hits };
}

/**
 * Give the kit a generated fill on the last bar of a section. A generated fill that only this
 * section uses is rewritten in place, so asking again does not pile up patterns in the song.
 */
export function generateFill(song, sectionId, laneId, seed) {
  const { main, fill } = lanePatterns(song.sections[sectionId], laneId);
  if (!main || song.sections[sectionId].bars < 2) return song;
  const pattern = makeFill(song.patterns[main], seed);
  if (fill && !frozen(fill) && linkCount(song, fill) === 1) return editPattern(song, fill, () => pattern).song;
  return setFill(song, sectionId, laneId, { id: newId(song), pattern });
}

// ---- combining two rhythms, and rhythm by chance (after Xenakis's screens and his exponential law)

/**
 * The steps of `target`, on its own grid and over its own length, at which `source` starts a
 * note. The source loops if it is shorter. `pad` picks one pad of a drum source; null takes all.
 */
export function onsetSteps(target, source, pad = null) {
  const out = new Set(), unit = GRIDS[target.grid], total = target.bars * barOf(target);
  const from = GRIDS[source.grid], span = source.bars * barOf(source);
  const events = source.kind === "drum" ? source.hits.filter((h) => pad === null || h.pad === pad) : source.steps;
  for (const e of events) for (let t = e.step * from; t < total; t += span) out.add(Math.floor(t / unit));
  return out;
}

export const COMBINE_MODES = ["and", "minus", "or", "gaps"];

// What a new note on a pitched pattern plays: whatever the pattern last played before that step.
function borrow(notes, step) {
  if (!notes.length) return [{ tone: 1, vel: 88, oct: 0 }];
  const steps = [...new Set(notes.map((n) => n.step))].sort((a, b) => a - b);
  const at = [...steps].reverse().find((s) => s <= step) ?? steps.at(-1);
  return notes.filter((n) => n.step === at);
}

/**
 * Combine this pattern's rhythm with a source's. `steps` is the source's onsets (`onsetSteps`).
 * `and` keeps only what falls where the source plays; `minus` removes what falls there; `or`
 * adds notes where the source plays; `gaps` adds notes where the source does not. On a drum
 * pattern only `pad` is touched. Added drum hits are normal; added notes last one step and take
 * the chord tones the pattern last played.
 */
export function combinePattern(pattern, steps, mode, pad = null) {
  const n = stepCount(pattern), drum = pattern.kind === "drum";
  const wanted = (s) => (mode === "gaps" ? !steps.has(s) : steps.has(s));
  if (drum) {
    const mine = pattern.hits.filter((h) => h.pad === pad), rest = pattern.hits.filter((h) => h.pad !== pad);
    let next;
    if (mode === "and") next = mine.filter((h) => steps.has(h.step));
    else if (mode === "minus") next = mine.filter((h) => !steps.has(h.step));
    else {
      const have = new Set(mine.map((h) => h.step));
      next = [...mine];
      for (let s = 0; s < n; s++) if (wanted(s) && !have.has(s)) next.push({ step: s, pad, lv: "n" });
    }
    return next.length === mine.length ? pattern : { ...pattern, hits: [...rest, ...next].sort((a, b) => a.step - b.step || a.pad - b.pad) };
  }
  const notes = notesOf(pattern);
  let next;
  if (mode === "and") next = notes.filter((x) => steps.has(x.step));
  else if (mode === "minus") next = notes.filter((x) => !steps.has(x.step));
  else {
    const have = (s) => notes.some((x) => x.step <= s && s < x.step + x.len);
    next = [...notes];
    for (let s = 0; s < n; s++) if (wanted(s) && !have(s)) for (const b of borrow(notes, s)) next.push({ step: s, tone: b.tone, len: 1, vel: b.vel, oct: b.oct });
  }
  return next.length === notes.length ? pattern : withNotes(pattern, next);
}

// Mean notes per beat.
export const CHANCE_RATES = { sparse: 0.6, medium: 1.2, busy: 2.2 };

/**
 * A rhythm by chance. The gap from each note to the next is drawn from the exponential law
 * (`-ln(1 - y) / rate`), which gives many short gaps and a few long ones: bursts, then rests.
 * Gaps are measured in time and snapped to the grid. A drum pattern gets new hits on `pad`
 * only. A pitched pattern keeps what it plays, in order, and only the places change; each note
 * lasts one step. There is always at least one note.
 */
export function chanceRhythm(pattern, seed, density = "medium", pad = null, chance = 0.5) {
  const rand = rng(seed), n = stepCount(pattern), rate = (CHANCE_RATES[density] ?? CHANCE_RATES.medium) * (GRIDS[pattern.grid] / 480);
  const at = [];
  // `chance` 0.5 is the exponential law. Towards 0 the gaps even out until the notes are equally
  // spaced; towards 1 short gaps get shorter and long ones longer, with the same average.
  const c = Math.max(0, Math.min(1, chance));
  const gap = () => {
    const e = -Math.log(1 - rand());
    return (c <= 0.5 ? 1 + (e - 1) * c * 2 : e + ((e * e) / 2 - e) * (c - 0.5) * 2) / rate;
  };
  for (let t = c === 0 ? 0 : gap(); t < n; t += gap()) if (at.at(-1) !== Math.floor(t)) at.push(Math.floor(t));
  if (!at.length) at.push(0);
  if (pattern.kind === "drum") {
    const hits = [...pattern.hits.filter((h) => h.pad !== pad), ...at.map((step) => ({ step, pad, lv: "n" }))];
    return { ...pattern, hits: hits.sort((a, b) => a.step - b.step || a.pad - b.pad) };
  }
  const notes = notesOf(pattern), order = [...new Set(notes.map((x) => x.step))].sort((a, b) => a - b);
  const groups = order.length ? order.map((s) => notes.filter((x) => x.step === s)) : [[{ tone: 1, vel: 88, oct: 0 }]];
  return withNotes(pattern, at.flatMap((step, i) => groups[i % groups.length].map((g) => ({ step, tone: g.tone, len: 1, vel: g.vel, oct: g.oct }))));
}

// ---- morphing one pattern into another (after Mathews and Rosler's averaged functions)
// A rhythm is treated as a function of time: at each note's start its value is the time to the
// next note; between starts it falls one tick per tick, and half way to the next start it jumps
// to that note's own value. Reading the function at any moment gives the length of a note that
// would land back on the pattern, so a weighted mix of two such functions is still a rhythm, and
// a line that has drifted off either pattern finds its way back.

const cyc = (t, period) => ((t % period) + period) % period;
/** The index of the last onset at or before `t` in a looping list of sorted onset ticks. */
function lastAt(onsets, period, t) {
  const x = cyc(t, period);
  let j = onsets.length - 1;
  for (let i = 0; i < onsets.length; i++) if (onsets[i] <= x) j = i;
  return j;
}
function gapFn(onsets, period) {
  const n = onsets.length;
  return (t) => {
    const x = cyc(t, period), j = lastAt(onsets, period, t);
    const start = onsets[j] <= x ? onsets[j] : onsets[j] - period;
    const next = start + cyc(onsets[(j + 1) % n] - onsets[j] - 1, period) + 1;
    if (x === start || x < (start + next) / 2) return next - x;
    return next + cyc(onsets[(j + 2) % n] - onsets[(j + 1) % n] - 1, period) + 1 - x;
  };
}
const firstFrom = (onsets, period, t) => Math.min(...onsets.map((s) => cyc(s - t, period)));

/** Onset ticks from `from` to `to` for a mix of two looping rhythms; `w` is 0 for all A, 1 for all B. */
function mixOnsets(a, b, w, from, to, grid) {
  const snap = (x) => Math.max(grid, Math.round(x / grid) * grid);
  const fa = gapFn(a.onsets, a.period), fb = gapFn(b.onsets, b.period), out = [];
  const lead = (1 - w) * firstFrom(a.onsets, a.period, from) + w * firstFrom(b.onsets, b.period, from);
  for (let t = from + Math.round(lead / grid) * grid; t < to; t += snap((1 - w) * fa(t) + w * fb(t))) out.push(t);
  return out;
}

const weightAt = (k, steps) => (steps < 2 ? 0.5 : k / (steps - 1));

/**
 * A pattern that starts as `a` and ends as `b`, changing a little every time `a` comes round.
 * It lasts `steps` times the length of `a`: the first pass is `a`, the last is `b` (looped or cut
 * to that length), and each one between is a weighted mix. In a drum pattern each pad is mixed
 * on its own; a pad only one pattern uses fades in or out, least important hits first. In a
 * pitched pattern the places, the chord tones, the octave, the velocity and how much of each gap
 * a note fills are all mixed. The grid is the finer of the two.
 * @returns the new pattern, or null if the two cannot be mixed (different kinds or meters).
 */
export function morphPattern(a, b, steps) {
  if (!a || !b || a.kind !== b.kind || a.meter !== b.meter || steps < 1) return null;
  const grid = Math.min(GRIDS[a.grid], GRIDS[b.grid]), gridName = GRIDS[a.grid] <= GRIDS[b.grid] ? a.grid : b.grid;
  const unit = a.bars * barOf(a), pa = unit, pb = b.bars * barOf(b);
  const base = { kind: a.kind, ...(a.role ? { role: a.role } : {}), name: `${a.name || "Pattern"} → ${b.name || "Pattern"}`, meter: a.meter, bars: a.bars * steps, grid: gridName, loop: "bar" };
  const ta = GRIDS[a.grid], tb = GRIDS[b.grid];

  if (a.kind === "drum") {
    const hits = [];
    const of = (p, tick, pad) => p.hits.filter((h) => h.pad === pad).map((h) => h.step * tick).sort((x, y) => x - y);
    const levelAt = (p, tick, period, pad, t) => {
      const mine = p.hits.filter((h) => h.pad === pad);
      return mine.reduce((best, h) => { const d = Math.min(cyc(h.step * tick - t, period), cyc(t - h.step * tick, period)); return d < best.d ? { d, lv: h.lv } : best; }, { d: Infinity, lv: "n" }).lv;
    };
    const weight = (lv, t) => (lv === "a" ? 8 : lv === "n" ? 4 : 0) + (t % barOf(a) === 0 ? 3 : t % 960 === 0 ? 2 : t % 480 === 0 ? 1 : 0);
    for (let k = 0; k < steps; k++) {
      const w = weightAt(k, steps), from = k * unit, to = from + unit;
      for (const pad of [...new Set([...a.hits, ...b.hits].map((h) => h.pad))].sort((x, y) => x - y)) {
        const oa = of(a, ta, pad), ob = of(b, tb, pad);
        if (oa.length && ob.length) {
          for (const t of mixOnsets({ onsets: oa, period: pa }, { onsets: ob, period: pb }, w, from, to, grid))
            hits.push({ step: t / grid, pad, lv: w < 0.5 ? levelAt(a, ta, pa, pad, t) : levelAt(b, tb, pb, pad, t) });
          continue;
        }
        // A pad only one pattern uses: its hits in this pass, the most important kept longest.
        const [p, tick, period, share] = oa.length ? [a, ta, pa, 1 - w] : [b, tb, pb, w];
        const mine = [];
        for (const h of p.hits.filter((x) => x.pad === pad)) for (let t = h.step * tick + Math.ceil((from - h.step * tick) / period) * period; t < to; t += period) mine.push({ t, lv: h.lv });
        mine.sort((x, y) => weight(y.lv, y.t) - weight(x.lv, x.t) || x.t - y.t);
        for (const h of mine.slice(0, Math.round(mine.length * share))) hits.push({ step: Math.floor(h.t / grid), pad, lv: h.lv });
      }
    }
    const seen = new Set();
    return { ...base, hits: hits.filter((h) => !seen.has(`${h.step}|${h.pad}`) && seen.add(`${h.step}|${h.pad}`)).sort((x, y) => x.step - y.step || x.pad - y.pad) };
  }

  // Pitched: each pattern as its groups of notes (one per place it starts notes), in order.
  const groupsOf = (p, tick) => [...new Set(p.steps.map((s) => s.step))].sort((x, y) => x - y).map((step) => {
    const here = p.steps.filter((s) => s.step === step);
    const tones = here.flatMap((s) => s.tones.map((tone) => tone + 0)).sort((x, y) => x - y);
    return { at: step * tick, tones, len: Math.max(...here.map((s) => s.len)) * tick, vel: here[0].vel, oct: here[0].oct || 0 };
  });
  const ga = groupsOf(a, ta), gb = groupsOf(b, tb);
  if (!ga.length || !gb.length) return { ...base, steps: [] };
  const A = { onsets: ga.map((g) => g.at), period: pa }, B = { onsets: gb.map((g) => g.at), period: pb };
  const fa = gapFn(A.onsets, pa), fb = gapFn(B.onsets, pb), total = steps * unit, notes = [];
  for (let k = 0; k < steps; k++) {
    const w = weightAt(k, steps), mix = (x, y) => (1 - w) * x + w * y;
    const at = mixOnsets(A, B, w, k * unit, (k + 1) * unit, grid);
    at.forEach((t, i) => {
      const x = ga[lastAt(A.onsets, pa, t)], y = gb[lastAt(B.onsets, pb, t)];
      const gap = (at[i + 1] ?? (k + 1) * unit) - t;
      // How much of its gap each pattern's note fills, measured where that pattern would play it.
      const fill = mix(Math.min(1, x.len / fa(x.at)), Math.min(1, y.len / fb(y.at)));
      const len = Math.max(1, Math.min(Math.round((fill * gap) / grid), (total - t) / grid));
      const count = Math.max(1, Math.round(mix(x.tones.length, y.tones.length)));
      const tones = new Set();
      for (let n = 0; n < count; n++) tones.add(Math.max(1, Math.min(16, Math.round(mix(x.tones[Math.min(n, x.tones.length - 1)], y.tones[Math.min(n, y.tones.length - 1)])))));
      for (const tone of tones) notes.push({ step: t / grid, tone, len, vel: Math.max(1, Math.min(127, Math.round(mix(x.vel, y.vel)))), oct: Math.round(mix(x.oct, y.oct)) });
    });
  }
  return withNotes(base, notes);
}

/**
 * The patterns this lane's pattern in a section could be morphed into: first the lane's patterns
 * in the song's other sections, then the library's for this lane (`saved` is the user's).
 * @returns entries `{ id, label, pattern }`
 */
export function morphTargets(song, sectionId, laneId, saved = []) {
  const lane = song.lanes.find((l) => l.id === laneId);
  const here = lanePatterns(song.sections[sectionId], laneId).main, a = song.patterns[here], seen = new Set([here]), out = [];
  if (!a || !lane) return out;
  const add = (id, pattern, label) => {
    if (!pattern || seen.has(id) || pattern.kind !== a.kind || pattern.meter !== a.meter) return;
    seen.add(id);
    out.push({ id, label, pattern });
  };
  for (const inst of song.arrangement) {
    const s = song.sections[inst.section], id = lanePatterns(s, laneId).main;
    add(id, song.patterns[id], `${s.name}: ${song.patterns[id]?.name || "pattern"}`);
  }
  const lib = libraryFor(song, lane, "main", saved);
  for (const e of [...lib.mine, ...lib.saved, ...lib.factory]) add(e.id, e.pattern, e.pattern.name || "pattern");
  return out;
}

/**
 * Replace a lane's pattern in a section with one that morphs from it into the pattern `to`
 * across the section: one change each time the pattern comes round. The fill, if any, stays. The
 * original pattern is not altered, so other sections that play it are unaffected.
 */
export function morphLane(song, sectionId, laneId, to) {
  const section = song.sections[sectionId], from = song.patterns[lanePatterns(section, laneId).main];
  if (!from || !to) return song;
  const steps = Math.max(1, Math.floor((section.bars * barOf(section)) / (from.bars * barOf(from))));
  const pattern = morphPattern(from, to, steps);
  return pattern ? setLanePattern(song, sectionId, laneId, { id: newId(song), pattern }) : song;
}

// ---- more from Mathews and Rosler: one line taking another's rhythm, and loops of unequal length

const groupsIn = (pattern) => [...new Set(pattern.steps.map((s) => s.step))].sort((x, y) => x - y).map((step) => {
  const here = pattern.steps.filter((s) => s.step === step);
  return { step, notes: here.flatMap((s) => s.tones.map((tone) => ({ tone, oct: s.oct || 0 }))), len: Math.max(...here.map((s) => s.len)), vel: here[0].vel };
});

/**
 * Move this pattern's notes onto another rhythm. `steps` is the other's onsets (`onsetSteps`).
 * `amount` 1 puts a note on every one of them and nowhere else; lower amounts stop part of the
 * way from this pattern's own rhythm. The pattern keeps what it plays: each note takes the chord
 * tones (or, on a drum pad, the level) of whatever the pattern last played at that point, and a
 * pitched note fills as much of its gap as before. On a drum pattern only `pad` is touched.
 */
export function lockRhythm(pattern, steps, amount = 1, pad = null) {
  const grid = GRIDS[pattern.grid], n = stepCount(pattern), period = n * grid, w = Math.max(0, Math.min(1, amount));
  const theirs = [...steps].filter((s) => s >= 0 && s < n).sort((x, y) => x - y).map((s) => s * grid);
  if (!theirs.length || !w) return pattern;
  if (pattern.kind === "drum") {
    const mine = pattern.hits.filter((h) => h.pad === pad).sort((x, y) => x.step - y.step);
    if (!mine.length) return pattern;
    const own = mine.map((h) => h.step * grid);
    const hits = mixOnsets({ onsets: own, period }, { onsets: theirs, period }, w, 0, period, grid).map((t) => ({ step: t / grid, pad, lv: mine[lastAt(own, period, t)].lv }));
    if (JSON.stringify(hits) === JSON.stringify(mine)) return pattern;
    return { ...pattern, hits: [...pattern.hits.filter((h) => h.pad !== pad), ...hits].sort((x, y) => x.step - y.step || x.pad - y.pad) };
  }
  const groups = groupsIn(pattern);
  if (!groups.length) return pattern;
  const own = groups.map((g) => g.step * grid), gap = gapFn(own, period);
  const at = mixOnsets({ onsets: own, period }, { onsets: theirs, period }, w, 0, period, grid);
  if (at.join() === own.join()) return pattern;
  return withNotes(pattern, at.flatMap((t, i) => {
    const g = groups[lastAt(own, period, t)], room = ((at[i + 1] ?? period) - t) / grid;
    const len = Math.max(1, Math.round(Math.min(1, (g.len * grid) / gap(g.step * grid)) * room));
    return g.notes.map((x) => ({ step: t / grid, tone: x.tone, len, vel: g.vel, oct: x.oct }));
  }));
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const MAX_BARS = 16;

/** The pitch-cycle lengths `phasePattern` can use on this pattern: from 2 up to one less than its number of notes. */
export function phaseCycles(pattern) {
  if (pattern.kind === "drum") return [];
  const n = groupsIn(pattern).length;
  return Array.from({ length: Math.max(0, n - 2) }, (_, i) => i + 2).filter((c) => Math.floor(MAX_BARS / pattern.bars) >= 2 && c / gcd(n, c) >= 2);
}

/**
 * Let the pitches and the rhythm loop at different lengths. The rhythm (places, lengths,
 * velocities) repeats as it is; the pitches repeat after only the first `cycle` of them, so each
 * time round they fall on different notes of the rhythm. The pattern is written out until the
 * two line up again, up to 16 bars. Pitched patterns only.
 */
export function phasePattern(pattern, cycle) {
  if (pattern.kind === "drum") return pattern;
  const groups = groupsIn(pattern), n = groups.length, len = stepCount(pattern);
  if (!(cycle >= 2 && cycle < n)) return pattern;
  const reps = Math.min(cycle / gcd(n, cycle), Math.floor(MAX_BARS / pattern.bars));
  if (reps < 2) return pattern;
  const notes = [];
  for (let i = 0; i < n * reps; i++) {
    const r = groups[i % n], p = groups[i % cycle], step = r.step + Math.floor(i / n) * len;
    for (const x of p.notes) notes.push({ step, tone: x.tone, len: r.len, vel: r.vel, oct: x.oct });
  }
  return withNotes({ ...pattern, bars: pattern.bars * reps, name: `${pattern.name || "Pattern"} (${cycle}-note cycle)` }, notes);
}

// ---- held notes, after the book's remark that a long unchanging tone goes dead: strike it again

/** How a held note is struck again: a key per way, for `restrikePattern` and the lead's `restrikeOp`. */
export const RESTRIKES = ["pulse", "fade", "swell", "stagger"];

/** How many ticks `seconds` lasts at `bpm`. */
export const ticksIn = (seconds, bpm) => (seconds * bpm * 480) / 60;

/**
 * Cut a held note into repeated ones. `len` and `every` are in any one unit (steps or ticks).
 * A short last piece joins the one before it. `how` shapes the velocities: "pulse" leans on the
 * first strike, "fade" dies away, "swell" grows to the note's own velocity.
 * @returns `{ at, len, vel }` pieces, `at` counted from the note's start; one piece if it is too short to cut
 */
export function strikes(len, every, vel, how = "pulse") {
  const count = Math.max(1, Math.floor(len / every) + (len % every >= every / 2 ? 1 : 0));
  const clamp = (v) => Math.max(1, Math.min(127, Math.round(v)));
  return Array.from({ length: count }, (_, i) => {
    const f = count > 1 ? i / (count - 1) : 0;
    const by = count === 1 ? 1 : how === "fade" ? 1 - 0.4 * f : how === "swell" ? 0.62 + 0.38 * f : i ? 0.82 : 1;
    return { at: i * every, len: i === count - 1 ? len - i * every : every, vel: clamp(vel * by) };
  });
}

/** The notes of a pitched pattern held for `minTicks` or longer. */
export const heldNotes = (pattern, minTicks) =>
  (pattern.kind === "drum" ? [] : notesOf(pattern).filter((n) => n.len * GRIDS[pattern.grid] >= minTicks));

/**
 * Strike a pitched pattern's held notes again. Every note lasting `minTicks` or longer is cut
 * into notes `every` ticks long (see `strikes`), or with "stagger" the notes of a held chord
 * come in one after another, lowest first, `every` ticks apart, and still end together.
 */
export function restrikePattern(pattern, minTicks, how = "pulse", every = 480) {
  if (pattern.kind === "drum") return pattern;
  const grid = GRIDS[pattern.grid], unit = Math.max(1, Math.round(every / grid)), notes = notesOf(pattern);
  const held = new Set(notes.filter((n) => n.len * grid >= minTicks));
  if (!held.size) return pattern;
  let changed = false;
  const out = notes.flatMap((n) => {
    if (!held.has(n)) return [n];
    if (how === "stagger") {
      const chord = notes.filter((x) => held.has(x) && x.step === n.step).sort((a, b) => a.oct - b.oct || a.tone - b.tone);
      const late = Math.min(chord.indexOf(n) * unit, n.len - 1);
      if (late) changed = true;
      return [{ ...n, step: n.step + late, len: n.len - late }];
    }
    const parts = strikes(n.len, unit, n.vel, how);
    if (parts.length > 1) changed = true;
    return parts.map((p) => ({ ...n, step: n.step + p.at, len: p.len, vel: p.vel }));
  });
  return changed ? withNotes(pattern, out) : pattern;
}
