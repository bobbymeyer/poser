// Writing lead notes for the user: a melody from nothing, or the rest of a section from a motif.
// Pure functions. Every choice comes from a seeded generator, so one seed always gives one result.
//
// Two rules do most of the work. Notes that land on strong beats, long notes and phrase endings
// are chord tones of the chord under them. And a section is built from one short phrase that
// comes back (a a' b a'), because a melody needs repetition before it needs variety.

import { TONICS, MODES, METERS } from "../core/rails.js";
import { pitchAtOrAbove, leadDegrees, playDegrees, keyed } from "../core/theory.js";
import { resolveChords } from "../core/resolve.js";

const mod = (n, m) => ((n % m) + m) % m;
const EIGHTH = 240, BEAT = 480;

/** How busy a suggested melody is: relative weights for an eighth, a quarter, a dotted quarter and a half note. */
export const DENSITIES = {
  sparse: { 240: 1, 480: 4, 720: 3, 960: 4 },
  medium: { 240: 5, 480: 5, 720: 2, 960: 1 },
  busy: { 240: 10, 480: 3, 720: 1, 960: 0.3 },
};

/** A seeded random number generator (mulberry32): `next()` gives a number from 0 up to 1. */
/**
 * Bend a probability by a "chance" setting from 0 to 1. At 0.5 it is left as it is; towards 0 it
 * moves to whichever of 0 and 1 is nearer (the likelier thing always happens); towards 1 it
 * moves to an even coin flip.
 */
export function bend(p, chance = 0.5) {
  const c = Math.max(0, Math.min(1, chance));
  if (c < 0.5) { const sure = p >= 0.5 ? 1 : 0; return sure + (p - sure) * c * 2; }
  return p + (0.5 - p) * (c - 0.5) * 2;
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick one of `items` by relative weight (a cumulative table). Null if every weight is zero. */
function weighted(rand, items, weightOf) {
  const weights = items.map(weightOf), total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0) return null;
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r < 0) return items[i]; }
  return items.at(-1);
}

/**
 * What the generators need to know about a section and a lead lane. Pitches are scale indices
 * `k` (octave * 7 + degree - 1), the same count the lead roll moves notes by.
 */
function context(song, stored, lane) {
  const section = keyed(song, stored);
  const bar = METERS[section.meter].barTicks, len = section.bars * bar;
  const scale = MODES[section.mode];
  const base = pitchAtOrAbove(TONICS[section.tonic], lane.register[0]);
  const pitchOf = (k) => base + scale[mod(k, 7)] + 12 * Math.floor(k / 7);
  let kLo = 0, kHi = 0;
  while (kLo > -28 && pitchOf(kLo - 1) >= lane.register[0]) kLo--;
  while (kHi < 34 && pitchOf(kHi + 1) <= lane.register[1]) kHi++;
  // Each chord as the set of scale degrees (0-6) that are its tones. Tones outside the scale are left out.
  const chords = resolveChords(song, section).map(({ start, end, chord }) => ({
    start, end,
    degrees: chord && new Set(chord.intervals.map((iv) => scale.indexOf(mod(chord.rootPc + iv - TONICS[section.tonic], 12))).filter((d) => d >= 0)),
  }));
  // A pentatonic lane keeps to five degrees, and a section's note pool narrows them further. `kept` is null when all seven are in use.
  const allowed = playDegrees(song, section, lane);
  const kept = allowed.length < 7 ? new Set(allowed.map((d) => d - 1)) : null;
  // The degrees a strong note may take at `tick`: the chord's, within the lane's scale. Null means any.
  const degreesAt = (tick) => {
    const c = chords.find((x) => tick >= x.start && tick < x.end), set = c?.degrees?.size ? c.degrees : null;
    if (!kept) return set;
    const both = set && new Set([...set].filter((d) => kept.has(d)));
    return both?.size ? both : kept;
  };
  const strongUnit = section.meter === "3/4" ? bar : bar / 2;
  return { bar, len, kLo, kHi, centre: Math.round((kLo + kHi) / 2), kept, degreesAt, strong: (tick) => tick % strongUnit === 0 };
}

