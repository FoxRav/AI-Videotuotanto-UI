// JSON API client.

// Set while a start the user has agreed to take over the project budget is sent again.
let budgetConfirmed = false;

/** Runs `fn` with every JSON request it makes saying the budget overrun is confirmed. */
export async function overBudget(fn) {
  budgetConfirmed = true;
  try {
    return await fn();
  } finally {
    budgetConfirmed = false;
  }
}

async function call(method, url, body) {
  const init = { method, headers: {} };
  if (budgetConfirmed && body && typeof body === "object" && !Array.isArray(body)) body = { ...body, confirmBudget: true };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

const EXT_TYPES = { wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska" };

/** Sends a file as the raw request body (images and videos; audio on the voice route). */
async function upload(url, file) {
  const type = file.type || EXT_TYPES[file.name.split(".").pop().toLowerCase()] || "application/octet-stream";
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": type }, body: file });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

export const api = {
  catalog: () => call("GET", "/api/catalog"),
  reloadKeys: () => call("POST", "/api/settings/reload", {}),
  models: (provider) => call("GET", `/api/providers/${provider}/models`),
  projects: () => call("GET", "/api/projects"),
  create: (name) => call("POST", "/api/projects", { name }),
  get: (id) => call("GET", `/api/projects/${id}`),
  patch: (id, fields) => call("PATCH", `/api/projects/${id}`, fields),
  remove: (id) => call("DELETE", `/api/projects/${id}`),
  writeScript: (id) => call("POST", `/api/projects/${id}/script/generate`, {}),
  saveScript: (id, script) => call("PUT", `/api/projects/${id}/script`, { script }),
  prompts: (id, sceneId) => call("GET", `/api/projects/${id}/scenes/${sceneId}/prompts`),
  generate: (id, sceneId, kind, body) => call("POST", `/api/projects/${id}/scenes/${sceneId}/${kind}`, body),
  select: (id, sceneId, kind, assetId) => call("POST", `/api/projects/${id}/scenes/${sceneId}/select`, { kind, assetId }),
  lipsync: (id, sceneId, assetId, confirmCost) => call("POST", `/api/projects/${id}/scenes/${sceneId}/lipsync`, { assetId, confirmCost }),
  deleteAsset: (id, sceneId, assetId) => call("DELETE", `/api/projects/${id}/scenes/${sceneId}/assets/${assetId}`),
  generateAll: (id, opts) => call("POST", `/api/projects/${id}/generate-all`, opts),
  plan: (id) => call("GET", `/api/projects/${id}/plan`),
  review: (id, sceneId, assetId, fields) => call("POST", `/api/projects/${id}/scenes/${sceneId}/assets/${assetId}/review`, fields),
  costs: (id) => call("GET", `/api/projects/${id}/costs`),
  setBudget: (id, limit) => call("PUT", `/api/projects/${id}/budget`, { limit }),
  addConfirmedCost: (id, entry) => call("POST", `/api/projects/${id}/costs/confirmed`, entry),
  removeConfirmedCost: (id, entryId) => call("DELETE", `/api/projects/${id}/costs/confirmed/${entryId}`),
  music: (id, confirmCost) => call("POST", `/api/projects/${id}/soundtrack/music`, { confirmCost }),
  effects: (id, opts) => call("POST", `/api/projects/${id}/soundtrack/effects`, opts),
  selectMusic: (id, musicId) => call("POST", `/api/projects/${id}/soundtrack/select`, { musicId }),
  exportVideo: (id, opts) => call("POST", `/api/projects/${id}/export`, opts),
  publish: (id, exportId) => call("POST", `/api/projects/${id}/exports/${exportId}/publish`, {}),
  openPublished: (id) => call("POST", `/api/projects/${id}/publish/open`, {}),
  uploadToScene: (id, sceneId, file) => upload(`/api/projects/${id}/scenes/${sceneId}/upload`, file),
  uploadVoice: (id, sceneId, k, file) => upload(`/api/projects/${id}/scenes/${sceneId}/dialogue/${k}/voice`, file),
  removeVoice: (id, sceneId, k) => call("DELETE", `/api/projects/${id}/scenes/${sceneId}/dialogue/${k}/voice`),
  removeGenerated: (id, sceneId, k) => call("DELETE", `/api/projects/${id}/scenes/${sceneId}/dialogue/${k}/generated`),
  generateVoices: (id, opts) => call("POST", `/api/projects/${id}/voices/generate`, opts),
  recolourVoices: (id) => call("POST", `/api/projects/${id}/voices/recolour`, {}),
  elevenVoices: () => call("GET", "/api/voices/elevenlabs"),
  importRef: (id, sceneId, refId) => call("POST", `/api/projects/${id}/scenes/${sceneId}/import`, { refId }),
  sceneFromRef: (id, refId) => call("POST", `/api/projects/${id}/scenes/from-ref`, { refId }),
  // reference library
  library: () => call("GET", "/api/library"),
  createRef: (fields) => call("POST", "/api/library", fields),
  patchRef: (refId, fields) => call("PATCH", `/api/library/${refId}`, fields),
  deleteRef: (refId) => call("DELETE", `/api/library/${refId}`),
  uploadRefMedia: (refId, file) => upload(`/api/library/${refId}/media`, file),
  deleteRefMedia: (refId, file) => call("DELETE", `/api/library/${refId}/media/${file}`),
  captionRefMedia: (refId, file, caption) => call("PATCH", `/api/library/${refId}/media/${file}`, { caption }),
};

export const libUrl = (file) => `/files/library/media/${file}`;

export const fileUrl = (projectId, rel) => `/files/${projectId}/${rel}`;
