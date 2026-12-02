# One-time transformation of the demo app into the production app (kept for history).
import sys
p=sys.argv[1];s=open(p).read()
def rep(a,b,n=1):
    global s
    c=s.count(a); assert c==n,(c,a[:90]); s=s.replace(a,b)

# markup
rep('''    <div class="side-foot">Sesión: <b style="color:var(--side-hi)">Andrea (Propietaria)</b><br><button type="button" data-action="reset">Reiniciar la demo</button></div>''','''    <div class="side-foot" id="sideFoot"></div>''')
rep('''    <div class="demo-bar"><b>Demo</b> · Datos ficticios. Los mensajes de WhatsApp y las llamadas son simulados: no se envía nada.</div>\n''','''    <div class="net-bar" id="netBar" hidden>Sin conexión con el servidor. Los cambios se guardarán en cuanto vuelva la conexión.</div>\n''')
rep('<div id="toast" class="toast" hidden></div>','<div id="toast" class="toast" hidden></div>\n<div id="gate"></div>')
rep('<style>\n','''<style>
.net-bar{background:var(--warn-bg);color:var(--warn);font-size:.82rem;font-weight:700;padding:8px 16px;text-align:center}
#gate:empty{display:none}
#gate{position:fixed;inset:0;z-index:100;background:var(--bg);display:grid;place-items:center;padding:16px}
.gate-card{width:100%;max-width:380px;background:var(--surface);border-radius:16px;box-shadow:var(--shadow);padding:28px;display:flex;flex-direction:column;gap:14px}
.gate-card .logo{width:44px;height:44px;border-radius:12px;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-weight:800;font-size:1.2rem}
.boot{display:grid;place-items:center;min-height:50vh;color:var(--muted)}
''',1)

# dates
rep("const D0=new Date();\n","""const TZ='America/Cancun';
const isoToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const nowMin=()=>{const [h,m]=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date()).split(':').map(Number);return h*60+m};
const dayToISO=d=>{const [y,m,dd]=isoToday().split('-').map(Number);return new Date(Date.UTC(y,m-1,dd+(+d||0))).toISOString().slice(0,10)};
const isoToDay=v=>{const [y,m,d]=String(v).split('-').map(Number);const [y0,m0,d0]=isoToday().split('-').map(Number);return Math.round((Date.UTC(y,m-1,d)-Date.UTC(y0,m0-1,d0))/864e5)};
const D0=()=>{const [y,m,d]=isoToday().split('-').map(Number);return new Date(y,m-1,d,12)};
""")
rep("const dayLabel=d=>{const x=new Date(D0);","const dayLabel=d=>{const x=D0();")
rep("const shortDay=d=>{const x=new Date(D0);","const shortDay=d=>{const x=D0();")

# seed in production mode
rep("function seed(){","function seed(prod){")
rep(" const menu=null;\n return {contacts,tables,"," const menu=null;\n if(prod)return {contacts:[],tables,reservations:[],automations:automations.map(a=>({...a,sent:0})),log:[],callQueue:[],users:[],menu:null,waConn:false,settings:SETTINGS0};\n return {contacts,tables,")
i=s.index("  settings:{name:'Platinum Kosher'");j=s.index("}};\n",i)+2
settings=s[i+len("  settings:"):j]
s=s[:i]+"  settings:SETTINGS0};"+s[j+1:]
rep("/* ---------- Demo data ---------- */","/* ---------- Datos iniciales ---------- */\nconst SETTINGS0="+settings+";")

