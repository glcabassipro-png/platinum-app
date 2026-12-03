/* Sala en vivo: vista 3D animada del restaurante, conectada a los datos reales de la app.
   La app llama mount(host, api) una vez y update() cuando cambian los datos.
   api: tables(), state(t), wait(), sel(), fit(id), click(id), waitClick(), now()
   Coordenadas 3D en metros: adentro x 0-18, z -5.5..5.5 (plano 1000x440); terraza x 18-29, z -5.5..15 (plano 480x760), en ángulo recto a la derecha. */
let A=null,HOST=null,TABLES=[],TB={},WAIT=[],SIG='';
const DOOR_Z=2.0,HUB={x:18.9,z:DOOR_Z},ENTRY={x:17,z:8.6},LANE_IN=0,LANE_T=24.6,SIDEWALK=6.9,TURNO=75;
let seed=20261202;const rnd=()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const pick=a=>a[Math.floor(rnd()*a.length)];
const COL={free:'#4CC27E',res:'#6E9BF0',occ:'#F07A6E',late:'#E9A23B',off:'#5E6573'};
const PPL='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="7" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg>';
const BABY='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="7"/><path d="M6 10a6.5 6.5 0 0 1 12 0"/><circle cx="12" cy="16" r="1.3" fill="currentColor"/></svg>';
const KID='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="6" r="3"/><path d="M8 21v-6l-2-3 4-2h4l4 2-2 3v6"/></svg>';
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const q=s=>HOST.querySelector(s);
/* mesas de la app -> mesas 3D (posición, tamaño y sillas según número de personas y orientación) */
function toTable(t){const out=t.zone==='Terraza';
 const cx=out?18+t.x*11/480:t.x*.018,cz=out?-5.5+t.y*20.5/760:t.y*.025-5.5;
 const sz=t.size||[90,58],vert=out?sz[1]*20.5/760>sz[0]*11/480:sz[1]*.025>sz[0]*.018,n=t.seats||4;
 let lg=n<=4?1.2:n<=6?(t.bench?2.4:1.65):n<=8?2.2:(vert?3.4:4),sh=n>=9?1.1:n>=7?.9:.87;
 let sides;
 if(t.bench)sides={n:['c',Math.ceil(n/2)],s:['b',Math.floor(n/2)]};
 else{const ends=(vert&&n<=6)||n<=4?0:1,per=Math.ceil((n-2*ends)/2);
  sides=vert?{w:['c',per],e:['c',per],...(ends?{n:['c',1],s:['c',1]}:{})}:{n:['c',per],s:['c',per],...(ends?{w:['c',1],e:['c',1]}:{})}}
 return{id:t.id,label:t.label,zone:out?'out':'in',cx,cz,w:vert?sh:lg,d:vert?lg:sh,sides,walkin:t.walkin,min:t.min,max:n,off:vert&&!out?.38:undefined,active:t.active}}
const pinEls={};
function pinHTML(t,st){const r=st.r,c=COL[st.s]||COL.free;let x='';
 const on=r&&(st.s==='occ'||st.s==='res'||st.s==='late');
 if(on)x+=`<span class="p">${PPL}${r.adults+r.kids+r.babies}</span>`;
 if(st.s==='occ')x+=`<span class="t ${r.mins>TURNO?'over':''}">${r.mins}′</span>`;
 else if(st.s==='res')x+=`<span class="t">${esc(r.time)}</span>`;
 else if(st.s==='late')x+=`<span class="t" style="color:var(--warn)">+${r.mins}′</span>`;
 const kd=on?r.kids:0,bb=on?r.babies:0;
 if(kd||bb)x+=`<span class="kb">${kd?`<span class="k" title="${kd} ${kd>1?'niños':'niño'}">${KID}</span>`:''}${bb?`<span class="b" title="${bb} ${bb>1?'bebés':'bebé'}">${BABY}</span>`:''}</span>`;
 return{html:`<div class="c" style="--c:${c}"><span class="n">${esc(t.label)}${kd?'<i class="dk"></i>':''}${bb?'<i class="db"></i>':''}</span>${x?`<span class="x">${x}</span>`:''}</div>`,s:st.s}}
let SEL=null;
function updatePinsContent(){
 if(pinEls.WAIT){const n=WAIT.length,h=`<div class="c wl${n?'':' wl0'}"><span class="n">${n}</span><span class="x">${n?'en espera':'sin espera'}</span></div>`,P=pinEls.WAIT;if(P.key!==h){P.e.innerHTML=h;P.key=h}}
 TABLES.forEach(t=>{const st=STATE[t.id]||{s:'free'},p=pinHTML(t,st),P=pinEls[t.id];if(!P)return;if(p.html!==P.key){P.e.innerHTML=p.html;P.key=p.html;P.fw=30+P.e.textContent.length*7.5+(p.html.match(/<svg/g)||[]).length*13}
  const fit=A.fit?A.fit(t.id):null;
  P.e.className=`pin s-${p.s}${SEL===t.id?' sel':''}${P.small?' small':''}${fit===false?' nofit':''}`;P.e.setAttribute('aria-label',`Mesa ${t.label}`)})}
