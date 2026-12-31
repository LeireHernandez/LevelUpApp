(function(){
const dk = d => d.toLocaleDateString('sv-SE');
const mins = s => { const [h,m] = s.split(":").map(Number); return h*60+m; };
const LN = window.Capacitor?.Plugins?.LocalNotifications;

// ── Cambios de un solo día en el horario ──
const modal = document.querySelector("#blockModal .modal");
const box = document.createElement("div");
box.style.cssText = "border:1px solid var(--green-lt);border-radius:10px;padding:10px;margin:10px 0";
box.innerHTML = `<strong id="excTitle"></strong>
  <div class="form-row"><div class="form-group"><label>Inicio</label><input type="time" id="excStart"></div>
  <div class="form-group"><label>Fin</label><input type="time" id="excEnd"></div></div>
  <div style="display:flex;gap:6px;flex-wrap:wrap">
    <button class="btn btn-sm" data-a="time">Cambiar solo este día</button>
    <button class="btn btn-secondary btn-sm" data-a="skip">Este día no voy</button>
    <button class="btn btn-secondary btn-sm" data-a="reset">Volver a lo normal</button>
  </div>`;
modal.querySelector(".modal-footer").before(box);
let excDate = null;

const oldOpen = window.openBlockModal;
window.openBlockModal = function(id, date){
  oldOpen(id);
  const b = weeklyBlocks.find(x => x.id === id);
  excDate = date || null;
  box.style.display = b && date ? "" : "none";
  if (!b || !date) return;
  document.getElementById("excTitle").textContent = "Solo el " +
    new Date(date + "T00:00:00").toLocaleDateString("es-ES", {weekday:"long", day:"numeric", month:"long"});
  document.getElementById("excStart").value = b.exc?.[date]?.start || b.start;
  document.getElementById("excEnd").value = b.exc?.[date]?.end || b.end;
};

box.querySelectorAll("[data-a]").forEach(btn => btn.onclick = () => {
  const b = weeklyBlocks.find(x => x.id === document.getElementById("blkEditId").value);
  if (!b || !excDate) return;
  const a = btn.dataset.a;
  const start = document.getElementById("excStart").value, end = document.getElementById("excEnd").value;
  if (a === "time" && (!start || !end || end <= start)) return toast("La hora de fin debe ser posterior al inicio");
  b.exc = b.exc || {};
  if (a === "reset") delete b.exc[excDate];
  else b.exc[excDate] = a === "skip" ? {skip:true} : {start, end};
  closeBlockModal(); save(); renderSchedule(); toast("Horario actualizado");
});

// Editar el bloque general conserva los días cambiados
const oldSave = window.saveBlock;
window.saveBlock = function(){
  const id = document.getElementById("blkEditId").value;
  const exc = weeklyBlocks.find(b => b.id === id)?.exc;
  oldSave();
  const b = weeklyBlocks.find(x => x.id === id);
  if (b && exc) { b.exc = exc; save(); renderSchedule(); }
};

const oldRender = window.renderSchedule;
window.renderSchedule = function(){
  oldRender();
  const grid = document.getElementById("scheduleGrid"); if (!grid) return;
  const hour = parseFloat(getComputedStyle(grid).getPropertyValue("--sched-hour-h")) || 56;
  grid.querySelectorAll(".sched-col").forEach(col => col.querySelectorAll(".sched-block:not(.sched-task)").forEach(el => {
    const id = el.getAttribute("onclick")?.match(/openBlockModal\('([^']+)'/)?.[1];
    const b = weeklyBlocks.find(x => x.id === id); if (!b) return;
    const date = col.dataset.date, x = b.exc?.[date];
    el.onclick = e => { e.stopPropagation(); openBlockModal(id, date); };
    if (!x) return;
    el.style.borderStyle = "dashed";
    const time = el.querySelector(".sched-block-time");
    if (x.skip) { el.style.opacity = "0.35"; if (time) time.textContent = "No vas"; return; }
    el.style.top = mins(x.start)/60*hour + "px";
    el.style.height = (mins(x.end)-mins(x.start))/60*hour + "px";
    if (time) time.textContent = x.start + " – " + x.end;
  }));
};

// ── Avisos ──
// Calcula a qué hora bajará cada necesidad del límite
function lowNeeds(){
  const out = [], limit = notifSettings.lowNeedPercent || 10, start = Date.now();
  const perDays = {strength:coreParams.deporte?.diasMaxSinHacer, intelligence:coreParams.aleman?.diasMaxSinHacer,
    entertainment:coreParams.lectura?.diasMaxSinHacer || 2};
  const getters = {hydration:"getCurrentHydrationLevel", energy:"getCurrentEnergyLevel", vitality:"getCurrentSleepLevel",
    calmness:"getCurrentCalmnessLevel", flexibility:"getCurrentFlexibilityLevel"};
  const add = (n, at) => out.push({id:strId("low"+n.id), title:"🌱 " + plant.name + ": " + n.name + " baja",
    body:n.name + " está al " + limit + "% o menos", schedule:{at:new Date(at), allowWhileIdle:true}});
  const timed = [];
  getAllNeeds().forEach(n => {
    const val = needValue(n.id);
    if (val <= limit || isNeedProtected(n.id)) return;
    if (perDays[n.id]) add(n, start + (val-limit) / (100/(perDays[n.id]*24)) * 3600000);
    else timed.push(n);
  });
  // El resto depende de la hora: se simula lo que queda de hoy, cada 10 minutos
  const Real = Date, end = new Real().setHours(23,59,0,0);
  let fake = start;
  window.Date = class extends Real {
    constructor(...a){ if (a.length) super(...a); else super(fake); }
    static now(){ return fake; }
  };
  try {
    for (fake = start + 600000; fake <= end && timed.length; fake += 600000) {
      for (let i = timed.length-1; i >= 0; i--) {
        const n = timed[i], habit = customHabits.find(h => h.id === n.id || getHabitNeedId(h) === n.id);
        const val = getters[n.id] ? window[getters[n.id]]?.() : habit ? getCurrentCustomNeedLevel(habit) : undefined;
        if (val <= limit) { add(n, fake); timed.splice(i,1); }
      }
    }
  } finally { window.Date = Real; updateAllLevels(); }
  return out;
}
function upcoming(days){
  const list = [], now = Date.now();
  for (let i = 0; i < days; i++) {
    const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()+i);
    const key = dk(d);
    const add = (id, title, body, hhmm, before) => {
      const at = new Date(d); at.setHours(0, mins(hhmm)-before, 0, 0);
      if (at.getTime() > now) list.push({id:strId(id), title, body, schedule:{at, allowWhileIdle:true}});
    };
    const daily = notifSettings.dailyHabitHour || "21:00"; // tu hora, no una fija
    add("daily"+key, "🌱 " + plant.name, "Revisa tus pendientes de hoy", daily, 0);
    agendaTasks.filter(t => t.date === key && t.time && !t.done && !t.failed)
      .forEach(t => add("t"+t.id, "📅 " + t.name, "En 10 minutos (" + t.time + ")", t.time, 10));
    weeklyBlocks.filter(b => b.notify && (b.days||[]).includes(d.getDay()) && !b.exc?.[key]?.skip)
      .forEach(b => { const s = b.exc?.[key]?.start || b.start;
        add("b"+b.id+key, "🗓️ " + b.name, "Empieza a las " + s, s, 10); });
    if (notifSettings.morningMotivation && notifSettings.morningHour)
      add("morning"+key, "🌿 Buenos días, " + plant.name, "Mira lo que toca hoy", notifSettings.morningHour, 0);
    if (notifSettings.waterCheckpoint && !isDisabledCore("agua"))
      (coreParams.agua.checkpoints||[]).forEach(c => {
        if (i === 0 && hydration.loggedToday >= c.liters) return;
        add("w"+c.time+key, "💧 Agua", "A las " + c.time + " deberías llevar " + c.liters + " L", c.time, 20);
      });
  }
  return list.concat(lowNeeds()).sort((a,b) => a.schedule.at - b.schedule.at).slice(0,200);
}
let timer, webTimers = [];
window.scheduleNotifications = function(){
  clearTimeout(timer);
  timer = setTimeout(async () => {
    webTimers.forEach(clearTimeout); webTimers = [];
    const on = String(notifSettings.enabled) === "true" && plant.alive;
    try {
      if (LN) {
        const p = await LN.getPending();
        if (p.notifications.length) await LN.cancel({notifications:p.notifications});
        const list = on ? upcoming(14) : [];
        if (list.length) await LN.schedule({notifications:list});
      } else if (on) {
        upcoming(2).forEach(n => webTimers.push(setTimeout(() => showWebNotif(n.title, n.body), n.schedule.at - Date.now())));
      }
    } catch(e) { console.warn(e); }
  }, 1500);
};

// En la app todos los avisos están programados: se apaga la comprobación en vivo para no repetirlos
if (LN) window.runNotifChecks = function(){};
// Al cambiar cualquier ajuste se vuelven a programar
document.addEventListener("change", () => setTimeout(() => scheduleNotifications(), 0));

// En la app Android no existe "Notification": se usa el permiso nativo
if (LN) {
  const state = r => r.display === "granted" ? "granted" : r.display === "denied" ? "denied" : "default";
  const shim = {permission:"default", requestPermission: async () => shim.permission = state(await LN.requestPermissions())};
  window.Notification = shim;
  LN.checkPermissions().then(r => {
    shim.permission = state(r); updateNotifToggleUI();
    if (String(notifSettings.enabled) === "true") { startNotifChecker(); scheduleNotifications(); }
  });
} else scheduleNotifications();

// ── Copia de seguridad (copiar y pegar texto) ──
const dlg = document.createElement("dialog");
dlg.style.cssText = "width:min(340px,90vw);border:0;border-radius:14px;padding:16px";
dlg.innerHTML = `<p>Copia este texto y guárdalo. Para restaurar, pega aquí una copia.</p>
  <textarea style="width:100%;height:140px"></textarea>
  <button class="btn btn-sm">Restaurar</button> <button class="btn btn-secondary btn-sm">Cerrar</button>`;
document.body.appendChild(dlg);
const area = dlg.querySelector("textarea"), [restore, close] = dlg.querySelectorAll("button");
close.onclick = () => dlg.close();
restore.onclick = () => {
  try {
    const data = JSON.parse(area.value);
    if (!data.levelup_v7) throw 0;
    if (!confirm("Esto reemplaza tus datos. ¿Continuar?")) return;
    Object.entries(data).filter(([k]) => k.startsWith("levelup")).forEach(([k,v]) => localStorage.setItem(k, v));
    location.reload();
  } catch(e) { toast("Ese texto no es una copia válida"); }
};
const open = document.createElement("button");
open.className = "btn btn-secondary btn-sm"; open.textContent = "💾 Copia de seguridad";
open.onclick = () => {
  save();
  area.value = JSON.stringify(Object.fromEntries(Object.keys(localStorage)
    .filter(k => k.startsWith("levelup")).map(k => [k, localStorage.getItem(k)])));
  dlg.showModal(); area.select();
};
document.querySelector("#page-editar .page-header").after(open);
// Comprobación: qué avisos hay programados de verdad
const check = document.createElement("button");
check.className = "btn btn-secondary btn-sm"; check.textContent = "🔎 Ver avisos programados";
check.onclick = async () => {
  if (!LN) return alert("Estás en la versión WEB: aquí no hay avisos con la app cerrada.");
  const perm = (await LN.checkPermissions()).display;
  const list = (await LN.getPending()).notifications.sort((a,b) => new Date(a.schedule?.at) - new Date(b.schedule?.at));
  alert("Permiso: " + perm + "\nActivadas: " + notifSettings.enabled + "\nProgramados: " + list.length + "\n\n" +
    list.slice(0,10).map(n => new Date(n.schedule?.at).toLocaleString("es-ES") + " · " + n.title).join("\n"));
};
open.after(check);
renderSchedule();
})();
