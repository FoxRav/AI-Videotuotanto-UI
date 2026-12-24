// Inspector: the selected scene's viewer, its references, its variants (images, clips, voice)
// and the tools that make more with any API surface: generate, edit an image, edit a video
// (video → video), extend a video. Every tool has an editable prompt or instruction.
import { api, fileUrl } from "./api.js";
import { h } from "./dom.js";
import { refThumb } from "./refs.js";
import {
  assets,
  editScript,
  mentions,
  providerById,
  providers,
  refById,
  refresh,
  refs,
  scene,
  sceneRefs,
  sceneText,
  scenes,
  start,
  state,
} from "./state.js";

const STATUS_WORD = { queued: "jonossa", running: "työssä", done: "valmis", error: "virhe" };
const OP_WORD = { edit: "muokkaus", extend: "jatko", import: "tuotu", lipsync: "huulisynkka" };
const PROFILE_WORD = { draft: "Luonnos", final: "Lopullinen" };
const REVIEW_WORD = { approved: "Hyväksytty", rejected: "Hylätty" };

/** Resolutions the catalog lists for a video model, cheapest first (one standard 720p otherwise). */
function resolutions(info, model) {
  const table = info?.kinds?.video?.resolutions?.[model];
  if (table) return Object.entries(table).map(([resolution, price]) => ({ resolution, price }));
  const price = info?.kinds?.video?.pricePerSecond?.[model];
  return [{ resolution: "720p", price: info?.id === "mock" ? 0 : (price ?? null) }];
}
const OPS = {
  image: [
    ["generate", "Uusi kuva"],
    ["edit", "Muokkaa valittua"],
  ],
  video: [
    ["generate", "Luo klippi"],
    ["edit", "Muokkaa videota"],
    ["extend", "Jatka videota"],
  ],
  audio: [["generate", "Kertojaääni"]],
};

const prompts = new Map(); // key -> { image, video, videoText }
const custom = new Map(); // `${sceneId}:${kind}[:op]` -> edited prompt text
const pickers = new Map(); // `${kind}:${op}` -> { provider, model, voice }
const opOf = new Map(); // kind -> current op
const editOpts = new Map(); // `${sceneId}:${op}` -> { source, start, length, addSeconds }

function promptKey(s) {
  const p = state.project;
  return `${s.id}|${JSON.stringify(p.presets)}|${JSON.stringify(s)}|${JSON.stringify(p.script.characters)}|${p.script.styleBible}`;
}

function ensurePrompts(s) {
  const key = promptKey(s);
  if (prompts.has(key)) return prompts.get(key);
  prompts.set(key, null);
  api
    .prompts(state.project.id, s.id)
    .then((r) => {
      prompts.set(key, r);
      refresh("inspector");
    })
    .catch(() => {});
  return null;
}

function pickDone(list, id) {
  return list?.find((x) => x.id === id && x.status === "done") ?? list?.find((x) => x.status === "done") ?? null;
}

function viewer(s) {
  const a = assets(s.id);
  const pid = state.project.id;
  const mode = state.project.presets.mode;
  const video = mode === "stills" ? null : pickDone(a.videos, a.selected?.video);
  const image = pickDone(a.images, a.selected?.image);
  const ratio = state.project.presets.format.replace(":", " / ");
  let media;
  if (video) media = h("video", { src: fileUrl(pid, video.file), controls: true, playsinline: true, preload: "metadata", poster: image ? fileUrl(pid, image.file) : null });
  else if (image) media = h("img", { src: fileUrl(pid, image.file), alt: `Kohtauksen avainkuva: ${s.title}` });
  else media = h("div", { class: "viewer-empty" }, "Ei vielä kuvaa tai klippiä");
  return h("div", { class: "viewer", style: `aspect-ratio: ${ratio}` }, media);
}

// --- references -------------------------------------------------------------------------------

function setSceneRefs(sceneId, fn) {
  editScript((x) => fn(x.scenes.find((y) => y.id === sceneId)), ["storyboard", "inspector", "refs"]);
}

