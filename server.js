
/* ==========================================================
   PRO SOCCER ONLINE
   Servidor Node.js + WebSocket + PostgreSQL
   PSO ADMIN - GESTION COMPLETA DE JUGADORES
   ========================================================== */

const http=require('http'),
fs=require('fs'),
path=require('path'),
crypto=require('crypto'),
{WebSocketServer}=require('ws');

const PORT=process.env.PORT||3000;
const WEEK=6048e5;
const FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');

const DBURL=process.env.DATABASE_URL;
const ADMIN_USER=process.env.ADMIN_USER;
const ADMIN_PASSWORD=process.env.ADMIN_PASSWORD;

let pool=null;
let db={users:{},last:-1};
let dirty=new Set(),metaDirty=0,tm=0;

/* ---------- PostgreSQL ---------- */

if(DBURL){
 const{Pool}=require('pg');
 const local=/localhost|127\.0\.0\.1/.test(DBURL)||process.env.PGSSL==='off';

 pool=new Pool({
  connectionString:DBURL,
  ssl:local?false:{rejectUnauthorized:false}
 });

 pool.on('error',e=>console.log('pg',e.message));
}

/* Serialización de operaciones */

let dbLock=Promise.resolve();

function locked(fn){
 const run=dbLock.then(fn,fn);
 dbLock=run.catch(()=>{});
 return run;
}

/* ---------- Baneos en memoria ---------- */

const bannedPlayers=new Map();

/* ---------- Cargar datos ---------- */

async function load(){

 if(pool){

  await pool.query(
   'CREATE TABLE IF NOT EXISTS users(id text PRIMARY KEY, data jsonb NOT NULL)'
  );

  await pool.query(
   'CREATE TABLE IF NOT EXISTS meta(k text PRIMARY KEY, v text)'
  );

  await pool.query(`
   CREATE TABLE IF NOT EXISTS admin_rewards(
    id BIGSERIAL PRIMARY KEY,
    request_id text UNIQUE NOT NULL,
    player_id text NOT NULL,
    amount integer NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT NOW()
   )
  `);

  /* Tabla de cuentas baneadas */

  await pool.query(`
   CREATE TABLE IF NOT EXISTS player_bans(
    player_id text PRIMARY KEY,
    reason text NOT NULL DEFAULT '',
    banned_by text NOT NULL DEFAULT 'admin',
    banned_at timestamptz NOT NULL DEFAULT NOW()
   )
  `);

  /* Historial de acciones administrativas */

  await pool.query(`
   CREATE TABLE IF NOT EXISTS admin_actions(
    id BIGSERIAL PRIMARY KEY,
    request_id text UNIQUE NOT NULL,
    player_id text NOT NULL,
    action text NOT NULL,
    amount integer NOT NULL DEFAULT 0,
    reason text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT NOW()
   )
  `);

  const users=await pool.query(
   'SELECT id,data FROM users'
  );

  for(const r of users.rows){
   db.users[r.id]=r.data;
  }

  const m=await pool.query(
   "SELECT v FROM meta WHERE k='last'"
  );

  if(m.rows[0])db.last=+m.rows[0].v;

  /* Recuperar baneos después de cada reinicio */

  const bans=await pool.query(
   'SELECT player_id,reason FROM player_bans'
  );

  bannedPlayers.clear();

  for(const b of bans.rows){
   bannedPlayers.set(b.player_id,{
    reason:b.reason
   });
  }

 }else{

  try{
   db=JSON.parse(fs.readFileSync(FILE,'utf8'));
  }catch(e){}

 }
}

/* ---------- Guardado ---------- */

