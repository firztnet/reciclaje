// Tarjeta digital de la chatarrería: todo sale de su web (teléfonos, horario, servicios, zonas), así que se mantiene sola.
const raiz = document.getElementById('tarjeta');
const I = {
  tel: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  wa: '<path d="M3 21l1.6-4.6A8.5 8.5 0 1 1 8 19.6z"/><path d="M9 9.5c.3 2 2.5 4.3 5 5l1.2-1.2 1.8.9c-.2 1-1 1.8-2 1.8C11 16 8 13 8 9.2c0-1 .8-1.8 1.8-2l.9 1.8z"/>',
  mapa: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  guardar: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6"/>',
  compartir: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-4M14 18v3"/>',
  carta: '<path d="M6 3h10a2 2 0 0 1 2 2v16l-3-2-3 2-3-2-3 2V5a2 2 0 0 1 2-2z"/><path d="M9 8h6M9 12h6"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  insta: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".8"/>',
  tiktok: '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.5 2.6 2.4 4.4 5 4.6"/>',
  fb: '<path d="M14 21v-8h3l.5-3.5H14V7.8c0-1 .3-1.8 1.8-1.8H18V3a24 24 0 0 0-2.7-.2C12.6 2.8 11 4.4 11 7.4v2.1H8V13h3v8"/>',
};
const ic = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const img = (u) => (/^(https:\/\/|\/)/.test(u ?? '') ? esc(u) : '');
const telInt = (p) => { const d = String(p).replace(/\D/g, ''); return String(p).trim().startsWith('+') ? `+${d}` : d.length === 9 ? `+34${d}` : d; };

function pintar(D) {
  const tema = new URLSearchParams(location.search).get('tema') === 'dia' ? 'dia' : 'noche';
  raiz.dataset.tema = tema;
  if (tema === 'dia') document.querySelector('meta[name=theme-color]').content = '#f7f1e4';
  const wa = D.whatsapp ? `https://wa.me/34${D.whatsapp}?text=${encodeURIComponent(`¡Hola! Vengo de vuestra tarjeta. Tengo chatarra para recoger. ¿Cuándo podéis pasar?`)}` : '';
  const host = location.host.replace(/^www\./, '');
  const fmt = (d) => (d ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : '');
  raiz.innerHTML = `
    <div class="sello reveal">${D.photo ? `<img src="${img(D.photo)}" alt="Foto de ${esc(D.name)}">` : `<span class="inicial">${esc(D.name[0] ?? '')}</span>`}</div>
    <h1 class="dorado reveal">${esc(D.name)}</h1>
    ${D.tagline ? `<p class="sub reveal">${esc(D.tagline)}</p>` : ''}
    <div class="estado reveal">${D.open24 ? '<span class="abierto"><i></i>Abierto 24 horas</span>' : ''}</div>
    <div class="grandes reveal">
      ${D.phone ? `<a class="btn oro" href="tel:${esc(telInt(D.phone))}">${ic('tel')}Llamar · ${esc(fmt(D.phone))}</a>` : ''}
      ${wa ? `<a class="btn wa" href="${esc(wa)}" target="_blank" rel="noopener">${ic('wa')}Pedir recogida por WhatsApp</a>` : ''}
    </div>
    <div class="redondos reveal">
      ${D.phone2 ? `<a href="tel:${esc(telInt(D.phone2))}"><span>${ic('tel')}</span>Otro teléfono</a>` : ''}
      <a href="${esc(D.urls.web)}"><span>${ic('carta')}</span>Ver la web</a>
      <button type="button" data-acc="guardar"><span>${ic('guardar')}</span>Guardar</button>
      <button type="button" data-acc="compartir"><span>${ic('compartir')}</span>Compartir</button>
    </div>
    ${D.hours ? `<section class="bloque reveal"><h2>Horario</h2><div class="horas"><div><span>${esc(D.hours)}</span><span></span></div></div></section>` : ''}
    ${D.services.length ? `<section class="bloque reveal"><h2>Qué hacemos</h2><div class="horas">${D.services.map((x) => `<div><span>${esc(x)}</span><span>✓</span></div>`).join('')}</div></section>` : ''}
    ${D.zones.length ? `<section class="bloque reveal"><h2>Dónde trabajamos</h2><div class="horas">${D.zones.map((g) => `<div><span><b>${esc(g.title)}</b><br><small>${esc(g.list.join(', '))}</small></span><span></span></div>`).join('')}</div></section>`
      : (D.area ? `<section class="bloque reveal"><h2>Dónde trabajamos</h2><div class="horas"><div><span>${esc(D.area)}</span><span></span></div></div></section>` : '')}
    ${D.google?.url ? `<div class="redes"><a href="${esc(D.google.url)}" target="_blank" rel="noopener">★ ${D.google.rating ? `${esc(D.google.rating)} en Google${D.google.total ? ` · ${esc(D.google.total)} reseñas` : ''}` : 'Nuestras reseñas en Google'}</a></div>` : ''}
    <div class="pie"><button type="button" data-acc="qr">${ic('qr')}Enseñar mi QR</button><br>${D.phone ? `${esc(fmt(D.phone))} · ` : ''}<a href="${esc(D.urls.web)}">${esc(host)}</a></div>`;
  raiz.querySelectorAll('[data-acc]').forEach((b) => b.addEventListener('click', () => ({ guardar: () => vcard(D), compartir: () => compartir(D), qr: abrirQr })[b.dataset.acc]()));
}

