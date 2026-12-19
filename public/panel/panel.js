// Panel del titular: entra con su correo, elige su clave la primera vez y edita su propia web y sus fotos.
import { $, $$, esc, makeApi, shortDate, toast } from '/shared/ui.js';
import { mountWebEditor } from '/shared/editor.js';

const st = { me: null, tab: 'web' };
const api = makeApi('/api/panel', () => show('login'));

function show(screen) {
  for (const id of ['login', 'first', 'app']) $(`#${id}`).hidden = id !== screen;
  const focus = { login: '#loginForm input[name=email]', first: '#firstForm input[name=current]' }[screen];
  if (focus) $(focus).focus();
}

const setBusiness = (name) => {
  $$('[data-business]').forEach((el) => { el.textContent = name; });
  document.title = `Mi panel · ${name}`;
};

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const error = $('#loginError');
  error.hidden = true;
  try {
    st.me = await api('/login', { method: 'POST', body: { email: f.email.value, password: f.password.value } });
    f.reset();
    enter();
  } catch (err) { error.textContent = err.message; error.hidden = false; }
});

$('#firstForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  const error = $('#firstError');
  error.hidden = true;
  if (f.next.value !== f.again.value) { error.textContent = 'Las dos contraseñas nuevas no coinciden'; error.hidden = false; return; }
  try {
    await api('/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } });
    f.reset();
    st.me = await api('/me');
    toast('Contraseña guardada. ¡Bienvenido a tu panel!');
    enter();
  } catch (err) { error.textContent = err.message; error.hidden = false; }
});

$('#logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); show('login'); });

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  st.tab = b.dataset.tab;
  $$('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  render();
});

function enter() {
  setBusiness(st.me.tenant.name);
  if (st.me.must_change) { show('first'); return; }
  show('app');
  render();
}

// Avisos de Firztnet arriba del panel; cada uno se puede cerrar (se recuerda en este aparato)
function renderNotices() {
  let box = $('#fz-avisos');
  if (!box) { box = document.createElement('div'); box.id = 'fz-avisos'; box.className = 'fz-avisos'; $('#view').before(box); }
  const vistos = JSON.parse(localStorage.getItem('fz-avisos-cerrados') || '[]');
  const lista = (st.me.notices || []).filter((a) => !vistos.includes(a.id));
  const cuando = (a) => {
    const f = (iso) => new Date(iso).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    return a.kind === 'mantenimiento' && a.starts_at ? `Desde el ${f(a.starts_at)} hasta el ${f(a.ends_at)}.` : '';
  };
  const ico = { mantenimiento: '🛠️', aviso: '📣', novedad: '✨' };
  box.innerHTML = lista.map((a) => `<div class="fz-aviso ${esc(a.kind)}"><span class="ico">${ico[a.kind] || '📣'}</span><div><strong>${esc(a.title)}</strong>${a.body ? `<p>${esc(a.body)}</p>` : ''}${cuando(a) ? `<p class="cuando">${esc(cuando(a))}</p>` : ''}</div><button type="button" class="x" data-cerrar="${a.id}" aria-label="Cerrar aviso">×</button></div>`).join('');
  box.querySelectorAll('[data-cerrar]').forEach((b) => b.addEventListener('click', () => {
    localStorage.setItem('fz-avisos-cerrados', JSON.stringify([...vistos, Number(b.dataset.cerrar)].slice(-50)));
    renderNotices();
  }));
}