let STATE={};
const CSS=`.sv3{position:relative;overflow:hidden;background:radial-gradient(ellipse at 50% 45%,#1d2330 0%,#0F1116 72%);--free:#4CC27E;--res:#6E9BF0;--occ:#F07A6E;--warn:#E9A23B;--kid:#F2C14E;--ink:#E8EAEE;--muted:#9AA1AE;--f-ui:inherit;color:#E8EAEE;width:100%;height:100%}
.sv3{position:relative;min-height:0;overflow:hidden;background:radial-gradient(ellipse at 50% 45%,#1d2330 0%,#0F1116 72%)}
.sv3 canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none}
.sv3 .svpins{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.sv3 .pin{position:absolute;left:0;top:0;will-change:transform;pointer-events:auto;cursor:pointer}
.sv3 .pin .c{transform:translate(-50%,-100%);display:flex;align-items:center;gap:4px;padding:2px 7px 2px 2px;border-radius:999px;background:#12151Bee;border:1.5px solid var(--c);box-shadow:0 4px 12px #0009;white-space:nowrap;font-weight:700;font-size:12px}
.sv3 .pin .n{display:grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--c);color:#0F1116;font:800 12.5px/1 var(--f-ui)}
.sv3 .pin .x{display:inline-flex;gap:5px;align-items:center}
.sv3 .pin .t{font-variant-numeric:tabular-nums}
.sv3 .pin .t.over{color:var(--warn)}
.sv3 .pin .k{display:inline-flex;align-items:center;gap:2px;color:var(--kid)}
.sv3 .pin .k svg,.sv3 .pin .b svg,.sv3 .pin .p svg{width:12px;height:12px}
.sv3 .pin .p{display:inline-flex;align-items:center;gap:1px;color:var(--ink);font-weight:800}.pin .p svg{opacity:.75}
.sv3 .pin .b{display:inline-flex;align-items:center;gap:2px;color:#F59AC6}
.sv3 .pin .x>span+span{padding-left:4px;border-left:1px solid #ffffff22}
.sv3 .pin .kb{display:inline-flex;gap:3px}.pin .kb svg{width:13px;height:13px}
.sv3 .pin .n{position:relative}.pin .n i{display:none;position:absolute;top:-3px;width:8px;height:8px;border-radius:50%;border:1.5px solid #12151B}.pin .n .dk{right:-3px;background:var(--kid)}.pin .n .db{left:-3px;background:#F59AC6}
.sv3 .pin.small .n i{display:block}.pin.small .kb{display:none}.pin.small .x{flex-direction:column;align-items:center;line-height:1.15}.pin.small .p{font-size:10.5px}.pin.small .p:after{content:'p';font-weight:700;opacity:.7;margin-left:1px}
.sv3 .pin.s-free .c,.sv3 .pin.s-off .c{padding-right:3px}
.sv3 .pin.s-free .x,.sv3 .pin.s-off .x{display:none}
.sv3 .pin.s-off .c{opacity:.6;border-style:dashed}
.sv3 .pin.s-off .n{background:transparent;color:var(--muted);text-decoration:line-through}
.sv3 .pin.s-late .c{animation:beat 1.4s ease-in-out infinite}
@keyframes beat{50%{box-shadow:0 0 0 5px #E9A23B44,0 4px 12px #0009}}
.sv3 .pin.small .c{flex-direction:column;gap:0;padding:2px 2px 3px;border-radius:12px}.pin.small .x{gap:0}.pin.small .p svg{display:none}.pin.small .x>span+span{border:0;padding:0}.pin.small .t{font-size:10px;line-height:1.15}
.sv3 .pin.small .c.kd .n{box-shadow:0 0 0 2px var(--kid)}.pin.small.s-free .c,.sv3 .pin.small.s-dirty .c,.sv3 .pin.small.s-off .c{padding:2px}
.sv3 .pin .c.wl{--c:#fff;background:#fff;color:#0F1116;border-color:#fff}.sv3 .pin .c.wl .n{background:#0F1116;color:#fff}
.sv3 .pin .c.wl0{--c:#9AA0AA;background:#1A1D23d9;color:#AEB3BC;border-color:#6B717C;box-shadow:none;font-weight:600}.sv3 .pin .c.wl0 .n{background:#3A3F48;color:#C9CDD3}
.sv3 .pin.sel .c{outline:2px solid var(--ink);outline-offset:2px}
.sv3 .zonetag{position:absolute;left:0;top:0;pointer-events:none;font:700 11px/1 var(--f-ui);letter-spacing:.14em;text-transform:uppercase;color:#E8EAEE99;transform:translate(-50%,-50%);white-space:nowrap}
.sv3 .svhint{position:absolute;left:50%;transform:translateX(-50%);top:10px;white-space:nowrap;font-size:12px;font-weight:600;color:var(--muted);background:#12151Bdd;border-radius:9px;padding:6px 10px;transition:opacity .5s}
.sv3 .svhint.off{opacity:0;pointer-events:none}
.sv3 .svleg{position:absolute;left:max(12px,env(safe-area-inset-left,0px));bottom:10px;display:flex;gap:10px;font-size:11.5px;font-weight:700;color:var(--muted);background:#12151Bcc;border-radius:9px;padding:5px 10px}
.sv3 .svleg .lk{display:inline-flex;align-items:center;gap:3px}.sv3 .svleg .lk svg{width:12px;height:12px}
.sv3 .svleg i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:4px;vertical-align:-1px}
.sv3 .svstate{position:absolute;inset:0;display:grid;place-items:center;text-align:center;color:var(--muted);font-weight:600;padding:24px}
.sv3 .svstate[hidden]{display:none}
.sv3 .pin.nofit{opacity:.35}
.sv3 .svbar{position:absolute;top:8px;right:8px;display:flex;gap:6px;z-index:3}
.sv3 .svseg{display:flex;background:#12151Bdd;border-radius:10px;padding:3px;gap:2px}
.sv3 .svseg button,.sv3 .svfs{border:0;background:transparent;color:#C9CDD6;font:700 12.5px/1 inherit;padding:8px 10px;border-radius:8px;cursor:pointer;min-height:32px}
.sv3 .svseg button[aria-pressed=true]{background:#2A2F3A;color:#fff}
.sv3 .svfs{background:#12151Bdd;display:grid;place-items:center;padding:0 9px}
.sv3 .svfs svg{width:16px;height:16px}
.sv3 .svleg .lk{display:inline-flex;align-items:center;gap:3px}
@media (max-width:640px){.sv3 .svleg{display:none}}`;
const World=(()=>{
let THREE,Orbit,R,scene,cam,ctl,raf,W=0,H=0;const P2=Math.PI/2;
const tables={},parties={},walkers=[];let focusRing,tween=null,zone='all',pulse=0;
const VIEWS={all:{x:14.4,z:3.5,w:30,d:23.2},in:{x:9,z:.2,w:19.2,d:13.4},out:{x:23.6,z:4.75,w:21.1,d:11.6,az:Math.PI/2}};

async function load(){
 try{const c=document.createElement('canvas');if(!(c.getContext('webgl2')||c.getContext('webgl')))throw new Error('webgl');
  const CDN='https://cdn.jsdelivr.net/npm/three@0.186.1/';
  const[a,b]=await Promise.all([import(CDN+'+esm'),import(CDN+'examples/jsm/controls/OrbitControls.js/+esm')]);
  THREE=a;Orbit=b.OrbitControls;init();q('.svstate').hidden=true;raf=requestAnimationFrame(loop)}
 catch(e){console.warn(e);q('.svstate').textContent='La vista 3D no pudo cargarse en este dispositivo. Revisa la conexión e intenta de nuevo.'}
}
const M=(c,o={})=>new THREE.MeshStandardMaterial({color:c,roughness:.75,...o});
function box(w,h,d,mat,x,y,z,sh=true){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);m.castShadow=sh;m.receiveShadow=true;scene.add(m);return m}
function tex(w,h,draw,rep){const cv=document.createElement('canvas');cv.width=w;cv.height=h;draw(cv.getContext('2d'),w,h);const t=new THREE.CanvasTexture(cv);t.colorSpace=THREE.SRGBColorSpace;if(rep){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(rep[0],rep[1])}t.anisotropy=8;return t}

function init(){
 _v=new THREE.Vector3();_w=new THREE.Vector3();
 R=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});
 R.setPixelRatio(Math.min(devicePixelRatio||1,2));R.shadowMap.enabled=true;R.shadowMap.type=THREE.PCFSoftShadowMap;R.toneMapping=THREE.ACESFilmicToneMapping;R.toneMappingExposure=1.05;R.setClearColor(0,0);
 R.domElement.setAttribute('role','img');R.domElement.setAttribute('aria-label','Maqueta 3D del restaurante: adentro y terraza, con las mesas, los clientes sentados y su estado');
 HOST.prepend(R.domElement);
 scene=new THREE.Scene();cam=new THREE.PerspectiveCamera(30,1,.5,300);
 ctl=new Orbit(cam,R.domElement);ctl.enableDamping=true;ctl.dampingFactor=.1;ctl.screenSpacePanning=false;ctl.minDistance=7;ctl.maxDistance=80;ctl.maxPolarAngle=1.2;ctl.minPolarAngle=.25;
 ctl.mouseButtons={LEFT:THREE.MOUSE.PAN,MIDDLE:THREE.MOUSE.DOLLY,RIGHT:THREE.MOUSE.ROTATE};ctl.touches={ONE:THREE.TOUCH.PAN,TWO:THREE.TOUCH.DOLLY_ROTATE};
 ctl.addEventListener('start',()=>{tween=null;q('.svhint').classList.add('off')});setTimeout(()=>q('.svhint').classList.add('off'),6000);
 lights();build();sync(true);
 new ResizeObserver(resize).observe(HOST);resize();setView('all',0);
 // toque = abrir la ficha de la mesa
 let down=null;R.domElement.addEventListener('pointerdown',e=>down={x:e.clientX,y:e.clientY});
 R.domElement.addEventListener('pointerup',e=>{if(!down||Math.hypot(e.clientX-down.x,e.clientY-down.y)>6)return;const rc=R.domElement.getBoundingClientRect();
  const v=new THREE.Vector2((e.clientX-rc.left)/rc.width*2-1,-(e.clientY-rc.top)/rc.height*2+1),ray=new THREE.Raycaster();ray.setFromCamera(v,cam);
  const hit=ray.intersectObjects(PICK,false)[0];if(hit)A.click(hit.object.userData.t)});
}
let PICK=[];
function lights(){
 scene.add(new THREE.HemisphereLight('#c9d4ff','#2a2018',.55));
 const moon=new THREE.DirectionalLight('#ffe6c4',1.5);moon.position.set(8,30,24);moon.target.position.set(14.5,0,4.5);scene.add(moon,moon.target);
 moon.castShadow=true;moon.shadow.mapSize.set(2048,2048);Object.assign(moon.shadow.camera,{left:-18,right:18,top:14,bottom:-14,near:1,far:90});moon.shadow.bias=-.0005;moon.shadow.normalBias=.03;
 // luz cálida de las lámparas colgantes y de las guirnaldas
 [[3.5,0],[9,0],[14.5,0]].forEach(([x,z])=>{const l=new THREE.PointLight('#ffb35c',9,9,1.6);l.position.set(x,2.3,z);scene.add(l)});
 [[23.5,-1.5],[23.5,4.8],[23.5,11]].forEach(([x,z])=>{const l=new THREE.PointLight('#ffc47a',12,13,1.5);l.position.set(x,3,z);scene.add(l)});
}
function build(){
 const sage=M('#8E9A86',{roughness:.95}),sageD=M('#7C8875',{roughness:.95}),white=M('#EEEBE3',{roughness:.6}),wood=M('#9A6B43',{roughness:.6}),woodD=M('#6E4A2C',{roughness:.6}),
  marble=M('#EFEDE8',{roughness:.25}),sofa=M('#5D6066',{roughness:.9}),cushion=M('#ECE3CC',{roughness:.9}),steel=M('#B8BEC4',{roughness:.3,metalness:.6}),black=M('#1d1f23'),glass=new THREE.MeshStandardMaterial({color:'#cfe8f0',transparent:true,opacity:.18,roughness:.05,depthWrite:false});
 // zócalo de la maqueta en L
 box(18.6,1,14.5,M('#1A1E27',{roughness:.9}),8.7,-.52,1.05,false).receiveShadow=true;box(11.6,1,21.9,M('#1A1E27',{roughness:.9}),23.8,-.52,4.75,false).receiveShadow=true;
 // piso de mosaico (adentro, horizontal) y piedra (terraza, vertical a la derecha)
 const tile=tex(128,128,(c,w)=>{c.fillStyle='#E7E6E1';c.fillRect(0,0,w,w);c.fillStyle='#8B9097';const s=w/2;for(const[ox,oy]of[[0,0],[s,0],[0,s],[s,s]]){c.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4,r=i%2?s*.18:s*.42;c.lineTo(ox+s/2+Math.cos(a)*r,oy+s/2+Math.sin(a)*r)}c.fill()}c.strokeStyle='#cfcfca';c.lineWidth=2;c.strokeRect(0,0,s,s);c.strokeRect(s,s,s,s)},[18,11]);
 const fl=new THREE.Mesh(new THREE.PlaneGeometry(18,11),new THREE.MeshStandardMaterial({map:tile,roughness:.55}));fl.rotation.x=-P2;fl.position.set(9,.001,0);fl.receiveShadow=true;scene.add(fl);
 const stone=tex(256,256,(c,w)=>{c.fillStyle='#B9AC96';c.fillRect(0,0,w,w);for(let i=0;i<4;i++)for(let j=0;j<4;j++){c.fillStyle=['#C7BBA5','#BFB29B','#CFC3AE','#B5A88F'][(i*3+j)%4];c.fillRect(i*64+2,j*64+2,60,60)}},[5.5,10]);
 const tf=new THREE.Mesh(new THREE.PlaneGeometry(11,20.5),new THREE.MeshStandardMaterial({map:stone,roughness:.9}));tf.rotation.x=-P2;tf.position.set(23.5,.001,4.75);tf.receiveShadow=true;scene.add(tf);
 // banqueta delante del restaurante (zona de espera junto a la entrada de la terraza)
 box(18.4,.06,2,M('#5C6068'),9,.03,SIDEWALK,false);
 // paredes de adentro: fondo (espejos en arco), izquierda (cocina), frente bajo detrás del sillón
 box(18,2.9,.2,sage,9,1.45,-5.6);
 const wains=tex(256,64,(c,w,h)=>{c.fillStyle='#EEEBE3';c.fillRect(0,0,w,h);c.strokeStyle='#d5d1c6';c.lineWidth=3;for(let x=8;x<w;x+=16){c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke()}},[18,1]);
 const wp=new THREE.Mesh(new THREE.PlaneGeometry(18,1.05),new THREE.MeshStandardMaterial({map:wains,roughness:.6}));wp.position.set(9,.55,-5.495);scene.add(wp);
 [5.25,8.15,11.05,13.95].forEach(x=>arch(x,-5.49,wood));
 box(.2,2.9,11,sage,-.1,1.45,0);box(18,.35,.12,sageD,9,.175,5.56);
 box(.15,2.9,.15,woodD,18,1.45,-5.5);box(.15,2.9,.15,woodD,18,1.45,5.5);
 // fachada de vidrio con puerta de madera hacia la terraza
 [[-2,7],[4,3]].forEach(([z,l])=>{const g=new THREE.Mesh(new THREE.BoxGeometry(.05,2.7,l),glass);g.position.set(18,1.35,z);scene.add(g)});
 box(.1,.12,11,woodD,18,2.78,0,false);
 const door=box(.08,2.2,1,wood,18.4,1.1,DOOR_Z-.75);door.rotation.y=-.9;
 // sillón gris a lo largo del frente
 box(13.6,.45,.62,sofa,10.9,.225,4.77);box(13.6,.6,.18,sofa,10.9,.75,5.16);
 for(let x=4.4;x<17.6;x+=.62)box(.04,.52,.02,M('#4f5257'),x,.75,5.06,false);
 // escalera abajo a la izquierda
 for(let i=0;i<10;i++)box(.3,.08,1.5,woodD,3.4-i*.3,.18+i*.26,4.6);
 box(3.2,.05,.05,black,1.9,2.2,3.82,false);[.5,1.9,3.3].forEach(x=>box(.04,.95,.04,black,x,1.4+(3.3-x)*.55,3.82,false));
 // cocina a lo largo de la pared izquierda: barra de pase iluminada y el chef
 box(.45,1.05,5.6,wood,1.35,.525,-.2);box(.5,.05,5.65,steel,1.35,1.07,-.2);
 const pass=new THREE.Mesh(new THREE.PlaneGeometry(5.6,1),new THREE.MeshStandardMaterial({color:'#2b2b2b',emissive:'#ffcf8a',emissiveIntensity:.55}));pass.position.set(.01,1.75,-.2);pass.rotation.y=P2;scene.add(pass);
 [-2,-.6,.8,2.2].forEach(z=>{const b=new THREE.Mesh(new THREE.SphereGeometry(.12,16,10),M('#fff8e8'));b.position.set(1.35,1.22,z);scene.add(b)});
 const chef=human({role:'chef',skin:'#c58c6a',hair:'short',hairC:'#2a1c14',shirt:'#F4F2EC'});chef.root.position.set(.7,0,-.3);chef.root.rotation.y=P2;scene.add(chef.root);CHEF=chef;
 // lavabo arriba a la izquierda
 box(1.26,2.2,1.36,M('#B9BEB2'),.68,1.1,-4.8);box(.05,1.9,.6,wood,1.33,.95,-4.7);
 // bodega junto a la puerta + plantas
 box(1.2,1.7,.45,woodD,17.2,.85,-5.27);for(let i=0;i<10;i++){const b=new THREE.Mesh(new THREE.CylinderGeometry(.04,.04,.28,8),M(['#2f4a2a','#5a1626','#d8c890'][i%3],{roughness:.3}));b.position.set(16.75+Math.floor(i/2)*.23,1.05+(i%2)*.4,-5.0);scene.add(b)}
 plant(17.4,-2.4,.8);
 // lámparas colgantes (bombilla globo)
 [[3,0],[6,0],[9,0],[12,0],[15,0],[3.8,-4.2],[9.6,-4.2],[15.4,-4.2],[6.05,3.7],[10.4,3.7],[15.4,3.7]].forEach(([x,z])=>{box(.012,.9,.012,black,x,2.45,z,false);const b=new THREE.Mesh(new THREE.SphereGeometry(.13,16,12),new THREE.MeshStandardMaterial({color:'#fff1d0',emissive:'#ffb54d',emissiveIntensity:2.2,transparent:true,opacity:.95}));b.position.set(x,1.95,z);scene.add(b)});
 // terraza: jardineras (con entrada desde la banqueta abajo a la izquierda), palmeras, postes y guirnaldas
 const soil=M('#5b4a3a');box(11,.5,.45,soil,23.5,.25,-5.3);box(.45,.5,20.5,soil,28.78,.25,4.75);box(11,.5,.45,soil,23.5,.25,14.78);box(.45,.5,7.4,soil,18.22,.25,11.3);
 for(let x=18.4;x<29;x+=.7)leafBall(x,.6,-5.3,.36);for(let z=-5.1;z<14.9;z+=.7)leafBall(28.78,.6,z,.36);for(let x=18.4;x<28.6;x+=.7)leafBall(x,.6,14.78,.36);for(let z=7.9;z<14.7;z+=.7)leafBall(18.22,.6,z,.36);
 palm(28.3,-4.9);palm(28.3,14.4);palm(18.7,14.4);palm(18.8,-4.9);
 const poles=[[18.3,-5.15],[28.6,-5.15],[28.6,14.6],[18.3,14.6]];poles.forEach(([x,z])=>box(.08,3.6,.08,black,x,1.8,z));
 const bulbM=new THREE.MeshStandardMaterial({color:'#fff0c8',emissive:'#ffbf5e',emissiveIntensity:2.6});
 [[poles[0],poles[3]],[poles[1],poles[2]],[[18.3,-1.5],[28.6,-1.5]],[[18.3,4.5],[28.6,4.5]],[[18.3,10.5],[28.6,10.5]]].forEach(([a,b])=>{const n=Math.round(Math.hypot(b[0]-a[0],b[1]-a[1])*2),pts=[];for(let i=0;i<=n;i++){const t=i/n;pts.push(new THREE.Vector3(a[0]+(b[0]-a[0])*t,3.5-Math.sin(Math.PI*t)*.9,a[1]+(b[1]-a[1])*t))}
  scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:'#5a5040'})));
  pts.forEach((p,i)=>{if(i%2)return;const b=new THREE.Mesh(new THREE.SphereGeometry(.07,8,6),bulbM);b.position.copy(p).y-=.1;scene.add(b)})});
 // zona de espera en la banqueta, junto a la entrada de la terraza
 const wz=new THREE.Mesh(new THREE.PlaneGeometry(8.2,1.4),new THREE.MeshBasicMaterial({color:'#E9A23B',transparent:true,opacity:.22,depthWrite:false}));wz.rotation.x=-P2;wz.position.set(13.5,.065,SIDEWALK);scene.add(wz);
 box(.1,1.2,.1,black,8.9,0,7.7);const sign=new THREE.Mesh(new THREE.PlaneGeometry(1.3,.5),new THREE.MeshBasicMaterial({map:tex(256,100,(c,w,h)=>{c.fillStyle='#1d1f23';c.fillRect(0,0,w,h);c.fillStyle='#E9A23B';c.font='bold 38px Manrope, sans-serif';c.textAlign='center';c.textBaseline='middle';c.fillText('ESPERA',w/2,h/2+2)})}));sign.position.set(8.9,1.45,7.75);scene.add(sign);
 box(3,.42,.45,woodD,12.6,0,7.7);
 // mesas y sillas
 TMAT={marble,wood,cushion};
 // anillo de selección
 focusRing=new THREE.Mesh(new THREE.RingGeometry(1,1.12,48).rotateX(-P2),new THREE.MeshBasicMaterial({color:'#ffffff',transparent:true,opacity:0,depthWrite:false}));focusRing.position.y=.03;scene.add(focusRing);
}
let CHEF,TMAT;
function arch(x,z,frame){const s=(w,h)=>{const p=new THREE.Shape();p.moveTo(-w/2,0);p.lineTo(-w/2,h-w/2);p.absarc(0,h-w/2,w/2,Math.PI,0,true);p.lineTo(w/2,0);p.lineTo(-w/2,0);return p};
 const o=s(1.15,1.55),i=s(.95,1.42);o.holes.push(i);const f=new THREE.Mesh(new THREE.ExtrudeGeometry(o,{depth:.06,bevelEnabled:false}),frame);f.position.set(x,1.2,z);scene.add(f);
 const m=new THREE.Mesh(new THREE.ShapeGeometry(s(.95,1.42)),new THREE.MeshStandardMaterial({color:'#9fb0aa',roughness:.08,metalness:.5,emissive:'#2c3633'}));m.position.set(x,1.2,z+.02);scene.add(m);
 const lamp=new THREE.Mesh(new THREE.SphereGeometry(.08,12,8),new THREE.MeshStandardMaterial({color:'#fff',emissive:'#ffb54d',emissiveIntensity:2}));lamp.position.set(x+.75,2.2,z+.25);scene.add(lamp)}
