// Resolver: a song document in, a flat list of timed notes out.
// Everything derived (pitches, swing, mono suppression, tempo map) is computed here and never stored.

import { PPQ, METERS, GRIDS, SWINGS, FEELS, SLIP, RING_MAX, DRUM_VELOCITY, DENSITY_TABLE, ACCENTS, DYNAMICS, REGISTERS, REGISTER_ROLES } from "./rails.js";
import { keyed, resolveChord, bassVoicing, nearestVoicing, tonePitch, leadPitch, swingTick } from "./theory.js";

// Repeatable "randomness" for a lane's feel: a number from -1 to 1, likeliest near 0 (the sum of
// two even draws), fixed by the lane and the note's place. The same song always plays the same way.
const textHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
function unit(a, b) {
  let t = Math.imul(a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b), 0xc2b2ae35);
  t ^= t >>> 15; t = Math.imul(t, 0x2c1b3fc7); t ^= t >>> 13; t = Math.imul(t, 0x165667b1); t ^= t >>> 16;
  return (t >>> 0) / 4294967296;
}
const spread = (a, b) => unit(a, b) + unit(a ^ 0x5bd1e995, b) - 1;

// A slow wander from -1 to 1: one value per bar-sized stretch, eased from each to the next.
const WANDER = 1920;
function wander(seed, t) {
  const i = Math.floor(t / WANDER), f = (t - i * WANDER) / WANDER, ease = (1 - Math.cos(f * Math.PI)) / 2;
  return spread(seed, i) * (1 - ease) + spread(seed, i + 1) * ease;
}

/**
 * Play a lane's notes a little loosely, by its `feel` preset. Notes that start together move
 * together, a note's end moves with whatever starts there, and each note gets its own velocity.
 * A feel with `drift` also wanders slowly ahead of and behind the beat, and gets a little louder
 * and softer, over a few bars. A feel with `slip` plays a few notes late and quiet, or leaves
 * them out: never a note on the beat, and it never leaves out a lead note or a held one.
 * A note is shortened if it would run into the next one on the same pitch.
 * Returns the notes to play (one lane's, ticks relative to the section); mutates them.
 */
function applyFeel(notes, lane, sectionLen) {
  const feel = FEELS[lane.feel];
  if (!feel || (!feel.time && !feel.vel)) return notes;
  const seed = textHash(lane.id), drift = feel.drift || 0;
  // A tick always moves by the same amount, so a note that ends where another starts still does.
  const moved = (t) => Math.max(0, Math.min(sectionLen, t + Math.round(spread(seed, t) * feel.time + wander(seed ^ 0x51ed270b, t) * drift)));
  const slipped = (t) => !!feel.slip && t % PPQ !== 0 && unit(seed ^ 0x2545f491, t) < feel.slip;
  notes = notes.filter((n) => !(slipped(n.tick) && lane.role !== "lead" && n.len <= PPQ && unit(seed ^ 0x68e31da4, n.tick) < 0.5));
  for (const n of notes) {
    const at = n.tick, end = moved(at + n.len), late = slipped(at);
    n.tick = Math.min(sectionLen - 1, moved(at) + (late ? SLIP.late : 0));
    n.len = Math.max(1, end - n.tick);
    const swell = wander(seed ^ 0x3c6ef372, at) * drift * 0.5;
    n.vel = Math.max(1, Math.min(127, Math.round((n.vel + spread(seed ^ 0x27d4eb2f, at * 128 + n.pitch) * feel.vel + swell) * (late ? SLIP.vel : 1))));
  }
  const last = new Map();
  for (const n of [...notes].sort((a, b) => a.tick - b.tick)) {
    const prev = last.get(n.pitch);
    if (prev && prev.tick < n.tick && prev.tick + prev.len > n.tick) prev.len = n.tick - prev.tick;
    last.set(n.pitch, n);
  }
  return notes;
}

