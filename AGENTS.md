# AGENTS.md – ohjeet seuraavalle kehittäjälle tai AI-avustajalle

## Periaatteet (älä riko näitä)

- **Ei build-vaihetta eikä ajonaikaisia riippuvuuksia.** Käytä vain staattista HTML:ää, CSS:ää ja vanilla-JS:ää. Älä lisää npm-paketteja, CDN-skriptejä tai frameworkeja. Testit käyttävät vain Noden sisäänrakennettuja moduuleja.
- **Suhteelliset polut (`./`)** kaikkialla, jotta sovellus toimii GitHub Pagesin alikansiossa.
- **Rajaus:** sovellukseen ei tule unenseurantaa, kehonpainoa, Garminia, pilvisynkronointia eikä palvelinta.
- **Käyttöliittymän tekstit ovat suomeksi.**
- **Kasvata `sw.js`:n `CACHE`-versiota** aina, kun jokin sovellustiedosto muuttuu. Jos lisäät uuden tiedoston, lisää se myös `ASSETS`-listaan (testi `static-files.test.js` tarkistaa tämän).

## Tallennuksen säännöt

- Kaikki data on localStoragessa avaimessa `kuntokayra_v1`: `{ version: 1, workouts, settings, workoutPending? }`.
- **Kaikki muutokset kulkevat `commit(next)`-funktion kautta.** Se kirjoittaa ensin localStorageen ja vaihtaa `app.state`:n vasta onnistumisen jälkeen. Jos kirjoitus epäonnistuu, se näyttää virheen, ja vanha tila säilyy. Älä koskaan muuta `app.state`:a suoraan. Rakenna uusi objekti (`Object.assign({}, app.state, …)`).
- **Käynnistys ei koskaan kirjoita.** `loadState()` vain lukee ja validoi. Jos tallennus on vioittunut, sovellus siirtyy lukutilaan (`app.readOnly`) eikä ylikirjoita mitään. Vain tuonti ja tyhjennys (`commit(…, { force: true })`) voivat ohittaa lukutilan, ja kumpikin vaatii käyttäjän vahvistuksen.
- `set.weight` on **aina kiloina** (1 lbs = 0,45359237 kg). `exercise.unit` (`kg`/`lbs`, puuttuva = kg) vaikuttaa vain näyttämiseen.
- `workoutPending` sisältää painot ja toistot **merkkijonoina** (esim. `"52,"`), jotta osittaiset syötteet säilyvät. Luonnoksen painomerkkijono on liikkeen omassa yksikössä.
- Valmiin treenin tallennus lisää treenin ja poistaa luonnoksen **samassa** `commit`-kutsussa.
- Vanhan treenin muokkaus säilyttää sen alkuperäisen `savedAt`-arvon, jotta ohjelman kierto ei muutu jälkikäteen tehtävien korjausten takia.

## Tuonti

- `validateBackup(data)` validoi koko tiedoston ja palauttaa uuden tilan tai virheen. Mitään ei kirjoiteta, ennen kuin koko tiedosto on todettu kelvolliseksi ja käyttäjä on vahvistanut tuonnin.
- Tuntemattomat kentät (vanhan sovelluksen uni-, paino- ja Garmin-kentät) ohitetaan hiljaa. Tuetut asetukset ovat `restSeconds` ja `workoutProgram` (objekti tai vanha merkkijonomuoto, esim. `"upper-lower"`).
- Onnistunut tuonti ja tyhjennys kutsuvat `cancelAllTimers()`-funktiota, jotta myöhäinen luonnos- tai taukocallback ei palauta vanhaa tilaa.

## Koodin rakenne (`app.js`)

1. Vakiot ja **puhtaat funktiot** (laskenta, validointi, muotoilu). Ne voi testata ilman DOMia.
2. Ajonaikainen tila `app`, `loadState()` ja `commit()`.
3. Käyttöliittymä: `h()` ja `svgEl()` luovat elementit; näkymät `renderHome`, `renderWorkouts` ja `renderSettings`; editori; luonnos; taukoajastin; käyrät; varmuuskopiot.
4. `boot()` ja testirajapinta `window.Kuntokayra`.

Huomioita:

- **Turvallisuus:** käyttäjän tekstit asetetaan vain `textContent`- tai attribuuttiarvoina. **Älä käytä `innerHTML`:ää sisällön kanssa.** Testi-DOM heittää virheen, jos sitä yritetään. Jos HTML-merkkijonoja joskus tarvitaan, käytä `escapeHtml()`-funktiota.
- **Editorin uudelleenpiirto:** rakenteelliset muutokset (sarjan tai liikkeen lisäys, poisto, järjestys, yksikkö) piirtävät editorin kokonaan uudelleen (`renderEditor`), ja kohdistus sekä vierityskohta palautetaan. Kirjoittaessa ja `change`-tapahtumissa päivitetään vain arvot paikallaan (`refreshExerciseCard`). Elementtien korvaaminen blur/change-hetkellä hävittäisi käyttäjän seuraavan napautuksen.
- Sarjan kentillä on lähdetieto `wSrc` (`empty`/`suggested`/`user`). Ehdotukset kirjoittavat vain `empty`- ja `suggested`-kenttiin, eivät koskaan käsin kirjoitettuihin tai tarkoituksella tyhjennettyihin arvoihin.
- Taukoajastin käyttää päättymishetkeä (`endsAt`, `Date.now()`). `setInterval` hoitaa vain piirron. `set.done` estää valmiin sarjan korjausta käynnistämästä taukoa uudelleen.
- Kaikki dialogit avataan `openModal()`-funktiolla. Se lukitsee taustan vierityksen. Korkeus tulee CSS:stä (`100svh`/`100vh`), eikä sitä sidota visualViewportiin.

## Testit

- Testit ajetaan komennolla `npm test` (`node --test`), ja `npm run check` ajaa syntaksitarkistuksen.
- `tests/helpers/env.js` sisältää minimaalisen DOMin, localStoragen (`failWrites` simuloi kirjoitusvirhettä) ja hallittavan kellon (`advance` ajaa ajastimet, `jump` siirtää vain seinäkelloa). Se ajaa **oikean** `app.js`:n `new Function`:lla samassa realmissa.
- Testi-DOM tukee yksinkertaisia valitsimia: tag, `#id`, `.luokka`, `[attr]`, `[attr="arvo"]` ja jälkeläisyhdistimen. Huom: `value` on ominaisuus, ei attribuutti, joten `[value=…]`-valitsin ei löydä sitä.
- Käytä vain synteettistä dataa. Lisää testi jokaiseen uuteen sääntöön.