function render() {
  window.scrollTo(0, 0);
  renderNotices();
  const view = $('#view');
  if (st.tab === 'cuenta') return renderAccount(view);
  if (st.tab === 'ayuda') return renderHelp(view);
  if (st.tab === 'resenas') return renderReviews(view);
  if (st.tab === 'tarjeta') return renderCard(view);
  const a = st.me.tenant.access;
  view.innerHTML = `${a.state === 'prueba' && a.days_left !== null
    ? `<div class="banner">Estás en el periodo de prueba: ${a.days_left === 0 ? 'termina hoy' : `quedan ${a.days_left} día${a.days_left === 1 ? '' : 's'}`}. Para seguir después, habla con quien te hizo la web.</div>` : ''}
    <div data-editor></div>`;
  mountWebEditor($('[data-editor]', view), {
    web: st.me.web,
    photos: st.me.photos,
    sharedPhotos: st.me.shared_photos,
    intro: 'Cambia lo que quieras y pulsa «Guardar la web» abajo del todo. Puedes subir fotos desde el móvil.',
    photoUrl: (ref) => `/${ref}`,
    save: async (body) => { st.me.web = (await api('/web', { method: 'PUT', body })).web; },
    upload: async (blob) => {
      const p = await api('/photos', { method: 'POST', photo: blob });
      st.me.photos = [p, ...st.me.photos];
      return p;
    },
    remove: async (p) => {
      await api(`/photos/${p.id}`, { method: 'DELETE' });
      st.me.photos = st.me.photos.filter((x) => x.id !== p.id);
    },
  });
}

