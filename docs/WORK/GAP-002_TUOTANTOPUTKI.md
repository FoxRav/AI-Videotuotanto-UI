# GAP-002 — Ammattimainen tuotantoputki: nykytila vs. tavoite

Status: current. Owner: implementing agent. Reviewer: Product Owner. Updated: 2026-12-24.
Authority: Product Owner request 2026-12-24 ("Workflow-päivitys": GAP-analyysi, dokumentit,
toteutus prioriteettijärjestyksessä hyväksytyn toimivallan rajoissa; ei maksullisia ajoja, ei
committeja eikä pusheja).
Base: commit `d8abf66` + uncommitted `.claude/launch.json` (local workaround, untouched).

## Tavoite

Minimoida hyväksytyn, lopullisessa videossa käytetyn otoksen kokonaiskustannus mahdollisimman
korkealla visuaalisella laadulla. Ulkoinen vertailuarvo: yksi ammattimainen AI-tuotanto, 400
generointia → 43 käytettyä otosta (10,75 %), 250 € + Claude ≈ **5,81 € / käytetty otos**
(projektin keskiarvo, sisältää draftit; ei kerro epäonnistumisprosenttia). Oma arvo mitataan
omasta tuotantodatasta (`GET /api/projects/:id/costs`).

Ensimmäinen oma mittaus (joulutervehdys, 2026-12-24, hinnaston arvio, USD): $12.10 käytetty,
9 käytettyä otosta, **$1.28 / käytetty otos**, 5,4 generointia / otos, $0.16 / valmis sekunti.
Aliarvio: ennen tätä muutosta poistettuja otoksia ei ollut tallessa, eikä kustannuksia ole vielä
vahvistettu laskuista. Lisäksi 4 pyyntöä torjuttiin ennen työtä (HTTP 401/403), eikä niitä laskettu.

## Luokitus

✅ olemassa · 🟡 osittain · ❌ puuttuu · ➕ toteutettu tässä muutoksessa

### WP-01 Draft → Final (P0)

| Vaatimus | Ennen | Nyt | Huomio |
|---|---|---|---|
| Erilliset Draft/Final-profiilit | ❌ | ➕ | `profile: "draft" \| "final"` otoksessa, kuvalle ja videolle; erälle valinta tuotantosuunnitelmassa |
| Edulliset esikatselut | 🟡 halvempi malli valittavissa | ➕ | Luonnos pyytää mallin halvimman tarkkuuden (xAI grok-imagine-video-1.5: 480p $0.08/s vs 720p $0.14/s) |
| Mallikohtaiset resoluutio/hinta-asetukset | ❌ 720p kovakoodattu | ➕ | `kinds.video.resolutions` katalogissa; `estimateCost(..., {resolution})`; vain dokumentoidut hinnat |
| Hyväksyntä ennen Finalia | ❌ | ➕ | `op: "final"` vaatii luonnoksen `review.state = approved` |
| Hyväksytyn draftin asetusten ja referenssien säilytys | 🟡 prompt tallessa | ➕ | Final käyttää luonnoksen kehotetta, avainkuvaa ja viitteitä nimeltä (ei kohtauksen nykytekstiä) |
| Rinnakkaisvertailu | ❌ | ➕ | Final näytetään pohjansa vieressä, "Toista rinnakkain" |
| Upscaling erillisenä toimintona | ❌ | ❌ | **Päätös tarvitaan**: palvelu ja hinta (ks. alla) |
| Uudelleengenerointi erillisenä | ✅ | ✅ | "Luo klippi" uudelleen = uusi otos |
| Finalin erillinen hyväksyntä | ❌ | ➕ | Sama hyväksy/hylkää kuin luonnoksella |
| Ei oleteta identtistä tulosta | – | ➕ | Käyttöliittymä ja dokumentit sanovat: uusi otos, ei sama video isompana (seed ei tuettu adaptereissa) |

### WP-02 Otokset ja versiot (P0)

| Kenttä / toiminto | Ennen | Nyt | Huomio |
|---|---|---|---|
| Scene ID / Take ID | ✅ | ✅ | Otos = kohtauksen versio (`assets[sceneId].videos[i].id`) |
| Shot ID | ❌ | ❌ (tietoinen) | Kohtaus on yksi otos (sanasto). Useampi otos/kohtaus = uusi rakenne, ei nyt |
| Parent Take ID | 🟡 `sourceId`, `source.id`, `fromImage` | ➕ | Yhtenäinen `parentId` (final, muokkaus, jatko, huulisynkka); kustannusraportti lukee kaikki |
| Prompt / negative prompt | 🟡 prompt | ➕ | `negative` tallennetaan kuville |
| Referenssikuvat | ✅ nimet | ✅ | |
| Provider / model | ✅ | ✅ | |
| Seed | ❌ | ❌ | Yksikään nykyinen adapteri ei lähetä seediä; lisätään adapterikohtaisesti, kun dokumentoitu |
| Parametrit, resoluutio, kesto | 🟡 kesto | ➕ | `params: {resolution, aspect, nativeAudio}`; FPS ei vielä (ffprobe-laajennus) |
| Aikaleimat | ✅ | ✅ | createdAt/startedAt/finishedAt |
| Kustannusarvio / toteutunut | 🟡 arvio | ➕ | `cost` (arvio), `costActual` (käsin), projektin `costsConfirmed` (laskut) |
| Hyväksyntätila ja hylkäyksen syy | ❌ | ➕ | `review: {state, reason, at}`; `POST .../assets/:aid/review` |
| Vertailu / palautus / jatkojalostus | ✅ Käytä tätä, muokkaa, jatka | ✅ + ➕ | Hylätyn palautus ("Palauta"), poistettu otos jää historiaan (`archive.takes`) |

