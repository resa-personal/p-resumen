/* Pantalla de solo lectura. No contiene datos: los baja cifrados de un repositorio
   privado y solo Face ID puede abrirlos. Nada descifrado se guarda en el teléfono;
   al salir de la pantalla se borra. */
'use strict';
const API = 'https://api.github.com/repos/resa-personal/p-resumen-datos/contents/resumen.json';
const GUARDADO = 'resumen-llave';
const SAL = new TextEncoder().encode('resumen-face-id-v1');
const enc = new TextEncoder(), dec = new TextDecoder();

/* ── cifrado ── */
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const unir = (a, b) => { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; };
async function derivar(material, sal, info) {
  const k = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info: enc.encode(info) }, k, 256));
}
const aes = (k, uso) => crypto.subtle.importKey('raw', k, 'AES-GCM', false, [uso]);
async function acordar(privada, publica) {
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'X25519', public: await crypto.subtle.importKey('raw', publica, { name: 'X25519' }, true, []) }, privada, 256));
}
/* de lo que entrega Face ID salen dos claves: la que abre el resumen y la que protege la llave de GitHub */
async function clavesDe(secreto) {
  const s = await derivar(secreto, new Uint8Array(0), 'abrir-resumen');
  const pkcs8 = unir(Uint8Array.from([48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 110, 4, 34, 4, 32]), s);
  const privada = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'X25519' }, false, ['deriveBits']);
  const base = new Uint8Array(32); base[0] = 9;
  return { privada, publica: await acordar(privada, base), local: await derivar(secreto, new Uint8Array(0), 'llave-github') };
}
async function abrir(texto, claves) {
  const j = JSON.parse(texto), e = deB64(j.e);
  const llave = await derivar(await acordar(claves.privada, e), unir(e, claves.publica), 'resumen-v1');
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(j.iv) }, await aes(llave, 'decrypt'), deB64(j.d))));
}
async function guardarLlave(llave, claves) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const d = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(claves.local, 'encrypt'), enc.encode(llave));
  localStorage.setItem(GUARDADO, JSON.stringify({ iv: b64(iv), d: b64(d) }));
}
async function leerLlave(claves) {
  const j = JSON.parse(localStorage.getItem(GUARDADO));
  return dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(j.iv) }, await aes(claves.local, 'decrypt'), deB64(j.d)));
}

