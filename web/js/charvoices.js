// "Hahmojen äänet" in the production plan: which engine and voice speaks each script character,
// with a digital colour and stereo place. Creating the voices shows the characters and the
// estimate first; the colour can be redone for free from the kept raw takes.
import { api } from "./api.js";
import { h, toast } from "./dom.js";
import { editScript, money, refresh, start, state } from "./state.js";

const ENGINES = [
  { provider: "", label: "Ei ääntä (oma äänitys tai ei puhetta)" },
  { provider: "mock", label: "Testitila (ilmainen piippaus)", model: "mock-tone" },
  { provider: "elevenlabs", label: "ElevenLabs", model: "eleven_v4" },
];
const MODELS = ["eleven_v4", "eleven_v3", "eleven_multilingual_v2", "eleven_flash_v2_5"];
const FX_NAMES = {
  crystal: "Kristalli (kirkas, kimalteleva)",
  calm: "Rauhallinen (pehmeä)",
  warm: "Lämmin (hehku)",
  deep: "Syvä (vellova)",
  none: "Ei käsittelyä",
};

let elVoices = null; // ElevenLabs ready-made voices, fetched once
let elError = "";
let loading = false;

function loadVoices() {
  if (elVoices || loading) return;
  loading = true;
  api
    .elevenVoices()
    .then((r) => (elVoices = r.voices))
    .catch((err) => (elError = err.message))
    .finally(() => {
      loading = false;
      refresh("storyboard");
    });
}

function setVoice(i, patch, redraw = false) {
  editScript((x) => {
    const c = x.characters[i];
    const next = { ...(c.voice ?? {}), ...patch };
    if (!next.provider) c.voice = null; // null, not missing: an older page's save keeps a missing one
    else c.voice = next;
  }, redraw ? ["storyboard"] : []);
}

function characterRow(c, i, fx) {
  const v = c.voice ?? {};
  const engine = ENGINES.find((e) => e.provider === (v.provider ?? "")) ?? ENGINES[0];
  if (v.provider === "elevenlabs") loadVoices();
  const voiceSelect =
    v.provider === "elevenlabs"
      ? elVoices
        ? h(
            "select",
            { "aria-label": `${c.name}: ääni`, onchange: (e) => setVoice(i, { voiceId: e.target.value, voiceName: e.target.selectedOptions[0].textContent }, true) },
            h("option", { value: "" }, "Valitse ääni…"),
            elVoices.map((x) => h("option", { value: x.id, selected: x.id === v.voiceId }, x.name)),
          )
        : h("span", { class: elError ? "error-line" : "muted" }, elError || "haetaan ääniä…")
      : v.provider === "mock"
        ? h("span", { class: "muted" }, "testiääni")
        : null;
  return h(
    "li",
    { class: "cv-row" },
    h("strong", {}, c.name),
    h(
      "select",
      {
        "aria-label": `${c.name}: puhemoottori`,
        onchange: (e) => {
          const en = ENGINES.find((x) => x.provider === e.target.value);
          setVoice(i, { provider: en.provider, model: en.model, voiceId: en.provider === "mock" ? "mock" : "", fx: v.fx ?? "calm", pan: v.pan ?? 0 }, true);
        },
      },
      ENGINES.map((e) => h("option", { value: e.provider, selected: e === engine }, e.label)),
    ),
    voiceSelect,
    v.provider === "elevenlabs"
      ? h("select", { "aria-label": `${c.name}: malli`, onchange: (e) => setVoice(i, { model: e.target.value }, true) }, MODELS.map((m) => h("option", { value: m, selected: m === v.model }, m)))
      : null,
    v.provider
      ? h(
          "select",
          { "aria-label": `${c.name}: digitaalinen sävy`, onchange: (e) => setVoice(i, { fx: e.target.value }, true) },
          Object.entries(fx).map(([k, name]) => h("option", { value: k, selected: k === (v.fx ?? "calm") }, name)),
        )
      : null,
    v.provider
      ? h(
          "label",
          { class: "secs" },
          "vasen",
          h("input", { type: "range", min: -1, max: 1, step: 0.1, value: v.pan ?? 0, "aria-label": `${c.name}: paikka stereokuvassa`, onchange: (e) => setVoice(i, { pan: Number(e.target.value) }) }),
          "oikea",
        )
      : null,
  );
}

async function create(plan) {
  if (!plan.items.length) return;
  if (plan.paid) {
    const who = [...new Set(plan.items.map((x) => x.speaker))].join(", ");
    const ok = window.confirm(`Luodaan ${plan.items.length} repliikkiä (${who}), ${plan.chars} merkkiä. Arvio ${money(plan.cost)}${plan.unknownCost ? " + hinnattomat" : ""}. ElevenLabsissa kuluu ensin tilauksen merkkikiintiö. Jatketaanko?`);
    if (!ok) return;
  }
  await start(async () => {
    const r = await api.generateVoices(state.project.id, { confirmCost: plan.paid });
    if (r.errors?.length) toast(`Osa äänistä epäonnistui: ${r.errors.join(" | ")}`, "error");
    return r;
  }, "Hahmojen äänet luotu");
}

export function renderCharacterVoices(plan, fx = FX_NAMES) {
  const chars = state.project.script?.characters ?? [];
  if (!chars.length) return null;
  const hasGenerated = (state.project.script.scenes ?? []).some((s) => (s.dialogue ?? []).some((d) => d.voice?.generated || d.layers?.length));
  const items = plan?.items ?? [];
  return h(
    "section",
    { class: "soundtrack", "aria-label": "Hahmojen äänet" },
    h("h3", {}, "Hahmojen äänet"),
    h("p", { class: "muted" }, "Hahmo, jolle on valittu ääni, puhuu repliikkinsä sillä. Yhteishuudossa (puhuja ”Kaikki yhdessä”) jokainen äänellinen hahmo sanoo saman lauseen sinun äänityksesi alla ja lopettaa samaan aikaan kuin sinä."),
    h(
      "label",
      { class: "cv-polish" },
      h("span", {}, "Omat äänitykset viennissä"),
      h(
        "select",
        {
          "aria-label": "Omien äänitysten käsittely viennissä",
          onchange: (e) => editScript((x) => (x.voicePolish = e.target.value || undefined), []),
        },
        [
          ["", "Ennallaan"],
          ["studio", "Studiokäsittely: kirkkaus, ilmavuus ja tasaisuus"],
        ].map(([v, t]) => h("option", { value: v, selected: (state.project.script.voicePolish ?? "") === v }, t)),
      ),
    ),
    h("ul", { class: "cv-list" }, chars.map((c, i) => characterRow(c, i, fx))),
    h(
      "div",
      { class: "plan-actions" },
      h(
        "span",
        {},
        items.length ? `Luomatta ${items.length} repliikkiä, ${plan.chars} merkkiä, ${money(plan.cost)}` : "Kaikilla äänellisillä repliikeillä on ääni.",
      ),
      h("button", { type: "button", class: "btn primary", disabled: !items.length, onclick: () => create(plan) }, "Luo hahmojen äänet"),
      h(
        "button",
        { type: "button", class: "btn", disabled: !hasGenerated, onclick: () => start(() => api.recolourVoices(state.project.id), "Sävy päivitetty") },
        "Päivitä sävy (ilmainen)",
      ),
    ),
  );
}
