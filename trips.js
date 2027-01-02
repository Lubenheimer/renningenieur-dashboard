// Overview, tracks, records and progress, from the trips and their laps. No drawing here, so that it can be tested: node --test web/*.test.js
const tripList = (() => {
  const place = t => [t.sim, t.track, t.track_configuration].join('\n');
  const setting = t => place(t) + '\n' + t.car;
  // Clean laps first, then the fastest. A lap with an incident only counts while there is no clean one.
  const byRank = (a, b) => b.clean - a.clean || a.time - b.time;
  const laps = trip => (trip.lap_list || []).filter(l => l.time != null).map(l => ({ trip, time: l.time, clean: !!l.isClean, official: !!l.isOfficial, number: l.number, index: l.index, sectors: l.sectorTimes || [] }));
  const best = trip => laps(trip).sort(byRank)[0] ?? null;
  const groups = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); } return [...m.values()]; };

  /* One name for a track that every game calls differently. Only for showing and grouping: times of different games are never ranked against each other. */
  const VENUES = [[/imola|enzo e dino/, 'Imola'], [/monza/, 'Monza'], [/sebring/, 'Sebring'], [/daytona/, 'Daytona'], [/oschersleben/, 'Oschersleben'], [/spa\b|francorchamps/, 'Spa-Francorchamps'], [/n[uü]rburgring|nordschleife/, 'Nürburgring'],
    [/le ?mans|sarthe/, 'Le Mans'], [/silverstone/, 'Silverstone'], [/interlagos|carlos pace/, 'Interlagos'], [/bahrain|sakhir/, 'Bahrain'], [/fuji/, 'Fuji'], [/portim|algarve/, 'Portimão'], [/circuit of the americas|cota\b|austin/, 'Austin'],
    [/lusail|losail|qatar/, 'Lusail'], [/paul ricard/, 'Paul Ricard'], [/barcelona|catalunya/, 'Barcelona'], [/zandvoort/, 'Zandvoort'], [/hungaroring/, 'Hungaroring'], [/red ?bull ?ring|spielberg/, 'Spielberg'], [/suzuka/, 'Suzuka'], [/laguna seca/, 'Laguna Seca'],
    [/watkins glen/, 'Watkins Glen'], [/road america/, 'Road America'], [/road atlanta/, 'Road Atlanta'], [/bathurst|mount panorama/, 'Bathurst'], [/hockenheim/, 'Hockenheim'], [/brands hatch/, 'Brands Hatch'], [/donington/, 'Donington'],
    [/misano/, 'Misano'], [/mugello/, 'Mugello'], [/montr[eé]al|gilles.villeneuve/, 'Montreal'], [/long beach/, 'Long Beach']];
  const tidy = s => s?.replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || null;
  const venue = t => VENUES.find(([known]) => known.test((t.track ?? '').toLowerCase().replace(/_/g, ' ')))?.[1] ?? tidy(t.track);
  /* The layout without the name of the track in it: "Monza_2020" on Monza is "2020". */
  const layout = t => { const name = venue(t), text = tidy(t.track_configuration); return !text || !name ? text : tidy(text.toLowerCase().startsWith(name.toLowerCase()) ? text.slice(name.length) : text); };

  // As many as the app compares every lap with, see DashboardExport.cs.
  const RECORDS = 3;
  // Seconds in one section, less is not worth a hint.
  const NOTICEABLE = .02;

  return {
    setting, laps, best, venue, layout,
    /* The fastest laps with this car on this track. Only these can be compared with online. */
    records: (trips, trip) => trip.track && trip.car ? trips.filter(t => setting(t) === setting(trip)).flatMap(laps).sort(byRank).slice(0, RECORDS) : [],
    /* The trips whose game, track, car or kind of session hold every word, in any order. */
    search(trips, text) {
      const words = text.toLowerCase().split(/\s+/).filter(Boolean);
      return trips.filter(t => { const all = [t.sim, t.track, venue(t), t.track_configuration, t.car, ...(t.lap_list || []).map(l => l.event?.kind)].join(' ').toLowerCase(); return words.every(w => all.includes(w)); });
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
      const value = { date: o => new Date(o.trip.started_at).getTime(), track: o => venue(o.trip) ?? '', car: o => o.trip.car ?? '', sim: o => o.trip.sim, laps: o => o.trip.laps, time: o => o.best?.time ?? null }[by];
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
    /* Every track with its cars, both by the latest drive. A car in another game or on another layout is an entry of its own. */
    tracks(trips) {
      const late = (a, b) => new Date(b.last.started_at) - new Date(a.last.started_at);
      const newest = g => g.reduce((a, t) => new Date(t.started_at) > new Date(a.started_at) ? t : a);
      return groups(trips, venue).map(g => ({
        name: venue(g[0]), trips: g, laps: g.reduce((n, t) => n + t.laps, 0), last: newest(g),
        cars: groups(g, setting).map(c => ({ trips: c, last: newest(c), best: c.map(best).filter(Boolean).sort(byRank)[0] ?? null })).sort(late),
      })).sort(late);
    },
    /* The fastest laps of trips with the same car on the same track. */
    fastest(trips, count = 10) {
      const all = trips.flatMap(laps).sort(byRank), clean = all.filter(l => l.clean), sectors = Math.max(0, ...clean.map(l => l.sectors.length));
      return { rows: all.slice(0, count).map(e => ({ ...e, gap: e.time - all[0].time })), bestSectors: Array.from({ length: sectors }, (_, i) => Math.min(...clean.filter(l => l.sectors.length === sectors).map(l => l.sectors[i]))) };
    },
    /* Best time of each trip with the same car on the same track, in the order they were driven. Only clean laps, and only where there are two trips to compare.
       The gain is what the fastest trip is ahead of the first one. The latest improvement comes first. */
    progress(trips) {
      return groups(trips.filter(t => t.track && t.car), setting).map(g => {
        const points = g.map(best).filter(b => b?.clean).sort((a, b) => new Date(a.trip.started_at) - new Date(b.trip.started_at));
        return points.length < 2 ? null : { trip: points.at(-1).trip, points, gain: points[0].time - Math.min(...points.map(p => p.time)) };
      }).filter(Boolean).sort((a, b) => (b.gain > 0) - (a.gain > 0) || new Date(b.trip.started_at) - new Date(a.trip.started_at));
    },
  };
})();
if (typeof module !== 'undefined') module.exports = tripList;
