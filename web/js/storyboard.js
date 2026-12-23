// Storyboard: write the script, then edit scenes as rows (order, length, text).
import { api, fileUrl } from "./api.js";
import { h, timecode } from "./dom.js";
import { assets, editScript, providerById, refresh, runBatch, sceneRefs, scenes, select, start, state } from "./state.js";
import { renderPlan } from "./plan.js";
import { refThumb } from "./refs.js";

const STATUS_WORD = { queued: "jonossa", running: "työssä", done: "valmis", error: "virhe" };

function pickDone(list, id) {
  return list?.find((x) => x.id === id && x.status === "done") ?? list?.find((x) => x.status === "done") ?? null;
}

export function thumbOf(sceneId) {
  const a = assets(sceneId);
  const img = pickDone(a.images, a.selected?.image);
  return img ? fileUrl(state.project.id, img.file) : null;
}

function chip(label, list) {
  if (!list?.length) return h("span", { class: "chip empty" }, `${label} –`);
  const order = ["running", "queued", "done", "error"];
  const st = order.find((s) => list.some((x) => x.status === s));
  const done = list.filter((x) => x.status === "done").length;
  return h("span", { class: `chip ${st}` }, `${label} ${st === "done" ? `✓ ${done}` : STATUS_WORD[st]}`);
}

function scriptHeader() {
  const p = state.project;
  const st = p.scriptStatus;
  const text = p.providers.text;
  const prov = providerById(text?.provider);
  const running = ["queued", "running"].includes(st?.state);
  const hasScript = Boolean(p.script);
  return h(
    "div",
    { class: "sb-head" },
    h(
      "div",
      { class: "sb-actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn primary",
          disabled: running || !p.story.trim(),
          onclick: () => {
            if (hasScript && !confirm("Uusi käsikirjoitus korvaa nykyiset kohtaukset ja niiden kuvat. Jatketaanko?")) return;
            start(() => api.writeScript(p.id), "Käsikirjoitus työn alla");
          },
        },
        running ? "Kirjoitetaan…" : hasScript ? "Kirjoita uudelleen" : "Kirjoita käsikirjoitus",
      ),
      h("span", { class: "muted" }, prov ? `${prov.name} · ` : "", h("span", { class: "mono" }, text?.model ?? "")),
      hasScript
        ? h(
            "button",
            {
              type: "button",
              class: "btn",
              disabled: running,
              onclick: () => runBatch(),
            },
            "Tuota kaikki puuttuvat",
          )
        : null,
    ),
    hasScript
      ? h(
          "div",
          { class: "view-switch", role: "group", "aria-label": "Näkymä" },
          [
            ["scenes", "Kohtaukset"],
            ["plan", "Tuotantosuunnitelma"],
          ].map(([id, label]) =>
            h("button", { type: "button", class: `btn small ${state.view === id ? "on" : "ghost"}`, "aria-pressed": String(state.view === id), onclick: () => ((state.view = id), refresh("storyboard")) }, label),
          ),
        )
      : null,
    st?.state === "error" ? h("p", { class: "error-line", role: "alert" }, `Käsikirjoitus epäonnistui: ${st.error}`) : null,
    !p.story.trim() ? h("p", { class: "muted" }, "Kirjoita ensin tarina vasemmalle.") : null,
  );
}

