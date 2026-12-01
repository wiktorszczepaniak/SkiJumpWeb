import * as gateCrypto from 'node:crypto';
import {onlineApi} from './telemark-rooms.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,randomInt} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {HILLS,getHill} from '@wieslawsoltes/ski-hills';
import {JumpSimulation,FIXED_DT} from '@wieslawsoltes/ski-physics';
import {Competition,normalizePlayer} from '@wieslawsoltes/ski-competition';
const root=fileURLToPath(new URL('../dist/',import.meta.url)), rooms=new Map();
const code=()=>randomBytes(3).toString('hex').toUpperCase(), token=()=>randomBytes(24).toString('hex');
const fail=(s)=>{throw Error(s)};
const name=v=>String(v||'').trim().replace(/[<>\x00-\x1f]/g,'').slice(0,22)||fail('Podaj nick.');
const roomFor=c=>rooms.get(String(c||'').toUpperCase())||fail('Nie znaleziono pokoju.');
function add(r,n){if(r.cup||r.players.length>=10)fail('Pokój pełny lub konkurs już trwa.');if(r.players.some(p=>p.name.toLowerCase()===n.toLowerCase()))fail('Nick jest zajęty.');const id=token().slice(0,16),secret=token();r.players.push(normalizePlayer({id,name:n},r.players.length));r.tokens.set(secret,id);return {code:r.code,token:secret,id};}
function advance(r,result){r.cup.submit(result);r.attempt=null;r.live=null;r.serial++;r.turnSince=Date.now();if(r.cup.status==='event-complete'&&r.cup.eventIndex===r.cup.hills.length-1)r.cup.nextEvent();}
function dq(r){const sim=new JumpSimulation(r.cup.hill,r.cup.options());sim.disqualify();advance(r,sim.result);}
function expire(r){if(r.cup?.status==='running'&&Date.now()-r.turnSince>(r.attempt?90000:60000))dq(r);}
function view(r,id){expire(r);let c=r.cup;return {code:r.code,id,host:r.host,players:r.players,hills:r.hills,status:c?.status||'lobby',serial:r.serial,current:c?.current()?.id||null,round:c?.round||1,event:c?.eventIndex||0,rows:c?.rows()||[],standings:c?.standings()||[],live:r.live,attempt:!!r.attempt,options:c?.status==='running'?c.options():null,remaining:c?.status==='running'?Math.max(0,Math.ceil(((r.attempt?90000:60000)-(Date.now()-r.turnSince))/1000)):0};}
const actions=new Set(['start','takeoff','telemark','parallel','left-foot','right-foot']);
export function verifyJump(hill,options,trace,ticks){if(!Array.isArray(trace)||trace.length>18000||!Number.isInteger(ticks)||ticks<1||ticks>14400)fail('Nieprawidłowy zapis skoku.');let sim=new JumpSimulation(hill,options),i=0,last=-1;for(const e of trace){if(!Array.isArray(e)||e.length!==3||!Number.isInteger(e[0])||e[0]<last||e[0]<0||e[0]>=ticks||!(e[1]==='c'&&actions.has(e[2])||e[1]==='l'&&Number.isFinite(e[2])&&Math.abs(e[2])<=100))fail('Nieprawidłowe sterowanie.');last=e[0];}for(let t=0;t<ticks;t++){while(i<trace.length&&trace[i][0]===t){const [,k,v]=trace[i++];if(k==='c')sim.command(v);else sim.control(v);}sim.step(FIXED_DT);if(sim.state.phase==='finished')break;}if(!sim.result||i!==trace.length)fail('Nieukończony skok.');return sim.result;}
function api(a,b){if(a==='create'){if(rooms.size>=200)fail('Limit pokojów. Spróbuj później.');let c;do{c=code()}while(rooms.has(c));const r={code:c,players:[],tokens:new Map(),hills:['pol','fin','slo'],cup:null,serial:0,updated:Date.now()};const p=add(r,name(b.name));r.host=p.id;rooms.set(c,r);return p;}
 const r=roomFor(b.code);if(a==='join')return add(r,name(b.name));const id=r.tokens.get(b.token);if(!id)fail('Sesja wygasła.');r.updated=Date.now();expire(r);const host=id===r.host;
 if(a==='state')return view(r,id);
 if(a==='leave'){if(!r.cup){r.players=r.players.filter(p=>p.id!==id);r.tokens.delete(b.token);if(!r.players.length)rooms.delete(r.code);else if(host)r.host=r.players[0].id;}return {ok:true};}
 if(a==='start'){if(!host||r.cup||r.players.length<2)fail('Potrzeba co najmniej dwóch graczy.');if(!Array.isArray(b.hills)||!b.hills.length||b.hills.length>32||b.hills.some(h=>!HILLS.some(x=>x.id===h)))fail('Wybierz od 1 do 32 skoczni.');r.hills=b.hills.slice();r.cup=new Competition({mode:'world',hills:r.hills,players:r.players,seed:randomInt(1,100000000),rules:'dsj210',windStrength:1});r.serial++;r.turnSince=Date.now();return view(r,id);}
 if(a==='next'){if(!host||r.cup?.status!=='event-complete')fail('Nie można jeszcze kontynuować.');r.cup.nextEvent();r.serial++;r.turnSince=Date.now();return view(r,id);}
 if(!r.cup||r.cup.current()?.id!==id||b.serial!==r.serial)fail('To nie jest Twoja kolej.');
 if(a==='begin'){if(r.attempt)fail('Skok już rozpoczęty.');r.attempt=token();r.turnSince=Date.now();return {attempt:r.attempt,options:r.cup.options(),hill:r.cup.hill.id};}
 if(!r.attempt||b.attempt!==r.attempt)fail('Nieprawidłowa próba.');
 if(a==='live'){const s=b.snapshot;if(s&&typeof s==='object'&&['gate','inrun','flight','runout','finished'].includes(s.phase)&&['x','y','time','pitch','wind','distance'].every(k=>Number.isFinite(s[k]))){r.live={state:s,player:id,serial:r.serial};}return {ok:true};}
 if(a==='finish'){const result=verifyJump(r.cup.hill,r.cup.options(),b.trace,b.ticks);if(Date.now()-r.turnSince+2000<b.ticks/120*1000)fail('Zapis skoku jest zbyt szybki.');advance(r,result);return {result,state:view(r,id)};}
 fail('Nieznana operacja.');
}