/**
 * How much of `lane` plays in an arrangement instance: the cell the user set, else what the
 * instance's density level gives the lane's role, else all of it.
 */
export function laneLevel(inst, lane) {
  return inst?.activity?.[lane.id] ?? (Number.isInteger(inst?.density) ? DENSITY_TABLE[lane.role]?.[inst.density] : null) ?? "full";
}

/**
 * Which of a pattern's events a thinned lane keeps. `medium` keeps what falls on an eighth note
 * and drops off-beat ghost hits; `sparse` keeps what falls on a beat and drops every ghost hit.
 * A pattern with nothing in those places keeps its strongest places instead, so it never goes
 * quiet unless the lane is silent. Returns a test taking `(tickInPattern, hitLevel)`.
 */
function keeper(pattern, level) {
  if (level === "full") return () => true;
  const meter = METERS[pattern.meter], step = GRIDS[pattern.grid];
  const beat = meter.den === 8 ? 720 : 480, unit = level === "sparse" ? beat : 240;
  const at = (e) => (e.step * step) % meter.barTicks;
  const events = pattern.kind === "drum" ? pattern.hits : pattern.steps;
  const ghostOut = (t, lv) => lv === "g" && (level === "sparse" || t % beat !== 0);
  if (events.some((e) => at(e) % unit === 0 && !ghostOut(at(e), e.lv))) return (t, lv) => t % meter.barTicks % unit === 0 && !ghostOut(t % meter.barTicks, lv);
  // Nothing on the grid this level keeps: keep the places that divide the bar most evenly.
  const rank = (t) => [meter.barTicks, meter.barTicks / 2, beat, 240, 120].findIndex((u) => t % u === 0);
  const ranks = events.map((e) => rank(at(e))).filter((r) => r >= 0);
  const best = ranks.length ? Math.min(...ranks) : -1;
  return (t) => rank(t % meter.barTicks) === best;
}

/**
 * A lane's accent as a function from a tick in the section (before swing) to a velocity scale.
 * Beats are dotted quarters in 6/8 and quarters otherwise; the half bar exists only where the
 * bar has an even number of beats.
 */
export function accentOf(lane, meterName) {
  const shape = ACCENTS[lane.accent];
  if (!shape) return null;
  const meter = METERS[meterName], beat = meter.den === 8 ? 720 : 480, beats = meter.barTicks / beat;
  return (tick) => {
    const t = tick % meter.barTicks;
    if (t % beat) return shape[3];
    const b = t / beat;
    if (lane.accent === "backbeat") return b % 2 ? shape[1] : shape[0];
    return b === 0 ? shape[0] : beats % 2 === 0 && b === beats / 2 ? shape[1] : shape[2];
  };
}
const scaled = (vel, by) => Math.max(1, Math.min(127, Math.round(vel * by)));

const LEGATO_OVERLAP = 10; // ticks a cut note is held past the next note-on, for MIDI-out legato

/**
 * @returns `{ ppq, totalTicks, totalSec, instances, tempo, meters, notes, secAt, tickAt }`.
 * `notes` are `{ lane, tick, len, pitch, vel, instance }` with absolute ticks, sorted by tick. Lead notes
 * also carry `pass` and `from`, the section tick they are stored at.
 * `secAt(tick)` and `tickAt(sec)` convert through the stepped tempo map.
 */
