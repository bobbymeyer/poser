import { useEffect, useRef, useState } from "react";
import { GRIDS, SWINGS, METERS, sectionKey } from "../core/index.js";
import { PAD_NAMES, FACTORY_BY_ID } from "../factory/patterns.js";
import {
  lanePatterns, linkCount, editPattern, makeUnique, blankPattern, applyEntry, setFill, setLane, libraryFor, stepCount,
  cycleHit, clearHit, notesOf, toggleNote, setNoteLen, setGrid, setPatternBars,
  rotatePattern, lockRhythm, phaseCycles, phasePattern, morphTargets, morphLane, combinePattern, onsetSteps, chanceRhythm, thinPattern, varyPattern, generateFill,
  heldNotes, restrikePattern, ticksIn,
} from "../editor/patternOps.js";
import { engine } from "../audio/engine.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const GRID_LABEL = { "1/4": "1/4", "1/8": "1/8", "1/16": "1/16", "1/16t": "1/16 triplet", "1/32": "1/32" };
const TONE_ROWS = [6, 5, 4, 3, 2, 1];

function Seg({ value, options, onPick, label }) {
  return (
    <div className="seg small" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} className={v === value ? "on" : ""} onClick={() => onPick(v)}>{text}</button>)}
    </div>
  );
}

