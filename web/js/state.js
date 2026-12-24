// App state and actions. Views read `state` and call `actions`; every change ends in
// `refresh(regions)`, which app.js wires to the region renderers.
import { api, overBudget } from "./api.js";
import { debounce, toast } from "./dom.js";

export const state = {
  catalog: null,
  projects: [],
  project: null,
  selected: null, // scene id
  savingFields: new Set(),
  scriptDirty: false,
  lastSaved: null,
  saveError: null,
  modelLists: {}, // provider id -> model ids from "Hae mallit"
  library: { refs: [], kinds: {} }, // reference library ("Viitteet")
  view: "scenes", // centre panel: "scenes" or "plan" (production plan)
};

let refreshHook = () => {};
export function onRefresh(fn) {
  refreshHook = fn;
}
export function refresh(...regions) {
  refreshHook(regions.length ? regions : ["all"]);
}

export const providers = () => state.catalog?.providers ?? [];
export const providerById = (id) => providers().find((p) => p.id === id);
export const scenes = () => state.project?.script?.scenes ?? [];
export const scene = (id = state.selected) => scenes().find((s) => s.id === id) ?? null;
export const assets = (id = state.selected) => state.project?.assets?.[id] ?? { images: [], videos: [], audio: [], selected: {} };

// --- references: same matching rule as server/library.js ------------------------------------

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function mentions(text, name) {
  if (!text || !name) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}_])@?${escapeRe(name)}(?![\\p{L}\\p{N}_])`, "iu").test(text);
}
export const refs = () => state.library.refs;
export const refById = (id) => refs().find((r) => r.id === id) ?? null;
export const refsIn = (text) => refs().filter((r) => mentions(text, r.name));
export const sceneText = (s) => [s.title, s.visual, s.motion, s.camera, s.caption, ...(s.dialogue ?? []).map((d) => `${d.speaker} ${d.line}`)].join("\n");

/** References active in a scene: mentioned (unless switched off) plus pinned. → [{ ref, auto }] */
export function sceneRefs(s) {
  const off = new Set(s.refOff ?? []);
  const out = refsIn(sceneText(s)).filter((r) => !off.has(r.id)).map((ref) => ({ ref, auto: true }));
  for (const id of s.refIds ?? []) {
    const ref = refById(id);
    if (ref && !out.some((o) => o.ref.id === id)) out.push({ ref, auto: false });
  }
  return out;
}

export async function loadLibrary() {
  state.library = await api.library();
  refresh("refs", "storyrefs", "scenerefs", "inspector");
}

export function busy(project = state.project) {
  if (!project) return false;
  if (["queued", "running"].includes(project.scriptStatus?.state)) return true;
  for (const a of Object.values(project.assets ?? {})) {
    for (const list of [a.images, a.videos, a.audio]) if ((list ?? []).some((x) => x.status === "queued" || x.status === "running")) return true;
  }
  const sm = project.soundtrackMedia;
  const live = (x) => x.status === "queued" || x.status === "running";
  if (sm && [...(sm.music ?? []), ...Object.values(sm.effects ?? {}).flat()].some(live)) return true;
  return (project.exports ?? []).some((e) => e.status === "running");
}

/** Merges a server copy into local state without clobbering edits that are still saving. */
function merge(server) {
  const local = state.project;
  if (local && local.id === server.id) {
    for (const f of state.savingFields) server[f] = local[f];
    if (state.scriptDirty) server.script = local.script;
  }
  state.project = server;
  if (state.selected && !scenes().some((s) => s.id === state.selected)) state.selected = null;
  if (!state.selected && scenes().length) state.selected = scenes()[0].id;
}

// --- saving ------------------------------------------------------------------------------

const saveFields = debounce(async () => {
  const p = state.project;
  if (!p || !state.savingFields.size) return;
  const fields = {};
  for (const f of state.savingFields) fields[f] = p[f];
  const sent = new Set(state.savingFields);
  try {
    const server = await api.patch(p.id, fields);
    for (const f of sent) state.savingFields.delete(f);
    state.lastSaved = new Date();
    state.saveError = null;
    merge(server);
    if (sent.has("name")) await loadProjectList();
  } catch (err) {
    state.saveError = err.message;
  }
  refresh("status");
}, 600);

export function setField(field, value, regions = []) {
  state.project[field] = value;
  state.savingFields.add(field);
  refresh("status", ...regions);
  saveFields();
}

const saveScript = debounce(async () => {
  const p = state.project;
  if (!p?.script || !state.scriptDirty) return;
  state.scriptDirty = false;
  try {
    merge(await api.saveScript(p.id, p.script));
    state.lastSaved = new Date();
    state.saveError = null;
  } catch (err) {
    state.scriptDirty = true;
    state.saveError = err.message;
  }
  refresh("status", "timeline", ...(state.view === "plan" ? ["storyboard"] : []));
}, 700);

export function editScript(mutator, regions = ["storyboard", "timeline"]) {
  mutator(state.project.script);
  state.scriptDirty = true;
  refresh("status", ...regions);
  saveScript();
}

export async function flushSaves() {
  saveFields.flush();
  saveScript.flush();
}

// --- loading and polling -------------------------------------------------------------------

export async function loadProjectList() {
  state.projects = (await api.projects()).projects;
  refresh("header");
}

export async function openProject(id) {
  await flushSaves();
  state.savingFields.clear();
  state.scriptDirty = false;
  state.selected = null;
  state.project = null;
  merge(await api.get(id));
  localStorage.setItem("vt.project", id);
  refresh();
  schedulePoll();
}

let pollTimer = null;
export function schedulePoll(ms = 1500) {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, ms);
}

async function poll() {
  const p = state.project;
  if (!p) return;
  if (!busy(p)) return;
  try {
    const server = await api.get(p.id);
    if (state.project?.id !== server.id) return;
    merge(server);
    refresh("quiet", "storyboard", "inspector", "timeline", "status");
  } catch {
    /* transient */
  }
  if (busy(state.project)) schedulePoll(2000);
  else loadProjectList();
}

/**
 * Runs an API call that starts work, then reloads the project and polls. When the server says
 * the start would take the project over its budget, the user is asked and the call is sent
 * again with the overrun confirmed.
 */
export async function start(promise, okMessage) {
  try {
    await flushSaves();
    const result = await promise();
    merge(await api.get(state.project.id));
    if (okMessage) toast(okMessage);
    refresh();
    schedulePoll(800);
    return result;
  } catch (err) {
    if (/vahvista budjetti/i.test(err.message) && confirm(`${err.message.replace(/[.:]?\s*vahvista budjetti ensin\.?$/i, ".")}\n\nKäynnistetäänkö silti?`)) {
      return start(() => overBudget(promise), okMessage);
    }
    toast(err.message, "error");
    return null;
  }
}

export const money = (usd) => (usd === null || usd === undefined ? "hinta ei tiedossa" : `≈ $${usd.toFixed(2)}`);

/**
 * Starts a batch (missing images, clips, voices). Asks the server first what it would start;
 * anything that costs money runs only after the user confirms the estimate.
 */
export async function runBatch({ onlyApproved = false, profile } = {}) {
  const p = state.project;
  try {
    await flushSaves();
    const kinds = ["image", "video", "audio"];
    const plan = await api.generateAll(p.id, { kinds, onlyApproved, dryRun: true, profile });
    if (!plan.jobs) return toast(onlyApproved ? "Tarkistetuilla kohtauksilla ei ole puuttuvia osia." : "Ei puuttuvia osia.");
    const parts = [plan.images && `${plan.images} kuvaa`, plan.videos && `${plan.videos} klippiä`, plan.audio && `${plan.audio} ääntä`].filter(Boolean).join(", ");
    if (plan.paid) {
      const unknown = plan.unknownCost ? ` + ${plan.unknownCost} työtä, joiden hintaa ei tiedetä` : "";
      if (!confirm(`Tämä käynnistää ${parts} maksullisilla API-pinnoilla.\n\nArvio: $${plan.total.toFixed(2)}${unknown}.\n\nJatketaanko?`)) return;
    }
    await start(() => api.generateAll(p.id, { kinds, onlyApproved, confirmCost: plan.paid, profile }), `Jonossa: ${parts}`);
  } catch (err) {
    toast(err.message, "error");
  }
}

export function select(sceneId) {
  state.selected = sceneId;
  refresh("storyboard", "inspector", "timeline");
}