async function flush(){

 return locked(async()=>{

  if(!pool){

   fs.writeFile(FILE,JSON.stringify(db),()=>{});

   dirty.clear();
   metaDirty=0;
   return;
  }

  const ids=[...dirty];
  const md=metaDirty;

  dirty.clear();
  metaDirty=0;

  try{

   for(const id of ids){

    if(!db.users[id])continue;

    await pool.query(
     `INSERT INTO users(id,data)
      VALUES($1,$2::jsonb)
      ON CONFLICT(id)
      DO UPDATE SET data=EXCLUDED.data`,
     [id,JSON.stringify(db.users[id])]
    );

   }

   if(md){

    await pool.query(
     `INSERT INTO meta(k,v)
      VALUES('last',$1)
      ON CONFLICT(k)
      DO UPDATE SET v=EXCLUDED.v`,
     [String(db.last)]
    );

   }

  }catch(e){

   console.log('Error de base de datos:',e.message);

   ids.forEach(i=>dirty.add(i));

   if(md)metaDirty=1;

   setTimeout(sched,5000);
  }

 });
}

const sched=()=>{
 clearTimeout(tm);
 tm=setTimeout(flush,1500);
};

const touch=u=>{
 dirty.add(u.id);
 sched();
};

process.on('SIGTERM',async()=>{
 await flush();
 process.exit(0);
});

/* ---------- Catálogo de jugadores ---------- */

let sd=20261208;

const rnd=()=>(
 sd=sd*16807%2147483647
)/2147483647;

const pk=a=>a[rnd()*a.length|0];
const cl=(v,a,b)=>Math.max(a,Math.min(b,v));

const FN=[
 'Marco','Luis','Diego','Iván','Andrés','Pablo','Hugo',
 'Sergio','Tomás','Bruno','Leo','Mateo','Nico','Óscar',
 'Rafa','Dani','Álex','Joel','Éric','Kai'
];

const LN=[
 'Silva','Torres','Ríos','Mendoza','Vega','Castro',
 'Navarro','Ortiz','Salas','Duarte','Cruz','Lara',
 'Peña','Rojas','Bravo','Campos','Ferrer','Ibarra',
 'Soto','Aguirre'
];

const POS=[
 'POR','DEF','DEF','DEF','MED','MED','MED','DEL','EI','ED'
];