function scriptMeta() {
  const s = state.project.script;
  return h(
    "div",
    { class: "script-meta" },
    h("input", { class: "script-title", "aria-label": "Videon nimi", "data-focus": "script-title", value: s.title, oninput: (e) => editScript((x) => (x.title = e.target.value), []) }),
    h("textarea", { class: "logline", rows: 2, "aria-label": "Tiivistelmä", "data-focus": "logline", value: s.logline, oninput: (e) => editScript((x) => (x.logline = e.target.value), []) }),
    h(
      "details",
      { class: "characters", dataset: { key: "characters" } },
      h("summary", {}, `Hahmot (${s.characters.length}) ja tyylikirja`),
      s.characters.map((c, i) =>
        h(
          "div",
          { class: "character" },
          h("input", { class: "char-name", "aria-label": "Hahmon nimi", "data-focus": `cn${i}`, value: c.name, oninput: (e) => editScript((x) => (x.characters[i].name = e.target.value), []) }),
          h("textarea", { rows: 2, "aria-label": `${c.name}: ulkonäkö`, "data-focus": `cl${i}`, value: c.look, oninput: (e) => editScript((x) => (x.characters[i].look = e.target.value), []) }),
          h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista hahmo ${c.name}`, onclick: () => editScript((x) => x.characters.splice(i, 1)) }, "Poista"),
        ),
      ),
      h("button", { type: "button", class: "btn small", onclick: () => editScript((x) => x.characters.push({ name: "Uusi hahmo", look: "" })) }, "Lisää hahmo"),
      h(
        "label",
        { class: "field col" },
        h("span", {}, "Tyylikirja (kaikkiin kuviin)"),
        h("textarea", { rows: 2, "data-focus": "stylebible", value: s.styleBible, oninput: (e) => editScript((x) => (x.styleBible = e.target.value), []) }),
      ),
    ),
  );
}

/** The references a scene uses, as chips; "auto" ones were found in its text. */
function refLine(s) {
  const list = sceneRefs(s);
  if (!list.length) return [];
  return [
    h("span", { class: "ref-line-label" }, "Viitteet"),
    list.map(({ ref, auto }) =>
      h("span", { class: `ref-chip ${auto ? "" : "pinned"}`, title: auto ? "Tunnistettu tekstistä" : "Kiinnitetty käsin" }, refThumb(ref) ? h("img", { src: refThumb(ref), alt: "" }) : null, ref.name),
    ),
  ];
}

/** Redraws only the reference chips (while the user types a scene's text). */
export function updateSceneRefs() {
  for (const el of document.querySelectorAll("[data-refs-for]")) {
    const s = scenes().find((x) => x.id === el.dataset.refsFor);
    if (s) el.replaceChildren(...refLine(s).flat());
  }
}

function sceneRow(s, i, t0) {
  const a = assets(s.id);
  const thumb = thumbOf(s.id);
  const sel = state.selected === s.id;
  const mode = state.project.presets.mode;
  const narr = state.project.presets.sound?.includes("narration");
  const last = scenes().length - 1;
  const move = (d) =>
    editScript((x) => {
      const [it] = x.scenes.splice(i, 1);
      x.scenes.splice(i + d, 0, it);
    });
  return h(
    "li",
    { class: `scene ${sel ? "selected" : ""} ${s.include === false ? "excluded" : ""}`, dataset: { id: s.id } },
    h(
      "button",
      { type: "button", class: "scene-thumb", "aria-label": `Avaa kohtaus ${i + 1}`, "aria-current": sel ? "true" : null, onclick: () => select(s.id) },
      thumb ? h("img", { src: thumb, alt: "", loading: "lazy" }) : h("span", { class: "no-thumb" }, String(i + 1)),
      h("span", { class: "tc" }, timecode(t0)),
    ),
    h(
      "div",
      { class: "scene-main", onfocusin: () => state.selected !== s.id && select(s.id) },
      h(
        "div",
        { class: "scene-top" },
        h("span", { class: "scene-no" }, String(i + 1).padStart(2, "0")),
        h("input", { class: "scene-title", "aria-label": `Kohtauksen ${i + 1} nimi`, "data-focus": `t-${s.id}`, value: s.title, oninput: (e) => editScript((x) => (x.scenes[i].title = e.target.value), ["timeline", "scenerefs"]) }),
        h(
          "label",
          { class: "secs" },
          h("input", {
            type: "number",
            min: 1,
            max: 60,
            step: 0.01,
            "data-focus": `sec-${s.id}`,
            "aria-label": `Kohtauksen ${i + 1} kesto sekunteina`,
            value: s.seconds,
            oninput: (e) => editScript((x) => (x.scenes[i].seconds = Math.max(1, Number(e.target.value) || 1)), ["storyboard", "timeline"]),
          }),
          "s",
        ),
      ),
      h("textarea", { class: "visual", rows: 2, "aria-label": "Mitä kuvassa näkyy", "data-focus": `v-${s.id}`, value: s.visual, oninput: (e) => editScript((x) => (x.scenes[i].visual = e.target.value), ["scenerefs"]) }),
      h(
        "div",
        { class: "scene-sub" },
        h("label", {}, h("span", {}, "Liike"), h("input", { "data-focus": `m-${s.id}`, value: s.motion, oninput: (e) => editScript((x) => (x.scenes[i].motion = e.target.value), ["scenerefs"]) })),
        narr || s.narration
          ? h("label", {}, h("span", {}, "Kertoja"), h("input", { "data-focus": `n-${s.id}`, value: s.narration, oninput: (e) => editScript((x) => (x.scenes[i].narration = e.target.value), []) }))
          : null,
        s.caption ? h("label", {}, h("span", {}, "Teksti"), h("input", { "data-focus": `c-${s.id}`, value: s.caption, oninput: (e) => editScript((x) => (x.scenes[i].caption = e.target.value), []) })) : null,
        h(
          "details",
          { class: "scene-titlecard", open: Boolean(s.titleCard?.text) },
          h("summary", {}, "Räjähtävä teksti"),
          h("textarea", {
            rows: 2,
            "data-focus": `tc-${s.id}`,
            "aria-label": `Kohtauksen ${i + 1} räjähtävä teksti, rivi kerrallaan`,
            placeholder: "Teksti kasvaa esiin valon välähdyksestä, esim. ilotulituksesta. Rivi kerrallaan.",
            value: s.titleCard?.text ?? "",
            oninput: (e) => editScript((x) => (x.scenes[i].titleCard = { ...(x.scenes[i].titleCard ?? {}), text: e.target.value }), []),
          }),
          h(
            "label",
            {},
            h("span", {}, "Alkaa (s)"),
            h("input", {
              type: "number",
              min: 0,
              max: 60,
              step: 0.1,
              "data-focus": `tca-${s.id}`,
              "aria-label": `Kohtauksen ${i + 1} räjähtävä teksti alkaa, sekuntia kohtauksen alusta`,
              value: s.titleCard?.at ?? 0,
              oninput: (e) => editScript((x) => (x.scenes[i].titleCard = { ...(x.scenes[i].titleCard ?? {}), at: Math.max(0, Number(e.target.value) || 0) }), []),
            }),
          ),
        ),
      ),
      s.dialogue?.length ? h("div", { class: "dialogue" }, s.dialogue.map((d) => h("div", {}, h("b", {}, `${d.speaker}: `), d.line))) : null,
      h("div", { class: "scene-refs", dataset: { refsFor: s.id } }, refLine(s)),
    ),
    h(
      "div",
      { class: "scene-side" },
      h(
        "div",
        { class: "chips" },
        mode !== "text2video" ? chip("Kuva", a.images) : null,
        mode !== "stills" ? chip("Video", a.videos) : null,
        narr ? chip("Ääni", a.audio) : null,
      ),
      h(
        "div",
        { class: "row-tools" },
        h("button", { type: "button", class: "btn small ghost", disabled: i === 0, "aria-label": `Siirrä kohtaus ${i + 1} ylös`, onclick: () => move(-1) }, "↑"),
        h("button", { type: "button", class: "btn small ghost", disabled: i === last, "aria-label": `Siirrä kohtaus ${i + 1} alas`, onclick: () => move(1) }, "↓"),
        h(
          "label",
          { class: "include", title: "Mukana viennissä" },
          h("input", { type: "checkbox", checked: s.include !== false, onchange: (e) => editScript((x) => (x.scenes[i].include = e.target.checked)) }),
          "mukana",
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn small ghost danger-text",
            "aria-label": `Poista kohtaus ${i + 1}`,
            onclick: () => confirm(`Poistetaanko kohtaus ${i + 1}?`) && editScript((x) => x.scenes.splice(i, 1)),
          },
          "Poista",
        ),
      ),
    ),
  );
}

export function renderStoryboard() {
  const p = state.project;
  if (!p) return [];
  const parts = [scriptHeader()];
  if (!p.script) {
    parts.push(
      h(
        "div",
        { class: "empty-state" },
        h("h2", {}, "Ei vielä käsikirjoitusta"),
        h("ol", {}, h("li", {}, "Kirjoita tarina ja valitse esivalinnat (Brief)."), h("li", {}, "Valitse API-pinnat: kuka kirjoittaa, piirtää, animoi ja puhuu."), h("li", {}, "Paina Kirjoita käsikirjoitus. Testitila toimii ilman avaimia.")),
      ),
    );
    return parts;
  }
  if (state.view === "plan") {
    parts.push(renderPlan());
    return parts;
  }
  parts.push(scriptMeta());
  let t = 0;
  const total = scenes().reduce((s, x) => s + (x.include === false ? 0 : x.seconds), 0);
  parts.push(
    h("div", { class: "sb-sum" }, `${scenes().length} kohtausta · ${timecode(total)} · tavoite ${p.presets.duration} s`),
    h(
      "ol",
      { class: "scenes" },
      scenes().map((s, i) => {
        const row = sceneRow(s, i, t);
        if (s.include !== false) t += s.seconds;
        return row;
      }),
    ),
    h(
      "button",
      {
        type: "button",
        class: "btn add-scene",
        onclick: () =>
          editScript((x) => x.scenes.push({ id: `s${Date.now().toString(36)}`, title: "Uusi kohtaus", visual: "", motion: "", camera: "", narration: "", caption: "", dialogue: [], seconds: 5 })),
      },
      "Lisää kohtaus",
    ),
  );
  return parts;
}
