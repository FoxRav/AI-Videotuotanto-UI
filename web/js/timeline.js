// Timeline: scenes as blocks in proportion to their length, a sequential preview of the whole
// cut, and the export to one MP4.
import { api, fileUrl } from "./api.js";
import { h, timecode } from "./dom.js";
import { assets, scenes, select, start, state } from "./state.js";
import { thumbOf } from "./storyboard.js";

let burn = true;

function pickDone(list, id) {
  return list?.find((x) => x.id === id && x.status === "done") ?? list?.find((x) => x.status === "done") ?? null;
}

function clipOf(s) {
  const a = assets(s.id);
  const mode = state.project.presets.mode;
  const narr = state.project.presets.sound?.includes("narration");
  return {
    video: mode === "stills" ? null : pickDone(a.videos, a.selected?.video),
    image: pickDone(a.images, a.selected?.image),
    audio: narr ? pickDone(a.audio, a.selected?.audio) : null,
  };
}

// --- whole-cut preview ---------------------------------------------------------------------

let previewRun = 0;

function openPreview() {
  const list = scenes().filter((s) => s.include !== false);
  const pid = state.project.id;
  const dlg = document.getElementById("preview-dialog") ?? document.body.appendChild(h("dialog", { id: "preview-dialog", "aria-label": "Esikatselu" }));
  const stage = h("div", { class: "preview-stage", style: `aspect-ratio: ${state.project.presets.format.replace(":", " / ")}` });
  const caption = h("div", { class: "preview-caption", "aria-live": "polite" });
  const status = h("div", { class: "muted" });
  const close = () => {
    previewRun++;
    dlg.close();
  };
  dlg.replaceChildren(
    h("div", { class: "dialog-head" }, h("h2", {}, "Esikatselu"), h("button", { type: "button", class: "btn ghost icon", "aria-label": "Sulje", onclick: close }, "✕")),
    stage,
    caption,
    status,
  );
  dlg.onclose = () => previewRun++;
  dlg.showModal();
  const run = ++previewRun;

  (async () => {
    for (const [i, s] of list.entries()) {
      if (run !== previewRun) return;
      const c = clipOf(s);
      status.textContent = `Kohtaus ${i + 1}/${list.length} · ${s.title}`;
      caption.textContent = s.caption || s.narration || "";
      let el;
      if (c.video) {
        el = h("video", { src: fileUrl(pid, c.video.file), autoplay: true, playsinline: true, muted: Boolean(c.audio) || !state.project.presets.sound?.includes("nativeAudio") });
      } else if (c.image) {
        el = h("img", { src: fileUrl(pid, c.image.file), alt: "", class: "kenburns", style: `animation-duration: ${s.seconds}s` });
      } else {
        el = h("div", { class: "viewer-empty" }, `Kohtaus ${i + 1}: ei kuvaa`);
      }
      stage.replaceChildren(el);
      const audio = c.audio ? new Audio(fileUrl(pid, c.audio.file)) : null;
      audio?.play().catch(() => {});
      const ms = Math.max(s.seconds, c.audio?.duration ?? 0) * 1000;
      await new Promise((r) => setTimeout(r, ms));
      audio?.pause();
    }
    if (run === previewRun) status.textContent = "Loppu.";
  })();
}

// --- render ------------------------------------------------------------------------------

