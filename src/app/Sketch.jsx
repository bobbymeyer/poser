// The whole song on one screen: sections across, parts down. A section opens to show its chords;
// each cell sets how much a part plays there and how hard. Nothing here edits a note: the
// "another" buttons swap whole parts, and the detail is left for the DAW.

import { useRef, useState } from "react";
import { METERS, DEGREES, BORROWED, resolveChord, resolveChords, keyed } from "../core/index.js";
import { setBars } from "../editor/patternOps.js";
import { textureGrid } from "../editor/textureOps.js";
import { setTranspose, setSectionTempo } from "../editor/keyOps.js";
import { asSection, follows, retile, setProgression, setOwnChords, followSong, adoptProgression } from "../editor/progressionOps.js";
import { setChord, setOptions, removeAt, append, moveBoundary, visibleCount, defaultLength, sectionLength, BEAT } from "../editor/chordOps.js";
import { rerollChords, rerollProgression } from "../editor/generate.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pretty = (id) => id.replace("b", "♭").replace("#", "♯");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const newSeed = () => Math.floor(Math.random() * 2 ** 32);
const PARTS = ["Intro", "Verse", "Chorus", "Bridge", "Outro"];

const withStored = (song, sid, patch) => ({ ...song, updated_at: new Date().toISOString(), sections: { ...song.sections, [sid]: { ...song.sections[sid], ...patch } } });

/** Drag section heads along the row to reorder them. */
function useReorder(onMove) {
  const row = useRef(null);
  const [drop, setDrop] = useState(null);
  const start = (e, index) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    let dragging = false, at = null;
    const move = (ev) => {
      if (!dragging && Math.abs(ev.clientX - x0) < 6) return;
      dragging = true;
      const cards = [...row.current.querySelectorAll("[data-card]")];
      at = cards.filter((c) => { const r = c.getBoundingClientRect(); return r.left + r.width / 2 < ev.clientX; }).length;
      setDrop(at);
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      setDrop(null);
      if (!dragging || at === null) return;
      const to = at > index ? at - 1 : at;
      if (to !== index) onMove(index, to);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };
  const dropClass = (i, n) => (drop === i ? " drop-before" : drop === n && i === n - 1 ? " drop-after" : "");
  return { row, start, dropClass };
}

