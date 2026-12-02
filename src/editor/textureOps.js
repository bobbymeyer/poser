// Texture: how much of each lane plays in each arrangement instance. Pure functions; none mutate.
// An instance stores a density level (0-6), which gives every lane a level by its role, and
// single cells the user set by hand. The thinning itself happens in the resolver.

import { INTENSITY_STEPS, ACTIVITY, DENSITY_MAX, DENSITY_TABLE, DYNAMICS, REGISTERS } from "../core/rails.js";
import { laneLevel } from "../core/resolve.js";
import { rng, bend } from "./composeOps.js";

const touch = (song, arrangement) => ({ ...song, arrangement, rails_version: Math.max(song.rails_version, 3), updated_at: new Date().toISOString() });
const strip = ({ density, activity, ...inst }) => inst;
const bare = ({ density, activity, dynamics, register, intensity, ...inst }) => inst;
/** True if any instance has a texture setting. */
export const hasTexture = (song) => song.arrangement.some((a) => a.density !== undefined || a.activity || a.dynamics || a.register || a.intensity);

/** Rows for the grid: one per lane, each with the level and whether the user set it, per instance. */
export function textureGrid(song) {
  return song.lanes.map((lane) => ({
    lane,
    cells: song.arrangement.map((inst) => ({ level: laneLevel(inst, lane), set: !!inst.activity?.[lane.id], intensity: inst.intensity?.[lane.id] ?? null })),
  }));
}

/** Set an instance's density level, or clear it with null. Cells set by hand in that instance are dropped. */
export function setDensity(song, index, density) {
  const inst = song.arrangement[index];
  if (!inst || (density !== null && !(Number.isInteger(density) && density >= 0 && density <= DENSITY_MAX))) return song;
  if ((inst.density ?? null) === density && !inst.activity) return song;
  const next = density === null ? strip(inst) : { ...strip(inst), density };
  return touch(song, song.arrangement.map((a, i) => (i === index ? next : a)));
}

/** Set one cell. A cell set to what the density level already gives is not stored. */
export function setActivity(song, index, laneId, level) {
  const inst = song.arrangement[index], lane = song.lanes.find((l) => l.id === laneId);
  if (!inst || !lane || !ACTIVITY.includes(level)) return song;
  if (laneLevel(inst, lane) === level) return song;
  const { [laneId]: _, ...activity } = inst.activity || {};
  const { activity: __, ...rest } = inst;
  if (laneLevel(rest, lane) !== level) activity[laneId] = level;
  const next = Object.keys(activity).length ? { ...rest, activity } : rest;
  return touch(song, song.arrangement.map((a, i) => (i === index ? next : a)));
}

/** Step one cell to the next level up, wrapping from full to silent. A lead is only full or silent. */
export function cycleActivity(song, index, laneId) {
  const inst = song.arrangement[index], lane = song.lanes.find((l) => l.id === laneId);
  if (!inst || !lane) return song;
  const now = laneLevel(inst, lane);
  const next = lane.role === "lead" ? (now === "silent" ? "full" : "silent") : ACTIVITY[(ACTIVITY.indexOf(now) + 1) % ACTIVITY.length];
  return setActivity(song, index, laneId, next);
}

/**
 * A density level for every instance, walking through the song with memory: each level is the
 * one before it moved by a step that is usually small and now and then large (Xenakis's linear
 * law, `6 * (1 - sqrt(1 - y))`). A section that comes back starts from its last level and stays
 * or grows by one. Cells set by hand are dropped.
 */
export function buildDensities(song, seed, chance = 0.5) {
  const rand = rng(seed), seen = new Map();
  let prev = 1 + Math.floor(rand() * 3);
  const arrangement = song.arrangement.map((inst, i) => {
    let level;
    if (seen.has(inst.section)) level = Math.min(DENSITY_MAX, seen.get(inst.section) + (rand() < 0.5 ? 1 : 0));
    else if (i === 0) level = prev;
    else {
      // Never stand still between different sections; redraw a step that leaves the range.
      level = prev;
      for (let tries = 0; tries < 8 && level === prev; tries++) {
        const y = rand();
        // Towards 0 the step is always one; towards 1 any size is as likely as another.
        const size = Math.max(1, Math.round(chance < 0.5 ? 1 + (DENSITY_MAX * (1 - Math.sqrt(1 - y)) - 1) * chance * 2
          : DENSITY_MAX * ((1 - Math.sqrt(1 - y)) + (y - (1 - Math.sqrt(1 - y))) * (chance - 0.5) * 2)));
        const to = prev + (rand() < 0.5 ? -size : size);
        if (to >= 0 && to <= DENSITY_MAX) level = to;
      }
      if (level === prev) level = prev < DENSITY_MAX ? prev + 1 : prev - 1;
    }
    seen.set(inst.section, level);
    prev = level;
    return { ...strip(inst), density: level };
  });
  return touch(song, arrangement);
}

