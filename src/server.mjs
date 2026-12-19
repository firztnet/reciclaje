// Servidor de la plataforma: reparte cada petición según el subdominio.
//   admin.<dominio>            → panel del superadministrador
//   <cliente>.<dominio>        → la web de ese cliente (si está activo o en prueba)
//   <cliente>.<dominio>/panel/ → el panel de su titular, para editar su web y sus fotos
//   <dominio>                  → presentación sencilla
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './config.mjs';
import { createAdminApi, ADMIN_COOKIE } from './admin.mjs';
import { crearPase, gastarPase, ORIGEN_CENTRAL } from './pase-central.mjs';
import { createPanelApi } from './panel.mjs';
import { photoPath } from './photos.mjs';
import { timingSafeEqual } from 'node:crypto';
import { HttpError, cookieHeader, hashToken, randomToken } from './security.mjs';
import { METHODS, money, recordPayment } from './billing.mjs';
import { accessOf, countVisit, createTenant, defaultWeb, deleteTenant, findTenant, readNewTenant, webOf } from './tenants.mjs';
import { grantOwner } from './owners.mjs';
import { transaction } from './db.mjs';
import { euros } from './billing.mjs';
import * as v from './validate.mjs';
import { countDailyVisit, sendTenants } from './central.mjs';
import { cancelAnnouncement, createAnnouncement } from './announcements.mjs';
import { cardData, moduleOn, publicReview, saveReview, wentToGoogle } from './extras.mjs';
import { qrSvg } from './qr.mjs';
import { SITE_CSP, esc, renderCartel, renderDatos, renderNotice, renderSite, renderTema } from './web.mjs';