const CAT=[
 {
  id:0,
n:'Rubén Parra',
num:19,
pos:'EI',
ovr:99,
price:50000,
photo:'/ruben-parra.jpg',
st:{RIT:99,TIR:97,PAS:95,REG:99,DEF:62,FIS:88}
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
   30,98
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
CAT.push({
 id:61,
 n:'Arturo Aguilar',
 num:4,
 pos:'DEF',
 ovr:88,
 price:25000,
 photo:'/arturo-aguilar.jpg',
 st:{
  RIT:82,
  TIR:65,
  PAS:84,
  REG:78,
  DEF:90,
  FIS:89
 }
});
CAT.sort((a,b)=>b.ovr-a.ovr);

/* ---------- Alineaciones ---------- */

const ACC={
 POR:['POR'],
 DEF:['DEF'],
 EI:['EI','MED'],
 MED:['MED'],
 ED:['ED','MED'],
 DEL:['DEL','EI','ED']
};

const SL=[
 'POR','DEF','DEF','DEF','DEF',
 'EI','MED','MED','ED','DEL','DEL'
];

function place(u,c){

 const i=SL.findIndex((s,i)=>
  u.xi[i]<0&&ACC[s].includes(c.pos)
 );

 if(i>=0){
  u.xi[i]=c.id;
  return;
 }

 const j=u.bn.indexOf(-1);
 if(j>=0)u.bn[j]=c.id;
}

function ensure(u){

 if(!Array.isArray(u.owned))u.owned=[];
 if(!Array.isArray(u.titles))u.titles=[];
 if(!Array.isArray(u.notes))u.notes=[];

 if(!u.xi||u.xi.length!==11){

  u.xi=Array(11).fill(-1);
  u.bn=Array(7).fill(-1);

  u.owned
   .map(i=>CAT.find(c=>c.id===i))
   .filter(Boolean)
   .sort((a,b)=>b.ovr-a.ovr)
   .forEach(c=>place(u,c));

 }

 if(!u.bn||u.bn.length!==7){
  u.bn=Array(7).fill(-1);
 }
}

/* ---------- Liga semanal ---------- */

const sid=()=>Math.floor(Date.now()/WEEK);
const gd=s=>s.gf-s.ga;

const blank=()=>({
 s:sid(),pts:0,w:0,d:0,l:0,gf:0,ga:0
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

   touch(u);

   if(i===0){

    u.titles.push({
     s:db.last,
     n:'Liga Mundial'
    });

    u.coins+=5000;

    u.notes.push(
     '🏆 ¡Campeón de la Liga '+db.last+'! +5000 monedas'
    );

   }

   if(i<20){

    u.q=s;

    u.notes.push(
     '⭐ Clasificaste a la Champions League (próximamente)'
    );

   }

  });

 }

 db.last=s;
 metaDirty=1;
 sched();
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

/* ---------- Sesiones administrativas ---------- */

const adminSessions=new Map();
const ADMIN_SESSION_MS=8*60*60*1000;
const loginAttempts=new Map();

function sendJSON(r,status,data){

 r.writeHead(status,{
  'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store'
 });

 r.end(JSON.stringify(data));
}

function readBody(req){

 return new Promise((resolve,reject)=>{

  let raw='';

  req.on('data',chunk=>{

   raw+=chunk;

   if(raw.length>10000){
    reject(new Error('Solicitud demasiado grande'));
    req.destroy();
   }

  });

  req.on('end',()=>{

   try{
    resolve(JSON.parse(raw||'{}'));
   }catch(e){
    reject(new Error('JSON inválido'));
   }

  });

  req.on('error',reject);

 });
}

function safeEqual(a,b){

 const x=Buffer.from(String(a??''));
 const y=Buffer.from(String(b??''));

 return x.length===y.length&&
  crypto.timingSafeEqual(x,y);
}

function sameOrigin(req){

 const origin=req.headers.origin;

 if(!origin)return false;

 try{
  return new URL(origin).host===req.headers.host;
 }catch(e){
  return false;
 }
}

function getAdminToken(req){

 const cookie=String(req.headers.cookie||'');
 const match=cookie.match(/(?:^|;\s*)pso_admin=([a-f0-9]+)/);

 return match?match[1]:null;
}

function getAdminSession(req){

 const token=getAdminToken(req);
 if(!token)return false;

 const session=adminSessions.get(token);
 if(!session)return false;

 if(session.expires<Date.now()){
  adminSessions.delete(token);
  return false;
 }

 return true;
}

function validRequestId(id){
 return /^[a-f0-9-]{20,64}$/i.test(String(id||''));
}

/* ---------- Jugadores conectados ---------- */

const onlinePlayers=new Map();

/* ---------- Funciones administrativas ---------- */

function playerInfo(id){

 const u=db.users[id];
 if(!u)return null;

 ensure(u);

 return {
  id:u.id,
  name:String(u.name||'Jugador'),
  coins:Number(u.coins)||0,
  ownedCount:u.owned.length,
  titlesCount:u.titles.length,
  titles:u.titles,
  online:onlinePlayers.has(id),
  banned:bannedPlayers.has(id),
  banReason:bannedPlayers.get(id)?.reason||''
 };
}

async function changeCoins(id,amount,reason,requestId,action){

 if(!pool){
  return {
   status:503,
   error:'PostgreSQL no está conectado'
  };
 }

 const client=await pool.connect();

 try{

  return await locked(async()=>{

   await client.query('BEGIN');

   const live=db.users[id];

   if(!live){
    await client.query('ROLLBACK');
    return {
     status:404,
     error:'Jugador no encontrado'
    };
   }

   await client.query(
    `INSERT INTO users(id,data)
     VALUES($1,$2::jsonb)
     ON CONFLICT(id)
     DO UPDATE SET data=EXCLUDED.data`,
    [id,JSON.stringify(live)]
   );

   const current=await client.query(
    'SELECT data FROM users WHERE id=$1 FOR UPDATE',
    [id]
   );

   if(!current.rows.length){
    await client.query('ROLLBACK');
    return {
     status:404,
     error:'Jugador no encontrado en PostgreSQL'
    };
   }

   const data=current.rows[0].data;
   const oldCoins=Number(data.coins)||0;
   const newCoins=oldCoins+amount;

   if(!Number.isSafeInteger(newCoins)||newCoins<0){
    await client.query('ROLLBACK');
    return {
     status:400,
     error:'El saldo no puede ser negativo o inválido'
    };
   }

   if(action==='grant'){

    const inserted=await client.query(
     `INSERT INTO admin_rewards(
       request_id,player_id,amount,reason
      )
      VALUES($1,$2,$3,$4)
      ON CONFLICT(request_id) DO NOTHING
      RETURNING id`,
     [requestId,id,amount,reason]
    );

    if(!inserted.rowCount){
     await client.query('ROLLBACK');
     return {
      status:409,
      error:'Esta operación ya fue procesada'
     };
    }

   }else{

    const inserted=await client.query(
     `INSERT INTO admin_actions(
       request_id,player_id,action,amount,reason
      )
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(request_id) DO NOTHING
      RETURNING id`,
     [requestId,id,'remove_coins',amount,reason]
    );

    if(!inserted.rowCount){
     await client.query('ROLLBACK');
     return {
      status:409,
      error:'Esta operación ya fue procesada'
     };
    }

   }

   const next={
    ...data,
    coins:newCoins
   };

   await client.query(
    'UPDATE users SET data=$2::jsonb WHERE id=$1',
    [id,JSON.stringify(next)]
   );

   await client.query('COMMIT');

   Object.assign(live,next);
   touch(live);

   return {
    status:200,
    coins:newCoins,
    oldCoins
   };

  });

 }catch(e){

  try{
   await client.query('ROLLBACK');
  }catch(x){}

  console.log('Error modificando monedas:',e.message);

  throw e;

 }finally{
  client.release();
 }
}

/* ---------- Servidor HTTP ---------- */

const MIME={
 '.html':'text/html; charset=utf-8',
 '.js':'text/javascript; charset=utf-8',
 '.jpg':'image/jpeg',
 '.jpeg':'image/jpeg',
 '.png':'image/png',
 '.webp':'image/webp'
};

const srv=http.createServer(async(q,r)=>{

 const url=new URL(q.url,'http://localhost');
 const route=url.pathname;

 try{

  /* Página administrativa */

  if(route==='/admin'||route==='/admin.html'){

   if(q.method!=='GET'){
    r.writeHead(405);
    return r.end();
   }

   fs.readFile(
    path.join(__dirname,'admin.html'),
    (e,d)=>{

     if(e){
      r.writeHead(404);
      return r.end('No se encontró admin.html');
     }

     r.writeHead(200,{
      'Content-Type':'text/html; charset=utf-8',
      'Cache-Control':'no-store'
     });

     r.end(d);
    }
   );

   return;
  }

  /* Inicio de sesión */

  if(route==='/api/admin/login'&&q.method==='POST'){

   if(!ADMIN_USER||!ADMIN_PASSWORD){
    return sendJSON(r,503,{
     error:'Falta configurar ADMIN_USER y ADMIN_PASSWORD en Render'
    });
   }

   if(!sameOrigin(q)){
    return sendJSON(r,403,{
     error:'Origen no permitido'
    });
   }

   const ip=q.socket.remoteAddress||'unknown';

   const attempt=loginAttempts.get(ip)||{
    count:0,
    time:Date.now()
   };

   if(Date.now()-attempt.time>10*60*1000){
    attempt.count=0;
    attempt.time=Date.now();
   }

   if(attempt.count>=8){
    return sendJSON(r,429,{
     error:'Demasiados intentos. Espera 10 minutos.'
    });
   }

   const body=await readBody(q);

   if(
    !safeEqual(body.username,ADMIN_USER)||
    !safeEqual(body.password,ADMIN_PASSWORD)
   ){

    attempt.count++;
    loginAttempts.set(ip,attempt);

    return sendJSON(r,401,{
     error:'Usuario o contraseña incorrectos'
    });

   }

   loginAttempts.delete(ip);

   const token=crypto.randomBytes(32).toString('hex');

   adminSessions.set(token,{
    expires:Date.now()+ADMIN_SESSION_MS
   });

   r.writeHead(200,{
    'Content-Type':'application/json',
    'Cache-Control':'no-store',
    'Set-Cookie':
     'pso_admin='+token+
     '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800'
   });

   return r.end(JSON.stringify({ok:true}));
  }

  /* Rutas protegidas */

  if(route.startsWith('/api/admin/')){

   if(!getAdminSession(q)){
    return sendJSON(r,401,{
     error:'Inicia sesión como administrador'
    });
   }

   /* Cerrar sesión */

   if(route==='/api/admin/logout'&&q.method==='POST'){

    if(!sameOrigin(q)){
     return sendJSON(r,403,{
      error:'Origen no permitido'
     });
    }

    const token=getAdminToken(q);
    if(token)adminSessions.delete(token);

    r.writeHead(200,{
     'Content-Type':'application/json',
     'Set-Cookie':
      'pso_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'
    });

    return r.end('{"ok":true}');
   }

   /* Buscar perfil */

   if(route==='/api/admin/player'&&q.method==='GET'){

    const id=String(
     url.searchParams.get('id')||''
    ).slice(0,40);

    const info=playerInfo(id);

    if(!info){
     return sendJSON(r,404,{
      error:'No se encontró ese jugador'
     });
    }

    return sendJSON(r,200,info);
   }

   /* Lista de jugadores conectados */

   if(route==='/api/admin/online'&&q.method==='GET'){

    const rows=[];

    for(const [id] of onlinePlayers){
     const info=playerInfo(id);
     if(info)rows.push(info);
    }

    return sendJSON(r,200,{
     total:rows.length,
     rows
    });
   }

   /* Lista de jugadores registrados */

   if(route==='/api/admin/players'&&q.method==='GET'){

    const search=String(
     url.searchParams.get('q')||''
    ).trim().toLowerCase().slice(0,60);

    const page=Math.max(
     1,
     Number(url.searchParams.get('page'))||1
    );

    const limit=cl(
     Number(url.searchParams.get('limit'))||50,
     1,
     100
    );

    let rows=Object.keys(db.users).map(id=>playerInfo(id));

    if(search){

     rows=rows.filter(p=>
      p.id.toLowerCase().includes(search)||
      p.name.toLowerCase().includes(search)
     );

    }

    rows.sort((a,b)=>
     a.name.localeCompare(b.name)
    );

    const total=rows.length;
    const start=(page-1)*limit;

    return sendJSON(r,200,{
     total,
     page,
     limit,
     pages:Math.ceil(total/limit),
     rows:rows.slice(start,start+limit)
    });
   }

   /* Entregar monedas */

   if(route==='/api/admin/reward'&&q.method==='POST'){

    if(!sameOrigin(q)){
     return sendJSON(r,403,{
      error:'Origen no permitido'
     });
    }

    const body=await readBody(q);

    const id=String(body.id||'').slice(0,40);
    const amount=Number(body.amount);

    const reason=String(
     body.reason||'Recompensa administrativa'
    ).trim().slice(0,100);

    const requestId=String(body.requestId||'');

    if(
     !id||
     !Number.isSafeInteger(amount)||
     amount<1||
     amount>1000000
    ){
     return sendJSON(r,400,{
      error:'ID o cantidad inválidos'
     });
    }

    if(!validRequestId(requestId)){
     return sendJSON(r,400,{
      error:'Identificador de operación inválido'
     });
    }

    const result=await changeCoins(
     id,
     amount,
     reason||'Recompensa administrativa',
     requestId,
     'grant'
    );

    if(result.status!==200){
     return sendJSON(r,result.status,{
      error:result.error
     });
    }

    const playerSocket=onlinePlayers.get(id);

    if(playerSocket)prof(playerSocket);

    return sendJSON(r,200,{
     ok:true,
     message:'Recompensa entregada correctamente',
     coins:result.coins
    });
   }

   /* Quitar monedas */

   if(route==='/api/admin/remove-coins'&&q.method==='POST'){

    if(!sameOrigin(q)){
     return sendJSON(r,403,{
      error:'Origen no permitido'
     });
    }

    const body=await readBody(q);

    const id=String(body.id||'').slice(0,40);
    const amount=Number(body.amount);

    const reason=String(
     body.reason||'Retiro administrativo'
    ).trim().slice(0,100);

    const requestId=String(body.requestId||'');

    if(
     !id||
     !Number.isSafeInteger(amount)||
     amount<1||
     amount>1000000
    ){
     return sendJSON(r,400,{
      error:'ID o cantidad inválidos'
     });
    }

    if(!validRequestId(requestId)){
     return sendJSON(r,400,{
      error:'Identificador de operación inválido'
     });
    }

    const result=await changeCoins(
     id,
     -amount,
     reason||'Retiro administrativo',
     requestId,
     'remove'
    );

    if(result.status!==200){
     return sendJSON(r,result.status,{
      error:result.error
     });
    }

    const playerSocket=onlinePlayers.get(id);

    if(playerSocket)prof(playerSocket);

    return sendJSON(r,200,{
     ok:true,
     message:'Monedas retiradas correctamente',
     coins:result.coins
    });
   }

   
   /* Banear jugador */

   if(route==='/api/admin/ban'&&q.method==='POST'){

    if(!sameOrigin(q)){
     return sendJSON(r,403,{
      error:'Origen no permitido'
     });
    }

    if(!pool){
     return sendJSON(r,503,{
      error:'PostgreSQL no está conectado'
     });
    }

    const body=await readBody(q);

    const id=String(body.id||'').slice(0,40);

    const reason=String(
     body.reason||'Cuenta suspendida por administración'
    ).trim().slice(0,200);

    const requestId=String(body.requestId||'');

    if(!id||!db.users[id]){
     return sendJSON(r,404,{
      error:'Jugador no encontrado'
     });
    }

    if(!validRequestId(requestId)){
     return sendJSON(r,400,{
      error:'Identificador de operación inválido'
     });
    }

    const result=await locked(async()=>{

     const client=await pool.connect();

     try{

      await client.query('BEGIN');

      const inserted=await client.query(
       `INSERT INTO admin_actions(
         request_id,player_id,action,amount,reason
        )
        VALUES($1,$2,'ban',0,$3)
        ON CONFLICT(request_id) DO NOTHING
        RETURNING id`,
       [requestId,id,reason]
      );

      if(!inserted.rowCount){
       await client.query('ROLLBACK');
       return {
        status:409,
        error:'Esta operación ya fue procesada'
       };
      }

      await client.query(
       `INSERT INTO player_bans(
         player_id,reason,banned_by
        )
        VALUES($1,$2,$3)
        ON CONFLICT(player_id)
        DO UPDATE SET
         reason=EXCLUDED.reason,
         banned_by=EXCLUDED.banned_by,
         banned_at=NOW()`,
       [id,reason,ADMIN_USER||'admin']
      );

      await client.query('COMMIT');

      bannedPlayers.set(id,{reason});

      return {status:200};

     }catch(e){

      try{
       await client.query('ROLLBACK');
      }catch(x){}

      throw e;

     }finally{
      client.release();
     }

    });

    if(result.status!==200){
     return sendJSON(r,result.status,{
      error:result.error
     });
    }

    const playerSocket=onlinePlayers.get(id);

    if(playerSocket){

     tx(playerSocket,{
      t:'banned',
      reason
     });

     playerSocket.close(4003,'Cuenta suspendida');
    }

    return sendJSON(r,200,{
     ok:true,
     message:'Jugador baneado correctamente'
    });
   }

   /* Desbanear jugador */

   if(route==='/api/admin/unban'&&q.method==='POST'){

    if(!sameOrigin(q)){
     return sendJSON(r,403,{
      error:'Origen no permitido'
     });
    }

    if(!pool){
     return sendJSON(r,503,{
      error:'PostgreSQL no está conectado'
     });
    }

    const body=await readBody(q);

    const id=String(body.id||'').slice(0,40);
    const requestId=String(body.requestId||'');

    if(!id){
     return sendJSON(r,400,{
      error:'ID inválido'
     });
    }

    if(!validRequestId(requestId)){
     return sendJSON(r,400,{
      error:'Identificador de operación inválido'
     });
    }

    const result=await locked(async()=>{

     const client=await pool.connect();

     try{

      await client.query('BEGIN');

      const inserted=await client.query(
       `INSERT INTO admin_actions(
         request_id,player_id,action,amount,reason
        )
        VALUES($1,$2,'unban',0,'Cuenta desbaneada')
        ON CONFLICT(request_id) DO NOTHING
        RETURNING id`,
       [requestId,id]
      );

      if(!inserted.rowCount){
       await client.query('ROLLBACK');
       return {
        status:409,
        error:'Esta operación ya fue procesada'
       };
      }

      await client.query(
       'DELETE FROM player_bans WHERE player_id=$1',
       [id]
      );

      await client.query('COMMIT');

      bannedPlayers.delete(id);

      return {status:200};

     }catch(e){

      try{
       await client.query('ROLLBACK');
      }catch(x){}

      throw e;

     }finally{
      client.release();
     }

    });

    if(result.status!==200){
     return sendJSON(r,result.status,{
      error:result.error
     });
    }

    return sendJSON(r,200,{
     ok:true,
     message:'Jugador desbaneado correctamente'
    });
   }

   /* Historial de operaciones */

   if(route==='/api/admin/history'&&q.method==='GET'){

    if(!pool){
     return sendJSON(r,503,{
      error:'PostgreSQL no está conectado'
     });
    }

    const result=await pool.query(`
     SELECT *
     FROM (
      SELECT
       r.player_id,
       COALESCE(u.data->>'name',r.player_id) AS player_name,
       'grant' AS action,
       r.amount,
       r.reason,
       r.created_at
      FROM admin_rewards r
      LEFT JOIN users u ON u.id=r.player_id

      UNION ALL

      SELECT
       a.player_id,
       COALESCE(u.data->>'name',a.player_id) AS player_name,
       a.action,
       a.amount,
       a.reason,
       a.created_at
      FROM admin_actions a
      LEFT JOIN users u ON u.id=a.player_id
     ) history
     ORDER BY created_at DESC
     LIMIT 100
    `);

    return sendJSON(r,200,{
     rows:result.rows
    });
   }

   return sendJSON(r,404,{
    error:'Ruta administrativa no encontrada'
   });

  }

  /* ---------- Archivos normales del juego ---------- */

  let n=route;

  if(n==='/')n='/index.html';

  if(![
 '/index.html',
 '/three.min.js',
 '/ruben-parra.jpg',
 '/arturo-aguilar.jpg'
].includes(n)){
  

  fs.readFile(
   path.join(__dirname,n),
   (e,d)=>{

    if(e){
     r.writeHead(404);
     return r.end();
    }

    r.writeHead(200,{
     'Content-Type':MIME[path.extname(n)],
     'Cache-Control':
      n==='/index.html'
       ?'no-cache'
       :'public,max-age=86400'
    });

    r.end(d);
   }
  );

 }catch(e){

  console.log('Error HTTP:',e.message);

  if(!r.headersSent){
   sendJSON(r,500,{
    error:'Error interno del servidor'
   });
  }else{
   r.end();
  }

 }

});

/* ---------- WebSocket ---------- */

const wss=new WebSocketServer({server:srv});
let wait=null;

const tx=(w,o)=>{

 if(w&&w.readyState===1){
  w.send(JSON.stringify(o));
 }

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
   notes:u.notes,
   xi:u.xi,
   bn:u.bn
  },
  cat:CAT,
  s:sid()
 });

 if(u.notes.length){
  u.notes=[];
  touch(u);
 }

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

  if(w.u&&onlinePlayers.get(w.u.id)===w){
   onlinePlayers.delete(w.u.id);
  }

  if(wait===w)wait=null;

  if(w.opp){
   tx(w.opp,{t:'left'});
   w.opp.opp=null;
  }

 });

});

