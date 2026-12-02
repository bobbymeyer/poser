import { useRef, useState } from "react";
import { resolveChords } from "../core/index.js";
import { SECTION_TEMPLATES } from "../editor/arrangeOps.js";
import { SONG_FORMS } from "../editor/libraryOps.js";
import { lanePatterns } from "../editor/patternOps.js";
import { textureGrid, hasTexture, DENSITY_MAX } from "../editor/textureOps.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const pretty = (id) => id.replace("b", "♭").replace("#", "♯");
const keyLabel = (x) => `${pretty(x.tonic)} ${cap(x.mode)}`;
const liftLabel = (x) => (x.lift > 0 ? `↑ +${x.lift}` : x.lift < 0 ? `↓ −${-x.lift}` : cap(x.mode));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;

/** Drag cards along a row. Plain drag moves; Alt-drag copies a linked instance to the drop point. */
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
  return { row, start, dropClass };
}

function Tools({ infos, active, ops, library = [], formLibrary = [] }) {
  const pick = (value) => {
    if (!value) return;
    const entry = library.find((e) => e.id === value);
    if (entry) ops.addEntry(entry); else ops.add(SECTION_TEMPLATES.find((t) => t.name === value));
  };
  const mine = library.filter((e) => e.tag === "your library"), factory = library.filter((e) => e.tag !== "your library");
  return (
    <div className="arr-tools">
      <select aria-label="Add section" value="" onChange={(e) => pick(e.target.value)}>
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
        title="Lays the whole song out in a form. Sections you already have are used by name and linked where they repeat; missing ones are made in this key and tempo, with chords and patterns. Nothing is deleted: sections the form does not use stay at the end"
        onChange={(e) => { const form = SONG_FORMS.find((f) => f.id === e.target.value); if (form) ops.form(form, formLibrary); }}>
        <option value="">Song form…</option>
        {SONG_FORMS.map((f) => <option key={f.id} value={f.id}>{f.name} · {f.parts.length} sections</option>)}
      </select>
      <button onClick={ops.duplicate} title="Add another linked instance of this section (or Alt-drag a card)">Duplicate (linked)</button>
      <button data-testid="variants-make" onClick={ops.variants}
        title="Puts up to four trial copies of this section after it, each with one thing changed and named for it: the kit varied, the bass moved onto the kick, a new melody, the chords struck again and so on. Play through them, then keep the one you like. Press again for a different set. One undo step">Make four variants</button>
      {infos[active]?.variantOf && <button data-testid="variants-keep" onClick={ops.keepVariant}
        title="This variant takes the original section's place everywhere it plays, and the other variants are removed">Keep this variant</button>}
      {infos[active]?.variants > 0 && <button data-testid="variants-drop" onClick={ops.dropVariants}
        title="Removes every trial variant of this section and leaves the original as it was">Discard {infos[active].variants === 1 ? "the variant" : `${infos[active].variants} variants`}</button>}
      <button aria-label="Move earlier" disabled={active === 0} onClick={() => ops.move(active, active - 1)}>◀</button>
      <button aria-label="Move later" disabled={active === infos.length - 1} onClick={() => ops.move(active, active + 1)}>▶</button>
      <button disabled={infos.length < 2} onClick={ops.remove}>Delete</button>
    </div>
  );
}

