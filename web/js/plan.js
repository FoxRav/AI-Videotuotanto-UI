// Tuotantosuunnitelma: the whole production on one page, to read and refine scene by scene
// before any paid inference. For each scene: what happens, spoken lines, references, the exact
// image and video prompts that will be sent (editable, saved with the scene), the engines and
// an estimated cost, and a "Tarkistettu" checkbox. Nothing here starts a job except the
// explicit batch button, which shows the estimate and asks first.
import { api, fileUrl } from "./api.js";
import { h } from "./dom.js";
import { refThumb } from "./refs.js";
import { renderCharacterVoices } from "./charvoices.js";
import { renderSoundtrack } from "./soundtrack.js";
import { renderCosts } from "./costs.js";
import { editScript, money, providerById, refById, refresh, refs, runBatch, scenes, select, start, state } from "./state.js";

let plan = null;
let planKey = "";
let timer = null;

function keyOf() {
  const p = state.project;
  return JSON.stringify([p.id, p.script, p.presets, p.providers, p.soundtrack, state.library.refs]);
}

function ensurePlan() {
  const key = keyOf();
  if (key === planKey) return plan;
  planKey = key;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const fresh = await api.plan(state.project.id);
      if (planKey === key) {
        plan = fresh;
        refresh("storyboard");
      }
    } catch {
      /* shown as stale until the next change */
    }
  }, 250);
  return plan;
}

function setScene(i, fn, regions = []) {
  editScript((x) => fn(x.scenes[i]), regions);
}

function engineLine(e) {
  const prov = providerById(e.provider);
  return h(
    "li",
    {},
    h("span", {}, prov?.name ?? e.provider),
    h("span", { class: "mono" }, e.model),
    h("span", { class: e.paid ? (e.cost === null ? "warn-text" : "") : "muted" }, e.paid ? money(e.cost) : "ilmainen testi"),
    e.paid && prov && !prov.hasKey ? h("span", { class: "warn-text" }, "avain puuttuu") : null,
  );
}

function promptBlock(i, s, kind, info) {
  const saved = s.prompts?.[kind] ?? "";
  const own = Boolean(saved.trim());
  const text = own ? saved : (info?.auto ?? "");
  const label = kind === "image" ? "Avainkuvan kehote" : "Videokehote";
  return h(
    "div",
    { class: "plan-prompt" },
    h(
      "div",
      { class: "plan-prompt-head" },
      h("span", { class: "plan-label" }, label),
      h("span", { class: "legend-note" }, own ? "oma, tallennettu" : "automaattinen (muuttuu kun kohtausta muokataan)"),
      own
        ? h(
            "button",
            { type: "button", class: "btn small ghost", onclick: () => setScene(i, (sc) => sc.prompts && delete sc.prompts[kind], ["storyboard"]) },
            "Palauta automaattinen",
          )
        : null,
    ),
    h("textarea", {
      class: "prompt",
      rows: kind === "image" ? 7 : 5,
      "data-focus": `plan-${kind}-${s.id}`,
      "aria-label": `Kohtaus ${i + 1}: ${label.toLowerCase()}`,
      value: text,
      placeholder: info ? "" : "Kootaan kehotetta…",
      oninput: (e) => setScene(i, (sc) => (sc.prompts = { ...(sc.prompts ?? {}), [kind]: e.target.value })),
    }),
  );
}

// Where the voices of a scene sound from (server/voicefx.js VOICE_PRESETS).
const SPACES = [
  ["", "Ei tilaa (suoraan mikrofoniin)"],
  ["cabin", "Tupa"],
  ["camera", "Käsikamera tuvassa (kuvattu, ei selostus)"],
  ["space", "Bittiavaruus, hienovarainen"],
  ["spacewide", "Bittiavaruus, vahvempi"],
];