### WP-03 Kustannukset (P0)

| Vaatimus | Ennen | Nyt |
|---|---|---|
| Projektin budjetti, käytetty, jäljellä | ❌ | ➕ `PUT /budget`, `derived.costs` |
| Draft/Final eriteltynä | ❌ | ➕ `byProfile` |
| Palveluittain ja malleittain | ❌ | ➕ `byModel`, `byKind` |
| Kohtauksittain ja otoksittain | 🟡 suunnitelman arvio | ➕ `byScene`, `takes` |
| Hyväksytyn otoksen keskihinta | ❌ | ➕ `perApproved`, `perUsedShot` |
| Valmiin sekunnin hinta | ❌ | ➕ `film.perSecond` |
| Loppukustannusennuste | ❌ | ➕ toteutunut / käytetty otos × puuttuvat kohtaukset (tai suunnitelman yksi ajo) |
| Ylityksen esto ilman hyväksyntää | 🟡 eräkohtainen kustannusvahvistus | ➕ kaikki maksulliset aloitukset 409 → "vahvista budjetti"; tuntematon hinta + budjetti = 409 |
| Epäonnistuneet maksulliset | ❌ | ➕ eriteltynä; ennen työtä torjutut (HTTP 401/403/429…) ei lasketa |
| Arvio ja vahvistettu erillään | ❌ | ➕ `spent` (arvio) vs. `confirmed` (laskut) |

### WP-04 Visuaalinen jatkuvuus (P1)

✅ viitekirjasto ja nimisidonta, tyylikirja, kohtauskohtainen ympäristö, avainkuvat (kuva → video),
viitteiden kiinnitys (`scene.refIds`) ja pois kytkentä (`refOff`).
❌ edellisen kohtauksen viimeinen ruutu seuraavan referenssiksi, kohtauksen loppukuva,
kameraliikkeiden/valaistuksen rakenteinen jatkumo, "lukitse viitteet" ennen videota (nyt
viitteet luetaan aloitushetkellä; final lukitsee luonnoksen viitteet). → WP-005.

### WP-05 Automatisointi (P1)

✅ jono (oletus 3 rinnakkain), hallitut erät kustannusvahvistuksella, automaattinen nimeäminen
(`<scene>-<take>.<ext>`), keskeytyneiden merkintä virheeksi käynnistyksessä, ei automaattisia
maksullisia uusintoja.
❌ mallikohtainen rinnakkaisuus, keskeytys/jatko käyttäjän pyynnöstä, keskeytyneen maksullisen
työn uudelleenliitos (provider job id talteen), päällekkäisten samojen pyyntöjen esto, promptien
versiohistoria, videoiden esikatselukuvat. → WP-006.

### WP-06 Jälkituotantovienti (P1)

✅ FFmpeg-MP4, SRT, julkaisukansio. ❌ DaVinci Resolve -paketti (alkuperäiset klipit,
erilliset puhe/musiikki/efekti-stemmit, välimuoto, aikajana). Aikajanaformaatin valinta on
päätös (FCPXML 1.x / EDL / OTIO) → WP-007.

### WP-07 Analytiikka (P2)

➕ generointimäärät, hyväksytyt/hylätyt, ennen työtä torjutut, mallikohtainen hyväksymisaste ja
hinta / hyväksytty (kustannuspaneelin taulukko). ❌ generointiajat (startedAt→finishedAt on
tallessa, ei raportoida), projektien yli koottu vertailu, vienti CSV:ksi. → WP-008.

## Päätökset, jotka vaativat Product Ownerin

1. **Upscaling-palvelu** (WP-01): esim. Replicate/fal-videoskaalaimet. Uusi maksullinen API-pinta
   ja hinta; ei lisätty ilman hyväksyntää.
2. **Seed**: otetaanko käyttöön vain malleissa, joiden dokumentaatio sen lupaa (tarkistus per malli).
3. **Valuutta**: kustannukset ovat USD (palveluiden hinnasto); vertailuarvo on EUR. Muunnetaanko?
4. **Resolve-vienti** (WP-007): aikajanaformaatti ja väliformaatti (ProRes 422 HQ vs. DNxHR HQ, levytila).
5. **Julkinen repo**: tämä dokumentti ja koodi menevät julkiseen repoon; ulkoisen tuotannon tekijän
   nimeä ei kirjattu.

## Riskit

- Hinnat ovat arvioita katalogista. xAI 480p ajettu 2026-12-24 (848×480, 24 fps); laskutettua
  summaa ei ole vielä verrattu arvioon ($0.40).
- Budjettiesto on yhden käyttäjän ympäristöön: kaksi yhtäaikaista aloitusta voivat ylittää rajan
  yhteensä (tarkistus ennen jonoon lisäystä).
- Luonnos ja lopullinen voivat erota selvästi (ei seediä): hyväksyntä koskee kehotetta ja asetelmaa,
  ei pikselitarkkaa tulosta.
- Historia: ennen 2026-12-24 poistetut otokset puuttuvat kustannuksista.