function plant(x,z,s){const pot=new THREE.Mesh(new THREE.CylinderGeometry(.3*s,.22*s,.6*s,16),M('#6b4a35'));pot.position.set(x,.3*s,z);pot.castShadow=true;scene.add(pot);
 for(let i=0;i<5;i++)leafBall(x+Math.cos(i*1.3)*.18*s,(.75+i*.18)*s,z+Math.sin(i*1.3)*.18*s,.3*s)}
function leafBall(x,y,z,r){const m=new THREE.Mesh(new THREE.IcosahedronGeometry(r,0),M(['#3f6b3a','#4b7a40','#36603a'][Math.floor(Math.abs(x*7+z*3))%3],{roughness:.9,flatShading:true}));m.position.set(x,y,z);m.castShadow=true;scene.add(m)}
function palm(x,z){const tr=new THREE.Mesh(new THREE.CylinderGeometry(.09,.14,3.2,8),M('#7a5b3e'));tr.position.set(x,1.6,z);tr.castShadow=true;scene.add(tr);
 for(let i=0;i<7;i++){const l=new THREE.Mesh(new THREE.ConeGeometry(.22,1.6,4),M('#3f7a3c',{flatShading:true}));l.position.set(x+Math.cos(i*.9)*.6,3.1,z+Math.sin(i*.9)*.6);l.rotation.set(Math.sin(i*.9)*1.2,0,-Math.cos(i*.9)*1.2);l.castShadow=true;scene.add(l)}}

