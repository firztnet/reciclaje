// Tema del superadministrador: oscuro (por defecto) o claro. Se carga en <head> para fijarlo antes de pintar
// y no parpadear. Cada navegador recuerda su elección. El botón ☀/🌙 de la cabecera lo cambia.
(function () {
  var CLAVE = 'superadmin_modo';
  var raiz = document.documentElement;
  function leer() { try { return localStorage.getItem(CLAVE) === 'claro' ? 'claro' : 'oscuro'; } catch (e) { return 'oscuro'; } }
  function poner(modo) {
    if (modo === 'claro') raiz.dataset.modo = 'claro'; else delete raiz.dataset.modo;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', modo === 'claro' ? '#eef2f8' : '#1a2030');
    var boton = document.getElementById('modoTema');
    if (boton) {
      boton.textContent = modo === 'claro' ? '🌙' : '☀';
      boton.title = modo === 'claro' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro';
    }
  }
  poner(leer());
  document.addEventListener('DOMContentLoaded', function () {
    poner(leer());
    var boton = document.getElementById('modoTema');
    if (!boton) return;
    boton.addEventListener('click', function () {
      var nuevo = leer() === 'claro' ? 'oscuro' : 'claro';
      try { localStorage.setItem(CLAVE, nuevo); } catch (e) { /* sin almacenamiento */ }
      poner(nuevo);
    });
  });
})();
