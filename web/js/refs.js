// "Viitteet": the reference library. Each reference has a name (e.g. henkilö1) and pictures or
// a video; mentioning the name in the story or a scene attaches the pictures to inference.
import { api, libUrl } from "./api.js";
import { debounce, h, toast } from "./dom.js";
import { editScript, loadLibrary, mentions, refresh, refs, scene, sceneRefs, scenes, select, start, state } from "./state.js";

const draft = { name: "", kind: "person", description: "", files: [] };
let busyText = "";

const ACCEPT = "image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm,.mkv";

function thumbOf(ref) {
  const img = ref.media.find((m) => m.type === "image");
  if (img) return libUrl(img.file);
  const vid = ref.media.find((m) => m.type === "video" && m.poster);
  return vid ? libUrl(vid.poster) : null;
}
export { thumbOf as refThumb };

async function uploadAll(refId, files) {
  for (const [i, f] of files.entries()) {
    busyText = `Ladataan ${i + 1}/${files.length}: ${f.name}${f.type.startsWith("video") ? " (video muunnetaan MP4:ksi)" : ""}`;
    refresh("refs");
    await api.uploadRefMedia(refId, f);
  }
}

async function addRef(e) {
  e.preventDefault();
  if (!draft.name.trim()) return toast("Anna viitteelle nimi, esim. henkilö1.", "error");
  let created = null;
  try {
    created = (await api.createRef({ name: draft.name.trim(), kind: draft.kind, description: draft.description })).ref;
    await uploadAll(created.id, draft.files);
    toast(`Viite ${created.name} lisätty. Mainitse nimi tarinassa tai kohtauksessa.`);
    Object.assign(draft, { name: "", description: "", files: [] });
  } catch (err) {
    toast(err.message, "error");
  } finally {
    busyText = "";
    await loadLibrary();
  }
}

function usage(ref) {
  const p = state.project;
  if (!p) return "";
  const where = [];
  if (mentions(`${p.story}\n${p.presets.extra ?? ""}`, ref.name)) where.push("tarinassa");
  const nums = [];
  scenes().forEach((s, i) => {
    if (sceneRefs(s).some((x) => x.ref.id === ref.id)) nums.push(i + 1);
  });
  if (nums.length) where.push(`kohtauksissa ${nums.join(", ")}`);
  return where.length ? `Käytössä: ${where.join(" · ")}` : "Ei mainittu tässä projektissa";
}

const savers = new Map();
function patchLater(ref, field, value) {
  if (!savers.has(ref.id)) {
    savers.set(
      ref.id,
      debounce(async (fields) => {
        try {
          await api.patchRef(ref.id, fields);
          await loadLibrary();
        } catch (err) {
          toast(err.message, "error");
          await loadLibrary();
        }
      }, 700),
    );
  }
  ref[field] = value;
  const pending = (patchLater.pending ??= new Map());
  const fields = { ...(pending.get(ref.id) ?? {}), [field]: value };
  pending.set(ref.id, fields);
  savers.get(ref.id)(fields);
}

function pinToScene(ref) {
  const s = scene();
  if (!s) return toast("Valitse ensin kohtaus.", "error");
  editScript((x) => {
    const sc = x.scenes.find((y) => y.id === s.id);
    sc.refOff = (sc.refOff ?? []).filter((id) => id !== ref.id);
    if (!sceneRefs(sc).some((o) => o.ref.id === ref.id)) sc.refIds = [...(sc.refIds ?? []), ref.id];
  }, ["storyboard", "inspector", "refs"]);
  toast(`${ref.name} kiinnitetty kohtaukseen.`);
}

// One debounced saver per picture, so typing in two captions quickly keeps both.
const captionSavers = new Map();
function saveCaption(refId, file, caption) {
  if (!captionSavers.has(file)) {
    captionSavers.set(
      file,
      debounce(async (text) => {
        try {
          const { ref } = await api.captionRefMedia(refId, file, text);
          const i = state.library.refs.findIndex((r) => r.id === refId);
          if (i >= 0) state.library.refs[i] = ref;
        } catch (err) {
          toast(err.message, "error");
        }
      }, 600),
    );
  }
  captionSavers.get(file)(caption);
}

function mediaTile(ref, m) {
  const src = m.type === "image" ? libUrl(m.file) : m.poster ? libUrl(m.poster) : null;
  return h(
    "li",
    { class: `ref-tile ${m.type}` },
    m.type === "video"
      ? h("video", { src: libUrl(m.file), poster: src, preload: "none", controls: true, muted: true, "aria-label": `${ref.name}: video` })
      : h("img", { src, alt: `${ref.name}: kuva`, loading: "lazy" }),
    m.type === "video" && m.duration ? h("span", { class: "ref-dur tc" }, `${m.duration.toFixed(1)} s`) : null,
    h("input", {
      class: "ref-caption",
      "aria-label": `${ref.name}: mitä tämä kuva näyttää`,
      placeholder: "Mitä kuva näyttää? (esim. kasvot)",
      "data-focus": `cap-${m.file}`,
      value: m.caption ?? "",
      oninput: (e) => saveCaption(ref.id, m.file, e.target.value),
    }),
    h(
      "button",
      {
        type: "button",
        class: "ref-tile-del",
        "aria-label": `Poista tiedosto viitteestä ${ref.name}`,
        onclick: async () => {
          if (!confirm("Poistetaanko tämä tiedosto viitteestä?")) return;
          try {
            await api.deleteRefMedia(ref.id, m.file);
          } catch (err) {
            toast(err.message, "error");
          }
          await loadLibrary();
        },
      },
      "✕",
    ),
  );
}