/** Marks the header cell of the step now playing, without re-rendering. */
function useStepCursor(ref, pattern, from, to) {
  useEffect(() => {
    if (!pattern) return;
    const step = GRIDS[pattern.grid], patLen = pattern.bars * METERS[pattern.meter].barTicks;
    let raf, last = null;
    const tick = () => {
      const t = engine.localTicks();
      const now = t >= from && t < to ? Math.floor((t % patLen) / step) : -1;
      if (now !== last && ref.current) {
        ref.current.querySelector(".now")?.classList.remove("now");
        ref.current.querySelector(`[data-head="${now}"]`)?.classList.add("now");
        last = now;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [pattern?.grid, pattern?.bars, from, to]);
}

function headLabels(pattern) {
  const perBeat = 480 / GRIDS[pattern.grid], n = stepCount(pattern);
  const sub = perBeat === 4 ? ["", "e", "&", "a"] : perBeat === 2 ? ["", "&"] : null;
  return Array.from({ length: n }, (_, i) => (i % perBeat === 0 ? String(Math.floor(i / perBeat) % 4 + 1) : sub ? sub[i % perBeat] : "·"));
}

function Library({ song, lane, slot, currentId, saved, onPick, onPreview }) {
  const { factory, saved: mineSaved, mine } = libraryFor(song, lane, slot, saved);
  const item = (e) => (
    <button key={e.id} className={`lib${e.id === currentId ? " on" : ""}`}
      onPointerEnter={(ev) => { if (ev.pointerType === "mouse" && e.id !== currentId) onPreview(e); }}
      onPointerLeave={() => onPreview(null)}
      onClick={() => { onPreview(null); onPick(e); }}>
      <b>{e.pattern.name || "Pattern"}</b><span>{e.tag}</span>
    </button>
  );
  return (
    <div className="library">
      <div className="card-title"><b>{lane.role === "kit" ? (slot === "fill" ? "Fills" : "Grooves for 4/4") : "Patterns"}</b> Hover to audition against the running loop. Click to use.</div>
      <div className="lib-list">
        {factory.map(item)}
        {mineSaved.map(item)}
        {mine.map(item)}
        <button className="lib new" onClick={() => onPick(blankPattern(song, lane))}><b>New empty pattern</b><span>start from nothing</span></button>
      </div>
    </div>
  );
}

const newSeed = () => Math.floor(Math.random() * 2 ** 32);

/** The rhythms a pattern can be combined with: every other lane's pattern in this section, a kit pad at a time. */
function rhythmSources(song, section, laneId) {
  const out = [];
  for (const lane of song.lanes) {
    const pattern = song.patterns[lanePatterns(section, lane.id).main];
    if (!pattern || lane.role === "lead") continue;
    if (pattern.kind !== "drum") { if (lane.id !== laneId && pattern.steps.length) out.push({ id: lane.id, label: lane.name, pattern, pad: null }); continue; }
    for (const pad of [...new Set(pattern.hits.map((h) => h.pad))].sort((x, y) => x - y))
      out.push({ id: `${lane.id}:${pad}`, label: `${lane.id === laneId ? "" : `${lane.name}: `}${PAD_NAMES[pad - 1]}`, pattern, pad, own: lane.id === laneId });
  }
  return out;
}

const COMBINE_LABEL = { minus: "Remove where it plays", and: "Keep only where it plays", or: "Add where it plays", gaps: "Add in its gaps", lock: "Move onto its rhythm" };

/** One-click variations of the pattern on screen. `children` adds buttons of the editor's own. `kit` adds a pad to work on. */
const STRIKE_LABEL = { pulse: "Repeat it", fade: "Repeat, fading", swell: "Repeat, growing", stagger: "Stagger the chord" };
const HELD_SECONDS = 2;

function Variations({ edit, linked, children, sources = [], kit = false, morph = null, pattern = null, bpm = 120 }) {
  const [strike, setStrike] = useState("pulse"), [strikeEvery, setStrikeEvery] = useState(480);
  const minHeld = ticksIn(HELD_SECONDS, bpm), held = pattern ? heldNotes(pattern, minHeld).length : 0;
  const [lock, setLock] = useState(100), [cycle, setCycle] = useState(0);
  const cycles = pattern ? phaseCycles(pattern) : [], cycleNow = cycles.includes(cycle) ? cycle : cycles.at(-1);
  const [morphTo, setMorphTo] = useState("");
  const to = morph?.targets.find((x) => x.id === morphTo) ?? morph?.targets[0];
  const [pad, setPad] = useState(1), [mode, setMode] = useState("minus"), [from, setFrom] = useState(""), [density, setDensity] = useState("medium"), [chance, setChance] = useState(50);
  const usable = sources.filter((x) => !(x.own && x.pad === pad));
  const source = usable.find((x) => x.id === from) ?? usable[0];
  const target = kit ? pad : null;
  return (
    <>
      <div className="pat-tools" data-testid="pat-tools">
        <span className="count">Variations</span>
        <button onClick={() => edit((p) => rotatePattern(p, -1))} title="Slide everything one step earlier" aria-label="Shift one step earlier">◀ Shift</button>
        <button onClick={() => edit((p) => rotatePattern(p, 1))} title="Slide everything one step later" aria-label="Shift one step later">Shift ▶</button>
        <button onClick={() => edit((p) => thinPattern(p, newSeed()))} title="Take out about half of the least important notes. The bar line stays">Thin</button>
        <button onClick={() => edit((p) => varyPattern(p, newSeed()))} title="Change about a third of the off-beat notes. The bar line and half bar stay">Vary</button>
        {children}
        <span className="hint">Each press is one undo step.{linked ? " This pattern is linked: use Make unique first to change it here only." : ""}</span>
      </div>
      <div className="pat-tools" data-testid="pat-rhythm">
        <span className="count">Rhythm</span>
        {kit && (
          <select aria-label="Pad to change" data-testid="rhythm-pad" value={pad} onChange={(e) => setPad(+e.target.value)}>
            {PAD_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
          </select>
        )}
        <select aria-label="How to combine" data-testid="combine-mode" value={mode} onChange={(e) => setMode(e.target.value)}>
          {Object.entries(COMBINE_LABEL).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select aria-label="Combine with" data-testid="combine-from" value={source?.id ?? ""} onChange={(e) => setFrom(e.target.value)} disabled={!usable.length}>
          {usable.length ? usable.map((x) => <option key={x.id} value={x.id}>{x.label}</option>) : <option value="">nothing to combine with</option>}
        </select>
        {mode === "lock" && (
          <label className="chance" title="How far the notes move: all the way onto the other rhythm, or part of the way from where they are now">
            Loose <input type="range" min="10" max="100" step="10" value={lock} data-testid="lock-amount" aria-label="How closely to follow the other rhythm" onChange={(e) => setLock(+e.target.value)} /> Locked
          </label>
        )}
        <button data-testid="combine-apply" disabled={!source} onClick={() => edit((p) => (mode === "lock" ? lockRhythm(p, onsetSteps(p, source.pattern, source.pad), lock / 100, target) : combinePattern(p, onsetSteps(p, source.pattern, source.pad), mode, target)))}
          title="Combines this rhythm with another lane's or pad's in this section. Places are compared in time, so different grids work. Added notes take the chord tones this pattern last played">Combine</button>
        <span className="sep" />
        <select aria-label="Chance rhythm density" data-testid="chance-density" value={density} onChange={(e) => setDensity(e.target.value)}>
          <option value="sparse">Sparse</option><option value="medium">Medium</option><option value="busy">Busy</option>
        </select>
        <label className="chance" title="In the middle, gaps follow the chance law: bursts and rests. To the left they even out until the notes are equally spaced; to the right the bursts get tighter and the rests longer">
          Even <input type="range" min="0" max="100" step="5" value={chance} data-testid="chance-amount" aria-label="How uneven the chance rhythm is" onChange={(e) => setChance(+e.target.value)} /> Bursts
        </label>
        <button data-testid="chance-apply" onClick={() => edit((p) => chanceRhythm(p, newSeed(), density, target, chance / 100))}
          title={`Rewrites ${kit ? "this pad's hits" : "where the notes fall"} by chance: short gaps are common and long ones rare, so notes come in bursts with rests between. ${kit ? "" : "The pattern keeps what it plays, in order; each note lasts one step. "}Press again for another`}>Chance rhythm</button>
      </div>
      {cycles.length > 0 && (
        <div className="pat-tools" data-testid="pat-phase">
          <span className="count">Pitch cycle</span>
          <select aria-label="Notes in the pitch cycle" data-testid="phase-cycle" value={cycleNow} onChange={(e) => setCycle(+e.target.value)}>
            {cycles.map((c) => <option key={c} value={c}>first {c} pitches</option>)}
          </select>
          <button data-testid="phase-apply" onClick={() => edit((p) => phasePattern(p, cycleNow))}
            title="The rhythm repeats as it is, but the pitches come round sooner, so each time they land on different notes of the rhythm. The pattern is written out until the two line up again (up to 16 bars)">Loop pitches against the rhythm</button>
          <span className="hint">A short pattern becomes a long phrase that does not repeat bar for bar.</span>
        </div>
      )}
      {pattern && pattern.kind !== "drum" && (
        <div className="pat-tools" data-testid="pat-held">
          <span className="count">Held notes</span>
          <select aria-label="How held notes are struck again" data-testid="held-how" value={strike} onChange={(e) => setStrike(e.target.value)}>
            {Object.entries(STRIKE_LABEL).map(([k, text]) => <option key={k} value={k}>{text}</option>)}
          </select>
          <select aria-label="How far apart the strikes are" data-testid="held-every" value={strikeEvery} onChange={(e) => setStrikeEvery(+e.target.value)}>
            <option value={240}>every half beat</option>
            <option value={480}>every beat</option>
            <option value={960}>every two beats</option>
          </select>
          <button data-testid="held-apply" disabled={!held} onClick={() => edit((p) => restrikePattern(p, minHeld, strike, strikeEvery))}
            title={`A note held longer than about ${HELD_SECONDS} seconds at this tempo can sound dead. This cuts each one into repeated notes with a shape to their loudness, or brings a held chord's notes in one after another, lowest first`}>Strike again</button>
          <span className="hint" data-testid="held-count">{held ? `${held} ${held === 1 ? "note is" : "notes are"} held longer than ${HELD_SECONDS} seconds at ${Math.round(bpm)} BPM.` : `No note here is held longer than ${HELD_SECONDS} seconds.`}</span>
        </div>
      )}
      {morph && (
        <div className="pat-tools" data-testid="pat-morph">
          <span className="count">Morph</span>
          <select aria-label="Morph into" data-testid="morph-to" value={to?.id ?? ""} onChange={(e) => setMorphTo(e.target.value)} disabled={!morph.targets.length}>
            {morph.targets.length ? morph.targets.map((x) => <option key={x.id} value={x.id}>{x.label}</option>) : <option value="">nothing to morph into</option>}
          </select>
          <button data-testid="morph-apply" disabled={!to} onClick={() => morph.apply(to.pattern)}
            title="Replaces this section's pattern with one that starts as it is now and ends as the chosen pattern, changing a little each time it comes round. Places, notes and note lengths are all blended. The other sections keep their patterns">Morph across this section</button>
          <span className="hint">Starts as this pattern, ends as the other. Needs a section longer than the pattern.</span>
        </div>
      )}
    </>
  );
}

function Links({ song, id, onUnique }) {
  const n = linkCount(song, id);
  if (n < 2) return null;
  return <><span className="tag">Linked ×{n}</span><button onClick={onUnique}>Make unique</button></>;
}

/** Drum grid: pads by steps, plus grid, swing, fill and the groove library. */
export function DrumEditor({ song, sectionId, lane, onSong, onPreview, saved = [], onSave }) {
  const [slot, setSlot] = useState("main");
  const section = song.sections[sectionId];
  const ids = lanePatterns(section, lane.id);
  const active = slot === "fill" && ids.fill ? "fill" : "main";
  const id = ids[active], pattern = id ? song.patterns[id] : null;
  const grid = useRef(null);
  const bar = METERS[section.meter].barTicks, len = section.bars * bar;
  const fillStart = ids.fill ? len - bar : len;
  useStepCursor(grid, pattern, active === "fill" ? fillStart : 0, active === "fill" ? len : fillStart);
  const edit = (fn) => onSong(editPattern(song, id, fn).song);
  const steps = pattern ? stepCount(pattern) : 0, perBeat = pattern ? 480 / GRIDS[pattern.grid] : 4;
  const level = new Map((pattern?.hits || []).map((h) => [`${h.step}|${h.pad}`, h.lv]));

  return (
    <div className="card editor role-kit">
      <div className="editor-bar">
        <h3>{lane.name} · {pattern?.name ?? "no pattern"}</h3>
        {ids.fill && <Seg label="Pattern" value={active} options={[["main", "Groove"], ["fill", "Fill"]]} onPick={setSlot} />}
        {pattern && <Seg label="Grid" value={pattern.grid} options={["1/8", "1/16", "1/16t", "1/32"].map((g) => [g, GRID_LABEL[g]])} onPick={(g) => edit((p) => setGrid(p, g))} />}
        <span className="hint">Swing</span>
        <Seg label="Swing" value={lane.swing || "straight"} options={Object.keys(SWINGS).map((s) => [s, cap(s)])} onPick={(s) => onSong(setLane(song, lane.id, { swing: s }))} />
        {id && <Links song={song} id={id} onUnique={() => onSong(makeUnique(song, sectionId, lane.id, active))} />}
        {id && onSave && <button onClick={() => onSave(id)} title="Keep this pattern for other songs">Save to library</button>}
        <label className="check">
          <input type="checkbox" checked={!!ids.fill} disabled={!ids.main || section.bars < 2}
            onChange={(e) => { setSlot("main"); onSong(setFill(song, sectionId, lane.id, e.target.checked ? FACTORY_BY_ID.pt_fill1 : null)); }} />
          Fill on the last bar
        </label>
      </div>
      {pattern ? (
        <div className="grid-scroll">
          <div className="grid drum" ref={grid} style={{ gridTemplateColumns: `112px repeat(${steps}, minmax(20px, 1fr))` }} onContextMenu={(e) => e.preventDefault()}>
            <span />
            {headLabels(pattern).map((t, i) => <span key={i} data-head={i} className={`head${i % perBeat === 0 ? " beat" : ""}`}>{t}</span>)}
            {PAD_NAMES.map((name, r) => {
              const pad = r + 1, choke = (lane.choke || []).some((g) => g.includes(pad));
              return [
                <span key={`n${pad}`} className="rowname">{name}{choke && <small>choke</small>}</span>,
                ...Array.from({ length: steps }, (_, s) => {
                  const lv = level.get(`${s}|${pad}`);
                  return (
                    <button key={`${pad}-${s}`} className={`cell${Math.floor(s / perBeat) % 2 ? " alt" : ""}${lv ? ` lv-${lv}` : ""}`}
                      aria-label={`${name}, step ${s + 1}${lv ? `, ${{ n: "normal", a: "accent", g: "ghost" }[lv]}` : ""}`}
                      onClick={() => edit((p) => cycleHit(p, s, pad))}
                      onContextMenu={(e) => { e.preventDefault(); edit((p) => clearHit(p, s, pad)); }} />
                  );
                }),
              ];
            })}
          </div>
        </div>
      ) : <p className="hint">This lane has no pattern. Pick a groove below.</p>}
      {pattern && (
        <Variations edit={edit} linked={linkCount(song, id) > 1} kit sources={rhythmSources(song, section, lane.id)}
          morph={active === "main" ? { targets: morphTargets(song, sectionId, lane.id, saved), apply: (to) => onSong(morphLane(song, sectionId, lane.id, to)) } : null}>
          <button disabled={!ids.main || section.bars < 2} title="Writes a fill for the last bar from this groove: the groove's first half, then snare and toms building to the bar line"
            onClick={() => { onSong(generateFill(song, sectionId, lane.id, newSeed())); setSlot("fill"); }}>{ids.fill ? "New fill" : "Generate fill"}</button>
        </Variations>
      )}
      <p className="hint legend">Click a cell to cycle: off, <i className="sw lv-n" /> normal, <i className="sw lv-a" /> accent, <i className="sw lv-g" /> ghost. Right-click clears. Hats choke each other.</p>
      <Library song={song} lane={lane} slot={active} currentId={id} saved={saved}
        onPick={(e) => onSong(applyEntry(song, sectionId, lane, e, active))}
        onPreview={(e) => onPreview(e && { laneId: lane.id, slot: active, entry: e })} />
    </div>
  );
}

/** Step editor for bass and pad patterns: chord tones by steps. */
export function StepEditor({ song, sectionId, lane, onSong, onPreview, saved = [], onSave }) {
  const section = song.sections[sectionId];
  const id = lanePatterns(section, lane.id).main, stored = id ? song.patterns[id] : null;
  const [draft, setDraft] = useState(null); // pattern being stretched by a drag
  const drag = useRef(null), grid = useRef(null);
  const pattern = draft ?? stored;
  useStepCursor(grid, pattern, 0, section.bars * METERS[section.meter].barTicks);
  const edit = (fn) => onSong(editPattern(song, id, fn).song);
  const steps = pattern ? stepCount(pattern) : 0, perBeat = pattern ? 480 / GRIDS[pattern.grid] : 2;
  const notes = pattern ? notesOf(pattern) : [];
  const at = (s, tone) => notes.find((n) => n.tone === tone && n.step <= s && s < n.step + n.len);

  const down = (e, s, tone) => {
    if (e.button !== 0) return;
    if (at(s, tone)) return edit((p) => toggleNote(p, s, tone));
    const vel = e.shiftKey ? 112 : e.altKey ? 64 : 88;
    const base = toggleNote(stored, s, tone, vel);
    drag.current = { s, tone, base };
    setDraft(base);
    const up = () => {
      removeEventListener("pointerup", up);
      const d = drag.current;
      drag.current = null;
      setDraft((cur) => { if (cur && d) queueMicrotask(() => edit(() => cur)); return null; });
    };
    addEventListener("pointerup", up);
  };
  const enter = (s, tone) => {
    const d = drag.current;
    if (d && tone === d.tone && s >= d.s) setDraft(setNoteLen(d.base, d.s, d.tone, s - d.s + 1));
  };

  return (
    <div className={`card editor role-${lane.role}`}>
      <div className="editor-bar">
        <h3>{lane.name} · {pattern?.name ?? "no pattern"}</h3>
        {pattern && <>
          <Seg label="Grid" value={pattern.grid} options={["1/4", "1/8", "1/16"].map((g) => [g, g])} onPick={(g) => edit((p) => setGrid(p, g))} />
          <span className="hint">Length</span>
          <Seg label="Length" value={pattern.bars} options={[[1, "1 bar"], [2, "2 bars"]]} onPick={(b) => edit((p) => setPatternBars(p, b))} />
          <Links song={song} id={id} onUnique={() => onSong(makeUnique(song, sectionId, lane.id))} />
          {onSave && <button onClick={() => onSave(id)} title="Keep this pattern for other songs">Save to library</button>}
        </>}
      </div>
      {pattern ? (
        <div className="grid-scroll">
          <div className="grid tones" ref={grid} style={{ gridTemplateColumns: `112px repeat(${steps}, minmax(20px, 1fr))` }} onContextMenu={(e) => e.preventDefault()}>
            <span />
            {headLabels(pattern).map((t, i) => <span key={i} data-head={i} className={`head${i % perBeat === 0 ? " beat" : ""}`}>{t}</span>)}
            {TONE_ROWS.map((tone) => [
              <span key={`n${tone}`} className="rowname">Tone {tone}{tone === 1 && <small>lowest</small>}</span>,
              ...Array.from({ length: steps }, (_, s) => {
                const n = at(s, tone), start = n && n.step === s;
                return (
                  <button key={`${tone}-${s}`}
                    className={`cell${Math.floor(s / perBeat) % 2 ? " alt" : ""}${n ? (start ? " on" : " held") : ""}${n && s === n.step + n.len - 1 ? " end" : ""}`}
                    style={n ? { "--v": 0.45 + (n.vel / 127) * 0.55 } : undefined}
                    aria-label={`Tone ${tone}, step ${s + 1}${n ? ", note" : ""}`}
                    onPointerDown={(e) => down(e, s, tone)}
                    onPointerEnter={() => enter(s, tone)}
                    onContextMenu={(e) => { e.preventDefault(); if (n) edit((p) => toggleNote(p, s, tone)); }}>
                    {start && n.oct ? (n.oct > 0 ? "↑" : "↓") : ""}
                  </button>
                );
              }),
            ])}
          </div>
        </div>
      ) : <p className="hint">This lane has no pattern. Pick one below.</p>}
      {pattern && <Variations edit={edit} linked={linkCount(song, id) > 1} sources={rhythmSources(song, section, lane.id)}
        pattern={stored} bpm={sectionKey(song, section).bpm}
        morph={{ targets: morphTargets(song, sectionId, lane.id, saved), apply: (to) => onSong(morphLane(song, sectionId, lane.id, to)) }} />}
      <p className="hint legend">Rows are chord tones counted up from the bottom of the voicing; rows past the top of the chord wrap up an octave. Click to add a note and drag right to hold it. Click a note to remove it. ⇧ click is louder, ⌥ click is softer. ↑ marks a note played an octave up.{lane.mono?.on ? ` This lane is mono (${lane.mono.priority} note wins), so notes stacked on the same step are filtered at playback.` : ""}</p>
      <Library song={song} lane={lane} slot="main" currentId={id} saved={saved}
        onPick={(e) => onSong(applyEntry(song, sectionId, lane, e))}
        onPreview={(e) => onPreview(e && { laneId: lane.id, slot: "main", entry: e })} />
    </div>
  );
}
