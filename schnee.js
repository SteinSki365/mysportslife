// Schnee- und Wetterlogik für mysportslife. Wird von der App UND von den Mitteilungen (push.mjs) benutzt.
// Neuschnee wie in der Neuschnee-App: Median aus drei Modellen, Schneeanteil nach Temperatur, Abgleich mit Messstationen.
const TZ = 'Europe/Berlin';
const MODELS = ['geosphere_seamless', 'dwd_icon_seamless', 'ecmwf_ifs'];
const KITZ = ['Kitzbüheler Horn Schneestation', 'Fieberbrunn-Reckmoos'];
// weit = Abzug an Werktagen, weil die Anfahrt für ein paar Stunden lang ist
export const AREAS = [
  {id:'steinplatte', name:'Steinplatte', kind:'ski', weit:0, st:KITZ, w:.5, lat:47.6100, lon:12.5810, el:1860},
  {id:'lofer', name:'Lofer', kind:'ski', weit:0, st:KITZ, w:.5, lat:47.5960, lon:12.6500, el:1747},
  {id:'hochfuegen', name:'Hochfügen', kind:'ski', weit:5, st:['Penken','Tuxerjoch Schneestation'], w:.5, lat:47.2500, lon:11.8700, el:2430},
  {id:'hofgastein', name:'Bad Hofgastein', kind:'ski', weit:15, st:[], w:0, lat:47.1530, lon:13.0640, el:2050},
  {id:'chiemgau', name:'Chiemgauer Alpen', kind:'tour', weit:0, st:KITZ, w:.25, lat:47.7553, lon:12.3657, el:1669}
];
const HOME = {lat:47.87, lon:12.45, el:520};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const snowFrac = T => T <= 0 ? 1 : T >= 2 ? 0 : 1 - T / 2;
const median = a => { const v = a.filter(x => x != null && !isNaN(x)).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m-1] + v[m]) / 2; };
const sum = (a, i0, i1) => { let s = 0; for (let i = Math.max(0, i0); i <= Math.min(a.length - 1, i1); i++) s += a[i] || 0; return s; };
const F = new Intl.DateTimeFormat('en-CA', {timeZone:TZ, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', hourCycle:'h23'});
const parts = t => { const o = {}; F.formatToParts(new Date(t * 1000)).forEach(p => o[p.type] = p.value); return {d:`${o.year}-${o.month}-${o.day}`, h:+o.hour}; };
async function getJSON(u){ const r = await fetch(u); if (!r.ok) throw new Error('Wetterdienst antwortet mit ' + r.status); const j = await r.json(); return j; }

async function stations(){
  try {
    const want = new Set(AREAS.flatMap(a => a.st)), j = await getJSON('https://static.avalanche.report/weather_stations/stations.geojson');
    return (j.features || []).flatMap(f => { const p = f.properties || {}, c = (f.geometry || {}).coordinates || [], t = Date.parse(p.date);
      if (!want.has(p.name) || c.length < 2 || !t || Date.now() - t > 36 * 36e5) return [];
      const n = v => v == null || v === '' || isNaN(+v) ? null : Math.max(0, +v);
      return [{name:p.name, lat:+c[1], lon:+c[0], el:Math.round(+(c[2] || 0)), t:t / 1000, h:[n(p.HSD24), n(p.HSD48), n(p.HSD72)]}]; });
  } catch (e) { return []; }
}

export function rate(kind, x){
  let s = 25 - Math.max(0, x.gust - 50) * .8 - x.rain * 8, warn = '';
  if (kind === 'ski') { s += Math.min(x.neu, 25) / 25 * 35 + Math.min(x.sun, 6) / 6 * 40; if (x.depth != null && x.depth < 20) s = Math.min(s, 50); }
  else { s += Math.min(x.neu, 15) / 15 * 20 + Math.min(x.sun, 6) / 6 * 45;
    if (x.depth != null && x.depth < 30) s = Math.min(s, 30);
    if (x.neu > 25) { s = Math.min(s, 45); warn = 'Viel Neuschnee: Lawinenlage besonders kritisch prüfen.'; } }
  return {score:Math.round(clamp(s, 0, 100)), warn};
}
export const label = s => s >= 80 ? 'sehr gut' : s >= 65 ? 'gut' : s >= 45 ? 'mittel' : 'schwach';

export async function forecast(){
  const st = await stations(), pts = [...AREAS, ...st];
  const loc = p => ({latitude:p.map(x => x.lat.toFixed(4)).join(','), longitude:p.map(x => x.lon.toFixed(4)).join(','), elevation:p.map(x => x.el).join(','), timezone:TZ, timeformat:'unixtime'});
  const api = q => getJSON('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams(q)).then(j => Array.isArray(j) ? j : [j]);
  const dayPts = [...AREAS, HOME];
  const [day, ...mod] = await Promise.allSettled([
    api({...loc(dayPts), daily:'sunshine_duration,wind_gusts_10m_max,temperature_2m_max,precipitation_sum', hourly:'snow_depth', forecast_days:'8'}),
    ...MODELS.map(m => api({...loc(pts), hourly:'precipitation,temperature_2m', models:m, past_days:'4', forecast_days:'8'}))]);
  const raw = mod.filter(r => r.status === 'fulfilled' && r.value.length === pts.length).map(r => r.value);
  if (!raw.length || day.status !== 'fulfilled') throw new Error('Wetterdaten nicht erreichbar');
  const base = raw[0][0].hourly.time, at = base.map(parts), idx = t => Math.max(0, base.findLastIndex(x => x <= t)), ni = idx(Date.now() / 1000);
  const maps = raw.map(r => new Map(r[0].hourly.time.map((t, i) => [t, i])));
  const ser = (k, f) => base.map(t => median(raw.map((r, m) => { const j = maps[m].get(t), h = r[k].hourly; if (j == null) return null; const P = h.precipitation[j], T = h.temperature_2m[j]; return P == null || T == null ? null : f(P, T); })));
  const kSt = {};
  st.forEach((s, i) => { const a = ser(AREAS.length + i, (P, T) => P * snowFrac(T)), e = idx(s.t); let m = 0, h = 0;
    [24, 48, 72].forEach((n, j) => { if (s.h[j] != null) { m += sum(a, e - n + 1, e); h += s.h[j] * 1.1; } });
    if (m >= 3) kSt[s.name] = clamp(h / m, .5, 1.8); });
  const daily = k => { const D = day.value[k].daily; return D.time.map((t, i) => ({d:parts(t + 7200).d, sun:(D.sunshine_duration[i] || 0) / 3600, gust:D.wind_gusts_10m_max[i] || 0, tmax:D.temperature_2m_max[i], mm:D.precipitation_sum[i] || 0})); };
  const areas = AREAS.map((a, k) => {
    const ks = a.st.map(n => kSt[n]).filter(v => v != null), f = ks.length ? 1 + a.w * (ks.reduce((x, y) => x + y, 0) / ks.length - 1) : 1;
    const snow = ser(k, (P, T) => P * snowFrac(T)), rain = ser(k, (P, T) => P * (1 - snowFrac(T))), H = day.value[k].hourly;
    const hd = H.time.map(parts);
    const days = daily(k).map(x => { const i9 = at.findIndex(p => p.d === x.d && p.h === 9), h9 = hd.findIndex(p => p.d === x.d && p.h === 9);
      const dep = h9 < 0 || H.snow_depth[h9] == null ? null : H.snow_depth[h9] * 100;
      const o = {...x, neu:i9 < 0 ? 0 : sum(snow, i9 - 47, i9) * f, rain:i9 < 0 ? 0 : sum(rain, i9 - 1, i9 + 6), depth:dep};
      return {...o, ...rate(a.kind, o)}; });
    return {id:a.id, name:a.name, kind:a.kind, weit:a.weit, p24:sum(snow, ni - 23, ni) * f, days};
  });
  return {at:Date.now(), areas, home:daily(AREAS.length)};
}
// bestes Gebiet je Tag; an Werktagen zählt die Anfahrt mit
export function best(fc, d, kind){
  const wd = new Date(d + 'T12:00').getDay(), work = wd > 0 && wd < 6;
  return fc.areas.filter(a => !kind || a.kind === kind).map(a => { const x = a.days.find(y => y.d === d); return x && {area:a, x, s:x.score - (work ? a.weit : 0)}; }).filter(Boolean).sort((p, q) => q.s - p.s)[0] || null;
}
export const snowText = x => `${Math.round(x.neu)} cm Neuschnee in 48 h, ${Math.round(x.sun)} h Sonne`;
