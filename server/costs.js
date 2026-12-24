// Takes, costs and the budget. Everything is derived from the project file: the scene variants
// (images, clips, narration, lip sync), the soundtrack takes, the generated character voices and
// the archive of deleted takes, so history survives a "Poista". Estimates come from the price
// list in catalog.js; costs the user confirms from an invoice are kept apart (`costsConfirmed`).
import { estimateCost } from "./providers/catalog.js";

export const CURRENCY = "USD";
// Local work that costs nothing: the test mode, imported files, edits done here with ffmpeg.
const FREE = new Set(["mock", "import", "edit"]);
const LISTS = { images: "image", videos: "video", audio: "audio" };
const round = (n) => Math.round(n * 100) / 100;

const fail = (status, message) => Object.assign(new Error(message), { status });

/** Review states a take can have; a missing review means "pending". */
export const REVIEW_STATES = ["pending", "approved", "rejected"];
export const PROFILES = ["draft", "final"];

/** One flat record per take the project has ever started (deleted ones included). */
export function takes(p) {
  const out = [];
  const push = (x, sceneId, kind, extra = {}) => {
    const paid = !FREE.has(x.provider);
    out.push({
      id: x.id,
      sceneId,
      kind: x.op === "lipsync" ? "lipsync" : kind,
      op: x.op ?? "generate",
      profile: x.profile ?? null,
      parentId: x.parentId ?? x.sourceId ?? x.source?.id ?? null,
      provider: x.provider,
      model: x.model,
      paid,
      status: x.status,
      estimate: paid ? (x.cost ?? null) : 0,
      actual: typeof x.costActual === "number" ? x.costActual : null,
      review: x.review?.state ?? "pending",
      reason: x.review?.reason ?? "",
      seconds: x.duration ?? x.seconds ?? null,
      createdAt: x.createdAt ?? null,
      startedAt: x.startedAt ?? null,
      finishedAt: x.finishedAt ?? null,
      deleted: Boolean(x.deletedAt),
      refused: x.status === "error" && refusedBeforeWork(x.error),
      ...extra,
    });
  };
  for (const [sceneId, a] of Object.entries(p.assets ?? {})) {
    for (const [list, kind] of Object.entries(LISTS)) for (const x of a[list] ?? []) push(x, sceneId, kind);
  }
  for (const x of p.archive?.takes ?? []) push(x, x.sceneId ?? null, x.kind ?? "video");
  const st = p.soundtrackMedia;
  for (const x of st?.music ?? []) push(x, null, "music");
  for (const [, list] of Object.entries(st?.effects ?? {})) for (const x of list ?? []) push(x, null, "sfx");
  // Generated character voices: one record per take that exists now (older takes were replaced).
  for (const s of p.script?.scenes ?? []) {
    for (const [k, d] of (s.dialogue ?? []).entries()) {
      for (const g of [d.voice?.generated ? d.voice : null, ...(d.layers ?? [])].filter(Boolean)) {
        const gen = g.generated ?? {};
        const estimate = FREE.has(gen.provider) ? 0 : estimateCost(gen.provider, "audio", gen.model, { chars: gen.chars ?? 0 });
        push({ id: `${s.id}-${k}-${g.speaker ?? d.speaker}`, provider: gen.provider ?? "elevenlabs", model: gen.model ?? "", status: "done", cost: estimate, op: "voice" }, s.id, "voice");
      }
    }
  }
  return out;
}

/**
 * True when a failed take was turned away before the provider did any work: a rejected key,
 * missing permission or credit, a malformed request, or rate limiting. Such requests are not
 * billed. Other failures (moderation of a finished clip, a timeout while it ran) may be.
 */
export function refusedBeforeWork(error) {
  return /HTTP (400|401|402|403|404|413|415|422|429)\b|avain puuttuu|API_KEY puuttuu/i.test(String(error ?? ""));
}

const sumOf = (list, f = (t) => t.estimate ?? 0) => round(list.reduce((n, t) => n + (f(t) ?? 0), 0));

