/* Pro Soccer Online - servidor con PostgreSQL */
const http=require('http'),fs=require('fs'),path=require('path'),{WebSocketServer}=require('ws');

const PORT=process.env.PORT||3000;
const WEEK=6048e5;
const FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');

const RU=process.env.UPSTASH_REDIS_REST_URL;
const RT=process.env.UPSTASH_REDIS_REST_TOKEN;
const DATABASE_URL=process.env.DATABASE_URL;

const {Pool}=DATABASE_URL?require('pg'):{Pool:null};

const pool=DATABASE_URL?new Pool({
 connectionString:DATABASE_URL,
 ssl:process.env.NODE_ENV==='production'?{rejectUnauthorized:false}:undefined
}):null;

let db={users:{},last:-1},tm=0,flushChain=Promise.resolve();

/* ---- almacenamiento persistente: PostgreSQL, Redis o archivo ---- */
async function load(){
 if(pool){
  await pool.query(
   'CREATE TABLE IF NOT EXISTS game_state (id INTEGER PRIMARY KEY CHECK (id=1), data JSONB NOT NULL)'
  );

  const r=await pool.query('SELECT data FROM game_state WHERE id=1');

  if(r.rows.length){
   db=typeof r.rows[0].data==='string'
    ?JSON.parse(r.rows[0].data)
    :r.rows[0].data;
  }else{
   try{
    db=JSON.parse(fs.readFileSync(FILE,'utf8'));
   }catch(e){}

   await pool.query(
    'INSERT INTO game_state (id,data) VALUES (1,$1::jsonb) ON CONFLICT (id) DO NOTHING',
    [JSON.stringify(db)]
   );
  }
  return;
 }

 try{
  if(RU){
   const r=await fetch(RU+'/get/db',{
    headers:{Authorization:'Bearer '+RT}
   }).then(r=>r.json());

   if(r.result)db=JSON.parse(r.result);
  }else{
   db=JSON.parse(fs.readFileSync(FILE,'utf8'));
  }
 }catch(e){}
}

function flush(){
 const s=JSON.stringify(db);

 if(pool){
  flushChain=flushChain.then(()=>pool.query(
   'INSERT INTO game_state (id,data) VALUES (1,$1::jsonb) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data',
   [s]
  )).catch(e=>console.error('Error guardando en PostgreSQL:',e));

 }else if(RU){
  fetch(RU,{
   method:'POST',
   headers:{Authorization:'Bearer '+RT},
   body:JSON.stringify(['SET','db',s])
  }).catch(e=>console.error('Error guardando en Redis:',e));

 }else{
  fs.writeFile(FILE,s,e=>{
   if(e)console.error('Error guardando data.json:',e);
  });
 }
}

const save=()=>{
 clearTimeout(tm);
 tm=setTimeout(flush,1500);
};

/* ---- catálogo de jugadores ---- */
let sd=20261208;

const rnd=()=>(
 sd=sd*16807%2147483647
)/2147483647;

const pk=a=>a[rnd()*a.length|0];
const cl=(v,a,b)=>Math.max(a,Math.min(b,v));

const FN=[
 'Marco','Luis','Diego','Iván','Andrés',
 'Pablo','Hugo','Sergio','Tomás','Bruno',
 'Leo','Mateo','Nico','Óscar','Rafa',
 'Dani','Álex','Joel','Éric','Kai'
];

const LN=[
 'Silva','Torres','Ríos','Mendoza','Vega',
 'Castro','Navarro','Ortiz','Salas','Duarte',
 'Cruz','Lara','Peña','Rojas','Bravo',
 'Campos','Ferrer','Ibarra','Soto','Aguirre'
];

const POS=[
 'POR','DEF','DEF','DEF','MED',
 'MED','MED','DEL','EI','ED'
];

const CAT=[
 {
  id:0,
  n:'Rubén Parra',
  num:19,
  pos:'EI',
  ovr:99,
  price:50000,
  st:{
   RIT:99,
   TIR:97,
   PAS:95,
   REG:99,
   DEF:62,
   FIS:88
  }
 }
];

for(let i=1;i<=60;i++){
 const pos=pk(POS);
 const ovr=48+Math.floor(Math.pow(rnd(),1.6)*40);

 const b={
  POR:{DEF:8,PAS:-4,RIT:-8},
  DEF:{DEF:10,TIR:-8},
  MED:{PAS:10},
  DEL:{TIR:10},
  EI:{RIT:8,REG:8},
  ED:{RIT:8,REG:8}
 }[pos];

 const st={};

 for(const k of ['RIT','TIR','PAS','REG','DEF','FIS']){
  st[k]=cl(
   Math.round(ovr+(rnd()-.5)*20+(b[k]||0)),
   30,
   98
  );
 }

 let num=2+Math.floor(rnd()*30);
 if(num===19)num=20;

 CAT.push({
  id:i,
  n:pk(FN)+' '+pk(LN),
  num,
  pos,
  ovr,
  price:Math.round(Math.pow(ovr/45,8)*40),
  st
 });
}

CAT.sort((a,b)=>b.ovr-a.ovr);

/* ---- liga semanal ---- */
const sid=()=>Math.floor(Date.now()/WEEK);
const gd=s=>s.gf-s.ga;

const blank=()=>({
 s:sid(),
 pts:0,
 w:0,
 d:0,
 l:0,
 gf:0,
 ga:0
});

const tbl=s=>Object.values(db.users)
 .filter(u=>u.ss&&u.ss.s===s)
 .sort((a,b)=>
  b.ss.pts-a.ss.pts||
  gd(b.ss)-gd(a.ss)||
  b.ss.gf-a.ss.gf
 );

