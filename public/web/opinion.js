// Página de opinión: el enlace único de «Pedir reseña» (una vez por visita, caduca a los 30 días).
const root = document.getElementById('op');
const token = location.pathname.split('/')[2] ?? '';
const api = `/api/publico/opinion/${encodeURIComponent(token)}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LABELS = ['', 'Muy mal', 'Podría mejorar', 'Normal', 'Muy bien', '¡Me encantó!'];
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.83 5.73 6.32.92-4.57 4.46 1.08 6.3L12 17.25l-5.66 2.97 1.08-6.3L2.85 9.45l6.32-.92z" stroke-linejoin="round"/></svg>';
const dateText = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });

function brand(d) {
  const mark = d.business.logo
    ? `<img class="op-logo" src="${esc(d.business.logo)}" alt="">`
    : `<span class="op-ini" aria-hidden="true">${esc(d.business.name.charAt(0).toUpperCase())}</span>`;
  return `<div class="op-brand">${mark}<span class="op-biz">${esc(d.business.name)}</span></div>`;
}

function message(title, text) {
  root.innerHTML = `<div class="op-card"><h1>${esc(title)}</h1><p class="op-sub" style="margin:0">${esc(text)}</p></div>`;
}

function googleBlock(d, comment) {
  if (!d.google_url) return '';
  return `<div class="op-google">
      <h2>¿Nos ayudas a que nos conozcan?</h2>
      <p>Puedes publicarla también en Google. ${comment ? 'Te dejamos tu texto copiado para que solo tengas que pegarlo.' : 'Solo te llevará un momento.'}</p>
      <a class="op-btn google" href="${esc(d.google_url)}" target="_blank" rel="noopener" data-google><b style="color:#4285f4">G</b> Publicar también en Google</a>
      <div class="op-copied" data-copied></div>
    </div>`;
}

function thanks(d, stars, comment) {
  root.innerHTML = `<div class="op-card">${brand(d)}
    <div class="op-ok" aria-hidden="true">✓</div>
    <h1>¡Gracias, ${esc(d.customer)}!</h1>
    <p class="op-sub">Tu opinión ya le ha llegado a ${esc(d.business.name)}.</p>
    <div class="op-quote"><span class="s" aria-label="${stars} de 5 estrellas">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</span>
      ${comment ? `<div style="margin-top:6px">«${esc(comment)}»</div>` : ''}
      <div class="op-badge">✔ Opinión verificada · cliente real</div></div>
    ${googleBlock(d, comment)}
  </div>`;
  root.querySelector('[data-google]')?.addEventListener('click', () => {
    if (comment) navigator.clipboard?.writeText(comment).then(() => { root.querySelector('[data-copied]').textContent = 'Texto copiado: pégalo en Google.'; }).catch(() => {});
    fetch(`${api}/google`, { method: 'POST' }).catch(() => {});
  });
}

function form(d) {
  let stars = 0;
  const when = [d.date && `Tu visita del ${dateText(d.date)}`, d.people && `${d.people} ${d.people === 1 ? 'persona' : 'personas'}`].filter(Boolean).join(' · ');
  root.innerHTML = `<form class="op-card" novalidate>${brand(d)}
    <h1>Hola, ${esc(d.customer)}. ¿Qué tal tu visita?</h1>
    <p class="op-sub">${esc(when)}</p>
    <div class="op-stars" role="radiogroup" aria-label="Puntuación">
      ${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="false" aria-label="${n} ${n === 1 ? 'estrella' : 'estrellas'}: ${LABELS[n]}" data-n="${n}">${STAR}</button>`).join('')}
    </div>
    <div class="op-label" data-label>Toca las estrellas</div>
    <label class="op-field" for="c">Cuéntanos algo más <span style="font-weight:500;color:var(--dim)">(si quieres)</span></label>
    <textarea id="c" name="comment" maxlength="1000" placeholder="¿Qué te gustó? ¿Qué mejorarías?"></textarea>
    <label class="op-check"><input type="checkbox" name="public_ok"><span>Pueden mostrar mi opinión en su web con mi nombre e inicial (${esc(d.public_name)})</span></label>
    <button class="op-btn" type="submit" disabled>Enviar mi opinión</button>
    <p class="op-err" data-err></p>
    <p class="op-priv">Tu opinión y tus datos solo los ve ${esc(d.business.name)}. Este enlace es solo para tu visita.</p>
  </form>`;
  const f = root.querySelector('form');
  const btns = [...f.querySelectorAll('[data-n]')];
  const paint = (n) => btns.forEach((b) => b.classList.toggle('on', Number(b.dataset.n) <= n));
  btns.forEach((b) => {
    b.addEventListener('click', () => {
      stars = Number(b.dataset.n);
      btns.forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      paint(stars);
      f.querySelector('[data-label]').textContent = LABELS[stars];
      f.querySelector('[type=submit]').disabled = false;
    });
    b.addEventListener('mouseenter', () => paint(Number(b.dataset.n)));
    b.addEventListener('mouseleave', () => paint(stars));
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!stars) return;
    const send = f.querySelector('[type=submit]');
    send.disabled = true; send.textContent = 'Enviando…';
    const comment = f.elements.comment.value.trim();
    try {
      const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stars, comment, public_ok: f.elements.public_ok.checked }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'No se ha podido enviar. Inténtalo de nuevo.');
      thanks(d, stars, comment);
    } catch (err) {
      f.querySelector('[data-err]').textContent = err.message;
      send.disabled = false; send.textContent = 'Enviar mi opinión';
    }
  });
}

(async () => {
  try {
    const res = await fetch(api);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return message('Enlace no disponible', d.error || 'Este enlace no es válido o ha caducado.');
    document.title = `Tu opinión · ${d.business.name}`;
    if (d.done) thanks(d, d.done.stars, d.done.comment);
    else form(d);
  } catch {
    message('Sin conexión', 'No hemos podido cargar la página. Comprueba tu conexión y vuelve a abrir el enlace.');
  }
})();