function renderAccount(view) {
  const a = st.me.tenant.access;
  view.innerHTML = `<div class="pf-head"><h1>Mi cuenta</h1></div>
    <form class="panel account" data-pass>
      <h2>Cambiar contraseña</h2>
      <p class="muted small">${esc(st.me.name)} · ${esc(st.me.email)}</p>
      <label class="field"><span>Contraseña actual</span><input name="current" type="password" required autocomplete="current-password"></label>
      <label class="field"><span>Nueva contraseña (mínimo 10 caracteres)</span><input name="next" type="password" required minlength="10" autocomplete="new-password"></label>
      <div><button class="btn primary small">Guardar contraseña</button></div>
    </form>
    <p class="muted small mt">Tu servicio: ${a.state === 'prueba' ? `en prueba hasta el ${shortDate(st.me.tenant.trial_ends)}` : 'activo'}.</p>`;
  $('[data-pass]', view).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    try {
      await api('/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } });
      toast('Contraseña cambiada. Se han cerrado tus otras sesiones.');
      f.reset();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ---------- Extras de Firztnet Central: Reseñas y Tarjeta digital ---------- */

const offExtra = (view, title, text) => {
  view.innerHTML = `<div class="pf-head"><h1>${title}</h1></div><div class="panel extra-off"><p>${text}</p>
    <p class="muted small">Es un extra: pídeselo a Firztnet (en «Mi cuenta» tienes cómo contactar) y se activa al momento.</p></div>`;
};
const stars = (n) => `<span class="stars">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;

async function renderReviews(view) {
  if (!st.me.modules?.resenas) {
    offExtra(view, 'Reseñas', 'Con el extra <b>Reseñas</b> mandas a tus clientes por WhatsApp un enlace para que puntúen tu servicio en 30 segundos. Aquí ves todas sus opiniones y les invitas a publicarla también en Google, que es lo que más clientes trae.');
    return;
  }
  view.innerHTML = '<p class="muted">Cargando…</p>';
  let d;
  try { d = await api('/resenas'); } catch (err) { view.innerHTML = `<p class="form-error">${esc(err.message)}</p>`; return; }
  const s = d.summary;
  const max = Math.max(1, ...s.by_stars);
  view.innerHTML = `<div class="pf-head"><h1>Reseñas</h1></div>
    <div class="rv-grid">
      <div>
        <section class="panel">
          <h2>Pedir opinión</h2>
          <form class="rv-ask" data-ask>
            <label class="field"><span>Nombre del cliente</span><input name="name" required maxlength="60" autocomplete="off"></label>
            <label class="field"><span>Su móvil</span><input name="phone" type="tel" required maxlength="20" autocomplete="off"></label>
            <div><button class="btn primary">⭐ Pedir reseña por WhatsApp</button></div>
          </form>
          <p class="muted small">Se abre WhatsApp con el mensaje ya escrito y un enlace solo para ese cliente. Tú solo pulsas «Enviar».</p>
          ${d.google_url ? '' : '<p class="banner small">Para que también la publiquen en Google, pon el enlace de tu ficha de Google en «Mi web» → Google.</p>'}
        </section>
        <section class="panel">
          <h2>Resumen</h2>
          <div class="rv-avg"><b>${s.avg === null ? '—' : String(s.avg).replace('.', ',')}</b><span>${s.avg ? stars(Math.round(s.avg)) : ''}<small class="muted">${s.n} opinión${s.n === 1 ? '' : 'es'}</small></span></div>
          ${[5, 4, 3, 2, 1].map((n) => `<div class="rv-bar"><span>${n} ★</span><i><em data-w="${(s.by_stars[n - 1] / max) * 100}"></em></i><span>${s.by_stars[n - 1]}</span></div>`).join('')}
          <p class="muted small">${s.sent} enlaces enviados · ${s.opened} abiertos · ${s.google} fueron a Google</p>
        </section>
      </div>
      <section class="panel">
        <h2>Opiniones</h2>
        ${d.reviews.map((r) => `<article class="rv-item"><div><strong>${esc(r.name)}</strong> ${stars(r.stars)}</div>
          <small class="muted">${shortDate(r.date.slice(0, 10))}${r.google ? ' · fue a Google' : ''}${r.public_ok ? ' · se puede mostrar en tu web' : ''}</small>
          ${r.comment ? `<p>«${esc(r.comment)}»</p>` : ''}</article>`).join('') || '<p class="muted">Aún no hay opiniones. Pide la primera cuando termines una recogida.</p>'}
      </section>
    </div>`;
  view.querySelectorAll('[data-w]').forEach((el) => { el.style.width = `${el.dataset.w}%`; });   // por JS: el panel no admite estilos en línea
  $('[data-ask]', view).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const body = { name: f.name.value, phone: f.phone.value };
    let out;
    try { out = await api('/resenas/pedir', { method: 'POST', body }); } catch (err) {
      if (!/Ya nos dejó su opinión/.test(err.message) || !confirm(err.message)) { if (!/Ya nos dejó/.test(err.message)) toast(err.message, 'error'); return; }
      try { out = await api('/resenas/pedir', { method: 'POST', body: { ...body, again: true } }); } catch (err2) { toast(err2.message, 'error'); return; }
    }
    window.open(out.whatsapp_url, '_blank', 'noopener');
    toast('Se ha abierto WhatsApp con el mensaje');
    f.reset();
    renderReviews(view);
  });
}

function renderCard(view) {
  if (!st.me.modules?.tarjeta) {
    offExtra(view, 'Tarjeta digital', 'Con el extra <b>Tarjeta digital</b> tienes una tarjeta de visita para el móvil: llamar, WhatsApp, guardar tu contacto, horario, servicios y zonas, con su QR para la furgoneta y los carteles.');
    return;
  }
  const url = `${location.origin}/tarjeta`;
  view.innerHTML = `<div class="pf-head"><h1>Tarjeta digital</h1></div>
    <div class="rv-grid">
      <section class="panel card-qr"><img src="/api/publico/qr-tarjeta.svg" alt="QR de tu tarjeta digital" width="220" height="220">
        <a class="btn primary" href="/tarjeta" target="_blank" rel="noopener">Abrir mi tarjeta</a></section>
      <section class="panel">
        <h2>Tu tarjeta de visita en el móvil</h2>
        <p>Llamar, <b>pedir recogida por WhatsApp</b>, guardar tu contacto, horario, servicios y zonas. Sale de tu web, así que se actualiza sola cuando cambias algo en «Mi web».</p>
        <p class="muted small">Dirección: <b>${esc(url)}</b></p>
        <div class="card-actions"><button class="btn small" data-copy>Copiar enlace</button>
          <a class="btn small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`Te dejo nuestra tarjeta: ${url}`)}">Enviar por WhatsApp</a></div>
        <p class="muted small">Pon el QR en la furgoneta y en tus carteles, y el enlace en tu ficha de Google.</p>
      </section>
    </div>`;
  $('[data-copy]', view).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); toast('Enlace copiado'); } catch { toast('No se pudo copiar', 'error'); }
  });
}

/* ---------- Pedir ayuda a Firztnet ---------- */

const HELP_TYPES = [['web', '🌐', 'Mi web'], ['fotos', '📷', 'Fotos'], ['acceso', '🔑', 'No puedo entrar'], ['datos', '✏️', 'Cambiar datos'], ['otro', '💬', 'Otra cosa']];
const HELP_STATE = { nueva: ['Recibida', 'new'], en_curso: ['En marcha', 'doing'], resuelta: ['Resuelta', 'done'] };
const when = (iso) => new Date(iso).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function renderHelp(view) {
  view.innerHTML = '<p class="muted">Cargando…</p>';
  let data = { enabled: false, requests: [] };
  try { data = await api('/ayuda'); } catch (err) { view.innerHTML = `<p class="form-error">${esc(err.message)}</p>`; return; }
  if (!data.enabled) {
    view.innerHTML = '<div class="pf-head"><h1>Pedir ayuda</h1></div><div class="panel"><p>La ayuda desde el panel todavía no está activada. Llama o escribe a quien te hizo la web y te atendemos.</p></div>';
    return;
  }
  view.innerHTML = `<div class="pf-head"><h1>Pedir ayuda</h1></div>
    <form class="panel help-form" data-help>
      <p class="muted small">Cuéntanos qué necesitas y te contestamos lo antes posible. La respuesta te aparece aquí mismo.</p>
      ${data.offline ? '<p class="banner">Ahora no se pueden ver tus peticiones anteriores, pero puedes enviar una nueva.</p>' : ''}
      <div class="help-types">${HELP_TYPES.map(([id, ico, label], i) => `<label class="help-type"><input type="radio" name="type" value="${id}" ${i === 0 ? 'checked' : ''}><span><b>${ico}</b>${label}</span></label>`).join('')}</div>
      <label class="field"><span>Cuéntanos qué pasa</span><textarea name="message" rows="3" maxlength="1000" required placeholder="Por ejemplo: quiero cambiar el teléfono de la web y añadir una foto nueva"></textarea></label>
      <label class="field"><span>Teléfono para llamarte</span><input name="phone" type="tel" maxlength="30"></label>
      <label class="help-urgent"><input type="checkbox" name="urgent"> <span><strong>Es urgente</strong> · la web no funciona o no puedo trabajar</span></label>
      <div><button class="btn primary">Enviar a Firztnet</button></div>
    </form>
    ${data.requests.length ? `<div class="panel help-history"><h2>Tus peticiones</h2>${data.requests.map((r) => {
      const [label, cls] = HELP_STATE[r.estado] ?? HELP_STATE.nueva;
      return `<article class="help-item"><div class="help-item-top"><strong>${esc(r.referencia)}</strong><span class="help-state ${cls}">${label}</span></div>
        <p>${esc(r.mensaje)}</p><small class="muted">${when(r.fecha)}</small>
        ${r.respuesta ? `<div class="help-answer"><span>Firztnet responde</span>${esc(r.respuesta)}</div>` : ''}</article>`;
    }).join('')}</div>` : ''}`;
  $('[data-help]', view).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const button = $('button.primary', f);
    button.disabled = true;
    try {
      const res = await api('/ayuda', { method: 'POST', body: { type: f.type.value, message: f.message.value, phone: f.phone.value, urgent: f.urgent.checked } });
      toast(`Firztnet ya tiene tu petición ${res.referencia}. Te contestaremos lo antes posible.`);
      renderHelp(view);
    } catch (err) { toast(err.message, 'error'); button.disabled = false; }
  });
}

(async () => {
  try { st.me = await api('/me'); enter(); } catch { show('login'); }
})();