/** The arrangement strip above the section view. */
export function ArrangementStrip({ infos, active, playing, ops, library, formLibrary }) {
  const { row, start, dropClass } = useReorder({ onMove: ops.move, onCopy: ops.copy });
  const bars = infos.reduce((n, x) => n + x.bars, 0), cur = infos[active];
  return (
    <div className="arr">
      <div className="arr-head">
        <b>Arrangement</b>
        <span className="hint">{plural(bars, "bar")} · {plural(infos.length, "section")} · click selects, drag moves, Alt-drag copies a linked instance</span>
        <Tools infos={infos} active={active} ops={ops} library={library} formLibrary={formLibrary} />
      </div>
      <div className="arr-row" ref={row}>
        {infos.map((x, i) => (
          <button key={x.id} data-card data-testid="acard" style={{ flex: `${x.bars} 1 0` }}
            className={`acard${i === active ? " active" : x.sectionId === cur.sectionId ? " linked" : ""}${i === playing ? " playing" : ""}${dropClass(i, infos.length)}`}
            onPointerDown={(e) => { ops.select(i); start(e, i); }}>
            <span className="aname">
              {x.name}
              {x.keyChanged && <i className="lift">{liftLabel(x)}</i>}
              {x.count > 1 && <i className="badge">×{x.count}</i>}
            </span>
            <span className="ameta">{plural(x.bars, "bar")} · {keyLabel(x)} · <span className={x.tempoChanged ? "amber" : ""}>{x.bpm}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Lanes down, instances across: how much of each lane plays where. The density row sets a whole
 * column by the lanes' roles; a click on a cell steps that one cell.
 */
function TextureGrid({ song, infos, active, ops }) {
  const rows = textureGrid(song);
  const used = hasTexture(song);
  const [chance, setChance] = useState(50);
  return (
    <div className="texture" data-testid="texture">
      <div className="arr-head">
        <b>Texture</b>
        <span className="hint">How much of each lane plays in each section. Click a cell to step it: silent, sparse, medium, full.</span>
        <div className="arr-tools">
          <label className="chance" title="How much the five buttons to the right leave to chance. In the middle they work as described. To the left the likeliest thing always happens, so results are regular and repeat; to the right everything is equally likely">
            Regular <input type="range" min="0" max="100" step="5" value={chance} data-testid="tex-chance" aria-label="Chance in the texture generators" onChange={(e) => setChance(+e.target.value)} /> Random
          </label>
          <button data-testid="tex-build" onClick={() => ops.buildTexture(chance / 100)}
            title="Gives every section a density level, moving mostly in small steps with an occasional jump. A section that returns stays as it was or grows. Click again for another">Build for me</button>
          <button data-testid="tex-scatter" onClick={() => ops.scatterTexture(chance / 100)}
            title="Fills every cell by chance, each on its own: most come out quiet and a few dense. Lead lanes are left alone. Click again for another">Scatter</button>
          <button data-testid="tex-contrast" onClick={() => ops.contrastTexture(chance / 100)}
            title="Sets the rhythm lanes (kit, bass) against the chord lanes (pad, comp, arp): each section draws a level for each group, and pairings where the two contrast are likelier than ones where they match. A section that returns resumes its pairing. Click again for another">Contrast</button>
          <button data-testid="tex-chain" onClick={() => ops.chainTexture(chance / 100)}
            title="Sets register, loudness and density for every section. Each is drawn from the section before, and the three influence one another instead of drifting apart. Click again for another">Linked</button>
          <button data-testid="tex-arc" onClick={() => ops.arcTexture(chance / 100)}
            title="The same linked rules, disturbed once: the song runs, is held on a texture far from where it was, jumps away, then settles back. Needs four or more sections. Click again for another">Hold, break, return</button>
          <button data-testid="tex-clear" disabled={!used} onClick={ops.clearTexture} title="Every lane plays in full everywhere">Clear</button>
        </div>
      </div>
      <div className="tex-scroll">
        <table>
          <thead>
            <tr>
              <th />
              {infos.map((x, i) => <th key={x.id} className={i === active ? "active" : ""} onClick={() => ops.select(i)}>{x.name}</th>)}
            </tr>
            <tr>
              <th title="0 is nearly empty, 6 is everything. Setting it resets the cells below it">Density</th>
              {song.arrangement.map((inst, i) => (
                <td key={inst.id}>
                  <select aria-label={`Density of ${infos[i].name}`} data-testid="tex-density" value={inst.density ?? ""}
                    onChange={(e) => ops.density(i, e.target.value === "" ? null : Number(e.target.value))}>
                    <option value="">–</option>
                    {Array.from({ length: DENSITY_MAX + 1 }, (_, d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </td>
              ))}
            </tr>
            <tr>
              <th title="Scales every velocity in the section">Loudness</th>
              {song.arrangement.map((inst, i) => (
                <td key={inst.id}>
                  <select aria-label={`Loudness of ${infos[i].name}`} data-testid="tex-dynamics" value={inst.dynamics ?? ""}
                    onChange={(e) => ops.dynamics(i, e.target.value || null)}>
                    <option value="">–</option><option value="soft">Soft</option><option value="loud">Loud</option>
                  </select>
                </td>
              ))}
            </tr>
            <tr>
              <th title="High plays the pad, comp and arp lanes an octave up">Register</th>
              {song.arrangement.map((inst, i) => (
                <td key={inst.id}>
                  <select aria-label={`Register of ${infos[i].name}`} data-testid="tex-register" value={inst.register ?? ""}
                    onChange={(e) => ops.register(i, e.target.value || null)}>
                    <option value="">–</option><option value="high">High</option>
                  </select>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ lane, cells }) => (
              <tr key={lane.id}>
                <th>{lane.name}</th>
                {cells.map((c, i) => (
                  <td key={infos[i].id}>
                    <button data-testid="tex-cell" className={`tex-cell lv-${c.level} role-${lane.role}${c.set ? " set" : ""}`}
                      aria-label={`${lane.name} in ${infos[i].name}: ${c.level}`} title={`${c.level}${c.set ? " (set by hand)" : ""}`}
                      onClick={() => ops.cell(i, lane.id)}><i /></button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The song at a glance: one card per instance, as wide as it is long. */
export function Overview({ song, resolved, infos, active, playing, ops, onOpen, library, formLibrary }) {
  const { row, start, dropClass } = useReorder({ onMove: ops.move, onCopy: ops.copy });
  const bars = infos.reduce((n, x) => n + x.bars, 0), cur = infos[active];
  const oneTempo = infos.every((x) => x.bpm === infos[0].bpm);
  return (
    <div className="overview">
      <div className="arr-head">
        <h2>Song overview</h2>
        <span className="hint">Drag cards to reorder. Alt-drag copies as a linked instance. Double-click a card to open that section.</span>
      </div>
      <div className="arr-head">
        <span className="mono">{plural(infos.length, "section")} · {plural(bars, "bar")} · {clock(resolved.totalSec)}{oneTempo ? ` at ${infos[0].bpm}` : ""}</span>
        <Tools infos={infos} active={active} ops={ops} library={library} formLibrary={formLibrary} />
      </div>
      <div className="ov-row" ref={row}>
        {infos.map((x, i) => {
          const section = song.sections[x.sectionId];
          const chords = resolveChords(song, section).filter((c) => c.chord).map((c) => c.chord);
          const notes = resolved.notes.filter((n) => n.instance === i);
          const kit = song.lanes.find((l) => l.role === "kit");
          const groove = kit && song.patterns[lanePatterns(section, kit.id).main]?.name;
          return (
            <div key={x.id} data-card data-testid="ocard" role="button" tabIndex={0} style={{ width: Math.max(150, x.bars * 26) }}
              className={`ocard${i === active ? " active" : x.sectionId === cur.sectionId ? " linked" : ""}${i === playing ? " playing" : ""}${dropClass(i, infos.length)}`}
              onPointerDown={(e) => { ops.select(i); start(e, i); }}
              onDoubleClick={() => onOpen(i)}
              onKeyDown={(e) => { if (e.key === "Enter") onOpen(i); }}>
              <div className="aname">{x.name}<i className="badge">×{x.count}</i></div>
              <div className="hint">{plural(x.bars, "bar")}</div>
              <div className="chips">
                <span className={`kchip${x.keyChanged ? " amber" : ""}`}>{keyLabel(x)}{x.keyChanged && x.lift !== 0 ? ` ${liftLabel(x)}` : ""}</span>
                <span className={`kchip${x.tempoChanged ? " amber" : ""}`}>{x.bpm} · {x.meter}</span>
              </div>
              <div className="nums">{chords.length ? chords.map((c) => c.numeral).join(" – ") : "no chords yet"}</div>
              <div className="hint names">{chords.map((c) => c.name).join(" ")}</div>
              <div className="meters">
                {song.lanes.map((l) => {
                  const n = notes.filter((m) => m.lane === l.id).length;
                  return (
                    <div key={l.id} className={`meter role-${l.role}`}>
                      <span>{l.name}</span>
                      <div><i style={{ width: `${Math.min(100, (n / (x.bars * 16)) * 100)}%` }} /></div>
                    </div>
                  );
                })}
              </div>
              <div className="hint foot">{i === active && x.count > 1 ? `Active · edits affect ${x.count}` : groove || "No groove"}</div>
            </div>
          );
        })}
      </div>
      <TextureGrid song={song} infos={infos} active={active} ops={ops} />
      <ul className="ov-notes">
        <li><b>Linked instances</b> share a tint and a ×N badge. The selected card has the heavy border.</li>
        <li><b>Changes stand out.</b> A key or tempo chip turns amber on the first section where it differs from the one before.</li>
        <li><b>Card width</b> follows the bar count, so the row reads as a rough timeline.</li>
      </ul>
    </div>
  );
}
