# Kuntokäyrä

Suomenkielinen treenipäiväkirja puhelimeen. Kuntokäyrä on PWA-sovellus: sen voi asentaa kotinäytölle, ja se toimii ilman verkkoyhteyttä. Kaikki tiedot pysyvät laitteen selaimessa (localStorage, avain `kuntokayra_v1`). Palvelinta, pilvisynkronointia tai kirjautumista ei ole.

## Mitä sovellus tekee

- **Treeniohjelma**: Etukroppa/Takakroppa (oletus), Push/Pull/Legs, Upper/Lower, Fullbody tai oma ohjelma (yksi kategoria per rivi, 1–20 nimeä). Seuraava treenityyppi kiertää ohjelmaa viimeksi tallennetun treenin mukaan.
- **Kotinäkymä**: Seuraava treeni -kortti avaa uuden treenin, jossa on saman kategorian edellisen treenin liikkeet, sarjamäärät ja painot. Toistot jäävät tyhjiksi. Keskeneräisen treenin kohdalla kortissa lukee "Jatka treeniä". Lisäksi näkyvät tämän viikon treenimäärä ja viimeisin treeni.
- **Treenin kirjaus**: liike-ehdotukset, kg/lbs liikekohtaisesti (painot tallennetaan aina kiloina), vertailu edelliseen kertaan ("Viimeksi 50 kg × 8 · 17.11."), desimaalipilkku ja liikkeiden järjestäminen vetämällä tai nuolilla.
- **Keskeneräinen treeni** tallentuu automaattisesti puolen sekunnin kirjoitustauon jälkeen ja aina, kun sovellus siirtyy taustalle.
- **Sarjataukoajastin** käynnistyy itsestään, kun sarjan paino ja toistot on kirjattu. Oletustauko on 3 min, ja sen voi asettaa välille 15 s – 30 min. Tauon lopussa puhelin värisee, jos laite tukee sitä.
- **Kehityskäyrät**: raskain sarja ja arvioitu 1RM (Epleyn kaava) aikaväleillä 30 pv, 90 pv, 1 v ja kaikki. Käyrän voi suurentaa koko näytön kokoiseksi.
- **Varmuuskopiot**: viennin ja tuonnin muoto on JSON. Lisäksi asetuksista voi tyhjentää merkinnät, jolloin asetukset säilyvät.

Sovelluksessa ei ole unenseurantaa, kehonpainon kirjausta eikä Garmin-integraatiota.

## Julkaisu GitHub Pagesiin

Build-vaihetta ei ole. Repositorion juuri julkaistaan sellaisenaan.

1. Luo GitHubiin repositorio ja vie nämä tiedostot sen juureen (`index.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png`).
2. Valitse GitHubissa **Settings → Pages**.
3. Valitse kohdasta *Build and deployment* lähteeksi **Deploy from a branch**, haaraksi `main` ja kansioksi `/ (root)`. Tallenna.
4. Hetken kuluttua sovellus löytyy osoitteesta `https://<käyttäjä>.github.io/<repo>/`.
5. Avaa osoite puhelimella:
   - **Android/Chrome**: valikosta *Asenna sovellus* tai *Lisää aloitusnäyttöön*.
   - **iPhone/Safari**: jakopainike → *Lisää Koti-valikkoon*.

Kaikki polut ovat suhteellisia (`./`), joten sovellus toimii myös alikansiossa.

**Päivitykset:** kun muutat jotain sovellustiedostoa, kasvata `sw.js`:n `CACHE`-versiota (esim. `kuntokayra-v1` → `kuntokayra-v2`). Muuten puhelin voi jatkaa vanhan version käyttöä välimuistista. Uusi versio tulee käyttöön, kun sovelluksen sulkee ja avaa uudelleen.

> Tiedot säilyvät vain kyseisen selaimen muistissa. Selaintietojen tyhjentäminen tai sovelluksen poistaminen voi hävittää ne, joten vie varmuuskopio säännöllisesti: **Asetukset → Varmuuskopiot → Vie JSON**.

## Vanhan sovelluksen varmuuskopion tuonti

1. Vie vanhasta Kuntokäyrästä varmuuskopio JSON-tiedostona.
2. Avaa uusi Kuntokäyrä ja valitse **Asetukset → Varmuuskopiot → Tuo JSON**. Valitse tiedosto.
3. Sovellus tarkistaa koko tiedoston ensin. Jos tiedosto on epäkelpo, se hylätään kokonaan eikä mitään muuteta.
4. Vahvista tuonti. Tuonti **korvaa** laitteella olevat tiedot.

Vanhan varmuuskopion treenit, sarjatauon pituus ja treeniohjelma tuodaan. Uni-, paino- ja Garmin-kentät sekä muut tuntemattomat kentät ohitetaan ilman virheilmoitusta. Myös varmuuskopio, josta puuttuvat valinnaiset kentät (`category`, `savedAt`, `unit`, `settings`, `workoutPending`), kelpaa. Jos asetukset puuttuvat, käytetään oletuksia.

## Demotila

Lisää osoitteen loppuun `?demo`, esimerkiksi `https://<käyttäjä>.github.io/<repo>/?demo`.

- Demossa tiedot tallentuvat omaan avaimeensa (`kuntokayra_demo_v1`). Oikeat treenisi (`kuntokayra_v1`) eivät näy demossa, eikä demo voi muuttaa niitä.
- Kohdasta **Asetukset → Demo → Lataa esimerkkidata** saat noin kymmenen viikon synteettisen historian käyrien, ehdotusten ja taukoajastimen kokeilemiseen.
- Demossa voi tyhjentää, tuoda ja kokeilla vapaasti. Yläpalkki on ruskea ja siinä lukee DEMO, joten tilat erottaa toisistaan. **Poistu demosta** -linkki palauttaa oikeaan sovellukseen.
- Kotinäytölle asennettu sovellus avautuu aina oikeana sovelluksena. Käytä demoa selaimen välilehdellä.

## Kehitys

Tarvitset Node.js 20:n tai uudemman (CI käyttää Node 24:ää). Riippuvuuksia ei ole, joten `npm install` ei ole tarpeen.

```powershell
npm run check
```

```powershell
npm test
```

```powershell
npm run icons
```

`npm run check` ajaa `node --check` -tarkistuksen kaikille JS-tiedostoille, `npm test` ajaa testit (`node:test`) ja `npm run icons` luo kuvakkeet uudelleen.

Paikallista kokeilua varten mikä tahansa staattinen palvelin kelpaa (service worker vaatii http(s):n, `file://` ei riitä).

GitHub Actions ajaa tarkistukset ja testit jokaisesta pushista ja pull requestista (`.github/workflows/tests.yml`).