function dialogueEditor(i, s) {
  const lines = s.dialogue ?? [];
  return h(
    "div",
    { class: "plan-dialogue" },
    h(
      "div",
      { class: "plan-voice-space" },
      h("span", { class: "plan-label" }, "Repliikit"),
      lines.length
        ? h(
            "label",
            { class: "secs" },
            "Puheen tila",
            h(
              "select",
              { "aria-label": `Kohtauksen ${i + 1} puheen tila`, onchange: (e) => setScene(i, (sc) => (e.target.value ? (sc.space = e.target.value) : delete sc.space)) },
              SPACES.map(([v, label]) => h("option", { value: v, selected: (s.space ?? "") === v }, label)),
            ),
          )
        : null,
    ),
    lines.length ? null : h("p", { class: "muted" }, "Ei puhetta."),
    lines.map((d, k) =>
      h(
        "div",
        { class: "plan-line" },
        h("input", { class: "plan-speaker", "aria-label": `Repliikki ${k + 1}: puhuja`, "data-focus": `pd-s-${s.id}-${k}`, value: d.speaker, oninput: (e) => setScene(i, (sc) => (sc.dialogue[k].speaker = e.target.value)) }),
        h("input", { "aria-label": `Repliikki ${k + 1}: teksti`, "data-focus": `pd-l-${s.id}-${k}`, value: d.line, oninput: (e) => setScene(i, (sc) => (sc.dialogue[k].line = e.target.value)) }),
        h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista repliikki ${k + 1}`, onclick: () => setScene(i, (sc) => sc.dialogue.splice(k, 1), ["storyboard"]) }, "✕"),
        voiceControls(s, k, d),
      ),
    ),
    h("button", { type: "button", class: "btn small ghost", onclick: () => setScene(i, (sc) => (sc.dialogue = [...(sc.dialogue ?? []), { speaker: "", line: "" }]), ["storyboard"]) }, "Lisää repliikki"),
  );
}

/** Own recording for one line: upload (cleaned on the server), listen, replace or remove. */
/** "4.2–6.6, 8-9" → [{ from: 4.2, to: 6.6 }, { from: 8, to: 9 }] */
export function parseLaughs(text) {
  return String(text)
    .split(/[,;]/)
    .map((part) => part.trim().replace(/,/g, ".").split(/\s*[–—-]\s*/).map(Number))
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a && a >= 0)
    .map(([a, b]) => ({ from: Math.round(a * 100) / 100, to: Math.round(b * 100) / 100 }));
}

function voiceControls(s, k, d) {
  const pid = state.project.id;
  const id = `voice-${s.id}-${k}`;
  const pickFile = h("input", {
    type: "file",
    id,
    class: "sr-only",
    accept: "audio/*,.wav,.mp3,.m4a,.flac,.ogg",
    onchange: (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (f) start(() => api.uploadVoice(pid, s.id, k, f), `Oma ääni liitetty: ${f.name}`);
    },
  });
  const layers = d.layers?.length
    ? h(
        "div",
        { class: "plan-voice" },
        h("span", { class: "muted" }, "Kuorossa:"),
        d.layers.map((l) => h("span", { class: "plan-layer" }, l.speaker, h("audio", { controls: true, preload: "none", src: fileUrl(pid, l.file), "aria-label": `${l.speaker} yhteishuudossa` }))),
        h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista repliikin ${k + 1} kuoroäänet`, onclick: () => start(() => api.removeGenerated(pid, s.id, k), "Kuoroäänet poistettu") }, "Poista kuoro"),
      )
    : null;
  if (d.voice?.generated) {
    return h(
      "div",
      { class: "plan-voice" },
      h("span", { class: "chip" }, "tekoälyääni"),
      h("audio", { controls: true, preload: "none", src: fileUrl(pid, d.voice.file), "aria-label": `Repliikin ${k + 1} tekoälyääni` }),
      h("span", { class: "muted mono" }, `${(d.voice.duration ?? 0).toFixed(1)} s`),
      h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista repliikin ${k + 1} tekoälyääni`, onclick: () => start(() => api.removeGenerated(pid, s.id, k), "Tekoälyääni poistettu") }, "Poista ääni"),
    );
  }
  if (!d.voice?.file) {
    return h("div", { class: "plan-voice" }, pickFile, h("label", { for: id, class: "btn small ghost" }, "Liitä oma ääni"), layers);
  }
  return h(
    "div",
    { class: "plan-voice" },
    h("audio", { controls: true, preload: "none", src: fileUrl(pid, d.voice.file), "aria-label": `Repliikin ${k + 1} oma ääni` }),
    h("span", { class: "muted mono" }, `${(d.voice.duration ?? 0).toFixed(1)} s`),
    h(
      "label",
      { class: "plan-laughs", title: "Naurun kohdat äänityksessä (sekuntia äänityksen alusta). Huulisynkka ei tee naurusta puhetta, ja video näyttää naurun kehossa." },
      h("span", {}, "Nauru (s)"),
      h("input", {
        "aria-label": `Repliikin ${k + 1} naurun kohdat äänityksessä, esim. 4.2–6.6`,
        "data-focus": `pl-${s.id}-${k}`,
        placeholder: "esim. 4.2–6.6",
        value: (d.laughs ?? []).map((l) => `${l.from}–${l.to}`).join(", "),
        onchange: (e) => editScript((x) => (x.scenes.find((y) => y.id === s.id).dialogue[k].laughs = parseLaughs(e.target.value)), []),
      }),
    ),
    pickFile,
    h("label", { for: id, class: "btn small ghost" }, "Vaihda"),
    h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista repliikin ${k + 1} oma ääni`, onclick: () => start(() => api.removeVoice(pid, s.id, k), "Oma ääni poistettu") }, "Poista ääni"),
    layers,
  );
}

