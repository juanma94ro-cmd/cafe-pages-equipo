/* Cafè Pagès · App del equipo
   App instalable (PWA). Funciona sin internet salvo fichar.
   Con Supabase configurado (config.js): acceso con correo, fichaje y checklists compartidos. */
(function () {
  "use strict";

  const D = window.APP_DATA;
  const CFG = window.PAGES_CONFIG || {};
  const CONECTADA = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase);
  const sb = CONECTADA ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
  const $app = document.getElementById("app");
  const LOCALES = { cafe: "Cafè Pagès", casa: "Casa Pagès" };

  // ---------- Utilidades ----------
  const ls = {
    get(k, d) { try { const v = localStorage.getItem("pg:" + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("pg:" + k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem("pg:" + k); } catch (e) {} }
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const hhmm = (d) => new Date(d).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  // Día de servicio: hasta las 05:00 cuenta como el día anterior.
  function diaServicio(d) {
    const x = new Date(d || Date.now());
    if (x.getHours() < 5) x.setDate(x.getDate() - 1);
    return x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0");
  }
  function html(s) { $app.innerHTML = s; $app.focus({ preventScroll: true }); window.scrollTo(0, 0); }

  const state = {
    local: ls.get("local", "cafe"),
    noche: ls.get("noche", "4"),
    rol: ls.get("rol", ""),
    perfil: ls.get("perfil", null),
    user: null
  };

  // ---------- Cabecera: local ----------
  function pintarLocal() {
    document.querySelectorAll(".local button").forEach((b) => b.classList.toggle("on", b.dataset.local === state.local));
  }
  document.querySelectorAll(".local button").forEach((b) =>
    b.addEventListener("click", () => { state.local = b.dataset.local; ls.set("local", state.local); pintarLocal(); router(); })
  );

  function aviso() {
    const el = document.getElementById("aviso");
    let t = "";
    if (!CONECTADA) t = "Modo prueba: todo funciona menos fichar.";
    else if (!navigator.onLine) t = "Sin conexión. Todo funciona menos fichar.";
    el.textContent = t; el.hidden = !t;
  }
  window.addEventListener("online", () => { aviso(); sincronizar(); });
  window.addEventListener("offline", aviso);

  // ---------- Acceso (solo equipo) ----------
  async function cargarSesion() {
    if (!CONECTADA) return;
    try {
      const { data } = await sb.auth.getSession();
      state.user = data.session ? data.session.user : null;
    } catch (e) { state.user = null; }
    if (state.user && navigator.onLine) {
      const { data, error } = await sb.from("perfiles").select("email,nombre,puesto,activo").eq("email", state.user.email.toLowerCase()).maybeSingle();
      if (!error) {
        state.perfil = data && data.activo ? data : null;
        ls.set("perfil", state.perfil);
        state.errPerfil = "";
      } else state.errPerfil = error.message || String(error.code || "");
    }
    if (!state.user && navigator.onLine) { state.perfil = null; ls.del("perfil"); }
  }

  // Acceso con código de 6 cifras: funciona dentro de la app instalada
  // (en iPhone un enlace del correo se abriría en Safari, fuera de la app).
  function pantallaAcceso(msg, emailEnviado) {
    document.querySelector(".tabs").hidden = true;
    html(`
      <h1>Acceso del equipo</h1>
      <p class="sub">${emailEnviado ? "Te hemos enviado un código a <b>" + esc(emailEnviado) + "</b>. Escríbelo aquí." : "Escribe el correo que te ha dado de alta el encargado. Te llegará un código. Solo hay que hacerlo una vez en este móvil."}</p>
      ${msg ? `<div class="${msg.ok ? "ok" : "error"}">${esc(msg.t)}</div>` : ""}
      ${emailEnviado ? `
      <form id="fCodigo" class="card">
        <label for="codigo">Código</label>
        <input id="codigo" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8" required style="font-size:26px;letter-spacing:.3em;text-align:center">
        <p></p><button class="btn" type="submit">Entrar</button>
      </form>
      <button class="btn sec" id="otro">Usar otro correo</button>` : `
      <form id="fAcceso" class="card">
        <label for="email">Correo electrónico</label>
        <input id="email" type="email" autocomplete="email" required inputmode="email">
        <p></p><button class="btn" type="submit">Enviarme el código</button>
      </form>`}
      ${state.user ? `<button class="btn sec" id="salir">Cerrar sesión</button>` : ""}`);
    const fa = document.getElementById("fAcceso");
    if (fa) fa.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const email = document.getElementById("email").value.trim().toLowerCase();
      fa.querySelector("button").disabled = true;
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
      if (error) {
        const lim = error.status === 429 || /rate limit|security purposes/i.test(error.message || "");
        return pantallaAcceso({ t: lim ? "Se han enviado demasiados correos seguidos. Espera un rato (hasta 1 hora) y vuelve a intentarlo." : "No se ha podido enviar el código. Revisa el correo y la conexión." });
      }
      ls.set("emailAcceso", email);
      pantallaAcceso(null, email);
    });
    const fc = document.getElementById("fCodigo");
    if (fc) fc.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      fc.querySelector("button").disabled = true;
      const token = document.getElementById("codigo").value.trim();
      const { error } = await sb.auth.verifyOtp({ email: emailEnviado, token, type: "email" });
      if (error) return pantallaAcceso({ t: "Código incorrecto o caducado. Vuelve a intentarlo." }, emailEnviado);
      await cargarSesion(); router();
    });
    const o = document.getElementById("otro");
    if (o) o.addEventListener("click", () => pantallaAcceso());
    const s = document.getElementById("salir");
    if (s) s.addEventListener("click", async () => { await sb.auth.signOut(); state.user = null; state.perfil = null; ls.del("perfil"); pantallaAcceso(); });
  }

  function necesitaAcceso() {
    if (!CONECTADA) return false;
    if (state.perfil) return false; // perfil guardado: funciona también sin conexión
    return true;
  }

  // ---------- Hoy ----------
  function ahoraToca() {
    const d = new Date(), h = d.getHours() + d.getMinutes() / 60, dia = d.getDay();
    const finde = dia === 5 || dia === 6;
    const t = [];
    if (h >= 11 && h < 12.5) t.push(["🌅", "Apertura del mediodía", "#checklist/apertura"]);
    if (h >= 15.75 && h < 16.75) t.push(["☕", "Cierre del mediodía", "#checklist/cierre-mediodia"]);
    if (h >= 18.5 && h < 19.75) t.push(["🌙", "Inicio del servicio de noche", "#checklist/noche"]);
    if (state.local === "cafe" && h >= 19 && h < 21) t.push(["🍻", "Tapas a 2 € (hasta las 21:00)", "#manual/horarios"]);
    if (h >= 22.5 && h < 23) t.push(["🍳", "Cocina: última comanda a las 23:00", "#manual/horarios"]);
    if (h >= 23.25 || h < 2) t.push(["🧹", "Cierre de noche" + (finde ? " (hoy se cierra a la 01:00)" : ""), "#checklist/cierre"]);
    return t;
  }

  function vistaHoy() {
    const rol = rolActual();
    const toca = ahoraToca();
    html(`
      <h1>Hola${state.perfil ? ", " + esc(state.perfil.nombre.split(" ")[0]) : ""}</h1>
      <p class="sub">${esc(LOCALES[state.local])} · ${new Date().toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" })}</p>
      ${toca.map((x) => `<a class="big vino" href="${x[2]}" style="min-height:64px;flex-direction:row;align-items:center;margin-bottom:10px"><span class="ic">${x[0]}</span>Ahora: ${esc(x[1])}</a>`).join("")}
      <div class="grid2">
        <a class="big" href="#fichar"><span class="ic">⏱️</span>Fichar<small>Entrada y salida</small></a>
        <a class="big rojo" href="#manual/alergia"><span class="ic">⚠️</span>Cliente con alergia<small>Los 5 pasos</small></a>
        <a class="big" href="#checklist/apertura"><span class="ic">🌅</span>Apertura<small>11:45</small></a>
        <a class="big" href="#checklist/cierre-mediodia"><span class="ic">☕</span>Cierre mediodía<small>16:00</small></a>
        <a class="big" href="#checklist/noche"><span class="ic">🌙</span>Inicio noche<small>19:00</small></a>
        <a class="big" href="#checklist/cierre"><span class="ic">🧹</span>Cierre noche<small>Por rol</small></a>
        <a class="big" href="#alergenos"><span class="ic">🔎</span>Alérgenos<small>Buscar un plato</small></a>
        <a class="big" href="#manual"><span class="ic">📘</span>Manual<small>Normas y pasos</small></a>
      </div>
      <h2>Mi rol esta noche</h2>
      ${rol ? `<a class="card" href="#rol" style="display:block;text-decoration:none;color:inherit"><b>${esc(rol.nombre)}</b> · noche con ${state.noche}<br><span class="muted">${esc(rol.zona)}</span></a>`
            : `<a class="btn sec" href="#rol">Elegir mi rol</a>`}
      ${D.reglas.slice(0, 1).map((r) => `<div class="regla">${esc(r)}</div>`).join("")}
      ${state.perfil && state.perfil.puesto === "encargado" ? `<p></p><a class="btn sec" href="#encargado">🔑 Panel del encargado</a>` : ""}
      <p></p><a class="btn sec no-print" href="#instalar">📲 Instalar la app en el móvil</a>`);
  }

  // ---------- Mi rol (noche con 3 o 4) ----------
  function rolActual() {
    return (D.roles[state.noche] || []).find((r) => r.id === state.rol) || null;
  }
  function vistaRol() {
    const roles = D.roles[state.noche];
    const rol = rolActual();
    html(`
      <h1>Mi rol</h1>
      <p class="sub">El encargado decide cada día si la noche es con 3 o con 4 personas.</p>
      <div class="seg" id="segNoche">
        <button data-n="4" class="${state.noche === "4" ? "on" : ""}">Noche con 4</button>
        <button data-n="3" class="${state.noche === "3" ? "on" : ""}">Noche con 3</button>
      </div>
      <div class="seg" id="segRol">
        ${roles.map((r) => `<button data-r="${r.id}" class="${rol && rol.id === r.id ? "on" : ""}">${esc(r.nombre)}</button>`).join("")}
      </div>
      ${D.reglas.map((r) => `<div class="regla">${esc(r)}</div>`).join("")}
      ${roles.map((r) => `
        <div class="card" ${rol && rol.id === r.id ? 'style="border:2px solid var(--vino-2)"' : ""}>
          <b>${esc(r.nombre)}</b>${rol && rol.id === r.id ? ' <span class="chip">Tú</span>' : ""}<br>
          <span class="muted">${esc(r.zona)}</span>
          <ul class="f">${r.f.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        </div>`).join("")}
      <a class="btn sec" href="#manual/reservas">📅 Qué hacer con las reservas</a>`);
    document.querySelectorAll("#segNoche button").forEach((b) => b.addEventListener("click", () => {
      state.noche = b.dataset.n; ls.set("noche", state.noche);
      if (!rolActual()) { state.rol = ""; ls.set("rol", ""); }
      vistaRol();
    }));
    document.querySelectorAll("#segRol button").forEach((b) => b.addEventListener("click", () => {
      state.rol = b.dataset.r; ls.set("rol", state.rol); vistaRol();
    }));
  }

  // ---------- Checklists ----------
  const claveCk = (id) => "ck:" + diaServicio() + ":" + state.local + ":" + id;
  function marcas(id) { return ls.get(claveCk(id), {}); }

  function vistaChecklists() {
    html(`
      <h1>Checklists</h1>
      <p class="sub">Se reinician cada día. En orden de recorrido: de la entrada hacia el fondo, sin volver atrás.</p>
      <div class="lista">
        ${D.checklists.map((c) => {
          const total = c.grupos.reduce((s, g) => s + g.items.length, 0);
          const hechos = Object.keys(marcas(c.id)).length;
          return `<a href="#checklist/${c.id}"><span class="ic">${{ apertura: "🌅", "cierre-mediodia": "☕", noche: "🌙", cierre: "🧹" }[c.id] || "✅"}</span>
            <span>${esc(c.titulo)}<br><span class="muted">${esc(c.hora)} · ${hechos} de ${total}</span></span><span class="fl">›</span></a>`;
        }).join("")}
      </div>`);
  }

  async function traerMarcasCompartidas(id) {
    if (!CONECTADA || !state.perfil || !navigator.onLine) return;
    const { data, error } = await sb.from("marcas_checklist").select("item,hora,email")
      .eq("local", state.local).eq("fecha", diaServicio()).eq("checklist", id);
    if (error || !data) return;
    const m = marcas(id);
    data.forEach((r) => { if (!m[r.item]) m[r.item] = { h: r.hora, p: r.email }; });
    ls.set(claveCk(id), m);
  }

  function vistaChecklist(id, filtroRol) {
    const c = D.checklists.find((x) => x.id === id);
    if (!c) return vistaChecklists();
    const grupos = c.grupos.length > 1 ? c.grupos : c.grupos;
    let rolSel = filtroRol || (c.grupos.length > 1 ? (ls.get("ckrol:" + id, c.grupos[0].rol)) : c.grupos[0].rol);
    const g = c.grupos.find((x) => x.rol === rolSel) || c.grupos[0];
    const m = marcas(id);
    const base = c.grupos.indexOf(g) * 100; // índice único por grupo
    const total = g.items.length;
    const hechos = g.items.filter((_, i) => m[base + i]).length;
    // Siguiente pendiente: se resalta para seguir el orden.
    const sig = g.items.findIndex((_, i) => !m[base + i]);
    html(`
      <a href="#checklists" class="muted">‹ Checklists</a>
      <h1>${esc(c.titulo)}</h1>
      <p class="sub">${esc(LOCALES[state.local])} · ${esc(c.hora)}</p>
      ${grupos.length > 1 ? `<div class="seg" id="segCk">${grupos.map((x) => `<button data-r="${esc(x.rol)}" class="${x === g ? "on" : ""}">${esc(x.rol)}</button>`).join("")}</div>` : ""}
      <div class="prog"><div style="width:${Math.round((hechos / total) * 100)}%"></div></div>
      <p class="muted">${hechos} de ${total}${hechos === total ? " · ¡Terminado! ✅" : ""}</p>
      <div id="items">
        ${g.items.map((it, i) => {
          const k = base + i, mk = m[k];
          return `<button class="item ${mk ? "hecho" : ""}" data-k="${k}" ${i === sig ? 'style="border:2px solid var(--vino-2)"' : ""}>
            <span class="n">${mk ? "✓" : i + 1}</span>
            <span>${it[0] ? `<span class="d">${esc(it[0])}</span>` : ""}<span class="t">${esc(it[1])}</span>
            ${mk ? `<span class="q">${hhmm(mk.h)}${mk.p ? " · " + esc(String(mk.p).split("@")[0]) : ""}</span>` : ""}</span>
          </button>`;
        }).join("")}
      </div>`);
    document.querySelectorAll("#segCk button").forEach((b) => b.addEventListener("click", () => { ls.set("ckrol:" + id, b.dataset.r); vistaChecklist(id, b.dataset.r); }));
    document.querySelectorAll("#items .item").forEach((b) => b.addEventListener("click", () => {
      const k = Number(b.dataset.k);
      const mm = marcas(id);
      if (mm[k]) delete mm[k];
      else {
        mm[k] = { h: new Date().toISOString(), p: state.perfil ? state.perfil.email : "" };
        encolar({ local: state.local, fecha: diaServicio(), checklist: id, item: k, hora: mm[k].h });
      }
      ls.set(claveCk(id), mm);
      vistaChecklist(id, g.rol);
    }));
  }

  // Cola de marcas para subir cuando haya conexión
  function encolar(r) { if (!CONECTADA) return; const q = ls.get("cola", []); q.push(r); ls.set("cola", q); sincronizar(); }
  let sincronizando = false;
  async function sincronizar() {
    if (!CONECTADA || !state.perfil || !navigator.onLine || sincronizando) return;
    const q = ls.get("cola", []);
    if (!q.length) return;
    sincronizando = true;
    try {
      const filas = q.map((r) => Object.assign({ email: state.perfil.email }, r));
      const { error } = await sb.from("marcas_checklist").upsert(filas, { onConflict: "local,fecha,checklist,item", ignoreDuplicates: true });
      if (!error) ls.set("cola", []);
    } finally { sincronizando = false; }
  }

  // ---------- Fichar ----------
  function vistaFichar(msg) {
    const local = state.local;
    if (!CONECTADA) {
      return html(`<h1>Fichar</h1>
        <div class="card"><b>El fichaje aún no está activado.</b><p>Se activa cuando la app esté conectada a la base de datos (Supabase).</p>
        <p>Mientras tanto, apunta la entrada y la salida en la <b>hoja de fichaje</b> de barra.</p></div>`);
    }
    if (!ls.get("avisoUbic", false)) {
      html(`<h1>Fichar</h1>
        <div class="card"><b>Antes de fichar por primera vez</b>
        <p>La app usa la ubicación del móvil <b>solo en el momento de fichar</b>, para comprobar que estás en el local. No se hace ningún seguimiento durante el turno.</p>
        <button class="btn" id="vale">Entendido</button></div>`);
      document.getElementById("vale").addEventListener("click", () => { ls.set("avisoUbic", true); vistaFichar(); });
      return;
    }
    html(`<h1>Fichar</h1>
      <p class="sub">${esc(LOCALES[local])}${state.perfil ? " · " + esc(state.perfil.nombre) : ""}</p>
      ${msg ? `<div class="${msg.ok ? "ok" : "error"}">${msg.t}</div><p></p>` : ""}
      <div class="card" id="estado"><span class="muted">Cargando tu último fichaje…</span></div>
      <button class="btn" id="btnFichar" style="min-height:72px;font-size:20px" disabled>⏱️ Fichar</button>
      <p class="muted">Tienes que estar en el local (a menos de 100 m). La hora la pone el servidor.</p>`);
    estadoFichaje();
  }

  async function estadoFichaje() {
    const el = document.getElementById("estado"), btn = document.getElementById("btnFichar");
    if (!navigator.onLine) {
      el.innerHTML = `<div class="error">Sin conexión: no se puede fichar. Vuelve a intentarlo o apúntalo en la hoja de fichaje.</div>`;
      return;
    }
    const { data, error } = await sb.from("fichajes").select("tipo,hora,local").eq("email", state.perfil.email).order("hora", { ascending: false }).limit(1);
    if (error) { el.innerHTML = `<div class="error">No se ha podido cargar tu estado.</div>`; return; }
    const u = data && data[0];
    const dentro = u && u.tipo === "entrada";
    el.innerHTML = u ? `Último fichaje: <b>${u.tipo === "entrada" ? "Entrada" : "Salida"}</b> a las <b>${hhmm(u.hora)}</b> · ${esc(LOCALES[u.local])} (${new Date(u.hora).toLocaleDateString("es-ES")})` : "Aún no has fichado nunca.";
    btn.textContent = dentro ? "⏱️ Fichar SALIDA" : "⏱️ Fichar ENTRADA";
    btn.disabled = false;
    btn.onclick = () => fichar(btn);
  }

  function fichar(btn) {
    btn.disabled = true; btn.textContent = "Comprobando ubicación…";
    if (!("geolocation" in navigator)) return vistaFichar({ t: "Este móvil no permite ver la ubicación." });
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      if (accuracy > 150) return vistaFichar({ t: "La ubicación no es precisa (" + Math.round(accuracy) + " m). Sal a la puerta o activa el wifi y vuelve a intentarlo." });
      const { data, error } = await sb.rpc("fichar", { p_local: state.local, p_lat: latitude, p_lng: longitude, p_precision: accuracy });
      if (error) {
        const m = String(error.message || "");
        let t = "No se ha podido fichar. Inténtalo otra vez.";
        if (m.includes("LEJOS")) t = "Tienes que estar en el local para fichar. (" + (m.split("LEJOS:")[1] || "").trim() + ")";
        else if (m.includes("SIN_UBICACION")) t = "El encargado aún no ha guardado la ubicación de este local.";
        else if (m.includes("NO_EQUIPO")) t = "Tu correo no está dado de alta en el equipo.";
        else if (m.includes("PRECISION")) t = "La ubicación no es precisa. Vuelve a intentarlo.";
        return vistaFichar({ t });
      }
      const r = Array.isArray(data) ? data[0] : data;
      vistaFichar({ ok: true, t: (r.tipo === "entrada" ? "✅ Entrada" : "✅ Salida") + " registrada a las " + hhmm(r.hora) });
    }, (err) => {
      vistaFichar({ t: err.code === 1 ? "Tienes que permitir la ubicación para fichar (Ajustes del móvil)." : "No se ha podido obtener la ubicación. Vuelve a intentarlo." });
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }

  // ---------- Alérgenos ----------
  function vistaAlergenos() {
    html(`
      <h1>Alérgenos</h1>
      <div class="regla">Matriz en revisión con cocina. Ante la duda, no se sirve.</div>
      <a class="btn rojo" href="#manual/alergia" style="background:var(--alerta);margin:8px 0">⚠️ Cliente con alergia: los 5 pasos</a>
      <input class="buscar" id="q" type="search" placeholder="Busca un plato o un alérgeno (ej. huevo)" autocomplete="off">
      <div class="seg" id="fAl" style="margin-top:10px">${D.alergenos.map((a) => `<button data-a="${esc(a)}">${esc(a)}</button>`).join("")}</div>
      <p class="muted" id="cuenta"></p>
      <div id="res"></div>`);
    let filtroAl = "";
    const pintar = () => {
      const q = document.getElementById("q").value.trim().toLowerCase();
      const lista = D.platos.filter((p) => {
        const t = (p.n + " " + p.s + " " + p.a.join(" ")).toLowerCase();
        return (!q || t.includes(q)) && (!filtroAl || p.a.includes(filtroAl));
      });
      document.getElementById("cuenta").textContent = filtroAl ? lista.length + " platos llevan " + filtroAl.toLowerCase() : lista.length + " platos";
      document.getElementById("res").innerHTML = lista.map((p) => `
        <div class="card plato"><h3>${esc(p.n)}</h3><span class="muted">${esc(p.s)}</span><br>
        ${p.a.length ? p.a.map((a) => `<span class="chip al">${esc(a)}</span>`).join("") : '<span class="chip">Sin alérgenos marcados</span>'}
        ${p.o ? `<p class="muted" style="margin:6px 0 0">${esc(p.o)}</p>` : ""}</div>`).join("") || `<p>No hay resultados.</p>`;
    };
    document.getElementById("q").addEventListener("input", pintar);
    document.querySelectorAll("#fAl button").forEach((b) => b.addEventListener("click", () => {
      filtroAl = filtroAl === b.dataset.a ? "" : b.dataset.a;
      document.querySelectorAll("#fAl button").forEach((x) => x.classList.toggle("on", x.dataset.a === filtroAl));
      pintar();
    }));
    pintar();
  }

  // ---------- Manual ----------
  function vistaManual(id) {
    if (id) {
      const s = D.manual.find((x) => x.id === id);
      if (s) return html(`
        <a href="#manual" class="muted">‹ Manual</a>
        <h1>${s.icono} ${esc(s.titulo)}</h1>
        <div class="card"><ol class="pasos">${s.pasos.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>
        ${s.nota ? `<p class="muted">${esc(s.nota)}</p>` : ""}</div>
        ${id === "alergia" ? `<a class="btn" href="#alergenos">🔎 Buscar alérgenos de un plato</a>` : ""}`);
    }
    html(`
      <h1>Manual</h1>
      <input class="buscar" id="q" type="search" placeholder="Buscar en el manual" autocomplete="off">
      <div class="lista" id="lst"></div>`);
    const extra = [
      { id: "#alergenos", titulo: "Carta de alérgenos", icono: "🔎", texto: D.platos.map((p) => p.n).join(" ") },
      { id: "#rol", titulo: "Funciones por rol (noche con 3 o 4)", icono: "👥", texto: JSON.stringify(D.roles) },
      { id: "#checklists", titulo: "Checklists de apertura y cierre", icono: "✅", texto: JSON.stringify(D.checklists) }
    ];
    const pintar = () => {
      const q = document.getElementById("q").value.trim().toLowerCase();
      const items = D.manual.map((s) => ({ id: "#manual/" + s.id, titulo: s.titulo, icono: s.icono, texto: s.pasos.join(" ") + " " + (s.nota || "") })).concat(extra);
      document.getElementById("lst").innerHTML = items.filter((s) => !q || (s.titulo + " " + s.texto).toLowerCase().includes(q))
        .map((s) => `<a href="${s.id}"><span class="ic">${s.icono}</span>${esc(s.titulo)}<span class="fl">›</span></a>`).join("") || "<p>No hay resultados.</p>";
    };
    document.getElementById("q").addEventListener("input", pintar);
    pintar();
  }

  // ---------- Instalar ----------
  let promptInstalar = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); promptInstalar = e; });
  function vistaInstalar() {
    const instalada = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    html(`
      <h1>Instalar la app</h1>
      ${instalada ? `<div class="ok">Ya estás usando la app instalada. ✅</div>` : ""}
      ${promptInstalar ? `<button class="btn" id="inst">📲 Instalar ahora</button>` : ""}
      <div class="card"><b>iPhone</b><ol class="pasos"><li>Abre este enlace en <b>Safari</b>.</li><li>Pulsa <b>Compartir</b> (el cuadrado con la flecha).</li><li>Pulsa <b>Añadir a pantalla de inicio</b>.</li></ol></div>
      <div class="card"><b>Android</b><ol class="pasos"><li>Abre este enlace en <b>Chrome</b>.</li><li>Pulsa los <b>3 puntos</b> arriba a la derecha.</li><li>Pulsa <b>Instalar app</b> o <b>Añadir a pantalla de inicio</b>.</li></ol></div>
      <p class="muted">Después se abre desde el icono, también sin internet. Solo fichar necesita conexión.</p>`);
    const b = document.getElementById("inst");
    if (b) b.addEventListener("click", async () => { promptInstalar.prompt(); await promptInstalar.userChoice; promptInstalar = null; vistaInstalar(); });
  }

  // ---------- Panel del encargado ----------
  let diaPanel = ""; // día elegido en la lista de fichajes (vacío = hoy)
  function paraInput(h) { const d = new Date(h); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }

  // Lista de fichajes de un día (de 5:00 a 5:00), con botón para cambiar la hora
  async function pintarFichajes(nombre) {
    const dia = diaPanel || diaServicio(), caja = document.getElementById("listaFich");
    const ini = new Date(dia + "T05:00:00"), fin = new Date(ini); fin.setDate(fin.getDate() + 1);
    caja.innerHTML = `<p class="muted">Cargando…</p>`;
    const { data, error } = await sb.from("fichajes").select("*").gte("hora", ini.toISOString()).lt("hora", fin.toISOString()).order("hora", { ascending: false });
    if (!caja.isConnected || dia !== (diaPanel || diaServicio())) return;
    if (error) { caja.innerHTML = `<div class="error">No se han podido cargar los fichajes.</div>`; return; }
    caja.innerHTML = `<table><tr><th>Hora</th><th>Persona</th><th>Tipo</th><th></th></tr>
      ${data.map((x) => `<tr><td>${hhmm(x.hora)}${x.hora_original ? `<br><span class="muted">antes ${hhmm(x.hora_original)}</span>` : ""}</td>
        <td>${esc(nombre(x.email))}<br><span class="muted">${x.local === "cafe" ? "Café" : "Casa"}</span></td><td>${x.tipo}${x.manual ? " ✏️" : ""}</td>
        <td><button class="btn sec" style="min-height:38px;padding:4px 10px" data-edit="${x.id}">Editar</button></td></tr>`).join("") || `<tr><td colspan="4" class="muted">Sin fichajes</td></tr>`}
    </table>`;
    caja.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => {
      const x = data.find((y) => String(y.id) === b.dataset.edit);
      const previo = document.getElementById("fEdit");
      if (previo) previo.closest("tr").remove();
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="4"><form id="fEdit"><b>Cambiar la ${x.tipo} de ${esc(nombre(x.email))}</b>
        <label for="edHora">Fecha y hora</label><input id="edHora" type="datetime-local" name="hora" required value="${paraInput(x.hora)}">
        <label for="edMotivo">Motivo (obligatorio)</label><input id="edMotivo" type="text" name="motivo" required minlength="3">
        <p></p><button class="btn" type="submit">Guardar cambio</button>
        <p></p><button class="btn sec" type="button" id="edCancelar">Cancelar</button></form></td>`;
      b.closest("tr").after(tr);
      document.getElementById("edCancelar").addEventListener("click", () => tr.remove());
      document.getElementById("fEdit").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target), btn = ev.target.querySelector("[type=submit]");
        btn.disabled = true;
        const { error } = await sb.rpc("editar_fichaje", { p_id: x.id, p_hora: new Date(fd.get("hora")).toISOString(), p_motivo: fd.get("motivo") });
        if (error) {
          btn.disabled = false;
          const m = String(error.message || "");
          return alert(m.includes("HORA_FUTURA") ? "La hora no puede ser posterior a la actual."
            : m.includes("FALTA_MOTIVO") ? "Escribe el motivo del cambio."
            : error.code === "PGRST202" ? "Falta actualizar la base de datos: hay que ejecutar supabase/schema.sql en Supabase."
            : "No se ha podido guardar.");
        }
        alert("Hora cambiada.");
        vistaEncargado();
      });
    }));
  }

  async function vistaEncargado() {
    if (!CONECTADA || !state.perfil || state.perfil.puesto !== "encargado") return vistaHoy();
    if (!navigator.onLine) return html(`<h1>Panel del encargado</h1><div class="error">Necesita conexión.</div>`);
    html(`<h1>Panel del encargado</h1><p class="muted">Cargando…</p>`);
    const desde = new Date(); desde.setHours(desde.getHours() - 30);
    const [p, f, l] = await Promise.all([
      sb.from("perfiles").select("*").order("nombre"),
      sb.from("fichajes").select("*").gte("hora", desde.toISOString()).order("hora", { ascending: false }),
      sb.from("locales").select("*")
    ]);
    const perfiles = p.data || [], fich = f.data || [], locales = l.data || [];
    const nombre = (e) => (perfiles.find((x) => x.email === e) || { nombre: e }).nombre;
    const ultimo = {};
    fich.slice().reverse().forEach((x) => { ultimo[x.email] = x; });
    const dentro = Object.values(ultimo).filter((x) => x.tipo === "entrada");
    html(`
      <h1>Panel del encargado</h1>
      <h2>Ahora dentro</h2>
      ${["cafe", "casa"].map((loc) => `<div class="card"><b>${LOCALES[loc]}</b><br>${dentro.filter((x) => x.local === loc).map((x) => `<span class="chip">${esc(nombre(x.email))} · desde ${hhmm(x.hora)}</span>`).join("") || '<span class="muted">Nadie</span>'}</div>`).join("")}
      <h2>Fichajes</h2>
      <div class="card" style="overflow-x:auto"><label for="diaFich">Día</label><input type="date" id="diaFich" value="${diaPanel || diaServicio()}" max="${diaServicio()}" style="width:100%;min-height:48px">
        <p></p><div id="listaFich"></div>
        <p class="muted">Al editar se guardan la hora original, quién la cambió y por qué.</p></div>
      <h2>Añadir un fichaje que falta</h2>
      <form id="fCorr" class="card">
        <label>Persona</label><select name="email" required>${perfiles.map((x) => `<option value="${esc(x.email)}">${esc(x.nombre)}</option>`).join("")}</select>
        <label>Local</label><select name="local"><option value="cafe">Café</option><option value="casa">Casa</option></select>
        <label>Tipo</label><select name="tipo"><option value="entrada">Entrada</option><option value="salida">Salida</option></select>
        <label>Fecha y hora</label><input type="datetime-local" name="hora" required>
        <label>Motivo (obligatorio)</label><input type="text" name="motivo" required minlength="3">
        <p></p><button class="btn" type="submit">Añadir fichaje</button>
        <p class="muted">Queda registrado quién la hizo y por qué.</p>
      </form>
      <h2>Exportar el mes</h2>
      <div class="card"><label>Mes</label><input type="month" id="mes" value="${new Date().toISOString().slice(0, 7)}" style="width:100%;min-height:48px">
        <p></p><button class="btn sec" id="csv">⬇️ Descargar CSV</button></div>
      <h2>Equipo</h2>
      <div class="card" style="overflow-x:auto"><table><tr><th>Nombre</th><th>Puesto</th><th>Activo</th></tr>
        ${perfiles.map((x) => `<tr><td>${esc(x.nombre)}<br><span class="muted">${esc(x.email)}</span></td><td>${esc(x.puesto)}</td>
          <td><button class="btn sec" style="min-height:38px;padding:4px 10px" data-act="${esc(x.email)}" data-v="${x.activo ? "0" : "1"}">${x.activo ? "Sí" : "No"}</button></td></tr>`).join("")}
      </table></div>
      <form id="fAlta" class="card"><b>Dar de alta a una persona</b>
        <label>Nombre</label><input type="text" name="nombre" required>
        <label>Correo</label><input type="email" name="email" required>
        <label>Puesto</label><select name="puesto"><option>sala</option><option>barra</option><option>runner</option><option>cocina</option><option>encargado</option></select>
        <p></p><button class="btn" type="submit">Dar de alta</button>
      </form>
      <h2>Ubicación de los locales</h2>
      <div class="card">${["cafe", "casa"].map((loc) => {
        const x = locales.find((y) => y.id === loc) || {};
        return `<p><b>${LOCALES[loc]}</b>: ${x.lat ? "guardada ✅" : '<span style="color:var(--alerta)">sin guardar</span>'}</p>
          <button class="btn sec" data-ubic="${loc}">📍 Guardar ubicación de ${LOCALES[loc]} (estando dentro)</button><p></p>`;
      }).join("")}</div>
      <a class="btn sec" href="#qr">🖨️ Imprimir los 2 QR de fichaje</a>
      <p></p><button class="btn sec" id="salir">Cerrar sesión</button>`);

    pintarFichajes(nombre);
    document.getElementById("diaFich").addEventListener("change", (ev) => {
      diaPanel = ev.target.value === diaServicio() ? "" : ev.target.value;
      pintarFichajes(nombre);
    });
    document.getElementById("fCorr").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const { error } = await sb.rpc("corregir_fichaje", { p_email: fd.get("email"), p_local: fd.get("local"), p_tipo: fd.get("tipo"), p_hora: new Date(fd.get("hora")).toISOString(), p_motivo: fd.get("motivo") });
      alert(error ? "No se ha podido guardar." : "Fichaje añadido.");
      if (!error) vistaEncargado();
    });
    document.getElementById("csv").addEventListener("click", async () => {
      const mes = document.getElementById("mes").value;
      const ini = new Date(mes + "-01T00:00:00"), fin = new Date(ini); fin.setMonth(fin.getMonth() + 1);
      const { data, error } = await sb.from("fichajes").select("*").gte("hora", ini.toISOString()).lt("hora", fin.toISOString()).order("hora");
      if (error) return alert("No se ha podido descargar.");
      const filas = [["Fecha", "Hora", "Nombre", "Correo", "Local", "Tipo", "Distancia (m)", "Corrección", "Motivo", "Corregido por", "Hora original"]]
        .concat(data.map((x) => [new Date(x.hora).toLocaleDateString("es-ES"), hhmm(x.hora), nombre(x.email), x.email, LOCALES[x.local], x.tipo, x.distancia_m == null ? "" : Math.round(x.distancia_m), x.manual ? "Sí" : "No", x.motivo || "", x.creado_por || "", x.hora_original ? new Date(x.hora_original).toLocaleDateString("es-ES") + " " + hhmm(x.hora_original) : ""]));
      const csv = "\ufeff" + filas.map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(";")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      a.download = "fichajes_" + mes + ".csv"; a.click();
    });
    document.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async () => {
      await sb.from("perfiles").update({ activo: b.dataset.v === "1" }).eq("email", b.dataset.act); vistaEncargado();
    }));
    document.getElementById("fAlta").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const { error } = await sb.from("perfiles").upsert({ nombre: fd.get("nombre").trim(), email: fd.get("email").trim().toLowerCase(), puesto: fd.get("puesto"), activo: true });
      alert(error ? "No se ha podido dar de alta." : "Alta hecha. Ya puede entrar con su correo.");
      if (!error) vistaEncargado();
    });
    document.querySelectorAll("[data-ubic]").forEach((b) => b.addEventListener("click", () => {
      const loc = b.dataset.ubic;
      if (!confirm("¿Estás ahora mismo dentro de " + LOCALES[loc] + "?")) return;
      b.textContent = "Obteniendo ubicación…";
      navigator.geolocation.getCurrentPosition(async (pos) => {
        if (pos.coords.accuracy > 50) { alert("La ubicación no es precisa (" + Math.round(pos.coords.accuracy) + " m). Activa el wifi y vuelve a intentarlo."); return vistaEncargado(); }
        const { error } = await sb.rpc("guardar_ubicacion", { p_local: loc, p_lat: pos.coords.latitude, p_lng: pos.coords.longitude });
        alert(error ? "No se ha podido guardar." : "Ubicación guardada.");
        vistaEncargado();
      }, () => { alert("Permite la ubicación para guardarla."); vistaEncargado(); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    }));
    document.getElementById("salir").addEventListener("click", async () => { await sb.auth.signOut(); state.user = null; state.perfil = null; ls.del("perfil"); router(); });
  }

  // ---------- QR para imprimir ----------
  function cargarQR() {
    return new Promise((ok, ko) => {
      if (window.qrcode) return ok();
      const s = document.createElement("script"); s.src = "vendor/qrcode.js"; s.onload = ok; s.onerror = ko; document.head.appendChild(s);
    });
  }
  async function vistaQR() {
    await cargarQR();
    const base = location.origin + location.pathname;
    const img = (url) => { const q = window.qrcode(0, "M"); q.addData(url); q.make(); return q.createDataURL(8, 16); };
    html(`
      <a href="#encargado" class="muted no-print">‹ Panel del encargado</a>
      <h1 class="no-print">QR de fichaje</h1>
      <p class="muted no-print">Imprime cada QR y pégalo dentro del local, cerca de la entrada del personal.</p>
      <div class="qrs">${["cafe", "casa"].map((loc) => `<div><h2>Fichar · ${LOCALES[loc]}</h2><img alt="QR para fichar en ${LOCALES[loc]}" src="${img(base + "?fichar=" + loc)}"><p>Escanea con el móvil para fichar la entrada o la salida.</p></div>`).join("")}</div>
      <button class="btn no-print" onclick="window.print()">🖨️ Imprimir</button>`);
  }

  // ---------- Router ----------
  function marcarTab(t) { document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === t)); }
  function router() {
    aviso(); pintarLocal();
    if (necesitaAcceso()) {
      if (!navigator.onLine) {
        document.querySelector(".tabs").hidden = true;
        return html(`<h1>Acceso del equipo</h1><div class="error">Conéctate a internet la primera vez para entrar.</div>`);
      }
      if (state.user && !state.perfil) return pantallaAcceso({ t: state.errPerfil ? "No se ha podido comprobar tu alta (" + state.errPerfil + "). Avisa a quien gestiona la app." : "Tu correo (" + state.user.email + ") no está dado de alta. Pide al encargado que te dé de alta." });
      return pantallaAcceso();
    }
    document.querySelector(".tabs").hidden = false;
    const [r, p] = (location.hash.slice(1) || "hoy").split("/");
    const tab = { checklist: "checklists", alergenos: "manual", encargado: "hoy", instalar: "hoy", qr: "hoy" }[r] || r;
    marcarTab(tab);
    switch (r) {
      case "fichar": return vistaFichar();
      case "checklists": return vistaChecklists();
      case "checklist": vistaChecklist(p); return traerMarcasCompartidas(p).then(() => { if (location.hash === "#checklist/" + p) vistaChecklist(p); });
      case "rol": return vistaRol();
      case "manual": return vistaManual(p);
      case "alergenos": return vistaAlergenos();
      case "instalar": return vistaInstalar();
      case "encargado": return vistaEncargado();
      case "qr": return vistaQR();
      default: return vistaHoy();
    }
  }
  window.addEventListener("hashchange", router);

  // ---------- Inicio ----------
  (async function inicio() {
    // QR de fichaje: ?fichar=cafe o ?fichar=casa
    const qs = new URLSearchParams(location.search);
    const f = qs.get("fichar");
    if (f && LOCALES[f]) {
      state.local = f; ls.set("local", f);
      history.replaceState(null, "", location.pathname + "#fichar");
    }
    if (CONECTADA) {
      sb.auth.onAuthStateChange(async (ev) => {
        if (ev === "SIGNED_IN" && !state.perfil) { await cargarSesion(); sincronizar(); router(); }
      });
    }
    await cargarSesion();
    router();
    sincronizar();
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  })();
})();
