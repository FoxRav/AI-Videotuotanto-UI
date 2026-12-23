// Audio inference: narration per scene.
// generateSpeech(provider, { model, voice, text }) → { buffer, ext }
import { key } from "./keys.js";
import { ProviderError, requestBuffer } from "./http.js";
import { mockSpeech } from "./mock.js";

async function openaiSpeech({ model, voice, text, instructions }) {
  const json = { model, voice: voice || "alloy", input: text, response_format: "mp3" };
  if (instructions && !model.startsWith("tts-1")) json.instructions = instructions;
  const buffer = await requestBuffer("OpenAI", "https://api.openai.com/v1/audio/speech", {
    headers: { Authorization: `Bearer ${key("openai")}` },
    json,
  });
  return { buffer, ext: "mp3" };
}

async function elevenSpeech({ model, voice, text, language, stability }) {
  if (!voice) throw new ProviderError("ElevenLabs", "ääni-ID puuttuu");
  const json = { text, model_id: model };
  // language_code steers pronunciation; eleven_multilingual_v2 does not take it.
  if (language && model !== "eleven_multilingual_v2") json.language_code = language;
  if (stability !== undefined) json.voice_settings = { stability, similarity_boost: 0.75 };
  const buffer = await requestBuffer(
    "ElevenLabs",
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
    { headers: { "xi-api-key": key("elevenlabs"), Accept: "audio/mpeg" }, json },
  );
  return { buffer, ext: "mp3" };
}

export async function generateSpeech(providerId, args) {
  switch (providerId) {
    case "mock":
      return mockSpeech(args);
    case "openai":
      return openaiSpeech(args);
    case "elevenlabs":
      return elevenSpeech(args);
    default:
      throw new ProviderError(providerId, "ei ääniadapteria");
  }
}