/* asientos de una mesa: posición, orientación (mirando al centro) y tipo (silla o banca) */
function seatsOf(t){const by={};const hw=t.w/2,hd=t.d/2;
 for(const[side,[kind,n]]of Object.entries(t.sides)){const L=side==='n'||side==='s'?t.w:t.d;by[side]=[];
  for(let i=0;i<n;i++){const u=-L/2+L*(i+.5)/n,off=kind==='b'?.62:(t.off||.42);let x=t.cx,z=t.cz,ry=0;
   if(side==='n'){x+=u;z-=hd+off;ry=0}if(side==='s'){x+=u;z+=hd+off;ry=Math.PI}if(side==='w'){z+=u;x-=hw+off;ry=P2}if(side==='e'){z+=u;x+=hw+off;ry=-P2}
   by[side].push({x,z,ry,kind,t})}}
 const out=[],lists=Object.values(by);for(let i=0;out.length<lists.flat().length;i++)lists.forEach(l=>{if(l[i])out.push(l[i])});return out}
function buildTable(t,m){const g=new THREE.Group();scene.add(g);
 const top=new THREE.Mesh(new THREE.BoxGeometry(t.w,.06,t.d),m.marble);top.position.set(t.cx,.76,t.cz);top.castShadow=top.receiveShadow=true;g.add(top);
 const L=Math.max(t.w,t.d),two=L>1.3,ax=t.w>=t.d;(two?[-1,1]:[0]).forEach(k=>{const b=new THREE.Mesh(new THREE.CylinderGeometry(.05,.05,.72,8),M('#2a2b2e'));const o=k*(L/2-.3);b.position.set(t.cx+(ax?o:0),.37,t.cz+(ax?0:o));b.castShadow=true;g.add(b);const f=new THREE.Mesh(new THREE.CylinderGeometry(.2,.22,.04,16),M('#2a2b2e'));f.position.set(b.position.x,.02,b.position.z);g.add(f)});
 const seats=seatsOf(t);seats.forEach(s=>{if(s.kind!=='c')return;const c=new THREE.Group();c.position.set(s.x,0,s.z);c.rotation.y=s.ry;
  const seat=new THREE.Mesh(new THREE.BoxGeometry(.42,.07,.4),m.cushion);seat.position.y=.46;const back=new THREE.Mesh(new THREE.BoxGeometry(.44,.32,.05),m.wood);back.position.set(0,.7,-.2);
  [[-.17,-.16],[.17,-.16],[-.17,.16],[.17,.16]].forEach(([a,b])=>{const l=new THREE.Mesh(new THREE.BoxGeometry(.04,.44,.04),m.wood);l.position.set(a,.22,b);c.add(l)});
  seat.castShadow=back.castShadow=true;c.add(seat,back);g.add(c);s.chair=c});
 // aro de estado en el piso
 const rw=t.w+1,rd=t.d+1,sh=new THREE.Shape(),r=.45;sh.moveTo(-rw/2+r,-rd/2);sh.lineTo(rw/2-r,-rd/2);sh.quadraticCurveTo(rw/2,-rd/2,rw/2,-rd/2+r);sh.lineTo(rw/2,rd/2-r);sh.quadraticCurveTo(rw/2,rd/2,rw/2-r,rd/2);sh.lineTo(-rw/2+r,rd/2);sh.quadraticCurveTo(-rw/2,rd/2,-rw/2,rd/2-r);sh.lineTo(-rw/2,-rd/2+r);sh.quadraticCurveTo(-rw/2,-rd/2,-rw/2+r,-rd/2);
 const ring=new THREE.Mesh(new THREE.ShapeGeometry(sh,6).rotateX(-P2),new THREE.MeshBasicMaterial({color:COL.free,transparent:true,opacity:.22,depthWrite:false,toneMapped:false}));ring.position.set(t.cx,.012,t.cz);ring.renderOrder=1;g.add(ring);
 const rr=(w,d,q)=>{const a=new THREE.Shape();a.moveTo(-w/2+q,-d/2);a.lineTo(w/2-q,-d/2);a.quadraticCurveTo(w/2,-d/2,w/2,-d/2+q);a.lineTo(w/2,d/2-q);a.quadraticCurveTo(w/2,d/2,w/2-q,d/2);a.lineTo(-w/2+q,d/2);a.quadraticCurveTo(-w/2,d/2,-w/2,d/2-q);a.lineTo(-w/2,-d/2+q);a.quadraticCurveTo(-w/2,-d/2,-w/2+q,-d/2);return a};
 const band=rr(rw+.2,rd+.2,r+.1);band.holes.push(rr(rw,rd,r));
 const edge=new THREE.Mesh(new THREE.ShapeGeometry(band,6).rotateX(-P2),new THREE.MeshBasicMaterial({color:COL.free,transparent:true,opacity:.6,depthWrite:false,toneMapped:false}));edge.position.set(t.cx,.014,t.cz);edge.renderOrder=2;g.add(edge);
 const tint=m.marble.clone();top.material=tint;
 top.userData.t=ring.userData.t=t.id;PICK.push(top,ring);
 const dishes=new THREE.Group();seats.forEach(s=>{const d=new THREE.Mesh(new THREE.CylinderGeometry(.12,.12,.015,16),M('#ffffff',{roughness:.3}));const k=.6;d.position.set(t.cx+(s.x-t.cx)*k*(t.w<1.2&&(s.ry===P2||s.ry===-P2)?.5:.55),.8,t.cz+(s.z-t.cz)*.5);dishes.add(d)});dishes.visible=false;g.add(dishes);
 tables[t.id]={t,g,top,ring,edge,seats,dishes,base:top.material}}

