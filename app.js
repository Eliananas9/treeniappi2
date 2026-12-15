'use strict';
/*
 * Kuntokäyrä – suomenkielinen treenipäiväkirja (PWA).
 * Staattinen vanilla-JS, ei riippuvuuksia. Kaikki data localStoragessa avaimessa `kuntokayra_v1`.
 *
 * Rakenne:
 *   1. Vakiot ja puhtaat apufunktiot (testattavissa ilman DOMia)
 *   2. Tallennus (commit: kirjoita ensin, vaihda muistin tila vasta onnistumisen jälkeen)
 *   3. Käyttöliittymä (näkymät, editori, luonnos, taukoajastin, käyrät, varmuuskopiot)
 *   4. Käynnistys ja testirajapinta (window.Kuntokayra)
 *
 * Turvallisuus: käyttäjän kirjoittamia tekstejä ei koskaan laiteta innerHTML:ään.
 * DOM rakennetaan h()/svgEl()-apureilla (textContent/attribuutit). escapeHtml on
 * tarjolla, jos HTML-merkkijonoja joskus tarvitaan.
 */
(function () {
  // ---------------------------------------------------------------------------
  // 1. Vakiot
  // ---------------------------------------------------------------------------
  const STORAGE_KEY = 'kuntokayra_v1';
  // Demotila (?demo osoitteessa) käyttää erillistä avainta, jotta oikeat treenit eivät ole vaarassa.
  const DEMO_STORAGE_KEY = 'kuntokayra_demo_v1';
  const DEMO = (() => {
    try {
      const search = window.location && typeof window.location.search === 'string' ? window.location.search : '';
      return new URLSearchParams(search).has('demo');
    } catch (e) {
      return false;
    }
  })();
  const ACTIVE_KEY = DEMO ? DEMO_STORAGE_KEY : STORAGE_KEY;
  const LB_TO_KG = 0.45359237;
  const DEFAULT_REST_SECONDS = 180;
  const MIN_REST_SECONDS = 15;
  const MAX_REST_SECONDS = 1800;
  const DRAFT_DELAY_MS = 500;
  const REST_START_DELAY_MS = 800;
  const MAX_CATEGORY_LENGTH = 60;
  const MAX_PROGRAM_CATEGORIES = 20;
  const MAX_WEIGHT_KG = 2000;
  const MAX_REPS = 1000;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const PRESETS = {
    'front-back': { label: 'Etukroppa / Takakroppa', categories: ['Etukroppa', 'Takakroppa'] },
    'push-pull-legs': { label: 'Push / Pull / Legs', categories: ['Push', 'Pull', 'Legs'] },
    'upper-lower': { label: 'Upper / Lower', categories: ['Upper', 'Lower'] },
    fullbody: { label: 'Fullbody', categories: ['Fullbody'] },
  };
  const DEFAULT_PROGRAM = { preset: 'front-back' };
  const RANGES = [
    { key: '30', label: '30 pv', days: 30 },
    { key: '90', label: '90 pv', days: 90 },
    { key: '365', label: '1 v', days: 365 },
    { key: 'all', label: 'Kaikki', days: Infinity },
  ];

  // ---------------------------------------------------------------------------
  // 1b. Puhtaat apufunktiot
  // ---------------------------------------------------------------------------
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
  }

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  /** Jäsentää desimaaliluvun; hyväksyy pilkun. Tyhjä → null, virheellinen → NaN. */
  function parseDecimal(input) {
    if (typeof input === 'number') return Number.isFinite(input) ? input : NaN;
    if (input == null) return null;
    const s = String(input).trim().replace(/\s+/g, '').replace(',', '.');
    if (s === '') return null;
    if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return NaN;
    return Number(s);
  }

  /** Jäsentää toistomäärän (1–1000). Tyhjä → null, virheellinen → NaN. */
  function parseReps(input) {
    if (input == null) return null;
    const s = String(input).trim();
    if (s === '') return null;
    if (!/^\d+$/.test(s)) return NaN;
    const n = Number(s);
    return n >= 1 && n <= MAX_REPS ? n : NaN;
  }

  function roundTo(n, decimals) {
    const f = Math.pow(10, decimals);
    return Math.round(n * f) / f;
  }

  function normUnit(u) {
    return u === 'lbs' ? 'lbs' : 'kg';
  }

  function toKg(value, unit) {
    return normUnit(unit) === 'lbs' ? value * LB_TO_KG : value;
  }

  function fromKg(kg, unit) {
    return normUnit(unit) === 'lbs' ? kg / LB_TO_KG : kg;
  }

  /** Muotoilee luvun suomalaisittain: enintään 2 desimaalia, pilkku erottimena. */
  function formatNumber(n, decimals) {
    const d = decimals == null ? 2 : decimals;
    const r = roundTo(n, d);
    return String(Object.is(r, -0) ? 0 : r).replace('.', ',');
  }

  /** Kiloina tallennettu paino syöttökentän arvoksi annetussa yksikössä. */
  function weightInputValue(kg, unit) {
    return formatNumber(fromKg(kg, unit));
  }

  function formatWeight(kg, unit) {
    return `${formatNumber(fromKg(kg, unit))} ${normUnit(unit)}`;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toISODate(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function isISODate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }

  function parseISODate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function formatDateShort(iso) {
    if (!isISODate(iso)) return '';
    const [, m, d] = iso.split('-').map(Number);
    return `${d}.${m}.`;
  }

  function formatDateLong(iso) {
    if (!isISODate(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return `${d}.${m}.${y}`;
  }

  function formatClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
  }

  function normName(s) {
    return String(s == null ? '' : s).trim().toLowerCase();
  }

  function sameCategory(a, b) {
    return normName(a) === normName(b);
  }

  function charLength(s) {
    return Array.from(s).length;
  }

  // --- Treeniohjelma -----------------------------------------------------------

  function validateCategoryList(list) {
    if (!Array.isArray(list)) return { ok: false, error: 'Ohjelman kategoriat puuttuvat.' };
    const out = [];
    const seen = new Set();
    for (const raw of list) {
      if (typeof raw !== 'string') return { ok: false, error: 'Kategorian nimen pitää olla tekstiä.' };
      const name = raw.trim();
      if (!name) continue;
      if (charLength(name) > MAX_CATEGORY_LENGTH) {
        return { ok: false, error: `Kategorian nimi on liian pitkä (yli ${MAX_CATEGORY_LENGTH} merkkiä): ${name.slice(0, 20)}…` };
      }
      const key = normName(name);
      if (seen.has(key)) return { ok: false, error: `Sama kategoria on listalla useammin kuin kerran: ${name}` };
      seen.add(key);
      out.push(name);
    }
    if (out.length < 1) return { ok: false, error: 'Anna vähintään yksi kategoria.' };
    if (out.length > MAX_PROGRAM_CATEGORIES) {
      return { ok: false, error: `Ohjelmassa voi olla enintään ${MAX_PROGRAM_CATEGORIES} kategoriaa.` };
    }
    return { ok: true, categories: out };
  }

  function parseProgramText(text) {
    return validateCategoryList(String(text == null ? '' : text).split(/\r?\n/));
  }

  /** Palauttaa normalisoidun ohjelman tai null, jos se on epäkelpo. */
  function normalizeProgram(p) {
    if (p == null) return { preset: DEFAULT_PROGRAM.preset };
    if (typeof p === 'string') return PRESETS[p] ? { preset: p } : null;
    if (!isPlainObject(p)) return null;
    if (p.preset === 'custom') {
      const r = validateCategoryList(p.categories);
      return r.ok ? { preset: 'custom', categories: r.categories } : null;
    }
    if (typeof p.preset === 'string' && PRESETS[p.preset]) return { preset: p.preset };
    return null;
  }

  function programCategories(program) {
    const p = normalizeProgram(program) || DEFAULT_PROGRAM;
    return p.preset === 'custom' ? p.categories.slice() : PRESETS[p.preset].categories.slice();
  }

  function programLabel(program) {
    const p = normalizeProgram(program) || DEFAULT_PROGRAM;
    return p.preset === 'custom' ? `Oma ohjelma: ${p.categories.join(' / ')}` : PRESETS[p.preset].label;
  }

  // --- Treenit -----------------------------------------------------------------

  /** Aikaleima "tallennettu"-järjestykseen. savedAt puuttuu → treenin päivä. */
  function savedKey(w) {
    const t = w.savedAt ? Date.parse(w.savedAt) : NaN;
    if (Number.isFinite(t)) return t;
    if (isISODate(w.date)) return parseISODate(w.date).getTime();
    return 0;
  }

  function lastSavedWorkout(workouts) {
    let best = null;
    let bestKey = -Infinity;
    for (const w of workouts) {
      const k = savedKey(w);
      if (k >= bestKey) { best = w; bestKey = k; }
    }
    return best;
  }

  function compareWorkoutsDesc(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return savedKey(b) - savedKey(a);
  }

  function sortWorkoutsDesc(workouts) {
    return workouts.slice().sort(compareWorkoutsDesc);
  }

  /** Seuraava kategoria kiertää ohjelmaa viimeksi TALLENNETUN treenin mukaan. */
  function nextCategory(workouts, program) {
    const cats = programCategories(program);
    const last = lastSavedWorkout(workouts);
    if (!last || !last.category) return cats[0];
    const i = cats.findIndex((c) => sameCategory(c, last.category));
    return i < 0 ? cats[0] : cats[(i + 1) % cats.length];
  }

  function latestWorkoutOfCategory(workouts, category) {
    return sortWorkoutsDesc(workouts.filter((w) => sameCategory(w.category, category)))[0] || null;
  }

  /** Viimeisin kirjaus liikkeestä (kaikki kategoriat). opts: excludeId, onOrBefore, minSets. */
  function findLatestExercise(workouts, name, opts) {
    const o = opts || {};
    const key = normName(name);
    if (!key) return null;
    for (const w of sortWorkoutsDesc(workouts)) {
      if (o.excludeId != null && w.id === o.excludeId) continue;
      if (o.onOrBefore && w.date > o.onOrBefore) continue;
      const ex = w.exercises.find((e) => normName(e.name) === key);
      if (ex && (!o.minSets || ex.sets.length >= o.minSets)) return { workout: w, exercise: ex };
    }
    return null;
  }

  function rememberedUnit(workouts, name) {
    const r = findLatestExercise(workouts, name);
    return r ? normUnit(r.exercise.unit) : 'kg';
  }

  /** Liike-ehdotukset: valitun kategorian viimeisimmän treenin järjestys, sitten vanhemmista puuttuvat. */
  function exerciseSuggestions(workouts, category) {
    const list = category ? workouts.filter((w) => sameCategory(w.category, category)) : workouts;
    const out = [];
    const seen = new Set();
    for (const w of sortWorkoutsDesc(list)) {
      for (const e of w.exercises) {
        const k = normName(e.name);
        if (k && !seen.has(k)) { seen.add(k); out.push(e.name.trim()); }
      }
    }
    return out;
  }

  /** Uuden treenin pohja: saman kategorian viimeisimmän treenin liikkeet, sarjamäärät ja painot. */
  function buildTemplate(workouts, category) {
    const src = latestWorkoutOfCategory(workouts, category);
    if (!src) return [];
    return src.exercises.map((e) => {
      const unit = rememberedUnit(workouts, e.name);
      return {
        name: e.name,
        unit,
        sets: e.sets.map((s) => ({ weight: weightInputValue(s.weight, unit), reps: '' })),
      };
    });
  }

  /** Saman liikkeen saman sarjaindeksin viimeisin kirjaus. */
  function previousSetInfo(workouts, name, setIndex, opts) {
    const r = findLatestExercise(workouts, name, Object.assign({}, opts, { minSets: setIndex + 1 }));
    if (!r) return null;
    const s = r.exercise.sets[setIndex];
    return { weightKg: s.weight, reps: s.reps, date: r.workout.date };
  }

  function comparisonText(info, unit) {
    if (!info) return '';
    return `Viimeksi ${formatWeight(info.weightKg, unit)} × ${info.reps} · ${formatDateShort(info.date)}`;
  }

  /** Epleyn kaava. */
  function estimate1RM(weight, reps) {
    if (!(reps > 1)) return weight;
    return weight * (1 + reps / 30);
  }

  function exerciseHistory(workouts, name) {
    const key = normName(name);
    const points = [];
    for (const w of sortWorkoutsDesc(workouts).reverse()) {
      const ex = w.exercises.find((e) => normName(e.name) === key);
      if (!ex || !ex.sets.length) continue;
      let top = ex.sets[0];
      let best1rm = 0;
      for (const s of ex.sets) {
        if (s.weight > top.weight || (s.weight === top.weight && s.reps > top.reps)) top = s;
        best1rm = Math.max(best1rm, estimate1RM(s.weight, s.reps));
      }
      points.push({ date: w.date, workoutId: w.id, topKg: top.weight, topReps: top.reps, e1rmKg: best1rm });
    }
    return points;
  }

  function filterRange(points, rangeKey, todayIso) {
    const range = RANGES.find((r) => r.key === rangeKey) || RANGES[RANGES.length - 1];
    if (!Number.isFinite(range.days)) return points.slice();
    const cutoff = parseISODate(todayIso);
    cutoff.setDate(cutoff.getDate() - range.days);
    const cutoffIso = toISODate(cutoff);
    return points.filter((p) => p.date >= cutoffIso);
  }

  function weekStartIso(todayIso) {
    const d = parseISODate(todayIso);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return toISODate(d);
  }

  function workoutsThisWeek(workouts, todayIso) {
    const start = weekStartIso(todayIso);
    return workouts.filter((w) => w.date >= start && w.date <= todayIso).length;
  }

  // --- Tietomallin validointi (tallennus ja tuonti) ---------------------------

  function defaultSettings() {
    return { restSeconds: DEFAULT_REST_SECONDS, workoutProgram: { preset: DEFAULT_PROGRAM.preset } };
  }

  function emptyState() {
    return { version: 1, workouts: [], settings: defaultSettings() };
  }

  function isValidRestSeconds(n) {
    return Number.isInteger(n) && n >= MIN_REST_SECONDS && n <= MAX_REST_SECONDS;
  }

  function validateSavedAt(v) {
    if (v == null || v === '') return { ok: true, value: undefined };
    if (typeof v === 'number' && Number.isFinite(v)) return { ok: true, value: new Date(v).toISOString() };
    if (typeof v === 'string' && Number.isFinite(Date.parse(v))) return { ok: true, value: v };
    return { ok: false };
  }

  function validateWorkout(w, label) {
    const fail = (msg) => ({ ok: false, error: `${label}: ${msg}` });
    if (!isPlainObject(w)) return fail('ei ole kelvollinen treeni.');
    let id;
    if (typeof w.id === 'string' && w.id.trim()) id = w.id;
    else if (typeof w.id === 'number' && Number.isFinite(w.id)) id = String(w.id);
    else return fail('tunniste (id) puuttuu.');
    if (!isISODate(w.date)) return fail('päivämäärä puuttuu tai on virheellinen.');
    const out = { id, date: w.date };
    if (w.category != null && w.category !== '') {
      if (typeof w.category !== 'string') return fail('kategoria on virheellinen.');
      if (w.category.trim()) out.category = w.category.trim();
    }
    const saved = validateSavedAt(w.savedAt);
    if (!saved.ok) return fail('tallennusaika on virheellinen.');
    if (saved.value) out.savedAt = saved.value;
    if (!Array.isArray(w.exercises)) return fail('liikelista puuttuu.');
    out.exercises = [];
    for (let i = 0; i < w.exercises.length; i++) {
      const e = w.exercises[i];
      const exLabel = `liike ${i + 1}`;
      if (!isPlainObject(e)) return fail(`${exLabel} on virheellinen.`);
      if (typeof e.name !== 'string' || !e.name.trim()) return fail(`${exLabel}: nimi puuttuu.`);
      const ex = { name: e.name.trim() };
      if (e.unit != null) {
        if (e.unit !== 'kg' && e.unit !== 'lbs') return fail(`${exLabel}: tuntematon yksikkö.`);
        ex.unit = e.unit;
      }
      if (!Array.isArray(e.sets)) return fail(`${exLabel}: sarjat puuttuvat.`);
      ex.sets = [];
      for (let j = 0; j < e.sets.length; j++) {
        const s = e.sets[j];
        if (!isPlainObject(s)) return fail(`${exLabel}, sarja ${j + 1} on virheellinen.`);
        const weight = parseDecimal(s.weight);
        if (weight == null || Number.isNaN(weight) || weight < 0 || weight > MAX_WEIGHT_KG) {
          return fail(`${exLabel}, sarja ${j + 1}: paino on virheellinen.`);
        }
        const reps = typeof s.reps === 'number' ? s.reps : parseDecimal(s.reps);
        if (!Number.isInteger(reps) || reps < 0 || reps > 10000) {
          return fail(`${exLabel}, sarja ${j + 1}: toistot ovat virheelliset.`);
        }
        ex.sets.push({ weight, reps });
      }
      out.exercises.push(ex);
    }
    return { ok: true, workout: out };
  }

  function validatePending(p) {
    const fail = (msg) => ({ ok: false, error: `Keskeneräinen treeni: ${msg}` });
    if (!isPlainObject(p)) return fail('virheellinen.');
    let id;
    if (typeof p.id === 'string' && p.id.trim()) id = p.id;
    else if (typeof p.id === 'number' && Number.isFinite(p.id)) id = String(p.id);
    else return fail('tunniste puuttuu.');
    const out = { id };
    const saved = validateSavedAt(p.savedAt);
    if (!saved.ok) return fail('tallennusaika on virheellinen.');
    if (saved.value) out.savedAt = saved.value;
    if (p.date != null) {
      if (typeof p.date !== 'string') return fail('päivämäärä on virheellinen.');
      out.date = p.date;
    }
    if (p.category != null && p.category !== '') {
      if (typeof p.category !== 'string') return fail('kategoria on virheellinen.');
      out.category = p.category;
    }
    if (!Array.isArray(p.exercises)) return fail('liikelista puuttuu.');
    const str = (v) => (v == null ? '' : typeof v === 'number' ? formatNumber(v) : typeof v === 'string' ? v : null);
    out.exercises = [];
    for (const e of p.exercises) {
      if (!isPlainObject(e) || (e.name != null && typeof e.name !== 'string')) return fail('liike on virheellinen.');
      if (e.unit != null && e.unit !== 'kg' && e.unit !== 'lbs') return fail('tuntematon yksikkö.');
      if (!Array.isArray(e.sets)) return fail('sarjat puuttuvat.');
      const sets = [];
      for (const s of e.sets) {
        if (!isPlainObject(s)) return fail('sarja on virheellinen.');
        const weight = str(s.weight);
        const reps = str(s.reps);
        if (weight == null || reps == null) return fail('sarjan arvot ovat virheellisiä.');
        sets.push({ weight, reps });
      }
      out.exercises.push({ name: e.name || '', unit: normUnit(e.unit), sets });
    }
    return { ok: true, pending: out };
  }

  /**
   * Validoi koko varmuuskopion / tallennuksen. Ei muuta mitään; palauttaa uuden tilan.
   * Tuntemattomat kentät (esim. vanhan sovelluksen uni-, paino- ja Garmin-kentät) ohitetaan.
   */
  function validateBackup(data) {
    if (!isPlainObject(data)) return { ok: false, error: 'Tiedosto ei ole Kuntokäyrän varmuuskopio.' };
    if (data.version !== undefined && !(Number.isInteger(data.version) && data.version >= 1)) {
      return { ok: false, error: 'Varmuuskopion versio on tuntematon.' };
    }
    if (!Array.isArray(data.workouts)) return { ok: false, error: 'Varmuuskopiosta puuttuu treenilista.' };
    const workouts = [];
    const ids = new Set();
    for (let i = 0; i < data.workouts.length; i++) {
      const r = validateWorkout(data.workouts[i], `Treeni ${i + 1}`);
      if (!r.ok) return r;
      if (ids.has(r.workout.id)) return { ok: false, error: `Treeni ${i + 1}: sama tunniste esiintyy kahdesti.` };
      ids.add(r.workout.id);
      workouts.push(r.workout);
    }
    const settings = defaultSettings();
    if (data.settings != null) {
      if (!isPlainObject(data.settings)) return { ok: false, error: 'Asetukset ovat virheelliset.' };
      const s = data.settings;
      if (s.restSeconds != null) {
        if (!isValidRestSeconds(s.restSeconds)) {
          return { ok: false, error: `Sarjatauon pituus on virheellinen (sallittu ${MIN_REST_SECONDS}–${MAX_REST_SECONDS} s).` };
        }
        settings.restSeconds = s.restSeconds;
      }
      if (s.workoutProgram != null) {
        const p = normalizeProgram(s.workoutProgram);
        if (!p) return { ok: false, error: 'Treeniohjelma on virheellinen.' };
        settings.workoutProgram = p;
      }
    }
    const state = { version: 1, workouts, settings };
    if (data.workoutPending != null) {
      const r = validatePending(data.workoutPending);
      if (!r.ok) return r;
      state.workoutPending = r.pending;
    }
    return { ok: true, state };
  }

  function serializeState(state) {
    const out = { version: 1, workouts: state.workouts, settings: state.settings };
    if (state.workoutPending) out.workoutPending = state.workoutPending;
    return out;
  }

  /** Muuttaa editorin luonnoksen lopulliseksi treeniksi (painot kiloiksi). */
  function editorToWorkout(ed, nowIso) {
    if (!isISODate(ed.date)) return { ok: false, error: 'Valitse treenille päivämäärä.' };
    const exercises = [];
    for (let i = 0; i < ed.exercises.length; i++) {
      const ex = ed.exercises[i];
      const name = String(ex.name || '').trim();
      const label = name ? `"${name}"` : `Liike ${i + 1}`;
      const unit = normUnit(ex.unit);
      const sets = [];
      for (let j = 0; j < ex.sets.length; j++) {
        const s = ex.sets[j];
        const wS = String(s.weight == null ? '' : s.weight).trim();
        const rS = String(s.reps == null ? '' : s.reps).trim();
        if (rS === '') {
          // Pelkkä ehdotettu paino ilman toistoja = sarjaa ei tehty.
          if (wS === '' || s.wSrc !== 'user') continue;
          return { ok: false, error: `${label}: sarjasta ${j + 1} puuttuvat toistot.` };
        }
        const w = wS === '' ? 0 : parseDecimal(wS);
        if (w == null || Number.isNaN(w) || w < 0 || toKg(w, unit) > MAX_WEIGHT_KG) {
          return { ok: false, error: `${label}: tarkista sarjan ${j + 1} paino.` };
        }
        const r = parseReps(rS);
        if (r == null || Number.isNaN(r)) {
          return { ok: false, error: `${label}: sarjan ${j + 1} toistojen pitää olla kokonaisluku 1–${MAX_REPS}.` };
        }
        sets.push({ weight: roundTo(toKg(w, unit), 6), reps: r });
      }
      if (!sets.length) continue;
      if (!name) return { ok: false, error: `Liikkeeltä ${i + 1} puuttuu nimi.` };
      exercises.push({ name, unit, sets });
    }
    if (!exercises.length) return { ok: false, error: 'Kirjaa vähintään yksi sarja (paino ja toistot).' };
    const workout = { id: ed.id, date: ed.date };
    const cat = String(ed.category || '').trim();
    if (cat) workout.category = cat;
    if (ed.mode === 'edit') {
      if (ed.originalSavedAt) workout.savedAt = ed.originalSavedAt;
    } else {
      workout.savedAt = nowIso;
    }
    workout.exercises = exercises;
    return { ok: true, workout };
  }

  function editorToDraft(ed, nowIso) {
    const draft = { id: ed.id, savedAt: nowIso, date: ed.date };
    if (ed.category) draft.category = ed.category;
    draft.exercises = ed.exercises.map((ex) => ({
      name: ex.name,
      unit: normUnit(ex.unit),
      sets: ex.sets.map((s) => ({ weight: String(s.weight), reps: String(s.reps) })),
    }));
    return draft;
  }

  function isCompleteSet(name, s) {
    if (!String(name || '').trim()) return false;
    const w = parseDecimal(s.weight);
    if (w == null || Number.isNaN(w) || w < 0) return false;
    const r = parseReps(s.reps);
    return r != null && !Number.isNaN(r);
  }

  // ---------------------------------------------------------------------------
  // 2. Ajonaikainen tila ja tallennus
  // ---------------------------------------------------------------------------
  const app = {
    state: emptyState(),
    readOnly: false,
    loadError: null,
    booted: false,
    view: 'home',
    editor: null,
    draftTimer: null,
    restChecks: new Map(),
    rest: { endsAt: null, durationMs: 0, finished: false, interval: null },
    chartRanges: new Map(),
    selectedPoint: new Map(),
    modals: [],
    liveCharts: [],
    drag: null,
    ui: { programOpen: false, customDraftText: null, programError: '', restError: '', openGroups: new Set(), openExercises: new Set() },
    messageTimer: null,
    resizeTimer: null,
    savedScrollY: 0,
    keySeq: 0,
    shell: null,
  };

  function nowIso() {
    return new Date().toISOString();
  }

  function todayIso() {
    return toISODate(new Date());
  }

  function genId() {
    return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function newKey() {
    app.keySeq += 1;
    return `k${app.keySeq}`;
  }

  function getStorage() {
    return window.localStorage;
  }

  /** Lukee tilan. EI koskaan kirjoita mitään (ei siivousta, ei migraatiota levylle). */
  function loadState() {
    let raw;
    try {
      raw = getStorage().getItem(ACTIVE_KEY);
    } catch (e) {
      app.readOnly = true;
      app.loadError = 'Selaimen tallennustilaa ei voi lukea. Muutoksia ei voi tallentaa.';
      return emptyState();
    }
    if (raw == null) return emptyState();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      app.readOnly = true;
      app.loadError = 'Tallennettu data on vioittunut. Sitä ei ole muutettu. Tuo varmuuskopio tai tyhjennä merkinnät asetuksista.';
      return emptyState();
    }
    const r = validateBackup(parsed);
    if (!r.ok) {
      app.readOnly = true;
      app.loadError = `Tallennettua dataa ei voitu lukea (${r.error}). Sitä ei ole muutettu.`;
      return emptyState();
    }
    return r.state;
  }

  /**
   * Kirjoittaa uuden tilan localStorageen ja vaihtaa muistin tilan vasta onnistumisen jälkeen.
   * opts.force: sallii kirjoituksen lukutilassa (tuonti/tyhjennys käyttäjän vahvistuksella).
   */
  function commit(next, opts) {
    const o = opts || {};
    if (app.readOnly && !o.force) {
      showMessage(app.loadError || 'Tallennus ei ole käytettävissä.', 'error');
      return false;
    }
    const clean = serializeState(next);
    try {
      getStorage().setItem(ACTIVE_KEY, JSON.stringify(clean));
    } catch (e) {
      const reason = e && e.name === 'QuotaExceededError' ? 'tallennustila on täynnä' : (e && e.message) || 'tuntematon virhe';
      showMessage(`Tallennus epäonnistui (${reason}). Aiemmat tiedot säilyivät ennallaan.`, 'error');
      return false;
    }
    app.state = clean;
    if (o.force) { app.readOnly = false; app.loadError = null; }
    return true;
  }

  function updateSettings(patch) {
    return commit(Object.assign({}, app.state, { settings: Object.assign({}, app.state.settings, patch) }));
  }

  // ---------------------------------------------------------------------------
  // 3. Käyttöliittymä – apurit
  // ---------------------------------------------------------------------------
  const PROP_KEYS = new Set(['value', 'checked', 'disabled', 'hidden', 'open', 'selected', 'multiple']);

  function append(el, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) { child.forEach((c) => append(el, c)); return; }
    el.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }

  function applyProps(el, props) {
    if (!props) return;
    for (const k of Object.keys(props)) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (PROP_KEYS.has(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    applyProps(el, props);
    append(el, children);
    return el;
  }

  function svgEl(tag, attrs, ...children) {
    const el = document.createElementNS(SVG_NS, tag);
    applyProps(el, attrs);
    append(el, children);
    return el;
  }

  function showMessage(text, kind) {
    const shell = app.shell;
    if (!shell) return;
    const isError = kind === 'error';
    shell.toast.textContent = text;
    shell.toast.setAttribute('role', isError ? 'alert' : 'status');
    shell.toast.className = `toast${isError ? ' toast-error' : ''}`;
    shell.toast.hidden = false;
    if (app.messageTimer) clearTimeout(app.messageTimer);
    app.messageTimer = setTimeout(() => { shell.toast.hidden = true; app.messageTimer = null; }, isError ? 7000 : 3500);
  }

  // --- Modaalit ---------------------------------------------------------------

  function lockScroll() {
    const body = document.body;
    app.savedScrollY = window.scrollY || 0;
    document.documentElement.classList.add('modal-open');
    body.classList.add('modal-open');
    body.style.top = `-${app.savedScrollY}px`;
  }

  function unlockScroll() {
    const body = document.body;
    document.documentElement.classList.remove('modal-open');
    body.classList.remove('modal-open');
    body.style.top = '';
    if (typeof window.scrollTo === 'function') window.scrollTo(0, app.savedScrollY);
  }

  function openModal(opts) {
    const titleId = `modal-title-${newKey()}`;
    const titleEl = h('h2', { id: titleId, class: 'modal-title', text: opts.title });
    const closeBtn = h('button', {
      type: 'button', class: 'icon-btn modal-close', 'aria-label': 'Sulje', 'data-action': 'modal-close',
      onClick: () => (opts.onRequestClose ? opts.onRequestClose() : modal.close()),
    }, '✕');
    const header = h('header', { class: 'modal-header' }, titleEl, closeBtn);
    const slot = h('div', { class: 'modal-slot' });
    const body = h('div', { class: 'modal-body' });
    const footer = h('footer', { class: 'modal-footer', hidden: !opts.footer });
    const dialog = h('div', {
      class: `modal ${opts.className || ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId,
    }, header, slot, body, footer);
    const root = h('div', { class: 'modal-backdrop' }, dialog);
    const modal = {
      root, dialog, header, titleEl, slot, body, footer, closeBtn,
      onRequestClose: opts.onRequestClose,
      returnFocus: document.activeElement,
      close() {
        const i = app.modals.indexOf(modal);
        if (i < 0) return;
        app.modals.splice(i, 1);
        root.remove();
        if (!app.modals.length) unlockScroll();
        if (modal.onClose) modal.onClose();
        const rf = modal.returnFocus;
        if (rf && rf.isConnected && typeof rf.focus === 'function') rf.focus({ preventScroll: true });
      },
    };
    if (!app.modals.length) lockScroll();
    app.modals.push(modal);
    document.body.appendChild(root);
    return modal;
  }

  function closeTopModal() {
    const m = app.modals[app.modals.length - 1];
    if (!m) return;
    if (m.onRequestClose) m.onRequestClose(); else m.close();
  }

  // ---------------------------------------------------------------------------
  // 3b. Sovelluskehys ja näkymät
  // ---------------------------------------------------------------------------
  const VIEWS = [
    { key: 'home', label: 'Koti', icon: '⌂' },
    { key: 'workouts', label: 'Treenit', icon: '📈' },
    { key: 'settings', label: 'Asetukset', icon: '⚙' },
  ];

  function buildShell() {
    const root = document.getElementById('app');
    const headerTimer = h('div', { class: 'rest-slot' });
    const banner = h('div', { class: 'banner banner-error', role: 'alert', hidden: true });
    const main = h('main', { id: 'main', class: 'main', tabindex: '-1' });
    const navButtons = {};
    const nav = h('nav', { class: 'tabbar', 'aria-label': 'Päänavigaatio' }, VIEWS.map((v) => {
      const b = h('button', {
        type: 'button', class: 'tab', 'data-view': v.key, onClick: () => showView(v.key),
      }, h('span', { class: 'tab-icon', 'aria-hidden': 'true', text: v.icon }), h('span', { text: v.label }));
      navButtons[v.key] = b;
      return b;
    }));
    const toast = h('div', { class: 'toast', role: 'status', hidden: true });
    const header = h('header', { class: `app-header${DEMO ? ' app-header-demo' : ''}` },
      h('h1', { class: 'app-title', text: DEMO ? 'Kuntokäyrä · DEMO' : 'Kuntokäyrä' }));
    const demoBanner = DEMO ? h('div', { class: 'banner banner-demo', 'data-demo-banner': '' },
      h('strong', { text: 'Demotila. ' }),
      'Tiedot tallentuvat erilleen oikeista treeneistäsi, joten voit kokeilla vapaasti. ',
      h('a', { href: './', text: 'Poistu demosta' })) : null;
    root.replaceChildren(...[header, headerTimer, demoBanner, banner, main, nav, toast].filter(Boolean));
    app.shell = { root, main, nav, navButtons, toast, banner, headerTimer };
  }

  function showView(view) {
    app.view = VIEWS.some((v) => v.key === view) ? view : 'home';
    render();
    if (typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  }

  function render() {
    const s = app.shell;
    if (!s) return;
    s.banner.hidden = !app.loadError;
    s.banner.textContent = app.loadError || '';
    for (const v of VIEWS) {
      const b = s.navButtons[v.key];
      if (app.view === v.key) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    app.liveCharts = app.liveCharts.filter((c) => c.inModal && c.container.isConnected);
    s.main.replaceChildren();
    if (app.view === 'workouts') renderWorkouts(s.main);
    else if (app.view === 'settings') renderSettings(s.main);
    else renderHome(s.main);
    renderTimer();
  }

  // --- Koti ---------------------------------------------------------------------

  function renderHome(main) {
    const st = app.state;
    const pending = st.workoutPending;
    let card;
    if (pending) {
      const t = pending.savedAt ? new Date(pending.savedAt) : null;
      const time = t && Number.isFinite(t.getTime()) ? ` · tallennettu klo ${t.getHours()}.${pad2(t.getMinutes())}` : '';
      card = h('button', { type: 'button', class: 'next-card', 'data-action': 'next-workout', onClick: openNextWorkout },
        h('span', { class: 'eyebrow', text: 'Keskeneräinen treeni' }),
        h('span', { class: 'next-title', text: 'Jatka treeniä' }),
        h('span', { class: 'next-sub', text: `${pending.category || 'Ei kategoriaa'}${pending.date ? ` · ${formatDateLong(pending.date)}` : ''}${time}` }));
    } else {
      const cat = nextCategory(st.workouts, st.settings.workoutProgram);
      const last = latestWorkoutOfCategory(st.workouts, cat);
      card = h('button', { type: 'button', class: 'next-card', 'data-action': 'next-workout', onClick: openNextWorkout },
        h('span', { class: 'eyebrow', text: 'Seuraava treeni' }),
        h('span', { class: 'next-title', text: cat }),
        h('span', { class: 'next-sub', text: last ? `Viimeksi ${formatDateLong(last.date)}` : 'Ei aiempia kirjauksia' }),
        h('span', { class: 'next-cta', text: 'Aloita treeni →' }));
    }
    const today = todayIso();
    const latest = sortWorkoutsDesc(st.workouts)[0];
    const stats = h('div', { class: 'stats' },
      h('div', { class: 'stat-card' },
        h('span', { class: 'stat-label', text: 'Tällä viikolla' }),
        h('span', { class: 'stat-value', 'data-stat': 'week', text: String(workoutsThisWeek(st.workouts, today)) }),
        h('span', { class: 'stat-sub', text: 'treeniä' })),
      h('div', { class: 'stat-card' },
        h('span', { class: 'stat-label', text: 'Viimeisin treeni' }),
        h('span', { class: 'stat-value stat-value-small', 'data-stat': 'latest', text: latest ? formatDateLong(latest.date) : '–' }),
        h('span', { class: 'stat-sub', text: latest ? (latest.category || 'Ei kategoriaa') : 'Ei treenejä' })));
    main.append(card, stats);
  }

  // --- Treenit ja käyrät -------------------------------------------------------

  function categoryGroups(workouts, program) {
    const groups = [];
    const progCats = programCategories(program);
    const used = new Set();
    for (const c of progCats) {
      const ws = workouts.filter((w) => sameCategory(w.category, c));
      used.add(normName(c));
      if (ws.length) groups.push({ key: `p:${normName(c)}`, label: c, old: false, workouts: ws });
    }
    const oldMap = new Map();
    for (const w of sortWorkoutsDesc(workouts)) {
      if (!w.category) continue;
      const k = normName(w.category);
      if (used.has(k)) continue;
      if (!oldMap.has(k)) oldMap.set(k, { key: `o:${k}`, label: w.category, old: true, workouts: [] });
      oldMap.get(k).workouts.push(w);
    }
    const olds = Array.from(oldMap.values()).sort((a, b) => a.label.localeCompare(b.label, 'fi'));
    groups.push(...olds);
    const none = workouts.filter((w) => !w.category);
    if (none.length) groups.push({ key: 'none', label: 'Ei kategoriaa', old: false, none: true, workouts: none });
    return groups;
  }

  function renderWorkouts(main) {
    const st = app.state;
    main.append(h('h2', { class: 'section-title', text: 'Kehitys' }));
    if (!st.workouts.length) {
      main.append(h('p', { class: 'muted', text: 'Ei vielä tallennettuja treenejä. Aloita kotinäkymän Seuraava treeni -kortista.' }));
      return;
    }
    for (const g of categoryGroups(st.workouts, st.settings.workoutProgram)) {
      const names = exerciseSuggestions(g.workouts, null);
      const details = h('details', {
        class: 'group card', 'data-group': g.key, open: app.ui.openGroups.has(g.key),
        onToggle: (e) => { if (e.target !== details) return; if (details.open) app.ui.openGroups.add(g.key); else app.ui.openGroups.delete(g.key); },
      }, h('summary', { class: 'group-summary' },
        h('span', { class: 'group-name', text: g.label }),
        g.old ? h('span', { class: 'badge', text: 'Aiempi ohjelma' }) : null,
        h('span', { class: 'group-count', text: `${g.workouts.length} treeniä` })));
      const list = h('div', { class: 'exercise-list' });
      for (const name of names) {
        const exKey = `${g.key}|${normName(name)}`;
        const chartBox = h('div', { class: 'chart-box' });
        const exDetails = h('details', {
          class: 'exercise-details', 'data-exercise': name,
          onToggle: () => {
            if (exDetails.open) { app.ui.openExercises.add(exKey); renderChart(chartBox, name, {}); }
            else { app.ui.openExercises.delete(exKey); chartBox.replaceChildren(); }
          },
        }, h('summary', { text: name }), chartBox);
        if (app.ui.openExercises.has(exKey)) {
          exDetails.open = true;
          renderChart(chartBox, name, {});
        }
        list.append(exDetails);
      }
      details.append(list);
      main.append(details);
    }
    main.append(h('h2', { class: 'section-title', text: 'Aiemmat treenit' }));
    const ul = h('ul', { class: 'workout-list' });
    for (const w of sortWorkoutsDesc(st.workouts)) {
      const sets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
      ul.append(h('li', null, h('button', {
        type: 'button', class: 'workout-row', 'data-workout-id': w.id, onClick: () => openExistingWorkout(w.id),
      },
      h('span', { class: 'workout-row-main', text: `${formatDateLong(w.date)} · ${w.category || 'Ei kategoriaa'}` }),
      h('span', { class: 'workout-row-sub', text: `${w.exercises.length} liikettä, ${sets} sarjaa` }))));
    }
    main.append(ul);
  }

  function viewportHeight() {
    return window.innerHeight || 600;
  }

  function renderChart(container, name, opts) {
    const o = opts || {};
    const reg = app.liveCharts.find((c) => c.container === container);
    if (!reg) app.liveCharts.push({ container, name, opts: o, inModal: !!o.large });
    container.replaceChildren();
    const key = normName(name);
    const rangeKey = app.chartRanges.get(key) || '90';
    const unit = rememberedUnit(app.state.workouts, name);
    const rangeGroup = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Aikaväli' }, RANGES.map((r) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(r.key === rangeKey), 'data-range': r.key,
      onClick: () => { app.chartRanges.set(key, r.key); app.selectedPoint.delete(key); rerenderCharts(key); },
    }, r.label)));
    container.append(rangeGroup);
    const points = filterRange(exerciseHistory(app.state.workouts, name), rangeKey, todayIso());
    if (!points.length) {
      container.append(h('p', { class: 'muted', text: 'Ei kirjauksia tällä aikavälillä.' }));
    } else {
      container.append(buildChartSvg(container, name, points, unit, rangeKey === '30', o.large));
    }
    container.append(h('div', { class: 'legend', 'aria-hidden': 'true' },
      h('span', { class: 'legend-item legend-top', text: 'Raskain sarja' }),
      h('span', { class: 'legend-item legend-1rm', text: 'Arvioitu 1RM' })));
    const detail = h('p', { class: 'chart-detail', 'aria-live': 'polite', 'data-chart-detail': '' });
    const sel = app.selectedPoint.get(key);
    const selPoint = rangeKey === '30' && sel ? points.find((p) => p.workoutId === sel) : null;
    detail.textContent = selPoint ? pointText(selPoint, unit)
      : rangeKey === '30' && points.length ? 'Valitse piste nähdäksesi tiedot.' : '';
    container.append(detail);
    if (!o.large) {
      container.append(h('button', {
        type: 'button', class: 'btn btn-small btn-ghost', 'data-action': 'expand-chart', onClick: () => openChartDialog(name),
      }, 'Suurenna'));
    }
  }

  function rerenderCharts(key) {
    for (const c of app.liveCharts) {
      if (normName(c.name) === key && c.container.isConnected) renderChart(c.container, c.name, c.opts);
    }
  }

  function pointText(p, unit) {
    return `${formatDateLong(p.date)}: raskain sarja ${formatWeight(p.topKg, unit)} × ${p.topReps}, arvioitu 1RM ${formatWeight(p.e1rmKg, unit)}`;
  }

  function buildChartSvg(container, name, points, unit, selectable, large) {
    const W = Math.max(240, Math.round(container.clientWidth || 320));
    const H = large ? Math.max(220, Math.min(520, Math.round(viewportHeight() * 0.55))) : 200;
    const pad = { l: 44, r: 14, t: 14, b: 28 };
    const ys = [];
    points.forEach((p) => { ys.push(fromKg(p.topKg, unit), fromKg(p.e1rmKg, unit)); });
    let yMin = Math.min(...ys);
    let yMax = Math.max(...ys);
    if (yMax - yMin < 1) { yMin -= 1; yMax += 1; }
    const span = yMax - yMin;
    yMin = Math.max(0, yMin - span * 0.08);
    yMax += span * 0.08;
    const ts = points.map((p) => parseISODate(p.date).getTime());
    const tMin = Math.min(...ts);
    const tMax = Math.max(...ts);
    const x = (t) => (tMax === tMin ? (pad.l + W - pad.r) / 2 : pad.l + ((t - tMin) / (tMax - tMin)) * (W - pad.l - pad.r));
    const y = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);
    const svg = svgEl('svg', {
      class: 'chart', viewBox: `0 0 ${W} ${H}`, width: '100%', preserveAspectRatio: 'xMidYMid meet',
      role: selectable ? 'group' : 'img', 'aria-label': `Kehityskäyrä: ${name}`,
    });
    for (let i = 0; i <= 3; i++) {
      const v = yMin + ((yMax - yMin) * i) / 3;
      const yy = y(v);
      svg.append(svgEl('line', { class: 'grid', x1: pad.l, x2: W - pad.r, y1: yy, y2: yy }));
      svg.append(svgEl('text', { class: 'axis', x: pad.l - 6, y: yy + 4, 'text-anchor': 'end' }, formatNumber(v, 0)));
    }
    svg.append(svgEl('text', { class: 'axis', x: pad.l, y: H - 8, 'text-anchor': 'start' }, formatDateShort(points[0].date)));
    if (points.length > 1) {
      svg.append(svgEl('text', { class: 'axis', x: W - pad.r, y: H - 8, 'text-anchor': 'end' }, formatDateShort(points[points.length - 1].date)));
    }
    const line = (fn) => points.map((p, i) => `${roundTo(x(ts[i]), 1)},${roundTo(y(fn(p)), 1)}`).join(' ');
    svg.append(svgEl('polyline', { class: 'line-1rm', points: line((p) => fromKg(p.e1rmKg, unit)) }));
    svg.append(svgEl('polyline', { class: 'line-top', points: line((p) => fromKg(p.topKg, unit)) }));
    const key = normName(name);
    const selected = app.selectedPoint.get(key);
    points.forEach((p, i) => {
      const cx = roundTo(x(ts[i]), 1);
      const cy = roundTo(y(fromKg(p.topKg, unit)), 1);
      if (!selectable) {
        svg.append(svgEl('circle', { class: 'dot', cx, cy, r: 3.5 }));
        return;
      }
      const select = () => {
        app.selectedPoint.set(key, p.workoutId);
        rerenderCharts(key);
      };
      const g = svgEl('g', {
        class: `pt${selected === p.workoutId ? ' pt-selected' : ''}`, tabindex: '0', role: 'button',
        'data-point': p.workoutId, 'aria-label': pointText(p, unit),
        'aria-pressed': String(selected === p.workoutId),
        onClick: select,
        onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } },
      }, svgEl('circle', { class: 'hit', cx, cy, r: 16 }), svgEl('circle', { class: 'dot', cx, cy, r: 5 }));
      svg.append(g);
    });
    return svg;
  }

  function openChartDialog(name) {
    const box = h('div', { class: 'chart-box chart-box-large' });
    const modal = openModal({ title: name, className: 'chart-modal' });
    modal.body.append(box);
    modal.onClose = () => { app.liveCharts = app.liveCharts.filter((c) => c.container !== box); };
    renderChart(box, name, { large: true });
    modal.closeBtn.focus({ preventScroll: true });
    return modal;
  }

  function onResize() {
    if (app.resizeTimer) clearTimeout(app.resizeTimer);
    app.resizeTimer = setTimeout(() => {
      app.resizeTimer = null;
      for (const c of app.liveCharts.slice()) if (c.container.isConnected) renderChart(c.container, c.name, c.opts);
    }, 150);
  }

  // --- Asetukset -----------------------------------------------------------------

  function renderSettings(main) {
    const st = app.state;
    const prog = normalizeProgram(st.settings.workoutProgram) || DEFAULT_PROGRAM;
    const customActive = prog.preset === 'custom' || app.ui.customDraftText != null;

    // Treeniohjelma
    const radios = Object.keys(PRESETS).map((k) => h('label', { class: 'radio' },
      h('input', {
        type: 'radio', name: 'program', value: k, checked: prog.preset === k && app.ui.customDraftText == null,
        onChange: () => setProgramPreset(k),
      }), h('span', { text: PRESETS[k].label })));
    radios.push(h('label', { class: 'radio' },
      h('input', {
        type: 'radio', name: 'program', value: 'custom', checked: customActive,
        onChange: () => {
          app.ui.customDraftText = prog.preset === 'custom' ? prog.categories.join('\n') : '';
          app.ui.programError = '';
          render();
        },
      }), h('span', { text: 'Oma ohjelma' })));
    const programBody = h('div', { class: 'card-body' },
      h('fieldset', { class: 'fieldset' }, h('legend', { class: 'sr-only', text: 'Ohjelman tyyppi' }), radios));
    if (customActive) {
      const textValue = app.ui.customDraftText != null ? app.ui.customDraftText : prog.categories.join('\n');
      const ta = h('textarea', {
        id: 'custom-program', rows: '5', value: textValue, 'aria-describedby': 'custom-program-help',
        onInput: (e) => { app.ui.customDraftText = e.target.value; },
      });
      programBody.append(
        h('label', { class: 'field', for: 'custom-program' }, h('span', { class: 'field-label', text: 'Oma ohjelma' })),
        ta,
        h('p', { id: 'custom-program-help', class: 'help', text: 'Yksi kategoria per rivi, 1–20 nimeä, enintään 60 merkkiä.' }),
        h('p', { class: 'field-error', role: 'alert', text: app.ui.programError, hidden: !app.ui.programError }),
        h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'save-program', onClick: () => saveCustomProgram(ta.value) }, 'Tallenna oma ohjelma'));
    }
    programBody.append(h('p', { class: 'muted', text: `Seuraava treeni: ${nextCategory(st.workouts, st.settings.workoutProgram)}` }));
    const programCard = h('details', {
      class: 'card settings-card', 'data-card': 'program', open: app.ui.programOpen,
      onToggle: (e) => { app.ui.programOpen = e.target.open; },
    }, h('summary', { class: 'card-summary' },
      h('span', { class: 'card-title', text: 'Treeniohjelma' }),
      h('span', { class: 'card-sub', text: programLabel(st.settings.workoutProgram) })), programBody);

    // Sarjatauko
    const rest = st.settings.restSeconds;
    const minInput = h('input', { id: 'rest-min', type: 'number', inputmode: 'numeric', min: '0', max: '30', value: String(Math.floor(rest / 60)) });
    const secInput = h('input', { id: 'rest-sec', type: 'number', inputmode: 'numeric', min: '0', max: '59', value: String(rest % 60) });
    const restCard = h('section', { class: 'card settings-card', 'aria-labelledby': 'rest-title' },
      h('h2', { id: 'rest-title', class: 'card-title', text: 'Sarjatauko' }),
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rest-min', text: 'Minuutit' }), minInput),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'rest-sec', text: 'Sekunnit' }), secInput)),
      h('p', { class: 'help', text: 'Sallittu 15 s – 30 min. Muutos koskee seuraavaa taukoa.' }),
      h('p', { class: 'field-error', role: 'alert', text: app.ui.restError, hidden: !app.ui.restError }),
      h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'save-rest', onClick: () => saveRestFromFields(minInput.value, secInput.value) }, 'Tallenna tauko'));

    // Varmuuskopiot
    const fileInput = h('input', {
      id: 'import-file', type: 'file', accept: 'application/json,.json', class: 'sr-only',
      onChange: (e) => onImportFile(e.target),
    });
    const backupCard = h('section', { class: 'card settings-card', 'aria-labelledby': 'backup-title' },
      h('h2', { id: 'backup-title', class: 'card-title', text: 'Varmuuskopiot' }),
      h('p', { class: 'help', text: 'Tiedot ovat vain tämän selaimen muistissa. Vie varmuuskopio säännöllisesti.' }),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'export', onClick: downloadExport }, 'Vie JSON'),
        h('label', { class: 'btn btn-secondary', for: 'import-file' }, 'Tuo JSON'),
        fileInput),
      h('button', { type: 'button', class: 'btn btn-danger', 'data-action': 'clear', onClick: clearEntries }, 'Tyhjennä merkinnät'));

    const demoCard = DEMO ? h('section', { class: 'card settings-card', 'aria-labelledby': 'demo-title' },
      h('h2', { id: 'demo-title', class: 'card-title', text: 'Demo' }),
      h('p', { class: 'help', text: 'Lataa noin kymmenen viikon synteettinen treenihistoria käyrien ja ehdotusten kokeilemiseen. Korvaa vain demon tiedot.' }),
      h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'load-demo', onClick: loadDemoData }, 'Lataa esimerkkidata')) : null;

    main.append(h('h2', { class: 'section-title', text: 'Asetukset' }), programCard, restCard, ...(demoCard ? [demoCard] : []), backupCard,
      h('p', { class: 'muted small', text: 'Kuntokäyrä toimii ilman verkkoyhteyttä. Tiedot eivät lähde laitteelta.' }));
  }

  // --- Demotila ----------------------------------------------------------------

  /** Synteettinen, deterministinen treenihistoria: Etukroppa/Takakroppa vuorotellen 4 päivän välein. */
  function buildDemoWorkouts(todayIsoStr) {
    const sessions = 18;
    const workouts = [];
    const lbs = (kg) => roundTo(kg, 6);
    for (let i = 0; i < sessions; i++) {
      const d = parseISODate(todayIsoStr);
      d.setDate(d.getDate() - 4 * (sessions - i));
      const date = toISODate(d);
      const front = i % 2 === 0; // viimeisin (i = 17) on Takakroppa → seuraava on Etukroppa
      const step = Math.floor(i / 2); // nousujohteisuus
      const saved = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 18, 0, 0).toISOString();
      const exercises = front ? [
        { name: 'Penkkipunnerrus', unit: 'kg', sets: [
          { weight: 50 + 2.5 * step, reps: 8 }, { weight: 52.5 + 2.5 * step, reps: 6 }, { weight: 55 + 2.5 * step, reps: 4 }] },
        { name: 'Pystypunnerrus', unit: 'kg', sets: [
          { weight: 30 + 1.25 * step, reps: 10 }, { weight: 30 + 1.25 * step, reps: 8 }] },
        { name: 'Dipit', unit: 'kg', sets: [{ weight: 5 * Math.floor(step / 2), reps: 10 }, { weight: 5 * Math.floor(step / 2), reps: 8 }] },
      ] : [
        { name: 'Maastaveto', unit: 'lbs', sets: [
          { weight: lbs(toKg(185 + 10 * step, 'lbs')), reps: 5 }, { weight: lbs(toKg(205 + 10 * step, 'lbs')), reps: 3 }] },
        { name: 'Kulmasoutu', unit: 'kg', sets: [
          { weight: 50 + 2.5 * step, reps: 10 }, { weight: 50 + 2.5 * step, reps: 9 }, { weight: 50 + 2.5 * step, reps: 8 }] },
        { name: 'Leuanveto', unit: 'kg', sets: [{ weight: 0, reps: 6 + Math.floor(step / 2) }, { weight: 0, reps: 5 + Math.floor(step / 2) }] },
      ];
      workouts.push({ id: `demo-${i + 1}`, date, category: front ? 'Etukroppa' : 'Takakroppa', savedAt: saved, exercises });
    }
    return workouts;
  }

  function loadDemoData() {
    if (!DEMO) return false;
    if (!window.confirm('Korvataanko demon tiedot esimerkkidatalla? Oikeisiin treeneihisi tämä ei vaikuta.')) return false;
    const next = { version: 1, workouts: buildDemoWorkouts(todayIso()), settings: app.state.settings };
    if (!commit(next, { force: true })) return false;
    cancelAllTimers();
    showMessage('Esimerkkidata ladattu.');
    render();
    return true;
  }

  function setProgramPreset(key) {
    if (!PRESETS[key]) return false;
    app.ui.customDraftText = null;
    app.ui.programError = '';
    const ok = updateSettings({ workoutProgram: { preset: key } });
    render();
    return ok;
  }

  function saveCustomProgram(text) {
    const r = parseProgramText(text);
    if (!r.ok) {
      app.ui.customDraftText = String(text);
      app.ui.programError = r.error;
      render();
      return r;
    }
    const ok = updateSettings({ workoutProgram: { preset: 'custom', categories: r.categories } });
    if (ok) { app.ui.customDraftText = null; app.ui.programError = ''; showMessage('Treeniohjelma tallennettu.'); }
    render();
    return { ok, categories: r.categories };
  }

  function saveRestSeconds(total) {
    if (!isValidRestSeconds(total)) {
      app.ui.restError = 'Tauon pituuden pitää olla 15 s – 30 min.';
      render();
      return false;
    }
    app.ui.restError = '';
    const ok = updateSettings({ restSeconds: total });
    if (ok) showMessage('Sarjatauko tallennettu.');
    render();
    return ok;
  }

  function saveRestFromFields(minStr, secStr) {
    const m = String(minStr).trim() === '' ? 0 : Number(minStr);
    const s = String(secStr).trim() === '' ? 0 : Number(secStr);
    if (!Number.isInteger(m) || !Number.isInteger(s) || m < 0 || s < 0 || s > 59) {
      app.ui.restError = 'Anna minuutit ja sekunnit (0–59) kokonaislukuina.';
      render();
      return false;
    }
    return saveRestSeconds(m * 60 + s);
  }

  // --- Varmuuskopiot -----------------------------------------------------------

  function exportJSON() {
    return JSON.stringify(serializeState(app.state), null, 2);
  }

  function downloadExport() {
    const json = exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `kuntokayra-${DEMO ? 'demo-' : ''}${todayIso()}.json`, class: 'sr-only' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMessage('Varmuuskopio luotu.');
  }

  function onImportFile(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const done = (text) => { input.value = ''; importBackupText(text); };
    if (typeof file.text === 'function') {
      file.text().then(done, () => { input.value = ''; showMessage('Tiedoston lukeminen epäonnistui.', 'error'); });
    } else {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result));
      reader.onerror = () => showMessage('Tiedoston lukeminen epäonnistui.', 'error');
      reader.readAsText(file);
    }
  }

  /** Peruu kaikki keskeneräiset editori- ja taukoajastimet, jotta myöhäinen callback ei palauta vanhaa tilaa. */
  function cancelAllTimers() {
    cancelEditorTimers();
    stopRest();
    if (app.editor) {
      const m = app.editor.modal;
      app.editor = null;
      if (m) m.close();
    }
  }

  function importBackupText(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      showMessage('Tiedosto ei ole kelvollista JSONia. Mitään ei muutettu.', 'error');
      return { ok: false, error: 'json' };
    }
    const r = validateBackup(data);
    if (!r.ok) {
      showMessage(`Tuonti hylättiin: ${r.error} Mitään ei muutettu.`, 'error');
      return r;
    }
    const n = r.state.workouts.length;
    const msg = `Tuonti korvaa nykyiset tiedot (${app.state.workouts.length} treeniä) varmuuskopion tiedoilla (${n} treeniä). Jatketaanko?`;
    if (!window.confirm(msg)) return { ok: false, cancelled: true };
    if (!commit(r.state, { force: true })) return { ok: false, error: 'storage' };
    cancelAllTimers();
    app.ui.customDraftText = null;
    showMessage(`Tuotiin ${n} treeniä.`);
    render();
    return { ok: true };
  }

  function clearEntries() {
    if (!window.confirm('Tyhjennetäänkö kaikki treenit ja keskeneräinen treeni? Asetukset säilyvät. Toimintoa ei voi perua.')) return false;
    const next = { version: 1, workouts: [], settings: app.state.settings };
    if (!commit(next, { force: true })) return false;
    cancelAllTimers();
    showMessage('Merkinnät tyhjennetty.');
    render();
    return true;
  }

  // ---------------------------------------------------------------------------
  // 3c. Treenieditori
  // ---------------------------------------------------------------------------

  function makeSet(weight, wSrc, reps) {
    const w = weight == null ? '' : String(weight);
    const r = reps == null ? '' : String(reps);
    return { weight: w, reps: r, wSrc: wSrc || (w ? 'user' : 'empty'), done: false };
  }

  function emptyExercise() {
    return { key: newKey(), name: '', unit: 'kg', unitTouched: false, sets: [makeSet('', 'empty', '')] };
  }

  function templateExercises(category) {
    return buildTemplate(app.state.workouts, category).map((t) => ({
      key: newKey(),
      name: t.name,
      unit: t.unit,
      unitTouched: false,
      sets: (t.sets.length ? t.sets : [{ weight: '', reps: '' }]).map((s) => makeSet(s.weight, s.weight ? 'suggested' : 'empty', '')),
    }));
  }

  function openNextWorkout() {
    if (app.editor) return app.editor;
    const pending = app.state.workoutPending;
    if (pending) return openEditorFromDraft(pending);
    const category = nextCategory(app.state.workouts, app.state.settings.workoutProgram);
    const exercises = templateExercises(category);
    if (!exercises.length) exercises.push(emptyExercise());
    return showEditor({
      mode: 'new', id: genId(), date: todayIso(), category, exercises,
      dirty: false, userTouchedExercises: false, reorderOpen: false,
    });
  }

  function openEditorFromDraft(p) {
    const exercises = p.exercises.map((e) => {
      const ex = { key: newKey(), name: e.name || '', unit: normUnit(e.unit), unitTouched: true, sets: [] };
      ex.sets = e.sets.map((s) => {
        const st = makeSet(s.weight, s.weight ? 'user' : 'empty', s.reps);
        st.done = isCompleteSet(ex.name, st);
        return st;
      });
      return ex;
    });
    if (!exercises.length) exercises.push(emptyExercise());
    return showEditor({
      mode: 'new', id: p.id, date: isISODate(p.date) ? p.date : todayIso(), category: p.category || '',
      exercises, dirty: false, userTouchedExercises: true, reorderOpen: false, fromDraft: true,
    });
  }

  function openExistingWorkout(id) {
    if (app.editor) return app.editor;
    const w = app.state.workouts.find((x) => x.id === id);
    if (!w) { showMessage('Treeniä ei löytynyt.', 'error'); return null; }
    const exercises = w.exercises.map((e) => {
      const unit = normUnit(e.unit);
      return {
        key: newKey(), name: e.name, unit, unitTouched: true,
        sets: e.sets.map((s) => {
          const st = makeSet(weightInputValue(s.weight, unit), 'user', String(s.reps));
          st.done = true;
          return st;
        }),
      };
    });
    return showEditor({
      mode: 'edit', id: w.id, date: w.date, category: w.category || '', originalSavedAt: w.savedAt,
      exercises, dirty: false, userTouchedExercises: true, reorderOpen: false,
    });
  }

  function showEditor(ed) {
    app.editor = ed;
    const modal = openModal({
      title: ed.mode === 'edit' ? 'Muokkaa treeniä' : 'Treeni',
      className: 'editor-modal',
      footer: true,
      onRequestClose: () => closeEditor({ flush: true }),
    });
    ed.modal = modal;
    modal.slot.append(h('div', { class: 'rest-slot' }));
    modal.footer.append(...buildEditorFooter(ed));
    renderEditor();
    renderTimer();
    return ed;
  }

  function buildEditorFooter(ed) {
    const buttons = [];
    if (ed.mode === 'new') {
      buttons.push(h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'later', onClick: continueLater }, 'Jatka myöhemmin'));
    } else {
      buttons.push(h('button', { type: 'button', class: 'btn btn-secondary', 'data-action': 'cancel', onClick: () => closeEditor({ flush: true }) }, 'Peruuta'));
    }
    buttons.push(h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'save', onClick: saveWorkout }, 'Tallenna treeni'));
    buttons.push(h('button', { type: 'button', class: 'btn btn-danger-ghost', 'data-action': 'delete', onClick: deleteCurrent }, 'Poista treeni'));
    return buttons;
  }

  function categoryOptions(ed) {
    const out = [];
    const seen = new Set();
    const add = (c) => { const k = normName(c); if (k && !seen.has(k)) { seen.add(k); out.push(c); } };
    programCategories(app.state.settings.workoutProgram).forEach(add);
    if (ed.category) add(ed.category);
    sortWorkoutsDesc(app.state.workouts).forEach((w) => w.category && add(w.category));
    return out;
  }

  function editorInfoOpts(ed) {
    return { excludeId: ed.id, onOrBefore: ed.mode === 'edit' ? ed.date : undefined };
  }

  function renderEditor(opts) {
    const o = opts || {};
    const ed = app.editor;
    if (!ed || !ed.modal) return;
    const body = ed.modal.body;
    const active = document.activeElement;
    const activeKey = active && active.getAttribute ? active.getAttribute('data-fkey') : null;
    let selStart = null;
    let selEnd = null;
    try { if (active && typeof active.selectionStart === 'number') { selStart = active.selectionStart; selEnd = active.selectionEnd; } } catch (e) { /* ei valintaa */ }
    const scroll = body.scrollTop;
    body.replaceChildren(buildEditorContent(ed));
    body.scrollTop = scroll;
    const target = o.focusKey || activeKey;
    if (target) {
      const el = body.querySelector(`[data-fkey="${target}"]`);
      if (el) {
        el.focus({ preventScroll: o.focusKey ? !!o.preventScroll : true });
        if (!o.focusKey && selStart != null && typeof el.setSelectionRange === 'function') {
          try { el.setSelectionRange(selStart, selEnd); } catch (e) { /* esim. type=date */ }
        }
      }
      if (o.preventScroll) body.scrollTop = scroll;
    }
  }

  function buildEditorContent(ed) {
    const cats = categoryOptions(ed);
    const select = h('select', {
      id: 'ed-category', 'data-fkey': 'category',
      onChange: (e) => onCategoryChange(e.target.value),
    }, cats.map((c) => h('option', { value: c, selected: sameCategory(c, ed.category) && !!ed.category, text: c })),
    h('option', { value: '', selected: !ed.category, text: 'Ei kategoriaa' }));
    const dateInput = h('input', {
      id: 'ed-date', type: 'date', value: ed.date, 'data-fkey': 'date', required: true,
      onInput: (e) => { ed.date = e.target.value; markDirty(); },
      onChange: (e) => { ed.date = e.target.value; markDirty(); refreshAllComparisons(); },
    });
    const suggestions = exerciseSuggestions(app.state.workouts, ed.category);
    const datalist = h('datalist', { id: 'exercise-suggestions' }, suggestions.map((n) => h('option', { value: n })));

    const reorderItems = ed.exercises.map((ex, i) => buildReorderItem(ed, ex, i));
    const reorder = h('details', {
      class: 'reorder card', open: ed.reorderOpen,
      onToggle: (e) => { if (e.target === reorder) ed.reorderOpen = reorder.open; },
    }, h('summary', { text: 'Järjestä liikkeet' }),
    h('p', { class: 'help', text: 'Vedä kahvasta tai käytä nuolipainikkeita. Kahvassa toimivat myös nuolinäppäimet.' }),
    h('ol', { class: 'reorder-list' }, reorderItems));

    return h('div', { class: 'editor' },
      h('div', { class: 'field-row' },
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'ed-date', text: 'Päivämäärä' }), dateInput),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'ed-category', text: 'Kategoria' }), select)),
      datalist,
      ed.exercises.length > 1 ? reorder : null,
      h('div', { class: 'exercises' }, ed.exercises.map((ex, i) => buildExerciseCard(ed, ex, i))),
      h('button', { type: 'button', class: 'btn btn-secondary btn-block', 'data-action': 'add-exercise', onClick: addExercise }, '+ Lisää liike'));
  }

  function buildReorderItem(ed, ex, i) {
    const n = ed.exercises.length;
    const label = ex.name.trim() || `Liike ${i + 1}`;
    const handle = h('button', {
      type: 'button', class: 'drag-handle', 'data-fkey': `handle-${ex.key}`,
      'aria-label': `Siirrä liikettä ${label} (nuolinäppäimet ylös/alas)`,
      onPointerdown: (e) => onHandlePointerDown(e, ex),
      onPointermove: onHandlePointerMove,
      onPointerup: onHandlePointerUp,
      onPointercancel: onHandlePointerCancel,
      onLostpointercapture: onHandlePointerCancel,
      onKeydown: (e) => {
        const idx = ed.exercises.indexOf(ex);
        if (e.key === 'ArrowUp' && idx > 0) { e.preventDefault(); moveExercise(idx, idx - 1, { focusHandle: true }); }
        else if (e.key === 'ArrowDown' && idx < ed.exercises.length - 1) { e.preventDefault(); moveExercise(idx, idx + 1, { focusHandle: true }); }
      },
    }, '⠿');
    return h('li', { class: 'reorder-item', 'data-reorder': ex.key },
      handle,
      h('span', { class: 'reorder-name', 'data-reorder-name': ex.key, text: label }),
      h('button', {
        type: 'button', class: 'icon-btn', 'aria-label': `Siirrä ${label} ylös`, disabled: i === 0, 'data-action': 'move-up',
        onClick: () => moveExercise(ed.exercises.indexOf(ex), ed.exercises.indexOf(ex) - 1),
      }, '↑'),
      h('button', {
        type: 'button', class: 'icon-btn', 'aria-label': `Siirrä ${label} alas`, disabled: i === n - 1, 'data-action': 'move-down',
        onClick: () => moveExercise(ed.exercises.indexOf(ex), ed.exercises.indexOf(ex) + 1),
      }, '↓'));
  }

  function buildExerciseCard(ed, ex, idx) {
    const nameId = `name-${ex.key}`;
    const nameInput = h('input', {
      id: nameId, type: 'text', value: ex.name, list: 'exercise-suggestions', autocomplete: 'off',
      autocapitalize: 'sentences', enterkeyhint: 'next', 'data-fkey': `name-${ex.key}`,
      onInput: (e) => onNameInput(ex, e.target.value),
      onChange: (e) => onNameInput(ex, e.target.value),
    });
    const unitToggle = h('div', { class: 'unit-toggle', role: 'group', 'aria-label': `Liikkeen ${idx + 1} painoyksikkö` },
      ['kg', 'lbs'].map((u) => h('button', {
        type: 'button', class: 'unit-btn', 'data-unit': u, 'aria-pressed': String(ex.unit === u),
        onClick: () => setUnit(ex, u),
      }, u)));
    const sets = ex.sets.map((s, i) => buildSetRow(ed, ex, s, i));
    return h('section', { class: 'exercise-card card', 'data-ex': ex.key },
      h('div', { class: 'exercise-head' },
        h('div', { class: 'field grow' }, h('label', { class: 'field-label', for: nameId, text: `Liike ${idx + 1}` }), nameInput),
        unitToggle,
        h('button', {
          type: 'button', class: 'icon-btn', 'data-action': 'remove-exercise',
          'aria-label': `Poista liike ${ex.name.trim() || idx + 1}`, onClick: () => removeExercise(ex),
        }, '✕')),
      h('div', { class: 'sets' }, sets),
      h('button', { type: 'button', class: 'btn btn-small btn-ghost', 'data-action': 'add-set', onClick: () => addSet(ex) }, '+ Lisää sarja'));
  }

  function buildSetRow(ed, ex, s, i) {
    const info = previousSetInfo(app.state.workouts, ex.name, i, editorInfoOpts(ed));
    return h('div', { class: 'set' },
      h('div', { class: 'set-row' },
        h('span', { class: 'set-no', 'aria-hidden': 'true', text: `${i + 1}.` }),
        h('input', {
          type: 'text', inputmode: 'decimal', class: 'num', value: s.weight, placeholder: ex.unit, autocomplete: 'off',
          'data-fkey': `w-${ex.key}-${i}`, 'aria-label': `Sarjan ${i + 1} paino (${ex.unit})`,
          onInput: (e) => onSetInput(ex, s, 'weight', e.target.value),
        }),
        h('span', { class: 'times', 'aria-hidden': 'true', text: '×' }),
        h('input', {
          type: 'text', inputmode: 'numeric', class: 'num', value: s.reps, placeholder: 'toistot', autocomplete: 'off',
          'data-fkey': `r-${ex.key}-${i}`, 'aria-label': `Sarjan ${i + 1} toistot`,
          onInput: (e) => onSetInput(ex, s, 'reps', e.target.value),
        }),
        h('button', {
          type: 'button', class: 'icon-btn', 'data-action': 'remove-set', 'aria-label': `Poista sarja ${i + 1}`,
          onClick: () => removeSet(ex, s),
        }, '✕')),
      h('p', { class: 'set-compare', 'data-cmp': `${ex.key}-${i}`, text: comparisonText(info, ex.unit) }));
  }

  /** Päivittää liikekortin arvot paikallaan (ei korvaa elementtejä, jotta napautukset eivät katoa). */
  function refreshExerciseCard(ex) {
    const ed = app.editor;
    if (!ed || !ed.modal) return;
    const card = ed.modal.body.querySelector(`[data-ex="${ex.key}"]`);
    if (!card) return;
    card.querySelectorAll('[data-unit]').forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-unit') === ex.unit)));
    ex.sets.forEach((s, i) => {
      const w = card.querySelector(`[data-fkey="w-${ex.key}-${i}"]`);
      if (w) {
        if (w.value !== s.weight) w.value = s.weight;
        w.setAttribute('aria-label', `Sarjan ${i + 1} paino (${ex.unit})`);
        w.setAttribute('placeholder', ex.unit);
      }
      const cmp = card.querySelector(`[data-cmp="${ex.key}-${i}"]`);
      if (cmp) cmp.textContent = comparisonText(previousSetInfo(app.state.workouts, ex.name, i, editorInfoOpts(ed)), ex.unit);
    });
    const rn = ed.modal.body.querySelector(`[data-reorder-name="${ex.key}"]`);
    if (rn) rn.textContent = ex.name.trim() || `Liike ${ed.exercises.indexOf(ex) + 1}`;
  }

  function refreshAllComparisons() {
    if (app.editor) app.editor.exercises.forEach(refreshExerciseCard);
  }

  function markDirty() {
    const ed = app.editor;
    if (!ed) return;
    ed.dirty = true;
    if (ed.mode === 'new') scheduleDraftSave();
  }

  function scheduleDraftSave() {
    if (app.draftTimer) clearTimeout(app.draftTimer);
    app.draftTimer = setTimeout(() => { app.draftTimer = null; saveDraftNow(); }, DRAFT_DELAY_MS);
  }

  /** Tallentaa uuden treenin luonnoksen heti. Palauttaa false vain, jos kirjoitus epäonnistui. */
  function saveDraftNow() {
    if (app.draftTimer) { clearTimeout(app.draftTimer); app.draftTimer = null; }
    const ed = app.editor;
    if (!ed || ed.mode !== 'new' || !ed.dirty) return true;
    const next = Object.assign({}, app.state, { workoutPending: editorToDraft(ed, nowIso()) });
    if (!commit(next)) return false;
    ed.dirty = false;
    return true;
  }

  function cancelEditorTimers() {
    if (app.draftTimer) { clearTimeout(app.draftTimer); app.draftTimer = null; }
    app.restChecks.forEach((t) => clearTimeout(t));
    app.restChecks.clear();
  }

  function finishEditor(message) {
    const ed = app.editor;
    cancelEditorTimers();
    app.editor = null;
    if (ed && ed.modal) ed.modal.close();
    if (message) showMessage(message);
    render();
  }

  function closeEditor(opts) {
    const ed = app.editor;
    if (!ed) return true;
    if (ed.mode === 'new') {
      if (opts && opts.flush && !saveDraftNow()) return false; // pidä editori auki, jos tallennus epäonnistui
    } else if (ed.dirty && !window.confirm('Hylätäänkö tallentamattomat muutokset?')) {
      return false;
    }
    finishEditor(null);
    return true;
  }

  function continueLater() {
    const ed = app.editor;
    if (!ed) return false;
    const hadChanges = ed.dirty;
    if (!saveDraftNow()) return false;
    finishEditor(hadChanges || app.state.workoutPending ? 'Treeni odottaa kotinäkymässä.' : null);
    return true;
  }

  function saveWorkout() {
    const ed = app.editor;
    if (!ed) return false;
    const res = editorToWorkout(ed, nowIso());
    if (!res.ok) { showMessage(res.error, 'error'); return false; }
    let workouts;
    if (ed.mode === 'edit' && app.state.workouts.some((w) => w.id === ed.id)) {
      workouts = app.state.workouts.map((w) => (w.id === ed.id ? res.workout : w));
    } else {
      workouts = app.state.workouts.concat([res.workout]);
    }
    const next = Object.assign({}, app.state, { workouts });
    if (ed.mode === 'new' && next.workoutPending && next.workoutPending.id === ed.id) delete next.workoutPending;
    if (!commit(next)) return false; // editori jää auki, luonnosajastin jatkaa
    finishEditor('Treeni tallennettu.');
    return true;
  }

  function deleteCurrent() {
    const ed = app.editor;
    if (!ed) return false;
    const first = ed.mode === 'edit' ? 'Poistetaanko tämä treeni?' : 'Poistetaanko tämä keskeneräinen treeni?';
    if (!window.confirm(first)) return false;
    if (!window.confirm('Vahvista vielä: poistoa ei voi perua. Poistetaanko varmasti?')) return false;
    let next = null;
    if (ed.mode === 'edit') {
      next = Object.assign({}, app.state, { workouts: app.state.workouts.filter((w) => w.id !== ed.id) });
    } else if (app.state.workoutPending && app.state.workoutPending.id === ed.id) {
      next = Object.assign({}, app.state);
      delete next.workoutPending;
    }
    if (next && !commit(next)) return false;
    finishEditor('Treeni poistettu.');
    return true;
  }

  function onCategoryChange(value) {
    const ed = app.editor;
    if (!ed) return;
    ed.category = value;
    markDirty();
    if (ed.mode === 'new' && !ed.userTouchedExercises) {
      ed.exercises = templateExercises(value);
      if (!ed.exercises.length) ed.exercises.push(emptyExercise());
    }
    renderEditor();
  }

  function onNameInput(ex, value) {
    const ed = app.editor;
    if (!ed) return;
    if (ex.name !== value) {
      ex.name = value;
      ed.userTouchedExercises = true;
      markDirty();
    }
    const known = findLatestExercise(app.state.workouts, value, { excludeId: ed.id });
    if (known) {
      const u = normUnit(known.exercise.unit);
      const hasUserWeight = ex.sets.some((s) => s.wSrc === 'user' && s.weight.trim() !== '');
      if (!ex.unitTouched && !hasUserWeight && u !== ex.unit) ex.unit = u;
      // Aloituspaino viimeisimmältä kerralta. Käsin kirjoitettuja tai tyhjennettyjä ei kosketa.
      const srcSets = known.exercise.sets;
      if (srcSets.length) {
        ex.sets.forEach((s, i) => {
          if (s.wSrc === 'user') return;
          const src = srcSets[Math.min(i, srcSets.length - 1)];
          s.weight = weightInputValue(src.weight, ex.unit);
          s.wSrc = 'suggested';
        });
      }
    }
    refreshExerciseCard(ex);
  }

  function onSetInput(ex, s, field, value) {
    const ed = app.editor;
    if (!ed) return;
    if (field === 'weight') { s.weight = value; s.wSrc = 'user'; } else { s.reps = value; }
    ed.userTouchedExercises = true;
    markDirty();
    scheduleRestCheck(ex, s);
  }

  function setUnit(ex, unit) {
    const u = normUnit(unit);
    ex.unitTouched = true;
    if (ex.unit === u) return;
    ex.sets.forEach((s) => {
      const v = parseDecimal(s.weight);
      if (v != null && !Number.isNaN(v)) s.weight = weightInputValue(toKg(v, ex.unit), u);
    });
    ex.unit = u;
    if (app.editor) app.editor.userTouchedExercises = true;
    markDirty();
    renderEditor({ focusKey: null });
  }

  function addSet(ex) {
    const first = ex.sets[0];
    const w = first ? first.weight : '';
    const s = makeSet(w, w.trim() ? 'suggested' : 'empty', '');
    ex.sets.push(s);
    const i = ex.sets.length - 1;
    if (app.editor) app.editor.userTouchedExercises = true;
    markDirty();
    renderEditor({ focusKey: `${w.trim() ? 'r' : 'w'}-${ex.key}-${i}`, preventScroll: true });
  }

  function removeSet(ex, s) {
    const i = ex.sets.indexOf(s);
    if (i < 0) return;
    ex.sets.splice(i, 1);
    if (app.editor) app.editor.userTouchedExercises = true;
    markDirty();
    renderEditor();
  }

  function addExercise() {
    const ed = app.editor;
    if (!ed) return;
    const ex = emptyExercise();
    ed.exercises.push(ex);
    ed.userTouchedExercises = true;
    markDirty();
    renderEditor({ focusKey: `name-${ex.key}` });
  }

  function removeExercise(ex) {
    const ed = app.editor;
    if (!ed) return;
    const hasData = ex.name.trim() || ex.sets.some((s) => s.reps.trim() || (s.wSrc === 'user' && s.weight.trim()));
    if (hasData && !window.confirm(`Poistetaanko liike ${ex.name.trim() || ''} tästä treenistä?`)) return;
    ed.exercises = ed.exercises.filter((e) => e !== ex);
    ed.userTouchedExercises = true;
    markDirty();
    renderEditor();
  }

  function moveExercise(from, to, opts) {
    const ed = app.editor;
    if (!ed) return false;
    const n = ed.exercises.length;
    if (from < 0 || from >= n || to < 0 || to >= n || from === to) return false;
    const [ex] = ed.exercises.splice(from, 1);
    ed.exercises.splice(to, 0, ex);
    ed.userTouchedExercises = true;
    markDirty();
    renderEditor(opts && opts.focusHandle ? { focusKey: `handle-${ex.key}`, preventScroll: true } : {});
    return true;
  }

  // --- Vetojärjestely (Pointer Events) ----------------------------------------

  function onHandlePointerDown(e, ex) {
    if (e.button != null && e.button !== 0) return;
    const ed = app.editor;
    if (!ed) return;
    const handle = e.currentTarget;
    const list = handle.closest('.reorder-list');
    if (!list) return;
    const items = Array.from(list.querySelectorAll('.reorder-item'));
    const from = ed.exercises.indexOf(ex);
    if (from < 0) return;
    app.drag = {
      from, to: from, startY: e.clientY, pointerId: e.pointerId, handle, items,
      rects: items.map((el) => el.getBoundingClientRect()),
    };
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ei tukea */ }
    items[from].classList.add('dragging');
    e.preventDefault();
  }

  function onHandlePointerMove(e) {
    const d = app.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    const dy = e.clientY - d.startY;
    d.items[d.from].style.transform = `translateY(${dy}px)`;
    const r = d.rects[d.from];
    const center = r.top + r.height / 2 + dy;
    let to = 0;
    d.rects.forEach((rc, i) => {
      if (i === d.from) return;
      if (center > rc.top + rc.height / 2) to += 1;
    });
    d.to = to;
    d.items.forEach((el, i) => el.classList.toggle('drop-target', i !== d.from && i === to));
    e.preventDefault();
  }

  function endDrag() {
    const d = app.drag;
    app.drag = null;
    if (!d) return null;
    d.items.forEach((el) => { el.classList.remove('dragging'); el.classList.remove('drop-target'); el.style.transform = ''; });
    try { d.handle.releasePointerCapture(d.pointerId); } catch (err) { /* ok */ }
    return d;
  }

  function onHandlePointerUp(e) {
    const d = app.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    endDrag();
    if (d.to !== d.from) moveExercise(d.from, d.to);
  }

  function onHandlePointerCancel(e) {
    const d = app.drag;
    if (!d || (e && e.pointerId != null && e.pointerId !== d.pointerId)) return;
    endDrag(); // peruutus: järjestys ennallaan
  }

  // ---------------------------------------------------------------------------
  // 3d. Sarjataukoajastin (päättymishetkeen perustuva)
  // ---------------------------------------------------------------------------

  function scheduleRestCheck(ex, s) {
    const prev = app.restChecks.get(s);
    if (prev) clearTimeout(prev);
    app.restChecks.set(s, setTimeout(() => {
      app.restChecks.delete(s);
      maybeStartRest(ex, s);
    }, REST_START_DELAY_MS));
  }

  function maybeStartRest(ex, s) {
    const ed = app.editor;
    if (!ed || !ed.exercises.includes(ex) || !ex.sets.includes(s)) return false;
    if (s.done) return false; // valmiin sarjan korjaus ei käynnistä uudelleen
    if (!isCompleteSet(ex.name, s)) return false;
    s.done = true;
    startRest();
    return true;
  }

  function startRest() {
    const r = app.rest;
    r.durationMs = app.state.settings.restSeconds * 1000;
    r.endsAt = Date.now() + r.durationMs;
    r.finished = false;
    if (r.interval) clearInterval(r.interval);
    r.interval = setInterval(tickRest, 250);
    renderTimer();
  }

  function stopRest() {
    const r = app.rest;
    if (r.interval) clearInterval(r.interval);
    r.interval = null;
    r.endsAt = null;
    r.finished = false;
    renderTimer();
  }

  function tickRest() {
    const r = app.rest;
    if (r.endsAt == null) return;
    if (!r.finished && Date.now() >= r.endsAt) {
      r.finished = true;
      if (r.interval) clearInterval(r.interval);
      r.interval = null;
      if (typeof navigator !== 'undefined' && navigator && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate([200, 100, 200]); } catch (e) { /* ei tukea */ }
      }
      showMessage('Tauko ohi!');
    }
    renderTimer();
  }

  function restRemainingMs() {
    const r = app.rest;
    return r.endsAt == null ? 0 : Math.max(0, r.endsAt - Date.now());
  }

  function ensureTimerDom(slot) {
    if (slot.timerParts) return slot.timerParts;
    const label = h('span', { class: 'rest-label', text: 'Tauko' });
    const time = h('span', { class: 'rest-time', 'aria-live': 'off', 'data-rest-time': '' });
    const bar = h('span', { class: 'rest-bar-fill' });
    const restart = h('button', { type: 'button', class: 'btn btn-small btn-light', 'data-action': 'rest-restart', onClick: startRest }, 'Aloita alusta');
    const stop = h('button', { type: 'button', class: 'btn btn-small btn-light', 'data-action': 'rest-stop', onClick: stopRest }, 'Lopeta');
    const box = h('div', { class: 'rest-timer', role: 'timer', 'aria-label': 'Sarjatauko' },
      h('div', { class: 'rest-info' }, label, time),
      h('span', { class: 'rest-bar', 'aria-hidden': 'true' }, bar),
      h('div', { class: 'rest-actions' }, restart, stop));
    slot.append(box);
    slot.timerParts = { box, label, time, bar };
    return slot.timerParts;
  }

  function renderTimer() {
    const slots = document.querySelectorAll('.rest-slot');
    const r = app.rest;
    const active = r.endsAt != null;
    const remaining = restRemainingMs();
    // Näytä ajastin vain päällimmäisessä näkymässä (editorissa, jos auki).
    const topSlot = app.editor && app.editor.modal ? app.editor.modal.slot.querySelector('.rest-slot') : (app.shell && app.shell.headerTimer);
    Array.from(slots).forEach((slot) => {
      const show = active && slot === topSlot;
      slot.hidden = !show;
      if (!show) return;
      const p = ensureTimerDom(slot);
      p.box.classList.toggle('rest-finished', r.finished);
      p.label.textContent = r.finished ? 'Tauko ohi!' : 'Tauko';
      p.time.textContent = r.finished ? '0:00' : formatClock(remaining);
      const pct = r.durationMs ? Math.min(100, Math.max(0, (1 - remaining / r.durationMs) * 100)) : 100;
      p.bar.style.width = `${roundTo(pct, 1)}%`;
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Käynnistys
  // ---------------------------------------------------------------------------

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') saveDraftNow();
    else tickRest();
  }

  function boot() {
    if (app.booted) return;
    app.booted = true;
    app.state = loadState(); // vain luku – ei kirjoituksia käynnistyksessä
    buildShell();
    render();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', () => saveDraftNow());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && app.modals.length) { e.preventDefault(); closeTopModal(); }
    });
    if (typeof navigator !== 'undefined' && navigator && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => { /* offline-tila ei käytössä */ });
      });
    }
  }

  const api = {
    // vakiot
    STORAGE_KEY, DEMO_STORAGE_KEY, ACTIVE_KEY, isDemo: DEMO, LB_TO_KG, PRESETS, DEFAULT_REST_SECONDS, DRAFT_DELAY_MS, REST_START_DELAY_MS,
    // puhtaat funktiot
    escapeHtml, parseDecimal, parseReps, toKg, fromKg, formatNumber, formatWeight, weightInputValue,
    formatDateShort, formatDateLong, isISODate, programCategories, parseProgramText, validateCategoryList,
    normalizeProgram, nextCategory, lastSavedWorkout, latestWorkoutOfCategory, buildTemplate, exerciseSuggestions,
    findLatestExercise, previousSetInfo, comparisonText, estimate1RM, exerciseHistory, filterRange,
    workoutsThisWeek, validateBackup, serializeState, editorToWorkout, categoryGroups, buildDemoWorkouts, loadDemoData,
    // ajonaikainen
    boot, getState: () => app.state, getEditor: () => app.editor, isReadOnly: () => app.readOnly,
    getRest: () => ({ endsAt: app.rest.endsAt, finished: app.rest.finished, remainingMs: restRemainingMs(), durationMs: app.rest.durationMs }),
    showView, openNextWorkout, openExistingWorkout, saveWorkout, deleteCurrent, continueLater, closeEditor,
    saveDraftNow, importBackupText, clearEntries, exportJSON, startRest, stopRest, updateSettings,
    setProgramPreset, saveCustomProgram, saveRestSeconds, moveExercise, openChartDialog,
    hasPendingTimers: () => ({ draft: !!app.draftTimer, restChecks: app.restChecks.size }),
  };
  window.Kuntokayra = api;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
