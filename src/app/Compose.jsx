// The composition view: the whole song as a grid. Sections run across, lanes run down.
// A section head opens to show its chords and settings; each lane's cell sets how much of the
// lane plays there and how hard. Notes are edited one level down, in the section view.

import { useRef, useState } from "react";
import { TONICS, MODES, METERS, DEGREES, BORROWED, resolveChord, resolveChords, keyed } from "../core/index.js";
import { FACTORY_PROGRESSIONS } from "../factory/patterns.js";
import { SECTION_TEMPLATES, bakeName } from "../editor/arrangeOps.js";
import { SONG_FORMS, tileProgression } from "../editor/libraryOps.js";
import { lanePatterns, setBars } from "../editor/patternOps.js";
import { textureGrid, hasTexture, DENSITY_MAX } from "../editor/textureOps.js";
import { setSongKey, setTranspose, setSectionTempo } from "../editor/keyOps.js";
import { setChord, setOptions, removeAt, append, moveBoundary, visibleCount, defaultLength, sectionLength, BEAT } from "../editor/chordOps.js";
import { chordSequence, chordTable, nextChords } from "../editor/suggestOps.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pretty = (id) => id.replace("b", "♭").replace("#", "♯");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
const INTENSITY_LABEL = { soft: "soft", loud: "loud" };
const TABLE = chordTable(FACTORY_PROGRESSIONS.map((p) => chordSequence(p.chords)));

const withStored = (song, sid, patch) => ({ ...song, updated_at: new Date().toISOString(), sections: { ...song.sections, [sid]: { ...song.sections[sid], ...patch } } });

/** Drag section heads along the row. Plain drag moves; Alt-drag copies a linked instance to the drop point. */
function useReorder({ onMove, onCopy }) {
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
    const up = (ev) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      setDrop(null);
      if (!dragging || at === null) return;
      if (ev.altKey) return onCopy(index, at);
      const to = at > index ? at - 1 : at;
      if (to !== index) onMove(index, to);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };
  const dropClass = (i, n) => (drop === i ? " drop-before" : drop === n && i === n - 1 ? " drop-after" : "");
  return { row, start, dropClass, dragged: () => drop !== null };
}