const toast = (m) => { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.x); toast.x = setTimeout(() => t.classList.remove('on'), 2200); };

// Guardar el contacto en el móvil (vCard)
function vcard(D) {
  const v = (t) => String(t ?? '').replace(/([\;,])/g, '\\$1').replace(/\n/g, '\\n');
  const lineas = ['BEGIN:VCARD', 'VERSION:3.0', `N:;${v(D.name)};;;`, `FN:${v(D.name)}`, `ORG:${v(D.name)}`];
  if (D.phone) lineas.push(`TEL;TYPE=WORK,VOICE:${telInt(D.phone)}`);
  if (D.email) lineas.push(`EMAIL;TYPE=WORK:${v(D.email)}`);
  if (D.phone2) lineas.push(`TEL;TYPE=WORK,VOICE:${telInt(D.phone2)}`);
  lineas.push(`URL:${D.urls.web}`);
  if (D.tagline) lineas.push(`NOTE:${v(D.tagline)}`);
  lineas.push('END:VCARD');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lineas.join('\r\n')], { type: 'text/vcard' }));
  a.download = `${D.name.replace(/[\\/:*?"<>|]/g, '')}.vcf`;
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Contacto listo para guardar');
}

async function compartir(D) {
  const datos = { title: D.name, text: `${D.name}: recogida de chatarra a domicilio. Guarda nuestro contacto.`, url: D.urls.card };
  if (navigator.share) { try { await navigator.share(datos); } catch { /* cancelado */ } return; }
  try { await navigator.clipboard.writeText(D.urls.card); toast('Enlace copiado'); } catch { toast('No se pudo copiar'); }
}

const velo = document.getElementById('velo');
function abrirQr() {
  const q = document.getElementById('qrImg');
  if (!q.src) q.src = '/api/publico/qr-tarjeta.svg';
  velo.classList.add('on');
}
document.getElementById('cerrarQr').addEventListener('click', () => velo.classList.remove('on'));
velo.addEventListener('click', (e) => { if (e.target === velo) velo.classList.remove('on'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') velo.classList.remove('on'); });

try {
  const res = await fetch('/api/publico/tarjeta');
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No disponible');
  pintar(await res.json());
} catch (err) {
  raiz.innerHTML = `<p class="aviso"><b>Tarjeta no disponible</b>${esc(err.message)}</p>`;
}