const inChord = (set, k) => !set || set.has(mod(k, 7));
const inScale = (ctx, k) => !ctx.kept || ctx.kept.has(mod(k, 7));

/** One phrase from nothing: a rhythm in eighths with a breath at the end, then a walk along the scale. */
function makePhrase(ctx, rand, at, span, lengths) {
  // Rhythm. Short and medium notes are likeliest; the phrase stops a beat or two early.
  const end = span - (span > 2 * BEAT ? (rand() < 0.5 ? BEAT : 2 * BEAT) : 0);
  const slots = [];
  let t = rand() < 0.2 ? EIGHTH : 0;
  while (t < end) {
    const len = weighted(rand, [EIGHTH, BEAT, 3 * EIGHTH, 2 * BEAT].filter((d) => d <= end - t), (d) => lengths[d]);
    slots.push({ t, len });
    t += len;
  }
  if (slots.length > 1 && slots.at(-1).len < BEAT) { const last = slots.pop(); slots.at(-1).len += last.len; }

  // Pitch. Steps are likelier than leaps, a leap is followed by a step back, the line rises
  // through the first half and falls through the second, and it is pulled toward the middle of the register.
  const notes = [];
  let k = null, prevStep = 0;
  slots.forEach((slot, i) => {
    const tick = at + slot.t, set = ctx.degreesAt(tick), last = i === slots.length - 1;
    const anchored = last || ctx.strong(tick) || slot.len >= 3 * EIGHTH;
    if (k === null) {
      const near = [];
      for (let c = ctx.centre - 3; c <= ctx.centre + 3; c++) if (c >= ctx.kLo && c <= ctx.kHi && inChord(set, c)) near.push(c);
      k = near.length ? near[Math.floor(rand() * near.length)] : [0, 1, -1, 2, -2].map((d) => ctx.centre + d).find((c) => inScale(ctx, c)) ?? ctx.centre;
    } else {
      const rising = slot.t < span / 2;
      const weightOf = (must, repeats = false) => (s) => {
        const to = k + s;
        if (to < ctx.kLo || to > ctx.kHi || !inScale(ctx, to)) return 0;
        const chordTone = inChord(set, to);
        if (must && !chordTone) return 0;
        let w = [1.5, 6, 3, 1.2, 0.8][Math.abs(s)];
        if (s === 0 && prevStep === 0 && !repeats) return 0;
        if (s && (s > 0) === rising) w *= 1.5;
        if (Math.abs(to - ctx.centre) > 4 && Math.abs(to - ctx.centre) > Math.abs(k - ctx.centre)) w *= 0.4;
        if (Math.abs(prevStep) >= 3 && s) w *= (s > 0) !== (prevStep > 0) && Math.abs(s) <= 2 ? 3 : 0.3;
        return w;
      };
      const steps = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
      const step = weighted(rand, steps, weightOf(anchored)) ?? weighted(rand, steps, weightOf(anchored, true)) ?? weighted(rand, steps, weightOf(false, true)) ?? 0;
      k += step;
      prevStep = step;
    }
    const accent = ctx.strong(tick) ? 10 : 0;
    notes.push({ t: slot.t, len: slot.len, k, acc: 0, vel: 88 + accent + Math.floor(rand() * 9) });
  });
  return notes;
}

// ---- ways to vary a phrase. Each keeps its rhythm, so the phrase is still recognisable.

const sequence = (notes, steps) => notes.map((n) => ({ ...n, k: n.k + steps }));
const invert = (notes) => notes.map((n) => ({ ...n, k: 2 * notes[0].k - n.k, acc: -n.acc || 0 }));
const retrograde = (notes) => notes.map((n, i) => ({ ...n, k: notes.at(-1 - i).k, acc: notes.at(-1 - i).acc }));
const rotate = (notes, by) => notes.map((n, i) => ({ ...n, k: notes[(i + by) % notes.length].k, acc: notes[(i + by) % notes.length].acc }));
const widen = (notes) => notes.map((n) => ({ ...n, k: notes[0].k + Math.round((n.k - notes[0].k) * 1.5) }));

