import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { openControl } from '../src/db.mjs';
import { upsertSuperadmin } from '../src/admin.mjs';
import { createServer } from '../src/server.mjs';

// Firztnet Central abre el panel del superadministrador dentro de su sección «Paneles» (pase de un solo uso)
const DOMAIN = 'reciclar.test';
const ADMIN = `admin.${DOMAIN}`;
const KEY = 'clave-de-prueba-de-reciclaje-0123456789';

describe('panel del superadministrador dentro de Central', () => {
  let dir, control, server, port;
  const request = (method, urlPath, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: { Host: ADMIN, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end();
  });
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reciclar-central-'));
    control = openControl(dir);
    upsertSuperadmin(control, { name: 'Prueba', email: 'admin@prueba.test', password: 'clave-de-prueba-1' });
    server = createServer(control, { domain: DOMAIN, dataDir: dir, production: false, trustProxy: false, centralKey: KEY });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    port = server.address().port;
  });
  after(() => { server.close(); control.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('sin la clave no hay pase', async () => {
    assert.equal((await request('POST', '/api/central/superadmin-acceso', { 'X-Firztnet-Clave': 'otra' })).status, 401);
  });
  test('el pase abre la sesión una sola vez y el panel se deja mostrar en Central', async () => {
    const p = await request('POST', '/api/central/superadmin-acceso', { 'X-Firztnet-Clave': KEY });
    assert.equal(p.status, 200);
    const ruta = p.json().ruta;
    const e = await request('GET', ruta);
    assert.equal(e.status, 302);
    assert.equal(e.headers.location, '/plataforma/');
    assert.equal(e.headers['x-frame-options'], undefined);
    assert.match(e.headers['content-security-policy'], /frame-ancestors 'self' https:\/\/central\.firztnet\.es/);
    const cookie = e.headers['set-cookie'][0].split(';')[0];
    assert.equal((await request('GET', '/api/admin/me', { Cookie: cookie })).status, 200);
    assert.equal((await request('GET', ruta)).status, 403);
    const panel = await request('GET', '/plataforma/');
    assert.match(panel.headers['content-security-policy'], /central\.firztnet\.es/);
  });
});