function sceneCard(s, i, info, t0) {
  const mode = state.project.presets.mode;
  const field = (label, key, rows = 2) =>
    h(
      "label",
      { class: "plan-field" },
      h("span", { class: "plan-label" }, label),
      h("textarea", { rows, "data-focus": `pf-${key}-${s.id}`, value: s[key] ?? "", oninput: (e) => setScene(i, (sc) => (sc[key] = e.target.value), ["scenerefs"]) }),
    );
  const missingPictures = (info?.refs ?? []).filter((r) => !r.pictures);
  return h(
    "li",
    { class: `plan-scene ${s.approved ? "approved" : ""} ${s.include === false ? "excluded" : ""}` },
    h(
      "div",
      { class: "plan-head" },
      h("span", { class: "scene-no" }, String(i + 1).padStart(2, "0")),
      h("input", { class: "scene-title", "aria-label": `Kohtauksen ${i + 1} nimi`, "data-focus": `pt-${s.id}`, value: s.title, oninput: (e) => setScene(i, (sc) => (sc.title = e.target.value), ["timeline"]) }),
      h("span", { class: "tc" }, `${Math.floor(t0 / 60)}:${String(t0 % 60).padStart(2, "0")}`),
      h(
        "label",
        { class: "secs" },
        h("input", { type: "number", min: 1, max: 60, "aria-label": `Kohtauksen ${i + 1} kesto sekunteina`, "data-focus": `ps-${s.id}`, value: s.seconds, oninput: (e) => setScene(i, (sc) => (sc.seconds = Math.max(1, Number(e.target.value) || 1)), ["timeline"]) }),
        "s",
      ),
      h("span", { class: "plan-cost" }, info ? money(info.cost) + (info.unknownCost ? " + ?" : "") : "…"),
      h(
        "label",
        { class: "approve" },
        h("input", { type: "checkbox", "aria-label": `Kohtaus ${i + 1} tarkistettu`, checked: Boolean(s.approved), onchange: (e) => setScene(i, (sc) => (sc.approved = e.target.checked), ["storyboard"]) }),
        "Tarkistettu",
      ),
      h("button", { type: "button", class: "btn small ghost", "aria-label": `Avaa kohtaus ${i + 1} tarkastelijaan`, onclick: () => select(s.id) }, "Avaa"),
    ),
    s.include === false ? h("p", { class: "muted" }, "Ei mukana viennissä: ei tuoteta eikä lasketa hintaan.") : null,
    h(
      "div",
      { class: "plan-grid" },
      h(
        "div",
        { class: "plan-col" },
        field("Mitä kuvassa näkyy", "visual", 3),
        field("Liike", "motion", 2),
        field("Kamera", "camera", 1),
        dialogueEditor(i, s),
        h(
          "div",
          { class: "plan-refs" },
          h("span", { class: "plan-label" }, "Viitteet"),
          info?.refs?.length
            ? info.refs.map((r) => {
                const ref = refById(r.id);
                return h("span", { class: `ref-chip ${r.auto ? "" : "pinned"}` }, ref && refThumb(ref) ? h("img", { src: refThumb(ref), alt: "" }) : null, r.name);
              })
            : h("span", { class: "muted" }, "ei viitteitä"),
          missingPictures.length ? h("p", { class: "warn" }, `Viitteellä ${missingPictures.map((r) => r.name).join(", ")} ei ole vielä kuvaa: lisää se Viitteet-välilehdellä.`) : null,
        ),
      ),
      h(
        "div",
        { class: "plan-col" },
        mode !== "text2video"
          ? h("div", { class: "plan-step" }, h("ul", { class: "plan-engines" }, (info?.image ?? []).map(engineLine)), promptBlock(i, s, "image", info?.prompts.image))
          : null,
        mode !== "stills"
          ? h("div", { class: "plan-step" }, h("ul", { class: "plan-engines" }, (info?.video ?? []).map(engineLine)), promptBlock(i, s, "video", info?.prompts.video))
          : null,
      ),
    ),
  );
}