/* ── cuentas y textos ── */
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
const p2 = n => (n < 10 ? '0' : '') + n;
const isoDe = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
const dias = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5) + 1;
const plata = (n, m) => (n < 0 ? '−' : '') + (m === 'USD' ? 'US$ ' : 'S/ ') + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* cada día que pasa suma otra meta, aunque la PC siga apagada; null = el ciclo ya terminó */
function puedeHoy(r, hoy) {
  if (hoy > r.fin || hoy < r.inicio) return null;
  return Math.round((r.meta * dias(r.inicio, hoy) - r.gastado) * 100) / 100;
}
function cuando(correo, ahora) {
  if (!correo) return { texto: 'Correo sin leer todavía.', viejo: true };
  const conHora = correo.length > 10, d = conHora ? new Date(correo) : null, dia = conHora ? isoDe(d) : correo;
  const hoy = isoDe(ahora), hace = dias(dia, hoy) - 1;
  const nombre = hace === 0 ? 'hoy' : hace === 1 ? 'ayer' : +dia.slice(8) + ' ' + MESES[+dia.slice(5, 7) - 1].slice(0, 3);
  return { texto: 'Correo leído ' + nombre + (conHora ? ', ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) : '') + '. No incluye gastos posteriores.', viejo: hace > 0 };
}
function htmlResumen(r, ahora) {
  const hoy = isoDe(ahora), p = puedeHoy(r, hoy), c = cuando(r.correo, ahora);
  const suma = m => r.cuentas.filter(x => x[1] === m).reduce((a, x) => a + x[2], 0);
  const barra = (k, gas, pre) => {
    const max = Math.max(gas, pre) || 1, b = Math.min(gas, pre) / max * 100, rj = Math.max(0, gas - pre) / max * 100;
    return `<div class="ciclo"><div class="fila"><span>${k}</span><span class="${gas > pre ? 'rojo' : ''}">${plata(gas)}</span></div>` +
      `<svg class="riel" viewBox="0 0 100 6" preserveAspectRatio="none" width="100%" aria-hidden="true"><rect width="${b.toFixed(1)}" height="6" fill="#6FD39B"/><rect x="${b.toFixed(1)}" width="${rj.toFixed(1)}" height="6" fill="#F0836F"/></svg></div>`;
  };
  const total = r.meta * dias(r.inicio, r.fin), van = Math.min(Math.max(dias(r.inicio, hoy), 1), dias(r.inicio, r.fin)), prom = r.gastado / van;
  /* "gastado hoy" solo se sabe si la PC mandó el resumen hoy: si no, una raya, nunca un 0 inventado */
  const deHoy = r.dia === hoy ? plata(r.hoy) : '—';
  const dato = (rot, v, cl) => `<div><div class="rot">${rot}</div><div class="chica ${cl || ''}">${v}</div></div>`;
  const nota = `<div class="nota${c.viejo ? ' rojo' : ''}">${c.texto}</div>`;
  const mes = k => MESES[+k.slice(5) - 1];
  return `<section class="card"><div class="rot">Puedes gastar hoy</div>` + (p === null
      ? `<div class="med">Empezó otro ciclo</div><div class="nota">Abre el presupuesto en la PC para actualizar.</div>${nota}`
      : `<div class="gran ${p < 0 ? 'rojo' : 'verde'}">${plata(p)}</div>${nota}`) +
    `<div class="datos">` + dato('Meta por día', plata(r.meta)) + dato('Gastado hoy', deHoy) + dato('Gasto promedio x día', plata(prom), prom > r.meta ? 'rojo' : '') + `</div>` +
    `<div class="datos">` + dato('Presupuesto por ciclo', plata(total)) + dato('Gastado este ciclo', plata(r.gastado), r.gastado > r.meta * van + 0.004 ? 'rojo' : 'verde') + `</div></section>` +
    `<section class="card"><h2>Disponible</h2><div class="dos"><div><div class="rot">Soles</div><div class="med">${plata(suma('PEN'))}</div></div>` +
    `<div><div class="rot">Dólares</div><div class="med">${plata(suma('USD'), 'USD')}</div></div></div>` +
    r.cuentas.map(x => `<div class="fila"><span>${esc(x[0])}</span><span>${plata(x[2], x[1])}</span></div>`).join('') + `</section>` +
    `<section class="card"><h2>Gasto del día a día por ciclo</h2>` + barra('Este ciclo', r.gastado, total) +
    r.ciclos.map(x => barra(mes(x[0]), x[1], x[2])).join('') + `<div class="nota">Barra completa en verde: llegaste a tu presupuesto. En rojo: lo que te pasaste.</div></section>`;
}

/* ── Face ID ── */
async function faceID(crear) {
  if (!window.PublicKeyCredential) throw new Error('Este navegador no permite Face ID.');
  const reto = () => crypto.getRandomValues(new Uint8Array(32));
  if (crear) await navigator.credentials.create({ publicKey: {
    challenge: reto(), rp: { name: 'Resumen' }, user: { id: enc.encode('resumen'), name: 'Resumen', displayName: 'Resumen' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' }, extensions: { prf: {} } } });
  const c = await navigator.credentials.get({ publicKey: { challenge: reto(), userVerification: 'required', extensions: { prf: { eval: { first: SAL } } } } });
  const s = c.getClientExtensionResults().prf;
  if (!s || !s.results || !s.results.first) throw new Error('Este iPhone no puede usar Face ID como llave. Hace falta iOS 18 o más nuevo.');
  return clavesDe(new Uint8Array(s.results.first));
}

/* ── pantallas ── */
let turno = 0, pidiendo = false;
const app = () => document.getElementById('app');
function centro(html) { app().className = 'centro'; app().innerHTML = html; }
const motivo = e => e && e.name === 'NotAllowedError' ? 'No se confirmó Face ID.' : (e && e.message) || 'Algo falló.';
function bloqueada(error) {
  turno++;
  const nueva = !localStorage.getItem(GUARDADO);
  centro(`<h1>Resumen</h1>` + (error ? `<p class="rojo" role="alert">${esc(error)}</p>` : '') +
    (nueva ? `<p>Primera vez en este teléfono.</p><button id="crear">Activar Face ID</button><button id="ya" class="sec">Ya lo activé antes</button>`
           : `<button id="ver">Ver con Face ID</button>`));
  if (nueva) { document.getElementById('crear').onclick = () => preparar(true); document.getElementById('ya').onclick = () => preparar(false); }
  else document.getElementById('ver').onclick = ver;
}
async function conFaceID(crear) { pidiendo = true; try { return await faceID(crear); } finally { pidiendo = false; } }
async function preparar(crear) {
  try {
    const claves = await conFaceID(crear);
    centro(`<h1>Conectar</h1><p>1. Copia esta clave y envíala a tu PC. Solo sirve para cerrar, no para abrir.</p><code id="pub">${b64(claves.publica)}</code>` +
      `<button id="copiar" class="sec">Copiar clave</button><p>2. Pega la llave de GitHub.</p><input id="llave" type="password" autocomplete="off" aria-label="Llave de GitHub"><button id="listo">Guardar</button>`);
    document.getElementById('copiar').onclick = async e => { const b = e.currentTarget; try { await navigator.clipboard.writeText(b64(claves.publica)); b.textContent = 'Copiada'; } catch (_) { b.textContent = 'Mantén presionada la clave para copiarla'; } };
    document.getElementById('listo').onclick = async () => {
      const v = document.getElementById('llave').value.trim();
      if (!v) return;
      await guardarLlave(v, claves); bloqueada();
    };
  } catch (e) { bloqueada(motivo(e)); }
}
async function ver() {
  const mio = ++turno;
  try {
    const claves = await conFaceID(false);
    let llave;
    try { llave = await leerLlave(claves); }
    catch (_) { localStorage.removeItem(GUARDADO); throw new Error('Hay que volver a conectar este teléfono.'); }
    if (mio !== turno) return;
    centro('<p>Abriendo…</p>');
    let res;
    try { res = await fetch(API, { cache: 'no-store', headers: { Authorization: 'Bearer ' + llave, Accept: 'application/vnd.github.raw+json' } }); }
    catch (_) { throw new Error('Sin conexión.'); }
    if (res.status === 401) { localStorage.removeItem(GUARDADO); throw new Error('La llave de GitHub venció. Pega una nueva.'); }
    if (res.status === 404) throw new Error('La PC todavía no envió el resumen, o la llave no tiene acceso.');
    if (!res.ok) throw new Error('GitHub respondió ' + res.status + '.');
    let r;
    try { r = await abrir(await res.text(), claves); }
    catch (_) { throw new Error('No se pudo abrir: la PC usa la clave de otro Face ID.'); }
    if (mio !== turno) return;            /* salió de la pantalla mientras cargaba */
    app().className = ''; app().innerHTML = htmlResumen(r, new Date());
  } catch (e) { if (mio === turno) bloqueada(motivo(e)); }
}
if (typeof document !== 'undefined') {
  /* al salir se borra todo: ni la vista previa de las apps abiertas muestra cifras. La pantalla de
     conectar no se borra, porque hay que salir a buscar la llave de GitHub */
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !pidiendo && !document.getElementById('llave')) bloqueada();
  });
  bloqueada();
}
