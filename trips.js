// Overview and personal leaderboard, from the trips and their laps. No drawing here, so that it can be tested: node --test web/*.test.js
const tripList = (() => {
  const place = t => [t.sim, t.track, t.track_configuration].join('\n');
  const setting = t => place(t) + '\n' + t.car;
  // Clean laps first, then the fastest. A lap with an incident only counts while there is no clean one.
  const byRank = (a, b) => b.clean - a.clean || a.time - b.time;
  const laps = trip => (trip.lap_list || []).filter(l => l.time != null).map(l => ({ trip, time: l.time, clean: !!l.isClean, official: !!l.isOfficial, number: l.number, index: l.index, sectors: l.sectorTimes || [] }));
  const best = trip => laps(trip).sort(byRank)[0] ?? null;
  const groups = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return [...m.values()]; };
  const withGap = entries => entries.map(e => ({ ...e, gap: e.time - entries[0].time }));

  // As many as the app compares every lap with, see DashboardExport.cs.
  const RECORDS = 3;
  // Seconds in one section, less is not worth a hint.
  const NOTICEABLE = .02;

  return {
    place, setting, laps, best,
    /* The fastest laps with this car on this track. Only these can be compared with online. */
    records: (trips, trip) => trip.track && trip.car ? trips.filter(t => setting(t) === setting(trip)).flatMap(laps).sort(byRank).slice(0, RECORDS) : [],
    /* The trips whose game, track, car or kind of session hold every word, in any order. */
    search(trips, text) {
      const words = text.toLowerCase().split(/\s+/).filter(Boolean);
      return trips.filter(t => { const all = [t.sim, t.track, t.track_configuration, t.car, ...(t.lap_list || []).map(l => l.event?.kind)].join(' ').toLowerCase(); return words.every(w => all.includes(w)); });
    },
    /* The session of a trip that counts most: the last race, otherwise the last session. Null for trips from older recordings. */
    event(trip) {
      const all = (trip.lap_list || []).map(l => l.event).filter(Boolean);
      return all.findLast(e => e.isRace) ?? all.at(-1) ?? null;
    },
    /* The whole field in the order it is shown. In a race by place, otherwise the distance to the fastest lap is what counts. */
    field(session) {
      const fastest = Math.min(...session.field.filter(c => c.bestLap != null).map(c => c.bestLap));
      return session.field.map(c => ({ ...c, isFastest: c.bestLap === fastest, behind: session.event.isRace ? c.gap : c.bestLap == null ? null : c.bestLap - fastest }));
    },
    /* Each trip with its best lap and the distance to the record on the same track in the same car. */
    overview(trips) {
      const record = new Map(groups(trips, setting).map(g => [setting(g[0]), g.map(best).filter(Boolean).sort(byRank)[0]]));
      return trips.map(trip => { const own = best(trip), r = record.get(setting(trip)); return { trip, best: own, isRecord: !!own && own.trip === r.trip, gap: own && own.clean === r.clean ? own.time - r.time : null }; });
    },
    /* Entries of the overview in the order of one column. Trips without a lap time stay at the end. */
    sort(entries, by, down) {
      const value = { date: o => new Date(o.trip.started_at).getTime(), track: o => o.trip.track ?? '', car: o => o.trip.car ?? '', sim: o => o.trip.sim, laps: o => o.trip.laps, time: o => o.best?.time ?? null }[by];
      return [...entries].sort((x, y) => { const a = value(x), b = value(y); return a === null || b === null ? (a === null) - (b === null) : (typeof a === 'string' ? a.localeCompare(b, 'de') : a - b) * (down ? -1 : 1); });
    },
    /* The corners in which another clean lap of the same trip was faster than this one, the largest gain first. */
    faster(session, index) {
      const at = session.cornerLaps.indexOf(index), clean = session.cornerLaps.map(i => session.laps.some(l => l.index === i && l.isClean));
      if (at < 0) return [];
      return session.corners.map(({ number, start, end, times }) => {
        const quickest = times.reduce((q, t, i) => clean[i] && t < times[q] ? i : q, at);
        return { number, start, end, lap: session.cornerLaps[quickest], gain: times[at] - times[quickest] };
      }).filter(x => x.number != null && x.gain >= NOTICEABLE).sort((a, b) => b.gain - a.gain);
    },
    games: trips => groups(trips, t => t.sim).map(g => ({ sim: g[0].sim, trips: g.length, laps: g.reduce((n, t) => n + t.laps, 0), tracks: groups(g, place).length, cars: groups(g.filter(t => t.car), t => t.car).length, last: g.reduce((a, t) => new Date(t.started_at) > new Date(a) ? t.started_at : a, g[0].started_at) })),
    /* One board per track. Laps of different games never meet, their tracks are not the same. */
    boards(trips, everyLap, count = 10) {
      return groups(trips, place).map(g => {
        const all = g.flatMap(laps).sort(byRank), clean = all.filter(l => l.clean);
        const sectors = Math.max(0, ...clean.map(l => l.sectors.length));
        return {
          trip: g[0], trips: g.length, laps: g.reduce((n, t) => n + t.laps, 0),
          cars: groups(all, l => l.trip.car).length,
          rows: withGap(everyLap ? all.slice(0, count) : groups(all, l => l.trip.car).map(c => ({ ...c[0], laps: c.length })).sort(byRank)),
          bestSectors: Array.from({ length: sectors }, (_, i) => Math.min(...clean.filter(l => l.sectors.length === sectors).map(l => l.sectors[i]))),
        };
      }).filter(b => b.rows.length);
    },
  };
})();
if (typeof module !== 'undefined') module.exports = tripList;
