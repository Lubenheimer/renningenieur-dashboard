{
const $ = s => document.querySelector(s), main = $('#main');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = (v, d = 0) => v == null ? 'n. v.' : v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const unit = (v, d, u) => v == null ? 'n. v.' : `${num(v, d)}\u00a0${u}`;
const lapTime = s => { if (s == null) return 'n. v.'; const ms = Math.round(s * 1000); return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
const signed = (v, d) => (v > 0 ? '+' : v < 0 ? '−' : '±') + num(Math.abs(v), d);
const figs = list => `<dl class="figs">${list.map(([a, b]) => `<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>`;

let S, full, best, clean, state, trips = [], opened, filter = { text: '' }, wanted = null, order = { by: 'date', down: true }, stop = () => {};
const lap = i => S.laps.find(l => l.index === i) || S.others.find(l => l.index === i);
const compare = (a, b) => S.comparisons.find(c => c.lap === a && c.reference === b);
// Seconds behind the reference at each point, from the two exported time curves.
const delta = (a, b) => S.curves[a].time.map((t, i) => t - S.curves[b].time[i]);
const note = l => l.incidents > 0 ? `${l.incidents}x Vorfall` : l.leftTrack ? 'neben der Strecke' : l.invalidated ? 'ungültig' : '';

// Colour of each point by the time its whole section lost or gained, the same figure as in the bars.
const tone = x => !x.matters ? 'var(--ref)' : x.loss > 0 ? 'var(--loss)' : 'var(--gain)';
const sectionColors = (sections, colour) => { const out = Array(S.at.length).fill('var(--ref)'); for (const x of sections) for (let i = Math.floor(x.start / S.step); i < out.length && S.at[i] <= x.end; i++) out[i] = colour(x); return out; };
const lossColors = c => sectionColors(c.sections, tone);
const keys = list => `<p class="key">${list.map(([c, t]) => `<span><i style="background:var(--${c})"></i>${t}</span>`).join('')}</p>`;
const lossKey = () => keys([['loss', 'langsamer'], ['gain', 'schneller'], ['ref', 'praktisch gleich']]);
const place = n => n == null ? 'Start und Ziel' : 'Kurve ' + n;
const first = () => S.setupAdvice?.hints.find(h => h.rank === 'first');
const setupTip = () => first() ? `<button class="tip" data-setup><span>Am Setup zuerst ausprobieren</span><b>${esc(first().title)}</b><span>Warum und was noch geht</span></button>` : '';
const bindTip = () => main.querySelectorAll('[data-setup]').forEach(b => b.onclick = () => go('setup'));
const toCorner = (own, n) => { state.lap = own; state.corner = n; show(); };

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

const trackOf = t => (tripList.venue(t) || 'Strecke nicht verfügbar') + (tripList.layout(t) ? ` (${tripList.layout(t)})` : '');
const carOf = t => t.car || 'Auto nicht verfügbar';
const count = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
const day = t => new Date(t.started_at).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
const clock = t => new Date(t.started_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
// ≈ marks a time that was calculated instead of taken from the game.
const runTime = r => r ? (r.official ? '' : '≈ ') + lapTime(r.time) : 'keine Zeit';
const tripPages = { fahrt: 'Runden', rennen: 'Platzierung', setup: 'Setup', fortschritt: 'Fortschritt' };
// Addresses from before 0.15.0 and 0.20.0, when these were pages of their own.
const moved = { analyse: 'fahrt', kurven: 'fahrt', bestenliste: 'strecken' };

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
  return { own, ref, arg: recording, page: views[page] ? page : 'uebersicht', recording: trips.some(t => t.recording === recording) ? recording : opened || trips[0]?.recording };
}
function go(page, recording = opened) {
  const to = '#' + page + (tripPages[page] ? '/' + encodeURIComponent(recording) : '');
  location.hash === to ? show() : location.hash = to;
}

/* One menu on every page. Inside a trip its name stands below, with the way back. */
function head(page, recording) {
  const t = tripPages[page] && trips.find(t => t.recording === recording);
  $('#main-nav').hidden = false; $('#trip-bar').hidden = !t;
  document.querySelectorAll('#main-nav a').forEach(a => a.hash === '#' + page || t && a.hash === '#fahrten' || page === 'strecke' && a.hash === '#strecken' ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (!t) return;
  const event = tripList.event(t), hasPlaces = event ? event.cars !== 1 : opened === recording && S?.sessions?.length;
  $('#trip-bar').innerHTML = `<a class="back" href="#fahrten">‹ Alle Fahrten</a>
    <div class="trip-head"><div><h1>${esc(trackOf(t))}</h1><p class="mute">${esc(carOf(t))} · ${esc(t.sim)} · ${day(t)}, ${clock(t)}${event?.kind ? ' · ' + esc(event.kind) : ''}</p></div>
    <dl>${placeText(event) ? `<div><dt>${event.isFinal ? 'Ergebnis' : 'Zuletzt'}</dt><dd class="big">${esc(placeText(event))}</dd></div>` : ''}<div><dt>Beste Runde</dt><dd class="big">${runTime(tripList.best(t))}</dd></div></dl></div>
    <nav aria-label="Diese Fahrt">${Object.entries(tripPages).filter(([p]) => p !== 'rennen' || hasPlaces || p === page).map(([p, n]) => `<a href="#${p}/${encodeURIComponent(recording)}"${p === page ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav>`;
}

/* Game and search, the same on the list of trips and the tracks. */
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
/* A row that opens something, also with the keyboard. */
const opens = (name, value) => `tabindex="0" data-${name}="${esc(value)}"`;
main.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('tr[tabindex]')) e.target.click(); });
const shortDay = t => { const d = new Date(t.started_at); return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: d.getFullYear() === new Date().getFullYear() ? undefined : '2-digit' }); };
const bindTrips = () => main.querySelectorAll('[data-r]').forEach(b => b.onclick = () => go('fahrt', b.dataset.r));

/* What the pages above a single trip need from it: the outline of the track, the lap of the best sections, the setup advice.
   Kept in the browser, so that a whole trip is read only once for its outline. Calculated anew when the trip was uploaded again or the app was updated. */