export function resolveSong(song) {
  const lanes = new Map(song.lanes.map((l) => [l.id, l]));
  const instances = [], tempo = [], meters = [], notes = [];
  let tick = 0;
  song.arrangement.forEach((inst, index) => {
    const section = keyed(song, song.sections[inst.section]);
    const meter = METERS[section.meter];
    const len = section.bars * meter.barTicks;
    instances.push({ id: inst.id, section: inst.section, name: section.name, tick, len, bpm: section.bpm, meter: section.meter });
    if (!tempo.length || tempo.at(-1).bpm !== section.bpm) tempo.push({ tick, bpm: section.bpm });
    if (!meters.length || meters.at(-1).meter !== section.meter) meters.push({ tick, meter: section.meter, ...meter });
    for (const n of resolveSection(song, section, inst.leads, lanes, inst)) notes.push({ ...n, tick: n.tick + tick, instance: index });
    tick += len;
  });

  // A lane set to ring lets a note that reaches a section's end sound on into the next section:
  // until the lane's next note there, and for no more than RING_MAX ticks. The song's last
  // section still ends where it ends.
  for (const n of notes) {
    if (!n.toEnd) continue;
    delete n.toEnd;
    const next = instances[n.instance + 1];
    if (!next) continue;
    let until = Math.min(next.tick + RING_MAX, next.tick + next.len);
    for (const m of notes) if (m.lane === n.lane && m.instance === n.instance + 1 && m.tick < until) until = m.tick;
    if (until > n.tick + n.len) n.len = until - n.tick;
  }

  // Mono is a playback filter applied across the whole timeline, per lane.
  let out = [];
  for (const lane of song.lanes) {
    const mine = notes.filter((n) => n.lane === lane.id);
    out = out.concat(lane.mono?.on && lane.role !== "kit" ? applyMono(mine, lane) : mine);
  }
  out.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);

  // Stepped tempo map -> seconds.
  let sec = 0;
  const marks = tempo.map((t, i) => {
    if (i) sec += ((t.tick - tempo[i - 1].tick) * 60) / (tempo[i - 1].bpm * PPQ);
    return { ...t, sec };
  });
  const secAt = (t) => {
    let m = marks[0];
    for (const k of marks) { if (k.tick <= t) m = k; else break; }
    return m ? m.sec + ((t - m.tick) * 60) / (m.bpm * PPQ) : 0;
  };
  const tickAt = (s) => {
    let m = marks[0];
    for (const k of marks) { if (k.sec <= s) m = k; else break; }
    return m ? m.tick + ((s - m.sec) * m.bpm * PPQ) / 60 : 0;
  };
  return { ppq: PPQ, totalTicks: tick, totalSec: secAt(tick), instances, tempo: marks, meters, notes: out, secAt, tickAt };
}

/** Chords of a section with names and absolute-in-section spans, dropping inactive ones. */
export function resolveChords(song, stored) {
  const section = keyed(song, stored);
  const len = section.bars * METERS[section.meter].barTicks;
  const context = { tonic: section.tonic, mode: section.mode, minorDominant: !!song.settings?.minor_dominant };
  return section.chords
    .filter((c) => c.start < len)
    .map((c) => ({ start: c.start, end: Math.min(c.start + c.len, len), stored: c, chord: resolveChord(c, context) }))
    .sort((a, b) => a.start - b.start);
}

/**
 * One voicing per chord for a pitched lane, each led from the one before. Restarts every
 * section so that linked instances always sound the same. `chords` comes from `resolveChords`;
 * rests give null.
 */
export function laneVoicings(chords, lane) {
  let prev = null;
  return chords.map(({ chord }) => {
    if (!chord) return null;
    const v = lane.role === "bass" ? bassVoicing(chord, lane.register) : nearestVoicing(chord, lane.register, prev);
    prev = v;
    return v;
  });
}

/**
 * Notes of one section instance, with ticks relative to the section start. `inst` is the
 * arrangement instance, whose density and activity cells thin or silence lanes; without it every lane plays in full.
 */
