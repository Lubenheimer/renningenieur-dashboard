// Sign-in and data from Supabase. The key in config.js is public by design: the rules in cloud/schema.sql decide who reads what.
const cloud = (() => {
  const KEEP = 'renningenieur-login';
  let login = null;
  try { login = JSON.parse(localStorage.getItem(KEEP)); } catch {}
  const keep = v => { login = v; try { v ? localStorage.setItem(KEEP, JSON.stringify(v)) : localStorage.removeItem(KEEP); } catch {} };
  class SignedOut extends Error {}
  class Asleep extends Error {}
  const send = async (path, options) => {
    let r;
    try { r = await fetch(CLOUD.address + path, { ...options, headers: { apikey: CLOUD.key, 'Content-Type': 'application/json', ...options.headers } }); } catch { throw new Asleep(); }
    if (r.status >= 500) throw new Asleep();
    return r;
  };
  const token = async (kind, body) => {
    const r = await send('/auth/v1/token?grant_type=' + kind, { method: 'POST', body: JSON.stringify(body) });
    if (r.status === 429) throw new Error('Zu viele Versuche. Warte ein paar Minuten.');
    if (!r.ok) { if (kind === 'refresh_token') { keep(null); throw new SignedOut(); } throw new Error('E-Mail oder Passwort stimmt nicht.'); }
    const t = await r.json();
    keep({ access: t.access_token, refresh: t.refresh_token, until: Date.now() + t.expires_in * 1000 });
  };
  let renewing = null;
  const call = async (path, options = {}) => {
    if (!login) throw new SignedOut();
    // A refresh token works once, so parallel calls must share the renewal.
    if (login.until < Date.now() + 60000) await (renewing ??= token('refresh_token', { refresh_token: login.refresh }).finally(() => renewing = null));
    const r = await send(path, { ...options, headers: { Authorization: 'Bearer ' + login.access } });
    if (r.status === 401) { keep(null); throw new SignedOut(); }
    if (!r.ok) throw new Error(r.status === 403 ? 'Dieses Konto darf das nicht.' : 'Das hat nicht geklappt.');
    return r.json();
  };
  return {
    SignedOut, Asleep,
    get isSignedIn() { return !!login; },
    signIn: (email, password) => token('password', { email, password }),
    async signOut() { const old = login; keep(null); if (old) await send('/auth/v1/logout?scope=local', { method: 'POST', headers: { Authorization: 'Bearer ' + old.access } }).catch(() => {}); },
    list: () => call('/rest/v1/sessions?select=recording,started_at,sim,track,track_configuration,car,best_time,laps,uploaded_at,lap_list&order=started_at.desc&limit=1000'),
    session: async id => (await call('/rest/v1/sessions?select=data&recording=eq.' + encodeURIComponent(id)))[0]?.data,
    // The few figures the start page and the tracks need, without the curves.
    facts: async id => (await call('/rest/v1/sessions?select=ideal:data->idealTime,advice:data->setupAdvice&recording=eq.' + encodeURIComponent(id)))[0],
    stamp: trip => trip.uploaded_at,
    connectApp: async () => [CLOUD.address, CLOUD.key, await call('/rest/v1/rpc/connect_app', { method: 'POST', body: '{}' })].join('|'),
  };
})();