function refsSection(s) {
  const active = sceneRefs(s);
  const text = sceneText(s);
  const off = (s.refOff ?? []).map(refById).filter((r) => r && mentions(text, r.name));
  const addable = refs().filter((r) => !active.some((a) => a.ref.id === r.id));
  return h(
    "details",
    { class: "insp-section", open: true, dataset: { key: "insp-refs" } },
    h("summary", {}, `Viitteet (${active.length})`),
    active.length
      ? h(
          "ul",
          { class: "ref-active" },
          active.map(({ ref, auto }) =>
            h(
              "li",
              { class: "ref-chip big" },
              refThumb(ref) ? h("img", { src: refThumb(ref), alt: "" }) : null,
              h("span", { class: "mono" }, ref.name),
              h("span", { class: "muted" }, auto ? "tekstistä" : "kiinnitetty"),
              h(
                "button",
                {
                  type: "button",
                  class: "btn small ghost",
                  "aria-label": `Poista viite ${ref.name} tästä kohtauksesta`,
                  onclick: () =>
                    setSceneRefs(s.id, (sc) => {
                      if (auto) sc.refOff = [...new Set([...(sc.refOff ?? []), ref.id])];
                      else sc.refIds = (sc.refIds ?? []).filter((id) => id !== ref.id);
                    }),
                },
                "✕",
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, refs().length ? "Kohtauksen teksti ei mainitse yhtään viitettä." : "Viitevarasto on tyhjä (Viitteet-välilehti)."),
    off.length
      ? h(
          "p",
          { class: "muted" },
          "Pois päältä: ",
          off.map((r) =>
            h("button", { type: "button", class: "btn small ghost", onclick: () => setSceneRefs(s.id, (sc) => (sc.refOff = (sc.refOff ?? []).filter((id) => id !== r.id))) }, `${r.name} · palauta`),
          ),
        )
      : null,
    addable.length
      ? h(
          "label",
          { class: "field" },
          h("span", { class: "muted" }, "Kiinnitä"),
          h(
            "select",
            {
              onchange: (e) => {
                const id = e.target.value;
                if (id) setSceneRefs(s.id, (sc) => (sc.refIds = [...new Set([...(sc.refIds ?? []), id])]));
              },
            },
            h("option", { value: "" }, "valitse viite…"),
            addable.map((r) => h("option", { value: r.id }, r.name)),
          ),
        )
      : null,
  );
}

// --- generators -------------------------------------------------------------------------------

function chosenFor(kind) {
  const v = state.project.providers[kind];
  return Array.isArray(v) ? v : v ? [v] : [];
}

/** What the provider can do for this kind and op (null = not supported). */
function capsFor(p, kind, op) {
  const k = p.kinds[kind];
  if (!k) return null;
  if (op === "generate") return k;
  if (kind === "image") return k.edit ? k : null;
  return k[op] ?? null;
}

function picker(kind, op) {
  const saved = pickers.get(`${kind}:${op}`);
  const options = providers().filter((p) => capsFor(p, kind, op));
  if (saved && options.some((p) => p.id === saved.provider)) return { cur: saved, options };
  const chosen = chosenFor(kind).find((c) => options.some((p) => p.id === c.provider));
  const first = options.find((p) => p.hasKey && p.id !== "mock") ?? options[0];
  const prov = op === "generate" && chosen ? providerById(chosen.provider) : (chosen && providerById(chosen.provider)) || first;
  if (!prov) return { cur: null, options };
  const caps = capsFor(prov, kind, op);
  const model = op === "generate" && chosen?.provider === prov.id ? chosen.model : (caps.models ?? prov.kinds[kind].models)[0];
  return { cur: { provider: prov.id, model, voice: chosen?.voice }, options };
}

function opSwitch(kind) {
  const ops = OPS[kind];
  if (ops.length < 2) return null;
  const cur = opOf.get(kind) ?? "generate";
  return h(
    "div",
    { class: "op-switch", role: "group", "aria-label": "Toiminto" },
    ops.map(([id, label]) =>
      h("button", { type: "button", class: `btn small ${cur === id ? "on" : "ghost"}`, "aria-pressed": String(cur === id), onclick: () => (opOf.set(kind, id), refresh("inspector")) }, label),
    ),
  );
}

function videoSources(s) {
  const a = assets(s.id);
  const out = [];
  a.videos
    .filter((v) => v.status === "done")
    .forEach((v, i) => {
      const prov = v.provider === "import" ? `tuotu: ${v.model}` : (providerById(v.provider)?.name ?? v.provider);
      out.push({ value: `asset:${v.id}`, label: `Klippi ${i + 1} · ${prov}${OP_WORD[v.op] && v.op !== "import" ? ` (${OP_WORD[v.op]})` : ""}${v.duration ? ` · ${v.duration.toFixed(1)} s` : ""}`, duration: v.duration, selected: a.selected?.video === v.id });
    });
  for (const r of refs()) {
    const m = r.media.find((x) => x.type === "video");
    if (m) out.push({ value: `ref:${r.id}`, label: `Viitevideo ${r.name}${m.duration ? ` · ${m.duration.toFixed(1)} s` : ""}`, duration: m.duration });
  }
  return out;
}

function refsNote(kind, op, cur, s) {
  const active = sceneRefs(s);
  if (!active.length || op === "extend") return null;
  const names = active.map((x) => x.ref.name).join(", ");
  const info = providerById(cur.provider);
  let ok;
  if (kind === "image") ok = Boolean(info?.kinds.image?.refs);
  else if (op === "edit") ok = cur.provider === "google" || cur.provider === "mock" || (cur.provider === "runway" && cur.model.startsWith("gemini_omni_flash"));
  else ok = Boolean(info?.kinds.video?.refs);
  if (kind === "video" && op === "generate" && state.project.presets.mode === "image2video" && !ok) return h("p", { class: "muted" }, `Viitteet (${names}) kulkevat avainkuvan mukana.`);
  return ok
    ? h("p", { class: "muted" }, `Viitekuvat mukaan: ${names}${info?.kinds[kind]?.refs ? ` (enintään ${info.kinds[kind].refs} kuvaa)` : ""}`)
    : h("p", { class: "warn" }, `${info?.name ?? cur.provider} ei ota viitekuvia tähän: ${names} kuvataan vain sanoin.`);
}

function generator(kind, s) {
  const op = opOf.get(kind) ?? "generate";
  const { cur, options } = picker(kind, op);
  if (!cur) return h("div", { class: "generator" }, opSwitch(kind), h("p", { class: "warn" }, "Yksikään API-pinta ei tue tätä toimintoa."));
  const info = providerById(cur.provider);
  const caps = capsFor(info, kind, op);
  const mode = state.project.presets.mode;
  const a = assets(s.id);
  const pid = state.project.id;

  // Prompt: automatic for generation, the user's own instruction for edits.
  const auto = op === "generate" ? ensurePrompts(s) : null;
  const autoText = op !== "generate" ? "" : kind === "image" ? auto?.image : kind === "video" ? (mode === "image2video" ? auto?.video : auto?.videoText) : s.narration;
  const ck = op === "generate" ? `${s.id}:${kind}` : `${s.id}:${kind}:${op}`;
  const edited = custom.has(ck);
  const text = edited ? custom.get(ck) : (autoText ?? "");
  const voice = cur.voice ?? info?.kinds.audio?.voices?.[0] ?? "";
  const models = [...new Set([...(caps.models ?? info.kinds[kind].models ?? []), ...(op === "generate" ? (state.modelLists[cur.provider] ?? []) : [])])];

  // Edit/extend sources.
  const eo = editOpts.get(`${s.id}:${op}`) ?? {};
  const setEo = (patch) => editOpts.set(`${s.id}:${op}`, { ...eo, ...patch });
  const sources = kind === "video" && op !== "generate" ? videoSources(s) : [];
  const source = sources.find((x) => x.value === eo.source) ?? sources.find((x) => x.selected) ?? sources[0] ?? null;
  const editImage = kind === "image" && op === "edit" ? pickDone(a.images, a.selected?.image) : null;

  let blocked = null;
  if (kind === "video" && op === "generate" && mode === "image2video" && !a.images.some((x) => x.status === "done") && cur.provider !== "mock") blocked = "Tee ensin avainkuva.";
  if (kind === "image" && op === "edit" && !editImage) blocked = "Tee tai tuo ensin kuva, jota muokataan.";
  if (kind === "video" && op !== "generate" && !source) blocked = "Ei lähdevideota: tee klippi, tuo tiedosto tai lisää video viitteisiin.";
  if (op !== "generate" && !text.trim()) blocked ??= "Kirjoita ohje.";

  const label = {
    "image:generate": "Luo kuva",
    "image:edit": "Muokkaa kuvaa",
    "video:generate": "Luo klippi",
    "video:edit": "Muokkaa videota",
    "video:extend": "Jatka videota",
    "audio:generate": "Luo kertojaääni",
  }[`${kind}:${op}`];
  const promptLabel = op === "edit" ? "Muutosohje" : op === "extend" ? "Mitä jatkossa tapahtuu" : kind === "audio" ? "Teksti" : "Kehote";
  const placeholder =
    op === "edit"
      ? kind === "video"
        ? "Esim. Auto on punainen Ferrari 458. Kaikki muu pysyy ennallaan."
        : "Esim. Vaihda takki punaiseksi, säilytä kasvot ja tausta."
      : op === "extend"
        ? "Esim. Auto kaartaa vasemmalle ja katoaa mutkan taakse."
        : auto === null && kind !== "audio"
          ? "Kootaan kehotetta…"
          : "";

  return h(
    "div",
    { class: "generator" },
    opSwitch(kind),
    h(
      "div",
      { class: "gen-row" },
      h("label", { class: "sr-only", for: `gen-${kind}-prov` }, "API-pinta"),
      h(
        "select",
        {
          id: `gen-${kind}-prov`,
          onchange: (e) => {
            const p = providerById(e.target.value);
            const c = capsFor(p, kind, op);
            pickers.set(`${kind}:${op}`, { provider: p.id, model: (c.models ?? p.kinds[kind].models)[0], voice: p.kinds[kind].voices?.[0] ?? "" });
            refresh("inspector");
          },
        },
        options.map((p) => h("option", { value: p.id, selected: p.id === cur.provider }, `${p.name}${p.hasKey ? "" : " (ei avainta)"}`)),
      ),
      h("label", { class: "sr-only", for: `gen-${kind}-model` }, "Malli"),
      h("input", {
        id: `gen-${kind}-model`,
        class: "mono",
        "data-focus": `gen-${kind}-${op}-model`,
        list: `gen-${kind}-models`,
        value: cur.model,
        spellcheck: "false",
        oninput: (e) => pickers.set(`${kind}:${op}`, { ...cur, model: e.target.value.trim() }),
      }),
      h("datalist", { id: `gen-${kind}-models` }, models.map((m) => h("option", { value: m }))),
    ),
    kind === "audio" && cur.provider !== "mock"
      ? h("input", { class: "mono", "aria-label": "Ääni", "data-focus": "gen-voice", value: voice, oninput: (e) => pickers.set(`${kind}:${op}`, { ...cur, voice: e.target.value.trim() }) })
      : null,
    caps.note ? h("p", { class: "warn" }, caps.note) : null,
    (kind === "video" || kind === "image") && op !== "extend" ? profileControls(kind, op, cur, info, s) : null,
    editImage
      ? h("div", { class: "edit-source" }, h("img", { src: fileUrl(pid, editImage.file), alt: "" }), h("span", { class: "muted" }, "Muokataan käytössä olevaa kuvaa. Valitse toinen versio Käytä tätä -napilla."))
      : null,
    kind === "video" && op !== "generate" && source
      ? h(
          "div",
          { class: "edit-opts" },
          h(
            "label",
            { class: "field col" },
            h("span", {}, "Lähdevideo"),
            h("select", { onchange: (e) => (setEo({ source: e.target.value }), refresh("inspector")) }, sources.map((x) => h("option", { value: x.value, selected: x.value === source.value }, x.label))),
          ),
          op === "edit"
            ? h(
                "div",
                { class: "edit-range" },
                h("label", { class: "field" }, h("span", {}, "Alku s"), h("input", { type: "number", min: 0, step: 0.1, "data-focus": "eo-start", value: eo.start ?? 0, oninput: (e) => setEo({ start: Number(e.target.value) || 0 }) })),
                h(
                  "label",
                  { class: "field" },
                  h("span", {}, "Kesto s"),
                  h("input", { type: "number", min: 0.5, step: 0.1, "data-focus": "eo-length", value: eo.length ?? "", placeholder: String(caps.maxSeconds), oninput: (e) => setEo({ length: Number(e.target.value) || null }) }),
                ),
                h("span", { class: "muted" }, `enintään ${caps.maxSeconds} s${source.duration && source.duration > caps.maxSeconds ? `, lähde ${source.duration.toFixed(1)} s rajataan` : ""}`),
              )
            : h(
                "label",
                { class: "field" },
                h("span", {}, "Lisää sekunteja"),
                h("input", { type: "number", min: 1, max: caps.maxAdd, "data-focus": "eo-add", value: eo.addSeconds ?? Math.min(5, caps.maxAdd), oninput: (e) => setEo({ addSeconds: Number(e.target.value) || 1 }) }),
                h("span", { class: "muted" }, `1–${caps.maxAdd} s, lähde enintään ${caps.maxInput} s`),
              ),
        )
      : null,
    h(
      "label",
      { class: "field col" },
      h("span", {}, promptLabel, op === "generate" ? h("span", { class: "legend-note" }, edited ? " · muokattu" : " · automaattinen") : null),
      h("textarea", {
        rows: kind === "audio" ? 3 : op === "generate" ? 6 : 3,
        class: "prompt",
        "data-focus": `prompt-${kind}-${op}`,
        value: text,
        placeholder,
        oninput: (e) => {
          const had = Boolean(custom.get(ck)?.trim());
          custom.set(ck, e.target.value);
          if (op !== "generate" && had !== Boolean(e.target.value.trim())) refresh("inspector");
        },
      }),
    ),
    refsNote(kind, op, cur, s),
    h(
      "div",
      { class: "gen-actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn primary",
          disabled: Boolean(blocked),
          onclick: () => {
            const body = { provider: cur.provider, model: cur.model, op };
            if (cur.profile) body.profile = cur.profile;
            if (kind === "video" && op === "generate" && cur.resolution) body.resolution = cur.resolution;
            if (kind === "audio") Object.assign(body, { voice, text: custom.get(ck) ?? "" });
            else if (op !== "generate" || edited) body.prompt = custom.get(ck);
            if (kind === "image" && op === "edit") body.sourceId = editImage.id;
            if (kind === "video" && op !== "generate") {
              const [type, id] = source.value.split(":");
              body[type === "ref" ? "refId" : "assetId"] = id;
              if (op === "edit") Object.assign(body, { start: eo.start ?? 0, length: eo.length ?? null });
              else body.addSeconds = eo.addSeconds ?? Math.min(5, caps.maxAdd);
            }
            start(() => api.generate(state.project.id, s.id, kind, body), `${label}: jonossa`);
          },
        },
        label,
      ),
      op === "generate" && edited ? h("button", { type: "button", class: "btn ghost small", onclick: () => (custom.delete(ck), refresh("inspector")) }, "Palauta automaattinen") : null,
      blocked ? h("span", { class: "muted" }, blocked) : null,
    ),
  );
}

/**
 * Draft or final, and for a clip the resolution. A draft is a cheap preview to choose from; a
 * final is made from an approved draft with "Tee lopullinen" (or directly, when chosen here).
 */
function profileControls(kind, op, cur, info, s) {
  const set = (patch) => (pickers.set(`${kind}:${op}`, { ...cur, ...patch }), refresh("inspector"));
  const res = kind === "video" && op === "generate" ? resolutions(info, cur.model) : [];
  const chosen = res.find((r) => r.resolution === cur.resolution) ?? (cur.profile === "draft" ? res[0] : res.at(-1));
  const secs = s.seconds;
  return h(
    "div",
    { class: "gen-row profile-row" },
    h(
      "label",
      { class: "field" },
      h("span", {}, "Profiili"),
      h(
        "select",
        { onchange: (e) => set({ profile: e.target.value || undefined, resolution: undefined }) },
        [["", "Ei profiilia"], ["draft", "Luonnos (edullinen esikatselu)"], ["final", "Lopullinen"]].map(([v, t]) => h("option", { value: v, selected: (cur.profile ?? "") === v }, t)),
      ),
    ),
    res.length > 1
      ? h(
          "label",
          { class: "field" },
          h("span", {}, "Tarkkuus"),
          h(
            "select",
            { onchange: (e) => set({ resolution: e.target.value }) },
            res.map((r) => h("option", { value: r.resolution, selected: r.resolution === chosen?.resolution }, `${r.resolution}${r.price === null ? "" : ` · ${(r.price * secs).toFixed(2)}`}`)),
          ),
        )
      : null,
  );
}

// --- variants ---------------------------------------------------------------------------------

function variants(kind, s) {
  const a = assets(s.id);
  const list = { image: a.images, video: a.videos, audio: a.audio }[kind];
  const sel = a.selected?.[kind];
  const pid = state.project.id;
  if (!list.length) return h("p", { class: "muted" }, "Ei vielä versioita.");
  return h(
    "ul",
    { class: `variants ${kind}` },
    list.map((x) => {
      const prov = x.provider === "import" ? null : providerById(x.provider);
      const isSel = sel === x.id;
      const progress = x.status === "running" && x.progress ? ` ${x.progress} s` : "";
      const fit = kind === "video" && x.status === "done" && x.duration && Math.abs(x.duration - s.seconds) >= 0.5;
      return h(
        "li",
        { class: `variant ${x.status} ${isSel ? "chosen" : ""}` },
        x.status === "done" && kind === "image"
          ? h("button", { type: "button", class: "variant-media", "aria-label": "Valitse tämä kuva", onclick: () => choose(kind, s.id, x.id) }, h("img", { src: fileUrl(pid, x.file), alt: "", loading: "lazy" }))
          : null,
        x.status === "done" && kind === "video" ? h("video", { class: "variant-media", src: fileUrl(pid, x.file), muted: true, preload: "metadata", controls: true }) : null,
        x.status === "done" && kind === "audio" ? h("audio", { src: fileUrl(pid, x.file), controls: true, preload: "none" }) : null,
        x.status !== "done" ? h("div", { class: "variant-state" }, `${STATUS_WORD[x.status]}${progress}`) : null,
        h(
          "div",
          { class: "variant-meta" },
          OP_WORD[x.op] ? h("span", { class: "op-tag" }, OP_WORD[x.op]) : null,
          x.profile ? h("span", { class: `op-tag profile-${x.profile}` }, PROFILE_WORD[x.profile]) : null,
          REVIEW_WORD[x.review?.state] ? h("span", { class: `review-tag ${x.review.state}`, title: x.review.reason || "" }, REVIEW_WORD[x.review.state]) : null,
          x.params?.resolution ? h("span", {}, x.params.resolution) : null,
          h("span", {}, prov?.name ?? (x.provider === "import" ? x.model : x.provider)),
          x.provider !== "import" ? h("span", { class: "mono" }, x.model) : null,
          x.cost ? h("span", {}, `≈ $${x.cost.toFixed(2)}`) : null,
          x.duration ? h("span", {}, `${x.duration.toFixed(1)} s`) : null,
          x.refs?.length ? h("span", {}, `viitteet: ${x.refs.join(", ")}`) : null,
          x.source?.label ? h("span", {}, `lähde: ${x.source.label}`) : null,
        ),
        x.op === "edit" || x.op === "extend" ? h("div", { class: "variant-prompt" }, x.prompt) : null,
        x.review?.state === "rejected" && x.review.reason ? h("div", { class: "muted" }, `Hylkäyksen syy: ${x.review.reason}`) : null,
        kind === "video" ? compare(x, list, s) : null,
        x.note ? h("div", { class: "muted" }, x.note) : null,
        x.error ? h("div", { class: "error-line" }, x.error) : null,
        h(
          "div",
          { class: "variant-tools" },
          x.status === "done"
            ? h("button", { type: "button", class: `btn small ${isSel ? "on" : "ghost"}`, "aria-pressed": String(isSel), onclick: () => choose(kind, s.id, x.id) }, isSel ? "Käytössä" : "Käytä tätä")
            : null,
          fit
            ? h(
                "button",
                { type: "button", class: "btn small ghost", title: `Kohtauksen kesto ${s.seconds} s → ${Math.round(x.duration)} s`, onclick: () => editScript((y) => (y.scenes.find((z) => z.id === s.id).seconds = Math.max(1, Math.round(x.duration))), ["storyboard", "timeline", "inspector"]) },
                "Sovita kesto",
              )
            : null,
          x.status === "done" ? reviewButtons(kind, s, x) : null,
          kind === "video" && x.status === "done" && x.profile === "draft" && x.op === "generate" && x.review?.state === "approved"
            ? h("button", { type: "button", class: "btn small", title: "Sama kehote, avainkuva ja viitteet uudelleen lopullisella tarkkuudella. Tulos on uusi otos, ei sama video isompana.", onclick: () => makeFinal(s, x) }, "Tee lopullinen")
            : null,
          kind === "video" && x.status === "done" && x.op !== "lipsync" && hasOwnVoice(s)
            ? h("button", { type: "button", class: "btn small ghost", title: "Klipin henkilön suu seuraa omaa äänitystäsi (ElevenLabs Lipsync)", onclick: () => lipsync(s.id, x.id) }, "Huulisynkka")
            : null,
          x.status === "done" || x.status === "error"
            ? h("button", { type: "button", class: "btn small ghost danger-text", onclick: () => confirm("Poistetaanko tämä versio?") && remove(s.id, x.id) }, "Poista")
            : null,
        ),
      );
    }),
  );
}

const hasOwnVoice = (s) => (s.dialogue ?? []).some((d) => d.voice?.file && !d.voice.generated);

function reviewButtons(kind, s, x) {
  const st = x.review?.state ?? "pending";
  const set = (review, reason = "") => start(() => api.review(state.project.id, s.id, x.id, { state: review, reason }));
  return [
    st !== "approved" ? h("button", { type: "button", class: "btn small ghost", onclick: () => set("approved") }, "Hyväksy") : null,
    st !== "rejected"
      ? h(
          "button",
          { type: "button", class: "btn small ghost", onclick: () => {
            const reason = window.prompt("Hylkäyksen syy (näkyy otoksessa ja tuotantoraportissa):", "");
            if (reason !== null) set("rejected", reason.trim());
          } },
          "Hylkää",
        )
      : null,
    st !== "pending" ? h("button", { type: "button", class: "btn small ghost", title: "Takaisin arvioimattomaksi", onclick: () => set("pending") }, "Palauta") : null,
  ];
}

/** A final next to the draft it was made from, played together on request. */
function compare(x, list, s) {
  const parent = x.parentId ? list.find((y) => y.id === x.parentId && y.status === "done") : null;
  if (!parent || x.status !== "done" || !parent.file) return null;
  const pid = state.project.id;
  const idx = list.indexOf(parent) + 1;
  let left;
  let right;
  return h(
    "div",
    { class: "compare" },
    h("div", { class: "compare-pair" },
      h("figure", {}, (left = h("video", { src: fileUrl(pid, parent.file), muted: true, preload: "metadata" })), h("figcaption", {}, `Pohja: klippi ${idx}${parent.profile ? ` · ${PROFILE_WORD[parent.profile]}` : ""}${parent.params?.resolution ? ` · ${parent.params.resolution}` : ""}`)),
      h("figure", {}, (right = h("video", { src: fileUrl(pid, x.file), muted: true, preload: "metadata" })), h("figcaption", {}, `Tämä${x.params?.resolution ? ` · ${x.params.resolution}` : ""}`)),
    ),
    h("button", { type: "button", class: "btn small ghost", onclick: () => {
      for (const v of [left, right]) {
        v.currentTime = 0;
        v.play().catch(() => {});
      }
    } }, "Toista rinnakkain"),
  );
}

async function makeFinal(s, draft) {
  const info = providerById(draft.provider);
  const res = resolutions(info, draft.model);
  const best = res.at(-1);
  const price = best.price === null ? "hinta ei tiedossa" : `≈ ${(best.price * s.seconds).toFixed(2)}`;
  if (!confirm(`Lopullinen versio: ${info?.name ?? draft.provider} ${draft.model}, ${best.resolution}, ${s.seconds} s (${price}).\n\nSama kehote, avainkuva ja viitteet kuin luonnoksessa. Malli ei ota siementä, joten tulos on uusi otos eikä sama video isompana.\n\nKäynnistetäänkö?`)) return;
  await start(() => api.generate(state.project.id, s.id, "video", { op: "final", parentId: draft.id, resolution: best.resolution }), "Lopullinen versio jonossa");
}

/** Asks the server for the price first (it refuses without confirmCost), then runs on a yes. */
async function lipsync(sceneId, assetId) {
  const pid = state.project.id;
  try {
    await api.lipsync(pid, sceneId, assetId, false);
  } catch (err) {
    if (!/vahvista kustannus/.test(err.message)) return start(() => Promise.reject(err));
    if (!window.confirm(`${err.message.replace(/: vahvista kustannus ensin\.?$/, ".")} Jatketaanko?`)) return null;
  }
  return start(() => api.lipsync(pid, sceneId, assetId, true), "Huulisynkka käynnistyi");
}

async function choose(kind, sceneId, assetId) {
  await start(() => api.select(state.project.id, sceneId, kind, assetId));
}

async function remove(sceneId, assetId) {
  await start(() => api.deleteAsset(state.project.id, sceneId, assetId), "Versio poistettu");
}

function section(kind, title, s) {
  return h("details", { class: "insp-section", open: true, dataset: { key: `insp-${kind}` } }, h("summary", {}, title), variants(kind, s), generator(kind, s));
}

function importButton(s) {
  const id = `scene-upload-${s.id}`;
  return [
    h("label", { class: "btn small", for: id, title: "Oma kuva tai video tämän kohtauksen versioksi" }, "Tuo tiedosto"),
    h("input", {
      id,
      type: "file",
      class: "sr-only",
      accept: "image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm,.mkv",
      onchange: (e) => {
        const f = e.target.files[0];
        if (f) start(() => api.uploadToScene(state.project.id, s.id, f), `${f.name} tuotu`);
      },
    }),
  ];
}

export function renderInspector() {
  const s = scene();
  if (!state.project?.script || !s) {
    return h("div", { class: "insp-empty" }, h("p", {}, "Valitse kohtaus nähdäksesi sen kuvat, klipit ja äänen."));
  }
  const idx = scenes().findIndex((x) => x.id === s.id);
  const mode = state.project.presets.mode;
  const narr = state.project.presets.sound?.includes("narration");
  const a = assets(s.id);
  const hasVideos = a.videos.length > 0;
  return [
    h("div", { class: "insp-head" }, h("span", { class: "scene-no" }, String(idx + 1).padStart(2, "0")), h("h2", {}, s.title), h("span", { class: "muted" }, `${s.seconds} s`), importButton(s)),
    viewer(s),
    refsSection(s),
    mode !== "text2video" || a.images.length ? section("image", "Avainkuvat", s) : null,
    mode !== "stills" || hasVideos ? section("video", "Videoklipit", s) : null,
    narr || s.narration ? section("audio", "Kertojaääni", s) : null,
  ];
}