/** The dropdown under a chord: which chord it is, its colour, its length. */
function ChordMenu({ chords, index, len, context, bar, onChords, onClose }) {
  const stored = chords[index], rest = stored.chord === "rest";
  const now = rest ? null : resolveChord(stored, context);
  const half = bar % (2 * BEAT) === 0 ? bar / 2 : BEAT;
  const resize = (by) => onChords(moveBoundary(chords, len, index, stored.start + stored.len + by).chords);
  const opt = (patch) => onChords(setOptions(chords, index, patch));
  const pick = (id) => onChords(setChord(chords, index, id));
  const seg = (label, value, options, onPick, disabled) => (
    <div className="choice">
      <span className="choice-label">{label}</span>
      <div className="seg small">
        {options.map(([v, text]) => <button key={v} className={v === value ? "on" : ""} disabled={rest || disabled?.(v)} onClick={() => onPick(v)}>{text}</button>)}
      </div>
    </div>
  );
  return (
    <div className="chord-menu" data-testid="chord-menu" role="group" aria-label="Change this chord">
      <div className="chord-picks">
        {DEGREES.map((id) => {
          const c = resolveChord({ chord: id }, context);
          return <button key={id} data-testid="chord-pick" className={stored.chord === id ? "on" : ""} onClick={() => pick(id)}><b>{c.numeral}</b><span>{c.name}</span></button>;
        })}
      </div>
      <div className="chord-picks borrowed">
        <span className="hint">Borrowed</span>
        {BORROWED.map((id) => {
          const c = resolveChord({ chord: id }, context);
          return <button key={id} className={stored.chord === id ? "on" : ""} onClick={() => pick(id)} title={c.name}><b>{c.numeral}</b></button>;
        })}
        <button className={rest ? "on" : ""} onClick={() => pick("rest")}>Rest</button>
      </div>
      <div className="chord-opts">
        {seg("Extension", now?.ext ?? 5, [[5, "Triad"], [7, "7"], [9, "9"]], (v) => opt({ ext: v === 5 ? 0 : v }), (v) => now && v > now.maxExt)}
        {seg("Sus", stored.sus || "", [["", "None"], ["sus2", "sus2"], ["sus4", "sus4"]], (v) => opt({ sus: v }))}
        {seg("Inversion", stored.inv || 0, [[0, "Root"], [1, "1st"], [2, "2nd"]], (v) => opt({ inv: v }))}
        {seg("Quality", stored.quality || "", [["", "From mode"], ["maj", "Major"], ["min", "Minor"]], (v) => opt({ quality: v }))}
      </div>
      <div className="chord-foot">
        <span className="choice-label">Length</span>
        <span className="stepper">
          <button aria-label="Shorter" disabled={stored.len <= half} onClick={() => resize(-half)}>−</button>
          <span className="mono" data-testid="chord-len">{+(stored.len / bar).toFixed(2)} {stored.len === bar ? "bar" : "bars"}</span>
          <button aria-label="Longer" disabled={(chords[index + 1] ? chords[index + 1].len <= half : stored.start + stored.len >= len)} onClick={() => resize(half)}>+</button>
        </span>
        {now && <span className="mono hint">{now.toneNames.join(" ")}</span>}
        <span className="spacer" />
        <button data-testid="chord-remove" onClick={() => { onChords(removeAt(chords, index)); onClose(); }}>Remove</button>
        <button onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

/** The open section head: its settings, its chords, and what can be done with it. */
function OpenHead({ song, info, index, ops, onOpen, progressions, count }) {
  const sid = info.sectionId, stored = song.sections[sid], sec = keyed(song, stored);
  const len = sectionLength(stored), bar = METERS[stored.meter].barTicks;
  const context = { tonic: sec.tonic, mode: sec.mode, minorDominant: !!song.settings.minor_dominant };
  const blocks = resolveChords(song, stored).filter((b) => b.start < len);
  const shown = stored.chords.slice(0, visibleCount(stored.chords, len));
  const [menu, setMenu] = useState(null);
  const at = menu !== null && menu < shown.length ? menu : null;
  const [unit, setUnit] = useState("bpm");
  const apply = (fn, group) => ops.apply(fn, group);
  const setChords = (chords) => apply((s) => withStored(s, sid, { chords }));
  const full = shown.length > 0 && shown.at(-1).start + shown.at(-1).len >= len;
  const add = () => {
    const id = nextChords(TABLE, chordSequence(shown), 1)[0] ?? "I";
    setChords(append(stored.chords, len, id, defaultLength(stored)));
    setMenu(shown.length);
  };
  const t = stored.transpose || 0;
  return (
    <div className="open-head" data-testid="open-head" onPointerDown={(e) => e.stopPropagation()}>
      <div className="oh-row">
        {info.count > 1 && <span className="affects" title="This section plays more than once. Its chords, bars, key and patterns are shared; density and intensity are set for each time it plays">×{info.count} · shared</span>}
        <label className="field"><small>Bars</small>
          <span className="stepper">
            <button aria-label="Fewer bars" disabled={stored.bars <= 1} onClick={() => apply((s) => setBars(s, sid, stored.bars - 1))}>−</button>
            <span className="mono" data-testid="c-bars">{stored.bars}</span>
            <button aria-label="More bars" disabled={stored.bars >= 64} onClick={() => apply((s) => setBars(s, sid, stored.bars + 1))}>+</button>
          </span>
        </label>
        <div className="field" title="How many semitones this section sits above or below the song's key"><small>Key</small>
          <span className="stepper">
            <button aria-label="Section down a semitone" disabled={t <= -11} onClick={() => apply((s) => setTranspose(s, sid, t - 1))}>−</button>
            <span className={`mono${t || stored.mode ? " amber" : ""}`} data-testid="c-key">{pretty(sec.tonic)} {cap(sec.mode)}{t ? ` (${t > 0 ? "+" : ""}${t})` : ""}</span>
            <button aria-label="Section up a semitone" disabled={t >= 11} onClick={() => apply((s) => setTranspose(s, sid, t + 1))}>+</button>
          </span>
        </div>
        <div className="field" title="How this section's tempo differs from the song's, in BPM or percent"><small>Tempo</small>
          <span>
            <input type="number" aria-label="Section tempo change" step="1" min="-90" max="300" value={stored.tempo?.by ?? 0}
              onChange={(e) => { const v = e.target.valueAsNumber; if (Number.isFinite(v)) apply((s) => setSectionTempo(s, sid, v, stored.tempo?.unit ?? unit), `tempo:${sid}`); }} />
            <select aria-label="Section tempo unit" value={stored.tempo?.unit ?? unit}
              onChange={(e) => { setUnit(e.target.value); if (stored.tempo) apply((s) => setSectionTempo(s, sid, stored.tempo.by, e.target.value)); }}>
              <option value="bpm">BPM</option><option value="percent">%</option>
            </select>
            <span className={`mono${stored.tempo ? " amber" : ""}`}> = {sec.bpm}</span>
          </span>
        </div>
      </div>

      <div className="oh-chords" data-testid="c-chords">
        <div className="chord-strip">
          {blocks.map((b, i) => (
            <button key={i} data-testid="c-chord" style={{ flex: `${b.end - b.start} 1 0` }}
              className={`cblock${at === i ? " on" : ""}${b.chord ? "" : " rest"}`} aria-expanded={at === i}
              onClick={() => setMenu(at === i ? null : i)}>
              <b>{b.chord ? b.chord.numeral : "–"}</b><span>{b.chord ? b.chord.name : "rest"}</span>
            </button>
          ))}
          {!full && <button className="cblock add" data-testid="c-chord-add" style={{ flex: `${Math.max(bar, len - (shown.at(-1) ? shown.at(-1).start + shown.at(-1).len : 0))} 1 0` }} onClick={add}
            title="Adds the chord that most often comes next. Change it in the dropdown">+ chord</button>}
        </div>
        {at !== null && <ChordMenu chords={stored.chords} index={at} len={len} context={context} bar={bar} onChords={setChords} onClose={() => setMenu(null)} />}
        <div className="oh-row small">
          <select aria-label="Use a progression" data-testid="c-progression" value="" title="Replaces this section's chords with a progression, repeated to fill the section"
            onChange={(e) => { const p = progressions.find((x) => x.id === e.target.value); if (p) { setChords(tileProgression(p, stored)); setMenu(null); } }}>
            <option value="">Use a progression…</option>
            {progressions.map((p) => <option key={p.id} value={p.id}>{p.name}{p.tag ? ` · ${p.tag}` : ""}</option>)}
          </select>
          <span className="hint">{shown.length ? "Click a chord to change it." : "No chords yet: add one, or pick a progression."}</span>
        </div>
      </div>

      <div className="oh-row small">
        <button className="primary" data-testid="c-open" onClick={() => onOpen(index)} title="Patterns, melodies and sounds for this section">Open patterns →</button>
        <button onClick={ops.duplicate} title="Play this section again straight after: a linked copy that shares its chords and patterns">Duplicate</button>
        {info.count > 1 && <button onClick={ops.bake} title="Copy this section into a new one, for this time only">Make separate → {bakeName(song, sid)}</button>}
        <button aria-label="Move earlier" disabled={index === 0} onClick={() => ops.move(index, index - 1)}>◀</button>
        <button aria-label="Move later" disabled={index === count - 1} onClick={() => ops.move(index, index + 1)}>▶</button>
        <button data-testid="variants-make" onClick={ops.variants}
          title="Puts up to four trial copies of this section after it, each with one thing changed and named for it. Play through them, then keep the one you like. Press again for a different set">Make four variants</button>
        {info.variantOf && <button data-testid="variants-keep" onClick={ops.keepVariant} title="This variant takes the original section's place everywhere it plays, and the other variants are removed">Keep this variant</button>}
        {info.variants > 0 && <button data-testid="variants-drop" onClick={ops.dropVariants} title="Removes every trial variant of this section">Discard {info.variants === 1 ? "the variant" : `${info.variants} variants`}</button>}
        <span className="spacer" />
        <button disabled={count < 2} onClick={ops.remove}>Delete</button>
      </div>
    </div>
  );
}

/** The song as a grid: section heads across the top, a row per lane beneath. */
export function Compose({ song, resolved, infos, active, playing, ops, onOpen, library = [], formLibrary = [], progressions = [] }) {
  const { row, start, dropClass } = useReorder({ onMove: ops.move, onCopy: ops.copy });
  const [open, setOpen] = useState(true);
  const [chance, setChance] = useState(50);
  const rows = textureGrid(song), used = hasTexture(song);
  const bars = infos.reduce((n, x) => n + x.bars, 0);
  const cur = infos[active];
  const allProgressions = [...FACTORY_PROGRESSIONS, ...progressions];
  const pick = (value) => {
    if (!value) return;
    const entry = library.find((e) => e.id === value);
    if (entry) ops.addEntry(entry); else ops.add(SECTION_TEMPLATES.find((t) => t.name === value));
  };
  const mine = library.filter((e) => e.tag === "your library"), factory = library.filter((e) => e.tag !== "your library");
  const columns = `132px ${infos.map((x, i) => (open && i === active ? "minmax(600px, 6fr)" : `minmax(${Math.min(150, 84 + x.bars * 3)}px, ${Math.max(4, x.bars)}fr)`)).join(" ")}`;
  const colClass = (i) => `${i === active ? " active" : infos[i].sectionId === cur.sectionId ? " linked" : ""}${open && i === active ? " open" : ""}`;
  const toggle = (i) => { if (i === active) setOpen((o) => !o); else { ops.select(i); setOpen(true); } };
  const head = (e, i) => {
    if (e.target.closest(".open-head")) return;
    toggle(i);
    start(e, i);
  };
  return (
    <div className="compose" data-testid="compose">
      <div className="arr-head">
        <h2>Song</h2>
        <div className="field" title="The whole song's tempo and key. Every section follows them">
          <small>Tempo and key</small>
          <span>
            <input type="number" aria-label="Song BPM" min="40" max="240" value={song.bpm}
              onChange={(e) => { const v = e.target.valueAsNumber; if (v >= 40 && v <= 240) ops.apply((s) => setSongKey(s, { bpm: v }), "song-bpm"); }} />
            <span className="mono"> BPM · </span>
            <select aria-label="Song tonic" value={song.tonic} onChange={(e) => ops.apply((s) => setSongKey(s, { tonic: e.target.value }))}>
              {Object.keys(TONICS).map((t) => <option key={t} value={t}>{pretty(t)}</option>)}
            </select>
            <select aria-label="Song mode" value={song.mode} onChange={(e) => ops.apply((s) => setSongKey(s, { mode: e.target.value }))}>
              {Object.keys(MODES).map((m) => <option key={m} value={m}>{cap(m)}</option>)}
            </select>
          </span>
        </div>
        <span className="mono hint">{plural(infos.length, "section")} · {plural(bars, "bar")} · {clock(resolved.totalSec)}</span>
        <div className="arr-tools">
          <select aria-label="Add section" data-testid="c-add" value="" onChange={(e) => pick(e.target.value)}>
            <option value="">Add section…</option>
            <optgroup label="Empty, in this key">
              {SECTION_TEMPLATES.map((t) => <option key={t.name} value={t.name}>{t.name} · {plural(t.bars, "bar")}</option>)}
            </optgroup>
            <optgroup label="Ready-made">
              {factory.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.tag}</option>)}
            </optgroup>
            {mine.length > 0 && <optgroup label="Your library">{mine.map((e) => <option key={e.id} value={e.id}>{e.name} · {plural(e.section.bars, "bar")}</option>)}</optgroup>}
          </select>
          <select aria-label="Song form" value="" data-testid="song-form"
            title="Lays the whole song out in a form. Sections you already have are used by name and linked where they repeat; missing ones are made in this key and tempo, with chords and patterns. Nothing is deleted"
            onChange={(e) => { const form = SONG_FORMS.find((f) => f.id === e.target.value); if (form) ops.form(form, formLibrary); }}>
            <option value="">Song form…</option>
            {SONG_FORMS.map((f) => <option key={f.id} value={f.id}>{f.name} · {f.parts.length} sections</option>)}
          </select>
        </div>
      </div>

      <div className="cgrid-scroll">
        <div className="cgrid" style={{ gridTemplateColumns: columns }} ref={row}>
          <div className="crow-label corner hint">Click a section to open it. Drag to reorder.</div>
          {infos.map((x, i) => {
            const stored = song.sections[x.sectionId];
            const chords = resolveChords(song, stored).filter((c) => c.chord && c.start < sectionLength(stored)).map((c) => c.chord.numeral);
            return (
              <div key={x.id} data-card data-testid="chead"
                className={`chead${colClass(i)}${i === playing ? " playing" : ""}${dropClass(i, infos.length)}`}
                onPointerDown={(e) => head(e, i)}>
                <div className="chead-title">
                  {open && i === active
                    ? <input className="name" aria-label="Section name" value={stored.name} onPointerDown={(e) => e.stopPropagation()}
                        onChange={(e) => ops.apply((s) => withStored(s, x.sectionId, { name: e.target.value }), `name:${x.sectionId}`)} />
                    : <span className="aname">{x.name}</span>}
                  {x.count > 1 && !(open && i === active) && <i className="badge">×{x.count}</i>}
                  <button className="twist" data-testid="chead-toggle" aria-expanded={open && i === active} aria-label={`${open && i === active ? "Close" : "Open"} ${x.name}`}
                    onPointerDown={(e) => e.stopPropagation()} onClick={() => toggle(i)}>{open && i === active ? "▾" : "▸"}</button>
                </div>
                {!(open && i === active) && <div className="chead-meta">
                  <span className="hint">{plural(x.bars, "bar")}</span>
                  {x.keyChanged && <span className="kchip amber">{pretty(x.tonic)} {cap(x.mode)}</span>}
                  {x.tempoChanged && <span className="kchip amber">{x.bpm}</span>}
                </div>}
                {open && i === active
                  ? <OpenHead song={song} info={x} index={i} ops={ops} onOpen={onOpen} progressions={allProgressions} count={infos.length} />
                  : <div className="chead-chords mono">{chords.length ? chords.join(" ") : "no chords"}</div>}
              </div>
            );
          })}

          <div className="crow-label" title="0 is nearly empty, 6 is everything. Setting it resets the lane cells below it">Density</div>
          {song.arrangement.map((inst, i) => (
            <div key={inst.id} className={`ccell plain${colClass(i)}`}>
              <select aria-label={`Density of ${infos[i].name}`} data-testid="tex-density" value={inst.density ?? ""}
                onChange={(e) => ops.density(i, e.target.value === "" ? null : Number(e.target.value))}>
                <option value="">–</option>
                {Array.from({ length: DENSITY_MAX + 1 }, (_, d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          ))}
          <div className="crow-label" title="Scales every velocity in the section. Each lane's own intensity, below, comes on top">Loudness</div>
          {song.arrangement.map((inst, i) => (
            <div key={inst.id} className={`ccell plain${colClass(i)}`}>
              <select aria-label={`Loudness of ${infos[i].name}`} data-testid="tex-dynamics" value={inst.dynamics ?? ""} onChange={(e) => ops.dynamics(i, e.target.value || null)}>
                <option value="">–</option><option value="soft">Soft</option><option value="loud">Loud</option>
              </select>
            </div>
          ))}
          <div className="crow-label" title="High plays the pad, comp and arp lanes an octave up">Register</div>
          {song.arrangement.map((inst, i) => (
            <div key={inst.id} className={`ccell plain${colClass(i)}`}>
              <select aria-label={`Register of ${infos[i].name}`} data-testid="tex-register" value={inst.register ?? ""} onChange={(e) => ops.register(i, e.target.value || null)}>
                <option value="">–</option><option value="high">High</option>
              </select>
            </div>
          ))}

          {rows.map(({ lane, cells }) => [
            <button key={lane.id} className={`crow-label lane role-${lane.role}`} data-testid={`c-lane-${lane.id}`} onClick={() => onOpen(active, lane.id)}
              title={`Open ${lane.name}'s patterns and sound in ${cur.name}`}><i />{lane.name}</button>,
            ...cells.map((c, i) => {
              const id = lanePatterns(song.sections[infos[i].sectionId], lane.id).main;
              const wide = open && i === active;
              const what = lane.role === "lead" ? plural(song.arrangement[i].leads?.[lane.id]?.notes?.length ?? 0, "note") : id ? song.patterns[id]?.name || "Pattern" : "no pattern";
              return (
                <div key={`${lane.id}:${infos[i].id}`} className={`ccell${colClass(i)}`}>
                  <button data-testid="tex-cell" className={`tex-cell lv-${c.level} in-${c.intensity ?? "normal"} role-${lane.role}${c.set ? " set" : ""}`}
                    aria-label={`${lane.name} in ${infos[i].name}: ${c.level}. Click to change how much it plays`}
                    title={`Plays: ${c.level}${c.set ? " (set by hand)" : ""}. Click to step: silent, sparse, medium, full`}
                    onClick={(e) => (e.shiftKey ? ops.intensity(i, lane.id) : ops.cell(i, lane.id))}><i /></button>
                  <button data-testid="int-cell" className={`int-cell in-${c.intensity ?? "normal"}`}
                    aria-label={`${lane.name} in ${infos[i].name}: ${c.intensity ?? "normal"} intensity. Click to change`}
                    title={`Intensity: ${c.intensity ?? "normal"}. Click to step: normal, loud, soft`}
                    onClick={() => ops.intensity(i, lane.id)}>{INTENSITY_LABEL[c.intensity] ?? "·"}</button>
                  {wide && <button className="cell-open" data-testid="cell-open" onClick={() => onOpen(i, lane.id)} title="Edit the notes">{what} →</button>}
                </div>
              );
            }),
          ])}
        </div>
      </div>

      <div className="arr-head generators">
        <b>Fill the grid for me</b>
        <label className="chance" title="How much the buttons to the right leave to chance. In the middle they work as described. To the left the likeliest thing always happens, so results are regular and repeat; to the right everything is equally likely">
          Regular <input type="range" min="0" max="100" step="5" value={chance} data-testid="tex-chance" aria-label="Chance in the texture generators" onChange={(e) => setChance(+e.target.value)} /> Random
        </label>
        <button data-testid="tex-build" onClick={() => ops.buildTexture(chance / 100)}
          title="Gives every section a density level, moving mostly in small steps with an occasional jump. A section that returns stays as it was or grows. Click again for another">Build</button>
        <button data-testid="tex-scatter" onClick={() => ops.scatterTexture(chance / 100)}
          title="Fills every cell by chance, each on its own: most come out quiet and a few dense. Lead lanes are left alone. Click again for another">Scatter</button>
        <button data-testid="tex-contrast" onClick={() => ops.contrastTexture(chance / 100)}
          title="Sets the rhythm lanes (kit, bass) against the chord lanes (pad, comp, arp), favouring sections where the two contrast. Click again for another">Contrast</button>
        <button data-testid="tex-chain" onClick={() => ops.chainTexture(chance / 100)}
          title="Sets register, loudness and density for every section. Each is drawn from the section before, and the three influence one another. Click again for another">Linked</button>
        <button data-testid="tex-arc" onClick={() => ops.arcTexture(chance / 100)}
          title="The same linked rules, disturbed once: the song runs, is held on a texture far from where it was, jumps away, then settles back. Needs four or more sections">Hold, break, return</button>
        <button data-testid="tex-clear" disabled={!used} onClick={ops.clearTexture} title="Every lane plays in full, at normal intensity, everywhere">Clear</button>
        <span className="hint">In each cell, the bar is how much the lane plays and the tag beside it is how hard. Click a lane's name, or "Open patterns", for the notes.</span>
      </div>
    </div>
  );
}
