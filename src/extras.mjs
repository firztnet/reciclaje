// Extras que se activan desde Firztnet Central (20/12/2026), como en los demás sistemas Firztnet:
//  · «Reseñas»: el titular manda por WhatsApp un enlace único; su cliente puntúa en 30 segundos, sin registrarse,
//    y se le invita a publicarla también en Google. Las opiniones las ve solo el titular, en su panel.
//  · «Tarjeta digital»: una página para el móvil (/tarjeta) con llamar, WhatsApp, guardar el contacto, horario,
//    servicios y zonas, más su QR. Sale de su web, así que se mantiene sola.
// Sin Central conectada (demo o en el ordenador) los dos están disponibles.
import { HttpError, badRequest, conflict, hashToken, notFound, randomToken } from './security.mjs';
import { centralEnabled } from './central.mjs';
import { webOf } from './tenants.mjs';
import * as v from './validate.mjs';

export const MODULES = { resenas: 'Reseñas', tarjeta: 'Tarjeta digital' };
const LINK_DAYS = 60;
const AGAIN_DAYS = 90;

const modulesOf = (t) => { try { const m = JSON.parse(t.modules || '{}'); return m && typeof m === 'object' ? m : {}; } catch { return {}; } };
export const moduleOn = (config, t, m) => !centralEnabled(config) || modulesOf(t)[m] === true;
export const modulesState = (config, t) => Object.fromEntries(Object.keys(MODULES).map((m) => [m, moduleOn(config, t, m)]));

// En la respuesta a la lista de clientes, Central dice qué extras tiene cada uno: {modulos: {slug: {resenas: true}}}.
// Desactivar no borra nada: las opiniones siguen guardadas para cuando se vuelva a activar.
export function applyModules(control, tenants, reply) {
  const all = reply?.modulos;
  if (!all || typeof all !== 'object' || Array.isArray(all)) return 0;
  let changes = 0;
  for (const t of tenants) {
    const mods = all[t.slug];
    if (!mods || typeof mods !== 'object') continue;
    const now = modulesOf(t);
    const next = { ...now };
    for (const m of Object.keys(MODULES)) if (typeof mods[m] === 'boolean') next[m] = mods[m];
    for (const m of Object.keys(MODULES)) {
      if (Boolean(now[m]) === Boolean(next[m])) continue;
      changes += 1;
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, ?, ?)')
        .run(t.id, `Firztnet Central ${next[m] ? 'activó' : 'desactivó'} el extra «${MODULES[m]}» de «${t.name}»`.slice(0, 300));
    }
    control.prepare('UPDATE tenants SET modules = ? WHERE id = ?').run(JSON.stringify(next), t.id);
  }
  return changes;
}

const need = (config, t, m) => {
  if (!moduleOn(config, t, m)) throw new HttpError(403, `El extra «${MODULES[m]}» no está activado. Pídeselo a Firztnet.`);
};

/* ---------- Reseñas ---------- */

const firstName = (n) => String(n ?? '').trim().split(/\s+/)[0] ?? '';
const publicName = (n) => { const [a, b] = String(n ?? '').trim().split(/\s+/); return b ? `${a} ${b[0].toUpperCase()}.` : (a ?? ''); };
const addDaysIso = (n) => new Date(Date.now() + n * 86400000).toISOString();