function group(list, keyFn) {
  const out = {};
  for (const t of list) {
    const k = keyFn(t);
    const g = (out[k] ??= { takes: 0, done: 0, failed: 0, approved: 0, rejected: 0, estimate: 0, unknown: 0 });
    g.takes++;
    if (t.status === "done") g.done++;
    if (t.status === "error" && !t.refused) g.failed++;
    if (t.refused) g.refused = (g.refused ?? 0) + 1;
    if (t.review === "approved") g.approved++;
    if (t.review === "rejected") g.rejected++;
    if (t.refused) continue;
    if (t.estimate === null) g.unknown++;
    else g.estimate = round(g.estimate + t.estimate);
  }
  return out;
}

/** The film's scenes as the export would use them: included ones with their selected clip. */
function usedShots(p) {
  return (p.script?.scenes ?? [])
    .filter((s) => s.include !== false)
    .map((s) => {
      const a = p.assets?.[s.id];
      const pick = (list, id) => (list ?? []).find((x) => x.id === id && x.status === "done") ?? null;
      return { scene: s, video: pick(a?.videos, a?.selected?.video), image: pick(a?.images, a?.selected?.image) };
    });
}

/**
 * The cost summary of a project. "spent" counts finished paid takes and failed ones the provider
 * may have charged (also shown on their own); requests refused before any work are counted but
 * not priced. "committed" is what is still running. All sums are estimates unless "confirmed".
 */
export function summary(p) {
  const all = takes(p);
  const paid = all.filter((t) => t.paid);
  const done = paid.filter((t) => t.status === "done");
  const refused = paid.filter((t) => t.status === "error" && t.refused);
  const failed = paid.filter((t) => t.status === "error" && !t.refused);
  const pending = paid.filter((t) => t.status === "queued" || t.status === "running");
  const visual = (t) => ["image", "video", "lipsync"].includes(t.kind);
  const spent = sumOf([...done, ...failed]);
  const committed = sumOf(pending);
  const confirmed = round((p.costsConfirmed ?? []).reduce((n, c) => n + (Number(c.amount) || 0), 0));

  const shots = usedShots(p);
  const filmSeconds = round(shots.reduce((n, x) => n + (Number(x.scene.seconds) || 0), 0));
  const used = shots.filter((x) => x.video || x.image);
  const visualSpent = sumOf([...done, ...failed].filter(visual));
  const approvedVisual = paid.filter((t) => visual(t) && t.review === "approved").length;
  const generatedVisual = paid.filter((t) => visual(t) && t.status !== "queued" && t.status !== "running" && !t.refused);

  // Forecast: what is spent and running, plus the scenes that still have no picture at the cost
  // one used shot has cost so far (or the plan's single-run estimate before there is data).
  const missing = shots.filter((x) => !x.video && !x.image);
  const perUsed = used.length && visualSpent ? visualSpent / used.length : null;
  const planned = missing.reduce((n, x) => {
    const v = p.presets?.mode === "stills" ? null : p.providers?.video?.[0];
    const i = p.presets?.mode === "text2video" ? null : p.providers?.image?.[0];
    return n + (v ? estimateCost(v.provider, "video", v.model, { seconds: x.scene.seconds }) ?? 0 : 0) + (i ? estimateCost(i.provider, "image", i.model) ?? 0 : 0);
  }, 0);
  const remaining = perUsed !== null ? perUsed * missing.length : planned;

  const limit = typeof p.budget?.limit === "number" ? p.budget.limit : null;
  const models = group(paid, (t) => `${t.provider} · ${t.model}`);
  for (const g of Object.values(models)) {
    const reviewed = g.approved + g.rejected;
    g.approvalRate = reviewed ? round(g.approved / reviewed) : null;
    g.perApproved = g.approved ? round(g.estimate / g.approved) : null;
  }
  return {
    currency: CURRENCY,
    budget: limit,
    spent,
    committed,
    remaining: limit === null ? null : round(limit - spent - committed),
    confirmed,
    failed: { takes: failed.length, estimate: sumOf(failed) },
    refused: refused.length,
    unknownPrice: paid.filter((t) => t.estimate === null && !t.refused).length,
    byKind: group(paid, (t) => t.kind),
    byProfile: group(paid.filter(visual), (t) => t.profile ?? "ei profiilia"),
    byModel: models,
    byScene: group(paid.filter((t) => t.sceneId), (t) => t.sceneId),
    takes: {
      generated: generatedVisual.length,
      approved: approvedVisual,
      rejected: paid.filter((t) => visual(t) && t.review === "rejected").length,
      usedShots: used.length,
      perUsedShot: used.length ? round(visualSpent / used.length) : null,
      perApproved: approvedVisual ? round(visualSpent / approvedVisual) : null,
      generationsPerUsedShot: used.length ? round(generatedVisual.length / used.length) : null,
    },
    film: { seconds: filmSeconds, perSecond: filmSeconds ? round(spent / filmSeconds) : null },
    forecast: { total: round(spent + committed + remaining), missingScenes: missing.length, basis: perUsed !== null ? "toteutunut kustannus / käytetty otos" : "suunnitelman yksi ajokerta" },
  };
}

