// The catalogue of API surfaces ("API-pinnat"). One entry per provider; each lists the
// kinds of inference it offers (text, image, video, audio) and suggested models per kind.
//
// Model IDs drift fast. The `models` lists are suggestions only: the UI lets the user type
// any model ID, and the "Hae mallit" button lists the models a key can see (listModels).
// `verified` records what was checked against the provider's docs (date) — never a promise
// that a live call works. Change this file when providers change.

export const KINDS = ["text", "image", "video", "audio"];

export const KIND_LABELS = {
  text: "Teksti (käsikirjoitus)",
  image: "Kuva (avainkuvat)",
  video: "Video (klipit)",
  audio: "Ääni (kertojaääni)",
};

/** @type {Array<object>} */
export const PROVIDERS = [
  {
    id: "mock",
    name: "Testitila (ei API-kutsuja)",
    envKey: null,
    keyUrl: null,
    note: "Paikallinen testimoottori: tekee käsikirjoituksen tarinan lauseista, värikuvat, ffmpeg-liikeklipit ja merkkiäänen. Ilmainen, ei avainta.",
    kinds: {
      text: { models: ["mock-writer"] },
      image: { models: ["mock-gradient"], refs: 14, edit: true },
      video: {
        models: ["mock-kenburns"],
        imageToVideo: true,
        textToVideo: true,
        refs: 14,
        edit: { models: ["mock-kenburns"], maxSeconds: 30 },
        extend: { models: ["mock-kenburns"], maxAdd: 10, maxInput: 30 },
        // Two resolutions so the draft → final flow can be tried for free.
        resolutions: { "mock-kenburns": { "480p": 0, "720p": 0 } },
      },
      audio: { models: ["mock-tone"] },
      music: { models: ["mock-chords"] },
      sfx: { models: ["mock-sweep"] },
    },
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    envKey: "ANTHROPIC_API_KEY",
    keyUrl: "https://platform.claude.com/settings/keys",
    note: "Paras käsikirjoittaja: rakenteinen JSON-käsikirjoitus (structured outputs). Virallinen SDK.",
    verified: "2026-12-23 (skill + docs)",
    listModels: true,
    kinds: {
      text: { models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"] },
    },
  },
  {
    id: "openai",
    name: "OpenAI",
    envKey: "OPENAI_API_KEY",
    keyUrl: "https://platform.openai.com/api-keys",
    note: "Teksti, kuvat (gpt-image) ja puhe. Sora-video-API suljettiin 24.9.2026, joten videota ei ole.",
    verified: "2026-12-23 (models-sivu; mallitunnukset päätelty, tarkista Hae mallit -napilla)",
    listModels: true,
    kinds: {
      text: { models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-5.6-luna"] },
      image: { models: ["gpt-image-2.6-sunburst", "gpt-image-2.5-sunburst"], refs: 10, edit: true },
      audio: { models: ["gpt-4o-mini-tts", "tts-1-hd"], voices: ["alloy", "ash", "coral", "echo", "nova", "onyx", "sage", "shimmer"] },
    },
  },
  {
    id: "xai",
    name: "xAI Grok",
    envKey: "XAI_API_KEY",
    keyUrl: "https://console.x.ai",
    note: "Grok Imagine: kuva, kuvan muokkaus, video (kuva→video, viitekuvat), videon muokkaus ja jatkaminen. EuroNyt-sarjakuvien moottori.",
    verified: "2026-12-23 (docs.grok.com + /v1/models omalla avaimella)",
    listModels: true,
    base: ["https://api.x.ai/v1", "https://api.grok.com/v1"],
    kinds: {
      text: { models: ["grok-4.7", "grok-4.6", "grok-4.3"] },
      image: {
        models: ["grok-imagine-image", "grok-imagine-image-2.0"],
        pricePerImage: { "grok-imagine-image": 0.02, "grok-imagine-image-2.0": 0.04 },
        refs: 5,
        edit: true,
      },
      video: {
        models: ["grok-imagine-video-1.5-lite", "grok-imagine-video", "grok-imagine-video-1.5"],
        imageToVideo: true,
        textToVideo: true,
        maxSeconds: 15,
        refs: 14,
        edit: { models: ["grok-imagine-video"], maxSeconds: 8.7 },
        extend: { models: ["grok-imagine-video"], maxAdd: 10, maxInput: 15 },
        // 720p, which the app asks for unless a draft resolution is chosen (1.5: $0.08/s at 480p, $0.14/s at 720p).
        pricePerSecond: { "grok-imagine-video-1.5-lite": 0.02, "grok-imagine-video": 0.05, "grok-imagine-video-1.5": 0.14 },
        // Resolutions a model can be asked for, cheapest first, with their price per second
        // (480p run live 2026-12-24: 848×480, 24 fps, 5 s text → video in 29 s).
        resolutions: { "grok-imagine-video-1.5": { "480p": 0.08, "720p": 0.14 } },
      },
    },
  },
  {
    id: "google",
    name: "Google Gemini",
    envKey: "GEMINI_API_KEY",
    keyUrl: "https://aistudio.google.com/apikey",
    note: "Gemini-teksti, Nano Banana -kuvat ja Gemini Omni Flash -video (Interactions API). Veo 3.1 Preview suljettiin 22.10.2026.",
    verified: "2026-12-23 (aistudio.google.com/docs: omni, image-generation)",
    listModels: true,
    kinds: {
      text: { models: ["gemini-3.1-pro", "gemini-3.1-flash"] },
      image: { models: ["gemini-nano-banana-3", "gemini-3.1-flash-image", "gemini-3-pro-image"], refs: 14, edit: true },
      video: {
        models: ["gemini-omni-1.2-flash"],
        imageToVideo: true,
        textToVideo: true,
        maxSeconds: 15,
        refs: 6,
        edit: { models: ["gemini-omni-1.2-flash"], maxSeconds: 15, note: "Ladatun videon muokkaus ei ole käytössä EU/ETA-alueella, Sveitsissä eikä Isossa-Britanniassa." },
      },
    },
  },
  {
    id: "runway",
    name: "Runway",
    envKey: "RUNWAYML_API_SECRET",
    keyUrl: "https://dev.runwayml.com",
    note: "Gen-4.5 ja monen kumppanin mallit yhden rajapinnan takana (Kling, Veo, Seedance, Hailuo…). Kuva→video, teksti→video, video→video-muokkaus (Aleph) ja gen4_image viitekuvilla.",
    verified: "2026-12-23 (docs.dev.runwayml.com, X-Runway-Version 2024-11-06)",
    kinds: {
      image: { models: ["gen4_image", "gen4_image_turbo"], refs: 3, edit: true },
      video: {
        models: ["gen4.5", "gen4_turbo", "kling_4_5", "seedance2_6", "veo3.1", "hailuo3"],
        imageToVideo: true,
        textToVideo: true,
        maxSeconds: 10,
        edit: { models: ["aleph2", "gemini_omni_flash_1.2", "kling_4"], maxSeconds: 30, note: "aleph2 muokkaa kehotteella; gemini_omni_flash_1.2 ottaa myös viitekuvat." },
      },
    },
  },
  {
    id: "byteplus",
    name: "BytePlus ModelArk (Seedance)",
    envKey: "ARK_API_KEY",
    keyUrl: "https://ai.byteplus.com/ark/region:ap-southeast-1/apiKey",
    note: "Seedance 2.0 suoraan ByteDancelta: kuva → video (kuva on ensimmäinen ruutu) tai teksti → video, 4–15 s, 720p. Mallit pitää ottaa käyttöön konsolin Model activation -sivulla, ja se vaatii vähintään 30 USD saldon. Kuvaa, jossa on oikean ihmisen kasvot, ei hyväksytä sellaisenaan: se vaatii henkilövarmennetun muotokuva-assetin.",
    verified: "2026-12-23 (docs.byteplus.com: create/get video generation task, model-pricing)",
    kinds: {
      video: {
        models: ["dreamina-seedance-2-0-260128", "dreamina-seedance-2-0-fast-260128", "dreamina-seedance-2-0-mini-260615"],
        imageToVideo: true,
        textToVideo: true,
        maxSeconds: 15,
        // 720p 16:9 without input video: 21 600 tokens/s × $7.00 / $5.60 / $3.50 per million tokens.
        pricePerSecond: { "dreamina-seedance-2-0-260128": 0.1512, "dreamina-seedance-2-0-fast-260128": 0.121, "dreamina-seedance-2-0-mini-260615": 0.0756 },
      },
    },
  },
  {
    id: "luma",
    name: "Luma Dream Machine",
    envKey: "LUMA_API_KEY",
    keyUrl: "https://lumalabs.ai/api/keys",
    note: "Ray 2 -video tekstistä. Kuva→video vaatii julkisen kuva-URL:n, joten täällä vain teksti→video.",
    verified: "2026-12-23 (docs.lumalabs.ai; sivu voi olla vanhentunut)",
    kinds: {
      video: { models: ["ray-2", "ray-flash-2"], imageToVideo: false, textToVideo: true, maxSeconds: 9 },
    },
  },
  {
    id: "bfl",
    name: "Black Forest Labs FLUX",
    envKey: "BFL_API_KEY",
    keyUrl: "https://dashboard.bfl.ai",
    note: "FLUX.2-kuvat: tarkka kuvanlaatu ja tyylin hallinta.",
    verified: "2026-12-23 (docs.bfl.ai)",
    kinds: {
      image: { models: ["flux-2-pro", "flux-2-max", "flux-2-flex", "flux-pro-1.1-ultra"], refs: 8, edit: true },
    },
  },
  {
    id: "stability",
    name: "Stability AI",
    envKey: "STABILITY_API_KEY",
    keyUrl: "https://platform.stability.ai/account/keys",
    note: "Stable Image -kuvat (core / ultra / sd3.5). Ei tarkistettu tällä viikolla.",
    kinds: {
      image: { models: ["core", "ultra", "sd3.5-large"] },
    },
  },
  {
    id: "fal",
    name: "fal.ai",
    envKey: "FAL_KEY",
    keyUrl: "https://fal.ai/dashboard/keys",
    note: "Satoja malleja jonorajapinnan kautta (Kling, Wan, Hunyuan, FLUX…). Kirjoita mallin polku, esim. fal-ai/flux/dev. Ei tarkistettu tällä viikolla.",
    kinds: {
      image: { models: ["fal-ai/flux/dev", "fal-ai/flux-pro/v1.1-ultra"] },
      video: { models: ["fal-ai/kling-video/v2.1/standard/image-to-video", "fal-ai/wan/v2.2-a14b/text-to-video"], imageToVideo: true, textToVideo: true },
    },
  },
  {
    id: "replicate",
    name: "Replicate",
    envKey: "REPLICATE_API_TOKEN",
    keyUrl: "https://replicate.com/account/api-tokens",
    note: "Mallit owner/name-tunnuksella. Video: sama Grok Imagine Video 1.5 kuin xAI:llä ($0.08/s, 1–15 s) ja Seedance 2.0 ilman BytePlusin 30 USD:n kynnystä. Krediitti ostetaan etukäteen (Cloudflaren omistama, maksut Stripen kautta).",
    verified: "2026-12-23 (mallisivujen syöte- ja hintatiedot: xai/grok-imagine-video-1.5, bytedance/seedance-2.0)",
    kinds: {
      image: { models: ["black-forest-labs/flux-schnell", "black-forest-labs/flux-1.1-pro"] },
      video: {
        models: ["xai/grok-imagine-video-1.5", "bytedance/seedance-2.0", "bytedance/seedance-2.0-fast", "minimax/video-01", "wan-video/wan-2.2-t2v-fast"],
        imageToVideo: true,
        textToVideo: true,
        maxSeconds: 15,
        // Model pages 2026-12-23: Grok one flat price; Seedance 720p without input video.
        pricePerSecond: { "xai/grok-imagine-video-1.5": 0.08, "bytedance/seedance-2.0": 0.18 },
      },
    },
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    envKey: "ELEVENLABS_API_KEY",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    note: "Kertojaääni (ääni-ID Ääni-kenttään), hahmojen repliikit, taustamusiikki osioittain ja ääniefektit. Hinnat api-hinnastosta 2026-12-23: puhe $0.08/1000 merkkiä (Flash $0.04), musiikki $0.15/min, efektit $0.12/min; tilauksen merkkikiintiö kuluu ensin.",
    kinds: {
      // George (premade) as the default: older tutorial voices are retired and fail.
      audio: {
        models: ["eleven_v4", "eleven_v3", "eleven_multilingual_v2", "eleven_flash_v2_5"],
        voices: ["JBFqnCBsd6RMkjVDRZzb"],
        pricePerKChars: { eleven_v4: 0.08, eleven_v3: 0.08, eleven_multilingual_v2: 0.08, eleven_flash_v2_5: 0.04 },
      },
      // music_v2_5 is current; music_v1 is removed on 2027-01-31. The v2 price per minute was not
      // published in the docs read on 2026-12-23: the v1 rate is used as the estimate.
      music: { models: ["music_v2_5", "music_v2", "music_v1"], pricePerSecond: { music_v2_5: 0.15 / 60, music_v2: 0.15 / 60, music_v1: 0.15 / 60 } },
      sfx: { models: ["eleven_text_to_sound_v2", "eleven_text_to_sound_v3"], pricePerSecond: { eleven_text_to_sound_v2: 0.12 / 60, eleven_text_to_sound_v3: 0.12 / 60 } },
    },
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    envKey: "OPENROUTER_API_KEY",
    keyUrl: "https://openrouter.ai/keys",
    note: "Yksi avain sadoille tekstimalleille (OpenAI-yhteensopiva).",
    listModels: true,
    kinds: { text: { models: ["anthropic/claude-opus-5-5", "x-ai/grok-4.7", "google/gemini-3.1-pro"] } },
  },
  {
    id: "mistral",
    name: "Mistral",
    envKey: "MISTRAL_API_KEY",
    keyUrl: "https://console.mistral.ai/api-keys",
    note: "Eurooppalainen tekstimalli (OpenAI-yhteensopiva).",
    listModels: true,
    kinds: { text: { models: ["mistral-large-latest", "mistral-medium-latest"] } },
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    envKey: "DEEPSEEK_API_KEY",
    keyUrl: "https://platform.deepseek.com/api_keys",
    note: "Edullinen tekstimalli (OpenAI-yhteensopiva).",
    listModels: true,
    kinds: { text: { models: ["deepseek-v4-pro", "deepseek-flash"] } },
  },
  {
    id: "groq",
    name: "Groq",
    envKey: "GROQ_API_KEY",
    keyUrl: "https://console.groq.com/keys",
    note: "Erittäin nopea avoimien mallien tekstipalvelu (OpenAI-yhteensopiva).",
    listModels: true,
    kinds: { text: { models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"] } },
  },
];

/** OpenAI-compatible chat-completions hosts. */
export const OPENAI_COMPATIBLE = {
  openai: "https://api.openai.com/v1",
  xai: "https://api.x.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  mistral: "https://api.mistral.ai/v1",
  deepseek: "https://api.deepseek.com/v1",
  groq: "https://api.groq.com/openai/v1",
};

export function provider(id) {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`Tuntematon API-pinta: ${id}`);
  return p;
}

/**
 * Video resolutions a model can be asked for, cheapest first: [{ resolution, pricePerSecond }].
 * Models not listed get the app's one standard resolution (720p) only.
 */
export function resolutionsOf(providerId, model) {
  const k = PROVIDERS.find((x) => x.id === providerId)?.kinds?.video;
  const table = k?.resolutions?.[model];
  if (!table) return [{ resolution: "720p", pricePerSecond: k?.pricePerSecond?.[model] ?? (providerId === "mock" ? 0 : null) }];
  return Object.entries(table).map(([resolution, pricePerSecond]) => ({ resolution, pricePerSecond }));
}

/** Rough cost estimate in USD, or null when the price is not known. */
export function estimateCost(providerId, kind, model, { seconds = 0, chars = 0, resolution = null } = {}) {
  const k = PROVIDERS.find((x) => x.id === providerId)?.kinds?.[kind];
  if (!k) return null;
  if (providerId === "mock") return 0;
  if (kind === "video" && resolution && k.resolutions?.[model]) {
    const price = k.resolutions[model][resolution];
    return price === undefined ? null : price * seconds;
  }
  if (kind === "image" && k.pricePerImage?.[model] !== undefined) return k.pricePerImage[model];
  if (["video", "music", "sfx"].includes(kind) && k.pricePerSecond?.[model] !== undefined) return k.pricePerSecond[model] * seconds;
  if (kind === "audio" && k.pricePerKChars?.[model] !== undefined) return (k.pricePerKChars[model] * chars) / 1000;
  return null;
}
