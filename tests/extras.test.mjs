import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { openControl } from '../src/db.mjs';
import { upsertSuperadmin } from '../src/admin.mjs';
import { createServer } from '../src/server.mjs';
import { applyModules } from '../src/extras.mjs';
import { findTenant } from '../src/tenants.mjs';

// Extras de Firztnet Central (20/12/2026): «Reseñas» y «Tarjeta digital»
const DOMAIN = 'reciclar.test';
const ADMIN = `admin.${DOMAIN}`;
const A = `hierros.${DOMAIN}`;

describe('extras Reseñas y Tarjeta digital', () => {
  let dir, control, server, port, config;
  const jar = {};

  const request = (host, method, urlPath, body, extra = {}) => new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const headers = { Host: host, ...(jar[host] ? { Cookie: jar[host] } : {}), ...extra };
    if (method !== 'GET') headers.Origin = `http://${host}`;
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = data.length; }
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const cookie = res.headers['set-cookie']?.[0]?.split(';')[0];
        if (cookie) jar[host] = cookie;
        resolve({ status: res.statusCode, headers: res.headers, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) });
      });
    });
    req.on('error', reject);
    req.end(data);
  });

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reciclar-extras-'));
    control = openControl(dir);
    upsertSuperadmin(control, { name: 'Prueba', email: 'admin@prueba.test', password: 'clave-de-prueba-1' });
    // Con Central conectada: los extras empiezan apagados hasta que Central los active
    config = { domain: DOMAIN, dataDir: dir, production: false, trustProxy: false, centralUrl: 'http://127.0.0.1:9', centralKey: 'clave-de-prueba-de-reciclaje-0123456789' };
    server = createServer(control, config);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
    await request(ADMIN, 'POST', '/api/admin/login', { email: 'admin@prueba.test', password: 'clave-de-prueba-1' });
    const created = (await request(ADMIN, 'POST', '/api/admin/tenants', {
      name: 'Hierros Pérez', slug: 'hierros', barrio: 'Usera', telefono: '611223344', contact_name: 'Pilar', contact_email: 'pilar@hierros.test', trial_days: 0,
    })).json();
    const temp = created.owner_access.temp_password;
    await request(A, 'POST', '/api/panel/login', { email: 'pilar@hierros.test', password: temp });
    await request(A, 'POST', '/api/panel/password', { current: temp, next: 'mi-clave-nueva-1' });
  });

  after(() => {
    server.close();
    control.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('apagados: ni pedir reseñas ni tarjeta', async () => {
    const me = (await request(A, 'GET', '/api/panel/me')).json();
    assert.deepEqual(me.modules, { resenas: false, tarjeta: false });
    assert.equal((await request(A, 'POST', '/api/panel/resenas/pedir', { name: 'Ana López', phone: '600111222' })).status, 403);
    assert.equal((await request(A, 'GET', '/api/publico/tarjeta')).status, 404);
    assert.equal((await request(A, 'GET', '/api/publico/qr-tarjeta.svg')).status, 404);
  });

  test('Central los activa con la respuesta a la lista de clientes', () => {
    const tenants = control.prepare('SELECT * FROM tenants').all();
    assert.equal(applyModules(control, tenants, { modulos: { hierros: { resenas: true, tarjeta: true, otra: true } } }), 2);
    assert.equal(applyModules(control, [findTenant(control, 'hierros')], { modulos: { hierros: { resenas: true, tarjeta: true } } }), 0, 'sin cambios no se repite');
    assert.deepEqual(JSON.parse(findTenant(control, 'hierros').modules), { resenas: true, tarjeta: true });
    assert.equal(applyModules(control, tenants, null), 0);
  });

  test('reseñas: enlace único por WhatsApp, el cliente opina una vez y el titular lo ve', async () => {
    const p = await request(A, 'POST', '/api/panel/resenas/pedir', { name: 'Ana López', phone: '600 111 222' });
    assert.equal(p.status, 201, p.text);
    const out = p.json();
    assert.match(out.whatsapp_url, /^https:\/\/wa\.me\/34600111222\?text=/);
    const token = out.url.split('/o/')[1];
    assert.ok(token.length >= 20);
    const page = await request(A, 'GET', `/o/${token}`);
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /connect-src 'self'/);
    const o = (await request(A, 'GET', `/api/publico/opinion/${token}`)).json();
    assert.equal(o.customer, 'Ana');
    assert.equal(o.public_name, 'Ana L.');
    assert.equal(o.done, null);
    assert.equal((await request(A, 'POST', `/api/publico/opinion/${token}`, { stars: 7 })).status, 400);
    assert.equal((await request(A, 'POST', `/api/publico/opinion/${token}`, { stars: 5, comment: 'Muy rápidos', public_ok: true })).status, 201);
    assert.equal((await request(A, 'POST', `/api/publico/opinion/${token}`, { stars: 4 })).status, 409);
    assert.equal((await request(A, 'POST', `/api/publico/opinion/${token}/google`)).status, 200);
    assert.equal((await request(A, 'GET', '/api/publico/opinion/enlace-que-no-existe-de-verdad')).status, 404);
    const list = (await request(A, 'GET', '/api/panel/resenas')).json();
    assert.equal(list.summary.n, 1);
    assert.equal(list.summary.avg, 5);
    assert.equal(list.summary.google, 1);
    assert.equal(list.reviews[0].comment, 'Muy rápidos');
    // Ya opinó: se avisa antes de pedírsela otra vez
    assert.equal((await request(A, 'POST', '/api/panel/resenas/pedir', { name: 'Ana López', phone: '600111222' })).status, 409);
    assert.equal((await request(A, 'POST', '/api/panel/resenas/pedir', { name: 'Ana López', phone: '600111222', again: true })).status, 201);
    // Sin sesión del titular no se ven
    assert.equal((await request(`otro.${DOMAIN}`, 'GET', '/api/panel/resenas')).status, 404);
  });

  test('tarjeta digital: datos, QR y página', async () => {
    const d = (await request(A, 'GET', '/api/publico/tarjeta')).json();
    assert.equal(d.name, 'Hierros Pérez');
    assert.equal(d.phone, '611223344');
    assert.ok(d.services.length >= 1);
    assert.match(d.urls.card, /\/tarjeta$/);
    const qr = await request(A, 'GET', '/api/publico/qr-tarjeta.svg');
    assert.equal(qr.status, 200);
    assert.match(qr.text, /<svg/);
    const page = await request(A, 'GET', '/tarjeta');
    assert.equal(page.status, 200);
    assert.match(page.text, /og:title" content="Hierros Pérez"/);
  });

  test('Firztnet Central da de alta un cliente nuevo con su titular', async () => {
    const KEY = config.centralKey;
    const datos = { slug: 'metales-sur', nombre: 'Metales Sur', titular_nombre: 'Luis Gómez', titular_email: 'luis@metales.test', telefono: '622334455', dias_prueba: 0, cuota: '29,90', opciones: { barrio: 'Getafe' } };
    assert.equal((await request(ADMIN, 'POST', '/api/central/alta', datos, { 'X-Firztnet-Clave': 'otra' })).status, 401);
    const r = await request(ADMIN, 'POST', '/api/central/alta', datos, { 'X-Firztnet-Clave': KEY });
    assert.equal(r.status, 201, r.text);
    const j = r.json();
    assert.equal(j.slug, 'metales-sur');
    assert.equal(j.estado, 'activo');
    assert.equal(j.acceso.usuario, 'luis@metales.test');
    assert.match(j.acceso.clave_temporal, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    assert.equal(findTenant(control, 'metales-sur').fee_cents, 2990);
    // El titular entra con esa clave en su panel
    assert.equal((await request(`metales-sur.${DOMAIN}`, 'POST', '/api/panel/login', { email: 'luis@metales.test', password: j.acceso.clave_temporal })).status, 200);
    assert.equal((await request(ADMIN, 'POST', '/api/central/alta', datos, { 'X-Firztnet-Clave': KEY })).status, 409);
    // Sin correo no se crea nada a medias
    assert.equal((await request(ADMIN, 'POST', '/api/central/alta', { ...datos, slug: 'sin-correo', titular_email: '' }, { 'X-Firztnet-Clave': KEY })).status, 400);
    assert.equal(findTenant(control, 'sin-correo'), undefined);
  });

  test('Central publica un aviso que sale en el panel del titular y lo retira', async () => {
    const KEY = config.centralKey;
    const hasta = new Date(Date.now() + 2 * 86400000).toISOString();
    assert.equal((await request(ADMIN, 'POST', '/api/central/comunicado', { tipo: 'novedad', titulo: 'Hola', hasta })).status, 401);
    const r = await request(ADMIN, 'POST', '/api/central/comunicado', { tipo: 'novedad', titulo: 'Nueva pestaña', texto: 'Ya está', hasta }, { 'X-Firztnet-Clave': KEY });
    assert.equal(r.status, 201, r.text);
    const id = r.json().id;
    const me = (await request(`metales-sur.${DOMAIN}`, 'GET', '/api/panel/me')).json();
    assert.ok(me.notices.some((a) => a.id === id && a.title === 'Nueva pestaña'));
    assert.equal((await request(ADMIN, 'POST', '/api/central/comunicado/retirar', { id }, { 'X-Firztnet-Clave': KEY })).status, 200);
    const despues = (await request(`metales-sur.${DOMAIN}`, 'GET', '/api/panel/me')).json();
    assert.ok(!despues.notices.some((a) => a.id === id));
  });
});