/* GRAHUBA_ACCESS_GATE_V1: independent server-side access control */
const grahubaGate=(()=>{
 const code=process.env.GRAHUBA_ACCESS_CODE||'';
 const key=gateCrypto.randomBytes(32),cookieName='grahuba_access';
 let failures=0, resetAt=0;
 const sign=v=>gateCrypto.createHmac('sha256',key).update(v).digest('hex');
 const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&gateCrypto.timingSafeEqual(x,y)};
 function authorized(req){
  if(!code)return true;
  const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'';
  const [expires,nonce,mac,...rest]=raw.split('.');
  return !rest.length&&/^\d{13}$/.test(expires||'')&&Number(expires)>Date.now()&&/^[a-f0-9]{32}$/.test(nonce||'')&&/^[a-f0-9]{64}$/.test(mac||'')&&equal(mac,sign(expires+'.'+nonce));
 }
 const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function nextPath(raw){
  if(typeof raw!=='string'||raw.length>2048||!raw.startsWith('/')||raw.startsWith('//')||/[\r\n\\]/.test(raw))return '/';
  try{const u=new URL(raw,'http://grahuba.local');if(u.origin!=='http://grahuba.local'||u.pathname.startsWith('//')||u.pathname.startsWith('/__grahuba/'))return '/';return u.pathname+u.search}catch{return '/'}
 }
 const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
 function page(res,next,status=200,message=''){
  res.writeHead(status,{...headers,'Content-Type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="pl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GRAHUBA BUBA | Prywatna rozgrywka</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at top,#301722,#0b0b0e 60%);color:#fff;font:16px system-ui,sans-serif}main{width:min(420px,calc(100% - 32px));padding:32px;background:#17171d;border:1px solid #ffffff20;border-radius:16px;box-shadow:0 20px 70px #0008}b{color:#fa3754;letter-spacing:2px;font-size:12px}h1{font-size:30px;margin:12px 0}p,label{color:#bbb}input,button{display:block;width:100%;margin:12px 0;padding:14px;border:1px solid #ffffff40;border-radius:7px;font:inherit}input{background:#0b0b0e;color:#fff;letter-spacing:4px}button{background:white;color:#111;font-weight:800;cursor:pointer}small{color:#ff8597}</style><main><b>GRAHUBA BUBA</b><h1>Podaj hasło</h1><p>Prywatna rozgrywka dla zaproszonych graczy.</p><form method="post" action="/__grahuba/login"><input type="hidden" name="next" value="'+esc(next)+'"><label for="password">Kod dostępu</label><input id="password" name="password" type="password" inputmode="numeric" autocomplete="off" required autofocus><small role="alert">'+esc(message)+'</small><button type="submit">▶ GRAJ</button></form></main></html>');
 }
 function http(req,res){
  if(!code)return false;
  const u=new URL(req.url,'http://grahuba.local');
  if((req.method==='GET'||req.method==='HEAD')&&['/health','/healthz'].includes(u.pathname))return false;
  if(u.pathname==='/__grahuba/login'){
   if(req.method!=='POST'){res.writeHead(405,headers);res.end();return true}
   if(req.headers['sec-fetch-site']==='cross-site'){res.writeHead(403,headers);res.end();return true}
   if(Date.now()>resetAt){failures=0;resetAt=Date.now()+60000}
   if(failures>=8){page(res,'/',429,'Za dużo prób. Spróbuj za minutę.');return true}
   let body='',tooLarge=false;
   req.setEncoding('utf8');
   req.on('data',chunk=>{if(tooLarge)return;body+=chunk;if(body.length>2048){tooLarge=true;body='';res.writeHead(413,headers);res.end()}});
   req.on('end',()=>{if(tooLarge)return;const form=new URLSearchParams(body);const next=nextPath(form.get('next'));
    if(failures>=8){page(res,next,429,'Za dużo prób. Spróbuj za minutę.');return}
    if(!equal(form.get('password')||'',code)){failures++;page(res,next,401,'Nieprawidłowe hasło.');return}
    const value=(Date.now()+43200000)+'.'+gateCrypto.randomBytes(16).toString('hex');
    res.writeHead(303,{...headers,Location:next,'Set-Cookie':cookieName+'='+value+'.'+sign(value)+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200'});res.end();
   });
   req.on('error',()=>{if(!res.headersSent)res.writeHead(400,headers);if(!res.writableEnded)res.end()});
   return true;
  }
  if(authorized(req))return false;
  if(req.method==='GET'&&(u.pathname==='/'||u.pathname.endsWith('.html')||(req.headers.accept||'').includes('text/html')||req.headers['sec-fetch-mode']==='navigate'))page(res,nextPath(req.url));
  else{res.writeHead(401,{...headers,'Content-Type':'text/plain; charset=utf-8'});res.end('Podaj hasło na stronie gry.')}
  return true;
 }
 return {http,authorized};
})();

const types={'.mp4':'video/mp4','.mp3':'audio/mpeg','.png':'image/png','.gz':'application/gzip','.json':'application/json; charset=utf-8','.txt':'text/plain; charset=utf-8','.mjs':'text/plain; charset=utf-8','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
async function handle(req,res){try{const u=new URL(req.url,'http://localhost');if(u.pathname.startsWith('/api/telemark/')){if(req.method!=='POST'){res.writeHead(405);return res.end();}let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>900000)throw Error('Za duże żądanie.');}const result=await onlineApi(u.pathname.slice(14),JSON.parse(raw||'{}'));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(result));}if(u.pathname.startsWith('/api/')){if(fs.existsSync(path.join(root,'telemark-build.json'))){res.writeHead(410,{'Content-Type':'application/json'});return res.end(JSON.stringify({error:'Multiplayer wstrzymany na czas testow fizyki.'}));}if(req.method!=='POST'){res.writeHead(405);return res.end();}let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>900000)fail('Za duże żądanie.');}let result=api(u.pathname.slice(5),JSON.parse(raw||'{}'));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify(result));}if(u.pathname==='/health'){res.writeHead(200);return res.end('ok');}const f=path.resolve(root,'.'+decodeURIComponent(u.pathname==='/'?'/index.html':u.pathname));if(!f.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile()){res.writeHead(404);return res.end('Not found');}if(path.extname(f)==='.mp4'){const size=fs.statSync(f).size,headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'};const range=req.headers.range;if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);let start=m&&m[1]?Number(m[1]):m&&m[2]?Math.max(0,size-Number(m[2])):NaN;let end=m&&m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=size){res.writeHead(416,{...headers,'Content-Range':'bytes */'+size});return res.end();}res.writeHead(206,{...headers,'Content-Range':'bytes '+start+'-'+end+'/'+size,'Content-Length':end-start+1});if(req.method==='HEAD')return res.end();return fs.createReadStream(f,{start,end}).pipe(res);}res.writeHead(200,{...headers,'Content-Length':size});if(req.method==='HEAD')return res.end();return fs.createReadStream(f).pipe(res);}res.writeHead(200,{'Content-Type':types[path.extname(f)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});fs.createReadStream(f).pipe(res);}catch(e){if(!res.headersSent)res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:e.message}));}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){http.createServer((req,res)=>{if(!grahubaGate.http(req,res))return handle(req,res)}).listen(Number(process.env.PORT)||4173,'0.0.0.0');setInterval(()=>{for(const [c,r] of rooms){if(Date.now()-r.updated>7200000)rooms.delete(c);else expire(r);}},10000).unref();}