/** A new ending: the last note or two move by a step or two. */
function newTail(notes, rand) {
  const by = [-2, -1, 1, 2][Math.floor(rand() * 4)], from = notes.length - (notes.length > 3 && rand() < 0.5 ? 2 : 1);
  return notes.map((n, i) => (i >= from ? { ...n, k: n.k + by, acc: 0 } : n));
}

/** A contrasting phrase: the same rhythm with the pitches mirrored, reversed, rotated or stretched. */
function contrast(notes, rand) {
  if (notes.length < 2) return sequence(notes, 2);
  const pick = Math.floor(rand() * 4);
  if (pick === 0) return invert(notes);
  if (pick === 1) return retrograde(notes);
  if (pick === 2) return rotate(notes, 1 + Math.floor(rand() * (notes.length - 1)));
  return widen(notes);
}

/** Bring a phrase back inside the register: the whole phrase by octaves if that is enough, otherwise note by note. */
function fold(ctx, notes) {
  const lo = Math.min(...notes.map((n) => n.k)), hi = Math.max(...notes.map((n) => n.k));
  let shift = 0;
  if (hi - lo <= ctx.kHi - ctx.kLo) {
    while (lo + shift < ctx.kLo) shift += 7;
    while (hi + shift > ctx.kHi) shift -= 7;
    if (lo + shift < ctx.kLo) shift = 0;
  }
  return notes.map((n) => {
    let k = n.k + shift;
    while (k > ctx.kHi && k - 7 >= ctx.kLo) k -= 7;
    while (k < ctx.kLo && k + 7 <= ctx.kHi) k += 7;
    return { ...n, k };
  });
}

/**
 * Fit a phrase to the chords where it now sits: a note in the key that lands on a strong beat,
 * is long, or ends the phrase moves to the nearest chord tone (one scale step, with all seven
 * degrees in use), toward the note before it.
 * On a pentatonic lane every note is also brought onto the lane's five degrees.
 */
function fit(ctx, notes, at, rand) {
  let prev = null;
  return notes.map((n, i) => {
    const tick = at + n.t, set = ctx.degreesAt(tick);
    let k = n.k;
    const anchored = i === notes.length - 1 || ctx.strong(tick) || n.len >= 3 * EIGHTH;
    const fits = (c) => (anchored ? inChord(set, c) : inScale(ctx, c));
    if (!n.acc && !fits(k)) {
      const within = (by) => [k - by, k + by].filter((c) => fits(c) && c >= ctx.kLo && c <= ctx.kHi);
      const options = [1, 2, 3, 4, 5, 6].map(within).find((list) => list.length) ?? [];
      if (options.length === 2 && prev !== null && Math.abs(options[0] - prev) !== Math.abs(options[1] - prev)) k = Math.abs(options[0] - prev) < Math.abs(options[1] - prev) ? options[0] : options[1];
      else if (options.length) k = options[Math.floor(rand() * options.length)];
    }
    prev = k;
    return k === n.k ? n : { ...n, k };
  });
}

/** End the section: the last note goes to the tonic if the chord has it, otherwise the nearest chord tone, and is held. */
function cadence(ctx, notes, at, span) {
  const last = notes.at(-1), set = ctx.degreesAt(at + last.t);
  const wanted = set && set.has(0) ? new Set([0]) : set;
  let k = last.k;
  if (wanted) for (const d of [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6]) { const c = last.k + d; if (wanted.has(mod(c, 7)) && c >= ctx.kLo && c <= ctx.kHi) { k = c; break; } }
  return [...notes.slice(0, -1), { ...last, k, acc: k === last.k ? last.acc : 0, len: Math.min(span - last.t, Math.max(last.len, 2 * BEAT)) }];
}

/**
 * The phrases that follow a first phrase, to the end of the section. `count` is the number of
 * phrases including the first; phrase `i` starts at `at + i * span`. The plan is a a' b a',
 * repeated, and the last phrase is the first one again with a cadence.
 */
