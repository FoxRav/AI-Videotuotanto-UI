// Text inference: the script writer. Every adapter takes
// { model, system, prompt, schema } and returns { text, json, usage }.
// When `schema` is given the adapter asks for JSON that matches it and parses it.
import Anthropic from "@anthropic-ai/sdk";
import { OPENAI_COMPATIBLE } from "./catalog.js";
import { key } from "./keys.js";
import { ProviderError, request } from "./http.js";
import { mockText } from "./mock.js";

function parseJson(providerName, text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }
    throw new ProviderError(providerName, "vastaus ei ollut kelvollista JSONia");
  }
}

// --- Anthropic (official SDK) --------------------------------------------------------

let anthropicClient = null;
function anthropic() {
  if (!anthropicClient) anthropicClient = new Anthropic({ apiKey: key("anthropic"), maxRetries: 2 });
  return anthropicClient;
}

const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"]);

async function anthropicText({ model, system, prompt, schema, effort = "high" }) {
  const params = {
    model,
    max_tokens: 64000,
    system,
    messages: [{ role: "user", content: prompt }],
    thinking: { type: "adaptive" },
    output_config: { effort, ...(schema ? { format: { type: "json_schema", schema } } : {}) },
  };
  if (model.startsWith("claude-haiku-4") || model.startsWith("claude-3")) {
    delete params.thinking;
    delete params.output_config.effort;
  }
  let message;
  try {
    if (FALLBACK_MODELS.has(model)) {
      // Server-side refusal fallback: on a policy decline the API re-runs the request on a
      // suitable fallback model inside the same call.
      message = await anthropic()
        .beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
        .finalMessage();
    } else {
      message = await anthropic().messages.stream(params).finalMessage();
    }
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      throw new ProviderError("Anthropic", `HTTP ${err.status ?? "?"} ${err.message}`, { status: err.status ?? 0 });
    }
    throw err;
  }
  if (message.stop_reason === "refusal") {
    throw new ProviderError("Anthropic", `malli kieltäytyi (${message.stop_details?.category ?? "ei luokkaa"})`);
  }
  if (message.stop_reason === "max_tokens") throw new ProviderError("Anthropic", "vastaus katkesi (max_tokens)");
  const text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return {
    text,
    json: schema ? parseJson("Anthropic", text) : undefined,
    usage: { input: message.usage.input_tokens, output: message.usage.output_tokens, model: message.model },
  };
}

// --- OpenAI-compatible chat completions (OpenAI, xAI, OpenRouter, Mistral, DeepSeek, Groq)

function strictSchema(schema) {
  return { name: "script", strict: true, schema };
}

async function openaiCompatible(providerId, { model, system, prompt, schema }) {
  const base = OPENAI_COMPATIBLE[providerId];
  const body = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ],
  };
  // json_schema is widely supported; Mistral/DeepSeek/Groq use json_object mode instead.
  if (schema) {
    body.response_format = ["openai", "xai", "openrouter"].includes(providerId)
      ? { type: "json_schema", json_schema: strictSchema(schema) }
      : { type: "json_object" };
    if (body.response_format.type === "json_object") {
      body.messages[0].content += `\n\nVastaa pelkkänä JSON-objektina, joka noudattaa tätä skeemaa:\n${JSON.stringify(schema)}`;
    }
  }
  const data = await request(providerId, `${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key(providerId)}` },
    json: body,
    timeout: 600_000,
  });
  const text = data?.choices?.[0]?.message?.content ?? "";
  if (!text) throw new ProviderError(providerId, "tyhjä vastaus");
  return {
    text,
    json: schema ? parseJson(providerId, text) : undefined,
    usage: { input: data.usage?.prompt_tokens, output: data.usage?.completion_tokens, model: data.model ?? model },
  };
}

// --- Google Gemini (generateContent) -----------------------------------------------------

function geminiSchema(schema) {
  // Gemini's responseSchema is an OpenAPI subset: drop additionalProperties.
  if (Array.isArray(schema)) return schema.map(geminiSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "additionalProperties") continue;
    out[k] = geminiSchema(v);
  }
  return out;
}

async function geminiText({ model, system, prompt, schema }) {
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: schema ? { responseMimeType: "application/json", responseSchema: geminiSchema(schema) } : {},
  };
  const data = await request("Google", `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key("google") },
    json: body,
    timeout: 600_000,
  });
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
  if (!text) throw new ProviderError("Google", `tyhjä vastaus (${data?.candidates?.[0]?.finishReason ?? "?"})`);
  return {
    text,
    json: schema ? parseJson("Google", text) : undefined,
    usage: { input: data.usageMetadata?.promptTokenCount, output: data.usageMetadata?.candidatesTokenCount, model },
  };
}

export async function generateText(providerId, args) {
  switch (providerId) {
    case "mock":
      return mockText(args);
    case "anthropic":
      return anthropicText(args);
    case "google":
      return geminiText(args);
    default:
      if (OPENAI_COMPATIBLE[providerId]) return openaiCompatible(providerId, args);
      throw new ProviderError(providerId, "ei tekstiadapteria");
  }
}

/** Model IDs visible to the configured key (the "Hae mallit" button). */
export async function listModels(providerId) {
  if (providerId === "anthropic") {
    const ids = [];
    for await (const m of anthropic().models.list()) ids.push(m.id);
    return ids;
  }
  if (providerId === "google") {
    const data = await request("Google", "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
      headers: { "x-goog-api-key": key("google") },
    });
    return (data.models ?? []).map((m) => m.name.replace(/^models\//, ""));
  }
  if (OPENAI_COMPATIBLE[providerId]) {
    const data = await request(providerId, `${OPENAI_COMPATIBLE[providerId]}/models`, {
      headers: { Authorization: `Bearer ${key(providerId)}` },
    });
    return (data.data ?? []).map((m) => m.id).sort();
  }
  throw new ProviderError(providerId, "mallilistaa ei tueta");
}
