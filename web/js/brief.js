// Brief: the story and the pre-selections (tickboxes) that fix the video's basic parameters.
import { h } from "./dom.js";
import { setField, state } from "./state.js";

function presets() {
  return state.project.presets;
}

function setPreset(group, value) {
  setField("presets", { ...presets(), [group]: value }, ["brief", "storyboard"]);
}

function applyQuick(q) {
  setField("presets", { ...presets(), ...structuredClone(q.values), sceneCount: null }, ["brief", "storyboard"]);
}

function quickMatches(q) {
  const p = presets();
  return Object.entries(q.values).every(([k, v]) =>
    Array.isArray(v) ? Array.isArray(p[k]) && v.length === p[k].length && v.every((x) => p[k].includes(x)) : p[k] === v,
  );
}

function group(g) {
  const p = presets();
  const name = `preset-${g.id}`;
  const isMulti = g.type === "multi";
  const current = p[g.id];
  return h(
    "fieldset",
    { class: `preset-group ${g.id === "style" ? "wide" : ""}` },
    h("legend", {}, g.label, isMulti ? h("span", { class: "legend-note" }, " · voit valita useita") : null),
    h(
      "div",
      { class: "options" },
      g.options.map((o) => {
        const checked = isMulti ? (current ?? []).includes(o.id) : current === o.id;
        const id = `${name}-${o.id}`.replace(/[^a-zA-Z0-9-]/g, "_");
        return h(
          "label",
          { class: `option ${checked ? "on" : ""}`, for: id },
          h("input", {
            type: isMulti ? "checkbox" : "radio",
            name,
            id,
            value: o.id,
            checked,
            onchange: (e) => {
              if (isMulti) {
                const set = new Set(current ?? []);
                e.target.checked ? set.add(o.id) : set.delete(o.id);
                setPreset(g.id, [...set]);
              } else {
                setPreset(g.id, o.id);
              }
            },
          }),
          h("span", { class: "option-label" }, o.label),
          o.hint && g.id !== "tone" ? h("span", { class: "option-hint" }, o.hint) : null,
        );
      }),
    ),
  );
}

export function renderBrief() {
  const p = state.project;
  const pr = presets();
  const derivedCount = p.derived?.sceneCount ?? 6;
  const words = p.story.trim() ? p.story.trim().split(/\s+/).length : 0;
  return [
    h(
      "div",
      { class: "block" },
      h("label", { class: "block-title", for: "story" }, "Tarina"),
      h("p", { class: "help" }, "Kerro omin sanoin, mitä videossa tapahtuu. Käsikirjoittaja jakaa tarinan kohtauksiksi esivalintojen mukaan."),
      h("textarea", {
        id: "story",
        class: "story",
        rows: 9,
        "data-focus": "story",
        placeholder: "Esim. Lapualainen mummo päättää opetella koodaamaan. Ensin tietokone ei käynnisty, sitten kissa istuu näppäimistöllä…",
        value: p.story,
        oninput: (e) => {
          // The script button depends on whether there is a story: redraw it when that flips.
          const flips = Boolean(state.project.story.trim()) !== Boolean(e.target.value.trim());
          setField("story", e.target.value, flips ? ["storyrefs", "storyboard"] : ["storyrefs"]);
        },
      }),
      h("div", { class: "story-foot" }, h("div", { id: "story-refs", class: "story-refs", "aria-live": "polite" }), h("div", { id: "story-words", class: "meta-row" }, `${words} sanaa`)),
    ),
    h(
      "div",
      { class: "block" },
      h("div", { class: "block-title" }, "Pikavalinnat"),
      h(
        "div",
        { class: "quick" },
        state.catalog.presets.quick.map((q) =>
          h(
            "button",
            { type: "button", class: `quick-btn ${quickMatches(q) ? "on" : ""}`, "aria-pressed": String(quickMatches(q)), onclick: () => applyQuick(q) },
            h("span", { class: "quick-label" }, q.label),
            h("span", { class: "quick-hint" }, q.hint),
          ),
        ),
      ),
    ),
    h("div", { class: "block presets" }, h("div", { class: "block-title" }, "Esivalinnat"), state.catalog.presets.groups.map(group)),
    h(
      "div",
      { class: "block" },
      h("div", { class: "block-title" }, "Hienosäätö"),
      h(
        "label",
        { class: "field" },
        h("span", {}, "Kohtauksia"),
        h("input", {
          type: "number",
          min: 1,
          max: 30,
          "data-focus": "sceneCount",
          placeholder: String(derivedCount),
          value: pr.sceneCount ?? "",
          oninput: (e) => setPreset("sceneCount", e.target.value ? Number(e.target.value) : null),
        }),
        h("span", { class: "field-note" }, pr.sceneCount ? "oma arvo" : `oletus ${derivedCount} rakenteen ja keston mukaan`),
      ),
      h(
        "label",
        { class: "field col" },
        h("span", {}, "Lisäohjeet tyylille"),
        h("textarea", { rows: 2, "data-focus": "extra", value: pr.extra, placeholder: "Esim. Tampereen Pyynikki taustalla, punainen sateenvarjo toistuu", oninput: (e) => setPreset("extra", e.target.value) }),
      ),
      h(
        "label",
        { class: "field col" },
        h("span", {}, "Vältä kuvissa"),
        h("input", { "data-focus": "negative", value: pr.negative, placeholder: "Esim. vesileimat, ylimääräiset sormet", oninput: (e) => setPreset("negative", e.target.value) }),
      ),
    ),
  ];
}