function develop(ctx, first, at, span, count, rand) {
  const out = [];
  for (let i = 1; i < count; i++) {
    const start = at + i * span, last = i === count - 1, slot = i % 4;
    let phrase = first;
    if (last) phrase = first;
    else if (slot === 0) phrase = rand() < 0.5 ? first : sequence(first, rand() < 0.5 ? 1 : -1);
    else if (slot === 2) phrase = contrast(first, rand);
    else phrase = newTail(first, rand);
    phrase = fit(ctx, fold(ctx, phrase), start, rand);
    if (last) phrase = cadence(ctx, phrase, start, span);
    for (const n of phrase) out.push({ ...n, t: start + n.t });
  }
  return out;
}

/** Abstract notes with absolute ticks to stored lead notes, cut to the section. */
const store = (ctx, notes) => notes
  .filter((n) => n.t < ctx.len)
  .map((n) => ({
    start: n.t, len: Math.max(1, Math.min(n.len, ctx.len - n.t)),
    deg: mod(n.k, 7) + 1, acc: n.acc, oct: Math.max(-4, Math.min(4, Math.floor(n.k / 7))),
    vel: Math.max(1, Math.min(127, n.vel)),
  }));

/**
 * A melody for a whole section, written against its chords. Phrases are two bars (one bar in a
 * section shorter than four). `density` is a key of `DENSITIES`.
 * @returns lead notes `{ start, len, deg, acc, oct, vel }` without a pass
 */
export function suggestMelody(song, section, lane, seed, { density = "medium" } = {}) {
  const ctx = context(song, section, lane), rand = rng(seed);
  const span = (section.bars >= 4 ? 2 : 1) * ctx.bar, count = Math.ceil(ctx.len / span);
  const first = makePhrase(ctx, rand, 0, Math.min(span, ctx.len), DENSITIES[density] ?? DENSITIES.medium);
  const rest = develop(ctx, first, 0, span, count, rand);
  // With only one phrase in the section, that phrase gets the cadence.
  const opening = count === 1 ? cadence(ctx, first, 0, ctx.len) : first;
  return store(ctx, [...opening, ...rest]);
}

/**
 * Where a motif sits: it is taken to start on the bar line at or before its first note and to
 * last a whole number of bars. `fillFrom` is the end of that span, where development starts.
 */
export function motifSpan(section, motif) {
  const bar = METERS[section.meter].barTicks;
  const at = Math.floor(Math.min(...motif.map((n) => n.start)) / bar) * bar;
  const span = Math.max(1, Math.ceil((Math.max(...motif.map((n) => n.start + n.len)) - at) / bar)) * bar;
  return { at, span, fillFrom: at + span };
}

/**
 * Fill the rest of a section from a motif: the motif comes back, varied and fitted to the
 * chords under each return, and the last return ends the section.
 * @param motif lead notes the user chose, at least one
 * @returns lead notes without a pass, all starting at or after `motifSpan(...).fillFrom`; empty if no room is left
 */
export function developMotif(song, section, lane, motif, seed) {
  if (!motif.length) return [];
  const ctx = context(song, section, lane), rand = rng(seed);
  const { at, span } = motifSpan(section, motif);
  const count = Math.ceil((ctx.len - at) / span);
  if (count < 2) return [];
  const first = [...motif].sort((a, b) => a.start - b.start)
    .map((n) => ({ t: n.start - at, len: n.len, k: n.oct * 7 + n.deg - 1, acc: n.acc || 0, vel: n.vel }));
  return store(ctx, develop(ctx, first, at, span, count, rand));
}

// ---- list operations, in the shape `editLead` takes

/** Add notes as a new pass. With `replace`, that pass is dropped first, which is how a suggestion is rerolled. */
export function addPassOp(fresh, replace = null) {
  return (list) => {
    if (!fresh.length) return list;
    const kept = replace === null ? list : list.filter((n) => n.pass !== replace);
    const pass = kept.reduce((m, n) => Math.max(m, n.pass), 0) + 1;
    return [...kept, ...fresh.map((n) => ({ ...n, pass }))];
  };
}

/** Put developed notes in as a new pass, replacing every note that starts at or after `from`. */
export function fillFromOp(fresh, from) {
  return (list) => {
    if (!fresh.length) return list;
    const kept = list.filter((n) => n.start < from);
    const pass = kept.reduce((m, n) => Math.max(m, n.pass), 0) + 1;
    return [...kept, ...fresh.map((n) => ({ ...n, pass }))];
  };
}
