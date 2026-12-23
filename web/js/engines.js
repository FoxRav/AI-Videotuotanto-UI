// API surfaces per stage: which provider and model does the script, images, video and voice.
// Text and voice take one provider (radio); images and video can take several (tickboxes),
// each producing its own variant per scene for comparison.
import { api } from "./api.js";
import { h, toast } from "./dom.js";
import { providerById, providers, refresh, setField, state } from "./state.js";

const STAGES = [
  { kind: "text", multi: false, title: "Käsikirjoitus", help: "Kirjoittaa kohtaukset, hahmot ja kertojatekstin." },
  { kind: "image", multi: true, title: "Avainkuvat", help: "Jokaisen valitun pinnan kuva tehdään rinnakkain vertailua varten." },
  { kind: "video", multi: true, title: "Videoklipit", help: "Kuva → video käyttää kohtauksen valittua avainkuvaa." },
  { kind: "audio", multi: false, title: "Kertojaääni", help: "Puhesynteesi kohtausten kertojateksteistä." },
];

function chosen(kind) {
  const v = state.project.providers[kind];
  return Array.isArray(v) ? v : v ? [v] : [];
}

function setChosen(kind, list, multi) {
  const providersCfg = { ...state.project.providers, [kind]: multi ? list : list[0] ?? null };
  setField("providers", providersCfg, ["engines", "inspector"]);
}

async function fetchModels(pid) {
  try {
    const { models } = await api.models(pid);
    state.modelLists[pid] = models;
    toast(`${providerById(pid).name}: ${models.length} mallia`);
    refresh("engines");
  } catch (err) {
    toast(err.message, "error");
  }
}

function priceText(kind, info, model) {
  if (kind === "image" && info.pricePerImage?.[model] !== undefined) return `≈ $${info.pricePerImage[model].toFixed(2)} / kuva`;
  if (kind === "video" && info.pricePerSecond?.[model] !== undefined) return `≈ $${info.pricePerSecond[model].toFixed(2)} / s`;
  return null;
}

function row(stage, p) {
  const info = p.kinds[stage.kind];
  const list = chosen(stage.kind);
  const current = list.find((c) => c.provider === p.id);
  const on = Boolean(current);
  const model = current?.model ?? info.models[0];
  const id = `eng-${stage.kind}-${p.id}`;
  const suggestions = [...new Set([...(info.models ?? []), ...(state.modelLists[p.id] ?? [])])];
  const listId = `models-${stage.kind}-${p.id}`;

  const toggle = (checked) => {
    let next;
    if (stage.multi) {
      next = checked ? [...list, { provider: p.id, model }] : list.filter((c) => c.provider !== p.id);
    } else {
      next = [{ provider: p.id, model, ...(stage.kind === "text" ? { effort: "high" } : {}), ...(stage.kind === "audio" ? { voice: info.voices?.[0] ?? "" } : {}) }];
    }
    setChosen(stage.kind, next, stage.multi);
  };
  const update = (fields) => setChosen(stage.kind, list.map((c) => (c.provider === p.id ? { ...c, ...fields } : c)), stage.multi);

  const caps = [];
  if (stage.kind === "video") {
    caps.push(info.imageToVideo ? "kuva → video" : "vain teksti → video");
    if (info.maxSeconds) caps.push(`max ${info.maxSeconds} s / klippi`);
  }
  const price = priceText(stage.kind, info, model);
  if (price) caps.push(price);

  return h(
    "div",
    { class: `engine ${on ? "on" : ""} ${p.hasKey ? "" : "nokey"}` },
    h(
      "label",
      { class: "engine-head", for: id },
      h("input", { type: stage.multi ? "checkbox" : "radio", name: `eng-${stage.kind}`, id, checked: on, onchange: (e) => toggle(e.target.checked) }),
      h("span", { class: "engine-name" }, p.name),
      h("span", { class: `key-state ${p.hasKey ? "ok" : "missing"}` }, p.hasKey ? (p.envKey ? "avain OK" : "ei avainta tarvita") : "avain puuttuu"),
    ),
    on
      ? h(
          "div",
          { class: "engine-body" },
          h(
            "div",
            { class: "model-row" },
            h("label", { class: "sr-only", for: `${id}-model` }, "Malli"),
            h("input", {
              id: `${id}-model`,
              class: "mono",
              list: listId,
              "data-focus": `${id}-model`,
              value: model,
              spellcheck: "false",
              oninput: (e) => update({ model: e.target.value.trim() }),
            }),
            h("datalist", { id: listId }, suggestions.map((m) => h("option", { value: m }))),
            p.listModels && p.hasKey ? h("button", { type: "button", class: "btn small ghost", onclick: () => fetchModels(p.id) }, "Hae mallit") : null,
          ),
          stage.kind === "text" && p.id === "anthropic"
            ? h(
                "label",
                { class: "field" },
                h("span", {}, "Ajattelun taso"),
                h(
                  "select",
                  { onchange: (e) => update({ effort: e.target.value }) },
                  ["low", "medium", "high", "xhigh", "max"].map((e) => h("option", { value: e, selected: (current.effort ?? "high") === e }, e)),
                ),
              )
            : null,
          stage.kind === "audio" && p.id !== "mock"
            ? h(
                "label",
                { class: "field" },
                h("span", {}, p.id === "elevenlabs" ? "Ääni-ID" : "Ääni"),
                h("input", { class: "mono", list: `voices-${p.id}`, "data-focus": `${id}-voice`, value: current.voice ?? "", oninput: (e) => update({ voice: e.target.value.trim() }) }),
                h("datalist", { id: `voices-${p.id}` }, (info.voices ?? []).map((v) => h("option", { value: v }))),
              )
            : null,
          caps.length ? h("div", { class: "caps" }, caps.join(" · ")) : null,
          !p.hasKey ? h("div", { class: "warn" }, `Lisää ${p.envKey} tiedostoon .env ja paina API-avaimet → Lataa uudelleen.`) : null,
        )
      : h("div", { class: "engine-note" }, p.note),
  );
}

export function renderEngines() {
  const mode = state.project.presets.mode;
  return STAGES.map((stage) => {
    const list = providers().filter((p) => p.kinds[stage.kind]);
    const n = chosen(stage.kind).length;
    let note = null;
    if (stage.kind === "video" && mode === "stills") note = "Tuotantotapa on Still-kuvat + zoom: videomalleja ei käytetä.";
    if (stage.kind === "image" && mode === "text2video") note = "Tuotantotapa on Teksti → video: avainkuvia ei tarvita.";
    return h(
      "section",
      { class: "stage" },
      h("div", { class: "stage-head" }, h("h3", {}, stage.title), h("span", { class: "count" }, stage.multi ? `${n} valittu` : "")),
      h("p", { class: "help" }, stage.help),
      note ? h("p", { class: "warn" }, note) : null,
      h("div", { class: "engines" }, list.map((p) => row(stage, p))),
    );
  });
}