/**
 * Refuses a paid start that would take the project over its budget, unless the user confirmed
 * the overrun. A take without a known price counts as an overrun risk when a budget is set.
 */
export function checkBudget(p, cost, { confirmBudget = false } = {}) {
  const limit = typeof p.budget?.limit === "number" ? p.budget.limit : null;
  if (limit === null || confirmBudget) return;
  const s = summary(p);
  const after = s.spent + s.committed + (cost ?? 0);
  if (cost === null || cost === undefined) {
    throw fail(409, `Hinta ei ole tiedossa ja projektilla on budjetti $${limit.toFixed(2)} (käytetty $${(s.spent + s.committed).toFixed(2)}): vahvista budjetti ensin.`);
  }
  if (after > limit + 1e-9) {
    throw fail(409, `Budjetti $${limit.toFixed(2)} ylittyy: käytetty $${(s.spent + s.committed).toFixed(2)} + tämä $${cost.toFixed(2)} = $${after.toFixed(2)}. Vahvista budjetti ensin.`);
  }
}

/** Validates a review update: { state, reason?, costActual? }. */
export function reviewPatch(body) {
  const out = {};
  if (body.state !== undefined) {
    if (!REVIEW_STATES.includes(body.state)) throw fail(400, "tuntematon hyväksyntätila");
    out.review = { state: body.state, reason: String(body.reason ?? "").slice(0, 500), at: new Date().toISOString() };
  }
  if (body.costActual !== undefined) {
    const n = body.costActual === null || body.costActual === "" ? null : Number(body.costActual);
    if (n !== null && !(Number.isFinite(n) && n >= 0)) throw fail(400, "toteutunut kustannus on virheellinen");
    out.costActual = n;
  }
  return out;
}

/** Validates the project budget: { limit } in USD, or null to remove it. */
export function budgetValue(body) {
  if (body === null || body?.limit === null || body?.limit === "") return null;
  const n = Number(body?.limit);
  if (!(Number.isFinite(n) && n >= 0)) throw fail(400, "budjetti on virheellinen");
  return { limit: round(n), currency: CURRENCY };
}

/** Validates a confirmed cost entry from an invoice or the provider's console. */
export function confirmedEntry(body) {
  const amount = Number(body?.amount);
  if (!(Number.isFinite(amount) && amount >= 0)) throw fail(400, "summa on virheellinen");
  return {
    id: `c${Date.now().toString(36)}`,
    date: /^\d{4}-\d{2}-\d{2}$/.test(body?.date ?? "") ? body.date : new Date().toISOString().slice(0, 10),
    provider: String(body?.provider ?? "").slice(0, 40),
    amount: round(amount),
    note: String(body?.note ?? "").slice(0, 200),
  };
}