/* personas de maqueta: adulto, niño o bebé */
/* personas de maqueta, en el mismo estilo que los personajes de las maquetas Clinicell:
   cabeza grande con ojos, mejillas y boca, peinados distintos, brazos y piernas articulados.
   Adulto, niño (más bajito, colores vivos) y bebé (con gorrito, en silla para bebé) se distinguen de un vistazo. */
const SKIN=['#f1c9a5','#e2b48e','#d9a47f','#c58c6a','#a8714f','#8a5a3c'],HAIRC=['#2a1c14','#3b2618','#5a3b22','#8a6a3c','#1a1a1a','#b08a58'],
 SHIRT=['#2f3e5c','#f2efe8','#c9b79c','#5b6b47','#7a2e3a','#8fb3d9','#3a3d44','#d9c2a7','#4b5d78','#a35d3c','#6d7f73'],
 DRESS=['#7a2e3a','#2f3e5c','#c97a5a','#5b6b47','#e8dcc6','#8c5a7a','#1f2a3a'],KIDC=['#f2c14e','#e46b5c','#5bb0e0','#7cc47a','#e48fc0','#ff9f43'],BABYC=['#f7c6d9','#bfe0f5','#fff1b8','#c9f0d3'];
let HMAT=null;
function hpart(fn){const L=[];const add=(geo,col,x,y,z,o={})=>{if(o.sc)geo.scale(o.sc[0],o.sc[1],o.sc[2]);if(o.rx)geo.rotateX(o.rx);if(o.ry)geo.rotateY(o.ry);if(o.rz)geo.rotateZ(o.rz);geo.translate(x,y,z);
  if(geo.index)geo=geo.toNonIndexed();const n=geo.attributes.position.count,c=new THREE.Color(col),a=new Float32Array(n*3);for(let i=0;i<n;i++){a[i*3]=c.r;a[i*3+1]=c.g;a[i*3+2]=c.b}geo.setAttribute('color',new THREE.BufferAttribute(a,3));L.push(geo)};
 fn(add);let n=0;L.forEach(g=>n+=g.attributes.position.count);const P=new Float32Array(n*3),N=new Float32Array(n*3),C=new Float32Array(n*3);let o=0;
 L.forEach(g=>{P.set(g.attributes.position.array,o);N.set(g.attributes.normal.array,o);C.set(g.attributes.color.array,o);o+=g.attributes.position.count*3;g.dispose()});
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(P,3));g.setAttribute('normal',new THREE.BufferAttribute(N,3));g.setAttribute('color',new THREE.BufferAttribute(C,3));g.computeBoundingSphere();
 HMAT=HMAT||new THREE.MeshStandardMaterial({vertexColors:true,roughness:.55});const m=new THREE.Mesh(g,HMAT);m.castShadow=true;m.receiveShadow=true;return m}
const SP=(r,a=18,b=14,t0=0,tl=Math.PI)=>new THREE.SphereGeometry(r,a,b,0,Math.PI*2,t0,tl),CP=(r,l,s=12)=>new THREE.CapsuleGeometry(r,l,4,s),BX=(w,h,d)=>new THREE.BoxGeometry(w,h,d),
 CY=(a,b,h,s=16)=>new THREE.CylinderGeometry(a,b,h,s),TO=(R,r,arc=Math.PI*2)=>new THREE.TorusGeometry(R,r,6,14,arc);