# storage -> server sync
rep("""const KEY='platinum-demo-es-v6';
let S;
try{S=JSON.parse(localStorage.getItem(KEY))}catch(e){S=null}
if(!S||!S.tables)S=seed();
function save(){try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}}
""","""/* ---------- Servidor: carga, guardado y sincronización entre teléfonos ---------- */
let S=null,ME=null,ACCOUNTS=[],SINCE=0,SYNC_ERR=false,PENDING=false,TODAY=isoToday();
const COLS=['contacts','tables','reservations','automations','log','callQueue'];
const METAS=['settings','menu','siteOv','waConn'];
const SNAP=new Map();
const toDoc=(col,o)=>{if(col==='reservations'){const {day,...r}=o;r.date=dayToISO(day);return r}return o};
const fromDoc=(col,d)=>col==='reservations'?{...d,day:d.date?isoToDay(d.date):0}:d;
async function api(url,opt={}){
 const r=await fetch(url,{credentials:'same-origin',method:opt.method||'GET',headers:{'content-type':'application/json'},body:opt.body?JSON.stringify(opt.body):undefined});
 if(r.status===401&&url!=='/api/login'){showLogin();throw Object.assign(new Error('auth'),{status:401})}
 const j=await r.json().catch(()=>({}));
 if(!r.ok)throw Object.assign(new Error(j.error||'http'),{status:r.status});
 return j;
}
function netBadge(){const n=$('#netBar');if(n)n.hidden=!SYNC_ERR}
function save(){clearTimeout(save.t);save.t=setTimeout(flush,300)}
let flushing=false;
async function flush(){
 if(!S)return;if(flushing){save();return}
 const ops=[],prev=[];
 const mark=(k,js,op)=>{prev.push([k,SNAP.get(k)]);if(js===undefined)SNAP.delete(k);else SNAP.set(k,js);ops.push(op)};
 for(const col of COLS){const seen=new Set();
  for(const o of S[col]){if(!o.id)o.id=uid()+uid();const k=col+'/'+o.id;seen.add(k);const js=JSON.stringify(toDoc(col,o));if(SNAP.get(k)!==js)mark(k,js,{col,id:o.id,data:JSON.parse(js)})}
  for(const k of [...SNAP.keys()])if(k.startsWith(col+'/')&&!seen.has(k))mark(k,undefined,{col,id:k.slice(col.length+1),data:null});
 }
 for(const m of METAS){const k='meta/'+m;const js=JSON.stringify({id:m,v:S[m]===undefined?null:S[m]});if(SNAP.get(k)!==js)mark(k,js,{col:'meta',id:m,data:JSON.parse(js)})}
 if(!ops.length)return;
 flushing=true;
 try{for(let i=0;i<ops.length;i+=1500)await api('/api/sync',{method:'POST',body:{ops:ops.slice(i,i+1500)}});if(SYNC_ERR){SYNC_ERR=false;netBadge()}}
 catch(e){for(const [k,v] of prev.reverse()){if(v===undefined)SNAP.delete(k);else SNAP.set(k,v)}if(e.status!==401){SYNC_ERR=true;netBadge();setTimeout(save,5000)}}
 finally{flushing=false}
}
function softRender(){
 const busy=$('#overlay').innerHTML||U.edit||U.editAuto||(document.activeElement&&/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName));
 if(busy){PENDING=true;return}PENDING=false;render();
}
async function poll(){
 if(!S||flushing)return;
 if(isoToday()!==TODAY){TODAY=isoToday();for(const r of S.reservations)r.day=r.date?isoToDay(r.date):r.day;softRender()}
 try{
  const j=await api('/api/changes?since='+SINCE);let changed=false;
  for(const c of j.changes){
   const k=c.col+'/'+c.id;const js=c.data===null?undefined:JSON.stringify(c.data);
   if(SNAP.get(k)===js)continue;changed=true;
   if(js===undefined)SNAP.delete(k);else SNAP.set(k,js);
   if(c.col==='meta'){S[c.id]=c.data?c.data.v:null;if(c.id==='menu')MENU_STATE=Array.isArray(S.menu)?'ok':'loading';continue}
   const arr=S[c.col];if(!arr)continue;const i=arr.findIndex(o=>o.id===c.id);
   if(c.data===null){if(i>=0)arr.splice(i,1)}else{const o=fromDoc(c.col,c.data);if(i>=0)arr[i]=o;else arr.push(o)}
  }
  SINCE=j.since;if(SYNC_ERR){SYNC_ERR=false;netBadge()}if(changed)softRender();
 }catch(e){if(e.status!==401){SYNC_ERR=true;netBadge()}}
}
function showLogin(){
 S=null;
 $('#gate').innerHTML=`<form class="gate-card" id="loginForm"><div class="logo">P</div><div><h1 style="margin:0;font-size:1.5rem">Platinum</h1><p class="muted small" style="margin:4px 0 0">Entra con tu correo y tu contraseña.</p></div>
  <label class="field" for="lgE"><span>Correo</span><input type="email" id="lgE" autocomplete="username" required></label>
  <label class="field" for="lgP"><span>Contraseña</span><input type="password" id="lgP" autocomplete="current-password" required></label>
  <p class="small" id="lgErr" style="color:var(--occ);margin:0" hidden>Correo o contraseña incorrectos.</p>
  <button class="btn primary" type="submit" style="justify-content:center">Entrar</button>
  <p class="small muted" style="margin:0">¿Olvidaste tu contraseña? Pide a la gerencia un nuevo enlace de acceso.</p></form>`;
 $('#loginForm').addEventListener('submit',async e=>{e.preventDefault();const btn=e.target.querySelector('button');btn.disabled=true;
  try{await api('/api/login',{method:'POST',body:{email:$('#lgE').value,password:$('#lgP').value}});location.reload()}
  catch(er){$('#lgErr').hidden=false;$('#lgErr').textContent=er.status===429?'Demasiados intentos. Espera un momento.':'Correo o contraseña incorrectos.';btn.disabled=false}});
}
async function loadAccounts(){try{ACCOUNTS=await api('/api/accounts')}catch(e){ACCOUNTS=[]}if(route()==='equipo')softRender()}
const isAdmin=()=>ME&&(ME.role==='Propietario'||ME.role==='Gerente');
function sideFoot(){$('#sideFoot').innerHTML=ME?`Sesión: <b style="color:var(--side-hi)">${esc(ME.name)}</b> · ${esc(ME.role)}<br><button type="button" data-action="logout">Cerrar sesión</button>`:''}
async function boot(){
 $('#page').innerHTML='<div class="boot">Cargando…</div>';
 try{const me=await api('/api/me');ME=me.me}catch(e){if(e.status!==401)$('#page').innerHTML='<div class="boot">No se pudo conectar con el servidor. Recarga la página.</div>';return}
 const st=await api('/api/state');
 S={users:[]};for(const col of COLS)S[col]=(st.cols[col]||[]).map(d=>fromDoc(col,d));
 for(const m of METAS)S[m]=st.meta[m];
 SINCE=st.since;
 for(const col of COLS)for(const o of S[col])SNAP.set(col+'/'+o.id,JSON.stringify(toDoc(col,o)));
 for(const m of METAS)if(st.meta[m]!==undefined)SNAP.set('meta/'+m,JSON.stringify({id:m,v:st.meta[m]}));
 const d0=seed(true);
 if(!S.tables.length)S.tables=d0.tables;
 if(!S.automations.length)S.automations=d0.automations;
 if(!S.settings)S.settings=d0.settings;
 if(S.waConn==null)S.waConn=false;
 if(!S.siteOv)S.siteOv=null;
 U.now=nowMin();U.nowLive=true;
 save();sideFoot();loadAccounts();loadMenu();render();
 setInterval(poll,15000);
 setInterval(()=>{if(U.nowLive&&S){U.now=nowMin();if(['hoy','plano'].includes(route()))softRender()}},60000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll()});
}
""")
rep("const C=id=>S.contacts.find(c=>c.id===id)||{first:'?',last:'',phone:'',tags:[]};","const C=id=>S.contacts.find(c=>c.id===id)||{id:id||'',first:'?',last:'',phone:'',tags:[]};")
rep("function closeOverlay(){$('#overlay').innerHTML=''}","function closeOverlay(){$('#overlay').innerHTML='';if(PENDING)setTimeout(softRender,0)}")
rep("if(sl)sl.addEventListener('input',()=>{U.now=+sl.value;render()});","if(sl)sl.addEventListener('input',()=>{U.now=+sl.value;U.nowLive=false;render()});")
rep("const U={service:'cena',now:toMin('20:00'),","const U={nowLive:true,service:'cena',now:toMin('20:00'),")

