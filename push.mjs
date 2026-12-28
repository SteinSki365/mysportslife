// mysportslife: Mitteilungen. Läuft morgens und nachmittags über GitHub Actions.
// Kalenderdaten kommen hier bewusst nicht vor, weil das Repository öffentlich ist.
import fs from 'node:fs';
import { forecast, best, label, snowText } from './schnee.js';
const URL_ = 'https://steinski365.github.io/mysportslife/', TZ = 'Europe/Berlin', DRY = !!process.env.DRY_RUN, TEST = String(process.env.TEST) === 'true';
const now = process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date();
const key = d => new Intl.DateTimeFormat('en-CA', {timeZone:TZ, year:'numeric', month:'2-digit', day:'2-digit'}).format(d);
const today = key(now), hour = +new Intl.DateTimeFormat('en-GB', {timeZone:TZ, hour:'2-digit', hourCycle:'h23'}).format(now), wd = new Date(today + 'T12:00Z').getUTCDay();
const PLAN = {1:'Fit in neun Minuten', 2:'Mobilität und Rücken', 3:'Fit in neun Minuten', 4:'Mobilität und Haltung', 5:'Fit in neun Minuten'}, CODE = (() => { try { return JSON.parse((process.env.MSL_PUSH || '').trim()); } catch { return null; } })(), GROUP = CODE && CODE.g || {};
const P = 'push-state.json', state = fs.existsSync(P) ? JSON.parse(fs.readFileSync(P, 'utf8')) : {sent:{}};
const msgs = [], add = (id, title, body) => { if (!state.sent[id]) msgs.push({id, title, body}); };

if (TEST) msgs.push({id:'test-' + Date.now(), title:'Test: mysportslife', body:'Mitteilungen funktionieren.'});
else {
  if (hour < 12 && PLAN[wd]) add('t|' + today, 'Dein Training heute', PLAN[wd] + ', etwa ' + (GROUP[wd] ? 18 : 16) + ' Minuten' + (GROUP[wd] ? `. Um ${GROUP[wd]} Uhr Fitnessgruppe.` : '.'));
  if (hour >= 12 && GROUP[wd]) add('g|' + today, `Heute ${GROUP[wd]} Uhr Fitnessgruppe`, 'Termin freihalten und Tasche packen.');
  try {
    const fc = await forecast();
    for (const n of [2, 3]) {
      const d = key(new Date(now.getTime() + n * 864e5)), b = best(fc, d, 'ski'), t = best(fc, d, 'tour');
      const day = new Intl.DateTimeFormat('de-DE', {weekday:'long', timeZone:'UTC'}).format(new Date(d + 'T12:00Z'));
      if (b) console.log(d, 'Ski', b.area.name, b.s, 'Tour', t && t.s);
      if (b && b.s >= 65) add('s|' + d, `${day} ${label(b.s)} zum Skifahren`, `${b.area.name}: ${snowText(b.x)}. Zeit im Kalender freihalten.`);
      else if (t && t.s >= 65 && [0, 6].includes(new Date(d + 'T12:00Z').getUTCDay())) add('s|' + d, `${day}: Wetter passt für eine Skitour`, `Chiemgauer Alpen: ${snowText(t.x)}. Vorher Lawinenlagebericht lesen.`);
    }
  } catch (e) { console.log('Schneeprüfung übersprungen:', e.message); }
}
if (DRY) console.log(JSON.stringify(msgs, null, 1));
else {
  const c = CODE; if (!c || !c.sub) { throw new Error('Secret MSL_PUSH fehlt oder ist unvollständig. In der App unter Mehr > Mitteilungen den Code neu kopieren.'); }
  const wp = (await import('web-push')).default; wp.setVapidDetails(URL_, c.pub, c.priv);
  for (const m of msgs) {
    try { await wp.sendNotification(c.sub, JSON.stringify({title:m.title, body:m.body, tag:m.id.split('|')[0], url:URL_}), {TTL:6 * 3600}); state.sent[m.id] = Date.now(); console.log('gesendet:', m.id.split('|')[0]); }
    catch (e) { console.log('Fehler', e.statusCode || '', String(e.body || e.message).slice(0, 120)); process.exitCode = 1; }
  }
  for (const k in state.sent) if (Date.now() - state.sent[k] > 10 * 864e5) delete state.sent[k];
  fs.writeFileSync(P, JSON.stringify(state, null, 1) + '\n');
}
