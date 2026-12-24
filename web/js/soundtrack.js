// "Ääniraita" in the production plan: background music in sections that start at a scene,
// and sound effects at a point in a scene. Each section's length follows the scenes it
// covers. Generated takes are listed with players; a paid engine asks before running.
import { api, fileUrl } from "./api.js";
import { h } from "./dom.js";
import { toast } from "./dom.js";
import { money, scenes, setField, start, state } from "./state.js";

const ENGINES = [
  { provider: "mock", label: "Testitila (ilmainen, sointuja)", model: "mock-chords", sfxModel: "mock-sweep" },
  { provider: "elevenlabs", label: "ElevenLabs Music + Sound Effects", model: "music_v2_5", sfxModel: "eleven_text_to_sound_v2" },
];

const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`;

export function soundtrackSpec() {
  return {
    enabled: false,
    provider: "mock",
    model: "mock-chords",
    sfxModel: "mock-sweep",
    level: 0.3,
    duck: true,
    styles: "",
    avoid: "vocals, singing, lyrics",
    sections: [],
    effects: [],
    ...(state.project.soundtrack ?? {}),
  };
}

/** Changes the spec; `redraw` re-renders the plan (structure changed), text edits do not. */
function edit(mutator, redraw = false) {
  const st = structuredClone(soundtrackSpec());
  mutator(st);
  setField("soundtrack", st, redraw ? ["storyboard"] : []);
}

function sceneSelect(value, onchange, label) {
  return h(
    "select",
    { "aria-label": label, onchange: (e) => onchange(e.target.value) },
    scenes().map((s, i) => h("option", { value: s.id, selected: s.id === value }, `${i + 1}. ${s.title}`)),
  );
}

function engineOf(st) {
  return ENGINES.find((e) => e.provider === st.provider) ?? ENGINES[0];
}

function isPaid(st) {
  return st.provider !== "mock";
}

function take(item, label) {
  const pid = state.project.id;
  if (item.status === "done") return h("audio", { controls: true, preload: "none", src: fileUrl(pid, item.file), "aria-label": label });
  if (item.status === "error") return h("span", { class: "error-line" }, `Virhe: ${item.error}`);
  return h("span", { class: "muted" }, item.status === "queued" ? "jonossa…" : "tuotetaan…");
}

async function makeMusic(plan) {
  const st = soundtrackSpec();
  if (plan?.problems?.length) return toast(plan.problems.join(" "), "error");
  if (isPaid(st) && !confirm(`Luodaan ${plan?.musicSeconds ?? "?"} s taustamusiikkia (${engineOf(st).label}).\n\nArvio: ${money(plan?.musicCost)}.\n\nJatketaanko?`)) return;
  await start(() => api.music(state.project.id, isPaid(st)), "Musiikki jonossa");
}

async function makeEffects(plan, effectId) {
  const st = soundtrackSpec();
  if (isPaid(st) && !confirm(`Luodaan ääniefekti${effectId ? "" : "t"} (${engineOf(st).label}).\n\nArvio: ${effectId ? "alle $0.10" : money(plan?.effectCost)}.\n\nJatketaanko?`)) return;
  await start(() => api.effects(state.project.id, { effectId, confirmCost: isPaid(st) }), "Efektit jonossa");
}

export function renderSoundtrack(plan) {
  const st = soundtrackSpec();
  const media = state.project.soundtrackMedia ?? { music: [], effects: {} };
  const timing = new Map((plan?.sections ?? []).map((s) => [s.id, s]));
  const fxTime = new Map((plan?.effects ?? []).map((e) => [e.id, e.time]));
  const fxSpan = new Map((plan?.effects ?? []).map((e) => [e.id, e.span]));
  const first = scenes()[0]?.id ?? "";
  const nativeAudio = state.project.presets.sound?.includes("nativeAudio");

  const head = h(
    "div",
    { class: "st-head" },
    h("h3", {}, "Ääniraita"),
    h(
      "label",
      { class: "approve" },
      h("input", { type: "checkbox", checked: st.enabled, onchange: (e) => edit((x) => (x.enabled = e.target.checked), true) }),
      "Taustamusiikki ja efektit mukaan vientiin",
    ),
    plan ? h("span", { class: "plan-cost" }, `musiikki ${money(plan.musicCost)} · efektit ${money(plan.effectCost)}`) : null,
  );
  if (!st.enabled) return h("section", { class: "soundtrack off", "aria-label": "Ääniraita" }, head);

  const settings = h(
    "div",
    { class: "st-settings" },
    h(
      "label",
      { class: "plan-field" },
      h("span", { class: "plan-label" }, "Moottori"),
      h(
        "select",
        {
          onchange: (e) =>
            edit((x) => {
              const eng = ENGINES.find((g) => g.provider === e.target.value);
              Object.assign(x, { provider: eng.provider, model: eng.model, sfxModel: eng.sfxModel });
            }, true),
        },
        ENGINES.map((g) => h("option", { value: g.provider, selected: g.provider === st.provider }, g.label)),
      ),
    ),
    h(
      "label",
      { class: "plan-field" },
      h("span", { class: "plan-label" }, `Musiikin voimakkuus ${Math.round(st.level * 100)} %`),
      h("input", { type: "range", min: 0.05, max: 1, step: 0.05, value: st.level, onchange: (e) => edit((x) => (x.level = Number(e.target.value)), true) }),
    ),
    h(
      "label",
      { class: "plan-field" },
      h("span", { class: "plan-label" }, "Musiikki puheen alla"),
      h(
        "select",
        { onchange: (e) => edit((x) => (x.duck = e.target.value === "strong" ? true : e.target.value === "light" ? "light" : false)) },
        [
          ["strong", "Väistää selvästi (puhe edellä)"],
          ["light", "Väistää vähän (musiikki pääosassa)"],
          ["off", "Ei väistä"],
        ].map(([v, label]) => h("option", { value: v, selected: v === (st.duck === "light" ? "light" : st.duck ? "strong" : "off") }, label)),
      ),
    ),
  );

  const global = h(
    "div",
    { class: "plan-grid" },
    h(
      "label",
      { class: "plan-field" },
      h("span", { class: "plan-label" }, "Koko kappaleen tyyli (pilkuilla eroteltuna)"),
      h("textarea", { rows: 2, "data-focus": "st-styles", value: st.styles, oninput: (e) => edit((x) => (x.styles = e.target.value)) }),
    ),
    h(
      "label",
      { class: "plan-field" },
      h("span", { class: "plan-label" }, "Vältä koko kappaleessa"),
      h("textarea", { rows: 2, "data-focus": "st-avoid", value: st.avoid, oninput: (e) => edit((x) => (x.avoid = e.target.value)) }),
    ),
  );

  const sections = h(
    "ol",
    { class: "st-list" },
    st.sections.map((s, k) => {
      const t = timing.get(s.id);
      return h(
        "li",
        { class: "st-item" },
        h(
          "div",
          { class: "plan-head" },
          h("input", { class: "scene-title", "aria-label": `Musiikkiosio ${k + 1}: nimi`, "data-focus": `st-n-${s.id}`, value: s.name, oninput: (e) => edit((x) => (x.sections[k].name = e.target.value)) }),
          h("span", { class: "plan-label" }, "alkaa kohtauksesta"),
          sceneSelect(s.fromScene, (v) => edit((x) => (x.sections[k].fromScene = v), true), `Musiikkiosio ${k + 1}: alkukohtaus`),
          h("span", { class: "tc" }, t ? `${clock(t.start)}–${clock(t.start + t.seconds)} · ${t.seconds} s` : "…"),
          h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista musiikkiosio ${k + 1}`, onclick: () => edit((x) => x.sections.splice(k, 1), true) }, "✕"),
        ),
        t?.problem ? h("p", { class: "warn" }, t.problem) : null,
        h(
          "div",
          { class: "plan-grid" },
          h("label", { class: "plan-field" }, h("span", { class: "plan-label" }, "Tyyli tässä osiossa"), h("textarea", { rows: 3, "data-focus": `st-s-${s.id}`, value: s.styles, oninput: (e) => edit((x) => (x.sections[k].styles = e.target.value)) })),
          h("label", { class: "plan-field" }, h("span", { class: "plan-label" }, "Vältä tässä osiossa"), h("textarea", { rows: 3, "data-focus": `st-a-${s.id}`, value: s.avoid ?? "", oninput: (e) => edit((x) => (x.sections[k].avoid = e.target.value)) })),
        ),
      );
    }),
  );

  const effects = h(
    "ol",
    { class: "st-list" },
    st.effects.map((fx, k) => {
      const takes = media.effects?.[fx.id] ?? [];
      const latest = takes.at(-1);
      return h(
        "li",
        { class: "st-item" },
        h(
          "div",
          { class: "plan-head" },
          sceneSelect(fx.sceneId, (v) => edit((x) => (x.effects[k].sceneId = v), true), `Efekti ${k + 1}: kohtaus`),
          h("label", { class: "secs" }, "+", h("input", { type: "number", min: 0, max: 60, step: 0.5, "aria-label": `Efekti ${k + 1}: alkaa sekuntia kohtauksen alusta`, value: fx.at, onchange: (e) => edit((x) => (x.effects[k].at = Math.max(0, Number(e.target.value) || 0)), true) }), "s"),
          h("label", { class: "secs" }, h("input", { type: "number", min: 0.5, max: 30, step: 0.5, "aria-label": `Efekti ${k + 1}: ${fx.bed ? "silmukan pituus" : "kesto"} sekunteina`, value: fx.seconds, onchange: (e) => edit((x) => (x.effects[k].seconds = Math.min(30, Math.max(0.5, Number(e.target.value) || 2))), true) }), fx.bed ? "s silmukka" : "s kesto"),
          h(
            "label",
            { class: "st-bed", title: "Ympäristöääni: soi saumattomana silmukkana valittuun kohtaukseen asti ja häipyy reunoilta" },
            h("input", { type: "checkbox", checked: Boolean(fx.bed), onchange: (e) => edit((x) => (x.effects[k].bed = e.target.checked || undefined), true) }),
            "Taustaääni",
          ),
          fx.bed ? h("span", { class: "st-until" }, "→", sceneSelect(fx.untilSceneId ?? fx.sceneId, (v) => edit((x) => (x.effects[k].untilSceneId = v), true), `Efekti ${k + 1}: soi tämän kohtauksen loppuun`)) : null,
          h("span", { class: "tc" }, fxTime.has(fx.id) ? `soi ${clock(fxTime.get(fx.id))}${fxSpan.get(fx.id) ? `–${clock(fxTime.get(fx.id) + fxSpan.get(fx.id))}` : ""}` : ""),
          h("button", { type: "button", class: "btn small ghost", onclick: () => makeEffects(plan, fx.id) }, takes.length ? "Uusi otto" : "Luo"),
          h("button", { type: "button", class: "btn small ghost", "aria-label": `Poista efekti ${k + 1}`, onclick: () => edit((x) => x.effects.splice(k, 1), true) }, "✕"),
        ),
        h("textarea", { rows: 2, "aria-label": `Efekti ${k + 1}: kuvaus englanniksi`, "data-focus": `st-fx-${fx.id}`, value: fx.text, oninput: (e) => edit((x) => (x.effects[k].text = e.target.value)) }),
        latest ? take(latest, `Efekti ${k + 1}`) : null,
      );
    }),
  );

  const music = media.music ?? [];
  const musicTakes = music.length
    ? h(
        "ul",
        { class: "st-takes" },
        music
          .slice()
          .reverse()
          .map((m) =>
            h(
              "li",
              {},
              h(
                "label",
                { class: "approve" },
                h("input", {
                  type: "radio",
                  name: "music-take",
                  disabled: m.status !== "done",
                  checked: media.selectedMusic === m.id,
                  onchange: () => start(() => api.selectMusic(state.project.id, m.id)),
                }),
                `${m.provider} · ${m.seconds} s`,
              ),
              take(m, "Taustamusiikki"),
            ),
          ),
      )
    : h("p", { class: "muted" }, "Musiikkia ei ole vielä luotu.");

  return h(
    "section",
    { class: "soundtrack", "aria-label": "Ääniraita" },
    head,
    nativeAudio ? null : h("p", { class: "muted" }, "Videomallin oma ääni ei ole valittuna: viennissä kuuluu vain musiikki, efektit ja kertojaääni."),
    settings,
    global,
    h("h4", {}, "Musiikin osiot"),
    h("p", { class: "muted" }, "Osio alkaa valitusta kohtauksesta ja jatkuu seuraavan osion alkuun; kesto seuraa kohtausten kestoja (3–120 s / osio)."),
    sections,
    h("button", { type: "button", class: "btn small ghost", onclick: () => edit((x) => x.sections.push({ id: newId("ms"), name: `Osio ${x.sections.length + 1}`, fromScene: first, styles: "", avoid: "" }), true) }, "Lisää osio"),
    (plan?.problems ?? []).map((t) => h("p", { class: "warn" }, t)),
    h("div", { class: "plan-actions" }, h("button", { type: "button", class: "btn", disabled: !st.sections.length, onclick: () => makeMusic(plan) }, music.length ? "Luo uusi musiikkiotto" : "Luo musiikki")),
    musicTakes,
    h("h4", {}, "Ääniefektit"),
    effects,
    h(
      "div",
      { class: "plan-actions" },
      h("button", { type: "button", class: "btn small ghost", onclick: () => edit((x) => x.effects.push({ id: newId("fx"), sceneId: first, at: 0, seconds: 2, text: "" }), true) }, "Lisää efekti"),
      h("button", { type: "button", class: "btn", disabled: !st.effects.length, onclick: () => makeEffects(plan) }, "Luo puuttuvat efektit"),
    ),
  );
}