const poisson = (rand, mean) => {
  let k = 0, p = Math.exp(-mean), sum = p;
  for (const y = rand(); y > sum && k < 12; ) { k++; p *= mean / k; sum += p; }
  return k;
};

/**
 * Fill every cell by chance, each on its own, the way Xenakis filled the grid of Achorripsis:
 * a cell's level is a Poisson draw (0 silent, 1 sparse, 2 medium, 3 or more full), so with the
 * default mean most cells are quiet and a few are dense. Lead lanes are left as they are, and
 * no instance is left with every lane silent.
 */
export function scatterActivity(song, seed, mean = 1.2, chance = 0.5) {
  const rand = rng(seed), lanes = song.lanes.filter((l) => l.role !== "lead");
  if (!lanes.length) return song;
  const arrangement = song.arrangement.map((inst) => {
    // Towards 0 more and more cells take the average level; towards 1 every level is as likely as another.
    const drawn = lanes.map(() => {
      const k = Math.min(3, poisson(rand, mean));
      if (chance < 0.5) return rand() < 1 - chance * 2 ? Math.min(3, Math.round(mean)) : k;
      return chance > 0.5 && rand() < (chance - 0.5) * 2 ? Math.floor(rand() * 4) : k;
    });
    if (drawn.every((k) => k === 0)) drawn[Math.floor(rand() * lanes.length)] = 1;
    const bare = strip(inst), activity = {};
    for (const lane of song.lanes) {
      const want = lane.role === "lead" ? inst.activity?.[lane.id] : ACTIVITY[drawn[lanes.indexOf(lane)]];
      if (want && want !== laneLevel(bare, lane)) activity[lane.id] = want;
    }
    return Object.keys(activity).length ? { ...bare, activity } : bare;
  });
  return touch(song, arrangement);
}

/** Back to every lane playing in full everywhere. */
export function clearTexture(song) {
  if (!hasTexture(song)) return song;
  return { ...song, arrangement: song.arrangement.map(bare), updated_at: new Date().toISOString() };
}

const setField = (song, index, key, value, allowed) => {
  const inst = song.arrangement[index];
  if (!inst || (value !== null && !(value in allowed)) || (inst[key] ?? null) === value) return song;
  const { [key]: _, ...rest } = inst;
  return touch(song, song.arrangement.map((a, i) => (i === index ? (value === null ? rest : { ...rest, [key]: value }) : a)));
};
/** Make one lane `soft` or `loud` in one instance, or neither with null. Stamps rails version 8. */
export function setIntensity(song, index, laneId, value) {
  const inst = song.arrangement[index];
  if (!inst || !song.lanes.some((l) => l.id === laneId) || (value !== null && !(value in DYNAMICS)) || (inst.intensity?.[laneId] ?? null) === value) return song;
  const { [laneId]: _, ...others } = inst.intensity || {};
  const intensity = value === null ? others : { ...others, [laneId]: value };
  const { intensity: __, ...rest } = inst;
  const next = Object.keys(intensity).length ? { ...rest, intensity } : rest;
  return { ...touch(song, song.arrangement.map((a, i) => (i === index ? next : a))), rails_version: Math.max(song.rails_version, 8) };
}
/** Step one lane's intensity in one instance: normal, loud, soft, and round again. */
export function cycleIntensity(song, index, laneId) {
  const now = song.arrangement[index]?.intensity?.[laneId] ?? null;
  return setIntensity(song, index, laneId, INTENSITY_STEPS[(INTENSITY_STEPS.indexOf(now) + 1) % INTENSITY_STEPS.length]);
}

/** Make an instance `soft` or `loud`, or neither with null. */
export const setDynamics = (song, index, value) => setField(song, index, "dynamics", value, DYNAMICS);
/** Play an instance's chord lanes `high`, or as written with null. */
export const setRegister = (song, index, value) => setField(song, index, "register", value, REGISTERS);

// ---- Linked states, after Xenakis's Analogique A.
// Three switches per instance: register (as written / high), loudness (soft / loud) and density
// (thin / thick). Each switch moves by one of two rules, "swap" (likes to change) or "sticky"
// (likes to stay at 0), and which rule applies is chosen by the other two switches, so the three
// never drift independently. Numbers are the book's: P(stay at 0), P(stay at 1).
const SWAP = [0.2, 0.2], STICKY = [0.85, 0.6];
const THIN = 2, THICK = 5;
/** Chance that each of the switches [f, g, d] is 1 next, given the states now. */
export function chainOdds([f, g, d]) {
  const one = (rule, now) => (now ? rule[1] : 1 - rule[0]);
  const mean = (a, b, now) => (one(a, now) + one(b, now)) / 2;
  return [
    mean(g ? SWAP : STICKY, d ? STICKY : SWAP, f),
    mean(f ? STICKY : SWAP, d ? STICKY : SWAP, g),
    mean(f ? STICKY : SWAP, g ? STICKY : SWAP, d),
  ];
}
const stepChain = (rand, state, chance = 0.5) => chainOdds(state).map((p) => (rand() < bend(p, chance) ? 1 : 0));
const dress = (inst, [f, g, d]) => {
  const next = { ...bare(inst), dynamics: g ? "loud" : "soft", density: d ? THICK : THIN };
  if (f) next.register = "high";
  return next;
};