export function resolveSection(song, stored, leads = {}, lanes = new Map(song.lanes.map((l) => [l.id, l])), inst = null) {
  const section = keyed(song, stored);
  const meter = METERS[section.meter];
  const sectionLen = section.bars * meter.barTicks;
  const chords = resolveChords(song, section);
  const notes = [];
  // The instance's loudness scales every velocity; its register lifts the chord lanes.
  const gain = DYNAMICS[inst?.dynamics] ?? 1, lift = REGISTERS[inst?.register] ?? 0;
  // A lane's own intensity in this instance multiplies with the instance's.
  const out = (n) => {
    const by = gain * (DYNAMICS[inst?.intensity?.[n.lane]] ?? 1);
    notes.push(by === 1 ? n : { ...n, vel: Math.max(1, Math.min(127, Math.round(n.vel * by))) });
  };

  // Swing comes from the kit lane and is shared by lanes that follow it.
  const kit = song.lanes.find((l) => l.role === "kit");
  const ratio = SWINGS[kit?.swing] ?? 0.5;
  // The swing unit comes from the kit's main (first) pattern: 16ths for a 1/16 or finer grid,
  // otherwise 8ths. Everything else in the section, fills included, rides the same warp.
  const firstKitClip = [...(kit && section.clips?.[kit.id] || [])].sort((x, y) => x.start - y.start)[0];
  const kitGrid = song.patterns[firstKitClip?.pattern]?.grid;
  const swingUnit = kitGrid === "1/16" || kitGrid === "1/32" ? GRIDS["1/16"] : GRIDS["1/8"];
  const canSwing = ratio !== 0.5 && !(section.meter === "6/8" && swingUnit === GRIDS["1/8"]);

  for (const [laneId, clips] of Object.entries(section.clips || {})) {
    const lane = lanes.get(laneId);
    if (!lane) continue;
    const level = laneLevel(inst, lane);
    if (level === "silent") continue;
    const swung = canSwing && (lane.role === "kit" || lane.swing_follow);
    const laneNotes = [];

    const voicings = lane.role === "kit" ? null : laneVoicings(chords, lane);
    const up = REGISTER_ROLES.includes(lane.role) ? lift : 0;
    const accent = accentOf(lane, section.meter), ring = lane.hold === "ring" && lane.role !== "kit";
    const raised = (pitch) => (pitch + up <= 120 ? pitch + up : pitch);

    for (const clip of clips) {
      const pattern = song.patterns[clip.pattern];
      if (!pattern || clip.start >= sectionLen) continue;
      const clipEnd = Math.min(clip.start + clip.len, sectionLen);
      const step = GRIDS[pattern.grid], keep = keeper(pattern, level);
      const patLen = pattern.bars * METERS[pattern.meter].barTicks;
      const warp = swung && pattern.grid !== "1/16t" ? (t) => swingTick(t, swingUnit, ratio) : (t) => t;
      const push = (start, end, pitch, vel, extra) => {
        const a = warp(start), b = warp(end);
        laneNotes.push({ lane: laneId, tick: a, len: Math.max(1, b - a), pitch, vel: accent ? scaled(vel, accent(start)) : vel, ...extra, ...(ring && end >= sectionLen ? { toEnd: true } : {}) });
      };
      // "bar" patterns stay locked to the section's bar lines; "free" ones start with the clip.
      const origin = pattern.loop === "free" ? clip.start : Math.floor(clip.start / patLen) * patLen;
      for (let rep = origin; rep < clipEnd; rep += patLen) {
        if (pattern.kind === "drum") {
          for (const hit of pattern.hits) {
            const t = rep + hit.step * step;
            if (t < clip.start || t >= clipEnd || !keep(hit.step * step, hit.lv)) continue;
            push(t, t + step, lane.pads[hit.pad - 1], DRUM_VELOCITY[hit.lv], { pad: hit.pad });
          }
        } else {
          for (const s of pattern.steps) {
            const t = rep + s.step * step;
            if (t < clip.start || t >= clipEnd || !keep(s.step * step)) continue;
            const end = Math.min(t + s.len * step, clipEnd);
            // A held step is re-voiced at every chord change it crosses.
            chords.forEach((c, i) => {
              const a = Math.max(t, c.start), b = Math.min(end, c.end);
              if (a >= b || !voicings[i]) return;
              for (const tone of s.tones) push(a, b, raised(tonePitch(voicings[i], tone, s.oct)), s.vel);
            });
          }
        }
      }
    }

    // Choke groups: a hit on one pad of a group cuts the others (open hat by closed hat).
    if (lane.role === "kit") {
      for (const group of lane.choke || []) {
        const hits = laneNotes.filter((n) => group.includes(n.pad)).sort((a, b) => a.tick - b.tick);
        hits.forEach((n, i) => {
          const next = hits.slice(i + 1).find((m) => m.tick > n.tick);
          if (next && next.tick < n.tick + n.len) n.len = next.tick - n.tick;
        });
      }
    }
    for (const { pad, ...n } of applyFeel(laneNotes, lane, sectionLen)) out(n);
  }

  // Leads live on the instance and follow the key, never the chord.
  for (const [laneId, lead] of Object.entries(leads || {})) {
    const lane = lanes.get(laneId);
    if (!lane || laneLevel(inst, lane) === "silent") continue;
    const leadNotes = [], accent = accentOf(lane, section.meter);
    for (const n of lead.notes || []) {
      if (n.start >= sectionLen) continue;
      // `from` is where the note is stored, which a feel may move it away from.
      leadNotes.push({
        lane: laneId, tick: n.start, len: Math.max(1, Math.min(n.len, sectionLen - n.start)),
        pitch: leadPitch(n, section, lane.register), vel: accent ? scaled(n.vel, accent(n.start)) : n.vel, pass: n.pass, from: n.start,
        ...(lane.hold === "ring" && n.start + n.len >= sectionLen ? { toEnd: true } : {}),
      });
    }
    for (const n of applyFeel(leadNotes, lane, sectionLen)) out(n);
  }
  return notes;
}

