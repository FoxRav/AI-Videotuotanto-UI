// Pre-selections ("esivalinnat"): the basic parameters of the video, chosen with tickboxes
// before any inference. Each option carries the prompt text it adds. The UI renders these
// groups as they are; adding an option here adds it to the UI.

export const PRESET_GROUPS = [
  {
    id: "style",
    label: "Visuaalinen tyyli",
    type: "single",
    options: [
      { id: "hyperreal", label: "Hyperrealistinen", hint: "Valokuvamainen, aito iho ja valo", prompt: "Hyperrealistic photographic footage, shot on a full-frame cinema camera with a 35mm lens, natural skin texture, physically accurate light, fine detail, no illustration look." },
      { id: "cinematic", label: "Elokuvallinen", hint: "Anamorfinen, värimäärätty", prompt: "Cinematic film still look: anamorphic widescreen framing, shallow depth of field, professional colour grade, subtle film grain, motivated lighting." },
      { id: "documentary", label: "Dokumentti", hint: "Luonnollinen, havainnoiva", prompt: "Observational documentary footage: natural available light, handheld realism, unstaged moments, authentic locations." },
      { id: "caricature", label: "Karikatyyri", hint: "EuroNyt-tyylinen pilapiirros", prompt: "Hand-drawn European editorial caricature cartoon: bold black ink outlines, cross-hatching, flat watercolour washes in muted newspaper colours with one strong red accent. Huge heads, exaggerated facial features, wild expressions, small bodies, dynamic slapstick poses. Clearly a drawing on paper. NOT a photograph, NOT photorealistic, NOT a 3D render." },
      { id: "comic", label: "Sarjakuva", hint: "Tussiviiva, rasterit, puhekuplat", prompt: "Comic book art: confident ink linework, flat colours with halftone shading, expressive poses, clear silhouettes, speech balloons only where the script has dialogue." },
      { id: "anime", label: "Anime", hint: "Japanilainen piirroselokuva", prompt: "Hand-drawn Japanese anime film style: clean cel shading, painted backgrounds, expressive eyes, dramatic sky and light." },
      { id: "cg3d", label: "3D-animaatio", hint: "Pehmeä perhe-elokuvan CG", prompt: "Stylised 3D animated feature look: soft global illumination, appealing rounded character design, subsurface skin, rich but gentle colours." },
      { id: "clay", label: "Savianimaatio", hint: "Stop motion, käsin tehty", prompt: "Stop-motion claymation: handmade plasticine characters with visible fingerprints, miniature practical sets, slight frame-to-frame jitter." },
      { id: "watercolor", label: "Vesiväri-kuvitus", hint: "Lastenkirjamainen", prompt: "Watercolour picture-book illustration: soft wet-on-wet washes, visible paper texture, delicate pencil lines, warm palette." },
      { id: "noir", label: "Film noir", hint: "Mustavalkoinen, kovat varjot", prompt: "1940s film noir: high-contrast black and white, hard venetian-blind shadows, wet streets, low-key lighting." },
      { id: "retro", label: "Retro VHS", hint: "80-luvun kotivideo", prompt: "1980s VHS home video look: soft analogue image, chroma bleed, scan lines, slightly washed colours, date-stamp aesthetics without readable text." },
      { id: "motion", label: "Selittävä grafiikka", hint: "Motion graphics, ikonit", prompt: "Clean flat motion-graphics explainer style: simple geometric shapes, bold limited palette, generous negative space, icon-like characters." },
      { id: "papercut", label: "Paperileikkaus", hint: "Kerrostettu paperi", prompt: "Layered paper-cut collage: hand-cut coloured paper layers casting soft shadows, tactile craft texture, shallow diorama depth." },
      { id: "pixel", label: "Pikselitaide", hint: "16-bit-peli", prompt: "16-bit pixel art: crisp pixel grid, limited palette, dithering, side-view scenes like a classic console game (original characters only)." },
    ],
  },
  {
    id: "structure",
    label: "Rakenne",
    type: "single",
    options: [
      { id: "story", label: "Vapaa kertomus", hint: "Alku, käänne, loppu", prompt: "A short story with a clear beginning, a turn and an ending." },
      { id: "comic6", label: "6 ruudun sarjakuva", hint: "Kuusi ruutua, isku lopussa", prompt: "Exactly six panels like a satirical comic strip: every panel has a joke, the strongest punchline lands in panel 6.", sceneCount: 6 },
      { id: "ad", label: "Mainos", hint: "Koukku – hyöty – kehotus", prompt: "A commercial: hook in the first 2 seconds, the benefit shown not told, a clear call to action at the end." },
      { id: "explainer", label: "Selitysvideo", hint: "Ongelma – ratkaisu – yhteenveto", prompt: "An explainer: state the problem, show the solution step by step, end with a one-line summary." },
      { id: "news", label: "Uutisklippi", hint: "Faktat ensin", prompt: "A news clip: the key fact first, then context, then what happens next. Neutral and accurate." },
      { id: "trailer", label: "Traileri", hint: "Nousu, jännite, nimi", prompt: "A trailer: establish the world, raise the stakes, quick-cut climax, end on the title." },
      { id: "music", label: "Musiikkivideo", hint: "Rytmi ja tunnelma", prompt: "A music video: visual rhythm over plot, recurring motifs, cuts on the beat." },
      { id: "tutorial", label: "Opetusvideo", hint: "Vaihe vaiheelta", prompt: "A tutorial: one clear step per scene, show the result at the end." },
    ],
  },
  {
    id: "format",
    label: "Kuvasuhde",
    type: "single",
    options: [
      { id: "16:9", label: "16:9 vaaka", hint: "YouTube, TV, esitykset" },
      { id: "9:16", label: "9:16 pysty", hint: "TikTok, Reels, Shorts" },
      { id: "1:1", label: "1:1 neliö", hint: "Some-syöte" },
      { id: "4:5", label: "4:5 pysty", hint: "Instagram-syöte" },
    ],
  },
  {
    id: "duration",
    label: "Kesto",
    type: "single",
    options: [
      { id: "15", label: "15 s", hint: "3 kohtausta", sceneCount: 3 },
      { id: "30", label: "30 s", hint: "6 kohtausta", sceneCount: 6 },
      { id: "60", label: "60 s", hint: "10 kohtausta", sceneCount: 10 },
      { id: "90", label: "90 s", hint: "14 kohtausta", sceneCount: 14 },
    ],
  },
  {
    id: "mode",
    label: "Videon tuotantotapa",
    type: "single",
    options: [
      { id: "image2video", label: "Kuva → video", hint: "Ensin avainkuva, sitten liike. Johdonmukaisimmat hahmot." },
      { id: "text2video", label: "Teksti → video", hint: "Videomalli tekee kaiken suoraan tekstistä." },
      { id: "stills", label: "Still-kuvat + zoom", hint: "Ei videomallia: kuvat liikkuvat hitaalla zoomilla. Halvin." },
    ],
  },
  {
    id: "tone",
    label: "Tunnelma",
    type: "multi",
    options: [
      { id: "humor", label: "Humoristinen", prompt: "humorous" },
      { id: "satire", label: "Satiirinen", prompt: "satirical, biting" },
      { id: "drama", label: "Dramaattinen", prompt: "dramatic" },
      { id: "inspire", label: "Inspiroiva", prompt: "uplifting, inspiring" },
      { id: "dark", label: "Synkkä", prompt: "dark, ominous" },
      { id: "calm", label: "Rauhallinen", prompt: "calm, contemplative" },
      { id: "tense", label: "Jännittävä", prompt: "tense, suspenseful" },
      { id: "warm", label: "Lämmin", prompt: "warm, tender" },
      { id: "nostalgia", label: "Nostalginen", prompt: "nostalgic" },
      { id: "absurd", label: "Absurdi", prompt: "absurd, surreal" },
    ],
  },
  {
    id: "camera",
    label: "Kamera",
    type: "multi",
    options: [
      { id: "static", label: "Staattinen", prompt: "locked-off static camera" },
      { id: "push", label: "Hidas zoomaus", prompt: "slow push-in" },
      { id: "dolly", label: "Seuranta-ajo", prompt: "smooth tracking dolly shot" },
      { id: "handheld", label: "Käsivara", prompt: "handheld camera with natural shake" },
      { id: "drone", label: "Ilmakuva", prompt: "aerial drone shot" },
      { id: "close", label: "Lähikuvat", prompt: "expressive close-ups" },
      { id: "wide", label: "Laajat yleiskuvat", prompt: "wide establishing shots" },
      { id: "pov", label: "Subjektiivinen (POV)", prompt: "first-person POV shots" },
    ],
  },
  {
    id: "light",
    label: "Valo ja värit",
    type: "single",
    options: [
      { id: "natural", label: "Luonnollinen", prompt: "natural daylight" },
      { id: "golden", label: "Kultainen tunti", prompt: "warm golden-hour light" },
      { id: "neon", label: "Neon-yö", prompt: "neon-lit night, saturated magenta and cyan" },
      { id: "contrast", label: "Kova kontrasti", prompt: "hard high-contrast light" },
      { id: "pastel", label: "Pastelli", prompt: "soft pastel palette" },
      { id: "faded", label: "Haalistunut filmi", prompt: "faded film colours, lifted blacks" },
      { id: "nordic", label: "Pohjoinen talvi", prompt: "cold Nordic winter light, blue hour, snow" },
    ],
  },
  {
    id: "sound",
    label: "Ääni ja teksti",
    type: "multi",
    options: [
      { id: "narration", label: "Kertojaääni", hint: "Puhesynteesi jokaiseen kohtaukseen" },
      { id: "subtitles", label: "Tekstitys", hint: ".srt ja poltettu tekstitys vientiin" },
      { id: "nativeAudio", label: "Videomallin oma ääni", hint: "Taustaäänet videomallista, jos se tukee" },
      { id: "dialogue", label: "Repliikit", hint: "Hahmoille lyhyet repliikit" },
    ],
  },
  {
    id: "language",
    label: "Kieli",
    type: "single",
    options: [
      { id: "fi", label: "Suomi", prompt: "Finnish" },
      { id: "en", label: "Englanti", prompt: "English" },
      { id: "sv", label: "Ruotsi", prompt: "Swedish" },
    ],
  },
  {
    id: "rules",
    label: "Rajaukset",
    type: "multi",
    options: [
      { id: "consistent", label: "Johdonmukaiset hahmot", prompt: "Every character looks identical in every scene." },
      { id: "notext", label: "Ei tekstiä kuviin", prompt: "No written text, letters or logos in the images." },
      { id: "fictional", label: "Vain kuvitteelliset henkilöt", prompt: "Only fictional people; no recognisable real persons." },
      { id: "family", label: "Perheystävällinen", prompt: "Family-friendly: no violence, gore or sexual content." },
      { id: "brandsafe", label: "Ei tuotemerkkejä", prompt: "No real brands, trademarks or copyrighted characters." },
    ],
  },
];