const facts = (() => {
  const KEEP = 'facts-1', reading = new Map(); let kept = {};
  try { kept = JSON.parse(localStorage.getItem(KEEP)) || {}; } catch {}
  const mark = t => [cloud.stamp?.(t), t.laps].join('|');
  const entry = t => { const e = kept[t.recording]; return e?.mark === mark(t) ? e : kept[t.recording] = { mark: mark(t) }; };
  const save = () => {
    const known = new Set(trips.map(t => t.recording));
    for (const id in kept) if (!known.has(id)) delete kept[id];
    try { localStorage.setItem(KEEP, JSON.stringify(kept)); } catch {}
  };
  const short = a => a && { summary: a.summary, hint: a.hints.find(h => h.rank === 'first') ?? null };
  const thin = curve => { const step = Math.max(1, Math.floor(curve.east.length / 220)), pick = list => list.filter((_, i) => i % step === 0).map(Math.round); return [pick(curve.east), pick(curve.north)]; };
  // One after the other, so that the page itself stays quick.
  let queue = Promise.resolve();
  const once = (key, work) => { if (!reading.has(key)) { const job = queue = queue.catch(() => {}).then(work); reading.set(key, job); job.finally(() => reading.delete(key)).catch(() => {}); } return reading.get(key); };
  async function whole(t) {
    if (!loaded.has(t.recording)) { const d = await cloud.session(t.recording); if (!d) return null; loaded.set(t.recording, d); }
    return loaded.get(t.recording);
  }
  return {
    whole,
    forget() { kept = {}; try { localStorage.removeItem(KEEP); } catch {} },
    /* [east, north] of the best lap, null if the game does not say where the car is. */
    async outline(t) {
      const e = entry(t);
      if (e.outline === undefined) await once('o' + t.recording, async () => { const d = await whole(t), c = d?.curves[d.references[0]]; e.outline = c?.east ? thin(c) : null; save(); });
      return e.outline;
    },
    async numbers(t) {
      const e = entry(t);
      if (e.advice === undefined) await once('n' + t.recording, async () => { const d = loaded.has(t.recording) ? null : await cloud.facts?.(t.recording), all = d ? null : await whole(t); e.ideal = (d ? d.ideal : all?.idealTime) ?? null; e.advice = short(d ? d.advice : all?.setupAdvice) ?? null; save(); });
      return e;
    },
  };
})();
/* Fills every empty outline on the page, see outlineOf. */
const outlineOf = t => `<span class="outline" data-outline="${esc(t.recording)}"></span>`;
function drawOutlines() {
  main.querySelectorAll('[data-outline]').forEach(async host => {
    try {
      const line = await facts.outline(trips.find(t => t.recording === host.dataset.outline));
      if (!host.isConnected) return;
      if (!line) { if (host.closest('.track')) { host.classList.add('none'); host.textContent = 'Keine Streckenkarte verfügbar'; } else host.remove(); return; }
      const [east, north] = line, x0 = Math.min(...east), y1 = Math.max(...north), w = Math.max(...east) - x0, h = y1 - Math.min(...north), pad = Math.max(w, h) * .06;
      const svg = el('svg', { viewBox: `${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`, 'aria-hidden': 'true' }), d = linePath(east.map(e => e - x0), north.map(n => y1 - n)) + 'Z';
      for (const kind of ['under', 'over']) svg.append(el('path', { d, class: kind, 'vector-effect': 'non-scaling-stroke' }));
      host.replaceChildren(svg);
    } catch (e) { console.warn(e); }
  });
}
/* The track of one trip with the corners in which its best lap left time. */
function lossMap(host, t, d, places) {
  const index = d.references[0], curve = d.curves[index], colors = curve?.east?.map((_, i) => { const m = i * d.step, x = places.find(x => m >= x.start && m <= x.end); return !x ? 'var(--ink)' : x === places[0] ? 'var(--loss)' : 'var(--warm)'; });
  trackMap(host, curve, colors, { name: 'Streckenkarte', step: d.step, corners: d.corners.filter(k => places.some(x => x.number === k.number)), hot: places.map(x => x.number), tone: n => n === places[0].number ? 'var(--loss)' : 'var(--warm)', dim: () => false, onCorner: n => openCorner(t, n) });
}
const openCorner = (t, n) => { wanted = { recording: t.recording, corner: n }; go('fahrt', t.recording); };
const arrow = '<svg class="arrow" viewBox="0 0 18 18" aria-hidden="true"><path d="M6 3l6 6-6 6"></path></svg>';
const trackLink = (name, car) => `#strecke/${encodeURIComponent(name ?? '')}${car ? '/' + encodeURIComponent(car) : ''}`;
const ago = t => { const d = dayName(t); return /^(Heute|Gestern)$/.test(d) ? d.toLowerCase() : 'am ' + shortDay(t); };
const compared = ({ best: b, isRecord, gap }) => !b ? '' : isRecord ? '<i class="dot"></i>deine Bestzeit hier' : gap == null ? 'nicht sauber' : `${num(gap, 3)}\u00a0s über deiner Bestzeit`;
const standing = e => placeText(e) && !e.isFinal ? 'zuletzt ' + placeText(e) : placeText(e);
/* Best times over several trips as a small line, the fastest one marked. */
function smallLine(points) {
  const w = 300, h = 96, times = points.map(p => p.time), top = Math.min(...times), low = Math.max(...times), X = i => 12 + i * (w - 24) / (times.length - 1), y = t => 20 + (low - t) / (low - top || 1) * 56;
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Von ${lapTime(times[0])} auf ${lapTime(top)}"><path d="${times.map((t, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${y(t).toFixed(1)}`).join('')}" fill="none" stroke="var(--track)" stroke-width="4" stroke-linejoin="round"></path>${times.map((t, i) => `<circle cx="${X(i).toFixed(1)}" cy="${y(t).toFixed(1)}" r="${t === top ? 9 : 6}" fill="var(--${t === top ? 'best' : 'ref'})"></circle>`).join('')}</svg>`;
}
/* The newest trip of every car on every track that has enough clean laps to say something about the setup. */
const ENOUGH = 5;
const setupTrips = list => tripList.tracks(list).flatMap(k => k.cars).map(c => ({ car: c, trip: c.trips.filter(t => tripList.laps(t).filter(l => l.clean).length >= ENOUGH).sort((a, b) => new Date(b.started_at) - new Date(a.started_at))[0] })).sort((a, b) => new Date(b.car.last.started_at) - new Date(a.car.last.started_at));

const views = {
  /* The start page: the last trip, the corner with the most time in it, and a door to every area. */
  uebersicht() {
    const rows = tripList.overview(trips), top = rows.find(o => o.best) ?? rows[0], t = top.trip, tracks = tripList.tracks(trips), games = tripList.games(trips).length;
    const records = rows.filter(o => o.isRecord), newest = records[0], gains = tripList.progress(trips), up = gains.find(p => p.gain > 0), recent = trips.slice(0, 12).reverse(), most = Math.max(1, ...recent.map(x => x.laps));
    const door = (href, title, picture, text, more, id = '') => `<a class="door" href="${href}"${id}><span class="big">${title}${arrow}</span><span class="picture">${picture}</span><span><b>${text}</b><span class="mute">${more}</span></span></a>`;
    main.innerHTML = `<div class="home"><section class="panel last"><div><p class="mute">${top === rows[0] ? 'Letzte Fahrt' : 'Letzte Fahrt mit Rundenzeit'}, ${dayName(t).replace(/^(Heute|Gestern)$/, x => x.toLowerCase())} um ${clock(t)}</p><h1>${esc(tripList.venue(t) || 'Strecke nicht verfügbar')}</h1><p class="car">${esc(carOf(t))}</p><p class="mute">${[esc(t.sim), esc([tripList.event(t)?.kind, standing(tripList.event(t))].filter(Boolean).join(', '))].filter(Boolean).join(' · ')}</p>
        <p class="big time">${runTime(top.best)}</p><p class="mute">${compared(top)}</p><a class="act" href="#fahrt/${encodeURIComponent(t.recording)}">Fahrt ansehen${arrow}</a></div><div class="map" id="last-map"></div></section>
      <section class="most" id="most"></section></div>
      <div class="doors">${door('#fahrten', 'Fahrten', `<span class="bars-small">${recent.map(x => `<i style="height:${Math.max(4, x.laps / most * 100)}%"></i>`).join('')}</span>`, `${count(trips.length, 'Fahrt', 'Fahrten')}, ${count(trips.reduce((n, x) => n + x.laps, 0), 'Runde', 'Runden')}`, games > 1 ? `in ${games} Spielen` : esc(t.sim))}
      ${door('#strecken', 'Strecken', `<span class="outlines">${tracks.slice(0, 4).map(k => outlineOf((k.cars.find(c => c.best) ?? k.cars[0]).best?.trip ?? k.last)).join('')}</span>`, `${count(records.length, 'Bestzeit', 'Bestzeiten')} auf ${count(tracks.length, 'Strecke', 'Strecken')}`, newest ? `Zuletzt neu: ${esc(tripList.venue(newest.trip) ?? '')}, ${ago(newest.trip)}` : 'Noch keine Rundenzeit')}
      ${up ? door('#verlauf', 'Fortschritt', smallLine(up.points), `${num(up.gain, 2)}&nbsp;s schneller in ${esc(tripList.venue(up.trip))}`, `${esc(carOf(up.trip))}, seit der ersten Fahrt`) : door('#verlauf', 'Fortschritt', '', 'Noch kein Vergleich', 'Fahr eine Strecke ein zweites Mal mit demselben Auto.')}
      ${door('#setups', 'Setup', '', 'Kein Vorschlag offen', `Ab fünf sauberen Runden mit demselben Setup`, ' id="setup-door"')}</div>`;
    drawOutlines(); tips();
    const here = id => document.getElementById(id);
    (async () => {
      const host = here('most'), say = (title, text) => { host.innerHTML = `<h2>${title}</h2><p>${text}</p>`; };
      try {
        const d = await facts.whole(t);
        if (!host.isConnected) return;
        if (!d || d.references[0] == null) { here('last-map').remove(); return say('Noch keine volle Runde', 'Sobald du eine volle Runde gefahren bist, siehst du hier, was sie dir sagt.'); }
        const index = d.references[0], places = tripList.faster(d, index), x = places[0], own = d.laps.find(l => l.index === index);
        lossMap(here('last-map'), t, d, places.slice(0, 1));
        if (!x) return d.laps.filter(l => l.time != null && l.isClean).length < 2 ? say('Fahr noch eine saubere Runde', 'Ab zwei sauberen Runden siehst du hier, in welcher Kurve am meisten Zeit steckt.') : say('Alles in einer Runde', 'In keiner anderen sauberen Runde dieser Fahrt warst du in einer Kurve spürbar schneller als auf deiner besten.');
        const goal = d.comparisons.find(c => c.lap === index && c.reference === x.lap)?.findings.find(f => f.number === x.number)?.goals[0];
        host.innerHTML = `<p><b>Hier holst du am meisten</b></p><h2>Kurve ${x.number}</h2><p class="big time">${num(x.gain, 2)}&nbsp;s</p><p>So viel schneller warst du hier in Runde ${d.laps.find(l => l.index === x.lap).number} als in deiner besten.</p>${goal ? `<p><b>${esc(goal)}.</b></p>` : d.idealTime != null && own.time - d.idealTime >= .01 ? `<p>Mit allen deinen besten Abschnitten wären ≈&nbsp;${lapTime(d.idealTime)} drin.</p>` : ''}<button>Kurve ${x.number} ansehen${arrow}</button>`;
        host.querySelector('button').onclick = () => openCorner(t, x.number);
      } catch (e) { if (host.isConnected) failed(e); }
    })();
    (async () => {
      // The newest suggestion counts. A few trips back it no longer fits what is being driven.
      for (const { trip } of setupTrips(trips).filter(s => s.trip).slice(0, 5)) {
        const hint = (await facts.numbers(trip)).advice?.hint, host = here('setup-door');
        if (!host) return;
        if (hint) { host.querySelector('.picture').innerHTML = `<b class="try">${esc(hint.title)}</b>`; host.lastElementChild.innerHTML = `<b>Als Nächstes ausprobieren</b><span class="mute">${esc(tripList.venue(trip))}, ${esc(carOf(trip))}</span>`; return; }
      }
    })().catch(e => console.warn(e));
  },

  /* Every trip in one table. */
  fahrten() {
    main.innerHTML = `${filterBar()}<div id="list" class="list"></div>`;
    const columns = [['date', 'Datum', 'l'], ['track', 'Strecke', 'l'], ['car', 'Auto', 'l wide'], ['sim', 'Spiel', 'l wide'], [null, 'Sitzung', 'l wide'], [null, 'Platz', 'wide'], ['laps', 'Runden', 'wide'], ['time', 'Beste Runde', ''], [null, 'zur Bestzeit', 'wide']];
    bindFilter(() => {
      const ids = new Set(chosen().map(t => t.recording)), list = tripList.overview(trips).filter(o => ids.has(o.trip.recording));
      $('#list').innerHTML = list.length ? `<section class="panel"><h2>Alle Fahrten</h2><div class="scroll"><table class="rows trip-list"><thead><tr>${columns.map(([by, name, c]) => `<th class="${c}"${by === order.by ? ` aria-sort="${order.down ? 'descending' : 'ascending'}"` : ''}>${by ? `<button data-by="${by}">${name}${by === order.by ? order.down ? ' ▾' : ' ▴' : ''}</button>` : name}</th>`).join('')}</tr></thead><tbody>${tripList.sort(list, order.by, order.down).map(o => { const t = o.trip, e = tripList.event(t); return `<tr ${opens('r', t.recording)}><td class="l">${shortDay(t)}<span class="mute">, ${clock(t)}</span></td><td class="l"><b>${esc(trackOf(t))}</b><span class="narrow">${esc(carOf(t))}</span></td><td class="l wide">${esc(carOf(t))}</td><td class="l wide">${esc(t.sim)}</td><td class="l wide">${esc(e?.kind || '–')}</td><td class="wide">${placeText(e) ? `${e.position}${e.cars ? `<span class="mute"> von ${e.cars}</span>` : ''}` : '–'}</td><td class="wide">${num(t.laps)}</td><td><b>${o.best ? runTime(o.best) : '–'}</b></td><td class="wide">${!o.best ? '–' : o.isRecord ? '<i class="dot"></i>Bestzeit' : o.gap == null ? 'nicht sauber' : `+${num(o.gap, 3)}`}</td></tr>`; }).join('')}</tbody></table></div><p class="mute small"><i class="dot"></i>schnellste saubere Runde auf dieser Strecke mit diesem Auto. Ein Klick auf eine Überschrift sortiert.</p></section>` : '<p class="lead">Dazu gibt es keine Fahrt.</p>';
      main.querySelectorAll('[data-by]').forEach(b => b.onclick = () => { const by = b.dataset.by; order = { by, down: by === order.by ? !order.down : by === 'date' || by === 'laps' }; show(true); });
      bindTrips();
    });
  },

  /* All tracks as pictures, the one driven last in front. */
  strecken() {
    main.innerHTML = `${filterBar()}<div id="list" class="wall"></div>`;
    bindFilter(() => {
      const tracks = tripList.tracks(chosen());
      $('#list').innerHTML = tracks.map(k => {
        const timed = k.cars.filter(c => c.best), shown = timed.slice(0, 3), isMixed = new Set(k.cars.map(c => tripList.layout(c.last) ?? '')).size > 1;
        return `<a class="track" href="${trackLink(k.name)}"><span class="top"><b class="big">${esc(k.name || 'Strecke nicht verfügbar')}</b><span class="mute">${count(k.trips.length, 'Fahrt', 'Fahrten')}</span></span>${outlineOf((shown[0]?.best.trip) ?? k.last)}
          <span class="times">${shown.map(c => `<span><span><b>${esc(carOf(c.last))}</b> <small>${esc([c.last.sim, isMixed && tripList.layout(c.last)].filter(Boolean).join(', '))}</small></span><b>${runTime(c.best)}</b></span>`).join('')}${timed.length > 3 ? `<span class="mute">und ${count(timed.length - 3, 'weiteres Auto', 'weitere Autos')}</span>` : timed.length ? '' : '<span class="mute">Noch keine Rundenzeit</span>'}</span></a>`;
      }).join('') || '<p class="lead">Dazu gibt es keine Strecke.</p>';
      drawOutlines();
    });
  },

  /* One track: the cars driven there, where the time is, every trip and the fastest laps. */
  strecke() {
    const { arg, own } = route(), k = tripList.tracks(trips).find(k => (k.name ?? '') === arg);
    if (!k) return empty('Auf dieser Strecke bist du noch nicht gefahren', '<a href="#strecken">Alle Strecken ansehen</a>');
    const car = k.cars.find(c => tripList.setting(c.last) === own) ?? k.cars.find(c => c.best) ?? k.cars[0], b = car.best, overview = new Map(tripList.overview(trips).map(o => [o.trip, o])), fast = tripList.fastest(car.trips);
    const pinButton = (r, i) => canPin(r) ? `<button class="pin" data-pin="${i}" aria-pressed="${isPinned(r)}">${isPinned(r) ? 'gewählt' : 'wählen'}</button>` : '';
    const name = c => [c.last.sim, tripList.layout(c.last)].filter(Boolean).join(', ');
    main.innerHTML = `<div class="sheet"><div><a class="back" href="#strecken">‹ Alle Strecken</a><h1>${esc(k.name || 'Strecke nicht verfügbar')}</h1></div>
      <div class="split"><section class="panel col"><div><h2>Hier steckt deine Zeit</h2><p class="mute">${esc(carOf(car.last))}, ${esc(name(car))}</p></div><div class="map" id="track-map"></div><div class="spots" id="spots"></div></section>
      <div class="col"><section class="panel"><h2>Deine Autos hier</h2><div class="cars">${k.cars.map(c => `<a href="${trackLink(arg, tripList.setting(c.last))}"${c === car ? ' aria-current="true"' : ''}><span><b>${esc(carOf(c.last))}</b><span class="mute">${esc(name(c))}</span></span><span><b class="big">${c.best ? runTime(c.best) : '–'}</b><span class="mute" data-ideal="${esc(c.best?.trip.recording ?? '')}"></span></span></a>`).join('')}</div></section>
      <section class="panel try-here"><h2>Am Setup ausprobieren</h2><div id="advice"><p class="mute">Ab fünf sauberen Runden mit demselben Setup steht hier ein Vorschlag.</p></div></section></div></div>
      ${fast.rows.length ? `<section class="panel"><h2>Deine schnellsten Runden</h2><p class="mute">${esc(carOf(car.last))}, ${esc(name(car))}</p><div class="scroll"><table class="rows board"><thead><tr><th></th><th>Zeit</th><th>Abstand</th>${fast.bestSectors.map((_, i) => `<th class="wide">S${i + 1}</th>`).join('')}<th class="day">Datum</th><th class="day">Runde</th><th>Vergleich</th></tr></thead><tbody>${fast.rows.map((r, i) => `<tr ${opens('r', r.trip.recording)}><td>${i + 1}</td><td><b>${runTime(r)}</b>${r.clean ? '' : '<span class="flag" title="nicht sauber">!</span>'}</td><td>${i ? signed(r.gap, 3) : '<i class="dot"></i>Bestzeit'}</td>${fast.bestSectors.map((s, n) => `<td class="wide">${r.sectors[n] == null ? '–' : (r.clean && r.sectors[n] === s ? '<i class="dot"></i>' : '') + num(r.sectors[n], 2)}</td>`).join('')}<td class="day">${shortDay(r.trip)}</td><td class="day">${r.number}</td><td>${pinButton(r, i)}</td></tr>`).join('')}</tbody></table></div>
      <p class="mute small">Mit „wählen“ machst du eine Runde zu deiner Vergleichsrunde. Gegen sie wird jede langsamere Runde mit diesem Auto auf dieser Strecke gehalten. Noch ein Klick hebt die Wahl auf.${cloud.compare ? '' : ' Online geht das mit deinen drei schnellsten Runden.'}${fast.rows.some(r => !r.clean) ? ' <span class="flag">!</span> heißt nicht sauber: Vorfall, neben der Strecke oder ungültig. Solche Runden stehen hinter den sauberen.' : ''}</p></section>` : ''}
      <section class="panel"><h2>Deine Fahrten hier</h2><div class="scroll"><table class="rows"><thead><tr><th class="l">Datum</th><th class="l">Auto</th><th class="wide">Runden</th><th>Beste Runde</th><th class="wide">zur Bestzeit</th></tr></thead><tbody>${k.trips.map(t => { const o = overview.get(t); return `<tr ${opens('r', t.recording)}><td class="l">${shortDay(t)}<span class="mute">, ${clock(t)}</span></td><td class="l"><b>${esc(carOf(t))}</b> <span class="mute">${esc(t.sim)}</span></td><td class="wide">${num(t.laps)}</td><td><b>${o.best ? runTime(o.best) : '–'}</b></td><td class="wide">${!o.best ? '–' : o.isRecord ? '<i class="dot"></i>Bestzeit' : o.gap == null ? 'nicht sauber' : `+${num(o.gap, 3)}`}</td></tr>`; }).join('')}</tbody></table></div></section></div>`;
    bindTrips();
    main.querySelectorAll('[data-pin]').forEach(x => x.onclick = e => { e.stopPropagation(); pin(fast.rows[x.dataset.pin]); show(true); });
    const map = $('#track-map'), spots = $('#spots');
    if (!b) { map.textContent = 'Noch keine Rundenzeit mit diesem Auto.'; } else (async () => {
      try {
        const d = await facts.whole(b.trip);
        if (!map.isConnected) return;
        const places = d ? tripList.faster(d, d.references[0]).slice(0, 4) : [];
        if (d) lossMap(map, b.trip, d, places);
        spots.innerHTML = places.length ? `${places.map(x => `<button data-n="${x.number}"><span class="mute">Kurve ${x.number}</span><b class="big">${num(x.gain, 2)}&nbsp;s</b></button>`).join('')}<p class="mute small">So viel schneller warst du hier in einer anderen sauberen Runde als in deiner besten, ${ago(b.trip)}. Ein Klick zeigt die Kurve.</p>` : '<p class="mute">In keiner anderen sauberen Runde derselben Fahrt warst du in einer Kurve spürbar schneller.</p>';
        spots.querySelectorAll('button').forEach(x => x.onclick = () => openCorner(b.trip, +x.dataset.n));
      } catch (e) { if (map.isConnected) failed(e); }
    })();
    main.querySelectorAll('[data-ideal]').forEach(async host => {
      const c = k.cars.find(c => c.best?.trip.recording === host.dataset.ideal);
      try { const { ideal } = c ? await facts.numbers(c.best.trip) : {}; if (ideal != null && c.best.time - ideal >= .01) host.textContent = `≈ ${num(c.best.time - ideal, 2)}\u00a0s noch drin`; } catch (e) { console.warn(e); }
    });
    const source = setupTrips(car.trips)[0]?.trip;
    if (source) facts.numbers(source).then(({ advice }) => { const host = $('#advice'); if (host && advice) { host.innerHTML = advice.hint ? `<p class="car">${esc(advice.hint.title)}</p><p>${esc(advice.hint.reason)}</p><p><a href="#setup/${encodeURIComponent(source.recording)}">Alle Hinweise zum Setup</a></p>` : `<p class="mute">Aus der letzten Fahrt mit genug Runden ergibt sich kein Vorschlag. <a href="#setup/${encodeURIComponent(source.recording)}">Setup ansehen</a></p>`; } }).catch(e => console.warn(e));
  },

  /* How the best time moved from trip to trip, for every car that was driven twice on a track. */
  verlauf() {
    const list = tripList.progress(trips), once = new Set(trips.map(tripList.setting)).size - list.length;
    if (!list.length) return empty('Noch kein Vergleich', 'Fahr eine Strecke ein zweites Mal mit demselben Auto, dann siehst du hier, wie viel schneller du geworden bist.');
    main.innerHTML = `<div class="sheet"><div><h1>Dein Fortschritt</h1><p class="lead">So hat sich deine Bestzeit seit der ersten Fahrt mit demselben Auto auf derselben Strecke verändert.</p></div>
      <div class="lines">${list.map(p => `<a class="panel line-card" href="#fortschritt/${encodeURIComponent(p.trip.recording)}"><span><b class="big">${esc(trackOf(p.trip))}</b><b>${esc(carOf(p.trip))}</b><span class="mute">${esc(p.trip.sim)}, ${count(p.points.length, 'Fahrt', 'Fahrten')}</span></span><span class="picture">${smallLine(p.points)}</span><span class="gained">${p.gain >= .001 ? `<b class="big">−${num(p.gain, 2)}&nbsp;s</b><span class="mute">${lapTime(p.points[0].time)} auf ${lapTime(p.points[0].time - p.gain)}</span>` : `<b>Noch nicht schneller</b><span class="mute">Bestzeit ${lapTime(p.points[0].time)} aus der ersten Fahrt</span>`}</span>${arrow}</a>`).join('')}</div>
      ${once > 0 ? `<p class="mute">${count(once, 'weitere Kombination', 'weitere Kombinationen')} aus Strecke und Auto ${once === 1 ? 'hat' : 'haben'} bisher weniger als zwei Fahrten mit sauberer Runde.</p>` : ''}</div>`;
  },

  /* The setup suggestion of every car on every track. */
  setups() {
    const list = setupTrips(trips), ready = list.filter(s => s.trip), missing = list.length - ready.length;
    if (!ready.length) return empty('Noch kein Vorschlag', `Fahr mindestens fünf saubere Runden mit demselben Setup, dann steht hier, was du ausprobieren kannst.`);
    main.innerHTML = `<div class="sheet"><div><h1>Setup</h1><p class="lead">Was du als Nächstes ausprobieren kannst. Ändere immer nur eins und fahr danach wieder mindestens fünf saubere Runden.</p></div>
      <div class="lines">${ready.map(({ trip: t }) => `<a class="panel line-card" href="#setup/${encodeURIComponent(t.recording)}"><span><b class="big">${esc(trackOf(t))}</b><b>${esc(carOf(t))}</b><span class="mute">${esc(t.sim)}, ${shortDay(t)}</span></span><span class="hinted" data-hint="${esc(t.recording)}"><span class="mute">Wird geladen …</span></span>${arrow}</a>`).join('')}</div>
      ${missing > 0 ? `<p class="mute">Bei ${count(missing, 'weiteren Kombination', 'weiteren Kombinationen')} aus Strecke und Auto fehlen dafür noch saubere Runden.</p>` : ''}</div>`;
    main.querySelectorAll('[data-hint]').forEach(async host => {
      try { const { advice: a } = await facts.numbers(trips.find(t => t.recording === host.dataset.hint)); host.innerHTML = a?.hint ? `<b>${esc(a.hint.title)}</b><span class="mute">${esc(a.hint.reason)}</span>` : `<span class="mute">${'Aus dieser Fahrt ergibt sich kein Vorschlag.'}</span>`; }
      catch (e) { host.textContent = 'Konnte nicht geladen werden.'; console.warn(e); }
    });
  },

  /* One screen for a whole trip: laps on the left, the track in the middle, what to do on the right. */
  fahrt() {
    if (!S.corners.some(k => k.number != null && k.number === state.corner)) state.corner = null;
    const own = lap(state.lap), against = reference(), c = against == null ? null : compare(state.lap, against), ref = c && lap(against), A = S.curves[state.lap], B = c && S.curves[against];
    const better = tripList.faster(S, state.lap), names = [['ink', `Runde ${own.number}`], ...(ref ? [['ref', `Runde ${ref.number}`]] : [])];
    main.innerHTML = `<div class="trip">
      <section class="panel col laps-col"><h2>Deine Runden</h2><div id="laps"><table class="rows"><thead><tr><th>Runde</th><th>Zeit</th><th>Abstand</th>${S.bestSectors.map((_, i) => `<th class="sector">S${i + 1}</th>`).join('')}</tr></thead><tbody>${full.map(l => `<tr ${opens('lap', l.index)}${l === own ? ' aria-selected="true"' : ''}><td>${l.number}${note(l) ? `<span class="flag" title="${note(l)}">!</span>` : ''}</td><td><b>${l.isOfficial ? '' : '≈ '}${lapTime(l.time)}</b></td><td>${l === best ? '<i class="dot"></i>Bestzeit' : `+${num(l.time - best.time, 3)}`}</td>${S.bestSectors.map((_, i) => `<td class="sector">${l.sectorTimes[i] == null ? '–' : (l.isClean && l.sectorTimes[i] === S.bestSectors[i] ? '<i class="dot" title="bester Sektor"></i>' : '') + num(l.sectorTimes[i], 2)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="mute small">${full.some(note) ? '<span class="flag">!</span> Vorfall, neben der Strecke oder ungültig. ' : ''}Luft ${unit(S.airTemperature, 0, '°C')}, Asphalt ${unit(S.trackTemperature, 0, '°C')}${S.laps.length > full.length ? `. ${count(S.laps.length - full.length, 'unvollständige Runde ist', 'unvollständige Runden sind')} ausgeblendet` : ''}</p></section>
      <section class="panel col map-col"><div class="map" id="map"></div><div class="top">${c ? lossKey() : better.length ? keys([['loss', 'hier warst du schon schneller'], ['ref', 'keine saubere Runde war spürbar schneller']]) : '<span></span>'}${keys(names).replaceAll('<i ', '<i class="ball" ')}</div>
        <div class="play"><button class="main" id="play">Abspielen</button><button id="speed" aria-label="Geschwindigkeit">1×</button><input type="range" id="seek" min="0" max="${S.trackLengthRounded}" step="1" aria-label="Position auf der Strecke"><b class="big gap" id="gap"></b></div></section>
      <section class="panel col answer">${state.corner != null ? cornerSide(c, ref, better) : c ? lapSide(c, own, ref) : bestSide(own, better)}</section>
      <section class="panel charts" id="charts"><div class="top"><h2>${state.corner != null ? `Kurve ${state.corner} im Verlauf` : 'Die ganze Runde im Verlauf'}</h2>${keys(names)}<label class="switch"><input type="checkbox" id="all"${state.all ? ' checked' : ''}>Gas, Bremse, Gang und Lenkung</label></div></section></div>${steady()}`;

    const box = $('#laps'), picked = box.querySelector('[aria-selected]');
    box.scrollTop = state.scroll ?? picked.offsetTop - 80;
    box.onscroll = () => state.scroll = box.scrollTop;
    main.querySelectorAll('[data-lap]').forEach(b => b.onclick = () => { state.lap = +b.dataset.lap; state.why = undefined; show(true); });
    main.querySelectorAll('[data-steady]').forEach(b => b.onclick = () => { const k = S.corners.find(k => k.number === +b.dataset.steady); toCorner(S.cornerLaps[k.times.indexOf(Math.max(...k.times))], k.number); });
    if ($('#steady')) $('#steady').ontoggle = e => state.steady = e.target.open;
    bindTip();
    const toSection = n => { state.corner = n; show(true); };
    main.querySelectorAll('[data-c]').forEach(b => b.onclick = () => toSection(b.dataset.c === '' ? null : +b.dataset.c));
    if ($('#corners')) $('#corners').ontoggle = e => state.bars = e.target.open;
    if ($('#ref')) $('#ref').onchange = e => { state.ref = pickedLap(e.target.value); state.why = undefined; show(true); };
    if ($('#other')) $('#other').ontoggle = e => state.other = e.target.open;
    $('#all').onchange = e => { state.all = e.target.checked; try { localStorage.setItem('all', state.all ? 1 : ''); } catch {} show(true); };
    if (c) cloud.summary?.($('#summary'), pair(against));
    const at = S.at, corner = state.corner == null ? null : S.corners.find(k => k.number === state.corner);
    // Inside a corner only the time won or lost there counts, not what was there before.
    const whole = c && delta(state.lap, against), before = corner && whole ? whole[Math.round(corner.start / S.step)] : 0, behind = whole?.map(v => v - before);
    const view = { at, from: corner ? Math.max(0, corner.start - 60) : 0, to: corner ? Math.min(at.at(-1), corner.end) : at.at(-1), corners: S.corners };
    if (corner && (state.pos < view.from || state.pos > view.to)) state.pos = corner.apex;

    // Hovering must not interrupt the playback, a click does.
    let frame = 0;
    const hover = (m, type) => { if (frame && type === 'pointermove') return; stop(); move(m); };
    const map = trackMap($('#map'), A, c ? lossColors(c) : sectionColors(better, () => 'var(--loss)'), { name: 'Streckenkarte', step: S.step, corners: S.corners, hot: corner ? [corner.number] : (!c ? better.slice(0, 3) : own.time >= ref.time ? c.findings : []).map(x => x.number),
      dim: i => corner ? at[i] < corner.start || at[i] > corner.end : false, onPick: hover, onCorner: toSection, onTrack: m => { const x = S.corners.find(x => m >= x.start && m <= x.end); state.pos = m; if (x?.number != null) toSection(x.number); } });
    const kmh = v => v?.map(x => x == null ? null : x * 3.6), pct = v => v?.map(x => x == null ? null : x * 100), deg = v => v?.map(x => x == null ? null : x * 180 / Math.PI);
    const inView = list => list.filter(Boolean).flatMap(l => l.filter((v, i) => v != null && at[i] >= view.from && at[i] <= view.to));
    const scale = (vals, step) => { const a = Math.floor(Math.min(...vals) / step) * step, b = Math.max(a + step, Math.ceil(Math.max(...vals) / step) * step), t = []; for (let v = a; v <= b + 1e-9; v += step) t.push(+v.toFixed(3)); return { min: a, max: b, ticks: t }; };
    const nice = (vals, n) => { const r = (Math.max(...vals) - Math.min(...vals)) || 1; return scale(vals, [.05, .1, .2, .5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => r / s <= n) || 1000); };
    // Wide screens have the charts beside the map, with the full height for them.
    const big = innerWidth >= 2400 ? state.all ? 1.35 : 2 : 1, ink = 'var(--ink)', grey = 'var(--ref)';
    const sp = [kmh(A.speed), kmh(B?.speed)], st = [deg(A.steering), deg(B?.steering)], th = [pct(A.throttle), pct(B?.throttle)], br = [pct(A.brake), pct(B?.brake)];
    const beside = v => ref ? `, Runde ${ref.number}: ${v()}` : '';
    const specs = [
      c && { name: corner ? 'Abstand seit Beginn der Kurve' : 'Abstand in Sekunden', h: 110, ...nice([0, ...inView([behind])], 4), fmt: v => num(v, Math.abs(v % .1) > .001 && Math.abs(v % .1) < .099 ? 2 : 1), area: behind, series: [{ y: behind, color: ink }], read: i => signed(behind[i], 2) + ' s' },
      { name: 'Tempo', h: 190, ...nice(inView(sp), 4), fmt: v => num(v), series: [{ y: sp[1], color: grey }, { y: sp[0], color: ink, width: 2.5 }], read: i => `${unit(sp[0][i], 0, 'km/h')}${beside(() => num(sp[1][i]))}` },
      { extra: 1, name: 'Gas', h: 80, min: 0, max: 100, ticks: [0, 50, 100], fmt: v => num(v), series: [{ y: th[1], color: grey }, { y: th[0], color: 'var(--gas)' }], read: i => `${unit(th[0]?.[i], 0, '%')}${beside(() => num(th[1]?.[i]))}` },
      { extra: 1, name: 'Bremse', h: 80, min: 0, max: 100, ticks: [0, 50, 100], fmt: v => num(v), series: [{ y: br[1], color: grey }, { y: br[0], color: 'var(--brake)' }], read: i => `${unit(br[0]?.[i], 0, '%')}${beside(() => num(br[1]?.[i]))}` },
      { extra: 1, name: 'Gang', h: 70, min: 0, max: Math.max(6, ...A.gear), ticks: [0, 3, 6], fmt: v => num(v), series: [{ y: B?.gear, color: grey, step: 1 }, { y: A.gear, color: ink, step: 1 }], read: i => `${A.gear[i] ?? 'n. v.'}${beside(() => B.gear[i] ?? 'n. v.')}` },
      { extra: 1, name: 'Lenkung', h: 90, ...nice([0, ...inView(st)], 3), fmt: v => num(v), axis: true, series: [{ y: st[1], color: grey }, { y: st[0], color: ink }], read: i => `${unit(st[0][i], 0, '°')}${beside(() => num(st[1][i]))}` },
    ].filter(q => q && (state.all || !q.extra)).map((s, i, list) => {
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
      map.move(f, B && placeAt(B, timeAt(A, f)));
      for (const s of specs) { s.chart.move(m); s.out.textContent = s.read(i); }
      $('#seek').value = m; $('#gap').textContent = c ? 'Abstand ' + signed(behind[i], 2) + ' s' : lapTime(timeAt(A, f));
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
      <p class="mute small"><i class="dot"></i>schnellste Runde · Abstand ${e.isRace ? 'zum Ersten in Sekunden' : 'zur schnellsten Runde in Sekunden'}</p></section>` : `<p class="mute">${S.sim.startsWith('Assetto Corsa') ? `Die Gegner fehlen hier. ${esc(S.sim)} verrät auf dem bisherigen Weg nur deinen eigenen Platz.` : 'Die Gegner fehlen hier. Diese Fahrt wurde mit einer älteren Version aufgezeichnet, die nur deinen eigenen Platz festhielt.'}</p>`}`}`;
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
    const beside = !V.setup.difference ? '' : `<section class="panel"><h2>${esc(V.setup.difference)}</h2>${changed.length ? `<div class="scroll"><table class="changes"><thead><tr><th></th><th>Runde ${esc(lap(state.lap).number)}</th><th>Runde ${esc(lap(setupRef()).number)}</th></tr></thead><tbody>${changed.map(r => `<tr><td>${esc(r.name)}<span>${esc(r.place)}</span></td><td><b>${esc(r.value)}</b></td><td>${esc(r.reference)}</td></tr>`).join('')}</tbody></table></div>` : ''}</section>`;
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
    const fastest = Math.min(...mine.map(t => t.best_time)), gain = mine[0].best_time - fastest;
    main.innerHTML = `<div><h2 class="title">${mine.length < 2 ? 'Deine erste Fahrt hier ist der Startpunkt' : gain >= .001 ? `${num(gain, 3)}&nbsp;s schneller als bei deiner ersten Fahrt` : 'Deine erste Fahrt hier ist noch die schnellste'}</h2><p class="lead">Alle deine Fahrten mit diesem Auto auf dieser Strecke.</p></div>
      <div class="grid two"><section class="panel"><h2>Bestzeit je Fahrt</h2><div class="chart" id="prog"></div></section>
      <section class="panel"><h2>Deine Fahrten</h2><table class="rows"><thead><tr><th>Datum</th><th>Runden</th><th>Beste Runde</th><th>Abstand</th></tr></thead><tbody>${[...mine].reverse().map(t => `<tr ${opens('r', t.recording)}${t === now ? ' aria-selected="true"' : ''}><td>${day(t)}</td><td>${num(t.laps)}</td><td><b>${lapTime(t.best_time)}</b></td><td>${t.best_time === fastest ? '<i class="dot"></i>Bestzeit' : `+${num(t.best_time - fastest, 3)}`}</td></tr>`).join('')}</tbody></table></section></div>`;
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

/* The places a comparison is about: where the lap lost most or, for a lap that is the faster one, where it won most. */
const strongest = (c, own, ref) => own.time >= ref.time ? c.findings : c.sections.filter(x => x.number != null && x.matters && x.loss < 0).sort((a, b) => a.loss - b.loss).slice(0, 3);
/* The places that matter, one row each: corner, seconds, what to do. */
const placeTable = (seconds, rows, kind = '') => `<table class="rows places ${kind}"><thead><tr><th>Kurve</th><th>${seconds}</th>${rows.some(r => r[2]) ? '<th class="l">Was du ändern kannst</th>' : ''}</tr></thead><tbody>${rows.map(([number, time, text]) => `<tr${number == null ? '' : ' ' + opens('c', number)}><td>${number ?? 'Start/Ziel'}</td><td><b>${num(time, 2)}&nbsp;s</b></td>${rows.some(r => r[2]) ? `<td class="l">${esc(text)}</td>` : ''}</tr>`).join('')}</tbody></table>`;
/* The best lap is not measured against a slower one. It shows where another lap of this trip was already faster. */
function bestSide(own, better) {
  const gain = own === best && S.idealTime != null ? own.time - S.idealTime : 0, goal = x => compare(own.index, x.lap)?.findings.find(f => f.number === x.number)?.goals[0];
  return `<div><h2 class="title">${own === best ? 'Deine Bestzeit' : `Runde ${own.number}`}</h2><p class="lead">Runde ${own.number}, ${lapTime(own.time)}.${gain >= .01 ? ` Mit deinen besten Abschnitten aus allen sauberen Runden wären <b>≈&nbsp;${lapTime(S.idealTime)}</b> drin.` : ''}</p></div>
    ${state.why ? `<p class="bad">${esc(state.why)}</p>` : ''}
    ${better.length ? `<h3>Hier warst du schon schneller</h3>${placeTable('Gewinn', better.slice(0, 3).map(x => [x.number, x.gain, `${goal(x) ? goal(x) + '. ' : ''}Schneller in Runde ${lap(x.lap).number}.`]))}`
      : full.length < 2 ? '<p>Fahr eine zweite volle Runde, dann siehst du hier, in welchen Kurven noch Zeit steckt.</p>' : '<p>In keiner anderen sauberen Runde warst du in einer Kurve spürbar schneller.</p>'}
    ${setupTip()}${otherLap()}`;
}
/* Any other lap: what is missing to the best time, and where. */
function lapSide(c, own, ref) {
  const gap = own.time - ref.time, slower = gap >= 0, biggest = Math.max(...c.sections.map(x => Math.abs(x.loss))) || 1, places = strongest(c, own, ref);
  return `<div><h2 class="title">Runde ${own.number}</h2><p class="lead"><b>${num(Math.abs(gap), 3)}&nbsp;s ${slower ? 'langsamer' : 'schneller'}</b> als ${refName(ref)}${ref === best ? ` aus Runde ${ref.number}` : ''}.</p></div>
    ${state.why ? `<p class="bad">${esc(state.why)}</p>` : ''}
    ${places.length ? `<h3>${slower ? 'Hier hast du die Zeit verloren' : 'Hier warst du schneller'}</h3>${slower ? placeTable('Verlust', places.map(x => [x.number, x.loss, x.goals[0] || 'Keine klare Ursache'])) : placeTable('Vorsprung', places.map(x => [x.number, -x.loss, '']), 'won')}` : '<p>Der Unterschied verteilt sich, keine Kurve sticht heraus.</p>'}
    <details id="corners"${state.bars ? ' open' : ''}><summary>Alle Kurven</summary><div class="bars">${c.sections.map(x => { const w = Math.abs(x.loss) / biggest * 50; return `<button data-c="${x.number ?? ''}"${x.number == null ? ' disabled' : ''}><span>${place(x.number)}</span><span class="rail"><i style="background:${tone(x)};width:${w}%;${x.loss > 0 ? 'left:50%' : `right:50%`}"></i></span><b>${signed(+x.loss.toFixed(2), 2)}</b></button>`; }).join('')}</div>
    <p class="mute small">Sekunden je Abschnitt. Rechts der Mitte war Runde ${esc(own.number)} langsamer, links schneller.</p></details>
    ${lapFigures(own, ref)}${otherLap()}${slower && c.findings.length ? '<div id="summary" class="stack"></div>' : ''}`;
}
/* One corner, in the same place. The best lap is held against the lap that was fastest here. */
function cornerSide(c, ref, better) {
  const list = S.corners.map(k => k.number).filter(n => n != null), step = d => list[(list.indexOf(state.corner) + d + list.length) % list.length];
  const here = c?.sections.find(x => x.number === state.corner), found = c?.findings.find(f => f.number === state.corner), known = better.find(x => x.number === state.corner), isKnown = known && ref?.index === known.lap && state.ref == null, name = ref && (ref === best ? 'in deiner Bestzeit' : `in Runde ${esc(ref.number)}`);
  return `<div class="pager"><button data-c="">‹ Ganze Runde</button><button data-c="${step(-1)}" aria-label="Vorige Kurve">‹</button><button data-c="${step(1)}" aria-label="Nächste Kurve">›</button></div>
    <div><h2 class="title">Kurve ${state.corner}</h2><p class="lead">${isKnown ? `<b>${num(known.gain, 2)}&nbsp;s langsamer</b> als ${name}.` : here ? here.matters ? `<b>${num(Math.abs(here.loss), 2)}&nbsp;s ${here.loss > 0 ? 'langsamer' : 'schneller'}</b> als ${name}.` : `Praktisch gleich schnell wie ${name}.`
      : known ? `In Runde ${lap(known.lap).number} warst du hier <b>${num(known.gain, 2)}&nbsp;s schneller</b>.` : full.length < 2 ? 'Zum Vergleichen fehlt noch eine zweite volle Runde.' : 'Hier warst du in keiner anderen sauberen Runde spürbar schneller.'}</p></div>
    ${found?.goals.length ? `<p class="goal"><b>Probier das:</b> ${esc(found.goals.join(', '))}.</p>` : ''}${found?.problem ? `<p>${esc(found.problem)}</p>` : ''}${found?.check ? `<p class="mute">${esc(found.check)}</p>` : ''}${here ? cornerFacts(here) : ''}`;
}
const refName = l => l === best ? 'deine Bestzeit' : l.index === pinned() ? `deine Vergleichsrunde, Runde ${esc(l.number)}` : `Runde ${esc(l.number)}`;
const otherLap = () => { const list = refOptions(state.ref); return list ? `<details id="other"${state.other || state.ref != null ? ' open' : ''}><summary>Mit einer anderen Runde vergleichen</summary><select id="ref" aria-label="Vergleichsrunde"><option value="">Von selbst: ${state.lap === best.index ? 'nur deine Bestzeit' : 'deine Bestzeit'}</option>${list}</select></details>` : ''; };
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
function tips() {
  const tip = $('#tip');
  main.querySelectorAll('[data-t]').forEach(e => {
    e.onpointerenter = () => { const r = e.getBoundingClientRect(); tip.textContent = e.dataset.t; tip.hidden = false; tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left - tip.offsetWidth / 2)) + 'px'; tip.style.top = r.top - tip.offsetHeight - 10 + 'px'; };
    e.onpointerleave = () => tip.hidden = true;
  });
}
const empty = (title, text) => { main.innerHTML = `<section><h2 class="title">${title}</h2><p class="lead">${text}</p></section>`; };
// The app can compare any two laps with the same car on the same track. Online there are only the pairs that were uploaded.
const canCompare = (own, ref) => ref != null && ref !== own && !!lap(ref) && !state.failed.has(own + '/' + ref) && !!(cloud.compare || compare(own, ref));
/* The lap to hold the open one against: the one picked by hand, else the target, which is the pinned lap or the best time.
   Nothing beats the best lap as a whole, so there only a corner has a counterpart: the lap that was fastest in it. */
function reference() {
  const own = lap(state.lap), pin = pinned(), can = i => canCompare(state.lap, i);
  if (can(state.ref)) return state.ref;
  if (can(pin) && lap(pin).time < own.time) return pin;
  if (own !== best) return can(best.index) ? best.index : undefined;
  const there = state.corner == null ? null : tripList.faster(S, state.lap).find(x => x.number === state.corner)?.lap;
  return can(there) ? there : undefined;
}
const setupRef = () => state.ref != null && state.ref !== state.lap ? state.ref : state.lap !== best.index ? best.index : S.references.find(i => i !== state.lap);
const pickedLap = value => value === '' ? undefined : S.others.some(l => l.index === value) ? value : +value;
const pair = ref => { const o = lap(ref); return [opened, state.lap, o?.recording ?? opened, o?.source ?? ref]; };
const lapOption = (l, sel, text) => `<option value="${esc(l.index)}"${l.index === sel ? ' selected' : ''}>${text}</option>`;
const lapName = l => `Runde ${l.number} · ${lapTime(l.time)}${note(l) ? ' · ' + note(l) : ''}`;
function refOptions(chosen) {
  const name = l => l === best ? `deine Bestzeit · ${lapName(l)}` : lapName(l), options = (list, name) => list.filter(l => canCompare(state.lap, l.index)).map(l => lapOption(l, chosen, name(l))).join('');
  const refs = options(full, name), others = options(S.others, lapName);
  return others ? `<optgroup label="Diese Fahrt">${refs}</optgroup><optgroup label="Andere Fahrten mit diesem Auto">${others}</optgroup>` : refs;
}
const pickBar = () => `<section class="bar"><label>Setup von<select id="lap">${full.map(l => lapOption(l, state.lap, lapName(l))).join('')}</select></label><label>vergleichen mit<select id="ref">${refOptions(setupRef())}</select></label></section>`;
function bindPick() {
  $('#lap').onchange = e => { state.lap = +e.target.value; show(true); };
  $('#ref').onchange = e => { state.ref = pickedLap(e.target.value); show(true); };
}
function lapFigures(own, ref) {
  const rows = [['Höchsttempo', l => unit(l.topSpeed == null ? null : l.topSpeed * 3.6, 0, 'km/h')], ['Mindesttempo', l => unit(l.minimumSpeed == null ? null : l.minimumSpeed * 3.6, 0, 'km/h')], ['Vollgas', l => unit(l.fullThrottleShare == null ? null : l.fullThrottleShare * 100, 0, '%')],
    ['Auf der Bremse', l => unit(l.brakingShare == null ? null : l.brakingShare * 100, 0, '%')], ['Verbrauch', l => l.fuelMassUsed != null ? unit(l.fuelMassUsed, 2, 'kg') : unit(l.fuelUsed, 2, 'l')], ['Vorfallpunkte', l => num(l.incidents)]];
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
  if (!cloud.compare || !full.length) return;
  if (page === 'setup') { const ref = setupRef(); if (ref == null) return; const r = await cloud.setup(...pair(ref)); let place = ''; r?.setup.rows.forEach(x => x.place = place = x.group ?? place); state.setup = r; return; }
  const own = state.lap, ref = reference();
  if (page !== 'fahrt' || ref == null || compare(own, ref)) return;
  const r = await cloud.compare(...pair(ref));
  // Without this lap the page falls back to the next one that makes sense.
  if (!r) { state.failed.add(own + '/' + ref); state.ref = undefined; state.why = 'Diese beiden Runden lassen sich nicht vergleichen.'; return prepare(page); }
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
      if (wanted?.recording === recording && page === 'fahrt' && best) { state.lap = best.index; state.ref = undefined; state.corner = wanted.corner; }
      wanted = null;
      if (page === 'fahrt' && ref) {
        const known = i => S.others.find(l => l.index === i)?.index ?? full.find(l => l.index === +i)?.index;
        state.lap = known(own) ?? state.lap; state.ref = known(ref) ?? state.ref; state.corner = null;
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
  state = { lap: best?.index, ref: undefined, corner: null, pos: 0, rate: 1, all: false, failed: new Set() };
  try { state.all = !!localStorage.getItem('all'); } catch {}
}

function login(message) {
  stop(); latest++; S = null; opened = undefined; filter = { text: '' }; loaded.clear(); facts.forget(); trips = []; $('#tools').replaceChildren(); $('#main-nav').hidden = $('#trip-bar').hidden = true;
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