/** The dropdown under a chord: which chord it is, whether it has a seventh, and how long it lasts. */
function ChordMenu({ chords, index, len, context, bar, onChords, onClose }) {
  const stored = chords[index], rest = stored.chord === "rest";
  const now = rest ? null : resolveChord(stored, context);
  const half = bar % (2 * BEAT) === 0 ? bar / 2 : BEAT;
  const resize = (by) => onChords(moveBoundary(chords, len, index, stored.start + stored.len + by).chords);
  const pick = (id) => onChords(setChord(chords, index, id));
  return (
    <div className="chord-menu" data-testid="chord-menu" role="group" aria-label="Change this chord">
      <div className="chord-picks">
        {DEGREES.map((id) => {
          const c = resolveChord({ chord: id }, context);
          return <button key={id} data-testid="chord-pick" className={stored.chord === id ? "on" : ""} onClick={() => pick(id)}><b>{c.numeral}</b><span>{c.name}</span></button>;
        })}
      </div>
      <div className="chord-picks borrowed">
        <span className="hint">From outside the key</span>
        {BORROWED.map((id) => {
          const c = resolveChord({ chord: id }, context);
          return <button key={id} className={stored.chord === id ? "on" : ""} onClick={() => pick(id)} title={c.name}><b>{c.numeral}</b></button>;
        })}
        <button className={rest ? "on" : ""} onClick={() => pick("rest")}>Rest</button>
      </div>
      <div className="chord-foot">
        <div className="seg small">
          {[[5, "Plain"], [7, "7th"], [9, "9th"]].map(([v, text]) => (
            <button key={v} className={(now?.ext ?? 5) === v ? "on" : ""} disabled={rest || (now && v > now.maxExt)} onClick={() => onChords(setOptions(chords, index, { ext: v === 5 ? 0 : v }))}>{text}</button>
          ))}
        </div>
        <span className="stepper">
          <button aria-label="Shorter" disabled={stored.len <= half} onClick={() => resize(-half)}>−</button>
          <span className="mono" data-testid="chord-len">{+(stored.len / bar).toFixed(2)} {stored.len === bar ? "bar" : "bars"}</span>
          <button aria-label="Longer" disabled={(chords[index + 1] ? chords[index + 1].len <= half : stored.start + stored.len >= len)} onClick={() => resize(half)}>+</button>
        </span>
        <span className="spacer" />
        <button data-testid="chord-remove" onClick={() => { onChords(removeAt(chords, index)); onClose(); }}>Remove</button>
        <button onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

/** A row of chord blocks; clicking one opens the menu that changes it. `stored` is a section, or the song's progression standing in as one. */
function ChordStrip({ song, stored, onChords, testid }) {
  const sec = keyed(song, stored), len = sectionLength(stored), bar = METERS[stored.meter].barTicks;
  const context = { tonic: sec.tonic, mode: sec.mode, minorDominant: !!song.settings.minor_dominant };
  const blocks = resolveChords(song, stored).filter((b) => b.start < len);
  const shown = stored.chords.slice(0, visibleCount(stored.chords, len));
  const [menu, setMenu] = useState(null);
  const at = menu !== null && menu < shown.length ? menu : null;
  const full = shown.length > 0 && shown.at(-1).start + shown.at(-1).len >= len;
  return (
    <div className="oh-chords" data-testid={testid}>
      <div className="chord-strip">
        {blocks.map((b, i) => (
          <button key={i} data-testid="c-chord" style={{ flex: `${b.end - b.start} 1 0` }}
            className={`cblock${at === i ? " on" : ""}${b.chord ? "" : " rest"}`} aria-expanded={at === i}
            onClick={() => setMenu(at === i ? null : i)}>
            <b>{b.chord ? b.chord.numeral : "–"}</b><span>{b.chord ? b.chord.name : "rest"}</span>
          </button>
        ))}
        {!full && <button className="cblock add" data-testid="c-chord-add" style={{ flex: `${Math.max(bar, len - (shown.at(-1) ? shown.at(-1).start + shown.at(-1).len : 0))} 1 0` }}
          onClick={() => { onChords(append(stored.chords, len, "I", defaultLength(stored))); setMenu(shown.length); }}>+ chord</button>}
      </div>
      {at !== null && <ChordMenu chords={stored.chords} index={at} len={len} context={context} bar={bar} onChords={onChords} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** The song's own chords, above the grid. Sections follow them unless they have their own. */
function SongChords({ song, cur, ops }) {
  const prog = song.progression;
  if (!prog) return (
    <div className="song-chords empty" data-testid="song-chords">
      <b>Song chords</b>
      <button data-testid="prog-adopt" onClick={() => ops.apply((s) => adoptProgression(s, cur.sectionId))}
        title="Sections with these chords will follow the song from now on; the others keep their own">Use {cur.name}'s chords for the song</button>
    </div>
  );
  const n = Object.keys(song.sections).filter((sid) => follows(song, sid)).length;
  return (
    <div className="song-chords" data-testid="song-chords">
      <div className="sc-side">
        <b>Song chords</b>
        <span className="hint" data-testid="prog-followers">{n ? `${plural(n, "section")} ${n === 1 ? "follows" : "follow"} these` : "No section follows these"}</span>
      </div>
      <div className="sc-main">
        <ChordStrip key="song" song={song} stored={asSection(prog)} testid="prog-chords" onChords={(chords) => ops.apply((s) => setProgression(s, { chords }))} />
        <div className="oh-row small">
          <button data-testid="prog-again" onClick={() => ops.apply((s) => rerollProgression(s, newSeed()))}
            title="Different chords for the song. Sections that follow them get a melody rewritten to fit">↻ Other chords</button>
          <span className="stepper" title="How long the progression is before it comes round again">
            <button aria-label="Shorter progression" disabled={prog.bars <= 1} onClick={() => ops.apply((s) => setProgression(s, { bars: prog.bars - 1 }))}>−</button>
            <span className="mono" data-testid="prog-bars">{plural(prog.bars, "bar")}</span>
            <button aria-label="Longer progression" disabled={prog.bars >= 16} onClick={() => ops.apply((s) => setProgression(s, { bars: prog.bars + 1 }))}>+</button>
          </span>
        </div>
      </div>
    </div>
  );
}

/** The open section head: its chords, its length, key and tempo, and what can be done with it. */
function OpenHead({ song, info, index, ops, count }) {
  const sid = info.sectionId, stored = song.sections[sid], sec = keyed(song, stored);
  const t = stored.transpose || 0, by = stored.tempo?.unit === "bpm" ? stored.tempo.by : Math.round(sec.bpm - song.bpm);
  const following = follows(song, sid);
  return (
    <div className="open-head" data-testid="open-head" onPointerDown={(e) => e.stopPropagation()}>
      <ChordStrip key={sid} song={song} stored={stored} testid="c-chords" onChords={(chords) => ops.apply((s) => setOwnChords(s, sid, chords))} />
      <div className="oh-row small">
        <button data-testid="chords-again" onClick={() => ops.apply((s) => rerollChords(s, sid, newSeed()))}
          title="Different chords for this section alone, with a melody rewritten to fit them">↻ Other chords</button>
        {song.progression && !following && <button data-testid="follow-song" onClick={() => ops.apply((s) => followSong(s, sid))}
          title="Drop this section's own chords and follow the song's again">Use song chords</button>}
        <span className="stepper" title="How long the section is">
          <button aria-label="Fewer bars" disabled={stored.bars <= 1} onClick={() => ops.apply((s) => retile(setBars(s, sid, stored.bars - 1)))}>−</button>
          <span className="mono" data-testid="c-bars">{plural(stored.bars, "bar")}</span>
          <button aria-label="More bars" disabled={stored.bars >= 64} onClick={() => ops.apply((s) => retile(setBars(s, sid, stored.bars + 1)))}>+</button>
        </span>
        <span className="stepper" title="Move this section up or down from the song's key, in semitones">
          <button aria-label="Section down a semitone" disabled={t <= -11} onClick={() => ops.apply((s) => setTranspose(s, sid, t - 1))}>−</button>
          <span className={`mono${t ? " amber" : ""}`} data-testid="c-key">{pretty(sec.tonic)} {cap(sec.mode)}{t ? ` (${t > 0 ? "+" : ""}${t})` : ""}</span>
          <button aria-label="Section up a semitone" disabled={t >= 11} onClick={() => ops.apply((s) => setTranspose(s, sid, t + 1))}>+</button>
        </span>
        <span className="stepper" title="Make this section faster or slower than the song, in BPM">
          <button aria-label="Section slower" disabled={sec.bpm <= 20 || by <= -90} onClick={() => ops.apply((s) => setSectionTempo(s, sid, by - 2))}>−</button>
          <span className={`mono${by ? " amber" : ""}`} data-testid="c-bpm">{Math.round(sec.bpm)} bpm{by ? ` (${by > 0 ? "+" : ""}${by})` : ""}</span>
          <button aria-label="Section faster" disabled={sec.bpm >= 300} onClick={() => ops.apply((s) => setSectionTempo(s, sid, by + 2))}>+</button>
        </span>
        <span className="spacer" />
        <button onClick={ops.duplicate} title="Play this section again straight after">Repeat</button>
        <button aria-label="Move earlier" disabled={index === 0} onClick={() => ops.move(index, index - 1)}>◀</button>
        <button aria-label="Move later" disabled={index === count - 1} onClick={() => ops.move(index, index + 1)}>▶</button>
        <button disabled={count < 2} onClick={ops.remove}>Delete</button>
      </div>
      {song.progression && <span className="hint" data-testid="c-follow">{following
        ? "Follows the song's chords. Change one here and this section goes its own way."
        : "Has chords of its own."}</span>}
      {info.count > 1 && <span className="hint">This section plays {info.count} times. Its chords are shared; how much and how hard each part plays is set each time.</span>}
    </div>
  );
}

const LOUD = [null, "loud", "soft"];

/** The song as a grid: section heads across the top, a row per part beneath. */
export function Sketch({ song, infos, active, playing, ops }) {
  const { row, start, dropClass } = useReorder(ops.move);
  const [open, setOpen] = useState(false);
  const rows = textureGrid(song);
  const cur = infos[active];
  const columns = `176px ${infos.map((x, i) => (open && i === active ? "minmax(560px, 6fr)" : `minmax(${Math.min(170, 104 + x.bars * 3)}px, ${Math.max(4, x.bars)}fr)`)).join(" ")}`;
  const colClass = (i) => `${i === active ? " active" : infos[i].sectionId === cur.sectionId ? " linked" : ""}${open && i === active ? " open" : ""}`;
  const toggle = (i) => { if (i === active) setOpen((o) => !o); else { ops.select(i); setOpen(true); } };
  const head = (e, i) => {
    if (e.target.closest(".open-head")) return;
    toggle(i);
    start(e, i);
  };
  return (
    <div className="compose" data-testid="sketch">
      <SongChords song={song} cur={cur} ops={ops} />
      <div className="cgrid-scroll">
        <div className="cgrid" style={{ gridTemplateColumns: columns }} ref={row}>
          <div className="crow-label corner">
            <select aria-label="Add a section" data-testid="c-add" value="" onChange={(e) => { if (e.target.value) ops.add(e.target.value); }}
              title="Adds a section after the selected one, with chords and a melody of its own">
              <option value="">+ Section…</option>
              {PARTS.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </div>
          {infos.map((x, i) => {
            const stored = song.sections[x.sectionId], isOpen = open && i === active;
            const chords = resolveChords(song, stored).filter((c) => c.chord && c.start < sectionLength(stored)).map((c) => c.chord.numeral);
            return (
              <div key={x.id} data-card data-testid="chead"
                className={`chead${colClass(i)}${i === playing ? " playing" : ""}${dropClass(i, infos.length)}`}
                onPointerDown={(e) => head(e, i)}>
                <div className="chead-title">
                  {isOpen
                    ? <input className="name" aria-label="Section name" value={stored.name} onPointerDown={(e) => e.stopPropagation()}
                        onChange={(e) => ops.apply((s) => withStored(s, x.sectionId, { name: e.target.value }), `name:${x.sectionId}`)} />
                    : <span className="aname">{x.name}</span>}
                  <button className="twist" data-testid="chead-toggle" aria-expanded={isOpen} aria-label={`${isOpen ? "Close" : "Open"} ${x.name}`}
                    onPointerDown={(e) => e.stopPropagation()} onClick={() => toggle(i)}>{isOpen ? "▾" : "▸"}</button>
                </div>
                {isOpen
                  ? <OpenHead song={song} info={x} index={i} ops={ops} count={infos.length} />
                  : <>
                    <div className="chead-meta">
                      <span className="hint">{plural(x.bars, "bar")}</span>
                      {x.keyChanged && <span className="kchip amber">{pretty(x.tonic)} {cap(x.mode)}</span>}
                      {stored.tempo && <span className="kchip amber">{Math.round(keyed(song, stored).bpm)} bpm</span>}
                      {song.progression && stored.own_chords && <span className="kchip" title="This section has chords of its own">own</span>}
                    </div>
                    <div className="chead-chords mono">{chords.length ? chords.join(" ") : "no chords"}</div>
                  </>}
              </div>
            );
          })}

          <div className="crow-label" title="How loud the whole section is">Loudness</div>
          {song.arrangement.map((inst, i) => (
            <div key={inst.id} className={`ccell plain${colClass(i)}`}>
              <button data-testid="loud-cell" className={`int-cell wide in-${inst.dynamics ?? "normal"}`}
                aria-label={`${infos[i].name} is ${inst.dynamics ?? "normal"}. Click to change`} title="Click to step: normal, loud, soft"
                onClick={() => ops.dynamics(i, LOUD[(LOUD.indexOf(inst.dynamics ?? null) + 1) % LOUD.length])}>{inst.dynamics ?? "normal"}</button>
            </div>
          ))}

          {rows.map(({ lane, cells }) => [
            <div key={lane.id} className={`crow-label lane role-${lane.role}${lane.mute ? " muted" : ""}`} data-testid={`c-lane-${lane.id}`}>
              <i /><span className="lname">{lane.name}</span>
              <button className="mini" aria-pressed={!!lane.mute} aria-label={`Mute ${lane.name}`} title="Mute. A muted part is left out of the MIDI file too" onClick={() => ops.mute(lane.id)}>M</button>
              <button className="mini" data-testid={`again-${lane.id}`} aria-label={`Another ${lane.name} part`}
                title={lane.role === "lead" ? "Another melody, in every section" : `Another ${lane.name.toLowerCase()} part, in every section it plays`} onClick={() => ops.rerollLane(lane.id)}>↻</button>
            </div>,
            ...cells.map((c, i) => (
              <div key={`${lane.id}:${infos[i].id}`} className={`ccell${colClass(i)}`}>
                <button data-testid="tex-cell" className={`tex-cell lv-${c.level} in-${c.intensity ?? "normal"} role-${lane.role}`}
                  aria-label={`${lane.name} in ${infos[i].name}: ${c.level}. Click to change how much it plays`}
                  title={`Plays: ${c.level}. Click to step: silent, sparse, medium, full`}
                  onClick={() => ops.cell(i, lane.id)}><i /></button>
                <button data-testid="int-cell" className={`int-cell in-${c.intensity ?? "normal"}`}
                  aria-label={`${lane.name} in ${infos[i].name}: ${c.intensity ?? "normal"} intensity. Click to change`}
                  title="How hard it plays. Click to step: normal, loud, soft"
                  onClick={() => ops.intensity(i, lane.id)}>{c.intensity ?? "·"}</button>
              </div>
            )),
          ])}
        </div>
      </div>
      <div className="arr-head generators">
        <button data-testid="shape-again" onClick={ops.rerollShape} title="A different build across the song: who plays how much, and how loud, in each section">↻ Another build</button>
        <button data-testid="shape-reset" onClick={ops.resetShape} title="The usual build: a quiet intro, verses that hold back, loud choruses, a soft bridge">Usual build</button>
        <span className="hint">Click a section to change its chords. In each cell, the bar is how much the part plays and the tag is how hard. ↻ swaps a whole part for another.</span>
      </div>
    </div>
  );
}