const PUBLIC = path.join(ROOT, 'public');
const SEEN_EVERY_MS = 5 * 60 * 1000;
const MAX_JSON = 256 * 1024;
const MAX_RAW = 4 * 1024 * 1024 + 1;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8',
};

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
// Paneles (superadministrador y titular): las vistas previas de fotos usan blob:
const PANEL_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
// El panel del superadministrador puede verse dentro de Firztnet Central (sección «Paneles»), y en ninguna otra web
const ADMIN_CSP = PANEL_CSP.replace("frame-ancestors 'none'", `frame-ancestors 'self' ${ORIGEN_CENTRAL}`);
// Páginas de los extras (opinión y tarjeta digital): piden sus datos al servidor y usan las fuentes de Google
const EXTRA_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const NOTICE_CSP = "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function createServer(control, config) {
  const domain = config.domain;
  const adminApi = createAdminApi(control, config);
  const panelApi = createPanelApi(control, config);
  const lastSeen = new Map();

  const headers = (csp, extra = {}) => {
    const h = {
      ...BASE_HEADERS, 'Content-Security-Policy': csp,
      ...(config.production ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
      ...extra,
    };
    if (csp.includes(ORIGEN_CENTRAL)) delete h['X-Frame-Options'];   // se deja mostrar dentro de Central
    return h;
  };

  const send = (res, status, body, hdrs) => {
    res.writeHead(status, hdrs);
    res.end(res.req.method === 'HEAD' ? undefined : body);
  };

  const notice = (res, status, title, html) =>
    send(res, status, renderNotice(title, html), headers(NOTICE_CSP, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }));

  // Archivo dentro de «dir», sin salirse de la carpeta ni servir ocultos
  const serveFile = (res, dir, rel, csp, cache = 'public, max-age=3600') => {
    let decoded;
    try { decoded = decodeURIComponent(rel); } catch { return false; }
    const file = path.normalize(path.join(dir, decoded));
    if (!file.startsWith(dir + path.sep) || decoded.split('/').some((p) => p.startsWith('.'))) return false;
    let stat;
    try { stat = fs.statSync(file); } catch { return false; }
    if (!stat.isFile()) return false;
    const ext = path.extname(file).toLowerCase();
    send(res, 200, fs.readFileSync(file), headers(csp, {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      // Código y estilos se revalidan siempre, para que una actualización se vea al momento
      'Cache-Control': ['.html', '.js', '.mjs', '.css'].includes(ext) ? 'no-cache' : cache,
    }));
    return true;
  };

  const servePhoto = (res, slug, file, csp) => {
    const p = photoPath(config.dataDir, slug, file);
    if (!p || !fs.existsSync(p)) return false;
    // El nombre es único y nunca cambia: se puede guardar en caché mucho tiempo
    send(res, 200, fs.readFileSync(p), headers(csp, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' }));
    return true;
  };

  const readBody = (req, raw) => new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD') { resolve({}); return; }
    const limit = raw ? MAX_RAW : MAX_JSON;
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, raw ? 'La foto es demasiado grande (máximo 4 MB)' : 'Demasiados datos')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      if (raw) { resolve(buf); return; }
      if (!buf.length) { resolve({}); return; }
      try { resolve(JSON.parse(buf.toString('utf8'))); } catch { reject(new HttpError(400, 'Petición mal formada')); }
    });
    req.on('error', reject);
  });

  const clientIp = (req) => (config.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '') || req.socket.remoteAddress || '';

  // Las dos API: mismo origen obligatorio al cambiar algo (contra peticiones falsificadas desde otra web)
  async function runApi(req, res, call, wantsRaw) {
    const jsonHeaders = headers(PANEL_CSP, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
    try {
      let raw = false;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const origin = req.headers.origin;
        let host = '';
        try { host = origin ? new URL(origin).host : ''; } catch { /* origen ilegible */ }
        if (!origin || host !== req.headers.host) throw new HttpError(403, 'Origen no permitido');
        const type = String(req.headers['content-type'] ?? '');
        raw = wantsRaw && type.startsWith('image/jpeg');
        if (!raw && !type.startsWith('application/json') && Number(req.headers['content-length'] ?? 0) > 0) throw new HttpError(415, 'Se esperaba JSON');
      }
      const body = await readBody(req, raw);
      const out = await call(body, clientIp(req));
      send(res, out.status ?? 200, JSON.stringify(out.body), { ...jsonHeaders, ...(out.headers ?? {}) });
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) console.error(err);
      if (!res.headersSent) send(res, status, JSON.stringify({ error: status >= 500 ? 'Error interno del servidor' : err.message }), jsonHeaders);
    }
  }

  async function adminHost(req, res, url) {
    const p = url.pathname;
    if (p.startsWith('/api/admin/')) {
      const sub = p.slice('/api/admin'.length);
      await runApi(req, res, (body, ip) => adminApi(req, sub, body, ip), adminApi.wantsRaw(req.method, sub));
      return;
    }
    if (p === '/' || p === '/plataforma') {
      res.writeHead(302, { ...BASE_HEADERS, Location: '/plataforma/' });
      res.end();
      return;
    }
    // Entrada desde Firztnet Central (pase de un solo uso): crea la sesión normal y va al panel
    if (p === '/api/central/superadmin-entrada' && req.method === 'GET') {
      const admin = control.prepare('SELECT id FROM superadmins WHERE active = 1 ORDER BY id LIMIT 1').get();
      if (!admin || !gastarPase(config.centralKey, url.searchParams.get('t') ?? '')) {
        send(res, 403, '<!doctype html><meta charset="utf-8"><title>Acceso caducado</title><body><h2>El acceso ha caducado</h2><p>Vuelve a abrir este panel desde Firztnet Central.</p></body>', headers(ADMIN_CSP, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store' }));
        return;
      }
      const token = randomToken();
      const SESION_MS = 12 * 60 * 60 * 1000;
      control.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(new Date().toISOString());
      control.prepare('INSERT INTO admin_sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), admin.id, new Date(Date.now() + SESION_MS).toISOString());
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (?, NULL, ?)').run(admin.id, 'Entró en el panel desde Firztnet Central');
      res.writeHead(302, { ...headers(ADMIN_CSP), 'Cache-Control': 'no-store', Location: '/plataforma/',
        'Set-Cookie': cookieHeader(ADMIN_COOKIE, token, { maxAgeSeconds: SESION_MS / 1000, secure: config.production }) });
      res.end();
      return;
    }
    if (p.startsWith('/plataforma/') && serveFile(res, path.join(PUBLIC, 'plataforma'), p === '/plataforma/' ? 'index.html' : p.slice('/plataforma/'.length), ADMIN_CSP)) return;
    if (p.startsWith('/shared/') && serveFile(res, path.join(PUBLIC, 'shared'), p.slice('/shared/'.length), ADMIN_CSP)) return;
    // Miniaturas en la ficha: fotos compartidas y fotos propias de cada cliente
    if (p.startsWith('/web-img/') && serveFile(res, path.join(PUBLIC, 'web', 'img'), p.slice('/web-img/'.length), PANEL_CSP)) return;
    const m = /^\/clientes\/([a-z0-9-]+)\/fotos\/([^/]+)$/.exec(p);
    if (m && servePhoto(res, m[1], m[2], PANEL_CSP)) return;
    notice(res, 404, 'No encontrado', 'Esta página no existe.');
  }

  async function tenantHost(req, res, url, slug) {
    const t = findTenant(control, slug);
    if (!t) { notice(res, 404, 'Esta dirección no existe', 'Revisa que la dirección esté bien escrita.'); return; }
    const access = accessOf(t);
    if (!access.open) {
      const expired = access.state === 'prueba_vencida';
      if (url.pathname.startsWith('/api/')) {
        send(res, 403, JSON.stringify({ error: `${expired ? 'Periodo de prueba terminado' : 'Servicio suspendido'}. Contacta con tu proveedor.` }),
          headers(PANEL_CSP, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' }));
        return;
      }
      notice(res, 403, expired ? 'Periodo de prueba terminado' : 'Servicio suspendido',
        expired
          ? `El periodo de prueba de <strong>${esc(t.name)}</strong> ha terminado. En cuanto se active el servicio, su web volverá a estar disponible.`
          : `La web de <strong>${esc(t.name)}</strong> no está disponible temporalmente.`);
      return;
    }
    const p = url.pathname;

    // Panel del titular
    if (p.startsWith('/api/panel/')) {
      const sub = p.slice('/api/panel'.length);
      await runApi(req, res, (body, ip) => panelApi(req, t, sub, body, ip), panelApi.wantsRaw(req.method, sub));
      return;
    }
    if (p === '/panel') { res.writeHead(302, { ...BASE_HEADERS, Location: '/panel/' }); res.end(); return; }
    if (p.startsWith('/panel/') && serveFile(res, path.join(PUBLIC, 'panel'), p === '/panel/' ? 'index.html' : p.slice('/panel/'.length), PANEL_CSP)) return;
    if (p.startsWith('/shared/') && serveFile(res, path.join(PUBLIC, 'shared'), p.slice('/shared/'.length), PANEL_CSP)) return;

    // Extras de Firztnet Central: «Reseñas» (enlace único /o/...) y «Tarjeta digital» (/tarjeta)
    const origin = `${config.production ? 'https' : 'http'}://${String(req.headers.host).toLowerCase()}`;
    const review = /^\/api\/publico\/opinion\/([A-Za-z0-9_-]{20,})(\/google)?$/.exec(p);
    if (review) {
      const [, token, google] = review;
      await runApi(req, res, (body) => {
        if (google && req.method === 'POST') return { body: wentToGoogle(control, config, t, token) };
        if (!google && req.method === 'GET') return { body: publicReview(control, config, t, token) };
        if (!google && req.method === 'POST') return { status: 201, body: saveReview(control, config, t, token, body) };
        throw new HttpError(405, 'No permitido');
      }, false);
      return;
    }
    if (p === '/api/publico/tarjeta') { await runApi(req, res, () => ({ body: cardData(config, t, origin) }), false); return; }
    if (p === '/api/publico/qr-tarjeta.svg') {
      if (!moduleOn(config, t, 'tarjeta')) { notice(res, 404, 'No disponible', 'Esta tarjeta no está disponible ahora mismo.'); return; }
      send(res, 200, qrSvg(`${origin}/tarjeta`, { label: `Código QR de la tarjeta de ${t.name}` }), headers(SITE_CSP, { 'Content-Type': TYPES['.svg'], 'Cache-Control': 'public, max-age=3600' }));
      return;
    }
    if (/^\/o\/[A-Za-z0-9_-]{20,}$/.test(p)) {
      send(res, 200, fs.readFileSync(path.join(PUBLIC, 'web', 'opinion.html')), headers(EXTRA_CSP, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }));
      return;
    }
    if (p === '/tarjeta') {
      const html = fs.readFileSync(path.join(PUBLIC, 'web', 'tarjeta.html'), 'utf8')
        .replaceAll('{{NOMBRE}}', esc(t.name)).replaceAll('{{SLUG}}', '')
        .replaceAll('{{DESCRIPCION}}', esc(`${t.name}: recogida de chatarra a domicilio. Llama, escribe por WhatsApp o guarda el contacto.`))
        .replaceAll('{{IMAGEN}}', esc(`${origin}/${webOf(t).portada || 'img/hero.jpg'}`)).replaceAll('{{URL}}', esc(`${origin}/tarjeta`));
      send(res, 200, html, headers(EXTRA_CSP, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' }));
      return;
    }

    // Web pública
    const now = Date.now();
    if ((lastSeen.get(slug) ?? 0) + SEEN_EVERY_MS < now) {
      lastSeen.set(slug, now);
      control.prepare('UPDATE tenants SET last_seen_at = ? WHERE id = ?').run(new Date(now).toISOString(), t.id);
    }
    const page = (body, type) => send(res, 200, body, headers(SITE_CSP, { 'Content-Type': type, 'Cache-Control': 'no-cache' }));
    if (p === '/' || p === '/index.html') {
      if (req.method === 'GET') { countVisit(control, t); countDailyVisit(control, t, req); }
      page(renderSite(t), TYPES['.html']);
      return;
    }
    if (p === '/datos.js') { page(renderDatos(t), TYPES['.js']); return; }
    if (p === '/tema.css') { page(renderTema(t), TYPES['.css']); return; }
    // El QR lleva a su web: en producción siempre por https, con la dirección por la que se ha entrado
    if (p === '/cartel.html') { page(renderCartel(t, `${config.production ? 'https' : 'http'}://${String(req.headers.host).toLowerCase()}/`), TYPES['.html']); return; }
    const photo = /^\/fotos\/([^/]+)$/.exec(p);
    if (photo && servePhoto(res, slug, photo[1], SITE_CSP)) return;
    if (serveFile(res, path.join(PUBLIC, 'web'), p.slice(1), SITE_CSP)) return;
    notice(res, 404, 'No encontrado', 'Esta página no existe.');
  }

  // Firztnet Central entra solo con la clave de este sistema (cabecera X-Firztnet-Clave)
  const centralJson = (res, status, data) => send(res, status, JSON.stringify(data), { ...BASE_HEADERS, 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
  const centralKeyOk = (req) => {
    const key = String(req.headers['x-firztnet-clave'] ?? '');
    return Boolean(config.centralKey) && key.length === config.centralKey.length && timingSafeEqual(Buffer.from(key), Buffer.from(config.centralKey));
  };

  const centralPayment = async (req, res) => {
    const json = (status, data) => centralJson(res, status, data);
    if (!centralKeyOk(req)) { json(401, { error: 'Clave no válida' }); return; }
    try {
      const body = await readBody(req, false);
      const t = findTenant(control, String(body.slug ?? ''));
      if (!t) { json(404, { error: 'Ese cliente no existe en Reciclaje' }); return; }
      const metodo = String(body.metodo ?? '').toLowerCase();
      const p = recordPayment(control, t, {
        cuotas: body.cuotas, amount: body.importe === undefined || body.importe === null ? undefined : String(body.importe).replace('.', ','),
        method: METHODS.find((m) => metodo.includes(m)) ?? (metodo ? 'otro' : ''), note: String(body.nota ?? 'Apuntado desde Firztnet Central').slice(0, 200),
      }, null);
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, ?, ?)')
        .run(t.id, `Firztnet Central apuntó un pago de ${money(p.amount_cents)} de «${t.name}»: pagado hasta el ${p.covers_until}`.slice(0, 300));
      json(200, { ok: true, renueva: p.covers_until });
    } catch (err) {
      json(err instanceof HttpError ? err.status : 500, { error: err instanceof HttpError ? err.message : 'Error al apuntar el pago' });
    }
  };

  // Firztnet Central suspende o reactiva a un cliente. Sus datos y su web no se tocan: solo cambia el estado,
  // queda apuntado en la actividad y el panel de superadministrador lo ve igual.
  const centralState = async (req, res) => {
    const json = (status, data) => centralJson(res, status, data);
    if (!centralKeyOk(req)) { json(401, { error: 'Clave no válida' }); return; }
    try {
      const body = await readBody(req, false);
      const t = findTenant(control, String(body.slug ?? ''));
      if (!t) { json(404, { error: 'Ese cliente no existe en Reciclaje' }); return; }
      const accion = String(body.accion ?? '');
      if (!['suspender', 'reactivar'].includes(accion)) { json(400, { error: 'La acción debe ser suspender o reactivar' }); return; }
      const motivo = String(body.motivo ?? '').trim().slice(0, 200);
      if (accion === 'suspender') {
        control.prepare("UPDATE tenants SET status = 'suspendido', suspended_reason = ? WHERE id = ?").run(motivo || 'Suspendido desde Firztnet Central', t.id);
      } else if (t.status === 'suspendido') {
        // Vuelve a como estaba: si era una prueba sin cuota pagada, sigue en prueba; si no, activo
        const vuelve = t.trial_ends && !t.renews_on ? 'prueba' : 'activo';
        control.prepare("UPDATE tenants SET status = ?, suspended_reason = '' WHERE id = ?").run(vuelve, t.id);
      }
      const ahora = findTenant(control, t.slug);
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, ?, ?)')
        .run(t.id, `Firztnet Central ${accion === 'suspender' ? `suspendió a «${t.name}»${motivo ? `: ${motivo}` : ''}` : `reactivó a «${t.name}»`}`.slice(0, 300));
      json(200, { ok: true, estado: accessOf(ahora).state });
    } catch (err) {
      json(err instanceof HttpError ? err.status : 500, { error: err instanceof HttpError ? err.message : 'Error al cambiar el estado' });
    }
  };

  // Firztnet Central elimina a un cliente (13/12/2026), igual que «Eliminar» del superadministrador:
  // con su clave y su subdominio para confirmar. Su ficha y sus fotos se guardan aparte («eliminados»).
  const centralDelete = async (req, res) => {
    const json = (status, data) => centralJson(res, status, data);
    if (!centralKeyOk(req)) { json(401, { error: 'Clave no válida' }); return; }
    try {
      const body = await readBody(req, false);
      const t = findTenant(control, String(body.slug ?? ''));
      if (!t) { json(404, { error: 'Ese cliente no existe en Reciclaje' }); return; }
      if (String(body.confirm ?? '').trim().toLowerCase() !== t.slug) { json(400, { error: `Para confirmar, escribe exactamente su subdominio: «${t.slug}»` }); return; }
      deleteTenant(control, t, config.dataDir);
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, NULL, ?)')
        .run(`Firztnet Central eliminó al cliente «${t.name}» (${t.slug}). Su ficha queda guardada aparte`.slice(0, 300));
      json(200, { ok: true, eliminado: true });
    } catch (err) {
      json(err instanceof HttpError ? err.status : 500, { error: err instanceof HttpError ? err.message : 'Error al eliminar' });
    }
  };

  // Firztnet Central da de alta un cliente nuevo (20/12/2026), igual que «+ Nuevo cliente» del superadministrador:
  // su web queda publicada y su titular recibe una clave temporal, que se devuelve una sola vez.
  const centralCreate = async (req, res) => {
    const json = (status, data) => centralJson(res, status, data);
    if (!centralKeyOk(req)) { json(401, { error: 'Clave no válida' }); return; }
    try {
      const b = await readBody(req, false);
      const o = b.opciones && typeof b.opciones === 'object' ? b.opciones : {};
      const email = v.email(b.titular_email, { required: true });
      const input = readNewTenant({
        slug: b.slug, name: b.nombre, barrio: o.barrio, telefono: b.telefono, telefono2: o.telefono2, contact_name: b.titular_nombre,
        contact_email: email, trial_days: b.dias_prueba, company_name: b.razon_social, tax_id: b.nif, notes: b.notas,
      });
      const fee = b.cuota === undefined || b.cuota === null || b.cuota === '' ? 0 : euros(String(b.cuota), 'La cuota');
      const { t, access } = transaction(control, () => {
        const nuevo = createTenant(control, input, defaultWeb(input));
        if (fee) control.prepare('UPDATE tenants SET fee_cents = ? WHERE id = ?').run(fee, nuevo.id);
        return { t: nuevo, access: grantOwner(control, nuevo, { name: input.contact_name, email }) };
      });
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, ?, ?)')
        .run(t.id, `Firztnet Central dio de alta a «${t.name}» (${t.slug}) ${t.status === 'prueba' ? `en prueba hasta ${t.trial_ends}` : 'activo'}`.slice(0, 300));
      setTimeout(() => { void sendTenants(control, config); }, 1500).unref?.();
      json(201, { ok: true, slug: t.slug, nombre: t.name, estado: t.status, prueba_hasta: t.trial_ends, direccion: `https://${t.slug}.${domain}`,
        acceso: { usuario: access.email, clave_temporal: access.temp_password, panel: `https://${t.slug}.${domain}/panel/` } });
    } catch (err) {
      json(err instanceof HttpError ? err.status : 500, { error: err instanceof HttpError ? err.message : 'No se ha podido dar de alta' });
    }
  };

  // Central → Mensajes → «Aviso en su sistema» (20/12/2026): sale arriba en el panel de todos los titulares
  const centralAnnounce = async (req, res, retirar) => {
    const json = (status, data) => centralJson(res, status, data);
    if (!centralKeyOk(req)) { json(401, { error: 'Clave no válida' }); return; }
    try {
      const b = await readBody(req, false);
      if (retirar) {
        const a = cancelAnnouncement(control, v.integer(b.id, { min: 1, max: Number.MAX_SAFE_INTEGER, name: 'El comunicado' }));
        control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, NULL, ?)').run(`Firztnet Central retiró el comunicado «${a.title}»`.slice(0, 300));
        json(200, { ok: true });
        return;
      }
      const a = createAnnouncement(control, null, { kind: b.tipo, title: b.titulo, body: b.texto ?? '', starts_at: b.desde, ends_at: b.hasta });
      control.prepare('INSERT INTO admin_activity (admin_id, tenant_id, summary) VALUES (NULL, NULL, ?)').run(`Firztnet Central publicó el comunicado «${a.title}»`.slice(0, 300));
      json(201, { ok: true, id: a.id });
    } catch (err) {
      json(err instanceof HttpError ? err.status : 500, { error: err instanceof HttpError ? err.message : 'No se ha podido guardar el aviso' });
    }
  };

  return http.createServer(async (req, res) => {
    try {
      if (!['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) { send(res, 405, '', BASE_HEADERS); return; }
      const host = String(req.headers.host ?? '').split(':')[0].toLowerCase();
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === '/api/health') {
        control.prepare('SELECT 1').get();
        send(res, 200, '{"ok":true}', { ...BASE_HEADERS, 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
        return;
      }
      // Firztnet Central apunta el cobro de una cuota (con la clave de este sistema): igual que desde el panel
      if (url.pathname === '/api/central/pago' && req.method === 'POST') { await centralPayment(req, res); return; }
      if (url.pathname === '/api/central/estado' && req.method === 'POST') { await centralState(req, res); return; }
      if (url.pathname === '/api/central/eliminar' && req.method === 'POST') { await centralDelete(req, res); return; }
      if (url.pathname === '/api/central/alta' && req.method === 'POST') { await centralCreate(req, res); return; }
      if (url.pathname === '/api/central/comunicado' && req.method === 'POST') { await centralAnnounce(req, res, false); return; }
      if (url.pathname === '/api/central/comunicado/retirar' && req.method === 'POST') { await centralAnnounce(req, res, true); return; }
      // Firztnet Central abre el panel del superadministrador dentro de su sección «Paneles», sin contraseña
      if (url.pathname === '/api/central/superadmin-acceso' && req.method === 'POST') {
        if (!centralKeyOk(req)) { centralJson(res, 401, { error: 'Clave no válida' }); return; }
        if (!control.prepare('SELECT id FROM superadmins WHERE active = 1 LIMIT 1').get()) { centralJson(res, 409, { error: 'Este sistema aún no tiene superadministrador' }); return; }
        centralJson(res, 200, { ruta: `/api/central/superadmin-entrada?t=${encodeURIComponent(crearPase(config.centralKey))}` });
        return;
      }
      if (url.pathname.startsWith('/_aviso/') && serveFile(res, path.join(PUBLIC, '_aviso'), url.pathname.slice('/_aviso/'.length), NOTICE_CSP)) return;
      if (host === `admin.${domain}`) { await adminHost(req, res, url); return; }
      if (host.endsWith(`.${domain}`)) {
        const slug = host.slice(0, -(domain.length + 1));
        if (!slug.includes('.')) { await tenantHost(req, res, url, slug); return; }
      }
      notice(res, 200, 'Plataforma de reciclaje', 'Recogida de chatarra a domicilio, vaciados y compra de metales. Si ya eres cliente, entra en la dirección de tu web.');
    } catch (err) {
      console.error(err);
      if (!res.headersSent) notice(res, 500, 'Error', 'Algo ha fallado. Inténtalo de nuevo en un momento.');
      else res.end();
    }
  });
}