/**
 * Register, loudness and density for every instance, each drawn from the instance before by the
 * linked rules above. A section that comes back takes the states it had.
 */
export function chainTexture(song, seed, chance = 0.5) {
  const rand = rng(seed), seen = new Map();
  let state = [0, 0, 0].map(() => (rand() < 0.5 ? 1 : 0));
  const arrangement = song.arrangement.map((inst, i) => {
    if (seen.has(inst.section)) state = seen.get(inst.section);
    else if (i) state = stepChain(rand, state, chance);
    seen.set(inst.section, state);
    return dress(inst, state);
  });
  return touch(song, arrangement);
}

/**
 * Hold, break, return: the same linked rules, disturbed once. The song starts on the chain, is
 * then held on one texture as far from where it was as possible (every switch flipped), jumps
 * away from that texture, and is left to settle back on the chain. Songs of fewer than four
 * instances just get the chain. Returns the song; `arcPlan` gives the part each instance plays.
 */
export function arcPlan(count) {
  if (count < 4) return Array(count).fill("run");
  const hold = count >= 7 ? 2 : 1, run = Math.max(1, Math.round((count - hold - 1) / 2));
  return Array.from({ length: count }, (_, i) => (i < run ? "run" : i < run + hold ? "hold" : i === run + hold ? "break" : "return"));
}
export function arcTexture(song, seed, chance = 0.5) {
  const rand = rng(seed), plan = arcPlan(song.arrangement.length);
  let state = [0, 0, 0].map(() => (rand() < 0.5 ? 1 : 0)), held = null;
  const arrangement = song.arrangement.map((inst, i) => {
    if (plan[i] === "hold") { held ??= state.map((x) => 1 - x); state = held; }
    else if (plan[i] === "break") {
      // A draw from the held texture's own odds, redrawn until it lands somewhere else.
      let next = held;
      for (let tries = 0; tries < 8 && next.join() === held.join(); tries++) next = stepChain(rand, held, chance);
      state = next.join() === held.join() ? [1 - held[0], held[1], held[2]] : next;
    } else if (i) state = stepChain(rand, state, chance);
    return dress(inst, state);
  });
  return touch(song, arrangement);
}

// ---- Contrast between two groups of lanes, after Xenakis's Duel.
// Rhythm lanes (kit, bass) and chord lanes (pad, comp, arp) each take an activity level per
// section. Every pairing has a score, high where the groups contrast and low where they do the
// same thing, and pairings are drawn with those scores as weights. Rows: rhythm silent to full;
// columns: chords silent to full.
export const CONTRAST = [
  [0, 1, 2, 3],
  [1, 1, 3, 4],
  [2, 3, 2, 4],
  [3, 5, 4, 2],
];
const GROUPS = { kit: 0, bass: 0, pad: 1, comp: 1, arp: 1 };

/**
 * An activity level for the rhythm lanes and one for the chord lanes in every instance, drawn
 * from the contrast table. A section that comes back resumes the pairing it had, and two
 * different sections in a row never get the same pairing. Lead lanes are left as they are.
 */
export function contrastTexture(song, seed, chance = 0.5) {
  // Towards 0 the best-scoring pairings crowd out the rest; towards 1 every pairing is as likely as another.
  const power = chance <= 0.5 ? 1 + (0.5 - chance) * 40 : (1 - chance) * 2, weight = (p) => p.score ** power;
  const rand = rng(seed), seen = new Map();
  const pairs = CONTRAST.flatMap((row, x) => row.map((score, y) => ({ x, y, score }))).filter((p) => p.score > 0);
  let prev = null;
  const arrangement = song.arrangement.map((inst) => {
    let pair = seen.get(inst.section);
    if (!pair) {
      const pool = pairs.filter((p) => p !== prev);
      let at = rand() * pool.reduce((sum, p) => sum + weight(p), 0);
      pair = pool.find((p) => (at -= weight(p)) < 0) ?? pool.at(-1);
      seen.set(inst.section, pair);
    }
    prev = pair;
    const { density, activity: old, ...rest } = inst, activity = {};
    for (const lane of song.lanes) {
      const want = lane.role in GROUPS ? ACTIVITY[[pair.x, pair.y][GROUPS[lane.role]]] : old?.[lane.id];
      if (want && want !== "full") activity[lane.id] = want;
    }
    return Object.keys(activity).length ? { ...rest, activity } : rest;
  });
  return touch(song, arrangement);
}

export { ACTIVITY, DENSITY_MAX, DENSITY_TABLE, DYNAMICS, REGISTERS };
