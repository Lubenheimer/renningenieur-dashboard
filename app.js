{
const $ = s => document.querySelector(s), main = $('#main');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = (v, d = 0) => v == null ? 'n. v.' : v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const unit = (v, d, u) => v == null ? 'n. v.' : `${num(v, d)}\u00a0${u}`;
const lapTime = s => { if (s == null) return 'n. v.'; const ms = Math.round(s * 1000); return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
const signed = (v, d) => (v > 0 ? '+' : v < 0 ? '−' : '±') + num(Math.abs(v), d);
const figs = list => `<dl class="figs">${list.map(([a, b]) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>`;

let S, full, best, clean, state, trips = [], opened, filter = { text: '' }, everyLap = false, stop = () => {};
const lap = i => S.laps.find(l => l.index === i) || S.others.find(l => l.index === i);
const compare = (a, b) => S.comparisons.find(c => c.lap === a && c.reference === b);
// Seconds behind the reference at each point, from the two exported time curves.
const delta = (a, b) => S.curves[a].time.map((t, i) => t - S.curves[b].time[i]);
const note = l => l.incidents > 0 ? `${l.incidents}x Vorfall` : l.leftTrack ? 'neben der Strecke' : l.invalidated ? 'ungültig' : '';

// Colour of each point by the time its whole section lost or gained, the same figure as in the bars.
const tone = x => !x.matters ? 'var(--ref)' : x.loss > 0 ? 'var(--loss)' : 'var(--gain)';
const lossColors = c => { const out = Array(S.at.length); for (const x of c.sections) for (let i = Math.floor(x.start / S.step); i < out.length && S.at[i] <= x.end; i++) out[i] = tone(x); return out; };
const pedalColors = c => S.at.map((_, i) => c.brake?.[i] > .02 ? 'var(--brake)' : c.throttle?.[i] > .02 ? 'var(--gas)' : 'var(--ref)');
const keys = list => `<p class="key">${list.map(([c, t]) => `<span><i style="background:var(--${c})"></i>${t}</span>`).join('')}</p>`;
const lossKey = () => keys([['loss', 'langsamer'], ['gain', 'schneller'], ['ref', 'praktisch gleich']]);
const place = n => n == null ? 'Start und Ziel' : 'Kurve ' + n;
const first = () => S.setupAdvice?.hints.find(h => h.rank === 'first');
const setupTip = () => first() ? `<button class="tip" data-setup><span>Am Setup zuerst ausprobieren</span><b>${esc(first().title)}</b><span>Warum und was noch geht</span></button>` : '';
const bindTip = () => main.querySelectorAll('[data-setup]').forEach(b => b.onclick = () => go('setup'));
const toCorner = (own, n) => { state.lap = own; state.ref = best.index; pickRef(); state.corner = n; show(); };

/* What was different in one corner, as sentences with both values. */
function cornerFacts(x) {
  const km = v => num(v * 3.6), rows = [];
  const where = (d, early, late) => !d ? 'nicht vergleichbar' : !d.matters ? 'praktisch gleich' : `${num(Math.abs(d.difference))} m ${d.difference < 0 ? early : late}`;
  rows.push(['Bremspunkt', where(x.brakePoint, 'früher', 'später'), x.brakePoint?.matters]);
  const v = x.minimumSpeed;
  rows.push(['Langsamste Stelle', !v ? 'nicht vergleichbar' : `${km(v.own)} statt ${km(v.reference)}\u00a0km/h`, v?.matters]);
  rows.push(['Wieder am Gas', where(x.throttlePoint, 'früher', 'später'), x.throttlePoint?.matters]);
  rows.push(['Vollgas', where(x.fullThrottlePoint, 'früher', 'später'), x.fullThrottlePoint?.matters]);
  return `<dl class="facts">${rows.map(([a, b, on]) => `<div${on ? ' class="on"' : ''}><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
}

const trackOf = t => (t.track || 'Strecke nicht verfügbar') + (t.track_configuration ? ` (${t.track_configuration})` : '');
const carOf = t => t.car || 'Auto nicht verfügbar';
const count = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const day = t => new Date(t.started_at).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
const clock = t => new Date(t.started_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
// ≈ marks a time that was calculated instead of taken from the game.
const runTime = r => r ? (r.official ? '' : '≈ ') + lapTime(r.time) : 'keine Zeit';
const tripPages = { fahrt: 'Runden', rennen: 'Platzierung', setup: 'Setup', fortschritt: 'Fortschritt' };
// Addresses from before 0.15.0, when these were pages of their own.
const moved = { analyse: 'fahrt', kurven: 'fahrt' };

// A place among one car says nothing.
const placeText = e => e?.position == null || e.cars === 1 ? '' : `Platz ${e.position}${e.cars ? ` von ${e.cars}` : ''}`;
const eventText = e => e ? [e.kind, placeText(e)].filter(Boolean).join(', ') : '';

/* The lap chosen in the leaderboard, one for each game, track and car. Every trip with that car on that track starts with it. */
const pins = (() => { try { return JSON.parse(localStorage.getItem('pins')) || {}; } catch { return {}; } })();
const isPinned = r => { const p = pins[tripList.setting(r.trip)]; return !!p && p.recording === r.trip.recording && p.lap === r.index; };
const canPin = r => r.trip.track && r.trip.car && (cloud.compare || tripList.records(trips, r.trip).some(x => x.trip === r.trip && x.index === r.index));
function pin(r) {
  const key = tripList.setting(r.trip);
  isPinned(r) ? delete pins[key] : pins[key] = { recording: r.trip.recording, lap: r.index };
  try { localStorage.setItem('pins', JSON.stringify(pins)); } catch {}
  // The open trip starts afresh with the new lap.
  S = null;
}
/* The chosen lap by the name it has in the open trip, if it can be compared with there. */
function pinned() {
  const now = trips.find(t => t.recording === opened), p = now && pins[tripList.setting(now)];
  const index = !p ? undefined : p.recording === opened ? p.lap : p.recording + '|' + p.lap;
  return full.some(l => l.index === index) || S.others.some(l => l.index === index) ? index : undefined;
}

/* The address holds the page and the trip, so that back, reload and bookmarks work. */
function route() {
  // The page "fahrt" also takes the laps to show: #fahrt/trip/lap/lap to compare with. The latter is a number, or trip|number for another trip.
  const [name, recording, own, ref] = location.hash.slice(1).split('/').map(x => { try { return decodeURIComponent(x); } catch { return ''; } });
  const page = moved[name] ?? name;
  return { own, ref, page: views[page] ? page : 'uebersicht', recording: trips.some(t => t.recording === recording) ? recording : opened || trips[0]?.recording };
}
function go(page, recording = opened) {
  const to = '#' + page + (tripPages[page] ? '/' + encodeURIComponent(recording) : '');
  location.hash === to ? show() : location.hash = to;
}

/* One menu on every page. Inside a trip its name stands below, with the way back. */
function head(page, recording) {
  const t = tripPages[page] && trips.find(t => t.recording === recording);
  $('#main-nav').hidden = false; $('#trip-bar').hidden = !t;
  document.querySelectorAll('#main-nav a').forEach(a => a.hash === '#' + page || t && a.hash === '#uebersicht' ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (!t) return;
  const event = tripList.event(t), hasPlaces = event ? event.cars !== 1 : opened === recording && S?.sessions?.length;
  $('#trip-bar').innerHTML = `<a class="back" href="#uebersicht">‹ Alle Fahrten</a>
    <div class="trip-head"><div><h1>${esc(trackOf(t))}</h1><p class="mute">${esc(carOf(t))} · ${esc(t.sim)} · ${day(t)}, ${clock(t)}${event?.kind ? ' · ' + esc(event.kind) : ''}</p></div>
    <dl>${placeText(event) ? `<div><dt>${event.isFinal ? 'Ergebnis' : 'Zuletzt'}</dt><dd class="big">${esc(placeText(event))}</dd></div>` : ''}<div><dt>Beste Runde</dt><dd class="big">${runTime(tripList.best(t))}</dd></div></dl></div>
    <nav aria-label="Diese Fahrt">${Object.entries(tripPages).filter(([p]) => p !== 'rennen' || hasPlaces || p === page).map(([p, n]) => `<a href="#${p}/${encodeURIComponent(recording)}"${p === page ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;
}

/* Game and search, the same on the list of trips and the leaderboard. */
function filterBar() {
  const games = tripList.games(trips);
  if (!games.some(g => g.sim === filter.sim)) filter.sim = undefined;
  return `<section class="filter">${games.length > 1 ? `<div class="chips" role="group" aria-label="Spiel"><button data-sim="" aria-pressed="${!filter.sim}">Alle Spiele</button>${games.map(g => `<button data-sim="${esc(g.sim)}" aria-pressed="${g.sim === filter.sim}">${esc(g.sim)}</button>`).join('')}</div>` : ''}
    ${trips.length > 5 ? `<input type="search" id="search" value="${esc(filter.text)}" placeholder="Strecke oder Auto suchen" aria-label="Strecke oder Auto suchen" autocomplete="off">` : ''}</section>`;
}
/* Draws what is below the filter. Typing redraws only that, so that the cursor stays. */
function bindFilter(draw) {
  main.querySelectorAll('[data-sim]').forEach(b => b.onclick = () => { filter.sim = b.dataset.sim || undefined; show(true); });
  if ($('#search')) $('#search').oninput = e => { filter.text = e.target.value; draw(); };
  draw();
}
const chosen = () => tripList.search(filter.sim ? trips.filter(t => t.sim === filter.sim) : trips, filter.text);
const dayName = t => {
  const start = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()), date = new Date(t.started_at), ago = Math.round((start(new Date()) - start(date)) / 864e5);
  return ago === 0 ? 'Heute' : ago === 1 ? 'Gestern' : date.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
const bindTrips = () => main.querySelectorAll('[data-r]').forEach(b => b.onclick = () => go('fahrt', b.dataset.r));

const views = {
  uebersicht() {
    main.innerHTML = `${filterBar()}<div id="list" class="list"></div>`;
    const compared = ({ best: b, isRecord, gap }) => !b ? '' : isRecord ? '<i class="dot"></i>deine Bestzeit hier' : gap == null ? 'nicht sauber' : `${num(gap, 3)}\u00a0s über deiner Bestzeit`;
    bindFilter(() => {
      const rows = tripList.overview(trips), ids = new Set(chosen().map(t => t.recording)), list = rows.filter(o => ids.has(o.trip.recording));
      // The trip that is most likely wanted: the latest one that has a lap time.
      const top = filter.text ? null : list.find(o => o.best), rest = list.filter(o => o !== top), t = top?.trip, days = new Map();
      for (const o of rest) { const d = dayName(o.trip); days.has(d) ? days.get(d).push(o) : days.set(d, [o]); }
      $('#list').innerHTML = `${top ? `<button class="latest" data-r="${esc(t.recording)}"><span class="about"><span class="mute">${top === list[0] ? 'Zuletzt gefahren' : 'Letzte Fahrt mit Rundenzeit'}, ${dayName(t)} um ${clock(t)}</span><b class="big">${esc(trackOf(t))}</b><span class="car">${esc(carOf(t))}</span><span class="mute">${[esc(t.sim), esc(eventText(tripList.event(t))), count(t.laps, 'Runde', 'Runden')].filter(Boolean).join(' · ')}</span>
        <b class="big time">${runTime(top.best)}</b><span class="mute">${compared(top)}</span><span class="act">Fahrt ansehen</span></span><span class="map" id="latest-map"></span></button>` : ''}
        ${[...days].map(([d, all]) => `<section><h2>${d}</h2><div class="sessions">${all.map(o => `<button data-r="${esc(o.trip.recording)}"><span class="what"><b>${esc(trackOf(o.trip))}</b><span>${esc(carOf(o.trip))}</span></span><span class="when"><b>${esc(o.trip.sim)}</b><span>${[clock(o.trip), esc(eventText(tripList.event(o.trip))), count(o.trip.laps, 'Runde', 'Runden')].filter(Boolean).join(' · ')}</span></span><span class="best"><b>${runTime(o.best)}</b><span>${compared(o)}</span></span></button>`).join('')}</div></section>`).join('')}
        ${list.length ? '' : '<p class="lead">Dazu gibt es keine Fahrt.</p>'}`;
      bindTrips();
      if (top) latestMap(t.recording);
    });
  },

  bestenliste() {
    let boards;
    main.innerHTML = `${filterBar()}<div class="modes" role="group" aria-label="Ansicht"><button id="by-car" aria-pressed="${!everyLap}">Beste Runde je Auto</button><button id="by-lap" aria-pressed="${everyLap}">Zehn schnellste Runden</button></div><div id="list" class="list"></div>`;
    $('#by-car').onclick = () => { everyLap = false; show(true); };
    $('#by-lap').onclick = () => { everyLap = true; show(true); };
    bindFilter(() => {
    boards = tripList.boards(chosen(), everyLap);
    $('#list').innerHTML = `${boards.length ? `<div class="boards">${boards.map((b, n) => `<section class="panel board"><h2>${esc(trackOf(b.trip))}</h2><p class="mute">${esc(b.trip.sim)} · ${count(b.trips, 'Fahrt', 'Fahrten')}, ${count(b.laps, 'Runde', 'Runden')}</p>
        <ol>${b.rows.map((r, i) => `<li><button data-r="${esc(r.trip.recording)}"${i ? '' : ' class="first"'}><b class="big">${i + 1}</b><span class="what"><b>${esc(carOf(r.trip))}</b><span>${day(r.trip)} · Runde ${r.number}${everyLap ? '' : ` · aus ${count(r.laps, 'Runde', 'Runden')}`}${r.clean ? '' : ' · nicht sauber'}</span></span><span class="best"><b class="big">${runTime(r)}</b><span>${i ? signed(r.gap, 3) + '\u00a0s' : 'Bestzeit'}</span></span></button>${canPin(r) ? `<button class="pin" data-pin="${n}/${i}" aria-pressed="${isPinned(r)}">${isPinned(r) ? 'Deine Vergleichsrunde' : 'Als Vergleichsrunde nehmen'}</button>` : ''}</li>`).join('')}</ol>
        ${b.bestSectors.length ? `<p class="mute small">Beste Sektoren${b.cars > 1 ? ' über alle Autos' : ''}: ${b.bestSectors.map((s, i) => `S${i + 1} ${num(s, 2)}`).join(' · ')}</p>` : ''}</section>`).join('')}</div>` : '<p class="lead">Hier gibt es noch keine Rundenzeit.</p>'}
      <p class="mute small">Mit deiner Vergleichsrunde startet jede Fahrt mit diesem Auto auf dieser Strecke. Noch ein Klick hebt die Wahl auf.${cloud.compare ? '' : ' Online geht das mit deinen drei schnellsten Runden je Auto.'} Nicht sauber sind Runden mit Vorfall, neben der Strecke oder ungültige, sie stehen immer hinter den sauberen. ≈ heißt berechnete Zeit.</p>`;
    bindTrips();
    main.querySelectorAll('[data-pin]').forEach(b => b.onclick = () => { const [n, i] = b.dataset.pin.split('/'); pin(boards[n].rows[i]); show(true); });
    });
  },

  /* One screen for a whole trip: laps on the left, the track in the middle, what to do on the right. */
  fahrt() {
    const own = lap(state.lap), c = state.ref == null ? null : compare(state.lap, state.ref), ref = c && lap(state.ref), A = S.curves[state.lap], B = c && S.curves[state.ref];
    const here = c?.sections.find(x => x.number === state.corner && x.number != null);
    if (!here) state.corner = null;
    main.innerHTML = `<div class="trip">
      <section class="panel col laps-col"><h2>Deine Runden</h2><div id="laps">${full.map(l => `<button data-lap="${l.index}" aria-pressed="${l === own}"><span class="row1"><span>Runde ${l.number}</span><b class="big">${l.isOfficial ? '' : '≈ '}${lapTime(l.time)}</b></span>
        <span class="row2"><span>${l === best ? '<i class="dot"></i>Bestzeit' : `+${num(l.time - best.time, 3)}\u00a0s`}${note(l) ? ' · ' + note(l) : ''}</span>${l === ref ? '<em>Vergleich</em>' : ''}</span>${l.sectorTimes.length ? `<span class="row3">${l.sectorTimes.map((t, i) => `<span>${l.isClean && t === S.bestSectors[i] ? '<i class="dot" title="bester Sektor"></i>' : ''}${num(t, 2)}</span>`).join('')}</span>` : ''}</button>`).join('')}</div>
        ${S.idealTime != null && best.time - S.idealTime >= .01 ? `<p>Mit deinen besten Abschnitten zusammen wäre <b>≈&nbsp;${lapTime(S.idealTime)}</b> drin.</p>` : ''}
        <p class="mute small">Luft ${unit(S.airTemperature, 0, '°C')}, Asphalt ${unit(S.trackTemperature, 0, '°C')}${S.laps.length > full.length ? `. ${count(S.laps.length - full.length, 'unvollständige Runde ist', 'unvollständige Runden sind')} ausgeblendet` : ''}</p></section>
      <section class="panel col map-col"><div class="map" id="map"></div>${c ? `<div class="top">${lossKey()}${keys([['ink', `Runde ${own.number}`], ['ref', `Runde ${ref.number}`]]).replaceAll('<i ', '<i class="ball" ')}</div>
        <div class="play"><button class="main" id="play">Abspielen</button><button id="speed" aria-label="Geschwindigkeit">1×</button><input type="range" id="seek" min="0" max="${S.trackLengthRounded}" step="1" aria-label="Position auf der Strecke"><b class="big gap" id="gap"></b></div>` : keys([['brake', 'Bremse'], ['gas', 'Gas'], ['ref', 'rollen']])}</section>
      <section class="panel col answer">${c ? here ? cornerSide(c, here, ref) : lapSide(c, own, ref) : `<h2 class="title">Noch kein Vergleich</h2><p class="lead">Fahr mindestens zwei volle Runden. Dann siehst du hier, wo du Zeit verlierst.</p>${setupTip()}`}</section>
      ${c ? `<section class="panel charts" id="charts"><div class="top"><h2>${here ? `Kurve ${here.number} im Verlauf` : 'Die ganze Runde im Verlauf'}</h2>${keys([['ink', `Runde ${own.number}`], ['ref', `Runde ${ref.number}`]])}<label class="switch"><input type="checkbox" id="all"${state.all ? ' checked' : ''}>Gas, Bremse, Gang und Lenkung</label></div></section>` : ''}</div>${steady()}`;

    const box = $('#laps'), picked = box.querySelector('[aria-pressed=true]');
    box.scrollTop = state.scroll ?? picked.offsetTop - 80; box.scrollLeft = state.scrollLeft ?? picked.offsetLeft - 40;
    box.onscroll = () => { state.scroll = box.scrollTop; state.scrollLeft = box.scrollLeft; };
    main.querySelectorAll('[data-lap]').forEach(b => b.onclick = () => { const old = state.lap; state.lap = +b.dataset.lap; if (state.ref === state.lap) state.ref = best.index === state.lap ? old : best.index; pickRef(); show(true); });
    main.querySelectorAll('[data-steady]').forEach(b => b.onclick = () => { const k = S.corners.find(k => k.number === +b.dataset.steady); toCorner(S.cornerLaps[k.times.indexOf(Math.max(...k.times))], k.number); });
    if ($('#steady')) $('#steady').ontoggle = e => state.steady = e.target.open;
    bindTip();
    if (!c) return void trackMap($('#map'), A, pedalColors(A), { name: 'Streckenkarte', step: S.step, corners: S.corners, hot: [], dim: () => false });

    const toSection = n => { state.corner = n; show(true); };
    main.querySelectorAll('[data-c]').forEach(b => b.onclick = () => toSection(b.dataset.c === '' ? null : +b.dataset.c));
    if ($('#corners')) $('#corners').ontoggle = e => state.bars = e.target.open;
    $('#ref')?.addEventListener('change', e => { state.ref = S.others.some(l => l.index === e.target.value) ? e.target.value : +e.target.value; show(true); });
    $('#all').onchange = e => { state.all = e.target.checked; try { localStorage.setItem('all', state.all ? 1 : ''); } catch {} show(true); };
    cloud.summary?.($('#summary'), pair());
    const at = S.at, behind = delta(state.lap, state.ref), corner = state.corner == null ? null : S.corners.find(k => k.number === state.corner);
    const view = { at, from: corner ? Math.max(0, corner.start - 60) : 0, to: corner ? Math.min(at.at(-1), corner.end) : at.at(-1), corners: S.corners };
    if (corner && (state.pos < view.from || state.pos > view.to)) state.pos = corner.apex;

    // Hovering must not interrupt the playback, a click does.
    let frame = 0;
    const hover = (m, type) => { if (frame && type === 'pointermove') return; stop(); move(m); };
    const map = trackMap($('#map'), A, lossColors(c), { name: 'Streckenkarte', step: S.step, corners: S.corners, hot: corner ? [corner.number] : c.findings.map(f => f.number),
      dim: i => corner ? at[i] < corner.start || at[i] > corner.end : false, onPick: hover, onCorner: toSection, onTrack: m => { const x = c.sections.find(x => m >= x.start && m <= x.end); state.pos = m; if (x?.number != null) toSection(x.number); } });
    const kmh = v => v?.map(x => x == null ? null : x * 3.6), pct = v => v?.map(x => x == null ? null : x * 100), deg = v => v?.map(x => x == null ? null : x * 180 / Math.PI);
    const inView = list => list.filter(Boolean).flatMap(l => l.filter((v, i) => v != null && at[i] >= view.from && at[i] <= view.to));
    const scale = (vals, step) => { const a = Math.floor(Math.min(...vals) / step) * step, b = Math.max(a + step, Math.ceil(Math.max(...vals) / step) * step), t = []; for (let v = a; v <= b + 1e-9; v += step) t.push(+v.toFixed(3)); return { min: a, max: b, ticks: t }; };
    const nice = (vals, n) => { const r = (Math.max(...vals) - Math.min(...vals)) || 1; return scale(vals, [.05, .1, .2, .5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => r / s <= n) || 1000); };
    // Wide screens have the charts beside the map, with the full height for them.
    const big = innerWidth >= 2400 ? state.all ? 1.35 : 2 : 1, ink = 'var(--ink)', grey = 'var(--ref)';
    const sp = [kmh(A.speed), kmh(B.speed)], st = [deg(A.steering), deg(B.steering)], th = [pct(A.throttle), pct(B.throttle)], br = [pct(A.brake), pct(B.brake)];
    const specs = [
      { name: 'Abstand in Sekunden', h: 110, ...nice([0, ...inView([behind])], 4), fmt: v => num(v, Math.abs(v % .1) > .001 && Math.abs(v % .1) < .099 ? 2 : 1), area: behind, series: [{ y: behind, color: ink }], read: i => signed(behind[i], 2) + ' s' },
      { name: 'Tempo', h: 190, ...nice(inView(sp), 4), fmt: v => num(v), series: [{ y: sp[1], color: grey }, { y: sp[0], color: ink, width: 2.5 }], read: i => `${unit(sp[0][i], 0, 'km/h')}, Runde ${ref.number}: ${num(sp[1][i])}` },
      { extra: 1, name: 'Gas', h: 80, min: 0, max: 100, ticks: [0, 50, 100], fmt: v => num(v), series: [{ y: th[1], color: grey }, { y: th[0], color: 'var(--gas)' }], read: i => `${unit(th[0]?.[i], 0, '%')}, Runde ${ref.number}: ${num(th[1]?.[i])}` },
      { extra: 1, name: 'Bremse', h: 80, min: 0, max: 100, ticks: [0, 50, 100], fmt: v => num(v), series: [{ y: br[1], color: grey }, { y: br[0], color: 'var(--brake)' }], read: i => `${unit(br[0]?.[i], 0, '%')}, Runde ${ref.number}: ${num(br[1]?.[i])}` },
      { extra: 1, name: 'Gang', h: 70, min: 0, max: Math.max(6, ...A.gear), ticks: [0, 3, 6], fmt: v => num(v), series: [{ y: B.gear, color: grey, step: 1 }, { y: A.gear, color: ink, step: 1 }], read: i => `${A.gear[i] ?? 'n. v.'}, Runde ${ref.number}: ${B.gear[i] ?? 'n. v.'}` },
      { extra: 1, name: 'Lenkung', h: 90, ...nice([0, ...inView(st)], 3), fmt: v => num(v), axis: true, series: [{ y: st[1], color: grey }, { y: st[0], color: ink }], read: i => `${unit(st[0][i], 0, '°')}, Runde ${ref.number}: ${num(st[1][i])}` },
    ].filter(q => state.all || !q.extra).map((s, i, list) => {
      s.axis = i === list.length - 1; if (!state.all) s.h *= 1.35;
      const box = document.createElement('div'); box.className = 'chart'; box.innerHTML = `<h3>${s.name}<b></b></h3>`; $('#charts').append(box);
      const ok = s.series.some(q => q.y?.some(v => v != null));
      if (!ok) { box.querySelector('b').textContent = 'in diesem Spiel nicht verfügbar'; return null; }
      return { ...s, out: box.querySelector('b'), chart: trackChart(box, { ...s, h: s.h * big }, view, hover) };
    }).filter(Boolean);

    const point = m => m >= at.at(-1) ? at.length - 1 : Math.min(at.length - 2, m / S.step);
    const timeAt = (curve, f) => { const i = Math.min(at.length - 2, Math.floor(f)); return curve.time[i] + (curve.time[i + 1] - curve.time[i]) * (f - i); };
    const placeAt = (curve, t) => { let a = 0, b = at.length - 1; while (b - a > 1) { const m = (a + b) >> 1; curve.time[m] <= t ? a = m : b = m; } return a + Math.min(1, (t - curve.time[a]) / (curve.time[b] - curve.time[a] || 1)); };
    const move = m => {
      state.pos = m;
      const f = point(m), i = Math.round(f);
      map.move(f, placeAt(B, timeAt(A, f)));
      for (const s of specs) { s.chart.move(m); s.out.textContent = s.read(i); }
      $('#seek').value = m; $('#gap').textContent = 'Abstand ' + signed(behind[i], 2) + ' s';
    };
    const rates = [1, 2, 4];
    stop = () => { cancelAnimationFrame(frame); frame = 0; const p = $('#play'); if (p) p.textContent = 'Abspielen'; };
    $('#speed').textContent = state.rate + '×';
    $('#speed').onclick = () => { state.rate = rates[(rates.indexOf(state.rate) + 1) % 3]; $('#speed').textContent = state.rate + '×'; };
    $('#seek').oninput = e => { stop(); move(+e.target.value); };
    $('#play').onclick = () => {
      if (frame) return stop();
      if (state.pos >= view.to - 1 || state.pos < view.from) state.pos = view.from;
      let t = timeAt(A, point(state.pos)), before = performance.now(); $('#play').textContent = 'Anhalten';
      const tick = now => {
        t += (now - before) / 1000 * state.rate; before = now;
        const f = placeAt(A, t), m = Math.min(view.to, f >= at.length - 1 ? at.at(-1) : f * S.step); move(m);
        if (m >= view.to - .5) stop(); else frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    move(state.pos);
  },
  rennen() {
    const parts = S.sessions || [];
    if (!parts.length) return empty('Für diese Fahrt gibt es keine Platzierung', 'Das Spiel hat sie nicht geliefert, oder die Fahrt wurde noch mit einer älteren Version der App hochgeladen.');
    const race = parts.findLastIndex(p => p.event.isRace); state.part ??= race >= 0 ? race : parts.length - 1;
    const p = parts[state.part], e = p.event, me = p.field.find(c => c.isPlayer), field = tripList.field(p), laps = S.laps.filter(l => l.event?.session === state.part && l.position != null);
    const alone = e.cars === 1, inClass = e.classes > 1 && e.classPosition != null, moved = e.isRace && e.startPosition != null && e.position != null ? e.startPosition - e.position : null;
    const has = f => field.some(c => c[f] != null), behind = c => c.lapsBehind > 0 ? `+${count(c.lapsBehind, 'Runde', 'Runden')}` : c.behind == null ? 'n. v.' : c.behind === 0 ? '–' : `+${num(c.behind, 3)}`;
    const limit = p.lapLimit != null ? count(p.lapLimit, 'Runde', 'Runden') : p.timeLimit != null ? unit(p.timeLimit / 60, 0, 'min') : null;
    const facts = [...(e.isRace ? [['Start', e.startPosition == null ? 'n. v.' : 'Platz ' + e.startPosition], ['Gewonnen', moved == null ? 'n. v.' : moved === 0 ? '±0 Plätze' : `${signed(moved, 0)} ${Math.abs(moved) === 1 ? 'Platz' : 'Plätze'}`]] : []),
      ...(inClass ? [['In der Klasse ' + e.className, 'Platz ' + e.classPosition]] : []), ...(me?.laps != null ? [['Runden', num(me.laps)]] : []), ...(me?.pitStops != null ? [['Boxenstopps', num(me.pitStops)]] : []), ...(limit ? [['Dauer', limit]] : []),
      ['Luft und Asphalt', `${unit(p.airTemperature, 0, '°C')}, ${unit(p.trackTemperature, 0, '°C')}`], ['Regen', p.rainLevel ? esc(p.rainLevel) : p.rain == null ? 'n. v.' : p.rain > 0 ? `bis ${unit(p.rain * 100, 0, '%')}` : 'keiner'], ['Strecke', p.wasWet == null ? 'n. v.' : p.wasWet ? 'war nass' : 'trocken']];
    main.innerHTML = `${parts.length > 1 ? `<div class="modes" role="group" aria-label="Sitzung">${parts.map((q, i) => `<button data-part="${i}" aria-pressed="${i === state.part}">${esc(q.event.kind || 'Sitzung ' + (i + 1))}</button>`).join('')}</div>` : ''}
      <div><h2 class="title">${esc(placeText(e) || (alone ? 'Du warst allein auf der Strecke' : 'Platz nicht verfügbar'))}</h2><p class="lead">${esc(e.kind || 'Art der Sitzung nicht verfügbar')}${alone ? '' : e.isFinal ? ', Ergebnis' : ', Stand am Ende deiner Aufzeichnung'}</p></div>
      <section class="panel">${figs(facts.map(([a, b]) => [esc(a), b]))}</section>
      ${alone ? '' : `<div class="grid two">${p.places.length ? `<section class="panel"><h2>Dein Platz im Verlauf</h2><div class="chart" id="places"></div></section>` : ''}
      ${laps.length ? `<section class="panel"><h2>Runde für Runde</h2><div class="scroll"><table><thead><tr><th>Runde</th><th>Zeit</th><th>Platz</th>${inClass ? '<th>Klasse</th>' : ''}${e.isRace ? '<th>nach vorn</th><th>nach hinten</th>' : ''}</tr></thead><tbody>${laps.map(l => `<tr><td>${l.number}</td><td>${l.time == null ? esc(l.kind) : lapTime(l.time)}</td><td>${l.position}</td>${inClass ? `<td>${num(l.classPosition)}</td>` : ''}${e.isRace ? `<td>${unit(l.gapAhead, 1, 's')}</td><td>${unit(l.gapBehind, 1, 's')}</td>` : ''}</tr>`).join('')}</tbody></table></div><p class="mute small">Stand am Ende der Runde.${e.isRace ? ' Abstände zum nächsten Auto, n. v. auch bei Überrundeten.' : ''}</p></section>` : ''}</div>
      ${field.length > 1 ? `<section class="panel"><h2>Alle Autos</h2><div class="scroll"><table class="field"><thead><tr><th>Platz</th>${e.classes > 1 ? '<th class="l">Klasse</th>' : ''}<th class="l">Fahrer</th><th class="l">Auto</th>${e.isRace && has('startPosition') ? '<th>Start</th>' : ''}<th>Runden</th><th>Beste Runde</th><th>Abstand</th>${has('pitStops') ? '<th>Stopps</th>' : ''}</tr></thead><tbody>
      ${field.map(c => `<tr${c.isPlayer ? ' class="me"' : ''}><td><b>${c.position ?? '–'}</b></td>${e.classes > 1 ? `<td class="l">${esc(c.class)}${c.classPosition != null ? ` <span class="mute">P${c.classPosition}</span>` : ''}</td>` : ''}<td class="l"><b>${esc(c.isPlayer ? 'Du' : c.driver || 'n. v.')}</b>${c.number ? ` <span class="mute">#${esc(c.number)}</span>` : ''}${c.isComputer ? ' <span class="mute">KI</span>' : ''}</td><td class="l">${esc(c.car || c.team || 'n. v.')}</td>${e.isRace && has('startPosition') ? `<td>${c.startPosition ?? '–'}</td>` : ''}<td>${num(c.laps)}</td><td>${c.isFastest ? '<i class="dot"></i>' : ''}${c.bestLap == null ? '–' : lapTime(c.bestLap)}</td><td>${c.status && c.status !== 'Im Ziel' ? esc(c.status) : behind(c)}</td>${has('pitStops') ? `<td>${num(c.pitStops)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
      <p class="mute small"><i class="dot"></i>schnellste Runde · Abstand ${e.isRace ? 'zum Ersten in Sekunden' : 'zur schnellsten Runde in Sekunden'}</p></section>` : `<p class="mute">${S.sim === 'Assetto Corsa Competizione' ? 'Die Gegner fehlen hier. Assetto Corsa Competizione verrät auf dem bisherigen Weg nur deinen eigenen Platz.' : 'Die Gegner fehlen hier. Diese Fahrt wurde mit einer älteren Version aufgezeichnet, die nur deinen eigenen Platz festhielt.'}</p>`}`}`;
    main.querySelectorAll('[data-part]').forEach(b => b.onclick = () => { state.part = +b.dataset.part; show(true); });
    if ($('#places')) placeChart($('#places'), p.places, p.duration, e.cars);
  },

  setup() {
    // Trips uploaded by an older app have no advice yet.
    // In the app any lap can be picked, with the setup of a second one beside it.
    const V = state.setup || S, a = V.setupAdvice, changed = V.setup?.rows.filter(r => r.isDifferent) || [];
    const advice = !a ? '' : `<section class="panel"><h2>Was du am Setup ausprobieren kannst</h2><p class="mute">${esc(a.summary)}</p>
      ${a.hints.map(h => `<div class="hint ${esc(h.rank)}"><span>${esc(h.label)}</span><div><b>${esc(h.title)}</b><p>${esc(h.reason)}</p>${h.note ? `<p class="mute">${esc(h.note)}</p>` : ''}</div></div>`).join('')}</section>`;
    const bar = state.setup ? pickBar() : '';
    if (!V.setup?.rows.length) { main.innerHTML = `${bar}<h2 class="title">Für diese ${state.setup ? 'Runde' : 'Fahrt'} ist kein Setup verfügbar</h2>${advice}`; if (bar) bindPick(); return; }
    const beside = !V.setup.difference ? '' : `<section class="panel"><h2>${esc(V.setup.difference)}</h2>${changed.length ? `<div class="scroll"><table class="changes"><thead><tr><th></th><th>Runde ${esc(lap(state.lap).number)}</th><th>Runde ${esc(lap(state.ref).number)}</th></tr></thead><tbody>${changed.map(r => `<tr><td>${esc(r.name)}<span>${esc(r.place)}</span></td><td><b>${esc(r.value)}</b></td><td>${esc(r.reference)}</td></tr>`).join('')}</tbody></table></div>` : ''}</section>`;
    // Values of the four wheels go side by side, everything else stays a list.
    const wheels = ['vorne links', 'vorne rechts', 'hinten links', 'hinten rechts'], table = new Map(), groups = new Map(); let title = '';
    for (const r of V.setup.rows) {
      title = r.group ?? title;
      const w = wheels.findIndex(x => title.endsWith(x));
      if (w >= 0) { if (!table.has(r.name)) table.set(r.name, []); table.get(r.name)[w] = r.value; }
      else { if (!groups.has(title)) groups.set(title, []); groups.get(title).push(r); }
    }
    main.innerHTML = `${bar}<div><h2 class="title">${V.setup.title === 'Setup' ? 'Dein Setup' : 'Setup ' + esc(V.setup.title)}</h2><p class="lead">Damit bist du ${!state.setup || state.lap === best?.index ? 'deine Bestzeit' : `Runde ${esc(lap(state.lap).number)}`} gefahren.</p></div>${advice}${beside}
      <div class="grid two">${table.size ? `<section class="panel"><h2>An den vier Rädern</h2><div class="scroll"><table class="wheels"><thead><tr><th></th>${wheels.map(w => `<th>${w.replace(' ', '<br>')}</th>`).join('')}</tr></thead><tbody>${[...table].map(([n, v]) => `<tr><td>${esc(n)}</td>${wheels.map((_, i) => `<td>${esc(v[i] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>` : ''}
      <section class="panel setup">${[...groups].map(([g, rows]) => `<section><h3>${esc(g)}</h3><dl>${rows.map(r => `<dt>${esc(r.name)}</dt><dd>${esc(r.value)}</dd>`).join('')}</dl></section>`).join('')}</section></div>`;
    if (bar) bindPick();
  },

  fortschritt() {
    const now = trips.find(t => t.recording === opened), mine = trips.filter(t => tripList.setting(t) === tripList.setting(now) && t.best_time != null).reverse();
    if (!mine.length) return empty('Hier gibt es noch keine Rundenzeit', 'Fahr eine volle Runde, dann siehst du hier deinen Fortschritt.');
    const gain = mine[0].best_time - Math.min(...mine.map(t => t.best_time));
    main.innerHTML = `<div><h2 class="title">${mine.length < 2 ? 'Deine erste Fahrt hier ist der Startpunkt' : gain >= .001 ? `${num(gain, 3)}&nbsp;s schneller als bei deiner ersten Fahrt` : 'Deine erste Fahrt hier ist noch die schnellste'}</h2><p class="lead">Alle deine Fahrten mit diesem Auto auf dieser Strecke.</p></div>
      <div class="grid two"><section class="panel"><h2>Bestzeit je Fahrt</h2><div class="chart" id="prog"></div></section>
      <section class="panel"><h2>Deine Fahrten</h2><div class="trips">${[...mine].reverse().map(t => `<button data-r="${esc(t.recording)}"><b>${day(t)}</b><b>${lapTime(t.best_time)}</b><span>${t.laps === 1 ? '1 volle Runde' : t.laps + ' volle Runden'}</span><span>ansehen</span></button>`).join('')}</div></section></div>`;
    bindTrips();
    const host = $('#prog'), w = host.clientWidth, h = 300, times = mine.map(t => t.best_time), top = Math.min(...times), low = Math.max(...times), pad = Math.max(.2, (low - top) * .15);
    const X = i => times.length === 1 ? w / 2 : 76 + i * (w - 130) / (times.length - 1), Y = t => 20 + (low + pad - t) / (low - top + 2 * pad) * (h - 60), svg = el('svg', { viewBox: `0 0 ${w} ${h}`, height: h, role: 'img', 'aria-label': 'Bestzeit je Fahrt' });
    for (const t of new Set([top, low])) svg.append(el('line', { x1: 66, x2: w - 10, y1: Y(t), y2: Y(t), stroke: 'var(--line)' }), el('text', { x: 60, y: Y(t) + 4, 'text-anchor': 'end' }, lapTime(t)));
    svg.append(el('path', { d: linePath(times.map((_, i) => X(i)), times.map(Y)), fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2.5 }));
    times.forEach((t, i) => svg.append(el('circle', { cx: X(i), cy: Y(t), r: 7, fill: t === top ? 'var(--best)' : 'var(--ink)', stroke: 'var(--panel)', 'stroke-width': 2, 'data-t': `${day(mine[i])}\n${lapTime(t)}` })));
    svg.append(el('text', { x: X(0), y: h - 8, 'text-anchor': times.length === 1 ? 'middle' : 'start' }, day(mine[0])));
    if (times.length > 1) svg.append(el('text', { x: X(times.length - 1), y: h - 8, 'text-anchor': 'end' }, day(mine.at(-1))));
    host.append(svg); tips();
  },
};

/* The answer for a whole lap: how far off, and the few places that matter. */
function lapSide(c, own, ref) {
  const gap = own.time - ref.time, biggest = Math.max(...c.sections.map(x => Math.abs(x.loss))) || 1;
  return `<div><h2 class="title">Runde ${own.number} ist ${num(Math.abs(gap), 3)}&nbsp;s ${gap >= 0 ? 'langsamer' : 'schneller'}</h2><label class="against">als ${refSelect()}</label></div>
    ${state.why ? `<p class="bad">${esc(state.why)}</p>` : ''}
    ${c.findings.length ? `<h3>Hier verlierst du am meisten</h3><div class="todo">${c.findings.map(f => `<button data-c="${f.number ?? ''}"${f.number == null ? ' disabled' : ''}><b>${esc(f.place)}</b><b>${num(f.loss, 2)}&nbsp;s</b><span>${esc(f.goals[0] || 'Keine klare Ursache')}</span></button>`).join('')}</div>` : '<p>In keiner Kurve verlierst du nennenswert Zeit.</p>'}
    <details id="corners"${state.bars ? ' open' : ''}><summary>Alle Kurven</summary><div class="bars">${c.sections.map(x => { const w = Math.abs(x.loss) / biggest * 50; return `<button data-c="${x.number ?? ''}"${x.number == null ? ' disabled' : ''}><span>${place(x.number)}</span><span class="rail"><i style="background:${tone(x)};width:${w}%;${x.loss > 0 ? 'left:50%' : `right:50%`}"></i></span><b>${signed(+x.loss.toFixed(2), 2)}</b></button>`; }).join('')}</div>
    <p class="mute small">Sekunden je Abschnitt. Rechts der Mitte verlierst du Zeit, links gewinnst du.</p></details>
    ${lapFigures(own, ref)}${setupTip()}${c.findings.length ? '<div id="summary" class="stack"></div>' : ''}`;
}
/* The answer for one corner, in the same place. */
function cornerSide(c, here, ref) {
  const list = c.sections.map(x => x.number).filter(n => n != null), step = d => list[(list.indexOf(here.number) + d + list.length) % list.length], found = c.findings.find(f => f.number === here.number);
  return `<div class="pager"><button data-c="">‹ Ganze Runde</button><button data-c="${step(-1)}" aria-label="Vorige Kurve">‹</button><button data-c="${step(1)}" aria-label="Nächste Kurve">›</button></div>
    <div><h2 class="title">Kurve ${here.number}</h2><p class="lead">${here.matters ? `${num(Math.abs(here.loss), 2)}&nbsp;s ${here.loss > 0 ? 'langsamer' : 'schneller'} als ${refName(ref)}` : `Praktisch gleich schnell wie ${refName(ref)}`}</p></div>
    ${found?.goals.length ? `<p class="goal"><b>Probier das:</b> ${esc(found.goals.join(', '))}.</p>` : ''}${found?.problem ? `<p>${esc(found.problem)}</p>` : ''}${found?.check ? `<p class="mute">${esc(found.check)}</p>` : ''}${cornerFacts(here)}`;
}
const refName = l => l === best ? 'deine Bestzeit' : `Runde ${esc(l.number)}`;
/* How evenly the corners are driven over all laps, closed until wanted. */
function steady() {
  const rows = S.cornerLaps.length < 2 ? [] : S.corners.filter(k => k.number).sort((a, b) => b.spread - a.spread);
  if (!rows.length) return '';
  const laps = S.cornerLaps.map(lap), widest = rows[0].spread || 1;
  return `<details class="panel" id="steady"${state.steady ? ' open' : ''}><summary><b class="big">Konstanz</b><span>In Kurve ${rows[0].number} schwankst du am meisten, um ${num(rows[0].spread, 2)}&nbsp;s</span></summary>
    <div class="spreads">${rows.map((k, i) => `<button data-steady="${k.number}"${i < 3 ? ' class="top3"' : ''}><b>Kurve ${k.number}</b><span class="rail"><i style="width:${k.spread / widest * 100}%"></i></span><b>${num(k.spread, 2)}&nbsp;s</b><span class="mute small">${num(Math.min(...k.times), 2)} bis ${num(Math.max(...k.times), 2)}&nbsp;s</span></button>`).join('')}</div>
    <p class="mute small">Unterschied zwischen deiner schnellsten und langsamsten Durchfahrt in ${laps.length} vollen Runden${laps.some(l => !l.isClean) ? ', auch denen mit Vorfall' : ''}. Aussagekräftig wird das ab etwa zehn Runden. Ein Klick zeigt deine langsamste Runde in dieser Kurve. Die Kurven zählen wir selbst, die offiziellen Nummern können abweichen.</p>
    <details><summary>Alle Zeiten als Tabelle</summary><div class="scroll"><table><thead><tr><th>Abschnitt</th>${laps.map(l => `<th>Runde ${l.number}</th>`).join('')}</tr></thead><tbody>
    ${S.corners.map(k => `<tr><td>${place(k.number)}</td>${k.times.map(t => `<td>${t === Math.min(...k.times) ? '<i class="dot"></i>' : ''}${num(t, 2)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="mute small"><i class="dot"></i>schnellste Durchfahrt</p></details></details>`;
}
/* The track of the latest trip. Its data is needed anyway once the trip is opened. */
async function latestMap(recording) {
  try {
    if (!loaded.has(recording)) { const data = await cloud.session(recording); if (!data) return; loaded.set(recording, data); }
    const host = $('#latest-map'), data = loaded.get(recording), curve = data.curves[data.references[0]];
    if (host?.closest('[data-r]').dataset.r !== recording) return;
    if (!curve?.east) return host.remove();
    trackMap(host, curve, curve.east.map(() => 'var(--ink)'), { name: 'Strecke', step: data.step, corners: [], hot: [], dim: () => false });
  } catch (e) { console.warn(e); }
}

function tips() {
  const tip = $('#tip');
  main.querySelectorAll('[data-t]').forEach(e => {
    e.onpointerenter = () => { const r = e.getBoundingClientRect(); tip.textContent = e.dataset.t; tip.hidden = false; tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left - tip.offsetWidth / 2)) + 'px'; tip.style.top = r.top - tip.offsetHeight - 10 + 'px'; };
    e.onpointerleave = () => tip.hidden = true;
  });
}
const empty = (title, text) => { main.innerHTML = `<section><h2 class="title">${title}</h2><p class="lead">${text}</p></section>`; };
// The app can compare any two laps with the same car on the same track. Online there are only the pairs that were uploaded.
function pickRef() {
  if (state.ref !== state.lap && lap(state.ref) && (cloud.compare || compare(state.lap, state.ref))) return;
  state.ref = S.references.find(i => i !== state.lap) ?? S.others.find(l => cloud.compare || compare(state.lap, l.index))?.index;
}
const pair = () => { const o = lap(state.ref); return [opened, state.lap, o?.recording ?? opened, o?.source ?? state.ref]; };
const lapOption = (l, sel, text) => `<option value="${esc(l.index)}"${l.index === sel ? ' selected' : ''}>${text}</option>`;
const lapName = l => `Runde ${l.number} · ${lapTime(l.time)}${note(l) ? ' · ' + note(l) : ''}`;
function refSelect() {
  const name = l => l === best ? `deine Bestzeit · Runde ${l.number} · ${lapTime(l.time)}` : lapName(l);
  const refs = full.filter(l => l.index !== state.lap && (cloud.compare || compare(state.lap, l.index))).map(l => lapOption(l, state.ref, name(l))).join('');
  const others = S.others.filter(l => cloud.compare || compare(state.lap, l.index)).map(l => lapOption(l, state.ref, lapName(l))).join('');
  return `<select id="ref" aria-label="Vergleichsrunde">${others ? `<optgroup label="Diese Fahrt">${refs}</optgroup><optgroup label="Andere Fahrten mit diesem Auto">${others}</optgroup>` : refs}</select>`;
}
const pickBar = () => `<section class="bar"><label>Setup von<select id="lap">${full.map(l => lapOption(l, state.lap, lapName(l))).join('')}</select></label><label>vergleichen mit${refSelect()}</label></section>`;
function bindPick() {
  $('#lap').onchange = e => { state.lap = +e.target.value; pickRef(); show(true); };
  $('#ref').onchange = e => { state.ref = S.others.some(l => l.index === e.target.value) ? e.target.value : +e.target.value; show(true); };
}
function lapFigures(own, ref) {
  const rows = [['Höchsttempo', l => unit(l.topSpeed == null ? null : l.topSpeed * 3.6, 0, 'km/h')], ['Mindesttempo', l => unit(l.minimumSpeed == null ? null : l.minimumSpeed * 3.6, 0, 'km/h')], ['Vollgas', l => unit(l.fullThrottleShare == null ? null : l.fullThrottleShare * 100, 0, '%')],
    ['Auf der Bremse', l => unit(l.brakingShare == null ? null : l.brakingShare * 100, 0, '%')], ['Verbrauch', l => unit(l.fuelUsed, 2, 'l')], ['Vorfallpunkte', l => num(l.incidents)]];
  return `<details><summary>Kennzahlen der Runden</summary><div class="scroll"><table><thead><tr><th></th><th>Runde ${esc(own.number)}</th><th>Runde ${esc(ref.number)}</th></tr></thead><tbody>${rows.map(([n, f]) => `<tr><td>${n}</td><td>${f(own)}</td><td>${f(ref)}</td></tr>`).join('')}</tbody></table></div></details>`;
}
/* Laps of other trips that may stand in for the reference, fastest clean one first. The app can take any of them, online there are only those that came with the trip. */
function otherLaps(recording) {
  const now = trips.find(t => t.recording === recording);
  if (!now?.track || !now.car) return [];
  return trips.filter(t => t !== now && tripList.setting(t) === tripList.setting(now)).flatMap(t => tripList.laps(t).map(({ index }) => { const l = t.lap_list.find(x => x.index === index); return { ...l, index: t.recording + '|' + index, source: index, recording: t.recording, number: `${l.number} vom ${day(t)}` }; })).filter(l => cloud.compare || S.curves[l.index]).sort((a, b) => b.isClean - a.isClean || a.time - b.time);
}
/* Fetches what the chosen pair of laps needs and is not there yet. */
async function prepare(page) {
  if (!cloud.compare || state.ref == null) return;
  const { lap: own, ref } = state; state.why = undefined;
  if (page === 'setup') { if (state.lap != null) { const r = await cloud.setup(...pair()); let place = ''; r?.setup.rows.forEach(x => x.place = place = x.group ?? place); state.setup = r; } return; }
  if (page !== 'fahrt' || compare(own, ref)) return;
  const r = await cloud.compare(...pair());
  if (!r) { state.ref = best.index; pickRef(); if (typeof state.ref === 'string') state.ref = undefined; state.why = 'Diese beiden Runden lassen sich nicht vergleichen.'; return; }
  S.curves[ref] ??= r.curves; S.comparisons.push({ ...r.comparison, lap: own, reference: ref });
}
const loaded = new Map();
let latest = 0;
async function show(keep) {
  const turn = ++latest, y = scrollY, typing = document.activeElement?.id === 'search', { page, recording, own, ref } = route();
  stop(); stop = () => {}; $('#tip').hidden = true;
  if (!trips.length && page !== 'app') return noTrips();
  try {
    head(page, recording);
    if (tripPages[page] && (recording !== opened || !S)) {
      if (!loaded.has(recording)) {
        main.innerHTML = '<p class="wait">Die Fahrt wird geladen …</p>';
        const data = await cloud.session(recording);
        if (!data) throw new Error('Diese Fahrt gibt es nicht mehr.');
        loaded.set(recording, data);
        // A newer choice wins over a slow older one.
        if (turn !== latest) return;
      }
      opened = recording; use(loaded.get(recording)); head(page, recording);
    }
    if (tripPages[page]) {
      if (page === 'fahrt' && ref) {
        const known = i => S.others.find(l => l.index === i)?.index ?? full.find(l => l.index === +i)?.index;
        state.lap = known(own) ?? state.lap; state.ref = known(ref) ?? state.ref; state.corner = null; pickRef();
        // Later choices on the page must not be undone by the address.
        history.replaceState(null, '', `#fahrt/${encodeURIComponent(recording)}`);
      }
      await prepare(page);
      if (turn !== latest) return;
    }
    if (tripPages[page] && !full.length && page !== 'setup' && page !== 'fortschritt' && page !== 'rennen') empty('In dieser Fahrt gibt es keine auswertbare Runde', 'Das Spiel hat dafür nicht genug Daten geliefert.'); else views[page]();
    if (typing) { const e = $('#search'); e?.focus(); e?.setSelectionRange(e.value.length, e.value.length); }
    scrollTo(0, keep === true ? y : 0);
  } catch (e) { if (turn === latest) failed(e); }
}
addEventListener('hashchange', () => show());
let width = innerWidth; addEventListener('resize', () => { if (trips.length && innerWidth !== width) { width = innerWidth; clearTimeout(show.t); show.t = setTimeout(() => show(true), 150); } });

function use(data) {
  S = data;
  full = S.laps.filter(l => l.time != null && S.curves[l.index]); clean = full.filter(l => l.isClean);
  S.others = otherLaps(opened);
  best = lap(S.references[0]);
  S.trackLengthRounded = Math.round(S.trackLength ?? 0);
  const n = best ? S.curves[best.index].time.length : 0;
  S.at = Array.from({ length: n }, (_, i) => i === n - 1 ? S.trackLengthRounded : i * S.step);
  const other = full.filter(l => l !== best).sort((a, b) => a.time - b.time)[0] || best;
  state = { lap: other?.index, ref: best?.index, corner: null, pos: 0, rate: 1, all: false };
  const chosen = pinned();
  if (chosen !== undefined) {
    state.ref = chosen;
    // Against a lap of another trip the best lap of this one is the most telling.
    if (typeof chosen === 'string' || chosen === state.lap) state.lap = best.index;
  }
  if (best) pickRef();
  try { state.all = !!localStorage.getItem('all'); } catch {}
}

function login(message) {
  stop(); latest++; S = null; opened = undefined; filter = { text: '' }; loaded.clear(); trips = []; $('#tools').replaceChildren(); $('#main-nav').hidden = $('#trip-bar').hidden = true;
  main.innerHTML = `<form class="login panel" id="login"><h1>Anmelden</h1><label>E-Mail<input type="email" id="email" name="email" autocomplete="username" required></label><label>Passwort<input type="password" id="password" name="password" autocomplete="current-password" required></label><p class="bad" role="alert" id="why"></p><button class="main">Anmelden</button></form>`;
  $('#why').textContent = message || '';
  $('#login').onsubmit = async e => {
    e.preventDefault(); const b = $('#login button'); b.disabled = true; $('#why').textContent = '';
    try { await cloud.signIn($('#email').value.trim(), $('#password').value); start(); }
    catch (x) { b.disabled = false; x instanceof cloud.Asleep ? failed(x) : $('#why').textContent = x.message; }
  };
}

function failed(e) {
  console.error(e);
  if (e instanceof cloud.SignedOut) return login('Bitte melde dich neu an.');
  stop(); S = null;
  main.innerHTML = e instanceof cloud.Asleep
    ? `<section><h1>Die Datenbank antwortet nicht</h1><p class="lead">Prüfe deine Internetverbindung. Nach längerer Pause legt Supabase das Projekt schlafen, deine Fahrten bleiben erhalten. Öffne dann <a href="https://supabase.com/dashboard">Supabase</a>, wähle das Projekt und klicke auf „Resume project“.</p><p style="margin-top:16px"><button class="main" id="again">Noch einmal versuchen</button></p></section>`
    : `<section><h1>Das hat nicht geklappt</h1><p class="lead">${esc(e.message)}</p><p style="margin-top:16px"><button class="main" id="again">Noch einmal versuchen</button></p></section>`;
  $('#again').onclick = start;
}

function connect() {
  const d = document.createElement('dialog');
  d.innerHTML = `<h2>App verbinden</h2><p>Du bekommst einen Code, den du in der App auf deinem PC unter „Dashboard verbinden“ einfügst. Ein älterer Code gilt danach nicht mehr.</p><p class="code" hidden></p><p class="bad" role="alert"></p><div class="row"><button class="main">Code erstellen</button><button>Schließen</button></div>`;
  document.body.append(d); d.showModal(); d.onclose = () => d.remove();
  const [go, close] = d.querySelectorAll('button'), out = d.querySelector('.code'), bad = d.querySelector('.bad'); let code;
  close.onclick = () => d.close();
  go.onclick = async () => {
    try {
      if (!code) { go.disabled = true; code = await cloud.connectApp(); out.textContent = code; out.hidden = false; go.textContent = 'Code kopieren'; }
      else { await navigator.clipboard.writeText(code); go.textContent = 'Kopiert'; }
    } catch (e) { bad.textContent = e.message || 'Das hat nicht geklappt. Versuch es noch einmal.'; }
    go.disabled = false;
  };
}

const noTrips = () => cloud.noTrips ? cloud.noTrips() : empty('Noch keine Fahrten', 'Verbinde zuerst die App auf deinem PC, oben rechts. Danach erscheinen deine Fahrten hier nach dem Fahren von selbst.');

async function start() {
  if (cloud.open) return cloud.open({ views, main, esc, show, go, empty, failed, route, update(list, stale) { trips = list; if (stale) loaded.delete(stale); if (stale === opened) S = null; if (S) S.others = otherLaps(opened); } });
  if (!cloud.isSignedIn) return login();
  main.innerHTML = '<p class="wait">Deine Fahrten werden geladen …</p>';
  try {
    trips = await cloud.list();
    $('#tools').innerHTML = `<button id="connect">App verbinden</button><button id="out">Abmelden</button>`;
    $('#connect').onclick = connect; $('#out').onclick = async () => { await cloud.signOut(); login(); };
    show();
  } catch (e) { failed(e); }
}

if (CLOUD) start();
else (async () => {
  try {
    use(await (await fetch('session.json')).json());
    trips = [{ recording: 'example', started_at: S.startedAt, sim: S.sim, track: S.track, track_configuration: S.trackConfiguration, car: S.car, best_time: S.bestTime, laps: S.fullLaps, lap_list: S.laps }];
    opened = 'example'; loaded.set('example', S); $('#tools').textContent = 'Beispielfahrt'; show();
  } catch (e) { main.innerHTML = '<p class="wait">Die Fahrt konnte nicht geladen werden. Lade die Seite neu.</p>'; console.error(e); }
})();
}