# texts
rep("${S.contacts.length} clientes de ejemplo en la demo","${S.contacts.length.toLocaleString('es-MX')} clientes")
rep("toast(`Reservación creada para ${fullName(C(contactId))}. WhatsApp de confirmación simulado.`)","toast(`Reservación creada para ${fullName(C(contactId))}.`)")
rep("case 'wa-send':S.log.unshift({t:fmt(U.now),ch:'wa',to:id,what:'Mensaje manual',st:'Enviado (simulado)'});save();closeOverlay();toast('Mensaje simulado: en la demo no se envía nada');break;",
    "case 'wa-send':closeOverlay();toast('WhatsApp todavía no está conectado: el mensaje no se envió');break;")
rep("case 'test-auto':toast('Prueba simulada: en la app, el mensaje llega a tu WhatsApp');break;","case 'test-auto':toast('Disponible cuando WhatsApp esté conectado');break;")
rep("<p class=\"small muted\">Demo: este código QR es ficticio. En la app, viene de tu cuenta de WhatsApp.</p>","<p class=\"small muted\">La conexión con WhatsApp se activa en la siguiente etapa. Este código todavía no funciona.</p>")
rep("aria-label=\"Código QR de demostración\"","aria-label=\"Código QR\"")
rep("""<button type="button" data-action="reset">↺ Reiniciar la demo</button></div><p class="small muted">Sesión: Andrea (Propietaria)</p>`""",
    """<button type="button" data-action="logout">Cerrar sesión</button></div><p class="small muted">Sesión: ${esc(ME?ME.name+' · '+ME.role:'')}</p>`""")
