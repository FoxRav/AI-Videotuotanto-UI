// Entry point: loads the catalogue and the last project, renders the regions and wires the
// header, tabs and API key dialog.
import { api } from "./api.js";
import { h, render, toast } from "./dom.js";
import { busy, flushSaves, loadLibrary, loadProjectList, onRefresh, openProject, providers, refresh, refsIn, scene, sceneRefs, setField, state } from "./state.js";
import { renderBrief } from "./brief.js";
import { renderEngines } from "./engines.js";
import { renderStoryboard, updateSceneRefs } from "./storyboard.js";
import { renderRefs, refThumb } from "./refs.js";
import { renderInspector } from "./inspector.js";
import { renderTimeline } from "./timeline.js";

const $ = (id) => document.getElementById(id);

// Region renderers. The inspector and timeline hold <video> elements, so they re-render only
// when what they show changed (polling would otherwise restart playback).
const signatures = {};
function sig(region) {
  const p = state.project;
  if (!p) return "none";
  switch (region) {
    case "inspector":
      return JSON.stringify([state.selected, p.assets?.[state.selected], p.presets, p.providers, p.script?.scenes?.find((s) => s.id === state.selected), state.modelLists, state.catalog?.providers, state.library]);
    case "timeline":
      return JSON.stringify([state.selected, p.assets, p.script?.scenes, p.exports, p.presets.format, p.presets.mode, p.presets.sound]);
    default:
      return null;
  }
}

const regions = {
  header: renderHeader,
  status: renderStatus,
  brief: () => {
    if (!state.project) return;
    render($("pane-brief"), renderBrief());
    renderStoryRefs();
  },
  engines: () => state.project && render($("pane-engines"), renderEngines()),
  refs: () => state.catalog && render($("pane-refs"), renderRefs()),
  storyrefs: renderStoryRefs,
  scenerefs: () => {
    updateSceneRefs();
    // The inspector lists the selected scene's references: redraw it only when they change.
    const s = scene();
    const ids = s ? sceneRefs(s).map((x) => x.ref.id).join(",") : "";
    if (ids !== renderStoryRefs.lastScene) {
      renderStoryRefs.lastScene = ids;
      regions.inspector();
    }
  },
  storyboard: () => render($("storyboard"), renderStoryboard()),
  inspector: () => render($("inspector"), renderInspector()),
  timeline: () => render($("timeline"), renderTimeline()),
};

onRefresh((list) => {
  const names = list.includes("all") ? Object.keys(regions) : list;
  for (const name of new Set(names)) {
    const s = sig(name);
    // Background polls ("quiet") skip regions whose content did not change.
    if (s !== null && list.includes("quiet") && signatures[name] === s) continue;
    if (s !== null) signatures[name] = s;
    regions[name]?.();
  }
});

/** The line under the story that shows which references it mentions. */
function renderStoryRefs() {
  const el = document.getElementById("story-refs");
  if (!el || !state.project) return;
  const story = state.project.story.trim();
  document.getElementById("story-words").textContent = `${story ? story.split(/\s+/).length : 0} sanaa`;
  const found = refsIn(`${state.project.story}\n${state.project.presets.extra ?? ""}`);
  if (!found.length) {
    render(el, state.library.refs.length ? `Viitteet: ${state.library.refs.map((r) => r.name).join(", ")}. Mainitse nimi tarinassa, niin sen kuvat kulkevat mukana.` : "Lisää omia kuvia tai videoita Viitteet-välilehdellä ja mainitse niiden nimi tarinassa.");
    return;
  }
  render(
    el,
    h("span", {}, "Tarinassa: "),
    found.map((r) => h("span", { class: "ref-chip" }, refThumb(r) ? h("img", { src: refThumb(r), alt: "" }) : null, r.name)),
  );
}

function renderHeader() {
  const sel = $("project-select");
  sel.replaceChildren(
    ...state.projects.map((p) => h("option", { value: p.id, selected: p.id === state.project?.id }, p.name)),
  );
  if (state.project && document.activeElement !== $("project-name")) $("project-name").value = state.project.name;
}

function renderStatus() {
  const el = $("save-state");
  if (state.saveError) {
    el.textContent = `Tallennus epäonnistui: ${state.saveError}`;
    el.dataset.kind = "error";
  } else if (state.savingFields.size || state.scriptDirty) {
    el.textContent = "Tallennetaan…";
    el.dataset.kind = "saving";
  } else if (state.lastSaved) {
    el.textContent = `Tallennettu ${state.lastSaved.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" })}`;
    el.dataset.kind = "ok";
  } else {
    el.textContent = "";
  }
  $("job-state").textContent = busy() ? "Generointi käynnissä" : "";
}