function hd(w,d){

 if(d.t==='hello'){

  const id=String(d.id||'').slice(0,40);

  if(!id)return;

  if(bannedPlayers.has(id)){

   tx(w,{
    t:'banned',
    reason:bannedPlayers.get(id).reason
   });

   w.close(4003,'Cuenta suspendida');

   return;
  }

  roll();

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

  const previous=onlinePlayers.get(id);

  if(previous&&previous!==w){
   previous.close(4001,'Nueva sesión iniciada');
  }

  w.u=u;

  onlinePlayers.set(id,w);

  ensure(u);
  touch(u);
  prof(w);

  return;
 }

 const u=w.u;
 if(!u)return;

 if(bannedPlayers.has(u.id)){
  w.close(4003,'Cuenta suspendida');
  return;
 }

 if(d.t==='buy'){

  const c=CAT.find(c=>c.id===d.pid);

  if(!c||u.owned.includes(c.id))return;

  if(u.coins<c.price){

   return tx(w,{
    t:'err',
    m:'Monedas insuficientes'
   });

  }

  u.coins-=c.price;
  u.owned.push(c.id);
  place(u,c);

  touch(u);
  prof(w);
 }

 else if(d.t==='lu'){

  const xi=Array.isArray(d.xi)?d.xi.slice(0,11):[];
  const bn=Array.isArray(d.bn)?d.bn.slice(0,7):[];

  const al=xi.concat(bn).filter(v=>v>=0);

  if(
   xi.length===11&&
   bn.length===7&&
   xi.concat(bn).every(v=>v===-1||u.owned.includes(v))&&
   new Set(al).size===al.length
  ){

   u.xi=xi;
   u.bn=bn;

   touch(u);
  }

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

  if(
   wait&&
   wait!==w&&
   wait.readyState===1&&
   wait.u.id!==u.id
  ){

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
    xi:x.u.xi
   });

   tx(h,{
    t:'m',
    r:'h',
    opp:inf(w)
   });

   tx(w,{
    t:'m',
    r:'g',
    opp:inf(h)
   });

  }else{

   wait=w;

  }

 }

 else if(d.t==='as'){

  w.aiT=Date.now();

 }

 else if(d.t==='ai'&&Array.isArray(d.s)){

  const ok=w.aiT&&Date.now()-w.aiT>=150000;

  w.aiT=0;

  let g=0;

  if(ok){

   const a=d.s[0]|0;
   const b=d.s[1]|0;

   g=Math.min(
    70,
    (a>b?40:a===b?20:5)+Math.min(a,3)*10
   );

   u.coins+=g;

   touch(u);
   prof(w);
  }

  tx(w,{
   t:'r',
   g
  });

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

  w.res=[
   d.s[0]|0,
   d.s[1]|0
  ];

  const o=w.opp;

  if(o.res){

   const h=w.role==='h'?w:o;
   const g=w.role==='h'?o:w;

   if(
    o.res[0]===w.res[0]&&
    o.res[1]===w.res[1]
   ){

    const a=w.res[0];
    const b=w.res[1];

    tx(h,{
     t:'r',
     g:rec(h.u,a,b)
    });

    tx(g,{
     t:'r',
     g:rec(g.u,b,a)
    });

    touch(h.u);
    touch(g.u);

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

/* ---------- Iniciar servidor ---------- */

load().then(()=>{

 roll();

 srv.listen(PORT,()=>{

  console.log('Servidor en puerto '+PORT);
  console.log('PostgreSQL:',pool?'conectado':'no configurado');
  console.log('Panel administrativo: /admin');
  console.log('Jugadores baneados:',bannedPlayers.size);

 });

}).catch(e=>{

 console.error('Error iniciando servidor:',e);
 process.exit(1);

});

    
