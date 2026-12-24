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

## Näin video tehdään

Ohjelma toimii omalla koneella selaimessa. Yksi video on yksi projekti.

1. **Uusi projekti.** Yläpalkista **Uusi projekti**, ja anna videolle nimi.
2. **Tarina ja esivalinnat.** Kirjoita omin sanoin, mitä videossa tapahtuu, ja valitse tyyli,
   kesto ja kuvasuhde.
3. **Viitteet.** Lisää kuvat henkilöistä ja hahmoista **Viitteet**-välilehdelle ja nimeä ne.
   Kun nimi mainitaan tarinassa, kuva ohjaa kuvien ja videoiden tekoa.
4. **Käsikirjoitus.** Tekoäly jakaa tarinan kohtauksiksi (mitä näkyy, miten liikkuu, kuka
   sanoo mitä). Muokkaa vapaasti.
5. **Ääni ensin.** Tee musiikki ja ääniefektit, äänitä omat repliikit ja anna tekoälyhahmoille
   äänet. Kuuntele ja hyväksy ääniraita ennen kuvia: kohtausten pituudet asettuvat musiikin
   mukaan.
6. **Kohtaus kerrallaan.** Tarkista kohtauksen kehote ja hinta-arvio **Tuotantosuunnitelmasta**,
   tee avainkuva ja videoklippi, katso tulos ja hyväksy kohtaus ennen seuraavaa. Klipin voi myös
   tehdä muussa palvelussa ja tuoda kohtaukseen. Musiikki, efektit, hahmojen äänet, huulisynkka
   ja eräajot kertovat hinnan ja kysyvät luvan ennen ajoa. Säästä tekemällä ensin edullinen
   **luonnos**, hyväksy se ja tee siitä **lopullinen** (ks. [Luonnos, lopullinen ja kustannukset](#luonnos-lopullinen-ja-kustannukset)).
7. **Huulisynkka.** Puhuvissa kohtauksissa puhujan suu liikkuu äänityksen tahdissa, muiden
   ei.
8. **Vienti ja julkaisu.** Esikatsele, vie MP4 ja paina **Julkaise**. Valmis video menee
   projektin omaan kansioon `local-data/julkaisut/`, josta sen voi jakaa (WhatsApp, Facebook).

Tarvitset Node.js:n, ffmpegin ja omat API-avaimet niihin palveluihin, joita käytät (ks.
[Käynnistys](#käynnistys)). Testitila toimii ilman avaimia ja maksutta, joten koko kulun voi
kokeilla ensin ilmaiseksi.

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

### Luonnos, lopullinen ja kustannukset

Jokainen kuva ja klippi on **otos**, jolla on tila: hyväksytty, hylätty (syy kirjataan) tai
arvioimatta. Valitse generoinnissa **Profiili: Luonnos**, niin klippi tehdään mallin halvimmalla
tarkkuudella (esim. xAI Grok Imagine 1.5: 480p $0.08/s, lopullinen 720p $0.14/s). Hyväksy
luonnos ja paina **Tee lopullinen**: sama kehote, avainkuva ja viitteet lähetetään uudelleen
lopullisella tarkkuudella. Tulos on uusi otos, ei sama video isompana, ja se näkyy luonnoksen
vieressä (**Toista rinnakkain**).

Tuotantosuunnitelman **Kustannukset ja otokset** -osio näyttää käytetyn summan, budjetin,
ennusteen, hinnan per käytetty otos, per hyväksytty otos ja per valmis sekunti, sekä mallit
hyväksymisasteineen. Luvut ovat arvioita hinnastosta. Laskuista vahvistetut summat kirjataan
erikseen. Kun budjetti on asetettu, jokainen maksullinen työ, joka veisi yli budjetin tai jonka
hintaa ei tiedetä, kysyy ensin. Poistettu otos jää historiaan ja kustannuksiin. Suunnitelma
jatkosta: [docs/ROADMAP.md](docs/ROADMAP.md).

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

### Huulisynkka

Kun kohtauksen klippi on valmis, klipin kohdalla on **Huulisynkka**-painike (kohtauksissa, joissa
on oma äänityksesi). Sovellus kertoo hinnan ja kysyy luvan. Sitten ElevenLabs piirtää klipin
henkilön suun ja leuan puhumaan äänityksesi tahdissa; muu kuva ja muut hahmot pysyvät ennallaan.
Valmis versio valitaan kohtaukseen heti. ElevenLabs-avaimella pitää olla Lipsync-oikeus
(Developers → API Keys → avaimen oikeudet).

### Nauru, käsikamera ja taustaäänet

- **Nauru:** merkitse omaan äänitykseen naurun kohdat (Tuotantosuunnitelma → repliikki → Nauru (s),
  esim. `4.2–6.6`). Huulisynkka ei silloin tee naurusta puhetta, ja videoklipin kehote pyytää
  naurua kehoineen juuri sillä hetkellä.
- **Käsikamera:** kohtauksen äänitila **Käsikamera tuvassa** saa äänesi kuulostamaan kuvatulta
  (kameran mikrofoni huoneessa), ei päälle puhutulta selostukselta.
- **Taustaäänet:** Ääniraidan efektin **Taustaääni**-valinta tekee siitä silmukan, joka soi
  valittuun kohtaukseen asti ja häipyy reunoilta (esim. Tonttulan tontut → bittiavaruuden humina).

### Räjähtävä teksti ja loppu

Kohtauskortin **Räjähtävä teksti** piirtää tekstin (rivi kerrallaan), joka kasvaa esiin
lämpimästä valon välähdyksestä annetulla hetkellä kohtauksen alusta, esimerkiksi ilotulituksen
poksahdukseen, ja jää näkyviin. Käsikirjoituksen `fadeOut` (sekuntia) tummentaa kuvan ja äänen
loppuun. Kohtausten pituudet voi antaa sadasosina, jolloin leikkaukset osuvat musiikin iskuille.
Kun kohtaukseen tuodaan klippi, joka on jo 0,1 s:n tarkkuudella kohtauksen mittainen, kohtaus
pitää oman pituutensa, eivätkä myöhemmät kohtaukset siirry musiikkiin nähden.

### Julkaisu: WhatsApp ja Facebook

Jokainen video on oma projektinsa (yläpalkin projektivalikko, **Uusi projekti**). Kun vienti
on hyväksytty, paina viennin vieressä **Julkaise**. Video kopioituu projektin omaan
julkaisukansioon `local-data/julkaisut/NN-projektin-nimi/` luettavalla nimellä (esim.
`hyvaa-joulua-2027.mp4`), ja viereen tulee `tiedot.txt`: kesto, koko ja jako-ohjeet.
Ensimmäinen julkaistu projekti saa numeron 01, seuraava 02. Uusi julkaisu korvaa saman
projektin aiemman videon, ja kansio pitää numeronsa. **Avaa kansio** avaa sen
resurssienhallintaan. Sovellus ei lähetä mitään minnekään: jakaminen tehdään itse.

Sama MP4 (H.264 + AAC, 16:9) käy sekä WhatsAppiin että Facebookiin. WhatsApp lähettää
enintään 100 Mt:n videon videona; puhelimessa kannattaa valita **HD**, tietokoneen
WhatsApp ei tarjoa sitä. Facebookiin tiedosto ladataan sellaisenaan.

### Ilotulitussanat

`node scripts/firework-words.js tehtävä.json` tekee taustakuvan päälle mykän klipin, jossa
jokainen raketti räjähtää yhdeksi sanaksi: kipinät lentävät kirjaimiksi ja jäävät taivaalle
kimaltamaan. Tehtävätiedostossa annetaan taustakuva, sanat, rivit, räjähdyshetket ja värit
(tarkka muoto tiedoston alussa). `--frame 1.8 kuva.png` piirtää yhden ruudun tarkistettavaksi.
Klippi tuodaan kohtaukseen tavallisena videona. Pamaukset lisätään ääniraidan efekteiksi samoille
hetkille.

Ääniraidan efekti voi soittaa toisen efektin valmiin oton (`source`: sen efektin tunnus, ja
`rate` 0,67–1,5 nopeuttaa tai hidastaa sitä). Se ei maksa mitään, koska uutta ottoa ei tehdä.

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
| BytePlus ModelArk (Seedance 2.0) | | | ✓ | | `ARK_API_KEY` |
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
| `local-data/julkaisut/` | Jaettavat valmiit videot, kansio per projekti (`01-hyvaa-joulua-2027`, `02-…`) |

## Kehitys

Agentit aloittavat [AGENTS.md](AGENTS.md):stä. Tarkistukset: [docs/TESTING.md](docs/TESTING.md).

```powershell
npm test
```

Projektipohja: [Project Bootstrap](https://github.com/FoxRav/project-bootstrap) 2.6.1
(ks. [BOOTSTRAP_VERSION](BOOTSTRAP_VERSION), lisenssi [LICENSE-PROJECT-BOOTSTRAP](LICENSE-PROJECT-BOOTSTRAP)).