function refCard(ref) {
  const kinds = state.library.kinds;
  const fileId = `ref-file-${ref.id}`;
  return h(
    "li",
    { class: "ref-card" },
    ref.media.length ? h("ul", { class: "ref-media" }, ref.media.map((m) => mediaTile(ref, m))) : h("p", { class: "warn" }, "Ei kuvaa: viite kuvataan vain sanoin."),
    h(
      "div",
      { class: "ref-fields" },
      h("input", { class: "ref-name mono", "aria-label": "Viitteen nimi", "data-focus": `rn-${ref.id}`, value: ref.name, spellcheck: "false", oninput: (e) => patchLater(ref, "name", e.target.value.trim()) }),
      h(
        "select",
        { "aria-label": `${ref.name}: tyyppi`, onchange: (e) => patchLater(ref, "kind", e.target.value) },
        Object.entries(kinds).map(([k, label]) => h("option", { value: k, selected: k === ref.kind }, label)),
      ),
    ),
    h("textarea", {
      rows: 2,
      "aria-label": `${ref.name}: kuvaus`,
      "data-focus": `rd-${ref.id}`,
      value: ref.description,
      placeholder: "Kuvaus sanoin (auttaa kun kuvaa ei voi liittää)",
      oninput: (e) => patchLater(ref, "description", e.target.value),
    }),
    h("div", { class: "muted" }, usage(ref)),
    h(
      "div",
      { class: "ref-tools" },
      h("label", { class: "btn small", for: fileId }, "Lisää tiedosto"),
      h("input", {
        id: fileId,
        type: "file",
        class: "sr-only",
        accept: ACCEPT,
        multiple: true,
        onchange: async (e) => {
          const files = [...e.target.files];
          if (!files.length) return;
          try {
            await uploadAll(ref.id, files);
          } catch (err) {
            toast(err.message, "error");
          } finally {
            busyText = "";
            await loadLibrary();
          }
        },
      }),
      state.project?.script ? h("button", { type: "button", class: "btn small", onclick: () => pinToScene(ref) }, "Kiinnitä valittuun kohtaukseen") : null,
      ref.media.length
        ? h(
            "button",
            {
              type: "button",
              class: "btn small",
              onclick: async () => {
                const r = await start(() => api.sceneFromRef(state.project.id, ref.id), `${ref.name} lisätty kohtaukseksi`);
                if (r?.sceneId) select(r.sceneId);
              },
            },
            "Uusi kohtaus tästä",
          )
        : null,
      h(
        "button",
        {
          type: "button",
          class: "btn small ghost danger-text",
          onclick: async () => {
            if (!confirm(`Poistetaanko viite ${ref.name} ja sen tiedostot kaikista projekteista? Jo tehdyt kuvat ja videot säilyvät.`)) return;
            await api.deleteRef(ref.id).catch((err) => toast(err.message, "error"));
            await loadLibrary();
          },
        },
        "Poista",
      ),
    ),
  );
}

function addForm() {
  const kinds = state.library.kinds;
  return h(
    "form",
    { class: "ref-add", onsubmit: addRef },
    h("div", { class: "block-title" }, "Uusi viite"),
    h(
      "label",
      { class: "field col" },
      h("span", {}, "Nimi tekstissä"),
      h("input", {
        class: "mono",
        "data-focus": "ref-new-name",
        value: draft.name,
        placeholder: "henkilö1",
        spellcheck: "false",
        required: true,
        oninput: (e) => (draft.name = e.target.value),
      }),
    ),
    h(
      "div",
      { class: "ref-add-row" },
      h(
        "label",
        { class: "field col" },
        h("span", {}, "Tyyppi"),
        h(
          "select",
          { onchange: (e) => (draft.kind = e.target.value) },
          Object.entries(kinds).map(([k, label]) => h("option", { value: k, selected: k === draft.kind }, label)),
        ),
      ),
      h(
        "label",
        { class: "field col" },
        h("span", {}, "Kuvat tai video"),
        h("input", { type: "file", accept: ACCEPT, multiple: true, onchange: (e) => (draft.files = [...e.target.files]) }),
      ),
    ),
    h(
      "label",
      { class: "field col" },
      h("span", {}, "Kuvaus"),
      h("textarea", {
        rows: 2,
        "data-focus": "ref-new-desc",
        value: draft.description,
        placeholder: "Esim. 45-vuotias mies, lyhyt parta, harmaa huppari",
        oninput: (e) => (draft.description = e.target.value),
      }),
    ),
    h("div", { class: "gen-actions" }, h("button", { type: "submit", class: "btn primary", disabled: Boolean(busyText) }, "Lisää viite"), busyText ? h("span", { class: "muted", role: "status" }, busyText) : null),
  );
}

export function renderRefs() {
  const list = refs();
  return [
    h(
      "p",
      { class: "help" },
      "Lisää kuva itsestäsi, tuotteesta tai paikasta ja anna sille nimi. Kun nimi esiintyy tarinassa tai kohtauksessa (myös ",
      h("code", {}, "henkilö1:n"),
      "), viitekuvat liitetään kuva- ja videogenerointiin automaattisesti. Video viitteenä: tee siitä kohtaus ja muokkaa sitä Muokkaa videota -toiminnolla.",
    ),
    addForm(),
    h("div", { class: "block-title ref-list-title" }, `Viitevarasto (${list.length})`, h("span", { class: "legend-note" }, " · yhteinen kaikille projekteille")),
    list.length ? h("ul", { class: "ref-list" }, list.map(refCard)) : h("p", { class: "muted" }, "Ei vielä viitteitä."),
  ];
}
