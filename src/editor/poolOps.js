// Note pools, after Xenakis's Herma: a few named sets of scale degrees for the song, and for each
// section a way of combining them. Leads played and written in the section keep to the result.
// Pure functions; none mutate.

import { POOL_NAMES, POOL_EXPRS } from "../core/rails.js";
import { poolDegrees } from "../core/theory.js";
import { rng } from "./composeOps.js";

export const DEFAULT_POOLS = { A: [1, 2, 3, 5], B: [3, 5, 6, 7] };
export const POOL_LABELS = {
  A: "A", B: "B", C: "C", "A&B": "in both A and B", "A|B": "in A or B", "A-B": "in A, not in B", "B-A": "in B, not in A",
  "A^B": "in A or B, not both", "!A": "not in A", "!B": "not in B", F: "in one pool only, or in all three",
};

const touch = (song) => ({ ...song, rails_version: Math.max(song.rails_version, 4), updated_at: new Date().toISOString() });
const clean = (degrees) => [...new Set(degrees)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort((a, b) => a - b);

/** Set pool `name` to `degrees` (1-7). An empty list removes the pool. A song with no pools yet starts from the defaults. */
export function setPool(song, name, degrees) {
  if (!POOL_NAMES.includes(name)) return song;
  const next = clean(degrees), { [name]: old, ...rest } = song.pools || structuredClone(DEFAULT_POOLS);
  if (JSON.stringify(old ?? []) === JSON.stringify(next)) return song;
  return touch({ ...song, pools: next.length ? { ...rest, [name]: next } : rest });
}

/** Put a degree in a pool or take it out. A song with no pools yet starts from the defaults. */
export function togglePoolDegree(song, name, degree) {
  const now = (song.pools || DEFAULT_POOLS)[name] || [];
  return setPool(song, name, now.includes(degree) ? now.filter((d) => d !== degree) : [...now, degree]);
}

/** Choose how a section combines the pools, or null for no limit. */
export function setSectionPool(song, sectionId, expr) {
  const section = song.sections[sectionId];
  if (!section || (expr !== null && !POOL_EXPRS.includes(expr)) || (section.pool ?? null) === expr) return song;
  const { pool, ...rest } = section;
  const base = expr && !song.pools ? { ...song, pools: structuredClone(DEFAULT_POOLS) } : song;
  return touch({ ...base, sections: { ...base.sections, [sectionId]: expr ? { ...rest, pool: expr } : rest } });
}

/** The combinations that leave at least one degree and use only pools the song has, plain pools first. */
export function usableExprs(song) {
  const pools = song.pools || DEFAULT_POOLS;
  return POOL_EXPRS.filter((e) => (e !== "C" && e !== "F" || pools.C) && poolDegrees({ pools }, { pool: e })?.length);
}

/**
 * Give every section a combination, in the order the song first plays them: the plain pools
 * first, so that they are heard before anything made from them, then the combinations in an
 * order picked by `seed`, each used once before any comes round again. Two combinations that
 * give the same notes count as one. A song with no pools gets the defaults.
 */
export function planPools(song, seed) {
  const rand = rng(seed), pools = song.pools || structuredClone(DEFAULT_POOLS), base = { ...song, pools };
  const seen = new Set(), exprs = usableExprs(base).filter((e) => { const k = poolDegrees(base, { pool: e }).join(); return !seen.has(k) && seen.add(k); });
  if (!exprs.length) return song;
  const plain = exprs.filter((e) => POOL_NAMES.includes(e)), made = exprs.filter((e) => !POOL_NAMES.includes(e));
  for (let i = made.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [made[i], made[j]] = [made[j], made[i]]; }
  const order = [...plain, ...made], sections = { ...song.sections };
  [...new Set(song.arrangement.map((a) => a.section))].forEach((id, i) => { sections[id] = { ...sections[id], pool: order[i % order.length] }; });
  return touch({ ...base, sections });
}

/** Remove the pools and every section's use of them. */
export function clearPools(song) {
  if (!song.pools && !Object.values(song.sections).some((s) => s.pool)) return song;
  const { pools, ...rest } = song;
  return { ...rest, sections: Object.fromEntries(Object.entries(song.sections).map(([id, { pool, ...s }]) => [id, s])), updated_at: new Date().toISOString() };
}
