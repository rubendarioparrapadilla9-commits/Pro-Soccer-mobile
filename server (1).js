/* Pro Soccer Online - servidor (Node 18+). Sirve index.html, WebSocket, tienda y liga mundial semanal. Base de datos: PostgreSQL con DATABASE_URL */
const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');
const PORT=process.env.PORT||3000,WEEK=6048e5,FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');
const DBURL=process.env.DATABASE_URL; // PostgreSQL (Render, Neon, Supabase...). Sin esta variable se guarda en data.json
let pool=null,db={users:{},last:-1},dirty=new Set(),metaDirty=0,tm=0;
if(DBURL){const{Pool}=require('pg');const local=/localhost|127\.0\.0\.1/.test(DBURL)||process.env.PGSSL==='off';
 pool=new Pool({connectionString:DBURL,ssl:local?false:{rejectUnauthorized:false}});pool.on('error',e=>console.log('pg',e.message))}
async function load(){
 if(pool){
  await pool.query('CREATE TABLE IF NOT EXISTS users(id text PRIMARY KEY, data jsonb NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS meta(k text PRIMARY KEY, v text)');
  for(const r of(await pool.query('SELECT id,data FROM users')).rows)db.users[r.id]=r.data;
  const m=await pool.query("SELECT v FROM meta WHERE k='last'");if(m.rows[0])db.last=+m.rows[0].v}
 else try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch(e){}}
async function flush(){
 if(!pool){fs.writeFile(FILE,JSON.stringify(db),()=>{});dirty.clear();metaDirty=0;return}
 const ids=[...dirty],md=metaDirty;dirty.clear();metaDirty=0;
 try{for(const id of ids)await pool.query('INSERT INTO users(id,data) VALUES($1,$2::jsonb) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data',[id,JSON.stringify(db.users[id])]);
  if(md)await pool.query("INSERT INTO meta(k,v) VALUES('last',$1) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v",[String(db.last)])}
 catch(e){console.log('Error de base de datos:',e.message);ids.forEach(i=>dirty.add(i));if(md)metaDirty=1;setTimeout(sched,5000)}}
const sched=()=>{clearTimeout(tm);tm=setTimeout(flush,1500)},touch=u=>{dirty.add(u.id);sched()};
process.on('SIGTERM',async()=>{await flush();process.exit(0)});
/* ---- catálogo de jugadores (determinista) ---- */
let sd=20261208;const rnd=()=>(sd=sd*16807%2147483647)/2147483647,pk=a=>a[rnd()*a.length|0],cl=(v,a,b)=>Math.max(a,Math.min(b,v));
const FN=['Marco','Luis','Diego','Iván','Andrés','Pablo','Hugo','Sergio','Tomás','Bruno','Leo','Mateo','Nico','Óscar','Rafa','Dani','Álex','Joel','Éric','Kai'],LN=['Silva','Torres','Ríos','Mendoza','Vega','Castro','Navarro','Ortiz','Salas','Duarte','Cruz','Lara','Peña','Rojas','Bravo','Campos','Ferrer','Ibarra','Soto','Aguirre'];
const POS=['POR','DEF','DEF','DEF','MED','MED','MED','DEL','EI','ED'];
const CAT=[{id:0,n:'Rubén Parra',num:19,pos:'EI',ovr:99,price:50000,st:{RIT:99,TIR:97,PAS:95,REG:99,DEF:62,FIS:88}}];
for(let i=1;i<=60;i++){const pos=pk(POS),ovr=48+Math.floor(Math.pow(rnd(),1.6)*40),b={POR:{DEF:8,PAS:-4,RIT:-8},DEF:{DEF:10,TIR:-8},MED:{PAS:10},DEL:{TIR:10},EI:{RIT:8,REG:8},ED:{RIT:8,REG:8}}[pos],st={};
 for(const k of['RIT','TIR','PAS','REG','DEF','FIS'])st[k]=cl(Math.round(ovr+(rnd()-.5)*20+(b[k]||0)),30,98);
 let num=2+Math.floor(rnd()*30);if(num===19)num=20;
 CAT.push({id:i,n:pk(FN)+' '+pk(LN),num,pos,ovr,price:Math.round(Math.pow(ovr/45,8)*40),st})}
