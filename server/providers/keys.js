import { env } from "../env.js";
import { PROVIDERS, provider } from "./catalog.js";
import { ProviderError } from "./http.js";

export function hasKey(id) {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) return false;
  if (!p.envKey) return true;
  return Boolean(env(p.envKey));
}

export function key(id) {
  const p = provider(id);
  if (!p.envKey) return "";
  const value = env(p.envKey);
  if (!value) throw new ProviderError(p.name, `API-avain puuttuu: aseta ${p.envKey} tiedostoon .env`);
  return value;
}

/** What the browser may see: provider metadata and whether a key is set, never the key. */
export function publicCatalog() {
  return PROVIDERS.map((p) => ({
    id: p.id,
    name: p.name,
    envKey: p.envKey,
    keyUrl: p.keyUrl,
    note: p.note,
    verified: p.verified ?? null,
    listModels: Boolean(p.listModels),
    hasKey: hasKey(p.id),
    kinds: p.kinds,
  }));
}
