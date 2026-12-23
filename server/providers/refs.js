// Reference images for inference: which pictures go to the provider, in what order, and the
// sentence that tells the model what each picture is.
//
// refs: [{ name, tag, kind, description, images: [Buffer] }] (library.loadForInference)

const KIND_EN = { person: "person", object: "object/product", place: "place", style: "style reference", other: "reference" };

/**
 * Packs a source image (the picture being edited, if any) and the references into at most
 * `max` images. `label(i)` names the i-th image in the prompt (e.g. "<IMAGE_0>", "image 1").
 * References that do not fit (or have no pictures) are described in words only.
 * → { images: [Buffer], note: string, dropped: [names] }
 */
export function packInputs({ source = null, refs = [], max = 0, label = (i) => `image ${i + 1}`, sourceIs = "the image to edit" }) {
  const images = [];
  const lines = [];
  const dropped = [];
  if (source && max > 0) {
    images.push(source);
    lines.push(`${label(0)} is ${sourceIs}.`);
  }
  for (const r of refs) {
    const room = max - images.length;
    const what = `"${r.name}" (${KIND_EN[r.kind] ?? "reference"}${r.description ? `: ${r.description}` : ""})`;
    if (room <= 0 || !r.images.length) {
      if (r.images.length) dropped.push(r.name);
      lines.push(`${what} has no picture attached here; follow the description.`);
      continue;
    }
    const take = r.images.slice(0, room);
    const names = take.map((_, k) => label(images.length + k));
    images.push(...take);
    const caps = (r.captions ?? []).slice(0, take.length);
    if (caps.some(Boolean)) {
      // Each picture says what it shows: a face, a tattoo, the back of a car...
      lines.push(`${what}:`);
      names.forEach((n, k) => lines.push(`- ${n}: ${caps[k] || "general look"}`));
    } else {
      lines.push(`${names.join(", ")} ${take.length > 1 ? "show" : "shows"} ${what}.`);
    }
  }
  if (!refs.length) return { images, note: lines.join("\n"), dropped };
  lines.push(
    "Wherever the text names a reference, depict exactly that reference: keep each person's face, hair, skin tone and build, and each object's exact shape, colours and details, identical to the reference pictures. Do not copy the reference pictures' backgrounds.",
  );
  return { images, note: `References:\n${lines.join("\n")}`, dropped };
}

export const withNote = (prompt, note) => (note ? `${prompt}\n\n${note}` : prompt);

/** Replaces reference names in a prompt with @tag (Runway refers to images by tag). */
export function tagNames(prompt, refs) {
  let out = prompt;
  for (const r of refs) {
    const esc = r.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])@?${esc}(?![\\p{L}\\p{N}_])`, "giu"), `@${r.tag}`);
  }
  return out;
}
