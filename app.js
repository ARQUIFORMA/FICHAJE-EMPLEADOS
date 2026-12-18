/* app.js — PWA de fichaje (v17: registro de jornada modelo «Mañana / Tarde») */
/* La versión debe coincidir con VERSION_APP de Code.gs y con version.json */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG;
  var S = { token: null, adminToken: null, usuario: null, sede: null, estado: 'FUERA', permitidos: ['ENTRADA'],
            precisionMax: 100, pos: null, geo: null, timerGps: null, offset: 0, empleados: [], sedesLista: [], ajustes: null,
            calMes: null, calDatos: null, empresas: [], filtro: '', logosEmp: {}, logoDestino: null };
  var $ = function (id) { return document.getElementById(id); };
  var ETQ = { ENTRADA: 'Entrada', INICIO_PAUSA: 'Inicio pausa', FIN_PAUSA: 'Fin pausa', SALIDA: 'Salida',
              INICIO_ALMUERZO: 'Inicio almuerzo', FIN_ALMUERZO: 'Fin almuerzo', INICIO_COMIDA: 'Inicio comida', FIN_COMIDA: 'Fin comida' };
  var TIPOS_ELEGIBLES = ['ENTRADA', 'INICIO_ALMUERZO', 'FIN_ALMUERZO', 'INICIO_COMIDA', 'FIN_COMIDA', 'SALIDA'];
  var HORA_COMIDA = 13; // antes de las 13:00 es almuerzo (cuenta como trabajo); desde las 13:00, comida
  /** Etiqueta de un fichaje: la del servidor si la trae; si no, por la hora (almuerzo antes de las 13:00). */
  function etq(f) {
    if (f.etiqueta) return f.etiqueta;
    if (f.tipo === 'INICIO_PAUSA' || f.tipo === 'FIN_PAUSA') {
      var h = f.fechaHora ? new Date(f.fechaHora).getHours() : Number(String(f.hora || '0').split(':')[0]);
      return (f.tipo === 'INICIO_PAUSA' ? 'Inicio ' : 'Fin ') + (h < HORA_COMIDA ? 'almuerzo' : 'comida');
    }
    return ETQ[f.tipo] || f.tipo;
  }
  /** Para elegir en los formularios: «Inicio pausa» de un fichaje ya guardado → almuerzo o comida. */
  function tipoConNombre(f) {
    var e = etq(f).toUpperCase().replace(' ', '_');
    return TIPOS_ELEGIBLES.indexOf(e) >= 0 ? e : f.tipo;
  }
  function validarTipoHora(tipo, hora) {
    var h = Number(String(hora || '0').split(':')[0]);
    if (tipo === 'INICIO_ALMUERZO' && h >= HORA_COMIDA) return 'El almuerzo empieza antes de las 13:00. A partir de esa hora es la comida.';
    if (tipo === 'INICIO_COMIDA' && h < HORA_COMIDA) return 'La comida empieza a partir de las 13:00. Antes es el almuerzo.';
    return '';
  }
  var EST = { FUERA: 'Fuera de jornada', DENTRO: 'Trabajando', PAUSA: 'En pausa' };
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  // ---------- Utilidades ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add('hidden'); }, ms || 4500);
  }
  function cargando(on, txt) { $('cargando').classList.toggle('hidden', !on); $('cargando-txt').textContent = txt || ''; }
  function hoyISO() { var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
  function hora(iso) { return new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); }
  function fechaLarga(iso) { return new Date(iso).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }); }
  function num(v) { return Number(String(v).trim().replace(',', '.')); }
  function radioSede() { return S.sede ? S.sede.radio : 100; }
  function nombreEmpresa(id) { var e = S.empresas.filter(function (x) { return x.id === id; })[0]; return e ? e.nombre : ''; }
  function multiempresa() { return S.empresas.length > 1; }
  function deFiltro(u) { return !S.filtro || u.idEmpresa === S.filtro; }
  /** Empresa de un email (según la lista de empleados cargada). */
  function empDe(email) {
    if (!S.empleados) return null;
    if (!S.mapaEmp || S.mapaEmpDe !== S.empleados) {
      S.mapaEmp = {}; S.mapaEmpDe = S.empleados;
      S.empleados.forEach(function (u) { S.mapaEmp[String(u.email).toLowerCase()] = u.idEmpresa; });
    }
    return S.mapaEmp[String(email || '').toLowerCase()];
  }
  /** Copia de la respuesta con sus listas filtradas por la empresa elegida (sin volver a preguntar al servidor). */
  function porEmpresa(r, claves) {
    if (!S.filtro || !S.empleados) return r;
    var c = Object.assign({}, r);
    claves.forEach(function (k) {
      if (Array.isArray(r[k])) c[k] = r[k].filter(function (x) { var e = x.idEmpresa || empDe(x.email); return !e || e === S.filtro; });
    });
    return c;
  }
  function actualizarEmpresas(lista) {
    if (!lista) return;
    S.empresas = lista;
    var sel = $('adm-empresa'), previo = S.filtro;
    sel.innerHTML = '<option value="">Todas las empresas</option>' + lista.map(function (e) {
      return '<option value="' + esc(e.id) + '">' + esc(e.nombre) + (e.activa ? '' : ' (inactiva)') + '</option>';
    }).join('');
    sel.value = lista.some(function (e) { return e.id === previo; }) ? previo : '';
    S.filtro = sel.value;
    $('adm-filtro').classList.toggle('hidden', !multiempresa());
  }
  function exigeOficina() { return S.usuario && S.usuario.perfil === 'Oficina' && S.usuario.exigeOficina !== false; }
  var TIPOS_CAL = { FESTIVO: 'Festivo', VACACIONES: 'Vacaciones', BAJA: 'Baja médica', ASUNTOS_PROPIOS: 'Asuntos propios', PERMISO: 'Permiso' };
  function fechaCorta(f) { var p = f.split('-'); return Number(p[2]) + '/' + Number(p[1]) + '/' + p[0]; }
  function msgFueraRango() { return 'Te encuentras fuera del rango de la oficina (' + radioSede() + ' m). No puedes fichar en modalidad presencial'; }

  function opcionesMeses(sel, n) {
    var d = new Date(), html = '';
    for (var i = 0; i < n; i++) {
      var y = d.getFullYear(), m = d.getMonth() + 1;
      var v = y + '-' + ('0' + m).slice(-2);
      html += '<option value="' + v + '">' + MESES[m - 1].charAt(0).toUpperCase() + MESES[m - 1].slice(1) + ' ' + y + '</option>';
      d.setDate(1); d.setMonth(d.getMonth() - 1);
    }
    sel.innerHTML = html;
  }

  // Identificador propio de este navegador/ordenador (para el perfil «Ordenador»). No contiene datos personales.
  var EQUIPO = (function () {
    try {
      var e = localStorage.getItem('fichaje_equipo');
      if (!e) {
        var a = new Uint8Array(24); crypto.getRandomValues(a);
        e = Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
        localStorage.setItem('fichaje_equipo', e);
      }
      return e;
    } catch (err) { return ''; }
  })();
  function descripcionEquipo() {
    var ua = navigator.userAgent, so = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) && !/Mobile/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Linux/.test(ua) ? 'Linux' : 'Equipo';
    var nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'navegador';
    return so + ' · ' + nav;
  }
  var APP_V = 25;
  /** Botón de pausa: almuerzo antes de las 13:00 (si está activado en Ajustes) o comida desde las 13:00. */
  function pintarPausa() {
    var bp = $('b-pausa'); if (!bp) return;
    var esAlmuerzo = new Date(Date.now() + (S.offset || 0)).getHours() < HORA_COMIDA, ultimo = S.ultimoPausa;
    if (S.estado === 'DENTRO' && esAlmuerzo && S.almuerzo === false) bp.classList.add('hidden');
    else if (S.estado === 'DENTRO') { bp.textContent = esAlmuerzo ? 'Iniciar almuerzo' : 'Iniciar comida'; bp.dataset.tipo = 'INICIO_PAUSA'; bp.classList.remove('hidden'); }
    else if (S.estado === 'PAUSA') { bp.textContent = 'Terminar ' + (ultimo && new Date(ultimo.fechaHora).getHours() < HORA_COMIDA ? 'almuerzo' : 'comida') + ' y volver al trabajo'; bp.dataset.tipo = 'FIN_PAUSA'; bp.classList.remove('hidden'); }
    else bp.classList.add('hidden');
  }
  setInterval(pintarPausa, 60000); // a las 13:00 aparece «Iniciar comida» sin recargar
  var enVuelo = 0;
  function barra(d) { enVuelo = Math.max(0, enVuelo + d); $('barra').classList.toggle('hidden', !enVuelo); }
  function api(payload) {
    if (!navigator.onLine) return Promise.reject(new Error('Sin conexión a Internet.'));
    barra(1);
    if (S.token && !payload.token) payload.token = S.token;
    payload.v = APP_V;
    if (EQUIPO && (payload.action === 'estado' || payload.action === 'fichar' || payload.action === 'solicitarEquipo' || payload.action === 'responderConfirmacion')) payload.equipo = EQUIPO;
    if (payload.action.indexOf('admin') === 0 && payload.action !== 'adminUnlock') payload.adminToken = S.adminToken;
    return fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('Servidor no disponible (' + r.status + ').'); return r.json(); })
      .then(function (j) {
        if (!j.ok) {
          if (j.codigo === 'SESION') cerrarSesionLocal();
          if (j.codigo === 'ADMIN_BLOQUEADO') bloquearAdmin();
          if (j.codigo === 'MANTENIMIENTO') mostrarBloqueo('mantenimiento', j.error);
          if (j.codigo === 'ACTUALIZAR') mostrarBloqueo('actualizar', j.error);
          throw new Error(j.error || 'Error desconocido');
        }
        return j;
      })
      .finally(function () { barra(-1); });
  }

  /** Pinta al instante la última respuesta guardada y, cuando llega la nueva, vuelve a pintar. */
  function apiCache(payload, pintar) {
    var p = {}; Object.keys(payload).forEach(function (k) { if (k !== 'token' && k !== 'adminToken') p[k] = payload[k]; });
    var clave = 'fc|' + (payload.action.indexOf('admin') === 0 ? 'a|' : 'u|') + ((S.usuario && S.usuario.email) || '') + '|' + JSON.stringify(p);
    var c = null;
    try { c = JSON.parse(localStorage.getItem(clave) || 'null'); } catch (e) { /* */ }
    if (c) { try { pintar(c, true); } catch (e) { /* */ } }
    return api(payload).then(function (r) {
      try { localStorage.setItem(clave, JSON.stringify(r)); } catch (e) { limpiarCache(); }
      pintar(r, false); return r;
    });
  }
  function limpiarCache(soloAdmin) {
    try {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf(soloAdmin ? 'fc|a|' : 'fc|') === 0) localStorage.removeItem(k); });
    } catch (e) { /* */ }
  }

  function descargar(nombre, blob) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = nombre;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  function descargarBase64(r, tipo) {
    var bin = atob(r.base64), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    descargar(r.nombreArchivo, new Blob([bytes], { type: tipo }));
  }
  function descargarXlsx(r) { descargarBase64(r, r.mime || (/\.pdf$/i.test(r.nombreArchivo) ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')); }

  function abrirModal(html) { $('modal-hoja').innerHTML = html; $('modal').classList.remove('hidden'); }
  function cerrarModal() { S.modalFijo = false; $('modal').classList.add('hidden'); $('modal-hoja').innerHTML = ''; }
  $('modal').addEventListener('click', function (e) { if (e.target.id === 'modal' && !S.modalFijo) cerrarModal(); });

  // ---------- Navegación ----------
  function mostrar(vista) {
    ['v-login', 'v-fichar', 'v-historial', 'v-vacaciones', 'v-admin', 'v-ajustes', 'v-coches'].forEach(function (v) { $(v).classList.toggle('hidden', v !== vista); });
    var enCoches = vista === 'v-coches';
    document.body.classList.toggle('en-coches', enCoches);
    $('h-volver').classList.toggle('hidden', !enCoches);
    $('h-perfil').classList.toggle('hidden', enCoches || !S.usuario);
    if (enCoches) abrirCoches(); else if ($('coches-frame')) $('coches-frame').classList.add('hidden');
    document.querySelectorAll('nav button').forEach(function (b) { b.classList.toggle('activo', b.dataset.v === vista); });
    if (vista === 'v-historial') cargarHistorial();
    if (vista === 'v-vacaciones') abrirSolTab(S.solTab || 'sol-vac');
    if (vista === 'v-ajustes') { cargarMisNominas(); cargarMiHorario(); }
    if (vista === 'v-admin') {
      if (S.adminToken) { if ($('adm-contenido').classList.contains('hidden')) abrirAdminUI(); else abrirPanel(S.panelActual || 'p-hoy'); }
      else setTimeout(function () { $('adm-pin').focus(); }, 50);
    }
  }
  document.querySelectorAll('nav button').forEach(function (b) { b.addEventListener('click', function () { mostrar(b.dataset.v); }); });

  // ---------- Coches: la app de reservas va dentro de esta, con la misma sesión ----------
  var COCHES_URL = CFG.COCHES_URL || 'https://arquiforma.github.io/RESERVAR-COCHES/';
  function abrirCoches(seccion) {
    var f = $('coches-frame');
    // Coches lee la sesión de Fichaje de este navegador: se la dejamos al día antes de abrirla
    if (S.token) guardarToken(S.token);
    if (f && f.dataset.sesion !== String(S.token || '')) { f.remove(); f = null; } // otra persona o sesión renovada: se recarga
    if (!f) {
      f = document.createElement('iframe');
      f.id = 'coches-frame'; f.title = 'Coches';
      f.setAttribute('allow', 'camera; geolocation');
      f.src = COCHES_URL + '?embebida=1#' + (seccion || 'llaves');
      f.dataset.sesion = String(S.token || '');
      f.addEventListener('load', function () { enviarSesionCoches(f); });
      document.body.appendChild(f);
    } else if (seccion) {
      try { f.contentWindow.location.hash = seccion; } catch (e) { f.src = COCHES_URL + '?embebida=1#' + seccion; }
    }
    colocarCoches(f);
    f.classList.remove('hidden');
  }
  /** Le pasa a Coches la sesión directamente (no depende del almacenamiento del navegador, que en iPhone puede ir aparte). */
  function enviarSesionCoches(f) {
    try { f.contentWindow.postMessage({ tipo: 'fichaje-sesion', token: S.token || '', api: CFG.API_URL }, new URL(COCHES_URL, location.href).origin); } catch (e) { /* */ }
  }
  window.addEventListener('message', function (e) {
    var f = $('coches-frame');
    if (f && e.source === f.contentWindow && e.data && e.data.tipo === 'coches-pide-sesion') enviarSesionCoches(f);
  });
  $('h-volver').addEventListener('click', function () { mostrar('v-fichar'); });
  function colocarCoches(f) {
    var top = document.querySelector('header').offsetHeight;
    f.style.top = top + 'px';
    f.style.height = (window.innerHeight - top) + 'px';
  }
  window.addEventListener('resize', function () { var f = $('coches-frame'); if (f) colocarCoches(f); });
  /** Deja a la app de coches (mismo dominio) la sesión y la dirección del servidor de Fichaje. */
  function compartirSesion() {
    try {
      localStorage.setItem('fichaje_api', CFG.API_URL);
      localStorage.setItem('fichaje_url', location.href.split('#')[0].split('?')[0]);
    } catch (e) { /* */ }
  }

  // ---------- Sesión ----------
  function guardarToken(t) { try { localStorage.setItem('fichaje_token', t); } catch (e) { /* */ } }
  function leerToken() { try { return localStorage.getItem('fichaje_token'); } catch (e) { return null; } }
  function cerrarSesionLocal() {
    try { localStorage.removeItem('fichaje_token'); localStorage.removeItem('fichaje_estado'); localStorage.removeItem('fichaje_adm'); } catch (e) { /* */ }
    limpiarCache();
    S.provisional = false;
    S.token = null; S.adminToken = null; pararGps();
    S.nConf = 0; S.pendAdmin = 0; numeroIcono();
    var cf = $('coches-frame'); if (cf) cf.remove();
    $('nav').classList.add('hidden'); $('h-perfil').classList.add('hidden');
    $('h-titulo').textContent = 'Fichaje'; $('h-sub').textContent = CFG.EMPRESA || 'Registro de jornada';
    mostrar('v-login');
  }
  $('f-login').addEventListener('submit', function (ev) {
    ev.preventDefault(); cargando(true);
    api({ action: 'login', email: $('i-email').value.trim(), pin: $('i-pin').value.trim() })
      .then(function (r) { S.token = r.token; guardarToken(r.token); $('i-pin').value = ''; return iniciar(); })
      .catch(function (e) { toast(e.message); })
      .finally(function () { cargando(false); });
  });
  $('b-salir').addEventListener('click', function () { api({ action: 'logout' }).catch(function () {}).finally(cerrarSesionLocal); });

  // ---------- Pantalla principal ----------
  function guardarEstadoLocal(r) { try { localStorage.setItem('fichaje_estado', JSON.stringify(r)); } catch (e) { /* */ } }
  function leerEstadoLocal() { try { return JSON.parse(localStorage.getItem('fichaje_estado') || 'null'); } catch (e) { return null; } }
  /** Pinta al instante con lo último conocido; el botón de fichar espera al estado real del servidor. */
  function iniciarDesdeCache() {
    var r = leerEstadoLocal();
    if (!r || !r.usuario) return false;
    S.provisional = true;
    pintarInicio(r, true);
    return true;
  }
  function iniciar() {
    return api({ action: 'estado' }).then(function (r) {
      guardarEstadoLocal(r);
      var yaPintado = S.provisional;
      S.provisional = false;
      pintarInicio(r, false, yaPintado);
    });
  }
  function pintarInicio(r, provisional, yaPintado) {
    { // eslint-disable-line no-lone-blocks
      S.usuario = r.usuario; S.sede = r.sede; S.precisionMax = r.precisionMax;
      compartirSesion();
      if (!provisional) S.offset = new Date(r.horaServidor).getTime() - Date.now();
      S.almuerzo = r.almuerzo !== false; // antes de pintar los botones: si el almuerzo está desactivado no se ofrece
      aplicarEstado(r.estado, r.permitidos, r.ultimo);
      $('h-titulo').textContent = r.usuario.nombre;
      $('h-sub').textContent = r.empresa || CFG.EMPRESA || '';
      var p = $('h-perfil'); p.textContent = r.usuario.perfil; p.className = 'perfil ' + r.usuario.perfil;
      $('nav').classList.remove('hidden');
      $('nav-admin').classList.toggle('hidden', !r.usuario.esAdmin);
      $('nav-coches').classList.toggle('hidden', !r.cochesUnico);
      S.nominasActivas = !!r.nominasActivas;
      S.almuerzo = r.almuerzo !== false;
      quitarBloqueo(); avisosAdminVersion(r);
      S.equipo = r.equipo || null;
      aplicarModulos(r.modulos);
      $('yo-nominas').classList.toggle('hidden', !S.nominasActivas);
      $('aj-nombre').textContent = r.usuario.nombre; $('aj-email').textContent = r.usuario.email;
      $('aj-perfil').textContent = r.usuario.perfil; $('aj-sede').textContent = r.sede ? r.sede.nombre + ' (radio ' + r.sede.radio + ' m)' : '—';
      $('aviso-jornada').innerHTML = r.jornadaAbierta
        ? '<div class="aviso warn">Tu jornada del ' + esc(fechaCorta(r.jornadaAbierta.fecha)) + ' quedó sin ' +
          (r.jornadaAbierta.tipo === 'INICIO_PAUSA' ? 'terminar la pausa' : 'fichar la salida') + '.' +
          '<div style="margin-top:8px"><button class="btn sec peq" id="b-pedir-corr">Pedir la corrección</button></div></div>'
        : '';
      if ($('b-pedir-corr')) $('b-pedir-corr').addEventListener('click', function () {
        var ja = r.jornadaAbierta;
        mostrar('v-vacaciones'); abrirSolTab('sol-cor');
        $('co-fecha').value = ja.fecha; itemsCorreccion([{ tipo: ja.tipo === 'INICIO_PAUSA' ? 'FIN_COMIDA' : 'SALIDA', hora: '' }]);
        if (ja.tipo !== 'INICIO_PAUSA') { var d = new Date(ja.fecha + 'T12:00:00').getDay(); $('co-items').querySelector('.co-hora').value = d === 5 ? '14:00' : '17:30'; }
      });
      if (!provisional) { S.esSuper = !!r.superadmin; if (S.esSuper) S.pendAdmin = r.pendientesAdmin || 0; }
      pintarAvisoConfirmar(r.confirmaciones || 0, provisional);
      S.push = r.push || { activo: false }; S.horarioHoy = r.horarioHoy || '';
      $('aviso-modalidad').innerHTML = r.modalidadHoy ? '<div class="aviso info">' + (r.modalidadHoy === 'TELETRABAJO'
        ? 'Hoy tienes <b>teletrabajo</b>: puedes fichar desde casa, sin ubicación.' : 'Hoy tienes <b>obra / trabajo fuera</b>: puedes fichar sin estar en la oficina.') + '</div>' : '';
      if (!provisional) { pintarAvisos(); refrescarAvisos(); }
      cargarLogo(r.logoVer);
      if (!provisional && !yaPintado) prepararGeo();
      else if (provisional) { S.geo = null; actualizarBoton(); }
      else actualizarBoton();
      if (yaPintado) return; // ya estaba en pantalla: solo se refrescan los datos
      var h = location.hash.slice(1);
      if (r.cochesUnico && (h === 'coches' || h === 'llaves' || h === 'reservar')) { mostrar('v-coches'); abrirCoches(h === 'coches' ? 'llaves' : h); }
      else mostrar('v-fichar');
    }
  }

  // ---------- Logo ----------
  function pintarLogo(src) {
    var img = $('h-logo');
    if (src) { img.src = src; img.classList.remove('hidden'); } else { img.removeAttribute('src'); img.classList.add('hidden'); }
  }
  function cargarLogo(ver) {
    if (!ver) { pintarLogo(null); try { localStorage.removeItem('fichaje_logo'); } catch (e) { /* */ } return; }
    var guardado = null;
    try { guardado = JSON.parse(localStorage.getItem('fichaje_logo') || 'null'); } catch (e) { /* */ }
    if (guardado && guardado.v === ver) return pintarLogo(guardado.src);
    api({ action: 'logo' }).then(function (r) {
      if (!r.logo) return pintarLogo(null);
      var src = 'data:' + r.logo.mime + ';base64,' + r.logo.base64;
      try { localStorage.setItem('fichaje_logo', JSON.stringify({ v: ver, src: src })); } catch (e) { /* */ }
      pintarLogo(src);
    }).catch(function () {});
  }

  function aplicarEstado(estado, permitidos, ultimo) {
    S.estado = estado; S.permitidos = permitidos;
    var txt = '<b>' + EST[estado] + '</b>';
    if (ultimo && estado !== 'FUERA') txt += ' · desde las ' + hora(ultimo.fechaHora);
    $('estado').innerHTML = txt;
    var b = $('b-principal'), esEntrada = permitidos.indexOf('ENTRADA') >= 0;
    b.className = 'fichar ' + (esEntrada ? 'entrada' : 'salida');
    b.innerHTML = 'Fichar<br>' + (esEntrada ? 'Entrada' : 'Salida') + '<small id="b-principal-sub"></small>';
    b.dataset.tipo = esEntrada ? 'ENTRADA' : 'SALIDA';
    S.ultimoPausa = ultimo;
    pintarPausa();
    actualizarBoton();
    $('c-ultimo').innerHTML = ultimo
      ? '<div class="m">Último fichaje</div><div style="font-size:16px;margin-top:4px"><b>' + esc(etq(ultimo)) + '</b> · ' +
        esc(fechaLarga(ultimo.fechaHora)) + ' a las ' + esc(hora(ultimo.fechaHora)) + '</div>'
      : '<div class="m">Aún no tienes fichajes.</div>';
  }

  function actualizarBoton() {
    var b = $('b-principal'), sub = $('b-principal-sub'), aviso = $('aviso-geo');
    var habilitado = S.permitidos.indexOf(b.dataset.tipo) >= 0;
    aviso.innerHTML = ''; if (sub) sub.textContent = '';
    if (S.estado === 'PAUSA') { habilitado = false; if (sub) sub.textContent = 'Termina la pausa antes'; }
    if (S.provisional) { b.disabled = true; if (sub) sub.textContent = 'Conectando…'; return; }
    if (S.usuario && S.equipo && !S.equipo.autorizado) {
      var pc = S.usuario.perfil === 'Ordenador';
      habilitado = false;
      aviso.innerHTML = S.equipo.pendiente
        ? '<div class="aviso warn">Este ' + (pc ? 'ordenador' : 'dispositivo') + ' está <b>pendiente de autorización</b>. Podrás fichar en cuanto administración lo apruebe.</div>'
        : '<div class="aviso warn">' + (pc ? 'Solo puedes fichar desde tu <b>ordenador de trabajo autorizado</b>. Si estás en él, pide la autorización:'
             : 'Solo puedes fichar desde <b>tus dispositivos autorizados</b>. Si este móvil u ordenador es tuyo, pide la autorización:') +
          '<div style="margin-top:8px"><button class="btn sec peq" id="b-equipo">Autorizar este ' + (pc ? 'ordenador' : 'dispositivo') + '</button></div></div>';
      var be = $('b-equipo');
      if (be) be.addEventListener('click', function () {
        cargando(true);
        api({ action: 'solicitarEquipo', descripcion: descripcionEquipo() }).then(function (k) {
          toast(k.mensaje, 6000); S.equipo.pendiente = true; actualizarBoton();
        }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
      });
    }
    if (exigeOficina() && habilitado) {
      if (!S.sede) { habilitado = false; aviso.innerHTML = '<div class="aviso bad">No tienes oficina asignada. Contacta con administración.</div>'; }
      else if (!S.geo) { habilitado = false; if (sub) sub.textContent = 'Buscando tu ubicación…'; }
      else if (S.geo.motivo === 'FUERA_RANGO') { habilitado = false; aviso.innerHTML = '<div class="aviso bad">' + esc(msgFueraRango()) + '</div>'; }
      else if (S.geo.motivo === 'PRECISION') { habilitado = false; aviso.innerHTML = '<div class="aviso warn">Señal GPS poco precisa (±' + Math.round(S.pos.precision) + ' m). Activa el wifi, acércate a una ventana o espera unos segundos.</div>'; }
      else if (S.geo.dentro) aviso.innerHTML = '<div class="aviso ok">Estás en ' + esc(S.sede.nombre) + ' (a ' + S.geo.distancia + ' m).</div>';
      if (S.geo) $('gps-info').textContent = 'Distancia a la oficina: ' + S.geo.distancia + ' m · precisión ±' + Math.round(S.pos.precision) + ' m · radio permitido ' + S.sede.radio + ' m';
    }
    b.disabled = !habilitado;
  }

  // ---------- GPS ----------
  function prepararGeo() {
    pararGps(); S.geo = null; S.pos = null; $('gps-info').textContent = '';
    var perfil = S.usuario.perfil;
    if (perfil === 'Oficina' && exigeOficina()) { refrescarPosicion(); S.timerGps = setInterval(refrescarPosicion, CFG.INTERVALO_GPS_MS || 15000); }
    else if (perfil === 'Oficina') $('gps-info').textContent = 'Puedes fichar desde cualquier sitio.';
    else if (perfil === 'Obra') $('gps-info').textContent = 'Al fichar se registrará la hora y tu ubicación en ese momento.';
    else if (perfil === 'Ordenador') $('gps-info').textContent = 'Fichas desde tu ordenador de trabajo: se registra solo la hora, sin ubicación.';
    else $('gps-info').textContent = 'Teletrabajo: se registra solo la hora, sin ubicación.';
    actualizarBoton();
  }
  function pararGps() { if (S.timerGps) { clearInterval(S.timerGps); S.timerGps = null; } }
  function refrescarPosicion() {
    if (document.hidden) return;
    Geo.obtenerPosicion({ tiempoMax: 8000, precisionObjetivo: 20 })
      .then(function (pos) { S.pos = pos; S.geo = S.sede ? Geo.validarGeocerca(pos, S.sede, S.precisionMax) : null; actualizarBoton(); })
      .catch(function (e) { S.geo = null; S.pos = null; actualizarBoton(); $('aviso-geo').innerHTML = '<div class="aviso warn">' + esc(e.message) + '</div>'; });
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && S.token && S.usuario) {
      api({ action: 'estado' }).then(function (r) { S.sede = r.sede; aplicarEstado(r.estado, r.permitidos, r.ultimo); }).catch(function () {});
      if (exigeOficina()) refrescarPosicion();
    }
  });

  // ---------- Fichar ----------
  function fichar(tipo) {
    var perfil = S.usuario.perfil;
    cargando(true, perfil === 'Teletrabajo' ? '' : 'Obteniendo ubicación…');
    var obtener = perfil === 'Teletrabajo' ? Promise.resolve(null)
      : (perfil === 'Oficina' && !exigeOficina())
        ? Geo.obtenerPosicion({ tiempoMax: 6000, precisionObjetivo: 50 }).catch(function () { return null; })
        : Geo.obtenerPosicion({ tiempoMax: perfil === 'Obra' ? 12000 : 8000, precisionObjetivo: 20 });
    obtener.then(function (pos) {
      if (exigeOficina()) {
        var v = Geo.validarGeocerca(pos, S.sede, S.precisionMax);
        S.pos = pos; S.geo = v; actualizarBoton();
        if (!v.dentro) throw new Error(v.motivo === 'FUERA_RANGO' ? msgFueraRango() : 'Señal GPS poco precisa. Inténtalo de nuevo en unos segundos.');
      }
      cargando(true, 'Registrando…');
      return api({ action: 'fichar', tipo: tipo, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null,
                   precision: pos ? pos.precision : null, dispositivo: navigator.userAgent });
    }).then(function (r) {
      if (navigator.vibrate) navigator.vibrate(80);
      aplicarEstado(r.estado, r.permitidos, r.fichaje);
      var c = leerEstadoLocal(); if (c) { c.estado = r.estado; c.permitidos = r.permitidos; c.ultimo = r.fichaje; c.jornadaAbierta = null; guardarEstadoLocal(c); }
      toast('✔ ' + etq(r.fichaje) + ' registrada a las ' + hora(r.fichaje.fechaHora));
    }).catch(function (e) { toast(e.message, 6000); })
      .finally(function () { cargando(false); });
  }
  $('b-principal').addEventListener('click', function () { fichar(this.dataset.tipo); });
  $('b-pausa').addEventListener('click', function () { fichar(this.dataset.tipo); });

  function tic() {
    var d = new Date(Date.now() + S.offset);
    $('reloj').textContent = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('fecha').textContent = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  setInterval(tic, 1000); tic();

  // ---------- Historial e informe propio ----------
  opcionesMeses($('h-mes'), 12); // el empleado solo puede descargar los últimos 12 meses
  function cargarHistorial() {
    var ul = $('l-historial'); if (!ul.innerHTML) ul.innerHTML = '<li class="m">Cargando…</li>';
    apiCache({ action: 'historial', limite: 40 }, function (r) {
      if (!r.fichajes.length) { ul.innerHTML = '<li class="m">Sin fichajes todavía.</li>'; return; }
      ul.innerHTML = r.fichajes.map(function (f) {
        var extra = f.maps ? ' · <a href="' + esc(f.maps) + '" target="_blank" rel="noopener">ver mapa</a>' : '';
        var origen = f.origen === 'CORRECCION' ? ' <span class="chip">manual</span>' : '';
        return '<li><div><div class="t">' + esc(etq(f)) + origen + '</div><div class="m">' + esc(fechaLarga(f.fechaHora)) +
               ' · ' + esc(f.modalidad) + extra + '</div></div><div class="t">' + esc(hora(f.fechaHora)) + '</div></li>';
      }).join('');
    }).catch(function (e) { ul.innerHTML = '<li class="m">' + esc(e.message) + '</li>'; });
  }
  $('h-descargar').addEventListener('click', function () {
    cargando(true, 'Generando PDF…');
    api({ action: 'miInforme', mes: $('h-mes').value }).then(descargarXlsx)
      .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  });

  // =================================================================
  // PANEL DE ADMINISTRADOR
  // =================================================================
  function bloquearAdmin() {
    S.adminToken = null;
    try { localStorage.removeItem('fichaje_adm'); } catch (e) { /* */ }
    limpiarCache(true);
    $('adm-contenido').classList.add('hidden'); $('adm-bloqueo').classList.remove('hidden');
  }
  function abrirAdminUI() {
    $('adm-bloqueo').classList.add('hidden'); $('adm-contenido').classList.remove('hidden');
    S.empleadosT = 0;
    abrirPanel(S.panelActual || 'p-hoy'); cargarEmpleados(); actualizarBadge(); cargarAjustes();
  }
  try { S.adminToken = localStorage.getItem('fichaje_adm') || null; } catch (e) { /* */ }
  $('f-admin').addEventListener('submit', function (ev) {
    ev.preventDefault(); cargando(true);
    api({ action: 'adminUnlock', pin: $('adm-pin').value.trim() }).then(function (r) {
      S.adminToken = r.adminToken; $('adm-pin').value = '';
      try { localStorage.setItem('fichaje_adm', r.adminToken); } catch (e) { /* */ }
      abrirAdminUI();
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  });
  $('adm-cerrar').addEventListener('click', function () { bloquearAdmin(); toast('Panel cerrado.'); });

  $('adm-empresa').addEventListener('change', function () {
    S.filtro = this.value;
    pintarListasEmpleados(); // al instante, con los datos que ya hay
    var activo = document.querySelector('#adm-seg button.activo');
    abrirPanel(activo ? activo.dataset.p : 'p-hoy');
    actualizarBadge();
  });

  function abrirPanel(id) {
    S.panelActual = id;
    $('adm-bloqueo').classList.add('hidden'); $('adm-contenido').classList.remove('hidden');
    document.querySelectorAll('#adm-seg button[data-p]').forEach(function (b) { b.classList.toggle('activo', b.dataset.p === id); });
    document.querySelectorAll('.panel').forEach(function (p) { p.classList.toggle('hidden', p.id !== id); });
    if (id === 'p-hoy') { cargarResumen(); cargarAlertas(); }
    if (id === 'p-calendario') cargarEmpleados().then(cargarCalendario);
    if (id === 'p-personal' || id === 'p-corregir' || id === 'p-informes' || id === 'p-nominas') cargarEmpleados();
    if (id === 'p-personal') { limpiarBusquedaAuto(); setTimeout(limpiarBusquedaAuto, 600); if (!S.horarios) cargarHorarios(); }
    if (id === 'p-vacaciones') cargarSolicitudes();
    if (id === 'p-nominas') cargarNominas();
    if (id === 'p-ajustes' || (id === 'p-informes' && !S.ajustes)) cargarAjustes();
    if (id === 'p-extra') cargarHorasExtraAdmin();
    if (id === 'p-corregir') { cargarCorreccionesAdmin(); cargarConfirmacionesAdmin(); }
    if (id === 'p-stats') { if (!$('st-desde').value) rangoStats('mes'); else if (S.stats) cargarStats(); }
    if (id === 'p-incidencias') cargarIncidenciasAdmin();
    if (id === 'p-ajustes') cargarCoches();
  }
  document.querySelectorAll('#adm-seg button[data-p]').forEach(function (b) { b.addEventListener('click', function () { abrirPanel(b.dataset.p); }); });

  // ----- Hoy -----
  $('a-fecha').value = hoyISO();
  $('a-ver').addEventListener('click', cargarResumen);
  function cargarResumen() {
    if (!$('a-filas').innerHTML) $('a-filas').innerHTML = '<div class="m">Cargando…</div>';
    apiCache({ action: 'adminResumen', fecha: $('a-fecha').value }, function (r0) {
      var r = porEmpresa(r0, ['filas']), fl = r.filas;
      var t = { plantilla: fl.length, ficharon: fl.filter(function (f) { return f.fichajes.length; }).length,
                trabajandoAhora: fl.filter(function (f) { return f.estado === 'Trabajando'; }).length, incidencias: fl.filter(function (f) { return f.incidencia; }).length };
      var fest = r0.festivo || (S.filtro && r0.festivosEmp ? r0.festivosEmp[S.filtro] : null);
      $('a-festivo').innerHTML = fest ? '<div class="aviso info">Día festivo: ' + esc(fest) + '</div>' : '';
      $('a-kpis').innerHTML = [['Plantilla', t.plantilla], ['Ficharon', t.ficharon], ['Trabajando', t.trabajandoAhora], ['Incidencias', t.incidencias]]
        .map(function (k) { return '<div class="kpi"><b>' + k[1] + '</b><span>' + k[0] + '</span></div>'; }).join('');
      $('a-filas').innerHTML = r.filas.map(function (f) {
        var mapas = f.fichajes.filter(function (x) { return x.maps; }).map(function (x) {
          return '<a href="' + esc(x.maps) + '" target="_blank" rel="noopener">' + esc(etq(x)) + ' ' + esc(hora(x.fechaHora)) + '</a>' +
                 (x.direccion ? ' (' + esc(x.direccion) + ')' : '');
        }).join('<br>');
        var manual = f.fichajes.some(function (x) { return x.origen === 'CORRECCION'; }) ? ' · <span class="chip">manual</span>' : '';
        var estadoTxt = f.ausencia && !f.fichajes.length ? f.ausencia : f.estado + (f.ausencia ? ' · ' + f.ausencia : '');
        return '<div class="fila-admin"><div class="cab"><b>' + esc(f.nombre) + '</b><span class="perfil ' + esc(f.perfil) + '">' + esc(f.perfil) + '</span></div>' +
          (multiempresa() && !S.filtro ? '<div class="m">' + esc(f.empresa) + '</div>' : '') +
          '<div class="det">' + esc(estadoTxt) + (f.entrada ? ' · ' + esc(f.entrada) + '–' + esc(f.salida || '…') : '') +
          (f.horas ? ' · ' + esc(f.horas) : '') + (f.pausaMin ? ' · pausa ' + f.pausaMin + ' min' : '') +
          (f.extra && f.extra !== '0h 00m' ? ' · <b style="color:var(--bad)">+' + esc(f.extra) + ' extra</b>' : '') + manual +
          (f.incidencia ? ' · <span class="inc">' + esc(f.incidencia) + '</span>' : '') + '</div>' +
          (mapas ? '<div class="det">' + mapas + '</div>' : '') + '</div>';
      }).join('') || '<div class="m">No hay empleados activos.</div>';
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  }

  // ----- Personal -----
  function cargarEmpleados(forzar) {
    if (!forzar && S.empleadosT && Date.now() - S.empleadosT < 120000) return Promise.resolve();
    if (!forzar && S.empleadosP) return S.empleadosP;
    S.empleadosP = api({ action: 'adminUsuarios' }).then(function (r) {
      S.empleadosT = Date.now(); S.empleadosP = null;
      S.empleados = r.usuarios; S.sedesLista = r.sedes;
      actualizarEmpresas(r.empresas);
      pintarListasEmpleados();
    }).catch(function (e) { S.empleadosP = null; toast(e.message); });
    return S.empleadosP;
  }
  function pintarListasEmpleados() {
    if (!S.empleados) return;
    var r = { usuarios: S.empleados };
    (function () {
      pintarEmpleados();
      var opts = r.usuarios.filter(function (u) { return u.activo && deFiltro(u); }).map(function (u) {
        return '<option value="' + esc(u.email) + '">' + esc(u.nombre) + '</option>';
      }).join('');
      var cSel = $('c-empleado').value, iSel = $('i-empleado').value;
      $('c-empleado').innerHTML = opts + r.usuarios.filter(function (u) { return !u.activo && deFiltro(u); }).map(function (u) {
        return '<option value="' + esc(u.email) + '">' + esc(u.nombre) + ' (baja)</option>';
      }).join('');
      $('i-empleado').innerHTML = r.usuarios.filter(deFiltro).map(function (u) {
        return '<option value="' + esc(u.email) + '">' + esc(u.nombre) + (u.activo ? '' : ' (baja)') + '</option>';
      }).join('');
      if (cSel) $('c-empleado').value = cSel;
      if (iSel) $('i-empleado').value = iSel;
    })();
  }
  function pintarEmpleados() {
    var q = $('u-buscar').value.trim().toLowerCase();
    var base = S.empleados.filter(deFiltro);
    var lista = base.filter(function (u) { return !q || (u.nombre + ' ' + u.email).toLowerCase().indexOf(q) >= 0; });
    var activos = base.filter(function (u) { return u.activo; }).length;
    $('u-cuenta').textContent = activos + ' activos · ' + (base.length - activos) + ' de baja' + (S.filtro ? ' · ' + nombreEmpresa(S.filtro) : '');
    $('u-lista').innerHTML = lista.map(function (u, i) {
      return '<li class="click" data-email="' + esc(u.email) + '"><div><div class="t">' + esc(u.nombre) + (u.esAdmin ? ' <span class="chip">admin</span>' : '') +
        (u.tienePin ? '' : ' <span class="chip">sin PIN</span>') + (u.sinGeocerca && u.perfil === 'Oficina' ? ' <span class="chip">ficha fuera</span>' : '') +
        (u.equipo && u.equipo.pendiente ? ' <span class="chip est-PENDIENTE">dispositivo por autorizar</span>' : '') +
        (u.activo && S.horarios && S.horarios.length && !u.idHorario ? ' <span class="chip">sin horario</span>' : '') + (u.avisosMovil ? ' <span class="chip">🔔</span>' : '') +
        '</div><div class="m">' + (multiempresa() && !S.filtro ? esc(nombreEmpresa(u.idEmpresa)) + ' · ' : '') + esc(u.puesto ? u.puesto + ' · ' : '') + esc(u.email) + '</div></div>' +
        '<span class="perfil ' + (u.activo ? esc(u.perfil) : 'baja') + '">' + (u.activo ? esc(u.perfil) : 'Baja') + '</span></li>';
    }).join('') || '<li class="m">Sin resultados.</li>';
    $('u-lista').querySelectorAll('li[data-email]').forEach(function (li) {
      li.addEventListener('click', function () { editarEmpleado(li.dataset.email); });
    });
  }
  // El navegador intentaba rellenar este campo con tu email guardado: se bloquea hasta que lo tocas tú
  $('u-buscar').addEventListener('focus', function () { this.removeAttribute('readonly'); });
  $('u-buscar').addEventListener('input', function () { S.buscarTecleado = true; pintarEmpleados(); });
  function limpiarBusquedaAuto() {
    var b = $('u-buscar');
    if (!S.buscarTecleado && b.value) { b.value = ''; pintarEmpleados(); }
  }
  $('u-nuevo').addEventListener('click', function () { editarEmpleado(null); });
  $('u-pin-todos').addEventListener('click', function () {
    var quien = S.filtro ? 'los empleados de ' + nombreEmpresa(S.filtro) : 'todos los empleados activos';
    if (!confirm('¿Generar un PIN nuevo de 6 cifras para ' + quien + '?\n\nSus PIN actuales (también los de Coches) dejarán de funcionar y tendrán que volver a entrar. Tu PIN no cambia.')) return;
    if (!confirm('Confirma: la lista de PIN solo se mostrará una vez. Descárgala antes de cerrarla.')) return;
    cargando(true, 'Generando PIN…');
    api({ action: 'adminNuevoPinTodos', empresa: S.filtro }).then(function (r) { mostrarListaPins(r); cargarEmpleados(true); })
      .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ----- Enviar accesos por email -----
  function enviarAccesos(payload) {
    cargando(true, 'Enviando emails…');
    payload.action = 'adminEnviarAccesos'; payload.appUrl = location.href.split('#')[0].split('?')[0];
    api(payload).then(function (r) {
      cargarEmpleados(true);
      abrirModal('<h2>Accesos enviados</h2><p class="ayuda">' + esc(r.mensaje) + '</p>' +
        (r.enviados.length ? '<p class="m">PIN enviado a cada uno. <b>Solo se muestran ahora:</b> apúntalos o cópialos y guárdalos fuera de la app.</p><ul class="lista">' + r.enviados.map(function (x) {
          return '<li><div><div class="t">' + esc(x.nombre) + '</div><div class="m">' + esc(x.email) + ' · enviado</div></div><b style="font-size:18px;letter-spacing:2px">' + esc(x.pin || '') + '</b></li>'; }).join('') + '</ul>' +
          '<button class="btn sec" id="ea-copiar" style="margin-top:10px">Copiar la lista</button>' : '') +
        (r.fallidos.length ? '<h3 style="margin-top:14px">No se pudo enviar: dáselo a mano</h3><p class="m">Estos PIN solo se muestran ahora.</p><ul class="lista">' + r.fallidos.map(function (x) {
          return '<li><div><div class="t">' + esc(x.nombre) + '</div><div class="m">' + esc(x.email) + '</div></div><b style="font-size:18px;letter-spacing:2px">' + esc(x.pin) + '</b></li>'; }).join('') + '</ul>' : '') +
        '<div class="acciones"><button class="btn" id="ea-ok">Hecho</button></div>');
      S.modalFijo = true;
      if ($('ea-copiar')) $('ea-copiar').addEventListener('click', function () {
        var txt = r.enviados.concat(r.fallidos).map(function (x) { return x.nombre + '\t' + x.email + '\t' + x.pin; }).join('\n');
        (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Lista copiada. Pégala en un sitio seguro.'); })
          .catch(function () { toast('No se pudo copiar: apúntalos a mano.'); });
      });
      $('ea-ok').addEventListener('click', function () {
        if (!confirm('¿Has guardado los PIN? No se volverán a mostrar.')) return;
        S.modalFijo = false; cerrarModal();
      });
    }).catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
  }
  $('u-accesos').addEventListener('click', function () {
    var yo = (S.usuario && S.usuario.email) || '';
    var gente = S.empleados.filter(function (u) { return u.activo && deFiltro(u) && u.email !== yo; });
    var sinEntrar = gente.filter(function (u) { return !u.ultimoAcceso; }).length;
    var quien = S.filtro ? nombreEmpresa(S.filtro) : 'todas las empresas';
    abrirModal('<h2>Enviar accesos por email</h2><p class="ayuda">Cada empleado de <b>' + esc(quien) + '</b> recibirá un email con el enlace de la app, su usuario, un <b>PIN nuevo</b> y cómo instalarla en el móvil. El PIN que tuviera antes deja de funcionar. Tu acceso no cambia.</p>' +
      '<label class="opcion"><input type="radio" name="ea-quien" value="sin" checked><span>Solo los que aún no han entrado nunca (<b>' + sinEntrar + '</b>)</span></label>' +
      '<label class="opcion"><input type="radio" name="ea-quien" value="todos"><span>Todos los activos (<b>' + gente.length + '</b>)</span></label>' +
      '<div class="acciones"><button class="btn sec" id="ea-no">Cancelar</button><button class="btn" id="ea-si">Enviar</button></div>');
    $('ea-no').addEventListener('click', cerrarModal);
    $('ea-si').addEventListener('click', function () {
      var todos = document.querySelector('input[name="ea-quien"]:checked').value === 'todos';
      var n = todos ? gente.length : sinEntrar;
      if (!n) return toast('No hay nadie en ese grupo.');
      if (!confirm('¿Enviar el acceso a ' + n + (n === 1 ? ' persona' : ' personas') + '?')) return;
      cerrarModal();
      enviarAccesos({ todos: true, soloSinEntrar: !todos, empresa: S.filtro });
    });
  });


  // ================= AVISOS EN EL MÓVIL (notificaciones) =================
  var FB_VER = '10.12.2';
  function pushSoportado() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
  function esIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function instalada() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
  function cargarScript(src) {
    return new Promise(function (ok, mal) {
      if (document.querySelector('script[src="' + src + '"]')) return ok();
      var sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = function () { mal(new Error('No se pudo cargar el servicio de avisos. Revisa la conexión.')); };
      document.head.appendChild(sc);
    });
  }
  function mensajeria() {
    var w = S.push && S.push.web;
    if (!w) return Promise.reject(new Error('Los avisos no están configurados.'));
    return cargarScript('https://www.gstatic.com/firebasejs/' + FB_VER + '/firebase-app-compat.js')
      .then(function () { return cargarScript('https://www.gstatic.com/firebasejs/' + FB_VER + '/firebase-messaging-compat.js'); })
      .then(function () {
        if (!firebase.apps.length) firebase.initializeApp({ apiKey: w.apiKey, projectId: w.projectId, messagingSenderId: w.messagingSenderId, appId: w.appId });
        return navigator.serviceWorker.ready;
      }).then(function (reg) { return { m: firebase.messaging(), reg: reg }; });
  }
  function obtenerTokenPush() {
    return mensajeria().then(function (x) { return x.m.getToken({ vapidKey: S.push.web.vapidKey, serviceWorkerRegistration: x.reg }); });
  }
  function tokenGuardado() { try { return localStorage.getItem('fichaje_push') || ''; } catch (e) { return ''; } }
  function guardarTokenPush(t) { try { if (t) localStorage.setItem('fichaje_push', t); else localStorage.removeItem('fichaje_push'); } catch (e) { /* */ } }
  function estadoAvisos() {
    if (!S.push || !S.push.activo) return 'off';
    if (esIOS() && !instalada()) return 'instalar';
    if (!pushSoportado()) return 'nosoporta';
    if (Notification.permission === 'denied') return 'bloqueado';
    if (Notification.permission === 'granted' && tokenGuardado()) return 'activo';
    return 'pendiente';
  }
  function pintarAvisos() {
    var e = estadoAvisos(), card = $('yo-avisos');
    card.classList.toggle('hidden', e === 'off');
    $('yo-horario').textContent = S.horarioHoy ? 'Tu horario de hoy: ' + (S.horarioHoy === 'libre' ? 'no trabajas' : S.horarioHoy.replace(/ /g, ' y ').replace(/-/g, '–')) : '';
    var txt = {
      activo: 'Activados en este dispositivo. Te avisaremos si se te olvida fichar a tu hora (nunca en vacaciones, bajas ni festivos).',
      pendiente: 'Actívalos y te avisaremos en el móvil si se te olvida fichar la entrada, la comida o la salida.',
      bloqueado: 'Has bloqueado las notificaciones de esta app. Actívalas en los ajustes del móvil (Notificaciones › esta app) y vuelve aquí.',
      instalar: 'En iPhone los avisos solo funcionan con la app instalada: en Safari pulsa Compartir › «Añadir a pantalla de inicio» y ábrela desde el icono.',
      nosoporta: 'Este navegador no admite avisos. En Android usa Chrome; en iPhone, instala la app en la pantalla de inicio.'
    }[e] || '';
    $('yo-avisos-txt').textContent = txt;
    $('yo-avisos-on').classList.toggle('hidden', e !== 'pendiente');
    $('yo-avisos-off').classList.toggle('hidden', e !== 'activo');
    $('yo-avisos-prueba').classList.toggle('hidden', e !== 'activo');
    var oculto = false; try { oculto = Number(localStorage.getItem('fichaje_push_no') || 0) > Date.now(); } catch (x) { /* */ }
    $('aviso-push').innerHTML = (e === 'pendiente' || e === 'instalar') && !oculto
      ? '<div class="aviso info"><b>Recordatorios para fichar.</b> ' + (e === 'instalar' ? 'Instala la app en la pantalla de inicio (Compartir › «Añadir a pantalla de inicio») para recibirlos.' : 'Te avisamos en el móvil si se te olvida fichar.') +
        '<div class="acciones" style="margin-top:8px">' + (e === 'pendiente' ? '<button class="btn peq" id="ap-on">Activar avisos</button>' : '') + '<button class="btn sec peq" id="ap-no">Ahora no</button></div></div>' : '';
    if ($('ap-on')) $('ap-on').addEventListener('click', activarAvisos);
    if ($('ap-no')) $('ap-no').addEventListener('click', function () { try { localStorage.setItem('fichaje_push_no', Date.now() + 7 * 864e5); } catch (x) { /* */ } pintarAvisos(); });
  }
  function activarAvisos() {
    if (!pushSoportado()) return toast('Este navegador no admite avisos.');
    cargando(true, 'Activando avisos…');
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error(p === 'denied' ? 'Has bloqueado las notificaciones. Actívalas en los ajustes del móvil.' : 'No se han permitido las notificaciones.');
      return obtenerTokenPush();
    }).then(function (t) {
      if (!t) throw new Error('No se pudo activar. Inténtalo de nuevo.');
      return api({ action: 'registrarPush', push: t, desc: descripcionEquipo() }).then(function (r) { guardarTokenPush(t); toast(r.mensaje); });
    }).catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); pintarAvisos(); });
  }
  /** Al abrir la app: si los avisos están permitidos, comprueba que el servidor tiene el identificador al día. */
  function refrescarAvisos() {
    if (!S.push || !S.push.activo || !pushSoportado() || Notification.permission !== 'granted') return;
    obtenerTokenPush().then(function (t) {
      if (!t) return;
      if (t !== tokenGuardado() || !S.push.dispositivos) return api({ action: 'registrarPush', push: t, desc: descripcionEquipo() }).then(function () { guardarTokenPush(t); pintarAvisos(); });
    }).catch(function () { /* silencioso */ });
  }
  $('yo-avisos-on').addEventListener('click', activarAvisos);
  $('yo-avisos-prueba').addEventListener('click', function () {
    cargando(true);
    api({ action: 'probarPush' }).then(function (r) { toast(r.mensaje + ' Puede tardar unos segundos.', 6000); })
      .catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
  });
  $('yo-avisos-off').addEventListener('click', function () {
    if (!confirm('¿Desactivar los recordatorios en este dispositivo?')) return;
    cargando(true);
    var t = tokenGuardado();
    api({ action: 'quitarPush', push: t }).then(function (r) {
      guardarTokenPush(''); toast(r.mensaje);
      mensajeria().then(function (x) { return x.m.deleteToken(); }).catch(function () {});
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); pintarAvisos(); });
  });

  // ================= TELETRABAJO / OBRA (empleado) =================
  $('md-desde').value = hoyISO(); $('md-hasta').value = hoyISO();
  $('md-desde').addEventListener('change', function () { if ($('md-hasta').value < $('md-desde').value) $('md-hasta').value = $('md-desde').value; });
  function cargarModalidades() {
    return apiCache({ action: 'misModalidades' }, function (r) {
      $('md-lista').innerHTML = r.solicitudes.map(function (x) {
        var puede = x.estado === 'PENDIENTE' || (x.estado === 'APROBADA' && x.desde > hoyISO());
        return '<li><div><div class="t">' + esc(x.modalidadTxt) + ' · ' + esc(txtPeriodo(x.desde, x.hasta)) + '</div><div class="m">' + esc(x.motivo) +
          (x.respuesta ? ' · ' + esc(x.respuesta) : '') + '</div></div><div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><span class="chip est-' + esc(x.estado) + '">' + esc(x.estadoTxt) + '</span>' +
          (puede ? '<button class="btn sec peq" data-mdc="' + esc(x.id) + '">Cancelar</button>' : '') + '</div></li>';
      }).join('') || '<li class="m">Ninguna todavía.</li>';
      $('md-lista').querySelectorAll('[data-mdc]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Cancelar esta solicitud?')) return;
          cargando(true);
          api({ action: 'cancelarModalidad', id: b.dataset.mdc }).then(function (k) { toast(k.mensaje); cargarModalidades(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { toast(e.message); });
  }
  $('md-enviar').addEventListener('click', function () {
    var motivo = $('md-motivo').value.trim();
    if (motivo.length < 3) return toast('Explica brevemente el motivo.');
    cargando(true);
    api({ action: 'solicitarModalidad', modalidad: $('md-tipo').value, desde: $('md-desde').value, hasta: $('md-hasta').value, motivo: motivo })
      .then(function (r) { toast(r.mensaje, 6000); $('md-motivo').value = ''; cargarModalidades(); })
      .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ================= TELETRABAJO / OBRA (admin) =================
  function cargarModalidadesAdmin() {
    var activo = !S.modAdmin || S.modAdmin.modalidades !== false;
    $('md-card').classList.toggle('hidden', !activo);
    if (!activo) return;
    apiCache({ action: 'adminModalidades' }, function (r0) {
      var r = porEmpresa(r0, ['pendientes', 'proximas']);
      S.nMod = r.pendientes.length; pintarBadge('adm-badge', (S.nVac || 0) + S.nMod);
      $('md-pend').innerHTML = r.pendientes.map(function (x) {
        return '<div class="fila-admin"><div class="cab"><b>' + esc(x.nombre) + '</b><span class="chip">' + esc(x.modalidadTxt) + '</span></div>' +
          '<div class="det">' + esc(txtPeriodo(x.desde, x.hasta)) + '<br>«' + esc(x.motivo) + '»</div>' +
          '<div class="acciones" style="margin-top:10px"><button class="btn peligro peq" data-mdn="' + esc(x.id) + '">Denegar</button><button class="btn peq" data-mda="' + esc(x.id) + '">Aprobar</button></div></div>';
      }).join('') || '<p class="m">No hay solicitudes pendientes.</p>';
      $('md-prox').innerHTML = r.proximas.map(function (x) {
        return '<li><div><div class="t">' + esc(x.nombre) + ' · ' + esc(x.modalidadTxt) + '</div><div class="m">' + esc(txtPeriodo(x.desde, x.hasta)) + '</div></div>' +
          '<button class="btn sec peq" data-mdq="' + esc(x.id) + '">Quitar</button></li>';
      }).join('') || '<li class="m">Ninguno.</li>';
      var resolver = function (id, aprobar) {
        var txt = '';
        if (!aprobar) { txt = prompt('Explica por qué no es posible (se le enviará por email):') || ''; if (txt.trim().length < 5) return toast('Escribe el motivo.'); }
        cargando(true);
        api({ action: 'adminResolverModalidad', id: id, aprobar: aprobar, respuesta: txt.trim() }).then(function (k) { toast(k.mensaje, 5000); cargarModalidadesAdmin(); })
          .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
      };
      $('md-pend').querySelectorAll('[data-mda]').forEach(function (b) { b.addEventListener('click', function () { resolver(b.dataset.mda, true); }); });
      $('md-pend').querySelectorAll('[data-mdn]').forEach(function (b) { b.addEventListener('click', function () { resolver(b.dataset.mdn, false); }); });
      $('md-prox').querySelectorAll('[data-mdq]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Quitar estos días? Volverá a tener que fichar en la oficina.')) return;
          cargando(true);
          api({ action: 'adminResolverModalidad', id: b.dataset.mdq, accion: 'quitar' }).then(function (k) { toast(k.mensaje); cargarModalidadesAdmin(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function () {});
  }
  $('md-asignar').addEventListener('click', function () {
    cargarEmpleados().then(function () {
      var gente = S.empleados.filter(function (u) { return u.activo && u.perfil === 'Oficina' && deFiltro(u); });
      if (!gente.length) return toast('No hay nadie con perfil Oficina.');
      abrirModal('<h2>Asignar teletrabajo u obra</h2><p class="ayuda">Esos días podrán fichar fuera de la oficina sin tener que pedirlo.</p>' +
        '<label for="ma-tipo">Qué</label><select id="ma-tipo"><option value="TELETRABAJO">Teletrabajo (sin ubicación)</option><option value="OBRA">Obra o trabajo fuera</option></select>' +
        '<div class="fila2"><div><label for="ma-desde">Desde</label><input id="ma-desde" type="date" value="' + hoyISO() + '"></div><div><label for="ma-hasta">Hasta</label><input id="ma-hasta" type="date" value="' + hoyISO() + '"></div></div>' +
        '<label for="ma-motivo">Motivo (opcional)</label><input id="ma-motivo" maxlength="300" placeholder="Ej.: obra de Altea">' +
        '<label>Quién</label>' + gente.map(function (u, i) { return '<label class="opcion"><input type="checkbox" data-ma="' + i + '"><span>' + esc(u.nombre) + '</span></label>'; }).join('') +
        '<div class="acciones"><button class="btn sec" id="ma-no">Cancelar</button><button class="btn" id="ma-ok">Asignar</button></div>');
      $('ma-no').addEventListener('click', cerrarModal);
      $('ma-ok').addEventListener('click', function () {
        var emails = [].slice.call(document.querySelectorAll('[data-ma]:checked')).map(function (c) { return gente[Number(c.dataset.ma)].email; });
        if (!emails.length) return toast('Elige al menos una persona.');
        cargando(true);
        api({ action: 'adminAsignarModalidad', modalidad: $('ma-tipo').value, desde: $('ma-desde').value, hasta: $('ma-hasta').value, motivo: $('ma-motivo').value.trim(), emails: emails })
          .then(function (k) { cerrarModal(); toast(k.mensaje, 6000); cargarModalidadesAdmin(); })
          .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
      });
    });
  });

  // ================= HORARIOS (admin) =================
  var DIAS_H = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  function cargarHorarios() {
    return api({ action: 'adminHorarios' }).then(function (r) { S.horarios = r.horarios; pintarHorarios(); return r.horarios; }).catch(function (e) { toast(e.message); return []; });
  }
  function horasTxt(h) { return h == null ? '' : String(Math.round(h * 100) / 100).replace('.', ',') + ' h/semana'; }
  function pintarHorarios() {
    $('hz-lista').innerHTML = (S.horarios || []).map(function (h, i) {
      return '<li class="click" data-hz="' + i + '"><div><div class="t">' + esc(h.nombre) + '</div><div class="m">' + horasTxt(h.horas) + (h.verano ? ' · verano ' + horasTxt(h.horasVerano) : '') +
        ' · ' + h.usados + (h.usados === 1 ? ' persona' : ' personas') + '</div></div><span class="m">Editar ›</span></li>';
    }).join('') || '<li class="m">Aún no hay horarios.</li>';
    $('hz-lista').querySelectorAll('[data-hz]').forEach(function (li) { li.addEventListener('click', function () { editarHorario(S.horarios[Number(li.dataset.hz)]); }); });
  }
  function minTramos(txt) {
    var re = /(\d{1,2})(?:[:.h](\d{2}))?\s*(?:-|–|a)\s*(\d{1,2})(?:[:.h](\d{2}))?/g, m, t = 0;
    while ((m = re.exec(String(txt || '')))) t += Math.max(0, (Number(m[3]) * 60 + Number(m[4] || 0)) - (Number(m[1]) * 60 + Number(m[2] || 0)));
    return t;
  }
  function editarHorario(h) {
    h = h || { nombre: '', dias: ['08:00-14:00 15:00-17:30', '08:00-14:00 15:00-17:30', '08:00-14:00 15:00-17:30', '08:00-14:00 15:00-17:30', '08:00-14:00', '', ''], verano: null };
    var filas = function (pre, lista) {
      return DIAS_H.map(function (d, i) { return '<div class="fila2" style="grid-template-columns:90px minmax(0,1fr);align-items:center;margin-top:6px"><span class="m">' + d + '</span>' +
        '<input id="' + pre + i + '" value="' + esc((lista || [])[i] || '') + '" placeholder="libre" autocomplete="off"></div>'; }).join('');
    };
    abrirModal('<h2>' + (h.id ? 'Editar horario' : 'Nuevo horario') + '</h2>' +
      '<p class="ayuda">Escribe los tramos de cada día, por ejemplo <b>08:00-14:00 15:00-17:30</b> (partido) o <b>08:00-16:00</b> (de golpe). Vacío = no trabaja ese día.</p>' +
      '<label for="hz-nombre">Nombre</label><input id="hz-nombre" maxlength="60" value="' + esc(h.nombre) + '" placeholder="Ej.: Partido 40 h / Continuo hasta las 16 / Media jornada 20 h">' +
      filas('hz-d', h.dias) + '<p class="m" id="hz-total" style="margin-top:8px"></p>' +
      '<label class="opcion" style="margin-top:12px"><input type="checkbox" id="hz-ver"' + (h.verano ? ' checked' : '') + '><span>Tiene horario de verano distinto (fechas en «Horario»)</span></label>' +
      '<div id="hz-ver-box" class="' + (h.verano ? '' : 'hidden') + '">' + filas('hz-v', h.verano || h.dias) + '<p class="m" id="hz-total-v" style="margin-top:8px"></p></div>' +
      '<div class="acciones"><button class="btn sec" id="hz-no">Cancelar</button><button class="btn" id="hz-ok">Guardar</button></div>' +
      (h.id ? '<button class="btn peligro" id="hz-borrar" style="margin-top:10px">Borrar horario</button>' : ''));
    var total = function () {
      var t = 0, v = 0;
      for (var i = 0; i < 7; i++) { t += minTramos($('hz-d' + i).value); v += minTramos($('hz-v' + i).value); }
      $('hz-total').textContent = 'Total: ' + horasTxt(t / 60);
      $('hz-total-v').textContent = 'Total en verano: ' + horasTxt(v / 60);
    };
    document.querySelectorAll('#modal-hoja input[id^="hz-d"], #modal-hoja input[id^="hz-v"]').forEach(function (x) { x.addEventListener('input', total); });
    total();
    $('hz-ver').addEventListener('change', function () { $('hz-ver-box').classList.toggle('hidden', !$('hz-ver').checked); });
    $('hz-no').addEventListener('click', cerrarModal);
    $('hz-ok').addEventListener('click', function () {
      var leer = function (pre) { var a = []; for (var i = 0; i < 7; i++) a.push($(pre + i).value.trim()); return a; };
      cargando(true);
      api({ action: 'adminGuardarHorario', id: h.id || '', nombre: $('hz-nombre').value.trim(), dias: leer('hz-d'), verano: $('hz-ver').checked ? leer('hz-v') : null })
        .then(function (r) { cerrarModal(); toast(r.mensaje, 5000); cargarHorarios(); })
        .catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
    });
    if ($('hz-borrar')) $('hz-borrar').addEventListener('click', function () {
      if (!confirm('¿Borrar el horario «' + h.nombre + '»?')) return;
      cargando(true);
      api({ action: 'adminBorrarHorario', id: h.id }).then(function (r) { cerrarModal(); toast(r.mensaje); cargarHorarios(); })
        .catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
    });
  }
  $('hz-nuevo').addEventListener('click', function () { editarHorario(null); });

  // ================= FIREBASE (admin) =================
  function pintarFirebase(fb) {
    fb = fb || {};
    var w = fb.web || {};
    $('fb-estado').innerHTML = fb.web && fb.cuenta
      ? '<div class="aviso ok">Conectado al proyecto <b>' + esc(w.projectId) + '</b>.</div>'
      : '<div class="aviso warn">Sin configurar: los avisos al móvil no funcionarán hasta completar la conexión.</div>';
    $('fb-apikey').value = w.apiKey || ''; $('fb-project').value = w.projectId || ''; $('fb-sender').value = w.messagingSenderId || '';
    $('fb-appid').value = w.appId || ''; $('fb-vapid').value = w.vapidKey || ''; $('fb-cuenta').value = '';
    $('fb-cuenta').placeholder = fb.cuenta ? 'Guardada (' + fb.cuenta + '). Déjalo vacío para mantenerla.' : 'Pega aquí todo el contenido del archivo .json descargado.';
    if (!(fb.web && fb.cuenta)) $('fb-det').open = true;
  }
  $('fb-guardar').addEventListener('click', function () {
    cargando(true);
    api({ action: 'adminGuardarFirebase', web: { apiKey: $('fb-apikey').value.trim(), projectId: $('fb-project').value.trim(), messagingSenderId: $('fb-sender').value.trim(),
          appId: $('fb-appid').value.trim(), vapidKey: $('fb-vapid').value.trim() }, cuenta: $('fb-cuenta').value.trim() })
      .then(function (r) { toast(r.mensaje, 6000); $('fb-cuenta').value = ''; cargarAjustes(); })
      .catch(function (e) { toast(e.message, 9000); }).finally(function () { cargando(false); });
  });

  // ================= RELLENAR DÍAS CON EL HORARIO =================
  $('u-rellenar').addEventListener('click', function () { abrirRellenar('rellenar'); });
  $('c-completar').addEventListener('click', function () { abrirRellenar('completar', $('c-empleado').value, $('c-desde').value, $('c-hasta').value); });
  function abrirRellenar(modo, soloEmail, d0, d1) {
    var completar = modo === 'completar';
    Promise.all([cargarEmpleados(), cargarHorarios()]).then(function () {
      var conH = S.empleados.filter(function (u) { return u.activo && deFiltro(u) && u.idHorario; });
      var sinH = S.empleados.filter(function (u) { return u.activo && deFiltro(u) && !u.idHorario; }).length;
      if (!conH.length) return toast('Primero asigna un horario a cada persona (en su ficha).', 6000);
      var ayer = new Date(Date.now() - 864e5).toISOString().slice(0, 10), ini = hoyISO().slice(0, 8) + '01';
      var vD = d0 && d0 <= ayer ? d0 : (ini > ayer ? ayer : ini), vH = d1 && d1 <= ayer ? d1 : ayer;
      abrirModal('<h2>' + (completar ? 'Completar días sin cerrar' : 'Rellenar días pasados con su horario') + '</h2>' +
        '<p class="ayuda">' + (completar
          ? 'Para los días que se quedaron a medias («Falta fichar salida»): añade la salida que falta (o la vuelta de comer y la salida) según el horario de cada persona. No toca los días completos ni hoy.'
          : 'Crea las horas de cada día según el horario de cada persona. No toca fines de semana libres, festivos, vacaciones, bajas ni días que ya tengan fichajes.') +
        ' Cada trabajador verá un aviso en la app para confirmarlo: confirmado, sale firmado en su hoja de registro.</p>' +
        '<div class="fila2"><div><label for="rl-desde">Desde</label><input id="rl-desde" type="date" value="' + vD + '"></div><div><label for="rl-hasta">Hasta (como mucho ayer)</label><input id="rl-hasta" type="date" value="' + vH + '" max="' + ayer + '"></div></div>' +
        '<label for="rl-motivo">Motivo (queda en el registro de correcciones)</label><input id="rl-motivo" maxlength="200" value="' + (completar ? 'Olvidó fichar; completado según su horario' : 'Días anteriores a empezar a usar la app, según su horario') + '">' +
        '<label>Quién</label><label class="opcion"><input type="checkbox" id="rl-todos"' + (soloEmail ? '' : ' checked') + '><span><b>Todos los que tienen horario (' + conH.length + ')</b></span></label>' +
        conH.map(function (u, i) { return '<label class="opcion"><input type="checkbox" data-rl="' + i + '"' + (!soloEmail || u.email === soloEmail ? ' checked' : '') + '><span>' + esc(u.nombre) + '</span></label>'; }).join('') +
        (sinH ? '<p class="m">' + sinH + (sinH === 1 ? ' persona no tiene' : ' personas no tienen') + ' horario y no se rellenarán.</p>' : '') +
        '<div class="acciones"><button class="btn sec" id="rl-no">Cancelar</button><button class="btn" id="rl-ok">Rellenar</button></div>');
      $('rl-todos').addEventListener('change', function () { document.querySelectorAll('[data-rl]').forEach(function (c) { c.checked = $('rl-todos').checked; }); });
      $('rl-no').addEventListener('click', cerrarModal);
      $('rl-ok').addEventListener('click', function () {
        var sel = [].slice.call(document.querySelectorAll('[data-rl]:checked')).map(function (c) { return conH[Number(c.dataset.rl)]; });
        var desde = $('rl-desde').value, hasta = $('rl-hasta').value, motivo = $('rl-motivo').value.trim();
        if (!sel.length) return toast('Elige al menos una persona.');
        if (!desde || !hasta || hasta < desde) return toast('Revisa las fechas.');
        if (!confirm('¿' + (completar ? 'Completar' : 'Rellenar') + ' del ' + fechaCorta(desde) + ' al ' + fechaCorta(hasta) + ' a ' + sel.length + (sel.length === 1 ? ' persona' : ' personas') + '?')) return;
        cerrarModal();
        var res = [], i = 0;
        var siguiente = function () {
          if (i >= sel.length) {
            cargando(false);
            var dias = res.reduce(function (t, x) { return t + (x.dias || 0); }, 0);
            if (completar && $('c-empleado').value) refrescarFichajes();
            abrirModal('<h2>' + (completar ? 'Días completados' : 'Días rellenados') + '</h2><p class="ayuda">' + dias + ' días en total. Cada persona tiene que confirmarlos en la app; lo verás en Admin › Fichajes.</p><ul class="lista">' +
              res.map(function (x) { return '<li><div><div class="t">' + esc(x.nombre) + '</div><div class="m">' + (x.error ? esc(x.error) :
                (x.dias + ' días' + (x.saltados && (x.saltados.ausencia || x.saltados.yaFichado || x.saltados.raros) ? ' · saltados: ' + (x.saltados.ausencia ? x.saltados.ausencia + ' con ausencia ' : '') + (x.saltados.yaFichado ? x.saltados.yaFichado + ' ya fichados ' : '') + (x.saltados.raros ? x.saltados.raros + ' para revisar a mano' : '') : ''))) +
                '</div></div></li>'; }).join('') + '</ul><div class="acciones"><button class="btn" id="rl-fin">Hecho</button></div>');
            $('rl-fin').addEventListener('click', cerrarModal);
            return;
          }
          var u = sel[i++];
          cargando(true, (completar ? 'Completando ' : 'Rellenando ') + i + ' de ' + sel.length + '…');
          api({ action: completar ? 'adminCompletarHorario' : 'adminRellenarHorario', email: u.email, desde: desde, hasta: hasta, motivo: motivo })
            .then(function (r) { res.push(r); }).catch(function (e) { res.push({ nombre: u.nombre, error: e.message }); }).then(siguiente);
        };
        siguiente();
      });
    });
  }


  // ================= CANALES DE LOS AVISOS =================
  function opcionesCanal(sel, conEmpresa, txtEmpresa) {
    var c = S.canales || {};
    return (conEmpresa ? '<option value="">Por defecto (' + esc(String(txtEmpresa).replace(/ \(.*\)$/, '')) + ')</option>' : '') +
      Object.keys(c).map(function (k) { return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(c[k]) + '</option>'; }).join('');
  }
  function pintarCanalesEmpresa(eventos, valores) {
    $('s-canales').innerHTML = eventos.map(function (e) {
      return '<div class="canal-fila"><span>' + esc(e.nombre) + '</span><select data-canal="' + esc(e.clave) + '">' + opcionesCanal(valores[e.clave], false) + '</select></div>';
    }).join('');
  }
  function leerCanalesEmpresa() {
    var r = {}; document.querySelectorAll('[data-canal]').forEach(function (x) { r[x.dataset.canal] = x.value; }); return r;
  }
  // ================= MI HORARIO (Yo) =================
  function cargarMiHorario() {
    api({ action: 'miHorario' }).then(function (r) {
      S.miH = r;
      $('yo-horario-card').classList.remove('hidden');
      var opts = (r.idHorario ? '' : '<option value="">— Sin horario —</option>') + r.plantillas.map(function (h) {
        return '<option value="' + esc(h.id) + '"' + (h.id === r.idHorario ? ' selected' : '') + '>' + esc(h.nombre) + ' · ' + horasTxt(h.horas) + '</option>';
      }).join('') + (r.puedeEditar ? '<option value="__propio"' + (r.idHorario === '__propio' ? ' selected' : '') + '>Personalizado (lo escribo yo)</option>' : '');
      $('mh-sel').innerHTML = opts; $('mh-sel').disabled = !r.puedeEditar;
      $('mh-ayuda').textContent = r.puedeEditar ? 'Elige el horario que haces o escríbelo tú. Se usa para avisarte de fichar a tu hora.' : 'Tu horario lo gestiona administración. Si no es correcto, pídeles el cambio.';
      $('mh-aviso').checked = !!r.avisoHora;
      $('mh-aviso-box').classList.toggle('hidden', !r.recordatorios);
      $('mh-aviso-txt').textContent = 'Si no lo marcas, solo te avisamos si se te olvida (' + r.margen + ' minutos después de tu hora).';
      pintarPropio();
    }).catch(function () { $('yo-horario-card').classList.add('hidden'); });
  }
  function pintarPropio() {
    var r = S.miH, propio = $('mh-sel').value === '__propio';
    var base = r.propio || r.plantillas.filter(function (h) { return h.id === r.idHorario; })[0] || { dias: ['08:00-14:00 15:00-17:30', '08:00-14:00 15:00-17:30', '08:00-14:00 15:00-17:30', '08:00-14:00 15:00-17:30', '08:00-14:00', '', ''] };
    $('mh-propio').classList.toggle('hidden', !propio);
    if (propio && !$('mh-propio').dataset.listo) {
      $('mh-propio').innerHTML = '<p class="m" style="margin-top:8px">Escribe tus tramos, p. ej. <b>08:00-14:00 15:00-17:30</b> o <b>08:00-16:00</b>. Vacío = no trabajas ese día.</p>' +
        DIAS_H.map(function (d, i) { return '<div class="fila2" style="grid-template-columns:90px minmax(0,1fr);align-items:center;margin-top:6px"><span class="m">' + d + '</span><input id="mh-d' + i + '" value="' + esc((base.dias || [])[i] || '') + '" placeholder="libre" autocomplete="off"></div>'; }).join('');
      $('mh-propio').dataset.listo = '1';
      for (var i = 0; i < 7; i++) $('mh-d' + i).addEventListener('input', totalMiHorario);
    }
    totalMiHorario();
  }
  function totalMiHorario() {
    var r = S.miH, v = $('mh-sel').value, h;
    if (v === '__propio') { var t = 0; for (var i = 0; i < 7; i++) t += minTramos(($('mh-d' + i) || {}).value || ''); h = t / 60; }
    else { var p = r.plantillas.filter(function (x) { return x.id === v; })[0]; h = p ? p.horas : null; }
    $('mh-total').innerHTML = h == null ? '' : 'Total: ' + horasTxt(h) + (Math.abs(h - r.horasContrato) > 0.01 ? ' · <span class="inc">tu contrato es de ' + String(r.horasContrato).replace('.', ',') + ' h</span>' : '');
  }
  $('mh-sel').addEventListener('change', pintarPropio);
  $('mh-guardar').addEventListener('click', function () {
    var p = { action: 'guardarMiHorario', avisoHora: $('mh-aviso').checked };
    if (S.miH.puedeEditar) {
      p.idHorario = $('mh-sel').value;
      if (p.idHorario === '__propio') { p.dias = []; for (var i = 0; i < 7; i++) p.dias.push($('mh-d' + i).value.trim()); }
    }
    cargando(true);
    api(p).then(function (r) { toast(r.mensaje); cargarMiHorario(); }).catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
  });

  // ================= MI CALENDARIO (Vacaciones) =================
  S.mcMes = hoyISO().slice(0, 7);
  function cargarMiCalendario() {
    var mes = S.mcMes;
    var tt = new Date(mes + '-15T12:00:00').toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
    $('mc-titulo').textContent = tt.charAt(0).toUpperCase() + tt.slice(1);
    return apiCache({ action: 'miCalendario', mes: mes }, function (r) { if (r.mes === S.mcMes) pintarMiCalendario(r); }).catch(function (e) { toast(e.message); });
  }
  function pintarMiCalendario(r) {
    var y = Number(r.mes.slice(0, 4)), m = Number(r.mes.slice(5, 7));
    var dias = new Date(y, m, 0).getDate(), primero = (new Date(y, m - 1, 1).getDay() + 6) % 7, hoy = hoyISO();
    var html = ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(function (d) { return '<div class="dow">' + d + '</div>'; }).join('');
    for (var i = 0; i < primero; i++) html += '<div class="dia vacio"></div>';
    for (var d = 1; d <= dias; d++) {
      var f = r.mes + '-' + ('0' + d).slice(-2), dow = (primero + d - 1) % 7, lista = r.dias[f] || [];
      var festivo = lista.some(function (e) { return e.tipo === 'FESTIVO'; });
      var CORTO = { FESTIVO: 'Fest.', VACACIONES: 'Vac.', PEND_VAC: 'Ped.', BAJA: 'Baja', ASUNTOS_PROPIOS: 'A. P.', PERMISO: 'Perm.', MOD_TELETRABAJO: 'Tele', MOD_OBRA: 'Obra', PEND_MOD: 'Ped.' };
      var ets = lista.slice(0, 2).map(function (e) {
        var cls = e.tipo.indexOf('MOD_') === 0 ? 'MOD' : e.tipo;
        return '<span class="et t-' + esc(cls) + '" title="' + esc(e.texto) + '">' + esc(CORTO[e.tipo] || e.texto) + '</span>';
      }).join('');
      if (!lista.length && r.trabajados[f]) ets = '<span class="et t-TRAB">' + Math.floor(r.trabajados[f] / 60) + ':' + ('0' + r.trabajados[f] % 60).slice(-2) + '</span>';
      html += '<button class="dia' + (dow >= 5 ? ' finde' : '') + (festivo ? ' festivo' : '') + (f === hoy ? ' hoy' : '') + '" data-mc="' + f + '"><span class="num">' + d + '</span>' + ets + '</button>';
    }
    $('mc-grid').innerHTML = html;
    $('mc-grid').querySelectorAll('[data-mc]').forEach(function (b) {
      b.addEventListener('click', function () {
        var f = b.dataset.mc, lista = r.dias[f] || [];
        var t = new Date(f + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
        abrirModal('<h2 style="text-transform:capitalize">' + esc(t) + '</h2>' +
          (lista.length ? '<ul class="lista">' + lista.map(function (e) {
            var cls = e.tipo.indexOf('MOD_') === 0 ? 'MOD' : e.tipo;
            return '<li><div><span class="et t-' + esc(cls) + '" style="font-size:12px;padding:3px 8px;border-radius:999px;color:#fff">' + esc(e.texto) + '</span>' + (e.nota ? '<div class="m" style="margin-top:4px">' + esc(e.nota) + '</div>' : '') + '</div></li>';
          }).join('') + '</ul>' : '<p class="ayuda">' + (r.trabajados[f] ? 'Trabajado: ' + Math.floor(r.trabajados[f] / 60) + ' h ' + ('0' + r.trabajados[f] % 60).slice(-2) + ' min.' : 'Nada marcado este día.') + '</p>') +
          '<div class="acciones"><button class="btn" id="mc-ok">Cerrar</button></div>');
        $('mc-ok').addEventListener('click', cerrarModal);
      });
    });
  }
  $('mc-ant').addEventListener('click', function () { S.mcMes = moverMes(S.mcMes, -1); cargarMiCalendario(); });
  $('mc-sig').addEventListener('click', function () { S.mcMes = moverMes(S.mcMes, 1); cargarMiCalendario(); });


  // ================= RESUMEN (estadísticas) =================
  function hhmm(m) { if (m == null) return '—'; var neg = m < 0; m = Math.abs(Math.round(m)); return (neg ? '−' : '') + Math.floor(m / 60) + ':' + ('0' + m % 60).slice(-2); }
  function horasN(m) { return m == null ? '—' : (Math.round(m / 6) / 10).toLocaleString('es-ES') + ' h'; }
  function rangoStats(k) {
    var h = new Date(), y = h.getFullYear(), mo = h.getMonth(), f = function (d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
    var d1, d2 = f(h);
    if (k === 'mes') d1 = f(new Date(y, mo, 1));
    else if (k === 'pasado') { d1 = f(new Date(y, mo - 1, 1)); d2 = f(new Date(y, mo, 0)); }
    else if (k === '3m') d1 = f(new Date(y, mo - 2, 1));
    else d1 = y + '-01-01';
    $('st-desde').value = d1; $('st-hasta').value = d2;
    cargarStats();
  }
  $('st-atajos').querySelectorAll('[data-st]').forEach(function (b) { b.addEventListener('click', function () { rangoStats(b.dataset.st); }); });
  $('st-ver').addEventListener('click', cargarStats);
  function cargarStats() {
    if (!$('st-desde').value || !$('st-hasta').value) return toast('Elige el periodo.');
    cargando(true, 'Calculando…');
    api({ action: 'adminEstadisticas', desde: $('st-desde').value, hasta: $('st-hasta').value, tolerancia: $('st-tol').value, empresa: S.filtro || '' })
      .then(function (r) { S.stats = r; S.stOrden = S.stOrden || { c: 'puntualidad', asc: false }; pintarStats(); })
      .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  }
  function barras(lista, valor, texto, opts) {
    opts = opts || {};
    var vals = lista.map(valor).filter(function (v) { return v != null; });
    var max = opts.max || Math.max.apply(null, vals.concat([1])), min = opts.min != null ? opts.min : 0;
    return '<div class="stbs">' + lista.map(function (x) {
      var v = valor(x); if (v == null) return '';
      var pc = Math.max(2, Math.round((v - min) * 100 / Math.max(1, max - min)));
      return '<div class="stb"><span class="n" title="' + esc(x.nombre || x.etq || '') + '">' + esc(x.nombre || x.etq || '') + '</span><span class="t"><i class="' + (opts.clase ? opts.clase(x) : '') + '" style="width:' + pc + '%"></i></span><span class="x">' + esc(texto(x)) + '</span></div>';
    }).join('') + '</div>';
  }
  function top(lista, campo, asc, n, filtro) {
    return lista.filter(function (p) { return p[campo] != null && (!filtro || filtro(p)); }).slice().sort(function (a, b) { return asc ? a[campo] - b[campo] : b[campo] - a[campo]; }).slice(0, n || 5);
  }
  function tarjeta(titulo, ayuda, cuerpo) { return '<div class="card"><h2>' + titulo + '</h2>' + (ayuda ? '<p class="ayuda">' + ayuda + '</p>' : '') + cuerpo + '</div>'; }
  function pintarStats() {
    var r = S.stats, g = r.global, P = r.personas.filter(function (p) { return p.dias; });
    var DIAS = { 1: 'Lunes', 2: 'Martes', 3: 'Miércoles', 4: 'Jueves', 5: 'Viernes' };
    var kp = function (v, l) { return '<div class="kpi"><div class="v">' + v + '</div><div class="l">' + l + '</div></div>'; };
    var html = '<div class="card"><div class="kpis">' +
      kp(g.puntualidad == null ? '—' : g.puntualidad + '%', 'Llegadas puntuales') + kp(hhmm(g.llegadaMedia), 'Hora media de llegada') +
      kp(g.olvidos, 'Días con olvidos o corregidos') + kp(g.retrasos, 'Llegadas tarde') + kp(horasN(g.minutos), 'Horas trabajadas') +
      kp(g.previstos ? Math.round(g.minutos * 100 / g.previstos) + '%' : '—', 'Horas hechas sobre las previstas') + kp(horasN(g.extraMin), 'Horas extra autorizadas') +
      kp(g.salidasAntes, 'Salidas antes de hora') + kp(g.correccionesPedidas, 'Correcciones pedidas') + kp(g.conDatos + ' / ' + g.personas, 'Personas con fichajes') +
      '</div>' + (g.sinHorario ? '<p class="m" style="margin-top:8px">' + g.sinHorario + (g.sinHorario === 1 ? ' persona no tiene' : ' personas no tienen') + ' horario: sin datos de puntualidad ni de horas previstas.</p>' : '') +
      (g.alertas ? '<p class="inc" style="margin-top:6px">' + g.alertas + ' alertas de fichaje sospechoso en el periodo.</p>' : '') + '</div>';
    if (!P.length) { $('st-out').innerHTML = html + '<div class="card m">No hay fichajes en ese periodo.</div>'; return; }
    html += tarjeta('Puntualidad', '% de días que llegan a su hora (con ' + r.tolerancia + ' min de margen).',
      barras(top(P, 'puntualidad', false, 50), function (p) { return p.puntualidad; }, function (p) { return p.puntualidad + '%'; }, { max: 100, clase: function (p) { return p.puntualidad >= 90 ? 'bien' : p.puntualidad < 70 ? 'mal' : ''; } }));
    html += tarjeta('Hora media de llegada', 'De quien llega antes a quien llega más tarde.',
      barras(top(P, 'llegadaMedia', true, 50), function (p) { return p.llegadaMedia; }, function (p) { return hhmm(p.llegadaMedia); },
        { min: Math.min.apply(null, P.map(function (p) { return p.llegadaMedia || 1440; })) - 15, max: Math.max.apply(null, P.map(function (p) { return p.llegadaMedia || 0; })) + 5 }));
    var masTarde = top(P, 'retrasoMedio', false, 5, function (p) { return p.retrasos; });
    html += tarjeta('Quién llega más tarde', 'Retraso medio cuando llega tarde · nº de días tarde · peor día.',
      masTarde.length ? barras(masTarde, function (p) { return p.retrasoMedio; }, function (p) { return p.retrasoMedio + ' min'; }, { clase: function () { return 'mal'; } }) +
        '<p class="m" style="margin-top:8px">' + masTarde.map(function (p) { return esc(p.nombre) + ': ' + p.retrasos + ' días tarde, máx. ' + p.retrasoMax + ' min'; }).join(' · ') + '</p>' : '<p class="m">Nadie ha llegado tarde. 👏</p>');
    var pun = top(P, 'puntualidad', false, 5, function (p) { return p.conPrevision >= 3; });
    html += tarjeta('Los más puntuales', 'Mejor % de puntualidad (con al menos 3 días) · días que llegan con 10 min o más de antelación.',
      pun.length ? barras(pun, function (p) { return p.puntualidad; }, function (p) { return p.puntualidad + '%'; }, { max: 100, clase: function () { return 'bien'; } }) +
        '<p class="m" style="margin-top:8px">' + pun.map(function (p) { return esc(p.nombre) + ': ' + p.antesDeHora + ' días antes de hora'; }).join(' · ') + '</p>' : '<p class="m">Hacen falta más días con horario.</p>');
    var olv = top(P, 'olvidos', false, 8, function (p) { return p.olvidos; });
    html += tarjeta('A quién se le olvida más fichar', 'Días que quedaron sin cerrar o que hubo que corregir.',
      olv.length ? barras(olv, function (p) { return p.olvidos; }, function (p) { return p.olvidos + (p.olvidos === 1 ? ' día' : ' días'); }, { clase: function () { return 'mal'; } }) : '<p class="m">Nadie se ha olvidado de fichar. 👏</p>');
    var conP = P.filter(function (p) { return p.previstos; });
    html += tarjeta('Horas hechas frente a las previstas', 'Según su horario, sin contar festivos ni ausencias. En verde, las cumple o las supera.',
      conP.length ? barras(conP.slice().sort(function (a, b) { return b.minutos / b.previstos - a.minutos / a.previstos; }), function (p) { return Math.round(p.minutos * 100 / p.previstos); },
        function (p) { return Math.round(p.minutos * 100 / p.previstos) + '%'; }, { max: Math.max(100, Math.max.apply(null, conP.map(function (p) { return Math.round(p.minutos * 100 / p.previstos); }))), clase: function (p) { return p.minutos >= p.previstos * 0.98 ? 'bien' : p.minutos < p.previstos * 0.9 ? 'mal' : ''; } }) : '<p class="m">Nadie tiene horario asignado.</p>');
    var he = top(P, 'extraMin', false, 8, function (p) { return p.extraMin; });
    if (he.length) html += tarjeta('Horas extra autorizadas', '', barras(he, function (p) { return p.extraMin; }, function (p) { return horasN(p.extraMin); }));
    var sal = top(P, 'salidasAntes', false, 5, function (p) { return p.salidasAntes; });
    if (sal.length) html += tarjeta('Salidas antes de su hora', 'Días que fichan la salida antes de la hora de su horario.', barras(sal, function (p) { return p.salidasAntes; }, function (p) { return p.salidasAntes + (p.salidasAntes === 1 ? ' día' : ' días'); }, { clase: function () { return 'mal'; } }));
    var com = top(P, 'comidaMedia', false, 50);
    if (com.length) html += tarjeta('Duración media de la comida', '', barras(com, function (p) { return p.comidaMedia; }, function (p) { return p.comidaMedia + ' min'; }));
    html += tarjeta('Puntualidad por día de la semana', '¿Qué día se llega peor?', barras(r.porDia.map(function (d) { return { etq: DIAS[d.dow], v: d.puntualidad, rm: d.retrasoMedio }; }),
      function (x) { return x.v; }, function (x) { return x.v == null ? '—' : x.v + '%'; }, { max: 100, clase: function (x) { return x.v >= 90 ? 'bien' : x.v < 70 ? 'mal' : ''; } }));
    var hmax = Math.max.apply(null, r.histograma.map(function (h) { return h.n; }).concat([1]));
    html += tarjeta('A qué hora llega la gente', 'Número de llegadas en cada franja de 15 minutos.',
      '<div style="display:flex;align-items:flex-end;gap:3px;height:120px;margin-top:8px">' + r.histograma.map(function (h) {
        return '<div title="' + hhmm(h.min) + ' · ' + h.n + '" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%"><span style="font-size:10px">' + h.n + '</span><i style="display:block;width:100%;background:#1d5fa7;border-radius:4px 4px 0 0;height:' + Math.max(3, Math.round(h.n * 90 / hmax)) + 'px"></i></div>';
      }).join('') + '</div><div style="display:flex;gap:3px">' + r.histograma.map(function (h) { return '<span style="flex:1;font-size:9px;text-align:center;color:#5b6b78">' + hhmm(h.min) + '</span>'; }).join('') + '</div>');
    html += tarjeta('Evolución (últimos 6 meses)', 'Puntualidad y olvidos mes a mes.',
      barras(r.evolucion.map(function (e) { return { etq: new Date(e.mes + '-15T12:00:00').toLocaleDateString('es-ES', { month: 'short', year: '2-digit' }) + ' · llega ' + hhmm(e.llegadaMedia), v: e.puntualidad, o: e.olvidos }; }),
        function (x) { return x.v; }, function (x) { return x.v == null ? '—' : x.v + '% · ' + x.o + ' olv.'; }, { max: 100, clase: function (x) { return x.v >= 90 ? 'bien' : x.v < 70 ? 'mal' : ''; } }));
    // Tabla completa ordenable
    var cols = [['nombre', 'Persona'], ['dias', 'Días'], ['llegadaMedia', 'Llega', hhmm], ['salidaMedia', 'Sale', hhmm], ['puntualidad', 'Puntual', function (v) { return v == null ? '—' : v + '%'; }],
      ['retrasos', 'Tarde'], ['retrasoMedio', 'Retraso', function (v) { return v ? v + "'" : '—'; }], ['olvidos', 'Olvidos'], ['correccionesPedidas', 'Corr.'], ['noConformes', 'No conf.'],
      ['salidasAntes', 'Sale antes'], ['minutos', 'Horas', horasN], ['diferencia', 'Dif.', function (v) { return v == null ? '—' : hhmm(v); }], ['extraMin', 'Extra', horasN],
      ['comidaMedia', 'Comida', function (v) { return v == null ? '—' : v + "'"; }], ['teletrabajo', 'Tele'], ['aus', 'Ausencias'], ['alertas', 'Alertas']];
    var o = S.stOrden, filas = r.personas.map(function (p) { var a = p.ausencias || {}; p.aus = Object.keys(a).reduce(function (t, k) { return t + a[k]; }, 0); return p; })
      .sort(function (a, b) { var x = a[o.c], y = b[o.c]; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? x.localeCompare(y, 'es') : x - y) * (o.asc ? 1 : -1); });
    html += tarjeta('Todas las personas', 'Pulsa una columna para ordenar. «Dif.»: horas hechas menos las previstas. «Ausencias»: vacaciones, bajas, permisos y asuntos propios.',
      '<div class="scroll-x"><table class="tabla-st"><thead><tr>' + cols.map(function (c) { return '<th data-ord="' + c[0] + '">' + c[1] + (o.c === c[0] ? (o.asc ? ' ▲' : ' ▼') : '') + '</th>'; }).join('') + '</tr></thead><tbody>' +
      filas.map(function (p) {
        return '<tr>' + cols.map(function (c) { var v = p[c[0]]; return '<td>' + esc(c[2] ? c[2](v) : (v == null ? '—' : v)) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>');
    $('st-out').innerHTML = html;
    $('st-out').querySelectorAll('[data-ord]').forEach(function (th) {
      th.addEventListener('click', function () { var c = th.dataset.ord; S.stOrden = { c: c, asc: S.stOrden.c === c ? !S.stOrden.asc : c === 'nombre' }; pintarStats(); });
    });
  }

  function mostrarListaPins(r) {
    var url = location.href.split('#')[0].split('?')[0];
    var filas = [['Nombre', 'Email', 'Empresa', 'PIN']].concat(r.lista.map(function (x) { return [x.nombre, x.email, x.empresa, x.pin]; }));
    var csv = filas.map(function (f) { return f.map(function (c) { c = String(c); return /[;"\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c; }).join(';'); }).join('\r\n');
    abrirModal('<h2>PIN nuevos</h2><p class="ayuda">' + esc(r.mensaje) + ' Descarga la lista ahora: por seguridad no se vuelve a mostrar.</p>' +
      '<ul class="lista">' + r.lista.map(function (x, i) {
        return '<li><div><div class="t">' + esc(x.nombre) + '</div><div class="m">' + esc(x.email) + '</div></div>' +
               '<div style="display:flex;gap:8px;align-items:center"><b style="font-size:18px;letter-spacing:2px">' + esc(x.pin) + '</b>' +
               (navigator.share ? '<button class="btn sec peq" data-i="' + i + '">Enviar</button>' : '') + '</div></li>';
      }).join('') + '</ul>' +
      '<div class="acciones"><button class="btn sec" id="lp-csv">Descargar lista (Excel)</button><button class="btn" id="lp-ok">Hecho</button></div>');
    S.modalFijo = true;
    $('lp-csv').addEventListener('click', function () {
      descargar('PIN_nuevos_' + hoyISO() + '.csv', new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    });
    $('lp-ok').addEventListener('click', function () { if (confirm('¿Has guardado la lista? No se volverá a mostrar.')) cerrarModal(); });
    $('modal-hoja').querySelectorAll('button[data-i]').forEach(function (b) {
      b.addEventListener('click', function () {
        var x = r.lista[Number(b.dataset.i)];
        navigator.share({ text: 'Hola ' + x.nombre + ', tu nuevo PIN para Fichaje y Coches es ' + x.pin +
          '.\nApp: ' + url + '\nUsuario: ' + x.email + '\nNo lo compartas.' }).catch(function () {});
      });
    });
  }

  function editarEmpleado(email) {
    var u = email ? S.empleados.filter(function (x) { return x.email === email; })[0]
      : { email: '', nombre: '', nif: '', perfil: 'Oficina', idSede: (S.sedesLista[0] || {}).id || '', activo: true,
          idEmpresa: S.filtro || ((S.empresas.filter(function (e) { return e.activa; })[0] || {}).id || '') };
    var empOpts = S.empresas.filter(function (e) { return e.activa || e.id === u.idEmpresa; }).map(function (e) {
      return '<option value="' + esc(e.id) + '"' + (e.id === u.idEmpresa ? ' selected' : '') + '>' + esc(e.nombre) + '</option>';
    }).join('');
    var nuevo = !email;
    var sedesOpts = '<option value="">— Sin sede —</option>' + S.sedesLista.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (String(u.idSede) === s.id ? ' selected' : '') + '>' + esc(s.nombre) + ' (' + esc(s.id) + ')</option>';
    }).join('');
    abrirModal(
      '<h2>' + (nuevo ? 'Nuevo empleado' : esc(u.nombre)) + '</h2>' +
      '<label for="m-email">Email de empresa</label><input id="m-email" type="email" value="' + esc(u.email) + '"' + (nuevo ? '' : ' disabled') + '>' +
      (nuevo ? '' : '<div class="m" style="margin-top:4px">El email no se puede cambiar porque identifica su histórico. Si cambia, da de baja y crea uno nuevo.</div>') +
      '<label for="m-nombre">Nombre completo</label><input id="m-nombre" value="' + esc(u.nombre) + '">' +
      (multiempresa() ? '<label for="m-empresa">Empresa</label><select id="m-empresa">' + empOpts + '</select>' : '<select id="m-empresa" class="hidden">' + empOpts + '</select>') +
      '<label for="m-puesto">Puesto / profesión (aparece en los Excel)</label><input id="m-puesto" value="' + esc(u.puesto || '') + '" placeholder="Ej.: Arquitecto técnico">' +
      '<div class="fila2"><div><label for="m-nif">NIF</label><input id="m-nif" value="' + esc(u.nif || '') + '"></div>' +
      '<div><label for="m-naf">Nº afiliación Seg. Social</label><input id="m-naf" value="' + esc(u.naf || '') + '" placeholder="03/12345678/90"></div></div>' +
      '<div class="m">Salen en el registro de jornada.</div>' +
      '<div class="fila2"><div><label for="m-perfil">Perfil</label><select id="m-perfil">' +
      [['Oficina', 'Oficina'], ['Obra', 'Obra'], ['Teletrabajo', 'Teletrabajo'], ['Ordenador', 'Ordenador de trabajo']].map(function (p) {
        return '<option value="' + p[0] + '"' + (u.perfil === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('') +
      '</select></div><div><label for="m-sede">Sede</label><select id="m-sede">' + sedesOpts + '</select></div></div>' +
      '<div class="fila2"><div><label for="m-jornada">Horas por semana (contrato)</label><input id="m-jornada" type="number" inputmode="decimal" min="1" max="40" step="0.5" value="' + esc(u.jornadaSemanal || 40) + '"></div>' +
      '<div><label for="m-vac">Días de vacaciones/año</label><input id="m-vac" type="number" inputmode="numeric" min="0" max="60" value="' + esc(u.diasVacaciones == null ? '' : u.diasVacaciones) + '" placeholder="' + esc((S.ajustes && S.ajustes.config.VACACIONES_DIAS) || 22) + ' (general)"></div></div>' +
      '<div class="m" style="margin-top:4px">Con menos de 40 h, las horas previstas (y por tanto las extra) se calculan en proporción.</div>' +
      '<label for="m-horario">Horario (para los recordatorios)</label><select id="m-horario"></select><div class="m" id="m-horario-info" style="margin-top:4px"></div>' +
      (nuevo ? '' : '<div class="m" style="margin-top:6px">Avisos en el móvil: <b>' + (u.avisosMovil ? 'activados en ' + u.avisosMovil + (u.avisosMovil === 1 ? ' dispositivo' : ' dispositivos') : 'no activados') + '</b>' +
        (u.avisosMovil ? ' · <a href="#" id="m-probar-aviso">enviar aviso de prueba</a>' : '') + '</div>') +
      '<div class="interruptor" style="margin-top:16px" id="m-fuera-fila"><div><h3>Puede fichar fuera de la oficina</h3><div class="m">Solo afecta al perfil Oficina.</div></div>' +
      '<input type="checkbox" id="m-fuera"' + (u.sinGeocerca ? ' checked' : '') + '></div>' +
      (nuevo ? '' : '<div id="m-equipo-fila" class="aviso info" style="margin-top:16px"></div>') +
      '<div class="interruptor" style="margin-top:16px"><div><h3>Activo</h3><div class="m">Desactivar = baja. Su histórico se conserva.</div></div>' +
      '<input type="checkbox" id="m-activo"' + (u.activo ? ' checked' : '') + (u.esAdmin ? ' disabled' : '') + '></div>' +
      '<div class="acciones"><button class="btn sec" id="m-cancelar">Cancelar</button><button class="btn" id="m-guardar">' + (nuevo ? 'Crear y generar PIN' : 'Guardar') + '</button></div>' +
      (nuevo ? '' : (u.activo ? '<button class="btn" id="m-acceso" style="margin-top:10px">Enviar acceso por email</button>' : '') + '<button class="btn sec" id="m-pin" style="margin-top:10px">Generar PIN nuevo (sin email)</button>' +
                    '<button class="btn sec" id="m-informe" style="margin-top:10px">Excel de este mes (Inspección)</button>')
    );
    var pintarEquipo = function () {
      var f = $('m-equipo-fila'); if (!f) return;
      var eq = u.equipo || {};
      var pc = $('m-perfil').value === 'Ordenador', vinc = !!(S.ajustes && S.ajustes.config.VINCULAR_DISPOSITIVO);
      f.classList.toggle('hidden', !pc && !vinc && !eq.autorizado && !eq.pendiente);
      f.innerHTML = '<b>' + (pc ? 'Ordenador de fichaje' : 'Dispositivos para fichar') + ':</b> ' +
        (eq.autorizado ? esc(eq.desc || ((eq.num || 1) + ' autorizado(s)')) : 'ninguno') +
        (eq.pendiente ? '<br><b>Pide autorizar:</b> ' + esc(eq.pide || 'un dispositivo') + '. Hazlo solo si te consta que es ' + (pc ? 'su ordenador de trabajo' : 'suyo') +
          (pc && /Android|iPhone/.test(eq.pide || '') ? ' — <b>ojo: parece un móvil</b>' : '') + '.' +
          '<div class="mini"><button data-eq="autorizar">Autorizar</button><button data-eq="rechazar">Rechazar</button></div>'
          : (eq.autorizado ? '<div class="mini"><button data-eq="quitar">Quitar todos</button></div>' :
             '<br>Para autorizarlo: que entre en la app desde ' + (pc ? 'su ordenador de trabajo' : 'su móvil') + ' y pulse «Autorizar este ' + (pc ? 'ordenador' : 'dispositivo') + '».'));
      f.querySelectorAll('[data-eq]').forEach(function (b) {
        b.addEventListener('click', function () {
          cargando(true);
          api({ action: 'adminEquipo', email: u.email, accion: b.dataset.eq }).then(function (k) {
            toast(k.mensaje); cerrarModal(); cargarEmpleados(true); actualizarBadge();
          }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    };
    var verFuera = function () { $('m-fuera-fila').classList.toggle('hidden', $('m-perfil').value !== 'Oficina'); pintarEquipo(); };
    $('m-perfil').addEventListener('change', verFuera); verFuera();
    $('m-cancelar').addEventListener('click', cerrarModal);
    var pintarSelHorario = function () {
      var hs = S.horarios || [];
      $('m-horario').innerHTML = '<option value="">— Sin horario (avisos a las horas generales) —</option>' + hs.map(function (h) {
        return '<option value="' + esc(h.id) + '"' + (h.id === u.idHorario ? ' selected' : '') + '>' + esc(h.nombre) + ' · ' + horasTxt(h.horas) + '</option>';
      }).join('') + (u.horarioPropio ? '<option value="__propio" selected>Su horario propio · ' + horasTxt(u.horarioPropio.horas) + '</option>' : '');
      var info = function () {
        var h = $('m-horario').value === '__propio' ? u.horarioPropio : hs.filter(function (x) { return x.id === $('m-horario').value; })[0], j = Number($('m-jornada').value) || 40;
        $('m-horario-info').innerHTML = !h ? (hs.length ? '' : 'Crea los horarios en Ajustes › Horarios.') :
          (Math.abs(h.horas - j) > 0.01 ? '<span class="inc">Ojo: el horario suma ' + horasTxt(h.horas) + ' y su contrato es de ' + String(j).replace('.', ',') + ' h.</span>' : 'Coincide con su contrato.');
      };
      $('m-horario').onchange = info; $('m-jornada').oninput = info; info();
    };
    pintarSelHorario();
    if (!S.horarios) cargarHorarios().then(pintarSelHorario);
    if ($('m-probar-aviso')) $('m-probar-aviso').addEventListener('click', function (ev) {
      ev.preventDefault(); cargando(true);
      api({ action: 'adminProbarPush', email: u.email }).then(function (r) { toast(r.mensaje, 6000); }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
    $('m-guardar').addEventListener('click', function () {
      var datos = { nuevo: nuevo, email: $('m-email').value.trim(), nombre: $('m-nombre').value.trim(), nif: $('m-nif').value.trim(),
                    perfil: $('m-perfil').value, idSede: $('m-sede').value, activo: $('m-activo').checked,
                    puesto: $('m-puesto').value.trim(), sinGeocerca: $('m-fuera').checked, idEmpresa: $('m-empresa').value,
                    jornadaSemanal: $('m-jornada').value, diasVacaciones: $('m-vac').value, naf: $('m-naf').value.trim(), idHorario: $('m-horario').value };
      cargando(true);
      api({ action: 'adminGuardarUsuario', usuario: datos }).then(function (r) {
        if (r.pin) mostrarPin(datos.nombre, datos.email, r.pin); else { cerrarModal(); toast(r.mensaje); }
        cargarEmpleados(true);
      }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
    if (!nuevo) {
      if ($('m-acceso')) $('m-acceso').addEventListener('click', function () {
        if (!confirm('¿Enviar a ' + u.nombre + ' (' + u.email + ') un email con el enlace de la app, su usuario y un PIN nuevo?\n\nSu PIN actual dejará de funcionar.')) return;
        enviarAccesos({ emails: [u.email] });
      });
      $('m-pin').addEventListener('click', function () {
        if (!confirm('¿Generar un PIN nuevo para ' + u.nombre + '? El actual dejará de funcionar y se cerrará su sesión.')) return;
        cargando(true);
        api({ action: 'adminResetPin', email: u.email }).then(function (r) { mostrarPin(r.nombre, u.email, r.pin); cargarEmpleados(true); })
          .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
      });
      $('m-informe').addEventListener('click', function () {
        cargando(true, 'Generando Excel…');
        api({ action: 'adminInforme', email: u.email, mes: hoyISO().slice(0, 7) }).then(descargarXlsx)
          .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
      });
    }
  }

  function mostrarPin(nombre, email, pin) {
    var url = location.href.split('#')[0].split('?')[0];
    var texto = 'Hola ' + nombre + ', ya puedes fichar desde el móvil.\nApp: ' + url + '\nUsuario: ' + email + '\nPIN: ' + pin +
                '\nInstálala en la pantalla de inicio (iPhone: Safari > Compartir > Añadir a pantalla de inicio · Android: Chrome > ⋮ > Instalar aplicación). No compartas tu PIN.';
    abrirModal('<h2>PIN de ' + esc(nombre) + '</h2><p class="ayuda">Apúntalo o envíaselo ahora: por seguridad no se vuelve a mostrar.</p>' +
      '<div class="pin-grande">' + esc(pin) + '</div>' +
      '<div class="acciones"><button class="btn sec" id="p-copiar">Copiar mensaje</button><button class="btn" id="p-ok">Hecho</button></div>' +
      (navigator.share ? '<button class="btn sec" id="p-compartir" style="margin-top:10px">Enviar por WhatsApp / email…</button>' : ''));
    $('p-ok').addEventListener('click', cerrarModal);
    $('p-copiar').addEventListener('click', function () {
      (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject()).then(function () { toast('Mensaje copiado.'); })
        .catch(function () { prompt('Copia el mensaje:', texto); });
    });
    if (navigator.share) $('p-compartir').addEventListener('click', function () { navigator.share({ text: texto }).catch(function () {}); });
  }

  // ----- Fichajes: ver y corregir -----
  function rangoMes(desplazamiento) {
    var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + desplazamiento);
    var ini = new Date(d.getFullYear(), d.getMonth(), 1), fin = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    var iso = function (x) { x = new Date(x); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
    var hoy = hoyISO(), f = iso(fin);
    return [iso(ini), f > hoy ? hoy : f];
  }
  function fijarRango(r) {
    var x = r === 'mes' ? rangoMes(0) : r === 'pasado' ? rangoMes(-1) : [new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10), hoyISO()];
    $('c-desde').value = x[0]; $('c-hasta').value = x[1];
  }
  fijarRango('mes');
  $('c-atajos').querySelectorAll('button').forEach(function (b) { b.addEventListener('click', function () { fijarRango(b.dataset.r); verFichajes(); }); });
  $('c-ver').addEventListener('click', verFichajes);
  $('c-findes').addEventListener('change', function () { if (S.fichajesDias) pintarFichajes(); });
  $('c-empleado').addEventListener('change', function () { $('c-dias').innerHTML = ''; $('c-resumen').innerHTML = ''; });
  var DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  // Los cambios se pintan al momento y se guardan por detrás, uno tras otro; al terminar se sincroniza la lista sin bloquear la pantalla
  S.colaF = Promise.resolve(); S.pendF = 0;
  function enCola(trabajo, alFallar) {
    S.pendF++; pintarCola();
    S.colaF = S.colaF.then(trabajo).catch(function (e) { toast(e.message, 7000); if (alFallar) alFallar(); })
      .then(function () { S.pendF--; pintarCola(); if (!S.pendF) { refrescarFichajes(); cargarConfirmacionesAdmin(); } });
  }
  function pintarCola() {
    var el = $('c-cola'); if (!el) return;
    el.textContent = S.pendF ? 'Guardando ' + S.pendF + (S.pendF === 1 ? ' cambio…' : ' cambios…') : '';
    el.classList.toggle('hidden', !S.pendF);
  }
  function refrescarFichajes() {
    var q = S.fichajesQ; if (!q || S.pendF) return;
    api({ action: 'adminFichajes', email: q.email, desde: q.desde, hasta: q.hasta }).then(function (r) {
      if (S.pendF || !S.fichajesQ || S.fichajesQ.email !== q.email) return;
      S.fichajesDias = r.dias; S.fichajesNombre = r.nombre; pintarFichajes();
    }).catch(function () {});
  }
  var tmpN = 0;
  function diaDe(fecha) { return (S.fichajesDias || []).filter(function (d) { return d.fecha === fecha; })[0]; }
  function anadirLocal(fecha, hora, tipo) {
    var d = diaDe(fecha); if (!d) return;
    var base = tipo.indexOf('ALMUERZO') >= 0 || tipo.indexOf('COMIDA') >= 0 ? (tipo.indexOf('INICIO') === 0 ? 'INICIO_PAUSA' : 'FIN_PAUSA') : tipo;
    d.fichajes.push({ id: 'tmp' + (++tmpN), hora: hora, tipo: base, etiqueta: ETQ[tipo] || null, pendiente: true, origen: 'CORRECCION' });
    d.fichajes.sort(function (a, b) { return a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : 0; });
  }
  function anularLocal(f, motivo) { f.anulado = true; f.motivo = motivo; }
  function motivoPrevio() { return S.ultimoMotivo || ''; }
  function verFichajes() {
    var email = $('c-empleado').value;
    if (!email) return toast('Elige un empleado.');
    if (!$('c-desde').value || !$('c-hasta').value) return toast('Elige el periodo.');
    cargando(true);
    S.fichajesQ = { email: email, desde: $('c-desde').value, hasta: $('c-hasta').value };
    return api({ action: 'adminFichajes', email: email, desde: $('c-desde').value, hasta: $('c-hasta').value }).then(function (r) {
      S.fichajesDias = r.dias; S.fichajesNombre = r.nombre; pintarFichajes();
    }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  }
  function pintarFichajes() {
    var dias = S.fichajesDias || [], findes = $('c-findes').checked;
    var inc = dias.filter(function (d) { return d.incidencia; }).length;
    var conF = dias.filter(function (d) { return d.fichajes.some(function (f) { return !f.anulado; }); }).length;
    $('c-resumen').innerHTML = '<div class="aviso ' + (inc ? 'warn' : 'info') + '"><b>' + esc(S.fichajesNombre) + '</b> · ' + conF + ' días con fichajes' +
      (inc ? ' · <b>' + inc + ' con incidencias</b> (marcadas en rojo)' : ' · sin incidencias') +
      '<div class="m hidden" id="c-cola" style="margin-top:4px;font-weight:600"></div>' +
      (inc ? '<div style="margin-top:8px"><button class="btn sec peq" id="c-completar2">Completar con su horario los días sin cerrar</button></div>' : '') + '</div>';
    pintarCola();
    if ($('c-completar2')) $('c-completar2').addEventListener('click', function () { abrirRellenar('completar', $('c-empleado').value, $('c-desde').value, $('c-hasta').value); });
    $('c-dias').innerHTML = dias.filter(function (d) {
      return findes || d.fichajes.length || (d.dow !== 0 && d.dow !== 6);
    }).map(function (d) {
      var vacio = !d.fichajes.length;
      return '<div class="dia-f card' + (vacio ? ' vacio' : '') + '" style="margin:0 0 10px">' +
        '<div class="cab"><b>' + DOW[d.dow] + ' ' + esc(fechaCorta(d.fecha)) + '</b><span class="m">' +
        (d.ausencia ? '<span class="chip">' + esc(d.ausencia) + '</span> ' : '') + esc(d.horas || (vacio && !d.ausencia ? 'sin fichajes' : '')) + '</span></div>' +
        (d.incidencia ? '<div class="inc" style="font-size:13px;margin-top:2px">' + esc(d.incidencia) + '</div>' : '') +
        d.fichajes.map(function (f) {
          return '<div class="fj' + (f.anulado ? ' anulado' : '') + '"' + (f.motivo ? ' title="' + esc(f.motivo) + '"' : '') + '><div><b>' + esc(f.hora) + '</b> ' + esc(etq(f)) +
            (f.pendiente ? ' <span class="chip est-PENDIENTE">guardando…</span>' : f.origen === 'CORRECCION' && !f.anulado ? ' <span class="chip">manual</span>' : '') +
            (f.anulado ? ' <span class="chip">anulado</span>' : '') +
            (f.motivo ? '<div class="m" style="text-decoration:none">' + esc(f.motivo) + '</div>' : '') + '</div>' +
            (f.anulado || f.pendiente ? '' : '<div class="bts"><button data-ed="' + esc(f.id) + '">Editar</button><button class="x" data-an="' + esc(f.id) + '">Anular</button></div>') + '</div>';
        }).join('') +
        '<div class="mini"><button data-add="' + esc(d.fecha) + '">+ Añadir fichaje</button>' +
        (vacio && !d.ausencia ? '<button data-jornada="' + esc(d.fecha) + '">+ Jornada completa</button>' : '') + '</div></div>';
    }).join('') || '<div class="card m">No hay días en ese periodo.</div>';
    var buscar = function (id) {
      for (var i = 0; i < dias.length; i++) for (var k = 0; k < dias[i].fichajes.length; k++) if (dias[i].fichajes[k].id === id) return { d: dias[i], f: dias[i].fichajes[k] };
    };
    $('c-dias').querySelectorAll('[data-ed]').forEach(function (b) { b.addEventListener('click', function () { var x = buscar(b.dataset.ed); modalFichaje(x.d.fecha, x.f); }); });
    $('c-dias').querySelectorAll('[data-an]').forEach(function (b) { b.addEventListener('click', function () { var x = buscar(b.dataset.an); modalAnular(x.d.fecha, x.f); }); });
    $('c-dias').querySelectorAll('[data-add]').forEach(function (b) { b.addEventListener('click', function () { modalFichaje(b.dataset.add, null); }); });
    $('c-dias').querySelectorAll('[data-jornada]').forEach(function (b) { b.addEventListener('click', function () { modalJornada(b.dataset.jornada); }); });
  }
  function opcionesTipo(sel, sinAlmuerzo) {
    return TIPOS_ELEGIBLES.filter(function (k) { return !sinAlmuerzo || k.indexOf('ALMUERZO') < 0; }).map(function (k) { return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + ETQ[k] + '</option>'; }).join('');
  }
  /** Editar (f) o añadir (f = null) un fichaje de un día. */
  function modalFichaje(fecha, f) {
    abrirModal('<h2>' + (f ? 'Editar fichaje' : 'Añadir fichaje') + '</h2><p class="ayuda">' + esc(S.fichajesNombre) + ' · ' + esc(fechaCorta(fecha)) +
      (f ? '<br>Original: ' + esc(etq(f)) + ' a las ' + esc(f.hora) + '. Quedará guardado como anulado y sustituido.' : '') + '</p>' +
      '<div class="fila2"><div><label for="mf-hora">Hora</label><input id="mf-hora" type="time" value="' + esc(f ? f.hora : '') + '"></div>' +
      '<div><label for="mf-tipo">Tipo</label><select id="mf-tipo">' + opcionesTipo(f ? tipoConNombre(f) : 'SALIDA') + '</select></div></div>' +
      '<label for="mf-motivo">Motivo (obligatorio)</label><textarea id="mf-motivo" placeholder="Ej.: olvidó fichar la salida; confirmado por el empleado.">' + esc(motivoPrevio()) + '</textarea>' +
      '<div class="acciones"><button class="btn sec" id="mf-no">Cancelar</button><button class="btn" id="mf-ok">Guardar</button></div>');
    $('mf-no').addEventListener('click', cerrarModal);
    $('mf-ok').addEventListener('click', function () {
      var hora = $('mf-hora').value, motivo = $('mf-motivo').value.trim();
      if (!hora) return toast('Pon la hora.');
      var malTipo = validarTipoHora($('mf-tipo').value, hora); if (malTipo) return toast(malTipo, 6000);
      if (motivo.length < 5) return toast('Escribe el motivo.');
      S.ultimoMotivo = motivo;
      var tipo = $('mf-tipo').value, email = $('c-empleado').value;
      if (f) anularLocal(f, motivo);
      anadirLocal(fecha, hora, tipo);
      cerrarModal(); pintarFichajes();
      enCola(function () {
        return f ? api({ action: 'adminModificarFichaje', id: f.id, hora: hora, tipo: tipo, motivo: motivo })
                 : api({ action: 'adminCorreccion', email: email, fecha: fecha, hora: hora, tipo: tipo, motivo: motivo });
      }, refrescarFichajes);
    });
  }
  function modalAnular(fecha, f) {
    abrirModal('<h2>Anular fichaje</h2><p class="ayuda">' + esc(S.fichajesNombre) + ' · ' + esc(fechaCorta(fecha)) + ' · <b>' + esc(etq(f)) + ' ' + esc(f.hora) +
      '</b><br>Deja de contar en las horas y en los Excel, pero queda guardado (anulado) con tu nombre y el motivo.</p>' +
      '<label for="ma-motivo">Motivo (obligatorio)</label><textarea id="ma-motivo" placeholder="Ej.: fichaje duplicado por error.">' + esc(motivoPrevio()) + '</textarea>' +
      '<div class="acciones"><button class="btn sec" id="ma-no">Cancelar</button><button class="btn peligro" id="ma-ok">Anular</button></div>');
    $('ma-no').addEventListener('click', cerrarModal);
    $('ma-ok').addEventListener('click', function () {
      var motivo = $('ma-motivo').value.trim();
      if (motivo.length < 5) return toast('Escribe el motivo.');
      S.ultimoMotivo = motivo;
      anularLocal(f, motivo); cerrarModal(); pintarFichajes();
      enCola(function () { return api({ action: 'adminAnularFichaje', id: f.id, motivo: motivo }); }, refrescarFichajes);
    });
  }
  /** Rellena un día olvidado entero con el horario habitual (editable antes de guardar). */
  function modalJornada(fecha) {
    var dow = new Date(fecha + 'T12:00:00').getDay();
    var mm = fecha.slice(5, 10), cf = (S.ajustes && S.ajustes.config) || {}, verano = mm >= (cf.VERANO_DESDE || '07-01') && mm <= (cf.VERANO_HASTA || '08-31');
    var filas = verano ? [['ENTRADA', '08:00'], ['SALIDA', '15:00']] : dow === 5 ? [['ENTRADA', '08:00'], ['SALIDA', '14:00']]
      : [['ENTRADA', '08:00'], ['INICIO_COMIDA', '14:00'], ['FIN_COMIDA', '15:00'], ['SALIDA', '17:30']];
    abrirModal('<h2>Jornada completa</h2><p class="ayuda">' + esc(S.fichajesNombre) + ' · ' + esc(fechaCorta(fecha)) + '. Revisa las horas antes de guardar.</p>' +
      filas.map(function (x, i) {
        return '<div class="fila2"><div><select class="mj-tipo">' + opcionesTipo(x[0]) + '</select></div><div><input class="mj-hora" type="time" value="' + x[1] + '"></div></div>' + '<div style="height:8px"></div>';
      }).join('') +
      '<label for="mj-motivo">Motivo (obligatorio)</label><textarea id="mj-motivo" placeholder="Ej.: no fichó en todo el día; confirmado por el empleado.">' + esc(motivoPrevio()) + '</textarea>' +
      '<div class="acciones"><button class="btn sec" id="mj-no">Cancelar</button><button class="btn" id="mj-ok">Guardar</button></div>');
    $('mj-no').addEventListener('click', cerrarModal);
    $('mj-ok').addEventListener('click', function () {
      var motivo = $('mj-motivo').value.trim();
      if (motivo.length < 5) return toast('Escribe el motivo.');
      var tipos = $('modal-hoja').querySelectorAll('.mj-tipo'), horas = $('modal-hoja').querySelectorAll('.mj-hora');
      var lista = [];
      for (var i = 0; i < tipos.length; i++) if (horas[i].value) lista.push({ tipo: tipos[i].value, hora: horas[i].value });
      lista.sort(function (a, b) { return a.hora < b.hora ? -1 : 1; });
      for (var k = 0; k < lista.length; k++) { var mt = validarTipoHora(lista[k].tipo, lista[k].hora); if (mt) return toast(mt, 6000); }
      S.ultimoMotivo = motivo;
      var email = $('c-empleado').value;
      lista.forEach(function (x) { anadirLocal(fecha, x.hora, x.tipo); });
      cerrarModal(); pintarFichajes();
      lista.forEach(function (x) {
        enCola(function () { return api({ action: 'adminCorreccion', email: email, fecha: fecha, hora: x.hora, tipo: x.tipo, motivo: motivo }); }, refrescarFichajes);
      });
    });
  }

  // ----- Informes -----
  opcionesMeses($('i-mes'), 36);
  $('e-desde').value = hoyISO().slice(0, 8) + '01'; $('e-hasta').value = hoyISO();
  $('i-descargar').addEventListener('click', function () {
    if (!$('i-empleado').value) return toast('Elige un empleado.');
    cargando(true, 'Generando ' + ($('i-archivo').value === 'pdf' ? 'PDF' : 'Excel') + '…');
    api({ action: 'adminInforme', email: $('i-empleado').value, mes: $('i-mes').value, formato: $('i-formato').value, archivo: $('i-archivo').value }).then(descargarXlsx)
      .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  });
  // Selector de mes y año para la descarga de todos
  (function () {
    var d = new Date(), y = d.getFullYear();
    $('z-mes').innerHTML = MESES.map(function (m, i) { return '<option value="' + ('0' + (i + 1)).slice(-2) + '">' + m.charAt(0).toUpperCase() + m.slice(1) + '</option>'; }).join('');
    var anios = ''; for (var a = y; a >= y - 4; a--) anios += '<option>' + a + '</option>';
    $('z-anio').innerHTML = anios;
    d.setDate(1); d.setMonth(d.getMonth() - 1); // por defecto, el mes pasado
    $('z-mes').value = ('0' + (d.getMonth() + 1)).slice(-2); $('z-anio').value = String(d.getFullYear());
  })();

  // ZIP mínimo (sin compresión: los .xlsx ya van comprimidos) armado en el propio dispositivo
  var CRC = (function () { var t = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function crearZip(archivos) {
    var enc = new TextEncoder(), partes = [], central = [], off = 0;
    var ah = new Date(), hDos = (ah.getHours() << 11) | (ah.getMinutes() << 5) | (ah.getSeconds() >> 1),
        fDos = ((ah.getFullYear() - 1980) << 9) | ((ah.getMonth() + 1) << 5) | ah.getDate();
    var u16 = function (v) { return [v & 255, (v >>> 8) & 255]; }, u32 = function (v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; };
    archivos.forEach(function (a) {
      var nom = enc.encode(a.nombre), crc = crc32(a.datos), tam = a.datos.length;
      var cab = [].concat([0x50, 0x4b, 3, 4], u16(20), u16(0x0800), u16(0), u16(hDos), u16(fDos), u32(crc), u32(tam), u32(tam), u16(nom.length), u16(0));
      partes.push(new Uint8Array(cab), nom, a.datos);
      central.push(new Uint8Array([].concat([0x50, 0x4b, 1, 2], u16(20), u16(20), u16(0x0800), u16(0), u16(hDos), u16(fDos), u32(crc), u32(tam), u32(tam),
        u16(nom.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), nom);
      off += cab.length + nom.length + tam;
    });
    var tamC = central.reduce(function (t, x) { return t + x.length; }, 0);
    var fin = new Uint8Array([].concat([0x50, 0x4b, 5, 6], u16(0), u16(0), u16(archivos.length), u16(archivos.length), u32(tamC), u32(off), u16(0)));
    return new Blob(partes.concat(central, [fin]), { type: 'application/zip' });
  }
  function b64aBytes(b64) { var bin = atob(b64), r = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) r[i] = bin.charCodeAt(i); return r; }

  $('z-descargar').addEventListener('click', function () {
    var mes = $('z-anio').value + '-' + $('z-mes').value, formato = $('z-formato').value, archivoZip = $('z-archivo').value;
    if (mes > hoyISO().slice(0, 7)) return toast('Ese mes todavía no ha llegado.');
    cargarEmpleados().then(function () {
      var gente = S.empleados.filter(function (u) { return u.activo && deFiltro(u); })
        .sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
      if (!gente.length) return toast('No hay empleados activos.');
      var multi = !S.filtro && multiempresa();
      var limpio = function (t) { return String(t).replace(/[\\\/:*?"<>|]/g, '').trim() || 'Empresa'; };
      var tareas = [];
      gente.forEach(function (u) {
        if (formato !== 'completo') tareas.push({ u: u, f: 'inspeccion' });
        if (formato !== 'inspeccion') tareas.push({ u: u, f: 'completo' });
      });
      var archivos = [], fallos = [], resumen = {}, hechas = 0, i = 0, parar = false;
      $('z-descargar').disabled = true;
      cargando(true);
      var txt = function () { $('cargando-txt').textContent = 'Generando archivo ' + hechas + ' de ' + tareas.length + '… (no cierres la app)'; };
      txt();
      function siguiente() {
        if (parar || i >= tareas.length) return Promise.resolve();
        var t = tareas[i++];
        var carpeta = (multi ? limpio(nombreEmpresa(t.u.idEmpresa)) + '/' : '') + (formato === 'ambos' ? (t.f === 'completo' ? 'Completo/' : 'Inspección/') : '');
        return api({ action: 'adminInforme', email: t.u.email, mes: mes, formato: t.f, archivo: archivoZip }).then(function (r) {
          archivos.push({ nombre: carpeta + r.nombreArchivo, datos: b64aBytes(r.base64) });
          if (r.totales) (resumen[t.u.idEmpresa || ''] = resumen[t.u.idEmpresa || ''] || []).push({ nombre: t.u.nombre, nif: t.u.nif, email: t.u.email, puesto: t.u.puesto,
            dias: r.totales.dias, minutos: r.totales.minutos, extra: r.totales.extra, incidencias: r.totales.incidencias });
        }).catch(function (e) {
          if (/Introduce tu PIN/.test(e.message)) parar = true;
          fallos.push(t.u.nombre + ': ' + e.message);
        }).then(function () { hechas++; txt(); return siguiente(); });
      }
      // 2 a la vez: más rápido sin que Google frene las exportaciones
      Promise.all([siguiente(), siguiente()]).then(function () {
        if (parar) throw new Error('El panel se ha cerrado por tiempo. Vuelve a abrirlo e inténtalo de nuevo.');
        $('cargando-txt').textContent = 'Generando el resumen…';
        return Promise.all(Object.keys(resumen).map(function (idEmp) {
          var carpeta = (multi ? limpio(nombreEmpresa(idEmp)) + '/' : '') + (formato === 'ambos' ? 'Completo/' : '');
          return api({ action: 'adminResumenMes', mes: mes, empresa: idEmp, filas: resumen[idEmp], archivo: archivoZip })
            .then(function (r) { archivos.push({ nombre: carpeta + r.nombreArchivo, datos: b64aBytes(r.base64) }); })
            .catch(function (e) { fallos.push('Resumen: ' + e.message); });
        }));
      }).then(function () {
        if (!archivos.length) throw new Error('No se pudo generar ningún Excel. ' + (fallos[0] || ''));
        archivos.sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
        descargar('Registro_jornada_' + mes + (formato === 'ambos' ? '' : '_' + formato) + '.zip', crearZip(archivos));
        if (fallos.length) {
          abrirModal('<h2>ZIP descargado con avisos</h2><p class="ayuda">' + archivos.length + ' archivos descargados. No se pudieron generar:</p><div class="aviso warn">' +
            fallos.map(esc).join('<br>') + '</div><p class="m">Puedes descargarlos uno a uno arriba.</p><button class="btn" id="zf-ok">Entendido</button>');
          $('zf-ok').addEventListener('click', cerrarModal);
        } else toast('✔ ZIP con ' + archivos.length + ' archivos descargado.', 6000);
      }).catch(function (e) { toast(e.message, 9000); })
        .finally(function () { cargando(false); $('z-descargar').disabled = false; });
    });
  });
  $('i-archivar').addEventListener('click', function () {
    var mes = $('i-mes').value;
    var quien = S.filtro ? nombreEmpresa(S.filtro) : (multiempresa() ? 'todas las empresas' : '');
    if (!confirm('¿Archivar en Google Drive los informes de ' + $('i-mes').selectedOptions[0].textContent + (quien ? ' (' + quien + ')' : '') + '?\nSi ya existían, se sustituyen por los nuevos.')) return;
    cargando(true, 'Generando los Excel de cada empleado… puede tardar 2–3 minutos.');
    api({ action: 'adminArchivarMes', mes: mes, empresa: S.filtro }).then(function (r) {
      toast(r.mensaje, 7000);
      $('i-carpeta').innerHTML = '<a href="' + esc(r.carpetaUrl) + '" target="_blank" rel="noopener">Abrir la carpeta en Google Drive</a>';
    }).catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
  });
  $('i-auto').addEventListener('change', function () {
    var activar = this.checked, chk = this;
    cargando(true);
    api({ action: 'adminArchivoAuto', activar: activar }).then(function (r) { toast(r.mensaje, 6000); })
      .catch(function (e) { chk.checked = !activar; toast(e.message); }).finally(function () { cargando(false); });
  });
  $('e-descargar').addEventListener('click', function () {
    cargando(true);
    api({ action: 'adminExport', desde: $('e-desde').value, hasta: $('e-hasta').value, empresa: S.filtro }).then(function (r) {
      descargar(r.nombreArchivo, new Blob(['﻿' + r.csv], { type: 'text/csv;charset=utf-8' }));
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  });

  // ----- Ajustes -----
  function cargarAjustes() {
    return api({ action: 'adminAjustes' }).then(function (r) {
      S.ajustes = r;
      actualizarEmpresas(r.empresas); pintarEmpresas(r.empresas);
      $('s-prec').value = r.config.PRECISION_MAX_M; $('s-sesion').value = r.config.SESION_DIAS; $('s-hmax').value = r.config.HORAS_MAX_JORNADA_ABIERTA;
      $('i-auto').checked = !!r.archivoAuto;
      $('s-geocerca').checked = r.config.GEOCERCA_ACTIVA !== false;
      S.canales = r.config.canales || {}; pintarCanalesEmpresa(r.config.eventosEmpleado || [], r.config.AVISOS_EMPLEADO || {});
      $('s-push').checked = !!r.config.AVISOS_PUSH; $('s-margen').value = String(r.config.AVISO_MARGEN_MIN == null ? 10 : r.config.AVISO_MARGEN_MIN);
      var at = r.config.AVISO_TIPOS || {};
      $('s-av-ent').checked = at.entrada !== false; $('s-av-ic').checked = at.inicioComida !== false; $('s-av-fc').checked = at.finComida !== false; $('s-av-sal').checked = at.salida !== false;
      $('s-mod-mod').checked = r.config.MODALIDADES_ACTIVAS !== false;
      pintarFirebase(r.config.firebase); cargarHorarios(); $('s-hz-edita').checked = r.config.HORARIO_EMPLEADO_EDITA !== false;
      $('s-vac').value = r.config.VACACIONES_DIAS == null ? 22 : r.config.VACACIONES_DIAS;
      $('s-nominas').checked = !!r.config.NOMINAS_ACTIVAS;
      S.destinos = JSON.parse(JSON.stringify(r.config.avisosDestinos || [])); S.tiposAviso = r.config.tiposAviso || {};
      cargarEmpleados().then(function () { pintarVersionAdmin(r.config); });
      pintarDestinos();
      $('s-mod-vac').checked = r.config.VACACIONES_ACTIVAS !== false; $('s-mod-he').checked = r.config.HORAS_EXTRA_ACTIVAS !== false;
      $('s-mod-cor').checked = r.config.CORRECCIONES_ACTIVAS !== false; $('s-mod-inc').checked = r.config.INCIDENCIAS_ACTIVAS !== false;
      $('s-admin-min').value = String(r.config.ADMIN_MINUTOS || 360);
      $('s-almuerzo').checked = r.config.ALMUERZO_ACTIVO !== false;
      $('s-firma').checked = r.config.FIRMA_APP !== false;
      $('s-vinc').checked = !!r.config.VINCULAR_DISPOSITIVO; $('s-vinc-auto').checked = r.config.VINCULAR_AUTO_PRIMERO !== false;
      $('s-email-info').innerHTML = (r.config.ultimoErrorEmail ? '<div class="inc" style="margin-top:4px">Último error al enviar: ' + esc(r.config.ultimoErrorEmail) + '</div>' : '');
      $('s-h-entrada').value = r.config.HORA_AVISO_ENTRADA || '08:30';
      $('s-h-salida').value = r.config.HORA_AVISO_SALIDA || '18:00';
      $('s-h-viernes').value = r.config.HORA_AVISO_SALIDA_VIERNES || '14:30';
      var anio = hoyISO().slice(0, 4);
      $('s-j-lj').value = r.config.JORNADA_LJ || '08:30'; $('s-j-v').value = r.config.JORNADA_V || '06:00';
      $('s-j-verano').value = r.config.JORNADA_VERANO || '07:00';
      $('s-v-desde').value = anio + '-' + (r.config.VERANO_DESDE || '07-01'); $('s-v-hasta').value = anio + '-' + (r.config.VERANO_HASTA || '08-31');

      if (r.carpetaUrl) $('i-carpeta').innerHTML = '<a href="' + esc(r.carpetaUrl) + '" target="_blank" rel="noopener">Abrir la carpeta de archivo en Google Drive</a>';
      pintarSedes(r.sedes);
    }).catch(function (e) { toast(e.message); });
  }
  function pintarDestinos() {
    var tipos = S.tiposAviso || {};
    $('s-destinos').innerHTML = (S.destinos || []).map(function (d, i) {
      return '<div class="dest' + (d.activo ? '' : ' pausado') + '"><div class="cab"><b style="word-break:break-all">' + esc(d.email) + '</b>' +
        '<div style="display:flex;gap:6px"><button class="btn sec peq" data-dpausa="' + i + '">' + (d.activo ? 'Pausar' : 'Reanudar') + '</button>' +
        '<button class="btn peligro peq" data-dquita="' + i + '" aria-label="Quitar">×</button></div></div>' +
        (d.activo ? '' : '<div class="m" style="margin-top:4px">En pausa: no recibe ningún aviso.</div>') +
        '<table class="canal"><tr><th>Aviso</th><th title="Le llega un email">✉️ Email</th><th title="Notificación en el móvil u ordenador donde tenga la app con los avisos activados">📱 Notificación</th></tr>' +
        Object.keys(tipos).map(function (k) {
          var dis = d.activo ? '' : ' disabled';
          return '<tr><td>' + esc(tipos[k]) + '</td>' +
            '<td><input type="checkbox" aria-label="Email: ' + esc(tipos[k]) + '" data-dtipo="' + i + '|' + k + '"' + (d.tipos[k] !== false ? ' checked' : '') + dis + '></td>' +
            '<td><input type="checkbox" aria-label="Notificación: ' + esc(tipos[k]) + '" data-dmovil="' + i + '|' + k + '"' + (!d.movil || d.movil[k] !== false ? ' checked' : '') + dis + '></td></tr>';
        }).join('') + '</table></div>';
    }).join('') || '<p class="m">Nadie recibe avisos. Añade al menos un email.</p>';
    $('s-destinos').querySelectorAll('[data-dpausa]').forEach(function (b) {
      b.addEventListener('click', function () { var d = S.destinos[Number(b.dataset.dpausa)]; d.activo = !d.activo; pintarDestinos(); });
    });
    $('s-destinos').querySelectorAll('[data-dquita]').forEach(function (b) {
      b.addEventListener('click', function () { S.destinos.splice(Number(b.dataset.dquita), 1); pintarDestinos(); });
    });
    $('s-destinos').querySelectorAll('[data-dtipo]').forEach(function (c) {
      c.addEventListener('change', function () { var p = c.dataset.dtipo.split('|'); S.destinos[Number(p[0])].tipos[p[1]] = c.checked; });
    });
    $('s-destinos').querySelectorAll('[data-dmovil]').forEach(function (c) {
      c.addEventListener('change', function () { var p = c.dataset.dmovil.split('|'), d = S.destinos[Number(p[0])]; d.movil = d.movil || {}; d.movil[p[1]] = c.checked; });
    });
  }
  $('s-dest-add').addEventListener('click', function () {
    var e = $('s-dest-nuevo').value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return toast('Escribe un email válido.');
    S.destinos = S.destinos || [];
    if (S.destinos.some(function (d) { return d.email === e; })) return toast('Ya está en la lista.');
    var t = {}; Object.keys(S.tiposAviso || {}).forEach(function (k) { t[k] = true; });
    S.destinos.push({ email: e, activo: true, tipos: t, movil: JSON.parse(JSON.stringify(t)) }); $('s-dest-nuevo').value = ''; pintarDestinos();
    toast('Añadido. Pulsa «Guardar ajustes» para que cuente.');
  });
  $('s-purgar').addEventListener('click', function () {
    cargando(true, 'Revisando…');
    api({ action: 'adminPurgarAntiguos' }).then(function (r) {
      if (!r.borrables) return toast(r.mensaje);
      abrirModal('<h2>Borrar registros antiguos</h2><p class="ayuda">Hay <b>' + r.borrables + ' fichajes anteriores al ' + esc(fechaCorta(r.limite)) +
        '</b> (más de 4 años). Se borrarán también sus jornadas y correcciones.</p><div class="aviso warn">No se puede deshacer. Si quieres conservar una copia, archiva antes esos meses en Drive (Informes).</div>' +
        '<div class="acciones"><button class="btn sec" id="pg-no">Cancelar</button><button class="btn peligro" id="pg-ok">Borrar ' + r.borrables + '</button></div>');
      $('pg-no').addEventListener('click', cerrarModal);
      $('pg-ok').addEventListener('click', function () {
        cargando(true, 'Borrando…');
        api({ action: 'adminPurgarAntiguos', confirmar: true }).then(function (k) { cerrarModal(); toast(k.mensaje, 6000); })
          .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
      });
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  });
  $('s-probar').addEventListener('click', function () {
    cargando(true, 'Enviando email de prueba…');
    api({ action: 'adminProbarEmail' }).then(function (r) { toast(r.mensaje, 8000); })
      .catch(function (e) { toast(e.message, 12000); }).finally(function () { cargando(false); cargarAjustes(); });
  });
  function pintarSedes(sedes) {
    $('s-sedes').innerHTML = sedes.map(function (s, i) {
      var mapa = isFinite(s.lat) && isFinite(s.lng) ? 'https://www.google.com/maps?q=' + s.lat + ',' + s.lng : '';
      return '<div class="sede" data-i="' + i + '">' +
        '<div class="fila2"><div><label>ID</label><input class="sd-id" value="' + esc(s.id) + '"' + (s.existente === false ? '' : ' disabled') + '></div>' +
        '<div><label>Nombre</label><input class="sd-nombre" value="' + esc(s.nombre) + '"></div></div>' +
        '<div class="fila2"><div><label>Latitud</label><input class="sd-lat" inputmode="decimal" value="' + esc(s.lat) + '"></div>' +
        '<div><label>Longitud</label><input class="sd-lng" inputmode="decimal" value="' + esc(s.lng) + '"></div></div>' +
        '<div class="fila2"><div><label>Radio (m)</label><input class="sd-radio" type="number" inputmode="numeric" min="20" max="5000" value="' + esc(s.radio) + '"></div>' +
        '<div><label>&nbsp;</label><div class="interruptor" style="height:48px"><span>Activa</span><input type="checkbox" class="sd-activa"' + (s.activa ? ' checked' : '') + '></div></div></div>' +
        '<div class="acciones"><button class="btn sec peq sd-aqui">Usar mi ubicación actual</button>' +
        (mapa ? '<a class="btn sec peq" style="text-align:center;text-decoration:none" href="' + esc(mapa) + '" target="_blank" rel="noopener">Ver en el mapa</a>' : '') + '</div></div>';
    }).join('');
    S.ajustes.sedes = sedes;
    $('s-sedes').querySelectorAll('.sede').forEach(function (div) {
      div.querySelector('.sd-aqui').addEventListener('click', function () {
        cargando(true, 'Obteniendo ubicación precisa…');
        Geo.obtenerPosicion({ tiempoMax: 15000, precisionObjetivo: 10 }).then(function (p) {
          div.querySelector('.sd-lat').value = p.lat.toFixed(6); div.querySelector('.sd-lng').value = p.lng.toFixed(6);
          toast('Ubicación tomada (precisión ±' + Math.round(p.precision) + ' m). Pulsa «Guardar ajustes».', 6000);
        }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
      });
    });
  }
  function leerSedes() {
    return Array.prototype.map.call($('s-sedes').querySelectorAll('.sede'), function (div) {
      return { id: div.querySelector('.sd-id').value.trim(), nombre: div.querySelector('.sd-nombre').value.trim(),
               lat: num(div.querySelector('.sd-lat').value), lng: num(div.querySelector('.sd-lng').value),
               radio: num(div.querySelector('.sd-radio').value), activa: div.querySelector('.sd-activa').checked };
    });
  }
  $('s-nueva').addEventListener('click', function () {
    var sedes = leerSedes().map(function (s) { s.existente = true; return s; });
    sedes.push({ id: 'OFI' + (sedes.length + 1), nombre: '', lat: '', lng: '', radio: 100, activa: true, existente: false });
    pintarSedes(sedes);
  });
  $('s-guardar').addEventListener('click', function () {
    if ($('s-push').checked && !(S.ajustes && S.ajustes.config.firebase && S.ajustes.config.firebase.cuenta)) return toast('Para activar los avisos en el móvil, primero completa la «Conexión para los avisos (Firebase)».', 7000);
    var sedes = leerSedes();
    if (leerEmpresas().some(function (e) { return !e.nombre; })) return toast('Pon el nombre de todas las empresas.');
    var grandes = sedes.filter(function (s) { return s.radio > 300; });
    if (grandes.length && !confirm('El radio de ' + grandes.map(function (s) { return s.nombre || s.id; }).join(', ') +
        ' es de ' + grandes[0].radio + ' m. Con un radio tan grande se podría fichar «en la oficina» desde bastante lejos. ¿Guardar igualmente?')) return;
    cargando(true);
    var emps = leerEmpresas();
    if (emps.some(function (e) { return !e.nombre; })) return toast('Pon el nombre de todas las empresas.');
    api({ action: 'adminGuardarAjustes', empresas: emps, config: { PRECISION_MAX_M: num($('s-prec').value),
          SESION_DIAS: num($('s-sesion').value), HORAS_MAX_JORNADA_ABIERTA: num($('s-hmax').value),
          GEOCERCA_ACTIVA: $('s-geocerca').checked, AVISOS_EMPLEADO: leerCanalesEmpresa(), HORARIO_EMPLEADO_EDITA: $('s-hz-edita').checked,
          AVISOS_PUSH: $('s-push').checked, AVISO_MARGEN_MIN: num($('s-margen').value), MODALIDADES_ACTIVAS: $('s-mod-mod').checked,
          AVISO_TIPOS: { entrada: $('s-av-ent').checked, inicioComida: $('s-av-ic').checked, finComida: $('s-av-fc').checked, salida: $('s-av-sal').checked },
          VACACIONES_DIAS: num($('s-vac').value), NOMINAS_ACTIVAS: $('s-nominas').checked, AVISOS_DESTINOS: S.destinos || undefined,
          VACACIONES_ACTIVAS: $('s-mod-vac').checked, HORAS_EXTRA_ACTIVAS: $('s-mod-he').checked, CORRECCIONES_ACTIVAS: $('s-mod-cor').checked,
          INCIDENCIAS_ACTIVAS: $('s-mod-inc').checked, ADMIN_MINUTOS: num($('s-admin-min').value),
          VINCULAR_DISPOSITIVO: $('s-vinc').checked, VERSION_MODO: $('s-ver-modo').value, ALMUERZO_ACTIVO: $('s-almuerzo').checked, FIRMA_APP: $('s-firma').checked, VINCULAR_AUTO_PRIMERO: $('s-vinc-auto').checked,
          HORA_AVISO_ENTRADA: $('s-h-entrada').value, HORA_AVISO_SALIDA: $('s-h-salida').value,
          HORA_AVISO_SALIDA_VIERNES: $('s-h-viernes').value,
          JORNADA_LJ: $('s-j-lj').value, JORNADA_V: $('s-j-v').value, JORNADA_VERANO: $('s-j-verano').value,
          VERANO_DESDE: $('s-v-desde').value.slice(5), VERANO_HASTA: $('s-v-hasta').value.slice(5) },
          sedes: sedes, appUrl: location.href.split('#')[0].split('?')[0] })
      .then(function (r) {
        toast(r.mensaje); S.nominasActivas = $('s-nominas').checked;
        var m = { vacaciones: $('s-mod-vac').checked, horasExtra: $('s-mod-he').checked, correcciones: $('s-mod-cor').checked, incidencias: $('s-mod-inc').checked, modalidades: $('s-mod-mod').checked };
        aplicarModulos(m); aplicarModulosAdmin(m); $('yo-nominas').classList.toggle('hidden', !S.nominasActivas); cargarAjustes(); })
      .catch(function (e) { toast(e.message, 7000); }).finally(function () { cargando(false); });
  });
  $('s-integridad').addEventListener('click', function () {
    cargando(true);
    api({ action: 'adminIntegridad' }).then(function (r) {
      $('s-integridad-res').innerHTML = '<div class="aviso ' + (r.integro ? 'ok' : 'bad') + '">' + esc(r.mensaje) + '</div>';
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  });

  // ----- Conexión con Coches -----
  function pintarCoches(r) {
    $('k-api').value = r.api || '';
    $('k-unico').checked = !!r.unico;
    $('nav-coches').classList.toggle('hidden', !r.unico);
    $('k-estado').innerHTML = '<div class="aviso ' + (r.conectado ? 'ok' : 'warn') + '">' + esc(r.mensaje) + '</div>' +
      (r.enlaces ? '<h3 style="margin-top:14px">Nombres en Coches</h3><p class="m">Cada persona tiene que estar enlazada con su nombre en Coches para que la reconozca. Los que no se reconocen solos («Juanma» ↔ «Juan Manuel…»), enlázalos aquí.</p>' +
        '<ul class="lista">' + r.enlaces.slice().sort(function (a, b) { return (a.coches ? 1 : 0) - (b.coches ? 1 : 0) || a.nombre.localeCompare(b.nombre, 'es'); }).map(function (e) {
          return '<li><div style="flex:1;min-width:0"><div class="t">' + esc(e.nombre) + (e.coches ? '' : ' <span class="chip est-PENDIENTE">' + (e.duda ? 'dudoso' : 'sin enlazar') + '</span>') + '</div></div>' +
            '<select data-kc="' + esc(e.email) + '" style="max-width:48%"><option value="">— Sin enlazar —</option>' + (r.listaCoches || []).map(function (n) {
              return '<option value="' + esc(n) + '"' + (n === e.coches ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></li>';
        }).join('') + '</ul>' : '');
    $('k-estado').querySelectorAll('[data-kc]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        cargando(true);
        api({ action: 'adminEnlazarCoches', email: sel.dataset.kc, nombreCoches: sel.value }).then(function (k) { toast(k.mensaje, 5000); pintarCoches(k); })
          .catch(function (e) { toast(e.message, 6000); cargarCoches(); }).finally(function () { cargando(false); });
      });
    });
  }
  function cargarCoches() {
    $('k-estado').innerHTML = '<p class="m">Comprobando conexión…</p>';
    return api({ action: 'adminCoches' }).then(pintarCoches).catch(function (e) { $('k-estado').innerHTML = '<div class="aviso warn">' + esc(e.message) + '</div>'; });
  }
  $('k-guardar').addEventListener('click', function () {
    cargando(true, 'Comprobando con la app de coches…');
    api({ action: 'adminGuardarCoches', api: $('k-api').value.trim(), pin: $('k-pin').value.trim() })
      .then(function (r) { $('k-pin').value = ''; pintarCoches(r); toast(r.conectado ? 'Conexión con Coches guardada.' : r.mensaje); })
      .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });
  $('k-unico').addEventListener('change', function () {
    var activar = this.checked, chk = this;
    var aviso = activar
      ? '¿Activar el PIN único?\n\nEn Coches, cada trabajador entrará eligiendo su nombre y con su PIN de 6 cifras de Fichaje. Asegúrate de que los nombres coinciden en las dos apps.'
      : '¿Desactivar el PIN único?\n\nCoches volverá a pedir su propio PIN de 4 cifras. Si los cambiaste con «Nuevo PIN para todos», los trabajadores no los conocen: consúltalos o cámbialos en el Admin de Coches y repártelos.';
    if (!confirm(aviso)) { chk.checked = !activar; return; }
    cargando(true);
    api({ action: 'adminGuardarCoches', unico: activar }).then(function (r) {
      pintarCoches(r); toast(activar ? 'PIN único para Coches activado.' : 'PIN único desactivado: Coches vuelve a su PIN de siempre.', 6000);
    }).catch(function (e) { chk.checked = !activar; toast(e.message, 6000); }).finally(function () { cargando(false); });
  });
  $('k-sync').addEventListener('click', function () {
    if (!confirm('¿Añadir a la lista de Coches a los empleados activos que aún no están? No se quita a nadie.')) return;
    cargando(true);
    api({ action: 'adminSincronizarCoches' }).then(function (r) { toast(r.mensaje, 6000); return cargarCoches(); })
      .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ----- Empresas y logos (ajustes) -----
  function pintarEmpresas(lista) {
    $('s-empresas').innerHTML = lista.map(function (e) {
      var nueva = e.existente === false;
      return '<div class="empresa" data-id="' + esc(e.id) + '" data-nueva="' + (nueva ? '1' : '') + '">' +
        '<label>Nombre / razón social</label><input class="em-nombre" value="' + esc(e.nombre || '') + '">' +
        '<div class="fila2"><div><label>CIF</label><input class="em-cif" value="' + esc(e.cif || '') + '"></div>' +
        '<div><label>Centro de trabajo</label><input class="em-centro" value="' + esc(e.centro || '') + '" placeholder="00"></div></div>' +
        '<label>Código de Cuenta de Cotización (Seguridad Social)</label><input class="em-ccc" value="' + esc(e.ccc || '') + '" placeholder="03/1234567/89">' +
        '<div class="fila2"><div></div>' +
        '<div><label>&nbsp;</label><div class="interruptor" style="height:48px"><span>Activa</span><input type="checkbox" class="em-activa"' + (e.activa !== false ? ' checked' : '') + '></div></div></div>' +
        '<label>Logo</label><div class="logo-prev em-logo">' + (nueva ? 'Guarda la empresa para poder subir su logo' : (e.logoId ? 'Cargando…' : 'Sin logo')) + '</div>' +
        (nueva ? '' : '<div class="acciones" style="margin-top:0"><button class="btn sec peq em-subir">Subir logo</button><button class="btn peligro peq em-quitar">Quitar logo</button></div>') +
        '</div>';
    }).join('');
    $('s-empresas').querySelectorAll('.empresa').forEach(function (div) {
      var e = lista.filter(function (x) { return x.id === div.dataset.id; })[0];
      if (!div.dataset.nueva && e.logoId) verLogoEmpresa(e.id, e.logoId, div.querySelector('.em-logo'));
      var sub = div.querySelector('.em-subir'), qui = div.querySelector('.em-quitar');
      if (sub) sub.addEventListener('click', function () { S.logoDestino = e.id; $('s-logo-file').click(); });
      if (qui) qui.addEventListener('click', function () {
        if (!confirm('¿Quitar el logo de ' + e.nombre + '?')) return;
        cargando(true);
        api({ action: 'adminBorrarLogo', idEmpresa: e.id }).then(function (r) {
          toast(r.mensaje); if (e.id === S.usuario.idEmpresa) cargarLogo(null); return cargarAjustes();
        }).catch(function (err) { toast(err.message); }).finally(function () { cargando(false); });
      });
    });
  }
  function verLogoEmpresa(id, logoId, cont) {
    var pintar = function (src) { cont.innerHTML = src ? '<img src="' + src + '" alt="Logo">' : 'Sin logo'; };
    if (S.logosEmp[logoId]) return pintar(S.logosEmp[logoId]);
    api({ action: 'logo', idEmpresa: id }).then(function (r) {
      var src = r.logo ? 'data:' + r.logo.mime + ';base64,' + r.logo.base64 : null;
      if (src) S.logosEmp[logoId] = src;
      pintar(src);
    }).catch(function () { pintar(null); });
  }
  function leerEmpresas() {
    return Array.prototype.map.call($('s-empresas').querySelectorAll('.empresa'), function (div) {
      return { id: div.dataset.id, nombre: div.querySelector('.em-nombre').value.trim(), cif: div.querySelector('.em-cif').value.trim(),
               ccc: div.querySelector('.em-ccc').value.trim(), centro: div.querySelector('.em-centro').value.trim(),
               activa: div.querySelector('.em-activa').checked };
    });
  }
  $('s-emp-nueva').addEventListener('click', function () {
    var actuales = leerEmpresas().map(function (e) {
      var orig = S.empresas.filter(function (x) { return x.id === e.id; })[0] || {};
      e.logoId = orig.logoId; e.existente = !!orig.id; return e;
    });
    var n = actuales.length + 1, ids = actuales.map(function (e) { return e.id; });
    while (ids.indexOf('EMP' + n) >= 0) n++;
    actuales.push({ id: 'EMP' + n, nombre: '', cif: '', activa: true, existente: false });
    pintarEmpresas(actuales);
    var campos = $('s-empresas').querySelectorAll('.em-nombre'); campos[campos.length - 1].focus();
  });
  $('s-logo-file').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = '';
    var destino = S.logoDestino;
    if (!f || !destino) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) return toast('El logo debe ser PNG o JPG.');
    var lector = new FileReader();
    lector.onload = function () {
      var img = new Image();
      img.onload = function () {
        // Reduce a 600 x 200 como máximo para que pese poco
        var k = Math.min(1, 600 / img.width, 200 / img.height);
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        var png = f.type === 'image/png';
        var dataUrl = c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9);
        cargando(true, 'Subiendo logo…');
        api({ action: 'adminSubirLogo', idEmpresa: destino, mime: png ? 'image/png' : 'image/jpeg', base64: dataUrl.split(',')[1] }).then(function (r) {
          S.logosEmp[r.logoVer] = dataUrl;
          if (destino === S.usuario.idEmpresa) {
            try { localStorage.setItem('fichaje_logo', JSON.stringify({ v: r.logoVer, src: dataUrl })); } catch (e) { /* */ }
            pintarLogo(dataUrl);
          }
          toast(r.mensaje); return cargarAjustes();
        }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
      };
      img.onerror = function () { toast('No se pudo leer la imagen.'); };
      img.src = lector.result;
    };
    lector.readAsDataURL(f);
  });

  // ----- Calendario -----
  function mesActual() { return hoyISO().slice(0, 7); }
  function moverMes(mes, n) {
    var y = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7)) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + ('0' + (m + 1)).slice(-2);
  }
  $('cal-ant').addEventListener('click', function () { S.calMes = moverMes(S.calMes, -1); cargarCalendario(); });
  $('cal-sig').addEventListener('click', function () { S.calMes = moverMes(S.calMes, 1); cargarCalendario(); });
  $('cal-nuevo').addEventListener('click', function () { formularioAusencia(null); });

  function cargarCalendario() {
    if (!S.calMes) S.calMes = mesActual();
    var y = Number(S.calMes.slice(0, 4)), m = Number(S.calMes.slice(5, 7));
    $('cal-titulo').textContent = MESES[m - 1] + ' ' + y;
    pintarCalendario([]);
    return api({ action: 'adminCalendario', mes: S.calMes }).then(function (r) {
      var emailsFiltro = {};
      S.empleados.filter(deFiltro).forEach(function (u) { emailsFiltro[u.email.toLowerCase()] = true; });
      S.calDatos = r.entradas.filter(function (e) {
        return !S.filtro || e.email === 'TODOS' || e.email === 'EMP:' + S.filtro || emailsFiltro[e.email];
      });
      pintarCalendario(S.calDatos);
    })
      .catch(function (e) { toast(e.message); });
  }
  function pintarCalendario(entradas) {
    var y = Number(S.calMes.slice(0, 4)), m = Number(S.calMes.slice(5, 7));
    var dias = new Date(y, m, 0).getDate();
    var primero = (new Date(y, m - 1, 1).getDay() + 6) % 7; // lunes = 0
    var porDia = {};
    entradas.forEach(function (e) { (porDia[e.fecha] = porDia[e.fecha] || []).push(e); });
    var html = ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map(function (d) { return '<div class="dow">' + d + '</div>'; }).join('');
    for (var i = 0; i < primero; i++) html += '<div class="dia vacio"></div>';
    var hoy = hoyISO();
    for (var d = 1; d <= dias; d++) {
      var f = S.calMes + '-' + ('0' + d).slice(-2);
      var dow = (primero + d - 1) % 7;
      var lista = porDia[f] || [];
      var festivo = lista.some(function (e) { return e.tipo === 'FESTIVO'; });
      var cls = 'dia' + (dow >= 5 ? ' finde' : '') + (festivo ? ' festivo' : '') + (f === hoy ? ' hoy' : '');
      var ets = lista.slice(0, 2).map(function (e) {
        var txt = e.tipo === 'FESTIVO' ? (e.nota || 'Festivo') + (e.email.indexOf('EMP:') === 0 && !S.filtro ? ' · ' + e.nombre : '') : e.nombre.split(' ')[0];
        return '<span class="et t-' + esc(e.tipo) + '">' + esc(txt) + '</span>';
      }).join('') + (lista.length > 2 ? '<span class="m" style="font-size:10px">+' + (lista.length - 2) + ' más</span>' : '');
      html += '<button class="' + cls + '" data-f="' + f + '"><span class="num">' + d + '</span>' + ets + '</button>';
    }
    $('cal-grid').innerHTML = html;
    $('cal-grid').querySelectorAll('button[data-f]').forEach(function (b) {
      b.addEventListener('click', function () { verDia(b.dataset.f); });
    });
  }

  function verDia(fecha) {
    var lista = (S.calDatos || []).filter(function (e) { return e.fecha === fecha; });
    var d = new Date(fecha + 'T12:00:00');
    var titulo = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    abrirModal('<h2 style="text-transform:capitalize">' + esc(titulo) + '</h2>' +
      (lista.length ? '<ul class="lista">' + lista.map(function (e) {
        return '<li><div><span class="et t-' + esc(e.tipo) + '" style="font-size:12px;padding:3px 8px;border-radius:999px;color:#fff">' + esc(e.etiqueta) + '</span> ' +
               '<b>' + esc(e.nombre) + '</b>' + (e.nota ? '<div class="m">' + esc(e.nota) + '</div>' : '') + '</div>' +
               '<button class="btn peligro peq" data-id="' + esc(e.id) + '">Quitar</button></li>';
      }).join('') + '</ul>' : '<p class="ayuda">Nada marcado este día.</p>') +
      '<div class="acciones"><button class="btn sec" id="d-cerrar">Cerrar</button><button class="btn" id="d-anadir">+ Marcar este día</button></div>');
    $('d-cerrar').addEventListener('click', cerrarModal);
    $('d-anadir').addEventListener('click', function () { formularioAusencia(fecha); });
    $('modal-hoja').querySelectorAll('button[data-id]').forEach(function (b) {
      b.addEventListener('click', function () {
        cargando(true);
        api({ action: 'adminBorrarCalendario', ids: [b.dataset.id] }).then(function (r) {
          toast(r.mensaje); return cargarCalendario();
        }).then(function () { verDia(fecha); }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
      });
    });
  }

  function formularioAusencia(fecha, preset) {
    var hoy = fecha || hoyISO();
    var activos = S.empleados.filter(function (u) { return u.activo && deFiltro(u); });
    abrirModal('<h2>Marcar días</h2>' +
      '<label>¿Qué es?</label><div class="tipos" id="f-tipos">' +
      Object.keys(TIPOS_CAL).map(function (k, i) {
        return '<button data-t="' + k + '"' + (i === 0 && !fecha ? '' : '') + '>' + TIPOS_CAL[k] + (k === 'FESTIVO' ? '<div class="m" style="font-weight:400">' + (multiempresa() ? 'por empresa' : 'toda la empresa') + '</div>' : '') + '</button>';
      }).join('') + '</div>' +
      '<div class="fila2"><div><label for="f-desde">Desde</label><input id="f-desde" type="date" value="' + hoy + '"></div>' +
      '<div><label for="f-hasta">Hasta (incluido)</label><input id="f-hasta" type="date" value="' + hoy + '"></div></div>' +
      (multiempresa() ? '<div id="f-empresa-fila" class="hidden"><label for="f-empresa">¿Para qué empresa?</label><select id="f-empresa">' +
        '<option value="">Todas las empresas</option>' + S.empresas.filter(function (e) { return e.activa; }).map(function (e) {
          return '<option value="' + esc(e.id) + '"' + (e.id === S.filtro ? ' selected' : '') + '>' + esc(e.nombre) + '</option>';
        }).join('') + '</select></div>' : '') +
      '<div id="f-personas"><label>¿Quién?</label><div class="checks">' +
      '<label><input type="checkbox" id="f-todos"> <b>Seleccionar a todos</b></label>' +
      activos.map(function (u) { return '<label><input type="checkbox" class="f-emp" value="' + esc(u.email) + '"> ' + esc(u.nombre) + '</label>'; }).join('') +
      '</div></div>' +
      '<label for="f-nota">Nota (opcional)</label><input id="f-nota" placeholder="Ej.: Fiestas patronales (no pongas datos médicos)">' +
      '<p class="m" style="margin-top:8px">Los sábados y domingos se saltan automáticamente (salvo en festivos).</p>' +
      '<div class="acciones"><button class="btn sec" id="f-cancelar">Cancelar</button><button class="btn" id="f-guardar">Guardar</button></div>');
    var tipo = null;
    $('f-tipos').querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        tipo = b.dataset.t;
        $('f-tipos').querySelectorAll('button').forEach(function (x) { x.classList.toggle('sel', x === b); });
        $('f-personas').classList.toggle('hidden', tipo === 'FESTIVO');
        if ($('f-empresa-fila')) $('f-empresa-fila').classList.toggle('hidden', tipo !== 'FESTIVO');
      });
    });
    $('f-desde').addEventListener('change', function () { if ($('f-hasta').value < this.value) $('f-hasta').value = this.value; });
    if (preset) {
      var bt = $('f-tipos').querySelector('[data-t="' + preset.tipo + '"]'); if (bt) bt.click();
      if (preset.desde) { $('f-desde').value = preset.desde; $('f-hasta').value = preset.hasta; }
      if (preset.todos) { $('f-todos').checked = true; $('modal-hoja').querySelectorAll('.f-emp').forEach(function (c) { c.checked = true; }); }
      if (preset.nota) $('f-nota').value = preset.nota;
    }
    $('f-todos').addEventListener('change', function () {
      var on = this.checked; $('modal-hoja').querySelectorAll('.f-emp').forEach(function (c) { c.checked = on; });
    });
    $('f-cancelar').addEventListener('click', cerrarModal);
    $('f-guardar').addEventListener('click', function () {
      if (!tipo) return toast('Elige qué es: festivo, vacaciones, baja…');
      if (preset && $('f-hasta').value < $('f-desde').value) return toast('Revisa las fechas.');
      var emails = Array.prototype.map.call($('modal-hoja').querySelectorAll('.f-emp:checked'), function (c) { return c.value; });
      if (tipo !== 'FESTIVO' && !emails.length) return toast('Marca al menos a una persona.');
      cargando(true);
      api({ action: 'adminGuardarCalendario', tipo: tipo, desde: $('f-desde').value, hasta: $('f-hasta').value, emails: emails, nota: $('f-nota').value,
            empresa: $('f-empresa') ? $('f-empresa').value : '' })
        .then(function (r) {
          cerrarModal(); toast(r.mensaje); S.calMes = $('f-desde').value.slice(0, 7);
          return preset ? cargarSolicitudes() : cargarCalendario();
        })
        .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
  }

  // =================================================================
  // VACACIONES (empleado)
  // =================================================================
  function txtPeriodo(a, b) { return a === b ? fechaCorta(a) : fechaCorta(a) + ' – ' + fechaCorta(b); }
  function cargarVacaciones() {
    cargarMiCalendario();
    apiCache({ action: 'misVacaciones' }, function (r) {
      var s = r.saldo;
      $('vac-disp').textContent = s.disponibles;
      $('vac-disp').style.color = s.disponibles < 0 ? 'var(--bad)' : '';
      $('vac-disp-txt').textContent = (s.disponibles === 1 ? 'día disponible' : 'días disponibles') + ' en ' + s.anio;
      $('vac-kpis').innerHTML = [['Al año', s.asignados], ['Ya disfrutados', s.disfrutados], ['Aprobados y pendientes de disfrutar', s.programados + (s.pendientes ? ' + ' + s.pendientes + '*' : '')]]
        .map(function (k) { return '<div class="kpi"><b>' + k[1] + '</b><span>' + k[0] + '</span></div>'; }).join('');
      var extra = (s.ajustes || []).map(function (a) { return (a.dias > 0 ? '+' : '') + a.dias + ' ' + esc(a.motivo); });
      $('vac-periodos').innerHTML = (extra.length ? '<b>Tus ' + s.asignados + ' días incluyen:</b> ' + s.base + ' del año' + extra.map(function (t) { return ' · ' + t; }).join('') + '<br>' : '') + (s.periodos.length ? '<b>Tus vacaciones de ' + s.anio + ':</b> ' + s.periodos.map(function (p) {
        return txtPeriodo(p.desde, p.hasta) + ' (' + p.dias + ')'; }).join(' · ') : 'Aún no tienes vacaciones aprobadas este año.') +
        (s.pendientes ? '<br>* ' + s.pendientes + ' días en solicitudes pendientes de aprobar.' : '');
      $('vac-lista').innerHTML = r.solicitudes.map(function (x) {
        return '<li><div><div class="t">' + esc(txtPeriodo(x.desde, x.hasta)) + ' · ' + x.dias + ' días</div>' +
          (x.comentario ? '<div class="m">«' + esc(x.comentario) + '»</div>' : '') +
          (x.respuesta ? '<div class="m"><b>Respuesta:</b> ' + esc(x.respuesta) + '</div>' : '') + '</div>' +
          '<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><span class="chip est-' + esc(x.estado) + '">' + esc(x.estadoTxt) + '</span>' +
          (x.estado === 'PENDIENTE' ? '<button class="btn sec peq" data-cancel="' + esc(x.id) + '">Cancelar</button>' : '') + '</div></li>';
      }).join('') || '<li class="m">No has pedido vacaciones todavía.</li>';
      $('vac-lista').querySelectorAll('[data-cancel]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Cancelar esta solicitud?')) return;
          cargando(true);
          api({ action: 'cancelarSolicitud', id: b.dataset.cancel }).then(function (r) { toast(r.mensaje); cargarVacaciones(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { toast(e.message); });
  }
  $('vac-desde').addEventListener('change', function () { if (!$('vac-hasta').value || $('vac-hasta').value < this.value) $('vac-hasta').value = this.value; });
  $('vac-enviar').addEventListener('click', function () {
    var d = $('vac-desde').value, h = $('vac-hasta').value;
    if (!d || !h) return toast('Elige las fechas.');
    if (h < d) return toast('La fecha final es anterior a la inicial.');
    cargando(true, 'Enviando…');
    api({ action: 'solicitarVacaciones', desde: d, hasta: h, comentario: $('vac-com').value.trim() }).then(function (r) {
      toast(r.mensaje, 6000); $('vac-desde').value = ''; $('vac-hasta').value = ''; $('vac-com').value = ''; cargarVacaciones();
    }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ----- Pestañas Vacaciones / Horas extra (empleado) -----
  $('sol-tabs').querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () {
      S.solTab = b.dataset.t;
      $('sol-tabs').querySelectorAll('button').forEach(function (x) { x.classList.toggle('activo', x === b); });
      abrirSolTab(S.solTab);
    });
  });
  function abrirSolTab(t) {
    S.solTab = t;
    $('sol-tabs').querySelectorAll('button').forEach(function (x) { x.classList.toggle('activo', x.dataset.t === t); });
    ['sol-vac', 'sol-he', 'sol-cor', 'sol-mod', 'sol-inc'].forEach(function (id) { $(id).classList.toggle('hidden', id !== t); });
    if (t === 'sol-he') cargarHorasExtra(); else if (t === 'sol-cor') cargarCorrecciones(); else if (t === 'sol-inc') cargarIncidencias(); else if (t === 'sol-mod') cargarModalidades(); else cargarVacaciones();
  }
  function hmTxt(min) { min = Math.round(min || 0); return Math.floor(min / 60) + 'h' + (min % 60 ? ' ' + ('0' + (min % 60)).slice(-2) + 'm' : ''); }
  function medidor(usado, limite) {
    var pc = Math.min(100, Math.round(usado / limite * 100));
    return '<div class="medidor"><i class="' + (pc >= 100 ? 'lleno' : pc >= 75 ? 'alto' : '') + '" style="width:' + pc + '%"></i></div>';
  }
  $('he-fecha').value = hoyISO();
  function cargarHorasExtra() {
    apiCache({ action: 'misHorasExtra' }, function (r) {
      var x = r.resumen, mm = Number(r.mes.slice(5, 7));
      $('he-mes').textContent = MESES[mm - 1] + ' ' + r.mes.slice(0, 4);
      $('he-kpis').innerHTML = [['Hechas (según fichajes)', hmTxt(x.realizadas)], ['Autorizadas', hmTxt(x.autorizadas)], ['Pendientes', hmTxt(x.pendientes)]]
        .map(function (k) { return '<div class="kpi"><b style="font-size:19px">' + k[1] + '</b><span>' + k[0] + '</span></div>'; }).join('');
      $('he-lista').innerHTML = r.solicitudes.map(function (h) {
        return '<li><div><div class="t">' + esc(fechaCorta(h.fecha)) + ' · ' + esc(h.desde) + '–' + esc(h.hasta) + ' (' + hmTxt(h.minutos) + ')</div>' +
          '<div class="m">' + esc(h.motivo) + ' · ' + esc(h.compensacionTxt) + '</div>' +
          (h.respuesta ? '<div class="m"><b>Respuesta:</b> ' + esc(h.respuesta) + '</div>' : '') + '</div>' +
          '<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><span class="chip est-' + esc(h.estado) + '">' + esc(h.estadoTxt) + '</span>' +
          (h.estado === 'PENDIENTE' ? '<button class="btn sec peq" data-hc="' + esc(h.id) + '">Cancelar</button>' : '') + '</div></li>';
      }).join('') || '<li class="m">No tienes solicitudes recientes.</li>';
      $('he-lista').querySelectorAll('[data-hc]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Cancelar esta solicitud?')) return;
          cargando(true);
          api({ action: 'cancelarHorasExtra', id: b.dataset.hc }).then(function (r) { toast(r.mensaje); cargarHorasExtra(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { toast(e.message); });
  }
  $('he-enviar').addEventListener('click', function () {
    var d = { action: 'solicitarHorasExtra', fecha: $('he-fecha').value, desde: $('he-desde').value, hasta: $('he-hasta').value,
              compensacion: $('he-comp').value, motivo: $('he-motivo').value.trim() };
    if (!d.fecha || !d.desde || !d.hasta) return toast('Completa el día y las horas.');
    if (d.hasta <= d.desde) return toast('La hora de fin debe ser posterior a la de inicio.');
    if (d.motivo.length < 5) return toast('Explica para qué son.');
    cargando(true, 'Enviando…');
    api(d).then(function (r) { toast(r.mensaje, 6000); $('he-motivo').value = ''; cargarHorasExtra(); })
      .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ----- Corregir fichaje (empleado) -----
  function itemsCorreccion(lista) {
    $('co-items').innerHTML = lista.map(function (x) {
      return '<div class="item-c"><select class="co-tipo">' + opcionesTipo(x.tipo, S.almuerzo === false) + '</select><input class="co-hora" type="time" value="' + esc(x.hora || '') + '">' +
        '<button class="co-quitar" aria-label="Quitar">×</button></div>';
    }).join('');
    $('co-items').querySelectorAll('.co-quitar').forEach(function (b, i) {
      b.addEventListener('click', function () { var l = leerItems(); if (l.length > 1) { l.splice(i, 1); itemsCorreccion(l); } });
    });
  }
  function leerItems() {
    var t = $('co-items').querySelectorAll('.co-tipo'), h = $('co-items').querySelectorAll('.co-hora'), l = [];
    for (var i = 0; i < t.length; i++) l.push({ tipo: t[i].value, hora: h[i].value });
    return l;
  }
  itemsCorreccion([{ tipo: 'SALIDA', hora: '' }]);
  $('co-fecha').value = hoyISO();
  $('co-mas').addEventListener('click', function () {
    var l = leerItems(); if (l.length >= 6) return;
    var sig = { ENTRADA: 'SALIDA', SALIDA: 'ENTRADA', INICIO_ALMUERZO: 'FIN_ALMUERZO', FIN_ALMUERZO: 'SALIDA', INICIO_COMIDA: 'FIN_COMIDA', FIN_COMIDA: 'SALIDA' }[l[l.length - 1].tipo] || 'SALIDA';
    l.push({ tipo: sig, hora: '' }); itemsCorreccion(l);
  });
  // ----- Cambios hechos por administración que el trabajador tiene que confirmar -----
  function pintarAvisoConfirmar(n, provisional) {
    if (!provisional) { S.nConf = n || 0; numeroIcono(); }
    var el = $('aviso-confirmar'); if (!el) return;
    if (provisional && !n) return;
    el.innerHTML = n ? '<div class="aviso warn"><b>Administración ha corregido ' + (n === 1 ? 'un fichaje tuyo' : n + ' fichajes tuyos') + '.</b> ' +
      'Revísalo y confírmalo para que conste en tu registro.<div style="margin-top:8px"><button class="btn peq" id="b-ver-confirmar">Revisar</button></div></div>' : '';
    if ($('b-ver-confirmar')) $('b-ver-confirmar').addEventListener('click', abrirConfirmaciones);
  }
  function abrirConfirmaciones() {
    cargando(true);
    api({ action: 'misConfirmaciones' }).then(function (r) {
      cargando(false);
      if (!r.pendientes.length) { pintarAvisoConfirmar(0); return toast('No tienes cambios pendientes.'); }
      abrirModal('<h2>Cambios en tu registro</h2><p class="ayuda">Administración ha hecho estos cambios en tus fichajes. Si son correctos, pulsa <b>Confirmo</b> y quedarán firmados con tu usuario. Si no, pulsa <b>No es correcto</b> y explica por qué.</p>' +
        '<ul class="lista">' + r.pendientes.map(function (x) {
          return '<li><div><div class="t">' + esc(fechaCorta(x.fecha)) + ' · ' + esc(x.descripcion) + '</div>' + (x.motivo ? '<div class="m">Motivo: ' + esc(x.motivo) + '</div>' : '') + '</div>' +
            '<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><button class="btn peq" data-cfok="' + esc(x.id) + '">Confirmo</button>' +
            '<button class="btn sec peq" data-cfno="' + esc(x.id) + '">No es correcto</button></div></li>';
        }).join('') + '</ul>' +
        '<div class="acciones"><button class="btn sec" id="cf-cerrar">Más tarde</button>' + (r.pendientes.length > 1 ? '<button class="btn" id="cf-todos">Confirmo todos</button>' : '') + '</div>');
      $('cf-cerrar').addEventListener('click', cerrarModal);
      var responder = function (ids, conforme, comentario) {
        cargando(true);
        api({ action: 'responderConfirmacion', ids: ids, conforme: conforme, comentario: comentario || '' }).then(function (x) {
          cerrarModal(); toast(x.mensaje, 5000);
          pintarAvisoConfirmar(Math.max(0, r.pendientes.length - ids.length));
          if (r.pendientes.length - ids.length > 0) abrirConfirmaciones();
        }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
      };
      if ($('cf-todos')) $('cf-todos').addEventListener('click', function () { responder(r.pendientes.map(function (x) { return x.id; }), true); });
      document.querySelectorAll('[data-cfok]').forEach(function (b) { b.addEventListener('click', function () { responder([b.dataset.cfok], true); }); });
      document.querySelectorAll('[data-cfno]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = r.pendientes.filter(function (y) { return y.id === b.dataset.cfno; })[0];
          abrirModal('<h2>No es correcto</h2><p class="ayuda">' + esc(fechaCorta(x.fecha)) + ' · ' + esc(x.descripcion) + '</p>' +
            '<label for="cf-txt">¿Qué es lo correcto? (por ejemplo, la hora real)</label><textarea id="cf-txt" maxlength="500"></textarea>' +
            '<div class="acciones"><button class="btn sec" id="cf-volver">Volver</button><button class="btn" id="cf-enviar">Enviar</button></div>');
          $('cf-volver').addEventListener('click', function () { cerrarModal(); abrirConfirmaciones(); });
          $('cf-enviar').addEventListener('click', function () {
            var t = $('cf-txt').value.trim();
            if (t.length < 5) return toast('Explica brevemente qué no es correcto.');
            responder([x.id], false, t);
          });
        });
      });
    }).catch(function (e) { cargando(false); toast(e.message, 6000); });
  }

  function cargarCorrecciones() {
    apiCache({ action: 'misCorrecciones' }, function (r) {
      $('co-lista').innerHTML = r.solicitudes.map(function (x) {
        return '<li><div><div class="t">' + esc(fechaCorta(x.fecha)) + '</div><div class="m">' + x.items.map(function (i) { return esc((ETQ[i.tipo] || i.tipo) + ' ' + i.hora); }).join(', ') +
          '</div>' + (x.respuesta ? '<div class="m"><b>Respuesta:</b> ' + esc(x.respuesta) + '</div>' : '') + '</div>' +
          '<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><span class="chip est-' + esc(x.estado) + '">' + esc(x.estadoTxt) + '</span>' +
          (x.estado === 'PENDIENTE' ? '<button class="btn sec peq" data-cc="' + esc(x.id) + '">Cancelar</button>' : '') + '</div></li>';
      }).join('') || '<li class="m">No has pedido correcciones.</li>';
      $('co-lista').querySelectorAll('[data-cc]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Cancelar esta corrección?')) return;
          cargando(true);
          api({ action: 'cancelarCorreccion', id: b.dataset.cc }).then(function (r) { toast(r.mensaje); cargarCorrecciones(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { toast(e.message); });
  }
  $('co-enviar').addEventListener('click', function () {
    var items = leerItems().filter(function (x) { return x.hora; });
    if (!$('co-fecha').value) return toast('Elige el día.');
    if (!items.length) return toast('Pon la hora de lo que falta.');
    for (var k = 0; k < items.length; k++) { var mt = validarTipoHora(items[k].tipo, items[k].hora); if (mt) return toast(mt, 6000); }
    if ($('co-motivo').value.trim().length < 5) return toast('Explica brevemente qué pasó.');
    cargando(true, 'Enviando…');
    api({ action: 'solicitarCorreccion', fecha: $('co-fecha').value, items: items, motivo: $('co-motivo').value.trim() }).then(function (r) {
      toast(r.mensaje, 6000); $('co-motivo').value = ''; itemsCorreccion([{ tipo: 'SALIDA', hora: '' }]); cargarCorrecciones();
    }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ----- Correcciones pedidas (admin) -----
  function cargarCorreccionesAdmin() {
    return apiCache({ action: 'adminCorreccionesPend' }, function (r0) {
      var r = porEmpresa(r0, ['pendientes']);
      S.nCoPend = r.pendientes.length; pintarBadgeCo();
      $('co-pend-card').classList.toggle('hidden', !r.pendientes.length);
      $('co-pend').innerHTML = r.pendientes.map(function (x) {
        return '<div class="fila-admin"><div class="cab"><b>' + esc(x.nombre) + '</b><span class="m">' + esc(fechaCorta(x.fecha)) + '</span></div>' +
          '<div class="det">Añadir: <b>' + x.items.map(function (i) { return esc((ETQ[i.tipo] || i.tipo) + ' ' + i.hora); }).join(', ') + '</b><br>«' + esc(x.motivo) + '»</div>' +
          '<div class="acciones" style="margin-top:10px"><button class="btn sec peq" data-cv="' + esc(x.id) + '">Ver el día</button>' +
          '<button class="btn peligro peq" data-cr="' + esc(x.id) + '">Rechazar</button><button class="btn peq" data-ca="' + esc(x.id) + '">Aceptar</button></div></div>';
      }).join('');
      var buscar = function (id) { return r.pendientes.filter(function (x) { return x.id === id; })[0]; };
      $('co-pend').querySelectorAll('[data-ca]').forEach(function (b) { b.addEventListener('click', function () { resolverCorreccion(buscar(b.dataset.ca), true); }); });
      $('co-pend').querySelectorAll('[data-cr]').forEach(function (b) { b.addEventListener('click', function () { resolverCorreccion(buscar(b.dataset.cr), false); }); });
      $('co-pend').querySelectorAll('[data-cv]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = buscar(b.dataset.cv);
          cargarEmpleados().then(function () {
            $('c-empleado').value = x.email; $('c-desde').value = x.fecha; $('c-hasta').value = x.fecha; verFichajes();
            setTimeout(function () { $('c-resumen').scrollIntoView({ behavior: 'smooth' }); }, 400);
          });
        });
      });
    }).catch(function () {});
  }
  function pintarBadgeCo() { pintarBadge('adm-badge-co', (S.nCoPend || 0) + (S.nCfRech || 0)); }
  function cargarConfirmacionesAdmin() {
    return apiCache({ action: 'adminConfirmaciones' }, function (r0) {
      var r = porEmpresa(r0, ['confirmaciones']), l = r.confirmaciones;
      S.nCfRech = l.filter(function (x) { return x.estado === 'RECHAZADA'; }).length; pintarBadgeCo();
      $('cf-card').classList.toggle('hidden', !l.length);
      $('cf-lista').innerHTML = l.map(function (x) {
        var rech = x.estado === 'RECHAZADA';
        return '<div class="fila-admin"><div class="cab"><b>' + esc(x.nombre) + '</b><span class="chip est-' + (rech ? 'DENEGADA' : 'PENDIENTE') + '">' + esc(x.estadoTxt) + '</span></div>' +
          '<div class="det">' + esc(fechaCorta(x.fecha)) + ' · <b>' + esc(x.descripcion) + '</b>' + (rech && x.comentario ? '<br>Dice: «' + esc(x.comentario) + '»' : '') + '</div>' +
          '<div class="acciones" style="margin-top:10px">' + (rech
            ? '<button class="btn sec peq" data-cfv="' + esc(x.id) + '">Ver el día</button><button class="btn peq" data-cfc="' + esc(x.id) + '">Ya está hablado</button>'
            : '<button class="btn sec peq" data-cfr="' + esc(x.email) + '">Recordárselo por email</button>') + '</div></div>';
      }).join('');
      var buscar = function (id) { return l.filter(function (x) { return x.id === id; })[0]; };
      $('cf-lista').querySelectorAll('[data-cfr]').forEach(function (b) {
        b.addEventListener('click', function () {
          cargando(true);
          api({ action: 'adminGestionarConfirmacion', accion: 'recordar', email: b.dataset.cfr }).then(function (x) { toast(x.mensaje, 5000); })
            .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
        });
      });
      $('cf-lista').querySelectorAll('[data-cfc]').forEach(function (b) {
        b.addEventListener('click', function () {
          cargando(true);
          api({ action: 'adminGestionarConfirmacion', accion: 'cerrar', id: b.dataset.cfc }).then(function (x) { toast(x.mensaje); cargarConfirmacionesAdmin(); })
            .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
        });
      });
      $('cf-lista').querySelectorAll('[data-cfv]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = buscar(b.dataset.cfv);
          cargarEmpleados().then(function () {
            $('c-empleado').value = x.email; $('c-desde').value = x.fecha; $('c-hasta').value = x.fecha; verFichajes();
            setTimeout(function () { $('c-resumen').scrollIntoView({ behavior: 'smooth' }); }, 400);
          });
        });
      });
    }).catch(function () {});
  }
  function resolverCorreccion(x, aprobar) {
    var txt = x.items.map(function (i) { return (ETQ[i.tipo] || i.tipo) + ' ' + i.hora; }).join(', ');
    abrirModal('<h2>' + (aprobar ? 'Aceptar' : 'Rechazar') + ' corrección</h2><p class="ayuda"><b>' + esc(x.nombre) + '</b> · ' + esc(fechaCorta(x.fecha)) + '<br>' + esc(txt) +
      (aprobar ? '<br>Se añadirá como fichaje manual con el motivo del empleado y tu nombre.' : '') + '</p>' +
      '<label for="rc-txt">' + (aprobar ? 'Mensaje (opcional)' : 'Explica por qué no (obligatorio)') + '</label><textarea id="rc-txt"></textarea>' +
      '<div class="acciones"><button class="btn sec" id="rc-no">Volver</button><button class="btn' + (aprobar ? '' : ' peligro') + '" id="rc-ok">' + (aprobar ? 'Aceptar' : 'Rechazar') + '</button></div>');
    $('rc-no').addEventListener('click', cerrarModal);
    $('rc-ok').addEventListener('click', function () {
      var t = $('rc-txt').value.trim();
      if (!aprobar && t.length < 5) return toast('Escribe el motivo.');
      cargando(true);
      api({ action: 'adminResolverCorreccion', id: x.id, aprobar: aprobar, respuesta: t }).then(function (r) {
        cerrarModal(); toast(r.mensaje, 6000); cargarCorreccionesAdmin();
        if (S.fichajesDias && $('c-empleado').value === x.email) verFichajes();
      }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
  }

  // ----- Horas extra (admin) -----
  function cargarHorasExtraAdmin() {
    if (!$('he-pendientes').innerHTML) $('he-pendientes').innerHTML = '<p class="m">Cargando…</p>';
    return apiCache({ action: 'adminHorasExtra' }, function (r0) {
      var r = porEmpresa(r0, ['pendientes', 'resueltas', 'totales']);
      pintarBadge('adm-badge-he', r.pendientes.length);
      $('he-a-anio').textContent = r.anio;
      $('he-pendientes').innerHTML = r.pendientes.map(function (h) {
        var tras = h.llevaAutorizadas + (h.compensacion === 'DESCANSO' ? 0 : h.minutos);
        return '<div class="fila-admin"><div class="cab"><b>' + esc(h.nombre) + '</b><span class="m">' + hmTxt(h.minutos) + '</span></div>' +
          '<div class="det">' + esc(fechaCorta(h.fecha)) + ' · ' + esc(h.desde) + '–' + esc(h.hasta) + ' · prefiere: ' + esc(h.compensacionTxt) +
          '<br>«' + esc(h.motivo) + '»<br>Lleva ' + hmTxt(h.llevaAutorizadas) + ' de 80 h este año' +
          (tras > 80 * 60 ? ' · <span class="inc">con esta superaría el límite</span>' : '') + '</div>' +
          '<div class="acciones" style="margin-top:10px"><button class="btn peligro peq" data-hd="' + esc(h.id) + '">Denegar</button>' +
          '<button class="btn peq" data-ha="' + esc(h.id) + '">Autorizar</button></div></div>';
      }).join('') || '<p class="m">No hay solicitudes pendientes.</p>';
      var buscar = function (id) { return r.pendientes.filter(function (x) { return x.id === id; })[0]; };
      $('he-pendientes').querySelectorAll('[data-ha]').forEach(function (b) { b.addEventListener('click', function () { resolverHE(buscar(b.dataset.ha), true); }); });
      $('he-pendientes').querySelectorAll('[data-hd]').forEach(function (b) { b.addEventListener('click', function () { resolverHE(buscar(b.dataset.hd), false); }); });
      $('he-totales').innerHTML = r.totales.map(function (t) {
        return '<div class="fila-admin"><div class="cab"><b>' + esc(t.nombre) + '</b><span class="m">hechas ' + hmTxt(t.realizadas) + ' · autorizadas ' + hmTxt(t.autorizadas) + '</span></div>' +
          '<div class="det">Cuentan para el límite: ' + hmTxt(t.computanLimite) + ' de 80 h' + (t.descanso ? ' · ' + hmTxt(t.descanso) + ' con descanso' : '') +
          (t.realizadas > t.autorizadas ? ' · <span class="inc">' + hmTxt(t.realizadas - t.autorizadas) + ' hechas sin autorizar</span>' : '') +
          medidor(t.computanLimite, t.limite) + '</div></div>';
      }).join('') || '<p class="m">Nadie tiene horas extra este año.</p>';
      $('he-resueltas').innerHTML = r.resueltas.map(function (h) {
        return '<li><div><div class="t">' + esc(h.nombre) + '</div><div class="m">' + esc(fechaCorta(h.fecha)) + ' · ' + esc(h.desde) + '–' + esc(h.hasta) +
          ' · ' + esc(h.compensacionTxt) + (h.respuesta ? ' · ' + esc(h.respuesta) : '') + '</div></div><span class="chip est-' + esc(h.estado) + '">' + esc(h.estadoTxt) + '</span></li>';
      }).join('') || '<li class="m">Ninguna todavía.</li>';
    }).catch(function (e) { toast(e.message); });
  }
  function resolverHE(h, aprobar) {
    abrirModal('<h2>' + (aprobar ? 'Autorizar' : 'Denegar') + ' horas extra</h2><p class="ayuda"><b>' + esc(h.nombre) + '</b> · ' + esc(fechaCorta(h.fecha)) + ' · ' +
      esc(h.desde) + '–' + esc(h.hasta) + ' (' + hmTxt(h.minutos) + ')</p>' +
      (aprobar ? '<label for="rh-comp">Compensación</label><select id="rh-comp"><option value="PAGO"' + (h.compensacion === 'PAGO' ? ' selected' : '') + '>Se pagan</option>' +
        '<option value="DESCANSO"' + (h.compensacion === 'DESCANSO' ? ' selected' : '') + '>Descanso equivalente (en los 4 meses siguientes)</option></select>' : '') +
      '<label for="rh-txt">' + (aprobar ? 'Mensaje (opcional)' : 'Explica por qué no (obligatorio)') + '</label><textarea id="rh-txt"></textarea>' +
      '<p class="m">Se le enviará un email.</p>' +
      '<div class="acciones"><button class="btn sec" id="rh-no">Volver</button><button class="btn' + (aprobar ? '' : ' peligro') + '" id="rh-ok">' + (aprobar ? 'Autorizar' : 'Denegar') + '</button></div>');
    $('rh-no').addEventListener('click', cerrarModal);
    $('rh-ok').addEventListener('click', function () {
      var txt = $('rh-txt').value.trim();
      if (!aprobar && txt.length < 5) return toast('Escribe el motivo.');
      cargando(true);
      api({ action: 'adminResolverHorasExtra', id: h.id, aprobar: aprobar, respuesta: txt, compensacion: aprobar ? $('rh-comp').value : '' })
        .then(function (r) { cerrarModal(); toast(r.mensaje, 6000); return cargarHorasExtraAdmin(); })
        .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
  }

  // ----- Vacaciones (admin) -----
  function cargarAlertas() {
    return apiCache({ action: 'adminAlertas' }, function (r0) {
      var r = porEmpresa(r0, ['alertas']);
      pintarBadge('adm-badge-al', r.alertas.length);
      $('al-card').classList.toggle('hidden', !r.alertas.length);
      $('al-lista').innerHTML = r.alertas.map(function (a) {
        return '<li><div><div class="t">' + (a.grave ? '🔴 Mismo dispositivo para varias personas' : 'Dispositivo nuevo') + '</div>' +
          '<div class="m">' + esc(fechaHoraCorta(a.fecha)) + ' · ' + esc(a.detalle) + '</div></div>' +
          '<button class="btn sec peq" data-alr="' + esc(a.id) + '">Revisada</button></li>';
      }).join('');
      $('al-lista').querySelectorAll('[data-alr]').forEach(function (b) {
        b.addEventListener('click', function () {
          api({ action: 'adminRevisarAlerta', id: b.dataset.alr }).then(function () { cargarAlertas(); }).catch(function (e) { toast(e.message); });
        });
      });
    }).catch(function () {});
  }
  $('al-todas').addEventListener('click', function () {
    api({ action: 'adminRevisarAlerta', todas: true }).then(function (k) { toast(k.mensaje); cargarAlertas(); }).catch(function (e) { toast(e.message); });
  });
  function pintarBadge(id, n) {
    var b = $(id); if (b) { b.textContent = n; b.classList.toggle('hidden', !n); }
    if (/^adm-badge/.test(id)) { // total de administración = suma de los números de las pestañas
      var t = 0; document.querySelectorAll('[id^="adm-badge"]').forEach(function (x) { if (!x.classList.contains('hidden')) t += Number(x.textContent) || 0; });
      S.pendAdmin = t; numeroIcono();
    }
  }
  /** Número en el icono de la app: lo pendiente de administración (si eres administrador) + tus fichajes por confirmar. */
  function numeroIcono() {
    var n = (S.esSuper ? (S.pendAdmin || 0) : 0) + (S.nConf || 0);
    try { caches.open('fichaje-numero').then(function (c) { c.put('./__numero-icono', new Response(String(n))); }); } catch (e) { /* */ }
    try { if (navigator.setAppBadge) (n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(function () {}); } catch (e) { /* */ }
  }
  function actualizarBadge(n) {
    if (n !== undefined) { S.nVac = n; return pintarBadge('adm-badge', (S.nVac || 0) + (S.nMod || 0)); }
    apiCache({ action: 'adminBadges', empresa: S.filtro }, function (r) {
      S.nVac = r.vacaciones; S.nMod = r.modalidades || 0; pintarBadge('adm-badge', S.nVac + S.nMod); pintarBadge('adm-badge-he', r.horasExtra);
      S.nCoPend = r.correcciones; S.nCfRech = r.confirmaciones || 0; pintarBadgeCo(); pintarBadge('adm-badge-in', r.incidencias); pintarBadge('adm-badge-pe', r.equipos || 0); pintarBadge('adm-badge-al', r.alertas || 0);
      aplicarModulosAdmin(r.modulos);
    }).catch(function () {});
  }
  /** Oculta en Admin los apartados desactivados. */
  function aplicarModulosAdmin(m) {
    if (!m) return;
    var mapa = { 'p-vacaciones': m.vacaciones || m.modalidades, 'p-extra': m.horasExtra, 'p-incidencias': m.incidencias };
    S.modAdmin = m;
    Object.keys(mapa).forEach(function (p) {
      var b = document.querySelector('#adm-seg button[data-p="' + p + '"]');
      if (b) b.classList.toggle('hidden', !mapa[p]);
    });
  }
  /** Muestra al empleado solo los apartados activos de «Solicitudes». */
  function aplicarModulos(m) {
    m = m || { vacaciones: true, horasExtra: true, correcciones: true, incidencias: true };
    S.modulos = m;
    var tabs = { 'sol-vac': m.vacaciones, 'sol-he': m.horasExtra, 'sol-cor': m.correcciones, 'sol-mod': m.modalidades && S.usuario && S.usuario.perfilBase === 'Oficina', 'sol-inc': m.incidencias }, n = 0;
    Object.keys(tabs).forEach(function (t) {
      var b = $('sol-tabs').querySelector('[data-t="' + t + '"]'); b.classList.toggle('hidden', !tabs[t]); if (tabs[t]) n++;
    });
    $('sol-tabs').style.setProperty('--n', Math.max(1, n));
    $('sol-tabs').classList.toggle('hidden', n < 2);
    var nav = document.querySelector('nav button[data-v="v-vacaciones"]');
    if (nav) nav.classList.toggle('hidden', !n);
    if (!tabs[S.solTab || 'sol-vac']) S.solTab = Object.keys(tabs).filter(function (t) { return tabs[t]; })[0];
    var bp = $('b-pedir-corr'); if (bp) bp.classList.toggle('hidden', !m.correcciones);
  }
  function cargarSolicitudes() {
    var mv = !S.modAdmin || S.modAdmin.vacaciones !== false;
    ['vac-saldos-card'].forEach(function (id) { $(id).classList.toggle('hidden', !mv); });
    cargarModalidadesAdmin();
    if (!$('v-pendientes').innerHTML) $('v-pendientes').innerHTML = '<p class="m">Cargando…</p>';
    return apiCache({ action: 'adminSolicitudes' }, function (r0) {
      var r = porEmpresa(r0, ['pendientes', 'resueltas', 'saldos']);
      actualizarBadge(r.pendientes.length);
      $('v-pendientes').innerHTML = r.pendientes.map(function (x) {
        var queda = x.disponibles == null ? '' : ' · le quedan ' + x.disponibles + (x.disponibles === 1 ? ' día' : ' días') + ' sin contar esta';
        return '<div class="fila-admin"><div class="cab"><b>' + esc(x.nombre) + '</b><span class="m">' + x.dias + ' días</span></div>' +
          '<div class="det">' + esc(txtPeriodo(x.desde, x.hasta)) + esc(queda) + (x.comentario ? '<br>«' + esc(x.comentario) + '»' : '') + '</div>' +
          '<div class="acciones" style="margin-top:10px"><button class="btn peligro peq" data-den="' + esc(x.id) + '">Denegar</button>' +
          '<button class="btn peq" data-apr="' + esc(x.id) + '">Aprobar</button></div></div>';
      }).join('') || '<p class="m">No hay solicitudes pendientes.</p>';
      var buscar = function (id) { return r.pendientes.filter(function (x) { return x.id === id; })[0]; };
      $('v-pendientes').querySelectorAll('[data-apr]').forEach(function (b) { b.addEventListener('click', function () { resolverSolicitud(buscar(b.dataset.apr), true); }); });
      $('v-pendientes').querySelectorAll('[data-den]').forEach(function (b) { b.addEventListener('click', function () { resolverSolicitud(buscar(b.dataset.den), false); }); });
      S.saldosVac = r.saldos;
      $('v-anio').textContent = r.anio;
      var conSobras = r.saldos.filter(function (x) { return x.sobrantesAnterior > 0 && !x.yaPasados; }).length;
      $('v-sobras-aviso').innerHTML = conSobras
        ? '<div class="aviso info">' + conSobras + (conSobras === 1 ? ' persona no disfrutó' : ' personas no disfrutaron') + ' todos sus días de ' + (r.anio - 1) +
          '. Por defecto caducan; si quieres respetárselos, pulsa «Pasar a ' + r.anio + '».</div>' : '';
      $('v-saldos').innerHTML = r.saldos.map(function (x, i) {
        var otros = x.ajustes.filter(function (a) { return a.tipo !== 'ARRASTRE'; });
        return '<div class="fila-admin"><div class="cab"><b>' + esc(x.nombre) + '</b><span>Quedan <b style="font-size:18px' + (x.disponibles < 0 ? ';color:var(--bad)' : '') + '">' + x.disponibles + '</b></span></div>' +
          '<div class="det">' + x.asignados + ' al año' + (x.asignados !== x.base ? ' (' + x.base + (x.arrastrados ? ' + ' + x.arrastrados + ' de ' + (r.anio - 1) : '') +
          otros.map(function (a) { return ' ' + (a.dias > 0 ? '+ ' : '− ') + Math.abs(a.dias) + ' ' + esc(a.motivo); }).join('') + ')' : '') +
          ' · usados ' + x.usados + (x.pendientes ? ' · pendientes ' + x.pendientes : '') +
          (x.sobrantesAnterior > 0 ? '<br>Sin disfrutar de ' + (r.anio - 1) + ': <b>' + x.sobrantesAnterior + '</b>' + (x.yaPasados ? ' · ya pasados' : '') : '') + '</div>' +
          '<div class="mini">' + (x.sobrantesAnterior > 0 && !x.yaPasados ? '<button data-pasar="' + i + '">Pasar ' + x.sobrantesAnterior + ' a ' + r.anio + '</button>' : '') +
          '<button data-ajus="' + i + '">+ Añadir días libres</button></div></div>';
      }).join('') || '<p class="m">No hay empleados.</p>';
      $('v-saldos').querySelectorAll('[data-pasar]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = r.saldos[Number(b.dataset.pasar)];
          if (!confirm('¿Pasar a ' + x.nombre + ' los ' + x.sobrantesAnterior + ' días que no disfrutó en ' + (r.anio - 1) + '? Se suman a sus días de ' + r.anio + '.')) return;
          cargando(true);
          api({ action: 'adminAjusteVacaciones', email: x.email, anio: r.anio, dias: x.sobrantesAnterior, tipo: 'ARRASTRE' })
            .then(function (k) { toast(k.mensaje); return cargarSolicitudes(); }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
      $('v-saldos').querySelectorAll('[data-ajus]').forEach(function (b) { b.addEventListener('click', function () { ajustarVac(r.saldos[Number(b.dataset.ajus)], r.anio); }); });
      $('v-resueltas').innerHTML = r.resueltas.map(function (x) {
        return '<li><div><div class="t">' + esc(x.nombre) + '</div><div class="m">' + esc(txtPeriodo(x.desde, x.hasta)) + ' · ' + x.dias + ' días' +
          (x.respuesta ? ' · ' + esc(x.respuesta) : '') + '</div></div><span class="chip est-' + esc(x.estado) + '">' + esc(x.estadoTxt) + '</span></li>';
      }).join('') || '<li class="m">Ninguna todavía.</li>';
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  }
  function ajustarVac(x, anio) {
    var lista = x.ajustes.map(function (a) {
      return '<li><span>' + (a.dias > 0 ? '+' : '') + String(a.dias).replace('.', ',') + ' · ' + esc(a.motivo) + '</span><button class="btn peligro peq" data-borra="' + esc(a.id) + '">Quitar</button></li>';
    }).join('');
    abrirModal('<h2>Días de ' + esc(x.nombre) + ' en ' + anio + '</h2><p class="ayuda">Base: ' + x.base + ' días. Aquí sumas días libres (por horas extra, por trabajar un festivo, por convenio…) o los restas. Se suman a sus vacaciones disponibles y él los ve en su apartado de Vacaciones.</p>' +
      (lista ? '<ul class="lista">' + lista + '</ul>' : '') +
      '<label for="aj-tipo">¿Por qué?</label><select id="aj-tipo">' +
        '<option value="HORAS_EXTRA">Compensación de horas extra</option>' +
        '<option value="FESTIVO">Ha trabajado un festivo</option>' +
        '<option value="AJUSTE">Otro motivo (antigüedad, convenio, restar días…)</option></select>' +
      '<div id="aj-he" class="fila2"><div><label for="aj-horas">Horas extra</label><input id="aj-horas" type="number" inputmode="decimal" step="0.5" min="0" placeholder="16"></div>' +
        '<div><label for="aj-jornada">Horas de un día</label><input id="aj-jornada" type="number" inputmode="decimal" step="0.5" min="1" value="8"></div></div>' +
      '<div id="aj-fe" class="hidden"><label for="aj-fecha">Festivo que trabajó</label><input id="aj-fecha" type="date"></div>' +
      '<div class="fila2"><div><label for="aj-dias">Días libres</label><input id="aj-dias" type="number" inputmode="decimal" step="0.5" placeholder="2"></div>' +
      '<div><label for="aj-mot">Nota (opcional)</label><input id="aj-mot" placeholder="Ej.: entrega Altea"></div></div>' +
      '<p class="m" id="aj-ayuda"></p>' +
      '<div class="acciones"><button class="btn sec" id="aj-no">Cerrar</button><button class="btn" id="aj-ok">Añadir</button></div>');
    var tipo = function () { return $('aj-tipo').value; };
    var calcular = function () {
      if (tipo() !== 'HORAS_EXTRA') return;
      var h = Number($('aj-horas').value), j = Number($('aj-jornada').value) || 8;
      if (h > 0) $('aj-dias').value = Math.round(h / j * 2) / 2;
      $('aj-ayuda').textContent = h > 0 ? h + ' h ÷ ' + j + ' h = ' + (h / j).toFixed(2).replace('.', ',') + ' días (redondeado a medios días; puedes cambiarlo).' : '';
    };
    var cambiarTipo = function () {
      $('aj-he').classList.toggle('hidden', tipo() !== 'HORAS_EXTRA');
      $('aj-fe').classList.toggle('hidden', tipo() !== 'FESTIVO');
      $('aj-mot').placeholder = tipo() === 'AJUSTE' ? 'Ej.: antigüedad (obligatorio)' : 'Ej.: entrega Altea';
      $('aj-dias').min = tipo() === 'AJUSTE' ? '' : '0.5';
      if (tipo() === 'FESTIVO' && !$('aj-dias').value) $('aj-dias').value = 1;
      $('aj-ayuda').textContent = tipo() === 'FESTIVO' ? 'Normalmente 1 día por festivo trabajado; mira lo que diga tu convenio (algunos dan más).' :
        tipo() === 'AJUSTE' ? 'Pon un número negativo para restar días.' : '';
      calcular();
    };
    $('aj-tipo').addEventListener('change', cambiarTipo);
    $('aj-horas').addEventListener('input', calcular); $('aj-jornada').addEventListener('input', calcular);
    cambiarTipo();
    $('aj-no').addEventListener('click', cerrarModal);
    $('aj-ok').addEventListener('click', function () {
      var d = Number($('aj-dias').value);
      if (!d) return toast('Pon el número de días.');
      if (tipo() === 'FESTIVO' && !$('aj-fecha').value) return toast('Indica qué festivo trabajó.');
      if (tipo() === 'AJUSTE' && $('aj-mot').value.trim().length < 3) return toast('Escribe el motivo.');
      cargando(true);
      api({ action: 'adminAjusteVacaciones', email: x.email, anio: anio, dias: d, tipo: tipo(), horas: $('aj-horas').value, fecha: $('aj-fecha').value, motivo: $('aj-mot').value.trim() })
        .then(function (k) { cerrarModal(); toast(k.mensaje); return cargarSolicitudes(); }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
    });
    $('modal-hoja').querySelectorAll('[data-borra]').forEach(function (b) {
      b.addEventListener('click', function () {
        cargando(true);
        api({ action: 'adminBorrarAjusteVac', id: b.dataset.borra }).then(function (k) { cerrarModal(); toast(k.mensaje); return cargarSolicitudes(); })
          .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
      });
    });
  }
  function resolverSolicitud(x, aprobar) {
    abrirModal('<h2>' + (aprobar ? 'Aprobar' : 'Denegar') + ' vacaciones</h2><p class="ayuda"><b>' + esc(x.nombre) + '</b> · ' + esc(txtPeriodo(x.desde, x.hasta)) + ' · ' + x.dias + ' días</p>' +
      '<label for="rs-txt">' + (aprobar ? 'Mensaje para el empleado (opcional)' : 'Explica por qué no es posible (obligatorio)') + '</label>' +
      '<textarea id="rs-txt" placeholder="' + (aprobar ? 'Ej.: ¡Disfrútalas!' : 'Ej.: esa semana entregamos el proyecto; ¿te va bien la siguiente?') + '"></textarea>' +
      '<p class="m">Se le enviará un email.' + (aprobar ? ' Los días se marcan solos en el calendario.' : '') + '</p>' +
      '<div class="acciones"><button class="btn sec" id="rs-no">Volver</button><button class="btn' + (aprobar ? '' : ' peligro') + '" id="rs-ok">' + (aprobar ? 'Aprobar' : 'Denegar') + '</button></div>');
    $('rs-no').addEventListener('click', cerrarModal);
    $('rs-ok').addEventListener('click', function () {
      var txt = $('rs-txt').value.trim();
      if (!aprobar && txt.length < 5) return toast('Escribe el motivo.');
      cargando(true);
      api({ action: 'adminResolverSolicitud', id: x.id, aprobar: aprobar, respuesta: txt }).then(function (r) { cerrarModal(); toast(r.mensaje, 6000); return cargarSolicitudes(); })
        .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
  }
  $('v-cierre').addEventListener('click', function () {
    var y = Number(hoyISO().slice(0, 4)), agosto = hoyISO() <= y + '-08-31';
    cargarEmpleados().then(function () {
      formularioAusencia(null, agosto ? { tipo: 'VACACIONES', desde: y + '-08-15', hasta: y + '-08-31', todos: true, nota: 'Cierre de empresa (agosto)' }
                                      : { tipo: 'VACACIONES', desde: y + '-12-22', hasta: (y + 1) + '-01-07', todos: true, nota: 'Cierre de empresa (Navidad)' });
    });
  });

  // =================================================================
  // NÓMINAS
  // =================================================================
  opcionesMeses($('n-mes'), 24);
  (function () { var d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); $('n-mes').value = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); })();
  $('n-mes').addEventListener('change', function () { cargarNominas(); });
  function cargarNominas() {
    return apiCache({ action: 'adminNominas', mes: $('n-mes').value }, function (r0) {
      var r = porEmpresa(r0, ['nominas']);
      $('n-estado').innerHTML = r.activas
        ? '<div class="aviso ok">Los empleados <b>ven</b> sus nóminas en «Yo». Se desactiva en Ajustes.</div>'
        : '<div class="aviso warn">Los empleados <b>no ven</b> las nóminas: puedes subirlas y activarlas cuando quieras en Ajustes › Vacaciones y nóminas.</div>';
      S.nominasMes = r.nominas;
      $('n-lista').innerHTML = r.nominas.map(function (n) {
        return '<li><div><div class="t">' + esc(n.nombre) + '</div><div class="m">' + esc(n.archivo) + '</div></div>' +
          '<div style="display:flex;gap:6px"><button class="btn sec peq" data-ver="' + esc(n.id) + '">Ver</button><button class="btn peligro peq" data-bor="' + esc(n.id) + '">Borrar</button></div></li>';
      }).join('') || '<li class="m">No hay nóminas de este mes.</li>';
      $('n-lista').querySelectorAll('[data-ver]').forEach(function (b) { b.addEventListener('click', function () { bajarNomina(b.dataset.ver); }); });
      $('n-lista').querySelectorAll('[data-bor]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Borrar esta nómina?')) return;
          cargando(true);
          api({ action: 'adminBorrarNomina', id: b.dataset.bor }).then(function (r) { toast(r.mensaje); cargarNominas(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { toast(e.message); });
  }
  function bajarNomina(id) {
    cargando(true, 'Descargando…');
    api({ action: 'descargarNomina', id: id, adminToken: S.adminToken }).then(function (r) { descargarBase64(r, 'application/pdf'); })
      .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  }
  function normTxt(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function adivinarEmpleado(nombreArchivo) {
    var f = ' ' + normTxt(nombreArchivo) + ' ', compacto = f.replace(/ /g, '');
    var cands = S.empleados.filter(function (u) { return deFiltro(u); });
    var porNif = cands.filter(function (u) { return u.nif && compacto.indexOf(normTxt(u.nif).replace(/ /g, '')) >= 0; });
    if (porNif.length === 1) return porNif[0].email;
    var mejor = null, max = 0;
    cands.forEach(function (u) {
      var partes = normTxt(u.nombre).split(' ').filter(function (p) { return p.length > 2; });
      var n = partes.filter(function (p) { return f.indexOf(' ' + p + ' ') >= 0; }).length;
      if (n > max) { max = n; mejor = u.email; } else if (n === max) mejor = null;
    });
    return max >= 2 || (max === 1 && mejor) ? mejor : '';
  }
  $('n-elegir').addEventListener('click', function () { $('n-file').value = ''; $('n-file').click(); });
  $('n-file').addEventListener('change', function () {
    var files = Array.prototype.slice.call(this.files || []);
    if (!files.length) return;
    S.colaNominas = files;
    var opts = function (sel) {
      return '<option value="">— Elige empleado —</option>' + S.empleados.filter(deFiltro).map(function (u) {
        return '<option value="' + esc(u.email) + '"' + (u.email === sel ? ' selected' : '') + '>' + esc(u.nombre) + (u.activo ? '' : ' (baja)') + '</option>';
      }).join('');
    };
    $('n-cola').innerHTML = '<ul class="lista" style="margin-top:10px">' + files.map(function (f, i) {
      return '<li style="display:block"><div class="m" style="word-break:break-all">📄 ' + esc(f.name) + '</div><select class="n-quien" data-i="' + i + '" style="margin-top:6px">' + opts(adivinarEmpleado(f.name)) + '</select></li>';
    }).join('') + '</ul><button class="btn" id="n-subir" style="margin-top:12px">Subir ' + files.length + (files.length === 1 ? ' nómina' : ' nóminas') + ' de ' + esc($('n-mes').selectedOptions[0].textContent) + '</button>';
    $('n-subir').addEventListener('click', subirNominas);
  });
  function leerBase64(file) {
    return new Promise(function (ok, ko) {
      var fr = new FileReader();
      fr.onload = function () { ok(String(fr.result).split(',')[1]); };
      fr.onerror = function () { ko(new Error('No se pudo leer ' + file.name)); };
      fr.readAsDataURL(file);
    });
  }
  function subirNominas() {
    var sels = $('n-cola').querySelectorAll('.n-quien'), tareas = [];
    for (var i = 0; i < sels.length; i++) {
      if (!sels[i].value) return toast('Elige el empleado de cada PDF.');
      tareas.push({ file: S.colaNominas[Number(sels[i].dataset.i)], email: sels[i].value });
    }
    var emails = tareas.map(function (t) { return t.email; });
    if (emails.some(function (e, i) { return emails.indexOf(e) !== i; })) return toast('Hay dos PDF asignados a la misma persona.');
    var mes = $('n-mes').value, hechas = 0, errores = [];
    cargando(true, 'Subiendo nóminas…');
    tareas.reduce(function (p, t) {
      return p.then(function () {
        $('cargando-txt').textContent = 'Subiendo ' + (hechas + 1) + ' de ' + tareas.length + '…';
        return leerBase64(t.file).then(function (b64) { return api({ action: 'adminSubirNomina', email: t.email, mes: mes, base64: b64 }); })
          .then(function () { hechas++; }).catch(function (e) { hechas++; errores.push(t.file.name + ': ' + e.message); });
      });
    }, Promise.resolve()).then(function () {
      $('n-cola').innerHTML = errores.length ? '<div class="aviso bad" style="margin-top:10px">' + errores.map(esc).join('<br>') + '</div>' : '';
      toast((tareas.length - errores.length) + ' nóminas subidas.' + (errores.length ? ' ' + errores.length + ' con error.' : ''), 6000);
      cargarNominas();
    }).finally(function () { cargando(false); });
  }

  // ----- Mis nóminas (empleado) -----
  function cargarMisNominas() {
    if (!S.nominasActivas) return;
    var ul = $('yo-nominas-lista'); ul.innerHTML = '<li class="m">Cargando…</li>';
    api({ action: 'misNominas' }).then(function (r) {
      ul.innerHTML = r.nominas.map(function (n) {
        var m = Number(n.mes.slice(5, 7));
        return '<li><span class="t">' + MESES[m - 1].charAt(0).toUpperCase() + MESES[m - 1].slice(1) + ' ' + n.mes.slice(0, 4) + '</span>' +
          '<button class="btn sec peq" data-n="' + esc(n.id) + '">Descargar PDF</button></li>';
      }).join('') || '<li class="m">Todavía no hay nóminas.</li>';
      ul.querySelectorAll('[data-n]').forEach(function (b) {
        b.addEventListener('click', function () {
          cargando(true, 'Descargando…');
          api({ action: 'descargarNomina', id: b.dataset.n }).then(function (r) { descargarBase64(r, 'application/pdf'); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { ul.innerHTML = '<li class="m">' + esc(e.message) + '</li>'; });
  }

  // =================================================================
  // INCIDENCIAS
  // =================================================================
  var CAT_INC = { INFORMATICA: 'Ordenador / informática', MOVIL: 'Móvil o app', OFICINA: 'Oficina e instalaciones', VEHICULO: 'Vehículos', MATERIAL: 'Material / herramientas', OTRO: 'Otro' };
  function fechaHoraCorta(iso) { var d = new Date(iso); return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); }
  /** Reduce una foto del móvil a 1280 px en JPG para que suba rápido. */
  function fotoReducida(file) {
    return new Promise(function (ok, ko) {
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          var k = Math.min(1, 1280 / Math.max(img.width, img.height));
          var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/jpeg', 0.8).split(',')[1]);
        };
        img.onerror = function () { ko(new Error('No se pudo leer la foto.')); };
        img.src = fr.result;
      };
      fr.onerror = function () { ko(new Error('No se pudo leer la foto.')); };
      fr.readAsDataURL(file);
    });
  }
  $('in-foto-btn').addEventListener('click', function () { $('in-foto').value = ''; $('in-foto').click(); });
  $('in-foto').addEventListener('change', function () {
    var f = this.files && this.files[0];
    if (!f) return;
    if (!/^image\//.test(f.type)) return toast('Elige una imagen.');
    fotoReducida(f).then(function (b64) { S.fotoInc = b64; $('in-foto-txt').textContent = '✔ Foto lista'; })
      .catch(function (e) { toast(e.message); });
  });
  function verFoto(id, admin) {
    cargando(true, 'Abriendo foto…');
    var p = { action: 'fotoIncidencia', id: id }; if (admin) p.adminToken = S.adminToken;
    api(p).then(function (r) {
      abrirModal('<h2>Foto</h2><img src="data:' + esc(r.mime) + ';base64,' + r.base64 + '" style="width:100%;border-radius:12px" alt="Foto de la incidencia">' +
        '<div class="acciones"><button class="btn sec" id="vf-ok">Cerrar</button></div>');
      $('vf-ok').addEventListener('click', cerrarModal);
    }).catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  }
  function cargarIncidencias() {
    apiCache({ action: 'misIncidencias' }, function (r) {
      $('in-lista').innerHTML = r.incidencias.map(function (x) {
        return '<li><div><div class="t">' + (x.urgente ? '🔴 ' : '') + esc(x.asunto) + '</div><div class="m">' + esc(x.categoriaTxt) + ' · ' + esc(fechaHoraCorta(x.fecha)) + '</div>' +
          (x.respuesta ? '<div class="m"><b>Respuesta:</b> ' + esc(x.respuesta) + '</div>' : '') +
          (x.foto ? '<button class="btn sec peq" style="margin-top:6px" data-ifo="' + esc(x.id) + '">Ver foto</button>' : '') + '</div>' +
          '<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end"><span class="chip est-' + ({ ABIERTA: 'PENDIENTE', EN_CURSO: 'PENDIENTE', RESUELTA: 'APROBADA' }[x.estado] || 'CANCELADA') + '">' + esc(x.estadoTxt) + '</span>' +
          (x.estado === 'ABIERTA' ? '<button class="btn sec peq" data-ica="' + esc(x.id) + '">Cancelar</button>' : '') + '</div></li>';
      }).join('') || '<li class="m">No has comunicado ninguna incidencia.</li>';
      $('in-lista').querySelectorAll('[data-ifo]').forEach(function (b) { b.addEventListener('click', function () { verFoto(b.dataset.ifo, false); }); });
      $('in-lista').querySelectorAll('[data-ica]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('¿Cancelar esta incidencia?')) return;
          cargando(true);
          api({ action: 'cancelarIncidencia', id: b.dataset.ica }).then(function (k) { toast(k.mensaje); cargarIncidencias(); })
            .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
        });
      });
    }).catch(function (e) { toast(e.message); });
  }
  $('in-enviar').addEventListener('click', function () {
    var d = { action: 'crearIncidencia', categoria: $('in-cat').value, asunto: $('in-asunto').value.trim(), descripcion: $('in-desc').value.trim(),
              urgente: $('in-urg').checked, foto: S.fotoInc || '' };
    if (d.asunto.length < 3) return toast('Pon un título corto.');
    if (d.descripcion.length < 5) return toast('Cuenta qué pasa.');
    cargando(true, 'Enviando…');
    api(d).then(function (r) {
      toast(r.mensaje, 6000); $('in-asunto').value = ''; $('in-desc').value = ''; $('in-urg').checked = false; S.fotoInc = ''; $('in-foto-txt').textContent = '';
      cargarIncidencias();
    }).catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
  });

  // ----- Incidencias (admin) -----
  function cargarIncidenciasAdmin() {
    if (!$('ai-abiertas').innerHTML) $('ai-abiertas').innerHTML = '<p class="m">Cargando…</p>';
    return apiCache({ action: 'adminIncidencias' }, function (r0) {
      var r = porEmpresa(r0, ['abiertas', 'cerradas']);
      pintarBadge('adm-badge-in', r.abiertas.filter(function (x) { return x.estado === 'ABIERTA'; }).length);
      $('ai-abiertas').innerHTML = r.abiertas.map(function (x) {
        return '<div class="fila-admin"><div class="cab"><b>' + (x.urgente ? '🔴 ' : '') + esc(x.asunto) + '</b><span class="chip est-PENDIENTE">' + esc(x.estadoTxt) + '</span></div>' +
          '<div class="det"><b>' + esc(x.nombre) + '</b> · ' + esc(x.categoriaTxt) + ' · ' + esc(fechaHoraCorta(x.fecha)) + '<br>' + esc(x.descripcion).replace(/\n/g, '<br>') +
          (x.respuesta ? '<br><i>Tu última respuesta: ' + esc(x.respuesta) + '</i>' : '') + '</div>' +
          '<div class="acciones" style="margin-top:10px">' + (x.foto ? '<button class="btn sec peq" data-afo="' + esc(x.id) + '">Ver foto</button>' : '') +
          (x.estado === 'ABIERTA' ? '<button class="btn sec peq" data-acu="' + esc(x.id) + '">En curso</button>' : '') +
          '<button class="btn peq" data-are="' + esc(x.id) + '">Resolver</button></div></div>';
      }).join('') || '<p class="m">No hay incidencias abiertas. 🎉</p>';
      var buscar = function (id) { return r.abiertas.filter(function (x) { return x.id === id; })[0]; };
      $('ai-abiertas').querySelectorAll('[data-afo]').forEach(function (b) { b.addEventListener('click', function () { verFoto(b.dataset.afo, true); }); });
      $('ai-abiertas').querySelectorAll('[data-acu]').forEach(function (b) { b.addEventListener('click', function () { responderIncidencia(buscar(b.dataset.acu), 'EN_CURSO'); }); });
      $('ai-abiertas').querySelectorAll('[data-are]').forEach(function (b) { b.addEventListener('click', function () { responderIncidencia(buscar(b.dataset.are), 'RESUELTA'); }); });
      $('ai-cerradas').innerHTML = r.cerradas.map(function (x) {
        return '<li><div><div class="t">' + esc(x.asunto) + '</div><div class="m">' + esc(x.nombre) + ' · ' + esc(fechaHoraCorta(x.fecha)) + (x.respuesta ? ' · ' + esc(x.respuesta) : '') + '</div></div>' +
          '<span class="chip est-' + (x.estado === 'RESUELTA' ? 'APROBADA' : 'CANCELADA') + '">' + esc(x.estadoTxt) + '</span></li>';
      }).join('') || '<li class="m">Ninguna todavía.</li>';
    }).catch(function (e) { toast(e.message); });
  }
  function responderIncidencia(x, estado) {
    var res = estado === 'RESUELTA';
    abrirModal('<h2>' + (res ? 'Resolver incidencia' : 'Marcar en curso') + '</h2><p class="ayuda"><b>' + esc(x.asunto) + '</b> · ' + esc(x.nombre) + '</p>' +
      '<label for="ri-txt">' + (res ? 'Qué se ha hecho (obligatorio)' : 'Mensaje para ' + esc(x.nombre) + ' (opcional)') + '</label>' +
      '<textarea id="ri-txt" placeholder="' + (res ? 'Ej.: cambiado el tóner; ya imprime.' : 'Ej.: el técnico viene el jueves.') + '"></textarea>' +
      '<p class="m">Se le enviará un email.</p><div class="acciones"><button class="btn sec" id="ri-no">Volver</button><button class="btn" id="ri-ok">' + (res ? 'Resolver' : 'Marcar en curso') + '</button></div>');
    $('ri-no').addEventListener('click', cerrarModal);
    $('ri-ok').addEventListener('click', function () {
      var t = $('ri-txt').value.trim();
      if (res && t.length < 3) return toast('Escribe qué se ha hecho.');
      cargando(true);
      api({ action: 'adminActualizarIncidencia', id: x.id, estado: estado, respuesta: t }).then(function (k) { cerrarModal(); toast(k.mensaje, 5000); return cargarIncidenciasAdmin(); })
        .catch(function (e) { toast(e.message, 6000); }).finally(function () { cargando(false); });
    });
  }

  // =================================================================
  // VERSIONES Y MANTENIMIENTO
  // =================================================================
  $('yo-version').textContent = 'Versión ' + APP_V;
  /** Borra la caché de la app y recarga para coger la última versión publicada. */
  function actualizarApp() {
    cargando(true, 'Actualizando la app…');
    var p = [];
    if (window.caches) p.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
    if (navigator.serviceWorker) p.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.update().catch(function () {}); })); }));
    Promise.all(p).catch(function () {}).then(function () { location.reload(); });
  }
  /** ¿Hay en GitHub una versión más nueva que esta? Si la hay, se actualiza sola (como mucho 2 intentos). */
  function comprobarVersionWeb() {
    if (!navigator.onLine) return;
    fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !(Number(j.v) > APP_V)) return;
      var clave = 'fichaje_act_' + j.v, n = 0;
      try { n = Number(sessionStorage.getItem(clave) || 0); sessionStorage.setItem(clave, n + 1); } catch (e) { /* */ }
      if (n < 2) actualizarApp();
      else mostrarBloqueo('actualizar', 'Hay una versión nueva (' + j.v + ') pero este dispositivo no consigue descargarla. Cierra la app del todo y vuelve a abrirla.');
    }).catch(function () {});
  }
  comprobarVersionWeb();
  var ultimaComprobacion = Date.now();
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && Date.now() - ultimaComprobacion > 5 * 60000) { ultimaComprobacion = Date.now(); comprobarVersionWeb(); }
  });

  var reintento = null;
  function mostrarBloqueo(tipo, texto) {
    var mt = tipo === 'mantenimiento';
    $('bq-icono').textContent = mt ? '🛠️' : '⬆️';
    $('bq-titulo').textContent = mt ? 'App en mantenimiento' : 'Actualiza la app';
    $('bq-texto').textContent = texto || '';
    $('bq-boton').textContent = mt ? 'Reintentar' : 'Actualizar';
    $('bq-pie').textContent = mt ? 'Se comprobará sola cada minuto.' : 'Versión instalada: ' + APP_V;
    $('bq-boton').onclick = mt ? function () { comprobarMantenimiento(true); } : actualizarApp;
    $('bloqueo-app').classList.remove('hidden');
    cargando(false);
    if (mt && !reintento) reintento = setInterval(function () { comprobarMantenimiento(false); }, 60000);
  }
  function quitarBloqueo() {
    $('bloqueo-app').classList.add('hidden');
    if (reintento) { clearInterval(reintento); reintento = null; }
  }
  function comprobarMantenimiento(manual) {
    if (!S.token) { quitarBloqueo(); return; }
    if (manual) cargando(true, 'Comprobando…');
    api({ action: 'estado' }).then(function (r) {
      quitarBloqueo(); guardarEstadoLocal(r); S.provisional = false; pintarInicio(r, false, false); prepararGeo();
    }).catch(function () { /* sigue en mantenimiento */ }).finally(function () { if (manual) cargando(false); });
  }
  /** Avisos solo para administradores: web y servidor con versiones distintas, o mantenimiento activo. */
  function avisosAdminVersion(r) {
    var div = $('aviso-admin-ver');
    if (!div) { div = document.createElement('div'); div.id = 'aviso-admin-ver'; $('v-fichar').insertBefore(div, $('v-fichar').firstChild); }
    var html = '';
    if (r.usuario && r.usuario.esAdmin) {
      if (r.version && r.version.servidor !== APP_V) html += '<div class="aviso bad">La web está en la versión <b>' + APP_V + '</b> y el servidor en la <b>' + r.version.servidor + '</b>. ' +
        (r.version.servidor < APP_V ? 'Pega el Code.gs nuevo en Apps Script y haz «Nueva versión».' : 'Sube a GitHub los archivos nuevos.') + '</div>';
      if (r.mantenimiento && r.mantenimiento.activo) html += '<div class="aviso warn">🛠️ <b>Modo mantenimiento activo.</b> Los demás no pueden usar la app. Se quita en Admin › Ajustes.</div>';
    }
    div.innerHTML = html;
  }

  // ----- Ajustes: versión y mantenimiento -----
  function pintarVersionAdmin(cfg) {
    var v = cfg.versiones || {}, m = cfg.mantenimiento || {};
    $('ver-info').innerHTML = 'Web (GitHub): <b>' + APP_V + '</b> · Servidor (Apps Script): <b>' + (v.servidor || '?') + '</b> ' +
      (v.servidor === APP_V ? '<span class="chip est-APROBADA">coinciden</span>' : '<span class="chip est-DENEGADA">no coinciden</span>') +
      '<br>Se admite desde la versión ' + (v.minima || '?') + '.' +
      ((v.antiguas || []).length ? '<br><b>Con versión antigua:</b> ' + v.antiguas.map(function (a) { return esc(a.nombre) + ' (v' + a.version + ')'; }).join(', ') : '<br>Nadie con versión antigua.') +
      (v.sinDatos ? '<br>' + v.sinDatos + ' persona(s) aún no han abierto esta versión.' : '');
    $('s-ver-modo').value = cfg.VERSION_MODO === 'avisar' ? 'avisar' : 'obligar';
    S.mant = { activo: !!m.activo, permitidos: (m.permitidos || []).slice() };
    $('mt-msg').value = m.mensaje || '';
    $('mt-estado').innerHTML = m.activo ? '<div class="aviso warn"><b>Mantenimiento ACTIVO.</b> Solo administradores' + (m.permitidos.length ? ' y ' + m.permitidos.length + ' persona(s) más' : '') + ' pueden usar la app.</div>'
                                        : '<div class="aviso ok">La app está disponible para todos.</div>';
    $('mt-guardar').textContent = m.activo ? 'Guardar cambios del mantenimiento' : 'Activar mantenimiento';
    var bq = $('mt-quitar');
    if (m.activo && !bq) { bq = document.createElement('button'); bq.id = 'mt-quitar'; bq.className = 'btn peligro'; bq.textContent = 'Desactivar mantenimiento'; $('mt-guardar').parentNode.appendChild(bq); bq.addEventListener('click', function () { guardarMantenimiento(false); }); }
    if (!m.activo && bq) bq.remove();
    pintarPermitidos();
  }
  function pintarPermitidos() {
    var q = $('mt-buscar').value.trim().toLowerCase();
    var gente = (S.empleados || []).filter(function (u) { return u.activo && !u.esAdmin && (!q || u.nombre.toLowerCase().indexOf(q) >= 0); });
    $('mt-lista').innerHTML = gente.map(function (u) {
      return '<label style="display:flex;gap:8px;align-items:center;margin:6px 0;font-weight:500"><input type="checkbox" data-mt="' + esc(u.email) + '"' +
        (S.mant.permitidos.indexOf(String(u.email).toLowerCase()) >= 0 ? ' checked' : '') + ' style="width:18px;height:18px">' + esc(u.nombre) + '</label>';
    }).join('') || '<p class="m">Los administradores siempre pueden entrar.</p>';
    $('mt-lista').querySelectorAll('[data-mt]').forEach(function (c) {
      c.addEventListener('change', function () {
        var e = c.dataset.mt.toLowerCase(), i = S.mant.permitidos.indexOf(e);
        if (c.checked && i < 0) S.mant.permitidos.push(e); if (!c.checked && i >= 0) S.mant.permitidos.splice(i, 1);
      });
    });
  }
  $('mt-buscar').addEventListener('input', pintarPermitidos);
  function guardarMantenimiento(activo) {
    if (activo && !S.mant.activo && !confirm('¿Activar el mantenimiento? Los demás trabajadores no podrán fichar hasta que lo desactives.')) return;
    cargando(true);
    api({ action: 'adminMantenimiento', activo: activo, permitidos: S.mant.permitidos, mensaje: $('mt-msg').value.trim() })
      .then(function (k) { toast(k.mensaje, 6000); return cargarAjustes(); })
      .then(function () { return api({ action: 'estado' }).then(function (r) { avisosAdminVersion(r); }); })
      .catch(function (e) { toast(e.message); }).finally(function () { cargando(false); });
  }
  $('mt-guardar').addEventListener('click', function () { guardarMantenimiento(true); });
  $('s-forzar').addEventListener('click', function () {
    if (!confirm('¿Obligar a todos a usar ya la versión ' + APP_V + '? Quien tenga la anterior no podrá fichar hasta actualizar.')) return;
    api({ action: 'adminForzarVersion' }).then(function (k) { toast(k.mensaje, 6000); cargarAjustes(); }).catch(function (e) { toast(e.message); });
  });

  // ---------- Aviso «Instala la app en tu móvil» ----------
  // No sale si ya se abre desde el icono, si este móvil ya la tiene instalada o si pulsó «Ahora no» hace menos de 30 días.
  (function avisoInstalar() {
    var caja = $('aviso-instalar');
    var lsGet = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
    var lsSet = function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* modo privado */ } };
    var instalada = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (instalada) { lsSet('fichaje_instalada', '1'); return; }          // abierta desde el icono
    if (lsGet('fichaje_instalada') === '1') return;                      // ya se instaló en este móvil
    if (Date.now() - Number(lsGet('fichaje_instalar_no') || 0) < 30 * 864e5) return;

    var ua = navigator.userAgent;
    var ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var safari = ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|GSA|FBAN|FBAV|Instagram|WhatsApp/.test(ua);
    var android = /android/i.test(ua);
    if (!ios && !android) return;                                         // en el ordenador no hace falta
    var evento = null;
    var botonNo = '<button class="btn sec peq" id="inst-no">Ahora no</button>';

    function mostrar(html) {
      caja.innerHTML = '<div class="card instalar"><img src="icon-192.png" alt=""><div style="flex:1">' +
        '<b>📲 Instala la app en tu móvil</b><p class="m" style="margin:2px 0 0">Tendrás un icono «Fichaje» en la pantalla de inicio y entrarás directo a fichar.</p>' +
        html + '</div></div>';
      var no = $('inst-no');
      if (no) no.addEventListener('click', function () { lsSet('fichaje_instalar_no', String(Date.now())); caja.innerHTML = ''; });
      var si = $('inst-si');
      if (si) si.addEventListener('click', function () {
        if (!evento) return;
        evento.prompt();
        evento.userChoice.then(function (r) { evento = null; if (r.outcome === 'accepted') caja.innerHTML = ''; });
      });
    }
    function quitarYConfirmar() { lsSet('fichaje_instalada', '1'); caja.innerHTML = ''; toast('✅ App instalada: búscala como «Fichaje» en tu pantalla de inicio.'); }
    window.addEventListener('appinstalled', quitarYConfirmar);

    function seguir() {
      if (ios) {
        mostrar(safari
          ? '<ol><li>Toca el botón <b>Compartir</b> ⬆️ (en iPhones nuevos está dentro de <b>···</b>).</li><li>Elige <b>«Añadir a pantalla de inicio»</b>.</li><li>Pulsa <b>Añadir</b>.</li></ol><div class="bt">' + botonNo + '</div>'
          : '<p class="m" style="margin:6px 0 0">Para instalarla, ábrela en <b>Safari</b> (toca ··· o el icono de la brújula › «Abrir en Safari»).</p><div class="bt">' + botonNo + '</div>');
        return;
      }
      window.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault(); evento = e;
        mostrar('<div class="bt"><button class="btn peq" id="inst-si">Instalar app</button>' + botonNo + '</div>');
      });
      // Navegadores que no lanzan ese evento (Samsung Internet, Firefox…): pasos a mano
      setTimeout(function () {
        if (!evento && !caja.innerHTML) {
          mostrar('<ol><li>Abre el menú <b>⋮</b> (o ☰) del navegador.</li><li>Elige <b>«Instalar aplicación»</b> o <b>«Añadir a pantalla de inicio»</b>.</li></ol><div class="bt">' + botonNo + '</div>');
        }
      }, 4000);
    }

    // Android con Chrome: comprueba si la app ya está instalada aunque se abra desde el navegador
    if (navigator.getInstalledRelatedApps) {
      navigator.getInstalledRelatedApps().then(function (apps) {
        if (apps && apps.length) { lsSet('fichaje_instalada', '1'); return; }
        seguir();
      }).catch(seguir);
    } else seguir();
  })();

  // ---------- Arranque ----------
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  S.token = leerToken();
  if (S.token) {
    var rapido = iniciarDesdeCache();
    if (!rapido) cargando(true);
    iniciar().then(function () { if (rapido) prepararGeo(); })
      .catch(function (e) { toast(e.message); if (!S.usuario || /sesi/i.test(e.message)) cerrarSesionLocal(); })
      .finally(function () { cargando(false); });
  } else cerrarSesionLocal();
  // Si llega una versión nueva de la app justo al abrirla, se recarga sola una vez
  var abierta = Date.now();
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (Date.now() - abierta < 15000 && !S.recargada) { S.recargada = true; location.reload(); }
  });
})();