CAT.sort((a,b)=>b.ovr-a.ovr);
/* ---- alineación: xi = 11 titulares, bn = 7 en banca (-1 = vacío); el resto de fichajes queda en el almacén ---- */
const ACC={POR:['POR'],DEF:['DEF'],EI:['EI','MED'],MED:['MED'],ED:['ED','MED'],DEL:['DEL','EI','ED']},SL=['POR','DEF','DEF','DEF','DEF','EI','MED','MED','ED','DEL','DEL'];
function place(u,c){const i=SL.findIndex((s,i)=>u.xi[i]<0&&ACC[s].includes(c.pos));if(i>=0){u.xi[i]=c.id;return}const j=u.bn.indexOf(-1);if(j>=0)u.bn[j]=c.id}
function ensure(u){if(!u.xi||u.xi.length!==11){u.xi=Array(11).fill(-1);u.bn=Array(7).fill(-1);u.owned.map(i=>CAT.find(c=>c.id===i)).filter(Boolean).sort((a,b)=>b.ovr-a.ovr).forEach(c=>place(u,c))}}
/* ---- liga semanal ---- */
const sid=()=>Math.floor(Date.now()/WEEK),gd=s=>s.gf-s.ga,blank=()=>({s:sid(),pts:0,w:0,d:0,l:0,gf:0,ga:0});
const tbl=s=>Object.values(db.users).filter(u=>u.ss&&u.ss.s===s).sort((a,b)=>b.ss.pts-a.ss.pts||gd(b.ss)-gd(a.ss)||b.ss.gf-a.ss.gf);
function roll(){const s=sid();if(db.last===s)return;
 if(db.last>=0)tbl(db.last).forEach((u,i)=>{touch(u);if(i===0){u.titles.push({s:db.last,n:'Liga Mundial'});u.coins+=5000;u.notes.push('🏆 ¡Campeón de la Liga '+db.last+'! +5000 monedas')}if(i<20){u.q=s;u.notes.push('⭐ Clasificaste a la Champions League (próximamente)')}});
 db.last=s;metaDirty=1;sched()}
function rec(u,a,b){if(!u.ss||u.ss.s!==sid())u.ss=blank();const s=u.ss;s.gf+=a;s.ga+=b;let g;if(a>b){s.pts+=3;s.w++;g=150}else if(a===b){s.pts++;s.d++;g=60}else{s.l++;g=20}u.coins+=g;return g}
/* ---- servidor ---- */
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8'};
const srv=http.createServer((q,r)=>{let n='/';try{n=decodeURIComponent((q.url||'/').split('?')[0])}catch(e){}if(n==='/')n='/index (1).html';
 if(!['/index (1).html','/three.min.js'].includes(n)){r.writeHead(404);return r.end()}
 fs.readFile(path.join(__dirname,n),(e,d)=>{if(e){r.writeHead(404);r.end()}else{r.writeHead(200,{'Content-Type':MIME[path.extname(n)],'Cache-Control':n==='/index.html'?'no-cache':'public,max-age=86400'});r.end(d)}})});
const wss=new WebSocketServer({server:srv});let wait=null;
const tx=(w,o)=>{if(w&&w.readyState===1)w.send(JSON.stringify(o))};
function prof(w){const u=w.u;tx(w,{t:'p',u:{name:u.name,coins:u.coins,owned:u.owned,titles:u.titles,q:u.q,notes:u.notes,xi:u.xi,bn:u.bn},cat:CAT,s:sid()});if(u.notes.length){u.notes=[];touch(u)}}
wss.on('connection',w=>{
 w.on('message',m=>{let d;try{d=JSON.parse(m)}catch(e){return}try{hd(w,d)}catch(e){console.log(e)}});
 w.on('close',()=>{if(wait===w)wait=null;if(w.opp){tx(w.opp,{t:'left'});w.opp.opp=null}})});
