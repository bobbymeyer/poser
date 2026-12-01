// Which chord is likely to come next. Pure functions.
// A table counts, across a set of progressions, which chord follows which. Suggestions come from
// that table: what followed the last two chords counts most, then what followed the last one.

import { DEGREES, BORROWED } from "../core/rails.js";

const ORDER = [...DEGREES, ...BORROWED];
const bump = (map, key, by = 1) => map.set(key, (map.get(key) || 0) + by);
const row = (map, key) => { if (!map.has(key)) map.set(key, new Map()); return map.get(key); };

/** Chord IDs in playing order, without rests and without a chord repeated straight after itself. */
export function chordSequence(chords) {
  const out = [];
  for (const c of [...chords].sort((a, b) => a.start - b.start)) if (c.chord !== "rest" && c.chord !== out.at(-1)) out.push(c.chord);
  return out;
}

/**
 * Count what follows what. `sequences` are lists of chord IDs; each is treated as a loop, so its
 * last chord leads back to its first.
 * @returns `{ after, afterTwo, starts, common }`, all maps of counts
 */
export function chordTable(sequences) {
  const after = new Map(), afterTwo = new Map(), starts = new Map(), common = new Map();
  for (const seq of sequences) {
    const ids = seq.at(-1) === seq[0] && seq.length > 1 ? seq.slice(0, -1) : seq;
    if (!ids.length) continue;
    bump(starts, ids[0]);
    for (const id of ids) bump(common, id);
    if (ids.length < 2) continue;
    ids.forEach((id, i) => {
      const next = ids[(i + 1) % ids.length], before = ids[(i - 1 + ids.length) % ids.length];
      bump(row(after, id), next);
      bump(row(afterTwo, `${before}>${id}`), next);
    });
  }
  return { after, afterTwo, starts, common };
}

/**
 * The likeliest next chords, best first.
 * @param before chord IDs already entered before the caret, as `chordSequence` gives them
 * @returns up to `count` chord IDs, never the chord just before the caret
 */
export function nextChords(table, before, count = 3) {
  const prev = before.at(-1), prev2 = before.at(-2);
  const score = new Map();
  if (prev === undefined) for (const [id, n] of table.starts) bump(score, id, n);
  else {
    for (const [id, n] of table.after.get(prev) || []) bump(score, id, n);
    if (prev2 !== undefined) for (const [id, n] of table.afterTwo.get(`${prev2}>${prev}`) || []) bump(score, id, 3 * n);
  }
  const rank = (map) => [...map.entries()].filter(([id]) => id !== prev)
    .sort((a, b) => b[1] - a[1] || ORDER.indexOf(a[0]) - ORDER.indexOf(b[0])).map(([id]) => id);
  // Short of ideas (an unusual chord, or a small table), fall back on the chords used most overall.
  return [...new Set([...rank(score), ...rank(table.common)])].slice(0, count);
}