export function requestReview(control, config, t, body, origin) {
  need(config, t, 'resenas');
  const name = v.text(body.name, { max: 60, required: true, name: 'El nombre' });
  const phone = v.phone(body.phone, { required: true, name: 'El móvil' });
  if (!body.again) {
    const done = control.prepare(`SELECT r.created_at FROM reviews r JOIN review_requests q ON q.id = r.request_id
      WHERE q.tenant_id = ? AND q.phone = ? AND r.created_at > ? ORDER BY r.id DESC LIMIT 1`).get(t.id, phone, addDaysIso(-AGAIN_DAYS));
    if (done) throw conflict(`Ya nos dejó su opinión el ${new Date(done.created_at).toLocaleDateString('es-ES')}. ¿Pedírsela otra vez?`);
  }
  const token = randomToken();
  control.prepare('INSERT INTO review_requests (tenant_id, token_hash, name, phone, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(t.id, hashToken(token), name, phone, addDaysIso(LINK_DAYS));
  const url = `${origin}/o/${token}`;
  const message = `¡Hola, ${firstName(name)}! Gracias por confiar en ${t.name}. ¿Nos dices qué tal el servicio? Son 30 segundos: ${url}`;
  return { url, message, whatsapp_url: `https://wa.me/34${phone}?text=${encodeURIComponent(message)}` };
}

export function listReviews(control, config, t) {
  need(config, t, 'resenas');
  const rows = control.prepare(`SELECT r.stars, r.comment, r.public_ok, r.created_at, q.name, q.google_at FROM reviews r
    JOIN review_requests q ON q.id = r.request_id WHERE r.tenant_id = ? ORDER BY r.id DESC LIMIT 200`).all(t.id);
  const sent = control.prepare(`SELECT COUNT(*) AS n, COUNT(opened_at) AS opened, COUNT(google_at) AS google FROM review_requests WHERE tenant_id = ?`).get(t.id);
  const by = [0, 0, 0, 0, 0];
  for (const r of rows) by[r.stars - 1] += 1;
  const avg = rows.length ? Math.round((rows.reduce((s, r) => s + r.stars, 0) / rows.length) * 10) / 10 : null;
  return {
    summary: { n: rows.length, avg, by_stars: by, sent: sent.n, opened: sent.opened, google: sent.google },
    reviews: rows.map((r) => ({ name: r.name, stars: r.stars, comment: r.comment, public_ok: Boolean(r.public_ok), date: r.created_at, google: Boolean(r.google_at) })),
    google_url: webOf(t).google?.url || '',
  };
}

const requestOf = (control, t, token) => {
  const q = control.prepare('SELECT * FROM review_requests WHERE tenant_id = ? AND token_hash = ?').get(t.id, hashToken(token));
  if (!q || q.expires_at < new Date().toISOString()) throw notFound('Este enlace ya no está disponible');
  return q;
};

// Lo que pinta opinion.js (la misma página que en los demás sistemas)
export function publicReview(control, config, t, token) {
  need(config, t, 'resenas');
  const q = requestOf(control, t, token);
  if (!q.opened_at) control.prepare('UPDATE review_requests SET opened_at = ? WHERE id = ?').run(new Date().toISOString(), q.id);
  const r = control.prepare('SELECT stars, comment FROM reviews WHERE request_id = ?').get(q.id);
  return {
    business: { name: t.name, logo: '' }, customer: firstName(q.name), public_name: publicName(q.name),
    date: q.created_at.slice(0, 10), people: null, done: r ? { stars: r.stars, comment: r.comment } : null,
    google_url: webOf(t).google?.url || '',
  };
}

export function saveReview(control, config, t, token, body) {
  need(config, t, 'resenas');
  const q = requestOf(control, t, token);
  const stars = Number(body.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw badRequest('Elige de 1 a 5 estrellas');
  if (control.prepare('SELECT 1 FROM reviews WHERE request_id = ?').get(q.id)) throw conflict('Ya nos dejaste tu opinión. ¡Gracias!');
  const comment = String(body.comment ?? '').trim().slice(0, 1000);
  control.prepare('INSERT INTO reviews (tenant_id, request_id, stars, comment, public_ok) VALUES (?, ?, ?, ?, ?)').run(t.id, q.id, stars, comment, body.public_ok === true ? 1 : 0);
  return { ok: true, google_url: webOf(t).google?.url || '' };
}

export function wentToGoogle(control, config, t, token) {
  need(config, t, 'resenas');
  const q = requestOf(control, t, token);
  if (!q.google_at) control.prepare('UPDATE review_requests SET google_at = ? WHERE id = ?').run(new Date().toISOString(), q.id);
  return { ok: true };
}

/* ---------- Tarjeta digital ---------- */

export function cardData(config, t, origin) {
  if (!moduleOn(config, t, 'tarjeta')) throw notFound('Esta tarjeta no está disponible ahora mismo.');
  const w = webOf(t);
  const services = [
    w.abierto24h && 'Abierto 24 horas, todos los días',
    w.compra ? 'Recogida y compra de chatarra a domicilio' : 'Recogida de chatarra a domicilio',
    w.vaciados && 'Vaciados de pisos, locales, naves y fincas',
    w.portes && 'Portes económicos',
    w.fuera_region && `También fuera de la ${w.region}`,
  ].filter(Boolean);
  return {
    name: t.name, tagline: w.lema && !t.name.includes(w.lema) ? w.lema : `Recogida de chatarra a domicilio · ${w.barrio || w.ciudad}`,
    phone: w.telefono, phone2: w.telefono2, whatsapp: w.whatsapp || w.telefono, email: t.contact_email || '',
    hours: w.abierto24h ? 'Abierto 24 h · lunes a domingo y festivos' : w.horario,
    open24: Boolean(w.abierto24h), area: [w.barrio, w.ciudad].filter(Boolean).join(', '),
    services, zones: (w.zonas ?? []).map((g) => ({ title: g.titulo, list: g.lista })),
    google: w.google ? { url: w.google.url || '', rating: w.google.nota, total: w.google.total } : null,
    photo: `/${w.portada || 'img/hero.jpg'}`,
    urls: { web: `${origin}/`, card: `${origin}/tarjeta` },
  };
}