function hd(w,d){
 if(d.t==='hello'){roll();const id=String(d.id||'').slice(0,40);if(!id)return;
  const u=db.users[id]||(db.users[id]={id,coins:1000,owned:[],titles:[],notes:[],ss:null,q:-1});u.name=String(d.name||'Jugador').slice(0,14);w.u=u;ensure(u);touch(u);prof(w);return}
 const u=w.u;if(!u)return;
 if(d.t==='buy'){const c=CAT.find(c=>c.id===d.pid);if(!c||u.owned.includes(c.id))return;if(u.coins<c.price)return tx(w,{t:'err',m:'Monedas insuficientes'});u.coins-=c.price;u.owned.push(c.id);place(u,c);touch(u);prof(w)}
 else if(d.t==='lu'){const xi=Array.isArray(d.xi)?d.xi.slice(0,11):[],bn=Array.isArray(d.bn)?d.bn.slice(0,7):[],al=xi.concat(bn).filter(v=>v>=0);
  if(xi.length===11&&bn.length===7&&xi.concat(bn).every(v=>v===-1||u.owned.includes(v))&&new Set(al).size===al.length){u.xi=xi;u.bn=bn;touch(u)}}
 else if(d.t==='tb'){roll();const s=sid(),t=tbl(s);tx(w,{t:'tb',s,end:(s+1)*WEEK,me:t.indexOf(u)+1,rows:t.slice(0,50).map(x=>({n:x.name,p:x.ss.pts,w:x.ss.w,d:x.ss.d,l:x.ss.l,t:x.titles.length,me:x===u}))})}
 else if(d.t==='q'){w.team=cl(d.team|0,0,7);
  if(wait&&wait!==w&&wait.readyState===1&&wait.u.id!==u.id){const h=wait;wait=null;w.opp=h;h.opp=w;w.res=h.res=null;w.role='g';h.role='h';
   const inf=x=>({name:x.u.name,team:x.team,xi:x.u.xi});tx(h,{t:'m',r:'h',opp:inf(w)});tx(w,{t:'m',r:'g',opp:inf(h)})}else wait=w}
 else if(d.t==='as'){w.aiT=Date.now()}
 else if(d.t==='ai'&&Array.isArray(d.s)){const ok=w.aiT&&Date.now()-w.aiT>=150000;w.aiT=0;let g=0;
  if(ok){const a=d.s[0]|0,b=d.s[1]|0;g=Math.min(70,(a>b?40:a===b?20:5)+Math.min(a,3)*10);u.coins+=g;touch(u);prof(w)}tx(w,{t:'r',g})}
 else if(d.t==='cq'){if(wait===w)wait=null}
 else if(d.t==='rl'){tx(w.opp,{t:'rl',d:d.d})}
 else if(d.t==='lv'){if(w.opp){tx(w.opp,{t:'left'});w.opp.opp=null;w.opp=null}}
 else if(d.t==='res'&&w.opp&&Array.isArray(d.s)){w.res=[d.s[0]|0,d.s[1]|0];const o=w.opp;
  if(o.res){const h=w.role==='h'?w:o,g=w.role==='h'?o:w;
   if(o.res[0]===w.res[0]&&o.res[1]===w.res[1]){const a=w.res[0],b=w.res[1];tx(h,{t:'r',g:rec(h.u,a,b)});tx(g,{t:'r',g:rec(g.u,b,a)});touch(h.u);touch(g.u);prof(h);prof(g)}
   else{tx(h,{t:'r',g:0});tx(g,{t:'r',g:0})}
   w.opp=null;o.opp=null;w.res=o.res=null}}}
load().then(()=>{roll();srv.listen(PORT,()=>console.log('Servidor en puerto '+PORT))});