function roll(){
 const s=sid();

 if(db.last===s)return;

 if(db.last>=0){
  tbl(db.last).forEach((u,i)=>{
   if(i===0){
    u.titles.push({s:db.last,n:'Liga Mundial'});
    u.coins+=5000;
    u.notes.push('🏆 ¡Campeón de la Liga '+db.last+'! +5000 monedas');
   }

   if(i<20){
    u.q=s;
    u.notes.push('⭐ Clasificaste a la Champions League (próximamente)');
   }
  });
 }

 db.last=s;
 save();
}

function rec(u,a,b){
 if(!u.ss||u.ss.s!==sid())u.ss=blank();

 const s=u.ss;

 s.gf+=a;
 s.ga+=b;

 let g;

 if(a>b){
  s.pts+=3;
  s.w++;
  g=150;
 }else if(a===b){
  s.pts++;
  s.d++;
  g=60;
 }else{
  s.l++;
  g=20;
 }

 u.coins+=g;
 return g;
}

/* ---- servidor ---- */
const srv=http.createServer((q,r)=>{
 fs.readFile(path.join(__dirname,'index.html'),(e,d)=>{
  if(e){
   r.writeHead(404);
   r.end();
  }else{
   r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
   r.end(d);
  }
 });
});

const wss=new WebSocketServer({server:srv});
let wait=null;

const tx=(w,o)=>{
 if(w&&w.readyState===1)w.send(JSON.stringify(o));
};

function prof(w){
 const u=w.u;

 tx(w,{
  t:'p',
  u:{
   name:u.name,
   coins:u.coins,
   owned:u.owned,
   titles:u.titles,
   q:u.q,
   notes:u.notes
  },
  cat:CAT,
  s:sid()
 });

 u.notes=[];
}

wss.on('connection',w=>{
 w.on('message',m=>{
  let d;

  try{
   d=JSON.parse(m);
  }catch(e){
   return;
  }

  try{
   hd(w,d);
  }catch(e){
   console.log(e);
  }
 });

 w.on('close',()=>{
  if(wait===w)wait=null;

  if(w.opp){
   tx(w.opp,{t:'left'});
   w.opp.opp=null;
  }
 });
});

function hd(w,d){

 if(d.t==='hello'){
  roll();

  const id=String(d.id||'').slice(0,40);
  if(!id)return;

  const u=db.users[id]||(db.users[id]={
   id,
   coins:1000,
   owned:[],
   titles:[],
   notes:[],
   ss:null,
   q:-1
  });

  u.name=String(d.name||'Jugador').slice(0,14);

  w.u=u;

  prof(w);
  save();
  return;
 }

 const u=w.u;
 if(!u)return;

 if(d.t==='buy'){
  const c=CAT.find(c=>c.id===d.pid);

  if(!c||u.owned.includes(c.id))return;

  if(u.coins<c.price){
   return tx(w,{t:'err',m:'Monedas insuficientes'});
  }

  u.coins-=c.price;
  u.owned.push(c.id);

  save();
  prof(w);
 }

 else if(d.t==='tb'){
  roll();

  const s=sid();
  const t=tbl(s);

  tx(w,{
   t:'tb',
   s,
   end:(s+1)*WEEK,
   me:t.indexOf(u)+1,
   rows:t.slice(0,50).map(x=>({
    n:x.name,
    p:x.ss.pts,
    w:x.ss.w,
    d:x.ss.d,
    l:x.ss.l,
    t:x.titles.length,
    me:x===u
   }))
  });
 }

 else if(d.t==='q'){
  w.team=cl(d.team|0,0,7);

  if(wait&&wait!==w&&wait.readyState===1&&wait.u.id!==u.id){
   const h=wait;
   wait=null;

   w.opp=h;
   h.opp=w;

   w.res=h.res=null;
   w.role='g';
   h.role='h';

   const inf=x=>({
    name:x.u.name,
    team:x.team,
    own:x.u.owned
   });

   tx(h,{t:'m',r:'h',opp:inf(w)});
   tx(w,{t:'m',r:'g',opp:inf(h)});

  }else{
   wait=w;
  }
 }

 else if(d.t==='cq'){
  if(wait===w)wait=null;
 }

 else if(d.t==='rl'){
  tx(w.opp,{t:'rl',d:d.d});
 }

 else if(d.t==='lv'){
  if(w.opp){
   tx(w.opp,{t:'left'});
   w.opp.opp=null;
   w.opp=null;
  }
 }

 else if(d.t==='res'&&w.opp&&Array.isArray(d.s)){
  w.res=[d.s[0]|0,d.s[1]|0];

  const o=w.opp;

  if(o.res){
   const h=w.role==='h'?w:o;
   const g=w.role==='h'?o:w;

   if(o.res[0]===w.res[0]&&o.res[1]===w.res[1]){
    const a=w.res[0];
    const b=w.res[1];

    tx(h,{t:'r',g:rec(h.u,a,b)});
    tx(g,{t:'r',g:rec(g.u,b,a)});

    save();
    prof(h);
    prof(g);

   }else{
    tx(h,{t:'r',g:0});
    tx(g,{t:'r',g:0});
   }

   w.opp=null;
   o.opp=null;
   w.res=o.res=null;
  }
 }
}

/* ---- iniciar servidor ---- */
load().then(()=>{
 roll();

 srv.listen(PORT,()=>{
  console.log('Servidor en puerto '+PORT);
 });
}).catch(e=>{
 console.error('Error iniciando el servidor:',e);
 process.exit(1);
});