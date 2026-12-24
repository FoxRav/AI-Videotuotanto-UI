// Kustannukset: the project's budget, what its takes are estimated to have cost (finished,
// failed and running), the forecast, costs confirmed from invoices, and per-model numbers
// (approval rate, cost per approved take) for comparing engines on real production data.
// All figures come from the server's summary (project.derived.costs).
import { api } from "./api.js";
import { h } from "./dom.js";
import { providerById, start, state } from "./state.js";

const usd = (n) => (n === null || n === undefined ? "–" : `$${n.toFixed(2)}`);
const pct = (n) => (n === null || n === undefined ? "–" : `${Math.round(n * 100)} %`);
const KIND_WORD = { image: "kuvat", video: "klipit", lipsync: "huulisynkka", audio: "kertojaääni", voice: "hahmoäänet", music: "musiikki", sfx: "efektit" };
const PROFILE_WORD = { draft: "Luonnos", final: "Lopullinen", "ei profiilia": "Ei profiilia" };

function modelName(key) {
  const [prov, model] = key.split(" · ");
  return `${providerById(prov)?.name ?? prov} · ${model}`;
}

function stat(label, value, note) {
  return h("div", { class: "cost-stat" }, h("span", { class: "cost-label" }, label), h("span", { class: "cost-value" }, value), note ? h("span", { class: "muted" }, note) : null);
}

function budgetForm(c) {
  const pid = state.project.id;
  let input;
  return h(
    "form",
    {
      class: "cost-budget",
      onsubmit: (e) => {
        e.preventDefault();
        const v = input.value.trim();
        start(() => api.setBudget(pid, v === "" ? null : Number(v.replace(",", "."))), v === "" ? "Budjetti poistettu" : "Budjetti tallennettu");
      },
    },
    h("label", { class: "field" }, h("span", {}, "Budjetti (USD)"), (input = h("input", { type: "text", inputmode: "decimal", value: c.budget ?? "", placeholder: "ei rajaa", "data-focus": "cost-budget" }))),
    h("button", { type: "submit", class: "btn small" }, "Tallenna"),
    h("span", { class: "muted" }, "Maksullinen työ, joka veisi yli budjetin, kysyy ensin."),
  );
}

function confirmedList() {
  const pid = state.project.id;
  const list = state.project.costsConfirmed ?? [];
  let amount;
  let provider;
  let note;
  return h(
    "div",
    { class: "cost-confirmed" },
    h("h4", {}, "Vahvistetut kustannukset (laskuista)"),
    list.length
      ? h(
          "ul",
          {},
          list.map((x) =>
            h(
              "li",
              {},
              h("span", {}, x.date),
              h("span", {}, x.provider || "–"),
              h("span", { class: "mono" }, usd(x.amount)),
              h("span", { class: "muted" }, x.note),
              h("button", { type: "button", class: "btn small ghost danger-text", onclick: () => confirm("Poistetaanko rivi?") && start(() => api.removeConfirmedCost(pid, x.id)) }, "Poista"),
            ),
          ),
        )
      : h("p", { class: "muted" }, "Ei vielä rivejä. Arviot eivät ole laskutettuja summia: kirjaa tähän palveluntarjoajan konsolista tai laskusta vahvistettu summa."),
    h(
      "form",
      {
        class: "cost-add",
        onsubmit: (e) => {
          e.preventDefault();
          start(() => api.addConfirmedCost(pid, { amount: Number(amount.value.replace(",", ".")), provider: provider.value.trim(), note: note.value.trim() }), "Kustannus kirjattu");
        },
      },
      (provider = h("input", { type: "text", placeholder: "palvelu, esim. xAI", "aria-label": "Palvelu", "data-focus": "cost-prov" })),
      (amount = h("input", { type: "text", inputmode: "decimal", placeholder: "summa USD", "aria-label": "Summa", required: true, "data-focus": "cost-amount" })),
      (note = h("input", { type: "text", placeholder: "huomio", "aria-label": "Huomio", "data-focus": "cost-note" })),
      h("button", { type: "submit", class: "btn small" }, "Lisää"),
    ),
  );
}