export function renderTimeline() {
  const p = state.project;
  if (!p?.script) return h("div", { class: "tl-empty muted" }, "Aikajana täyttyy, kun käsikirjoitus on valmis.");
  const list = scenes();
  const total = list.reduce((sum, s) => sum + (s.include === false ? 0 : s.seconds), 0) || 1;
  const ready = list.filter((s) => s.include !== false && (clipOf(s).video || clipOf(s).image)).length;
  const included = list.filter((s) => s.include !== false).length;
  const exportsList = p.exports ?? [];
  const running = exportsList.some((e) => e.status === "running");
  let t = 0;

  return h(
    "div",
    { class: "tl" },
    h(
      "div",
      { class: "tl-controls" },
      h("span", { class: "tl-total" }, timecode(total)),
      h("span", { class: "muted" }, `${ready}/${included} kohtausta valmiina`),
      h("button", { type: "button", class: "btn", disabled: !ready, onclick: openPreview }, "Esikatsele"),
      h(
        "label",
        { class: "inline-check" },
        h("input", { type: "checkbox", checked: burn, onchange: (e) => (burn = e.target.checked) }),
        "Polta tekstitys",
      ),
      h(
        "button",
        {
          type: "button",
          class: "btn primary",
          disabled: !ready || running || !state.catalog.ffmpeg,
          title: state.catalog.ffmpeg ? "" : "ffmpeg puuttuu",
          onclick: () => start(() => api.exportVideo(p.id, { burnSubtitles: burn }), "Vienti käynnissä"),
        },
        running ? "Viedään…" : "Vie MP4",
      ),
    ),
    h(
      "ol",
      { class: "tl-track", "aria-label": "Kohtaukset aikajanalla" },
      list
        .filter((s) => s.include !== false)
        .map((s) => {
          const c = clipOf(s);
          const thumb = thumbOf(s.id);
          const start0 = t;
          t += s.seconds;
          const kind = c.video ? "video" : c.image ? "still" : "missing";
          return h(
            "li",
            { class: `tl-clip ${kind} ${state.selected === s.id ? "selected" : ""}`, style: `flex-grow: ${s.seconds}` },
            h(
              "button",
              { type: "button", onclick: () => select(s.id), "aria-label": `${s.title}, ${s.seconds} sekuntia, ${kind === "video" ? "videoklippi" : kind === "still" ? "still-kuva" : "puuttuu"}` },
              thumb ? h("img", { src: thumb, alt: "" }) : null,
              h("span", { class: "tl-label" }, h("span", { class: "tc" }, timecode(start0)), s.title),
              h("span", { class: "tl-kind" }, kind === "video" ? "video" : kind === "still" ? "still" : "puuttuu"),
              c.audio ? h("span", { class: "tl-audio", "aria-hidden": "true" }) : null,
            ),
          );
        }),
    ),
    exportsList.length
      ? h(
          "ul",
          { class: "exports" },
          exportsList.slice(0, 4).map((e) =>
            h(
              "li",
              { class: e.status },
              h("span", { class: "mono" }, new Date(e.createdAt).toLocaleString("fi-FI", { dateStyle: "short", timeStyle: "short" })),
              e.status === "running" ? h("span", {}, `viedään ${e.progress ?? ""}`) : null,
              e.status === "error" ? h("span", { class: "error-line" }, e.error) : null,
              e.status === "done"
                ? [
                    h("span", {}, `${timecode(e.duration ?? 0)}`),
                    h("a", { href: fileUrl(p.id, e.file), target: "_blank", rel: "noopener" }, "Katso"),
                    h("a", { href: fileUrl(p.id, e.file), download: `${(p.script.title || p.name).replace(/[^\p{L}\p{N} _-]/gu, "")}.mp4` }, "Lataa MP4"),
                    e.srt ? h("a", { href: fileUrl(p.id, e.srt), download: "tekstitys.srt" }, "SRT") : null,
                    p.publish?.exportId === e.id
                      ? h("span", { class: "published" }, "julkaistu")
                      : h(
                          "button",
                          {
                            type: "button",
                            class: "btn small ghost",
                            title: "Kopioi tämä vienti projektin julkaisukansioon jaettavaksi (WhatsApp, Facebook)",
                            onclick: () => start(() => api.publish(p.id, e.id), "Julkaistu julkaisukansioon"),
                          },
                          "Julkaise",
                        ),
                  ]
                : null,
            ),
          ),
        )
      : null,
    p.derived?.publishPath
      ? h(
          "p",
          { class: "publish-line" },
          h("span", { class: "muted" }, "Julkaisukansio"),
          h("code", { class: "mono" }, p.derived.publishPath),
          h("button", { type: "button", class: "btn small ghost", onclick: () => start(() => api.openPublished(p.id)) }, "Avaa kansio"),
        )
      : null,
  );
}