export function renderPlan() {
  const p = state.project;
  const data = ensurePlan();
  const byId = new Map((data?.scenes ?? []).map((x) => [x.id, x]));
  const list = scenes();
  const approved = list.filter((s) => s.include !== false && s.approved).length;
  const included = list.filter((s) => s.include !== false).length;
  const imgEngines = p.providers.image.map((c) => `${providerById(c.provider)?.name ?? c.provider} ${c.model}`).join(", ");
  const vidEngines = p.providers.video.map((c) => `${providerById(c.provider)?.name ?? c.provider} ${c.model}`).join(", ");
  const known = new Set(refs().filter((r) => r.media.length).map((r) => r.name.toLowerCase()));
  const noPicture = (p.script?.characters ?? []).map((c) => c.name).filter((n) => n && !known.has(n.toLowerCase()));
  let t = 0;
  return [
    h(
      "div",
      { class: "plan-summary" },
      h(
        "div",
        {},
        h("div", { class: "plan-total" }, data ? `Arvio koko videolle ${money(data.total)}${data.unknownCost ? ` + ${data.unknownCost} työtä ilman hintatietoa` : ""}` : "Lasketaan arviota…"),
        h(
          "div",
          { class: "muted" },
          `${approved}/${included} kohtausta tarkistettu · kuvat: ${p.presets.mode === "text2video" ? "ei käytössä" : imgEngines} · video: ${p.presets.mode === "stills" ? "ei käytössä" : vidEngines}`,
        ),
        h("div", { class: "muted" }, "Arvio on yksi ajokerta ilman uusintoja. Moottorit vaihdetaan API-pinnat-välilehdellä; hinta päivittyy."),
        noPicture.length
          ? h("div", { class: "warn-text" }, `Hahmot ilman viitekuvaa (kuvamalli keksii ulkonäön): ${noPicture.join(", ")}`)
          : null,
      ),
      h(
        "div",
        { class: "plan-actions" },
        h(
          "button",
          { type: "button", class: "btn", onclick: () => setAll(true) },
          "Merkitse kaikki tarkistetuiksi",
        ),
        h(
          "label",
          { class: "field" },
          h("span", {}, "Erän profiili"),
          h(
            "select",
            { onchange: (e) => (state.batchProfile = e.target.value || undefined) },
            [["", "Ei profiilia"], ["draft", "Luonnos (halvin tarkkuus)"], ["final", "Lopullinen"]].map(([v, t]) => h("option", { value: v, selected: (state.batchProfile ?? "") === v }, t)),
          ),
        ),
        h(
          "button",
          { type: "button", class: "btn primary", disabled: approved === 0, onclick: () => runBatch({ onlyApproved: true, profile: state.batchProfile }) },
          approved ? `Tuota tarkistetut (${approved})` : "Tuota tarkistetut",
        ),
      ),
    ),
    renderCosts(),
    renderSoundtrack(data?.soundtrack),
    renderCharacterVoices(data?.voices),
    h(
      "ol",
      { class: "plan-scenes" },
      list.map((s, i) => {
        const card = sceneCard(s, i, byId.get(s.id), t);
        if (s.include !== false) t += s.seconds;
        return card;
      }),
    ),
  ];
}

function setAll(value) {
  editScript((x) => x.scenes.forEach((s) => (s.approved = value)), ["storyboard"]);
}