i=s.index("  case 'reset':");j=s.index("\n",i)
s=s[:i]+"  case 'logout':api('/api/logout',{method:'POST'}).finally(()=>location.reload());break;"+s[j:]

# reservation modal: real dates
rep("""<label class="field" for="nrD"><span>Día</span><select id="nrD"><option value="0">Hoy</option><option value="1">Mañana</option></select></label>""",
    """<label class="field" for="nrD"><span>Día</span><input type="date" id="nrD" value="${isoToday()}" min="${isoToday()}"></label>""")
rep("const day=+$('#nrD').value,k=","const day=isoToDay($('#nrD').value||isoToday()),k=")
rep("day:+$('#nrD').value,time:$('#nrT').value","day:isoToDay($('#nrD').value||isoToday()),time:$('#nrT').value")

# reservations view: any day
rep("""<button data-action="rday" data-v="h" aria-pressed="false">Historial</button></div>
""","""<button data-action="rday" data-v="h" aria-pressed="false">Historial</button></div><input type="date" data-action="rdate" value="${dayToISO(U.resDay)}" aria-label="Elegir otro día" style="width:auto">
""")
rep(" if(a==='set-status')"," if(a==='rdate'&&el.value){U.resDay=isoToDay(el.value);render();return}\n if(a==='set-status')")

# team: real accounts
i=s.index("VIEWS.equipo=()=>");j=s.index("\n\n",i)
s=s[:i]+r"""const ago=t=>{if(!t)return '—';const m=Math.round((Date.now()-t)/6e4);if(m<2)return 'Ahora';if(m<60)return `Hace ${m} min`;const h=Math.round(m/60);if(h<24)return `Hace ${h} h`;return `Hace ${Math.round(h/24)} d`};
VIEWS.equipo=()=>`<div class="head"><div><h1>Equipo</h1><p>Cada persona tiene su propio acceso. El rol define lo que puede hacer.</p></div>${isAdmin()?`<button class="btn primary" data-action="invite">${I.plus} Invitar a alguien</button>`:''}</div>
 <div class="tablewrap stackable"><table class="list"><thead><tr><th>Nombre</th><th>Rol</th><th>Última conexión</th><th></th></tr></thead><tbody>
 ${ACCOUNTS.map(u=>{const me=ME&&u.id===ME.id;const canEdit=isAdmin()&&!me&&(u.role!=='Propietario'||ME.role==='Propietario');return `<tr><td class="grow"><div class="row" style="flex-wrap:nowrap"><span class="avatar">${esc(u.name.split(' ').map(x=>x[0]).join('').slice(0,2))}</span><div><b>${esc(u.name)}</b>${me?' <span class="pill">Tú</span>':''}<div class="small muted">${esc(u.email)}</div></div></div></td>
  <td data-l="Rol">${canEdit?`<select data-action="role" data-id="${u.id}" aria-label="Rol">${ROLES.filter(r=>r!=='Propietario'||ME.role==='Propietario').map(r=>`<option ${r===u.role?'selected':''}>${r}</option>`).join('')}</select>`:`<b>${esc(u.role)}</b>`}</td><td class="small" data-l="Última conexión">${u.pending?'<span class="pill p-warn">Invitación pendiente</span>':ago(u.last)}</td>
  <td>${canEdit?`<span class="row" style="flex-wrap:nowrap"><button class="btn sm" data-action="reset-link" data-id="${u.id}">Nuevo enlace</button><button class="btn sm danger" data-action="del-user" data-id="${u.id}">Quitar</button></span>`:''}</td></tr>`}).join('')}</tbody></table></div>
 <div class="tablewrap"><table class="list matrix"><thead><tr><th>Lo que puede hacer cada rol</th>${ROLES.map(r=>`<th>${r}</th>`).join('')}</tr></thead><tbody>${PERMS.map(([l,v])=>`<tr><td>${l}</td>${v.map(x=>`<td class="${x?'ok':'no'}">${x?'✓':'—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
function linkModal(name,inv){const url=`${location.origin}/invitacion?token=${inv}`;openModal(`<div class="row"><h2>Enlace de acceso para ${esc(name)}</h2>${X}</div>
 <p class="small">Envía este enlace a ${esc(name)}. Con él elige su propia contraseña. Es válido 14 días y solo funciona una vez.</p>
 <label class="field" for="invUrl"><span>Enlace</span><input type="text" id="invUrl" value="${esc(url)}" readonly></label>
 <div class="row" style="justify-content:flex-end"><a class="btn" href="https://wa.me/?text=${encodeURIComponent('Tu acceso a la app de Platinum: '+url)}" target="_blank" rel="noopener">${I.wa} Enviar por WhatsApp</a><button class="btn primary" data-action="copy-link">Copiar</button></div>`)}"""+s[j:]