function face(add,HR,skin,o={}){
 add(SP(HR,22,16),skin,0,0,0);
 [-1,1].forEach(sx=>{add(SP(HR*.15,10,8),'#1b1d24',sx*HR*.36,HR*.06,HR*.9,{sc:[1,1.3,.6]});add(SP(HR*.05,6,5),'#ffffff',sx*HR*.36+HR*.04,HR*.12,HR*.97);
  add(SP(HR*.16,10,8),'#ec8f86',sx*HR*.56,-HR*.2,HR*.78,{sc:[1,.7,.4]});add(SP(HR*.2,10,8),skin,sx*HR*.98,0,0,{sc:[.5,1,.8]})});
 add(SP(HR*.11,8,6),skin,0,-HR*.05,HR*1.0);
 add(TO(HR*.2,HR*.045,Math.PI),o.baby?'#c46a6a':'#7a3b30',0,-HR*.32,HR*.9,{rz:Math.PI});
}
function hair(add,HR,style,col){
 const cap=(t=.58)=>add(SP(HR*1.06,22,16,0,Math.PI*t),col,0,HR*.02,-HR*.04,{rx:-.32});
 if(style==='short'){cap(.55)}
 else if(style==='curly'){cap(.5);for(let i=0;i<9;i++){const a=i/9*Math.PI*2;add(SP(HR*.28,8,6),col,Math.cos(a)*HR*.78,HR*.45+Math.sin(i*1.7)*HR*.12,Math.sin(a)*HR*.62-HR*.15)}}
 else if(style==='long'){cap(.62);add(BX(HR*1.85,HR*1.7,HR*.5),col,0,-HR*.55,-HR*.62);add(SP(HR*.5,10,8),col,-HR*.8,-HR*.5,-HR*.15,{sc:[.6,1.6,.8]});add(SP(HR*.5,10,8),col,HR*.8,-HR*.5,-HR*.15,{sc:[.6,1.6,.8]})}
 else if(style==='bun'){cap(.6);add(SP(HR*.42,12,10),col,0,HR*.82,-HR*.62)}
 else if(style==='pony'){cap(.6);add(CP(HR*.22,HR*.7,8),col,0,-HR*.05,-HR*1.12,{rx:.5});add(SP(HR*.15,8,6),'#e46b5c',0,HR*.35,-HR*1.0)}
 else if(style==='kippah'){cap(.5);add(SP(HR*.62,14,8,0,Math.PI*.22),pick(['#1b1d24','#2f3e5c','#f2efe8','#5a1626']),0,HR*.62,-HR*.42,{rx:-.75})}
 else if(style==='bonnet'){add(SP(HR*1.1,18,12,0,Math.PI*.6),col,0,HR*.03,-HR*.12,{rx:-.5});add(TO(HR*.95,HR*.12,Math.PI),'#ffffff',0,HR*.05,HR*.15,{rx:-.3})}
 else if(style==='toque'){add(CY(HR*.85,HR*.75,HR*1.4),'#ffffff',0,HR*1.15,-HR*.1);add(SP(HR*1,14,10),'#ffffff',0,HR*1.85,-HR*.1,{sc:[1,.55,1]})}
}
function human(o){
 const role=o.role||'adult',baby=role==='baby',kid=role==='kid',s=kid?.7:1,root=new THREE.Group(),pivot=new THREE.Group();root.add(pivot);
 const skin=o.skin||pick(SKIN),H={root,pivot,role,s,legs:[],arms:[],lift:0};
 if(baby){const HR=.115,body=o.shirt||pick(BABYC);
  pivot.add(hpart(add=>{add(SP(.12,14,12),body,0,.11,0,{sc:[1,1.15,.95]});[-1,1].forEach(sx=>{add(CP(.035,.07,8),body,sx*.12,.13,.03,{rz:sx*.9});add(SP(.035,8,6),skin,sx*.17,.08,.05);add(SP(.045,8,6),body,sx*.06,-.01,.07,{sc:[1,.8,1.4]})})}));
  const head=new THREE.Group();head.position.set(0,.33,0);pivot.add(head);H.head=head;
  head.add(hpart(add=>{face(add,HR,skin,{baby:true});hair(add,HR,'bonnet',o.shirt||body)}));return H}
 const HR=kid?.15:.155,hip=.48*s,shirt=o.shirt||(kid?pick(KIDC):pick(SHIRT)),pants=o.pants||(role==='waiter'?'#15161a':kid?pick(['#3d4a66','#5a6b8a','#6d5a4a']):pick(['#2b2e36','#3a3226','#4a4f58','#1f2a3a','#6b5a46']));
 [-1,1].forEach(sx=>{const L=new THREE.Group();L.position.set(sx*.085*s,hip,0);L.add(hpart(add=>{add(CP(.07*s,.26*s,10),pants,0,-.2*s,0);add(BX(.11*s,.08*s,.2*s),'#22252b',0,-.43*s,.04*s)}));pivot.add(L);H.legs.push(L)});
 const T=new THREE.Group();T.position.set(0,hip,0);pivot.add(T);H.torso=T;
 T.add(hpart(add=>{add(CP(.16*s,.2*s,16),shirt,0,.25*s,0,{sc:[1,1,.8]});
  if(o.dress)add(CY(.15*s,.24*s,.42*s,16),shirt,0,-.06*s,0);
  if(role==='waiter'){add(BX(.26,.36,.02),'#f4f2ec',0,.08,.135);add(TO(.1,.02),'#f4f2ec',0,.5,0,{rx:Math.PI/2})}
  if(role==='chef'){[-1,1].forEach(sx=>[.38,.26].forEach(y=>add(SP(.018,6,5),'#b8bec4',sx*.06,y,.13)))}
  if(!o.dress&&role!=='chef')add(CY(.165*s,.165*s,.04*s,16),'#2a2b2e',0,.04*s,0)}));
 [-1,1].forEach(sx=>{const A=new THREE.Group();A.position.set(sx*.2*s,hip+.42*s,0);A.rotation.z=sx*.12;A.add(hpart(add=>{add(CP(.05*s,.18*s,8),shirt,0,-.15*s,0);add(SP(.052*s,8,6),skin,0,-.31*s,0)}));pivot.add(A);H.arms.push(A)});
 const head=new THREE.Group();head.position.set(0,hip+.56*s+HR*.92,0);pivot.add(head);H.head=head;
 head.add(hpart(add=>{face(add,HR,skin);hair(add,HR,o.hair||'short',o.hairC||pick(HAIRC));if(role==='chef')hair(add,HR,'toque')}));
 H.lift=kid?.48-hip:0;
 return H}
function hSit(H,on){if(H.role==='baby')return;H.legs.forEach(l=>l.rotation.x=on?-1.45:0);H.arms.forEach(a=>a.rotation.x=on?-.75:0);H.pivot.position.y=on?H.lift:0;H.pivot.position.z=on?-.04:0;H.sitting=on}
function hWalk(H,ph){if(H.role==='baby')return;const a=Math.sin(ph);H.legs[0].rotation.x=a*.55;H.legs[1].rotation.x=-a*.55;H.arms[0].rotation.x=-a*.45;H.arms[1].rotation.x=a*.45;H.pivot.position.y=Math.abs(Math.cos(ph))*.035}
function hStand(H){if(H.role==='baby')return;H.legs.forEach(l=>l.rotation.x=0);H.arms.forEach(a=>a.rotation.x=0);H.pivot.position.y=0}
function guest(kind,o={}){const female=rnd()<.5;
 if(kind==='baby')return human({role:'baby',...o});
 if(kind==='kid')return human({role:'kid',hair:female?pick(['pony','long','bun']):pick(['short','curly','kippah']),...o});
 return human({role:'adult',dress:female&&rnd()<.6,shirt:female?pick(DRESS.concat(SHIRT)):pick(SHIRT),hair:female?pick(['long','bun','pony','long']):pick(['short','kippah','kippah','curly','short']),...o})}
function highchair(){const g=new THREE.Group(),w=M('#C99A6A');[[-.11,-.11],[.11,-.11],[-.11,.11],[.11,.11]].forEach(([a,b])=>{const l=new THREE.Mesh(new THREE.BoxGeometry(.035,.76,.035),w);l.position.set(a,.38,b);g.add(l)});const s=new THREE.Mesh(new THREE.BoxGeometry(.3,.04,.3),w);s.position.y=.76;const bk=new THREE.Mesh(new THREE.BoxGeometry(.3,.34,.035),w);bk.position.set(0,.93,-.14);const tray=new THREE.Mesh(new THREE.BoxGeometry(.32,.03,.12),M('#f4f2ec'));tray.position.set(0,.9,.2);g.add(s,bk,tray);g.traverse(m=>m.castShadow=true);return g}

/* sienta (o hace caminar) al grupo de una reservación */
function makeParty(T,r,walk){const g=new THREE.Group();scene.add(g);const people=[],seats=T.seats,from=r.from||ENTRY;
 const list=[...Array(r.adults).fill('adult'),...Array(r.kids).fill('kid')];
 list.forEach((k,i)=>{const s=seats[i%seats.length],h=guest(k);g.add(h.root);people.push({h,p:h.root,s})});
 for(let j=0;j<r.babies;j++){const s=seats[(list.length+j)%seats.length],h=guest('baby');let y=.47;
  if(s.kind==='c'&&r.highchair){const hc=highchair();hc.position.set(s.x,0,s.z);hc.rotation.y=s.ry;g.add(hc);if(s.chair)s.chair.visible=false;HCH.push(s);y=.79}
  h.root.position.set(s.x,y,s.z);h.root.rotation.y=s.ry;g.add(h.root);people.push({h,p:h.root,baby:true,s})}
 const P={g,people,rid:r.id,hch:HCH.splice(0)};
 people.forEach((o,i)=>{if(o.baby)return;if(walk){o.p.position.set(from.x+(rnd()-.5)*.7,0,from.z+(rnd()-.5)*.5);hStand(o.h);walkers.push({o,path:route(from,o.s),i:0,delay:i*.35,ph:rnd()*6,then:()=>sit(o)})}else sit(o)});
 if(walk)people.filter(o=>o.baby).forEach(o=>{o.p.visible=false;setTimeout(()=>o.p.visible=true,3200)});
 delete r.from;return P}
const HCH=[];
function freeChairs(P){(P.hch||[]).forEach(s=>{if(s.chair)s.chair.visible=true})}
function sit(o){const{p,s}=o;p.position.set(s.x,0,s.z);p.rotation.y=s.ry;hSit(o.h,true);o.sitting=true}
function leave(P){P.people.forEach((o,i)=>{if(o.baby){o.p.visible=false;return}o.sitting=false;hSit(o.h,false);
 walkers.push({o,path:route(o.s,ENTRY),i:0,delay:i*.3,ph:rnd()*6,then:()=>{o.p.visible=false;o.gone=true}})});
 P.leaving=true}