// --- API key dialog ------------------------------------------------------------------------

function renderKeys() {
  const rows = providers().filter((p) => p.envKey);
  const set = rows.filter((p) => p.hasKey).length;
  render(
    $("keys-body"),
    h(
      "p",
      { class: "help" },
      "Avaimet luetaan palvelimella tiedostosta ",
      h("code", {}, ".env"),
      " projektin juuressa (mallina ",
      h("code", {}, ".env.example"),
      "). Selain ei näe avaimia, vain tiedon onko avain asetettu. ",
      `${set}/${rows.length} asetettu.`,
    ),
    h(
      "table",
      { class: "keys" },
      h("thead", {}, h("tr", {}, h("th", {}, "API-pinta"), h("th", {}, "Muuttuja"), h("th", {}, "Tila"), h("th", {}, "Käyttö"), h("th", {}, ""))),
      h(
        "tbody",
        {},
        rows.map((p) =>
          h(
            "tr",
            {},
            h("td", {}, p.name),
            h("td", {}, h("code", {}, p.envKey)),
            h("td", {}, h("span", { class: `key-state ${p.hasKey ? "ok" : "missing"}` }, p.hasKey ? "asetettu" : "puuttuu")),
            h("td", { class: "muted" }, Object.keys(p.kinds).map((k) => ({ text: "teksti", image: "kuva", video: "video", audio: "ääni" })[k]).join(", ")),
            h("td", {}, p.keyUrl ? h("a", { href: p.keyUrl, target: "_blank", rel: "noopener noreferrer" }, "Hae avain") : null),
          ),
        ),
      ),
    ),
    h(
      "div",
      { class: "dialog-actions" },
      h(
        "button",
        {
          type: "button",
          class: "btn primary",
          onclick: async () => {
            try {
              const { providers: list } = await api.reloadKeys();
              state.catalog.providers = list;
              renderKeys();
              refresh("engines", "inspector");
              toast("Avaimet ladattu uudelleen");
            } catch (err) {
              toast(err.message, "error");
            }
          },
        },
        "Lataa .env uudelleen",
      ),
      h("span", { class: "muted" }, state.catalog.ffmpeg ? `ffmpeg: ${state.catalog.ffmpeg.split(" ").slice(0, 3).join(" ")}` : "ffmpeg puuttuu: vienti ei toimi"),
    ),
  );
}

// --- wiring --------------------------------------------------------------------------------

function wire() {
  $("project-select").addEventListener("change", (e) => openProject(e.target.value));
  $("project-name").addEventListener("input", (e) => setField("name", e.target.value.trim() || "Nimetön"));
  $("new-project").addEventListener("click", async () => {
    await flushSaves();
    const p = await api.create("Uusi video");
    await loadProjectList();
    await openProject(p.id);
    $("project-name").select();
  });
  $("delete-project").addEventListener("click", async () => {
    if (!state.project || !confirm(`Poistetaanko projekti "${state.project.name}" ja kaikki sen kuvat ja videot? Tätä ei voi perua.`)) return;
    await api.remove(state.project.id);
    await loadProjectList();
    const next = state.projects[0]?.id ?? (await api.create("Uusi video")).id;
    await loadProjectList();
    await openProject(next);
  });

  const tabs = [$("tab-brief"), $("tab-refs"), $("tab-engines")];
  const showTab = (tab) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
  };
  for (const t of tabs) {
    t.addEventListener("click", () => showTab(t));
    t.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const next = tabs[(tabs.indexOf(t) + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      showTab(next);
      next.focus();
    });
  }

  const dlg = $("keys-dialog");
  $("open-keys").addEventListener("click", () => {
    renderKeys();
    dlg.showModal();
  });
  dlg.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target === dlg) dlg.close();
  });

  window.addEventListener("beforeunload", () => flushSaves());
}

async function boot() {
  wire();
  try {
    state.catalog = await api.catalog();
    await loadLibrary();
    await loadProjectList();
    let id = localStorage.getItem("vt.project");
    if (!state.projects.some((p) => p.id === id)) id = state.projects[0]?.id;
    if (!id) {
      id = (await api.create("Ensimmäinen video")).id;
      await loadProjectList();
    }
    await openProject(id);
  } catch (err) {
    render($("storyboard"), h("div", { class: "empty-state" }, h("h2", {}, "Palvelimeen ei saatu yhteyttä"), h("p", {}, err.message)));
  }
}

boot();