i=s.index("  case 'do-invite':");j=s.index("\n",s.index("  case 'del-user':",i))
s=s[:i]+"""  case 'do-invite':{const n=$('#ivN').value.trim(),em=$('#ivE').value.trim();if(!n||!em){toast('Escribe el nombre y el correo');return}
   api('/api/accounts',{method:'POST',body:{name:n,email:em,role:$('#ivR').value}}).then(j=>{loadAccounts();linkModal(n,j.invite)}).catch(e=>toast(e.status===409?'Ya existe una cuenta con ese correo':'No se pudo crear la invitación'));break}
  case 'reset-link':{const u=ACCOUNTS.find(x=>x.id===id);api(`/api/accounts/${id}/reset`,{method:'POST'}).then(j=>{loadAccounts();linkModal(u.name,j.invite)}).catch(()=>toast('No se pudo crear el enlace'));break}
  case 'copy-link':{const i2=$('#invUrl');i2.select();(navigator.clipboard?navigator.clipboard.writeText(i2.value):Promise.reject()).then(()=>toast('Enlace copiado')).catch(()=>{document.execCommand('copy');toast('Enlace copiado')});break}
  case 'del-user':{if(!b.dataset.ok){b.dataset.ok='1';b.textContent='¿Seguro?';return}api(`/api/accounts/${id}`,{method:'DELETE'}).then(()=>{toast('Acceso quitado');loadAccounts()}).catch(()=>toast('No se pudo quitar'));break}"""+s[j:]
rep(" if(a==='role'){S.users.find(u=>u.id===id).role=el.value;save();toast('Rol actualizado')}"," if(a==='role'){api(`/api/accounts/${id}`,{method:'PATCH',body:{role:el.value}}).then(()=>{toast('Rol actualizado');loadAccounts()}).catch(()=>toast('No se pudo cambiar el rol'))}")
rep("""<select id="ivR">${ROLES.slice(1).map(r=>`<option>${r}</option>`).join('')}</select>""","""<select id="ivR">${ROLES.filter(r=>r!=='Propietario'||(ME&&ME.role==='Propietario')).map(r=>`<option ${r==='Recepción'?'selected':''}>${r}</option>`).join('')}</select>""")

# site publishing is just saving now
rep("function publishSite(){try{localStorage.setItem('pk-site-ov',JSON.stringify(ov()))}catch(e){}save()}","function publishSite(){save();setTimeout(()=>{const f=document.querySelector('iframe.site-preview,#sitePrev');if(f)try{f.contentWindow.location.reload()}catch(e){}},900)}")
rep("const ov=()=>{if(!S.siteOv)S.siteOv={es:{},en:{},he:{},cfg:{}};return S.siteOv};","const ov=()=>{if(!S.siteOv)S.siteOv={es:{},en:{},he:{},cfg:{}};for(const l of ['es','en','he','cfg'])if(!S.siteOv[l])S.siteOv[l]={};return S.siteOv};")

# boot
rep("document.documentElement.lang='es';\nloadMenu();\nrender();\n","document.documentElement.lang='es';\nboot();\n")
open(p,'w').write(s);print('ok')
