# Videotuotanto

Oma selainpohjainen AI-videoeditori. Kirjoitat tarinan, valitset esivalinnoilla minkälainen
video tehdään (tyyli, rakenne, kuvasuhde, kesto, tunnelma, kamera, ääni) ja valitset
tickboxeilla, mitkä API-pinnat tekevät minkäkin työn. Editori kirjoittaa käsikirjoituksen,
tekee jokaiselle kohtaukselle avainkuvat, videoklipit ja kertojaäänen, ja vie lopuksi yhden
MP4-tiedoston tekstityksineen.

```
tarina + esivalinnat ─► käsikirjoitus (tekstimalli) ─► avainkuvat (kuvamalli)
        ─► videoklipit (videomalli, kuva → video tai teksti → video) ─► kertojaääni (puhe)
        ─► aikajana ─► MP4 + SRT (ffmpeg)
```

## Käynnistys

Vaatimukset: Node.js 22+ ja ffmpeg (PATH:ssa tai `FFMPEG_PATH`).

```powershell
npm install
```

```powershell
copy .env.example .env
```

```powershell
npm start
```

Avaa <http://127.0.0.1:5173>. **Testitila** toimii ilman yhtään avainta: se tekee
käsikirjoituksen tarinan lauseista, värikuvat, liikeklipit ja merkkiäänen, joten koko putken
voi kokeilla maksutta. Lisää oikeat avaimet `.env`-tiedostoon (tai käyttöjärjestelmän
ympäristömuuttujiin) ja paina sovelluksessa **API-avaimet → Lataa .env uudelleen**.

## Käyttö

1. **Brief** — kirjoita tarina. Valitse pikavalinta (esim. *EuroNyt-sarjakuva*: karikatyyri,
   6 ruutua, satiiri, kuva → video) tai säädä esivalinnat yksitellen.
2. **API-pinnat** — valitse kullekin vaiheelle pinta ja malli. Kuville ja videolle voi valita
   useita: jokainen tekee oman version kohtauksesta vertailtavaksi. *Hae mallit* listaa mallit,
   jotka avaimesi näkee.
3. **Kirjoita käsikirjoitus** — muokkaa kohtauksia, kestoja, hahmoja ja tyylikirjaa.
4. **Tuota kaikki puuttuvat** — tai tee kohtaus kerrallaan oikean reunan tarkastelijassa
   omalla kehotteella. Valitse paras versio *Käytä tätä*.
5. **Esikatsele** ja **Vie MP4** alareunan aikajanalta.

### Viitteet ja muokkaus

- **Viitteet**-välilehti on yhteinen viitevarasto kaikille projekteille. Lisää kuva (esim.
  itsestäsi) ja anna nimi, vaikkapa `henkilö1`. Kun nimi esiintyy tarinassa tai kohtauksessa
  (myös `henkilö1:n`), viitekuvat liitetään kuva- ja videogenerointiin. Kohtausriveillä ja
  tarkastelijassa näkyy, mitkä viitteet ovat mukana; viitteen voi kytkeä pois tai kiinnittää käsin.
- **Video viitteenä**: lisää video varastoon → *Uusi kohtaus tästä* → tarkastelijassa
  *Muokkaa videota* ja ohje, esim. "Auto on punainen Ferrari 458, kaikki muu ennallaan".
  Lähteestä voi rajata alun ja keston; liian pitkä lähde rajataan API-pinnan rajaan.
- **Muokkaa valittua** muuttaa käytössä olevaa kuvaa ohjeen mukaan, **Jatka videota** jatkaa
  klippiä, **Tuo tiedosto** tuo oman kuvan tai videon kohtauksen versioksi.
- Mitkä pinnat tukevat viitekuvia ja muokkausta: [docs/PROJECT.md](docs/PROJECT.md#api-pintojen-tila).
  Googlen ladatun videon muokkaus ei toimi EU/ETA-alueella.

## API-pinnat

| Pinta | Teksti | Kuva | Video | Ääni | Avain |
|---|:-:|:-:|:-:|:-:|---|
| Testitila | ✓ | ✓ | ✓ | ✓ | – |
| Anthropic Claude | ✓ | | | | `ANTHROPIC_API_KEY` |
| OpenAI | ✓ | ✓ | – ¹ | ✓ | `OPENAI_API_KEY` |
| xAI Grok (Imagine) | ✓ | ✓ | ✓ | | `XAI_API_KEY` |
| Google Gemini (Nano Banana, Omni Flash) | ✓ | ✓ | ✓ | | `GEMINI_API_KEY` |
| Runway (Gen-4.5, Kling, Seedance, Veo…) | | | ✓ | | `RUNWAYML_API_SECRET` |
| Luma Dream Machine | | | ✓ | | `LUMA_API_KEY` |
| Black Forest Labs FLUX | | ✓ | | | `BFL_API_KEY` |
| Stability AI | | ✓ | | | `STABILITY_API_KEY` |
| fal.ai | | ✓ | ✓ | | `FAL_KEY` |
| Replicate | | ✓ | ✓ | | `REPLICATE_API_TOKEN` |
| ElevenLabs | | | | ✓ | `ELEVENLABS_API_KEY` |
| OpenRouter, Mistral, DeepSeek, Groq | ✓ | | | | ks. `.env.example` |

¹ OpenAI:n Sora-video-API suljettiin 24.9.2026. Googlen Veo 3.1 Preview suljettiin
22.10.2026; Google-video tehdään Gemini Omni Flashilla.

Mallitunnukset muuttuvat nopeasti: luettelo on [server/providers/catalog.js](server/providers/catalog.js),
ja jokaisen mallin voi kirjoittaa käsin. Tarkistustilanne (mitä on verrattu dokumentaatioon ja
mitä ajettu oikealla avaimella) on [docs/PROJECT.md](docs/PROJECT.md#api-pintojen-tila).

## Rakenne

| Polku | Sisältö |
|---|---|
| [server/index.js](server/index.js) | HTTP-palvelin ja JSON-API (vain 127.0.0.1) |
| [server/presets.js](server/presets.js) | Esivalinnat ja pikavalinnat — lisää vaihtoehto tähän, niin se näkyy UI:ssa |
| [server/pipeline.js](server/pipeline.js) | Käsikirjoituksen skeema ja kehotteiden kokoaminen |
| [server/providers/](server/providers/) | API-pintojen adapterit (teksti, kuva, video, ääni, testitila) |
| [server/jobs.js](server/jobs.js) | Taustatyöt ja rinnakkaisuus |
| [server/render.js](server/render.js) | Aikajana → MP4 ffmpegillä |
| [web/](web/) | Käyttöliittymä (HTML/CSS/JS, ei build-vaihetta) |
| `local-data/` | Projektit, mediat ja viennit (ei versionhallintaan) |

## Kehitys

Agentit aloittavat [AGENTS.md](AGENTS.md):stä. Tarkistukset: [docs/TESTING.md](docs/TESTING.md).

```powershell
npm test
```

Projektipohja: [Project Bootstrap](https://github.com/FoxRav/project-bootstrap) 2.6.1
(ks. [BOOTSTRAP_VERSION](BOOTSTRAP_VERSION), lisenssi [LICENSE-PROJECT-BOOTSTRAP](LICENSE-PROJECT-BOOTSTRAP)).