function table(head, rows) {
  return h("table", { class: "cost-table" }, h("thead", {}, h("tr", {}, head.map((x) => h("th", {}, x)))), h("tbody", {}, rows));
}

export function renderCosts() {
  const c = state.project?.derived?.costs;
  if (!c) return null;
  const t = c.takes;
  const over = c.budget !== null && c.remaining < 0;
  const models = Object.entries(c.byModel).sort((a, b) => b[1].estimate - a[1].estimate);
  return h(
    "details",
    { class: "plan-costs", dataset: { key: "plan-costs" } },
    h("summary", {}, `Kustannukset ja otokset · käytetty ${usd(c.spent)}${c.budget !== null ? ` / ${usd(c.budget)}` : ""}${c.committed ? ` · käynnissä ${usd(c.committed)}` : ""}`),
    h("p", { class: "muted" }, "Summat ovat arvioita hinnaston mukaan (USD). Kesken epäonnistunut työ lasketaan käytettyyn, koska palvelu on voinut veloittaa sen; ennen työtä torjuttua pyyntöä (esim. HTTP 401/403, saldo loppu) ei lasketa."),
    budgetForm(c),
    h(
      "div",
      { class: "cost-stats" },
      stat("Käytetty (arvio)", usd(c.spent), [c.failed.takes ? `sis. ${c.failed.takes} kesken epäonnistunutta, ${usd(c.failed.estimate)}` : "", c.refused ? `${c.refused} pyyntöä torjuttiin ennen työtä (ei laskettu)` : ""].filter(Boolean).join(" · ") || null),
      stat("Käynnissä", usd(c.committed)),
      c.budget !== null ? stat("Jäljellä", usd(c.remaining), over ? "budjetti ylitetty" : null) : null,
      stat("Ennuste valmiille videolle", usd(c.forecast.total), `${c.forecast.missingScenes} kohtausta ilman kuvaa · peruste: ${c.forecast.basis}`),
      stat("Vahvistettu (laskut)", usd(c.confirmed)),
      stat("Käytetty otos", usd(t.perUsedShot), `${t.usedShots} otosta videossa · ${t.generationsPerUsedShot ?? "–"} generointia / otos`),
      stat("Hyväksytty otos", usd(t.perApproved), `${t.approved} hyväksyttyä · ${t.rejected} hylättyä`),
      stat("Valmis sekunti", usd(c.film.perSecond), `${c.film.seconds} s videota`),
      c.unknownPrice ? stat("Ilman hintatietoa", String(c.unknownPrice), "töitä, joita ei ole laskettu mukaan") : null,
    ),
    h("p", { class: "muted" }, "Ulkoinen vertailuarvo: 5,81 € / käytetty otos (yksi ammattituotanto, 400 generointia → 43 otosta; eri valuutta, ei muunnettu)."),
    models.length
      ? table(
          ["Malli", "Otoksia", "Valmis", "Virhe", "Hyväksytty", "Hylätty", "Hyväksymisaste", "Arvio", "/ hyväksytty"],
          models.map(([k, g]) =>
            h("tr", {}, [modelName(k), g.takes, g.done, `${g.failed}${g.refused ? ` (+${g.refused} torjuttu)` : ""}`, g.approved, g.rejected, pct(g.approvalRate), usd(g.estimate) + (g.unknown ? ` + ${g.unknown} ?` : ""), usd(g.perApproved)].map((v) => h("td", {}, String(v)))),
          ),
        )
      : h("p", { class: "muted" }, "Ei vielä maksullisia töitä."),
    Object.keys(c.byKind).length
      ? h(
          "div",
          { class: "cost-split" },
          h("span", {}, "Tyypeittäin: ", Object.entries(c.byKind).map(([k, g]) => `${KIND_WORD[k] ?? k} ${usd(g.estimate)}`).join(" · ")),
          h("span", {}, "Profiileittain (kuva ja video): ", Object.entries(c.byProfile).map(([k, g]) => `${PROFILE_WORD[k] ?? k} ${usd(g.estimate)} (${g.takes})`).join(" · ")),
        )
      : null,
    confirmedList(),
  );
}