/** Quick presets ("Pikavalinnat"): one click sets several groups at once. */
export const QUICK_PRESETS = [
  {
    id: "euronyt",
    label: "EuroNyt-sarjakuva",
    hint: "Karikatyyri, 6 ruutua, satiiri, kuva → video",
    values: { style: "caricature", structure: "comic6", format: "16:9", duration: "30", mode: "image2video", tone: ["satire", "humor"], camera: ["static", "close"], light: "natural", sound: ["subtitles", "dialogue"], language: "fi", rules: ["consistent", "notext"] },
  },
  {
    id: "hyperad",
    label: "Hyperrealistinen mainos",
    hint: "Valokuvamainen, 30 s, kertoja",
    values: { style: "hyperreal", structure: "ad", format: "16:9", duration: "30", mode: "image2video", tone: ["inspire"], camera: ["dolly", "close"], light: "golden", sound: ["narration", "subtitles"], language: "fi", rules: ["consistent", "notext", "brandsafe"] },
  },
  {
    id: "short",
    label: "Some-shortsi",
    hint: "9:16, 15 s, nopea koukku",
    values: { style: "cinematic", structure: "story", format: "9:16", duration: "15", mode: "text2video", tone: ["tense", "humor"], camera: ["handheld", "close"], light: "neon", sound: ["subtitles", "nativeAudio"], language: "fi", rules: ["consistent"] },
  },
  {
    id: "explainer",
    label: "Selitysvideo",
    hint: "Grafiikka, 60 s, kertoja",
    values: { style: "motion", structure: "explainer", format: "16:9", duration: "60", mode: "stills", tone: ["calm"], camera: ["static", "push"], light: "pastel", sound: ["narration", "subtitles"], language: "fi", rules: ["consistent", "notext"] },
  },
  {
    id: "kidsbook",
    label: "Iltasatu",
    hint: "Vesiväri, lämmin, kertoja",
    values: { style: "watercolor", structure: "story", format: "16:9", duration: "60", mode: "image2video", tone: ["warm", "calm"], camera: ["push", "wide"], light: "golden", sound: ["narration"], language: "fi", rules: ["consistent", "family", "notext"] },
  },
  {
    id: "noirtrailer",
    label: "Noir-traileri",
    hint: "Mustavalko, jännite",
    values: { style: "noir", structure: "trailer", format: "16:9", duration: "30", mode: "image2video", tone: ["tense", "dark"], camera: ["dolly", "close"], light: "contrast", sound: ["narration", "nativeAudio"], language: "fi", rules: ["consistent", "fictional"] },
  },
];

export const DEFAULT_PRESETS = {
  style: "cinematic",
  structure: "story",
  format: "16:9",
  duration: "30",
  mode: "image2video",
  tone: [],
  camera: [],
  light: "natural",
  sound: ["subtitles"],
  language: "fi",
  rules: ["consistent"],
  sceneCount: null,
  negative: "",
  extra: "",
};

export function option(groupId, optionId) {
  return PRESET_GROUPS.find((g) => g.id === groupId)?.options.find((o) => o.id === optionId) ?? null;
}

/** Scene count: explicit value, then a structure that fixes it (6-panel strip), then duration. */
export function sceneCount(presets) {
  if (presets.sceneCount) return Math.max(1, Math.min(30, Number(presets.sceneCount)));
  return option("structure", presets.structure)?.sceneCount ?? option("duration", presets.duration)?.sceneCount ?? 6;
}

export function has(presets, group, id) {
  return Array.isArray(presets[group]) && presets[group].includes(id);
}
