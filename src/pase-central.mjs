// Firztnet Central abre el superadministrador dentro de su sección «Paneles» (19/12/2026): pase firmado con la clave
// de Central, de un solo uso y que caduca en 60 segundos. Fuera de central.firztnet.es el panel no se deja mostrar.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const PASE_MS = 60_000;
const usados = new Map();
export const ORIGEN_CENTRAL = (process.env.CENTRAL_PANEL_URL ?? 'https://central.firztnet.es').trim().replace(/\/+$/, '');
const firmar = (clave, datos) => createHmac('sha256', clave).update(`superadmin-desde-central:${datos}`).digest('base64url');
const igual = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export function crearPase(clave) {
  const datos = `${Date.now() + PASE_MS}.${randomBytes(18).toString('base64url')}`;
  return `${datos}.${firmar(clave, datos)}`;
}
export function gastarPase(clave, pase) {
  const ahora = Date.now();
  for (const [k, hasta] of usados) if (hasta < ahora) usados.delete(k);
  const [hasta, nonce, firma] = String(pase || '').split('.');
  if (!clave || !hasta || !nonce || !firma || !igual(firma, firmar(clave, `${hasta}.${nonce}`)) || Number(hasta) <= ahora || usados.has(nonce)) return false;
  usados.set(nonce, Number(hasta));
  return true;
}