// rutas simples: pasillo central adentro, puerta de vidrio, calle
function spine(p){const P=[{x:p.x,z:p.z}],t=p.t,last=()=>P[P.length-1];
 if(p.x<18.3&&p.z>5.6){P.push({x:18.5,z:p.z},{x:18.5,z:DOOR_Z},HUB);return P} // banqueta: entra a la terraza abajo a la izquierda
 if(p.x<18){ // adentro: rodear la mesa si el asiento está del lado opuesto al pasillo central
  if(t&&(p.z-t.cz)*(LANE_IN-t.cz)<0&&Math.abs(p.x-t.cx)<t.w/2+.1){const gx=p.x<t.cx?t.cx-t.w/2-.25:t.cx+t.w/2+.25;P.push({x:gx,z:p.z},{x:gx,z:LANE_IN})}
  P.push({x:last().x,z:LANE_IN},{x:17.3,z:LANE_IN},{x:17.3,z:DOOR_Z},HUB);return P}
 // terraza: pasillo vertical x=LANE_T, unido a la puerta en z=DOOR_Z
 if(t){const ns=Math.abs(p.z-t.cz)>t.d/2,west=p.x<t.cx;
  if(t.d>t.w&&t.zone==='out'){if(!ns&&!west)P.push({x:p.x,z:t.cz+t.d/2+.75},{x:LANE_T,z:t.cz+t.d/2+.75});else P.push({x:LANE_T,z:p.z})}
  else if(t.cx<LANE_T){ // 27 y 28: el pasillo queda a su derecha
   if(ns)P.push({x:p.x,z:t.cz+Math.sign(p.z-t.cz)*(t.d/2+.95)},{x:LANE_T,z:t.cz+Math.sign(p.z-t.cz)*(t.d/2+.95)});
   else if(west)P.push({x:p.x,z:t.cz-t.d/2-.95},{x:LANE_T,z:t.cz-t.d/2-.95});else P.push({x:LANE_T,z:p.z})}
  else{ // 23-26: el pasillo queda a su izquierda
   if(ns){const zz=t.cz+Math.sign(p.z-t.cz)*1.5;P.push({x:p.x,z:zz},{x:LANE_T,z:zz})}
   else if(!west)P.push({x:p.x,z:t.cz-1.5},{x:LANE_T,z:t.cz-1.5});else P.push({x:LANE_T,z:p.z})}}
 else P.push({x:LANE_T,z:p.z});
 P.push({x:LANE_T,z:DOOR_Z},HUB);return P}
function route(a,b){let pts;
 const inside=q=>q.x<18&&q.z<5.6;if(inside(a)&&inside(b)){const A=spine(a),B=spine(b),ia=A.findIndex(q=>q.z===LANE_IN),ib=B.findIndex(q=>q.z===LANE_IN);pts=[...A.slice(0,ia+1),...B.slice(0,ib+1).reverse()]}
 else pts=[...spine(a),...spine(b).reverse()];
 return pts.filter((p,i)=>i===0||Math.hypot(p.x-pts[i-1].x,p.z-pts[i-1].z)>.05)}

/* sincroniza el mundo 3D con los estados */
function rebuild(list){
 Object.values(parties).forEach(P=>scene.remove(P.g));for(const k in parties)delete parties[k];walkers.length=0;
 Object.values(tables).forEach(T=>scene.remove(T.g));for(const k in tables)delete tables[k];PICK=[];
 const box=q('.svpins');box.innerHTML='';for(const k in pinEls)delete pinEls[k];
 TABLES=list;TB=Object.fromEntries(list.map(t=>[t.id,t]));
 TABLES.forEach(t=>{buildTable(t,TMAT);const e=document.createElement('div');e.className='pin';e.dataset.t=t.id;e.setAttribute('role','button');e.tabIndex=0;box.appendChild(e);pinEls[t.id]={e,key:''}});
 const w=document.createElement('div');w.className='pin qpin';w.dataset.t='WAIT';w.setAttribute('role','button');w.tabIndex=0;box.appendChild(w);pinEls.WAIT={e:w,key:''}}
function sync(force){
 const raw=A.tables(),sig=JSON.stringify(raw.map(t=>[t.id,t.label,t.zone,t.x,t.y,t.size,t.seats,t.bench,t.active]));
 if(sig!==SIG){SIG=sig;rebuild(raw.map(toTable));force=true}
 WAIT=A.wait();STATE={};TABLES.forEach(t=>{STATE[t.id]=t.active?A.state(t):{s:'off'}});
 const sel=A.sel();if(sel!==SEL){SEL=sel;if(sel&&TB[sel])focus(sel);else unfocus()}
 TABLES.forEach(t=>{const T=tables[t.id],st=STATE[t.id],rid=st.r?st.r.id:null,f=force===true;
  const key=st.s+'|'+rid+'|'+(st.r?st.r.adults+'/'+st.r.kids+'/'+st.r.babies:'');if(key===T.key&&!f)return;const first=T.key===undefined;T.key=key;
  T.ring.material.color.set(COL[st.s]);T.ring.material.opacity=st.s==='free'?.2:st.s==='off'?.06:.5;T.edge.material.color.set(COL[st.s]);T.edge.material.opacity=st.s==='off'?.15:st.s==='free'?.55:.95;T.base.emissive.set(COL[st.s]);T.base.emissiveIntensity=st.s==='free'||st.s==='off'?0:.22;
  T.top.material=st.s==='off'?(OFFM||(OFFM=M('#6b6e74',{transparent:true,opacity:.5}))):T.base;
  const want=st.s==='occ'?rid:null,P=parties[t.id];
  if(P&&P.rid!==want){delete parties[t.id];freeChairs(P);leave(P);setTimeout(()=>scene.remove(P.g),9000)}
  if(want&&!parties[t.id]){const r={...st.r,highchair:st.r.babies>0};if(st.r.wid&&QG.get(st.r.wid)){const g=QG.get(st.r.wid).g.position;r.from={x:g.x,z:g.z}}parties[t.id]=makeParty(T,r,!first)}
  T.dishes.visible=(st.s==='occ'&&st.r.mins>12)});
 syncQueue();updatePinsContent()}
let OFFM=null;
/* grupos que esperan en la banqueta, frente a la entrada de la terraza */
const QG=new Map();
function syncQueue(){WAIT.forEach((w,k)=>{let Q=QG.get(w.id);w.adults=Math.max(1,w.adults);
  if(!Q){const g=new THREE.Group(),people=[],sp=[[-.32,-.12],[.32,-.12],[-.32,.32],[.32,.32],[0,.1],[0,-.4],[-.6,.1],[.6,.1]];let i=0,adults=[];
   const put=(h,j)=>{const o=sp[j%sp.length];h.root.position.set(o[0]*(j>=sp.length?1.3:1),0,o[1]);h.root.rotation.y=Math.PI+(rnd()-.5)*.6;g.add(h.root);people.push(h)};
   for(let a=0;a<w.adults;a++){const h=guest('adult');put(h,i++);adults.push(h)}for(let a=0;a<w.kids;a++)put(guest('kid'),i++);
   for(let a=0;a<w.babies;a++){const h=guest('baby'),ad=adults[a%adults.length];h.root.position.set(ad.root.position.x,.55,ad.root.position.z-.2);h.root.rotation.y=Math.PI;g.add(h.root);people.push(h);ad.arms.forEach(x=>x.rotation.x=-.9)}
   g.position.set(-1.5,0,SIDEWALK);scene.add(g);Q={g,people,tx:0};QG.set(w.id,Q)}
  Q.tx=16.6-Math.min(k,4)*1.6;Q.g.visible=k<5;if(!syncQueue.done)Q.g.position.x=Q.tx});syncQueue.done=true;
 QG.forEach((Q,id)=>{if(!WAIT.some(w=>w.id===id)){scene.remove(Q.g);QG.delete(id)}})}