/**
 * Mono filter. A note either takes over when it starts or never sounds:
 * `last` always takes over; `lowest` / `highest` take over only from a note they outrank.
 * Notes are not modified in the song; this returns the audible subset with cut lengths.
 */
export function applyMono(notes, lane) {
  const { priority = "last", legato = false } = lane.mono || {};
  const overlap = legato && lane.instrument?.backend === "midi" ? LEGATO_OVERLAP : 0;
  const better = (a, b) =>
    priority === "lowest" ? a.pitch < b.pitch :
    priority === "highest" ? a.pitch > b.pitch :
    (a.pass ?? 0) !== (b.pass ?? 0) ? (a.pass ?? 0) > (b.pass ?? 0) : a.pitch > b.pitch;
  const sorted = [...notes].sort((a, b) => a.tick - b.tick);
  const out = [];
  let current = null, end = 0; // `end` is where `current` would stop if left alone
  for (let i = 0; i < sorted.length; ) {
    let best = sorted[i], j = i + 1;
    for (; j < sorted.length && sorted[j].tick === best.tick; j++) if (better(sorted[j], best)) best = sorted[j];
    i = j;
    if (current && end > best.tick) {
      if (priority !== "last" && !better(best, current)) continue; // outranked: stays silent
      current.len = best.tick - current.tick + overlap;
    }
    current = { ...best };
    end = current.tick + current.len;
    out.push(current);
  }
  return out;
}

/** Lanes that should sound, honouring mute and solo. */
export function audibleLanes(song) {
  const anySolo = song.lanes.some((l) => l.solo);
  return new Set(song.lanes.filter((l) => !l.mute && (!anySolo || l.solo)).map((l) => l.id));
}

/** MIDI channel (0-15) per lane: kit on 9, MIDI-out lanes on their own, the rest packed around them. */
export function assignChannels(song) {
  const map = new Map(), taken = new Set([9]);
  for (const l of song.lanes) {
    if (l.role === "kit" || l.instrument.drums) map.set(l.id, 9);
    else if (l.instrument.backend === "midi") { map.set(l.id, l.instrument.channel - 1); taken.add(l.instrument.channel - 1); }
  }
  let next = 0;
  for (const l of song.lanes) {
    if (map.has(l.id)) continue;
    while (taken.has(next) && next < 15) next++;
    map.set(l.id, next);
    taken.add(next);
  }
  return map;
}
