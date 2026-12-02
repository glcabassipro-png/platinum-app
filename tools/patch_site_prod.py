import sys
p=sys.argv[1];s=open(p).read()
def rep(a,b,n=1):
    global s
    c=s.count(a); assert c==n,(c,a[:90]); s=s.replace(a,b)
rep('<div class="demo" id="demoBar"></div>\n','')
rep("$('#demoBar').textContent=L.demo;","")
# done texts (WhatsApp confirmation comes later)
import re
s=re.sub(r"doneText:'[^']*'","DONE_PLACEHOLDER",s)
done={'es':"doneText:'Te esperamos. Si necesitas cambiar o cancelar tu reservación, escríbenos por WhatsApp.'",
      'en':"doneText:'We look forward to seeing you. To change or cancel your reservation, message us on WhatsApp.'",
      'he':"doneText:'מחכים לכם. לשינוי או ביטול ההזמנה, כתבו לנו בוואטסאפ.'"}
for l in ['es','en','he']:
    s=s.replace("DONE_PLACEHOLDER",done[l],1)
assert "DONE_PLACEHOLDER" not in s
rep("""errPhone:'Escribe un número de WhatsApp válido.',""","""errPhone:'Escribe un número de WhatsApp válido.',errFull:'Ese horario se acaba de llenar. Elige otro, por favor.',errNet:'No pudimos enviar tu reservación. Revisa tu conexión e inténtalo de nuevo, o escríbenos por WhatsApp.',sending:'Enviando…',tableLbl:'Mesa',""")
rep("""errPhone:'Please enter a valid WhatsApp number.',""","""errPhone:'Please enter a valid WhatsApp number.',errFull:'That time was just booked. Please choose another one.',errNet:'We could not send your reservation. Check your connection and try again, or message us on WhatsApp.',sending:'Sending…',tableLbl:'Table',""")
rep("""errPhone:'נא לכתוב מספר וואטסאפ תקין.',""","""errPhone:'נא לכתוב מספר וואטסאפ תקין.',errFull:'השעה הזו נתפסה הרגע. נא לבחור שעה אחרת.',errNet:'לא הצלחנו לשלוח את ההזמנה. בדקו את החיבור ונסו שוב, או כתבו לנו בוואטסאפ.',sending:'שולח…',tableLbl:'שולחן',""")
# data from server
rep("""try{const ov=JSON.parse(localStorage.getItem('pk-site-ov')||'null');if(ov){""","""function applyOv(ov){if(ov){""")
i=s.index("function applyOv(ov){if(ov){");j=s.index("}catch(e){}\n",i)
s=s[:j]+"}\n"+s[j+len("}catch(e){}\n"):]
rep("""try{APP=JSON.parse(localStorage.getItem('platinum-demo-es-v6')||'null')}catch(e){}
if(APP&&Array.isArray(APP.tables)){const at=APP.tables.filter(x=>x.active).map(x=>({id:x.label,z:x.zone==='Terraza'?'out':'in',min:x.min,max:x.seats,slots:x.slots||[]}));if(at.length)TABLES=at}
""","""let TAKEN={},LIVE=false;
async function loadLive(){
 try{const r=await fetch('/api/public/site',{cache:'no-store'});if(!r.ok)throw 0;const d=await r.json();
  if(d.siteOv)applyOv(d.siteOv);
  if(Array.isArray(d.tables)&&d.tables.length)TABLES=d.tables.map(x=>({tid:x.id,id:x.label,z:x.zone==='Terraza'?'out':'in',min:x.min,max:x.seats,slots:x.slots||[]}));
  TAKEN=d.taken||{};LIVE=true;
  if(Array.isArray(d.menu)&&d.menu[0]&&d.menu[0].cats)MENU=d.menu;
 }catch(e){}
}
""")
rep("""  const free=tabs.filter(tb=>(tb.slots||[]).includes(s)&&hash(key+tb.id)>.3+(m>=19*60&&m<=21*60?.2:0)).length; // demo occupancy""",
    """  const taken=(TAKEN[isoOf(d)]||{})[s]||[];
  const free=tabs.filter(tb=>(tb.slots||[]).includes(s)&&!taken.includes(tb.tid)).length;""")
rep("function dayDate(i){","const isoOf=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');\nfunction dayDate(i){")
rep("""<div class="bubble">${esc(L.msg(B.name.split(' ')[0],sizeLabel(B.size),dayFmt(B.day,true),fmt(B.time)))}</div><p class="muted" style="font-size:.8rem">${L.doneDemo}</p>
  <button class="btn" data-act="again">${L.again}</button>""","""<a class="btn wa" href="${waLink(t().waMsg)}" target="_blank" rel="noopener">${WA_ICON} ${t().waBtn}</a>""")
rep(""" B.err='';B.done=true;B.step=4;render();window.scrollTo(0,0);
}""",""" B.err='';const btn=document.querySelector('#bf button[type="submit"],#bf .btn.gold');if(btn){btn.disabled=true;btn.textContent=L.sending}
 fetch('/api/public/booking',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:B.name,phone:B.phone,email:B.email,notes:B.notes,covers:B.size[1],zone:B.zone,date:isoOf(B.day),time:fmt(B.time),lang})})
  .then(async r=>{
   if(r.ok){B.done=true;B.step=4;render();window.scrollTo(0,0);loadLive();return}
   if(r.status===409){await loadLive();B.time=null;B.step=2;B.err=L.errFull;render();window.scrollTo(0,0);return}
   throw 0})
  .catch(()=>{B.err=L.errNet;render()});
}""")
rep("""if(APP&&Array.isArray(APP.menu)&&APP.menu[0]&&APP.menu[0].cats){MENU=APP.menu}else fetch('menu.json')""","""loadLive().then(()=>{render();if(!MENU)fetch('menu.json')""")
rep("""MENU_ERR=true;if(route()==='menu')render()});
render();""","""MENU_ERR=true;if(route()==='menu')render()})});
setInterval(()=>{if(route()==='reservar'&&!B.done)loadLive().then(()=>{if(!$('#bf'))render()})},60000);
render();""")
open(p,'w').write(s);print('ok')