/* cámara */
function fit(v){const a=Math.max(.5,W/Math.max(1,H)),f=Math.tan(THREE.MathUtils.degToRad(cam.fov/2)),pitch=.95;
 const dw=(v.w/2)/(f*a),dh=(v.d*Math.sin(pitch)+2)/2/f;const D=Math.max(dw,dh)*1.02;
 const az=v.az||0,hz=D*Math.cos(pitch);return{tx:v.x,tz:v.z,px:v.x+Math.sin(az)*hz,py:D*Math.sin(pitch)+.5,pz:v.z+Math.cos(az)*hz}}
function setView(z,dur=.8){zone=z;const v=fit(VIEWS[z]);tweenTo(v,dur)}
function tweenTo(v,dur){if(!dur){ctl.target.set(v.tx,0,v.tz);cam.position.set(v.px,v.py,v.pz);ctl.update();return}
 tween={t:0,dur,a:{tx:ctl.target.x,tz:ctl.target.z,px:cam.position.x,py:cam.position.y,pz:cam.position.z},b:v}}
function focus(id){const t=TB[id];focusRing.position.set(t.cx,.03,t.cz);const s=Math.max(t.w,t.d)/2+.55;focusRing.scale.set(s,s,s);focusRing.userData.on=true;
 const v=fit({x:t.cx+(W>700?2.2:1.6),z:t.cz-.4,w:12,d:7});tweenTo(v,.7)}
function unfocus(){focusRing.userData.on=false;setView(zone)}
function resize(){const r=HOST.getBoundingClientRect();if(!r.width||!r.height)return;W=r.width;H=r.height;R.setSize(W,H,false);cam.aspect=W/Math.max(1,H);cam.updateProjectionMatrix();if(!tween&&!SEL)setView(zone,0)}

/* animación */
let last=performance.now(),acc=0,_v,_w;
function loop(ts){raf=requestAnimationFrame(loop);const real=Math.min(2,Math.max(0,(ts-last)/1000)),dt=Math.min(.05,real);last=ts;const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(!HOST.isConnected)return;
 acc+=dt;if(acc>1){acc=0;sync()}
 if(tween){tween.t+=dt/tween.dur;const k=tween.t>=1?1:1-Math.pow(1-tween.t,3),a=tween.a,b=tween.b,L=(p,q)=>p+(q-p)*k;
  ctl.target.set(L(a.tx,b.tx),0,L(a.tz,b.tz));cam.position.set(L(a.px,b.px),L(a.py,b.py),L(a.pz,b.pz));if(tween.t>=1)tween=null}
 ctl.update();
 pulse+=dt;
 // aros: el retraso late
 TABLES.forEach(t=>{const T=tables[t.id];if(T&&T.key&&T.key.startsWith('late')){const k=.5+.5*Math.sin(pulse*4);T.ring.material.opacity=RM?.55:.3+.35*k;T.edge.material.opacity=RM?1:.5+.5*k;T.base.emissiveIntensity=RM?.3:.1+.35*k}});
 QG.forEach(Q=>{const dx=Q.tx-Q.g.position.x;if(Math.abs(dx)>.01){Q.g.position.x+=Math.sign(dx)*Math.min(Math.abs(dx),dt*1.4);Q.still=false;Q.people.forEach((h,i)=>hWalk(h,pulse*9+i))}else if(!Q.still){Q.still=true;Q.people.forEach(hStand)}});
 focusRing.material.opacity+=((focusRing.userData.on?.45:0)-focusRing.material.opacity)*.15;
 // gente sentada: se mueve un poco (conversación)
 if(!RM){Object.values(parties).forEach(P=>P.people.forEach((o,i)=>{if(!o.h.head||(!o.sitting&&!o.baby))return;o.h.head.rotation.y=Math.sin(pulse*.7+i*1.7)*.4;o.h.head.rotation.z=Math.sin(pulse*.9+i)*.06;if(o.h.torso)o.h.torso.rotation.x=Math.sin(pulse*1.1+i)*.04}));
  QG.forEach(Q=>Q.people.forEach((h,i)=>{if(h.head)h.head.rotation.y=Math.sin(pulse*.6+i*2.1)*.5}))}
 // caminantes
 for(let i=walkers.length-1;i>=0;i--){const w=walkers[i];if(w.delay>0){w.delay-=dt;continue}const tg=w.path[w.i+1];if(!tg){walkers.splice(i,1);w.then&&w.then();continue}
  const p=w.o.p.position,dx=tg.x-p.x,dz=tg.z-p.z,d=Math.hypot(dx,dz),st=1.5*dt;
  if(d<st){p.x=tg.x;p.z=tg.z;w.i++}else{p.x+=dx/d*st;p.z+=dz/d*st;w.o.p.rotation.y=Math.atan2(dx,dz)}w.ph+=dt*9;hWalk(w.o.h,w.ph)}
 if(CHEF&&!RM){CHEF.head.rotation.y=Math.sin(pulse*.5)*.6;CHEF.arms[0].rotation.x=-.6+Math.sin(pulse*3)*.25;CHEF.arms[1].rotation.x=-.6+Math.cos(pulse*3)*.25}
 R.render(scene,cam);placePins()}
function placePins(){const rc=W,rh=H,list=[];
 TABLES.forEach(t=>{const P=pinEls[t.id];if(!P)return;_v.set(t.cx,1.05,t.cz).project(cam);_w.set(t.cx+1,1.05,t.cz).project(cam);
  const x=(_v.x+1)/2*rc,y=(1-_v.y)/2*rh,ppm=Math.abs(_w.x-_v.x)/2*rc;const vis=_v.z<1&&x>-40&&x<rc+40&&y>-20&&y<rh+40;
  P.e.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;P.e.style.visibility=vis?'visible':'hidden';
  list.push({P,x,y,sm:false,w:P.fw||70})});
 // si dos pines se tapan, se muestran solo con el número (la ficha tiene el resto)
 for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const a=list[i],b=list[j];if(Math.abs(a.y-b.y)<26&&Math.abs(a.x-b.x)<(a.w+b.w)/2+4){a.sm=b.sm=true}}
 list.forEach(({P,sm})=>{if(sm!==P.small){P.small=sm;P.e.classList.toggle('small',sm)}});
 if(pinEls.WAIT){const P=pinEls.WAIT;_v.set(13.5,1.75,SIDEWALK).project(cam);P.e.style.transform=`translate(${((_v.x+1)/2*rc).toFixed(1)}px,${((1-_v.y)/2*rh).toFixed(1)}px)`}
}
return{load,sync:(f)=>R&&sync(f),view:z=>R&&setView(z),focus:id=>R&&focus(id),unfocus:()=>R&&unfocus(),resize:()=>R&&resize()};
})();
export function mount(host,api){A=api;HOST=host;
 if(!document.getElementById('sv3css')){const s=document.createElement('style');s.id='sv3css';s.textContent=CSS;document.head.appendChild(s)}
 host.classList.add('sv3');
 host.innerHTML=`<div class="svpins"></div><div class="svhint">Toca una mesa para ver la ficha · 1 dedo: mover · 2 dedos: zoom</div>
 <div class="svbar"><div class="svseg" role="group" aria-label="Zona"><button type="button" data-z="all" aria-pressed="true">Todo</button><button type="button" data-z="in" aria-pressed="false">Adentro</button><button type="button" data-z="out" aria-pressed="false">Terraza</button></div>
 <button type="button" class="svfs" data-fs aria-label="Pantalla completa" title="Pantalla completa"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>
 <div class="svleg" aria-hidden="true"><span><i style="background:var(--free)"></i>Libre</span><span><i style="background:var(--res)"></i>Reservada</span><span><i style="background:var(--occ)"></i>Ocupada</span><span><i style="background:var(--warn)"></i>Retraso</span><span class="lk" style="color:var(--kid)">${KID}Niño</span><span class="lk" style="color:#F59AC6">${BABY}Bebé</span></div>
 <div class="svstate">Cargando la vista 3D…</div>`;
 host.addEventListener('click',e=>{const z=e.target.closest('[data-z]');if(z){host.querySelectorAll('[data-z]').forEach(b=>b.setAttribute('aria-pressed',b===z));World.view(z.dataset.z);return}
  if(e.target.closest('[data-fs]')){api.fullscreen&&api.fullscreen();return}
  const p=e.target.closest('.pin');if(p){if(p.dataset.t==='WAIT')api.waitClick();else api.click(p.dataset.t)}});
 World.load()}
export function update(){World.sync()}
export function resize(){World.resize()}
