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

### Tuotantosuunnitelma ennen maksullisia ajoja

Käsikirjoituksen yläpuolelta **Tuotantosuunnitelma** näyttää jokaisesta kohtauksesta sen, mitä
API-pinnalle oikeasti lähtee: kuvaus, liike, kamera, repliikit, viitteet, avainkuvan ja videon
kehote, moottori ja hinta-arvio, sekä koko videon arvion. Kehotteita voi muokata (tallentuvat
kohtaukseen, *Palauta automaattinen* palauttaa). Merkitse käydyt kohtaukset **Tarkistettu** ja
tuota vain ne: **Tuota tarkistetut**. Jokainen maksullinen erä näyttää arvion ja kysyy ensin;
palvelin hylkää vahvistamattoman erän.

### Ääniraita: taustamusiikki ja efektit

Tuotantosuunnitelman **Ääniraita**-osiossa taustamusiikki jaetaan osioihin, jotka alkavat
valitusta kohtauksesta; osion kesto seuraa kohtausten kestoja. Jokaiselle osiolle annetaan oma
tyyli, koko kappaleelle yhteinen tyyli ja vältettävät asiat. Ääniefektit sijoitetaan
kohtaukseen (alkuhetki ja kesto). Moottori on testitila (ilmainen) tai ElevenLabs Music +
Sound Effects (`ELEVENLABS_API_KEY` tiedostoon `.env`). Vienti miksaa musiikin elokuvan alle,
hiljentää sen puheen alla ja lisää efektit oikeille kohdille. Kun ääniraita on päällä,
videomallia pyydetään jättämään oma musiikkinsa pois.

### Oma ääni repliikkeihin

Tuotantosuunnitelman repliikin alla on **Liitä oma ääni**: valitse äänitys (WAV, MP3, M4A,
FLAC, OGG). Ohjelma siistii sen kevyesti (huminan ja hälyn poisto, tasainen voimakkuus,
hiljaisuudet päistä pois) ja säilyttää alkuperäisen. Äänen voi kuunnella, vaihtaa tai poistaa.
Viennissä repliikit soivat kohtauksessa peräkkäin, musiikki hiljenee niiden alla ja videoklipin
oma puhe vaimennetaan. Äänitä 48 kHz monona ilman efektejä, 3 s hiljaisuus alkuun.

### Musiikki puheen alla

Ääniraidan **Musiikki puheen alla** -valinta: **Väistää selvästi** (puhe edellä),
**Väistää vähän** (musiikki pääosassa, kuin laulussa) tai **Ei väistä**. Repliikin alun voi
kiinnittää sekunteihin kohtauksen alusta (`at`), esimerkiksi musiikin iskulle.

### Puheen tila

Kohtauksen **Puheen tila** (tuotantosuunnitelman repliikkien kohdalla) sijoittaa kaikki kohtauksen
äänet samaan tilaan viennissä: **Tupa** (lyhyt, pehmeä huonekaiku) tai **Bittiavaruus**
(laaja, pitkä ja hento kaiku, vahvemmassa myös hienoinen kaksoisääni). Ääni itse pysyy
ennallaan; kaiku on selvästi puheen alla.

### Hahmojen äänet

Tuotantosuunnitelman **Hahmojen äänet** -osiossa jokaiselle hahmolle valitaan puhemoottori
(ElevenLabs tai ilmainen testitila), ääni, malli, digitaalinen sävy ja paikka stereokuvassa.
**Luo hahmojen äänet** näyttää ensin merkkimäärän ja hinta-arvion. Sävyn voi vaihtaa jälkikäteen
ilmaiseksi (**Päivitä sävy**), koska alkuperäinen otto säilyy. Yhteishuudossa (puhuja ”Kaikki
yhdessä”) hahmot sanovat lauseen oman äänityksesi alla ja lopettavat samaan aikaan.

### Omat äänitykset viennissä

Hahmojen äänet -osion **Omat äänitykset viennissä** -valinta **Studiokäsittely** kirkastaa omat
äänityksesi viennissä: vähän mutaa pois, tasainen voimakkuus ja puuttuva kirkkaus ja ilmavuus
äänen omista yläsävelistä (sävelkorkeus ei muutu). Jokainen otto saa omat säätönsä. Puhelimen tai
Bluetooth-kuulokkeiden mikrofoni äänittää vain noin 8 kHz:iin asti; parhaan tuloksen saa
äänittämällä puhelimen sanelusovelluksella tai USB-mikrofonilla.

### Räjähtävä teksti ja loppu

Kohtauskortin **Räjähtävä teksti** piirtää tekstin (rivi kerrallaan), joka kasvaa esiin
lämpimästä valon välähdyksestä annetulla hetkellä kohtauksen alusta, esimerkiksi ilotulituksen
poksahdukseen, ja jää näkyviin. Käsikirjoituksen `fadeOut` (sekuntia) tummentaa kuvan ja äänen
loppuun. Kohtausten pituudet voi antaa sadasosina, jolloin leikkaukset osuvat musiikin iskuille.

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
