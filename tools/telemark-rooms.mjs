// SPDX-License-Identifier: GPL-3.0-or-later
import {randomBytes,randomInt} from 'node:crypto';
import {readAudioCatalog,liveEvent,outcome} from './telemark-commentary.mjs';
import {createRecordStore} from './telemark-records.mjs';
const rooms=new Map();
const key=()=>randomBytes(24).toString('hex');
const celebrations=new Set(['none','confetti','fire','ice','champion']);
const countries=new Set(['POL','AUT','GER','NOR','SLO','FIN','JPN','CZE','SUI','USA','SVK','CAN','FRA','ITA','UKR','GBR']);
export const REPLAY_MS=8000;
export const RESULT_MS=3500;
export const BETWEEN_MS=6000;
export const INTRO_LEAD_MS=1200;
const awards=[100,80,60,50,45,40,36,32,29,26];
let engine;
async function getEngine(){return engine??=await import('../telemark-engine/online-engine.js');}
const fail=m=>{throw Error(m)};
const scoreTotal=(r,id)=>Math.round((r.scores[id]||[]).reduce((a,s)=>a+(s?.points??0),0)*10)/10;
const scoresSorted=r=>r.players.map(p=>({id:p.id,name:p.name,jumps:r.scores[p.id]||[],total:scoreTotal(r,p.id)})).sort((a,b)=>b.total-a.total);
const validFrames=a=>Array.isArray(a)&&a.length<=6000&&a.every(f=>f&&typeof f.left==='boolean'&&typeof f.right==='boolean'&&Number.isInteger(f.dy)&&f.dy>=-128&&f.dy<=127);
const cleanFrames=a=>a.map(({left,right,dy})=>({left,right,dy}));
function outfit(o){const out={};for(const k of ['pants','sleeves','gloves','helmet','skis'])out[k]=Number.isInteger(o?.[k])&&o[k]>=0&&o[k]<12?o[k]:0;return out;}
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}

// Free, non-purchasable prediction points. One entry per observed jump; no XP or persistent wallet.
export function predictionOptions(k){const step=k>=200?20:k>=100?10:k>=50?5:2;const center=Math.max(3*step,Math.round(k/step)*step);return [center-2*step,center-step,center,center+step,center+2*step,'fall'];}
const units=2520; // Exactly divisible by each possible winner count (1–10).
function predictionView(r,p){
 if(r.players.length<2||r.status==='lobby'||r.status==='intro'||r.status==='preview')return null;
 const t=r.turn,active=r.status==='running',options=t?.predOptions??[],entries=t?.predEntries??{};
 const rankings=r.players.map(q=>({id:q.id,name:q.name,points:(r.predPoints?.[q.id]??0)/units})).sort((a,b)=>b.points-a.points||a.name.localeCompare(b.name,'pl'));
 return {open:active&&!!t&&!t.predLocked&&r.order[r.pos]!==p.id,serial:r.serial,options,mine:entries[p.id]??null,pool:(r.predCarry??0)+Object.keys(entries).length,rankings,last:r.predLast??null,carry:r.predCarry??0};
}
function settlePrediction(r,result){
 const t=r.turn;if(!t||t.predSettled||r.players.length<2)return;t.predLocked=true;t.predSettled=true;
 const entries=Object.entries(t.predEntries??{}),carry=r.predCarry??0,pool=carry+entries.length;
 // A cancelled or disqualified attempt is void: no free entries added to the carry.
 if(result.dq||(!result.fell&&result.distanceM<=0)){r.predLast={serial:r.serial,pool:0,winners:[],share:0,outcome:'void'};return;}
 const candidates=entries.filter(([,v])=>result.fell?v==='fall':typeof v==='number');
 const error=([,v])=>Math.abs(v-result.distanceM);
 let winners=[];
 if(result.fell)winners=candidates;
 else if(candidates.length){const best=Math.min(...candidates.map(error));const step=t.predOptions[1]-t.predOptions[0];if(entries.length>1||best<=step/2)winners=candidates.filter(x=>Math.abs(error(x)-best)<1e-8);}
 if(winners.length){const share=pool*units/winners.length;r.predPoints??={};for(const [id] of winners)r.predPoints[id]=(r.predPoints[id]??0)+share;r.predCarry=0;r.predLast={serial:r.serial,pool,winners:winners.map(([id])=>id),share:share/units,outcome:'paid'};}
 else{r.predCarry=pool;r.predLast={serial:r.serial,pool,winners:[],share:0,outcome:pool?'carry':'empty'};}
}

function openTurn(r){r.serial++;r.turn={serial:r.serial,seed:r.seeds[r.round-1],started:0,opened:Date.now(),inputs:[],spokenLive:false,predEntries:{},predLocked:false,predSettled:false,predOptions:predictionOptions(r.physics.hills.find(h=>h.id===r.hills[r.event])?.k??100)};try{r.turn.observe=r.physics.createAudioObserver?.(r.hills[r.event],r.turn.seed);}catch{}if(!r.turn.observe)r.turn.predLocked=false;liveEvent(r,['gate'],.12,'gate');}
function nextHill(r){r.bestJump=null;r.lastMvpMusic='';r.round=1;r.pos=0;r.scores={};r.seeds=[randomInt(0,0x100000000),randomInt(0,0x100000000)];r.order=r.event===0?shuffle(r.players.map(p=>p.id)):r.players.slice().sort((a,b)=>b.cup-a.cup).reverse().map(p=>p.id);if(r.assets.hillPreviewMs){r.status='preview';r.previewAt=Date.now();r.turn=null;}else{r.status='running';openTurn(r);}}
function advance(r,result){const id=r.order[r.pos],p=r.players.find(p=>p.id===id);const before=scoresSorted(r);r.scores[id]??=[];r.scores[id][r.round-1]=result;if(r.players.length>=2&&r.turn.inputs.length)r.assets.records?.consider(r.hills[r.event],p,result);settlePrediction(r,result);try{outcome(r,result,before,scoresSorted(r),r.physics.hills.find(h=>h.id===r.hills[r.event])?.k??100);}catch{/* commentary must never block scoring */}r.last={serial:r.serial,seed:r.turn.seed,hill:r.hills[r.event],player:p,score:result,inputs:r.turn.inputs,round:r.round};if(!result.dq&&!result.fell&&result.distanceM>0&&r.turn.inputs.length){const best=r.bestJump?.score;if(!best||result.points>best.points||result.points===best.points&&result.distanceM>best.distanceM)r.bestJump=r.last;}if(!result.dq&&result.distanceM>0&&r.turn.inputs.length){r.status='result';r.resultAt=Date.now();return;}nextTurn(r);}
function publicPlayer(p){const {secret,rewards,...safe}=p;return safe;}
function awardProgress(r,rows){if(r.players.length<2)return;const eligible=rows.filter(row=>row.jumps.length===2&&row.jumps.every(j=>j&&!j.dq&&j.distanceM>0));const best=eligible[0]?.total;for(const row of eligible){const p=r.players.find(p=>p.id===row.id);const win=eligible.length>=2&&row.total===best;p.rewards.push({id:key(),xp:win?150:100,win});}}
function nextTurn(r){r.replay=null;r.status='running';r.pos++;if(r.pos<r.order.length){openTurn(r);return;}
 if(r.round===1){r.round=2;r.pos=0;r.order=scoresSorted(r).reverse().map(x=>x.id);openTurn(r);return;}
 if(r.bestJump){const attempt=r.bestJump;r.bestJump=null;r.turn=null;r.status='replay';r.serial++;r.replay={kind:'mvp',serial:r.serial,attempt,started:Date.now(),votes:new Set()};return;}completeHill(r);}
function finishReplay(r){if(r.replay.kind==='mvp'){r.lastMvpMusic=Date.now()-r.replay.started>=2000?r.replay.attempt.player.musicKit||'':'';r.replay=null;completeHill(r);}else nextTurn(r);}
function completeHill(r){const rows=scoresSorted(r);awardProgress(r,rows);for(let i=0;i<rows.length;i++){const rank=rows.findIndex(x=>x.total===rows[i].total);if(rows[i].jumps.some(j=>!j?.dq))r.players.find(p=>p.id===rows[i].id).cup+=awards[rank]??0;}r.turn=null;r.status=r.event+1===r.hills.length?'finished':'between';r.boardStarted=Date.now();r.betweenUntil=r.boardStarted+BETWEEN_MS;r.finalMusic='';if(r.status==='finished'){const cup=r.players.slice().sort((a,b)=>b.cup-a.cup),winner=cup[0];if(cup.length>=2&&winner.cup>(cup[1]?.cup??0)&&winner.musicKit&&winner.musicKit!==r.lastMvpMusic)r.finalMusic=winner.musicKit;}}
function expire(r){if(r.status==='result'&&Date.now()-r.resultAt>=RESULT_MS)nextTurn(r);if(r.status==='preview'&&Date.now()-r.previewAt>=r.assets.hillPreviewMs){r.status='running';openTurn(r);}if(r.status==='intro'&&Date.now()>=r.introAt+r.assets.introMs){r.introAt=null;nextHill(r);}if(r.status==='between'&&Date.now()>=r.betweenUntil){r.event++;nextHill(r);}if(r.status==='replay'&&Date.now()-r.replay.started>=REPLAY_MS)finishReplay(r);if(r.status==='running'&&r.turn&&Date.now()-(r.turn.started||r.turn.opened)>(r.turn.started?120000:60000))advance(r,{distanceM:0,points:0,fell:false,dq:true});}
function view(r,p,b={}){expire(r);const t=r.turn;const offset=t&&b.seenSerial===t.serial?Math.min(t.inputs.length,Math.max(0,Number(b.seen)||0)):0;return {result:r.status==='result'?{kind:'result',serial:r.last.serial,elapsed:Math.min(RESULT_MS,Date.now()-r.resultAt),duration:RESULT_MS,...(b.seenReplay===r.last.serial?{}:{inputs:r.last.inputs})}:null,recordStatus:r.assets.records?.status()??'temporary',hillRecord:r.assets.records?.get(r.hills[r.event])??null,hillPreview:r.status==='preview'?{duration:r.assets.hillPreviewMs,elapsed:Math.max(0,Date.now()-r.previewAt)}:null,finalMusic:r.status==='finished'?r.finalMusic||'':'',introAvailable:!!r.assets.introMs,intro:r.status==='intro'?{elapsed:Date.now()-r.introAt,duration:r.assets.introMs}:null,prediction:predictionView(r,p),boardElapsed:r.status==='between'||r.status==='finished'?Math.max(0,Date.now()-(r.boardStarted??Date.now())):0,kits:r.assets.kits,audioEvents:r.audioEvents.map(({at,...e})=>({...e,age:Math.max(0,Date.now()-at)})),rewards:p.rewards,betweenRemaining:r.status==='between'?Math.max(0,Math.ceil((r.betweenUntil-Date.now())/1000)):0,replay:r.status==='replay'?{kind:r.replay.kind,serial:r.replay.serial,attempt:{serial:r.replay.serial,seed:r.replay.attempt.seed,hill:r.replay.attempt.hill,player:publicPlayer(r.replay.attempt.player),score:r.replay.attempt.score,round:r.replay.attempt.round},elapsed:Math.min(REPLAY_MS,Date.now()-r.replay.started),duration:REPLAY_MS,music:r.replay.kind==='mvp'?r.replay.attempt.player.musicKit||'':'',votes:r.replay.votes.size,required:r.players.length,voted:r.replay.votes.has(p.id),...(b.seenReplay===r.replay.serial?{}:{inputs:r.replay.attempt.inputs})}:null,chat:r.chat??[],code:r.code,host:r.host,me:p.id,players:r.players.map(publicPlayer),hills:r.hills,status:r.status,event:r.event,round:r.round,serial:r.serial,current:r.status==='running'?r.order[r.pos]:null,seed:t?.seed??0,started:!!t?.started,remaining:t&&r.status==='running'?Math.max(0,Math.ceil(((t.started?120000:60000)-(Date.now()-(t.started||t.opened)))/1000)):0,rows:scoresSorted(r),last:r.last?{serial:r.last.serial,seed:r.last.seed,hill:r.last.hill,player:publicPlayer(r.last.player),score:r.last.score,round:r.last.round}:null,live:t&&t.started&&r.order[r.pos]!==p.id?{serial:t.serial,offset,inputs:t.inputs.slice(offset)}:null,ack:t&&r.order[r.pos]===p.id?t.inputs.length:0};}
function add(r,b){if((r.status!=='lobby'&&r.status!=='intro')||r.players.length>=10)fail('Pokój pełny lub zawody trwają.');const name=String(b.name??'').trim().replace(/[\x00-\x1f\x7f]/g,'').slice(0,24);if(!name)fail('Podaj nick.');if(r.players.some(p=>p.name.toLowerCase()===name.toLowerCase()))fail('Nick jest zajęty.');const p={id:key().slice(0,16),secret:key(),name,country:countries.has(b.country)?b.country:'',sponsor:typeof b.sponsor==='string'?b.sponsor.replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,20):'',celebration:celebrations.has(b.celebration)?b.celebration:'none',musicKit:r.assets.kits.some(k=>k.id===b.musicKit)&&!r.players.some(p=>p.musicKit===b.musicKit)?b.musicKit:'',rewards:[],ready:r.status==='intro'||r.players.length===0,outfit:outfit(b.outfit),cup:0};r.players.push(p);return p;}
export function roomApiFactory(physics,assets={commentary:[],kits:[]}){return (action,b)=>{
 for(const [c,r] of rooms)if(Date.now()-r.touched>7200000)rooms.delete(c);
 if(action==='catalog')return {hills:physics.hills};
 if(action==='create'){if(rooms.size>=100)fail('Za dużo pokojów.');let code;do{code=randomBytes(3).toString('hex').toUpperCase()}while(rooms.has(code));const r={code,physics,assets,audioEvents:[],recent:[],host:'',players:[],status:'lobby',hills:[physics.hills[0].id],event:0,round:1,serial:0,scores:{},order:[],pos:0,turn:null,last:null,chat:[],chatSeq:0,touched:Date.now()};const p=add(r,b);r.host=p.id;rooms.set(code,r);return {session:{code,token:p.secret},state:view(r,p)};}
 const r=rooms.get(String(b.code||'').trim().toUpperCase());if(!r)fail('Nie znaleziono pokoju.');r.touched=Date.now();
 if(action==='join'){expire(r);const p=add(r,b);return {session:{code:r.code,token:p.secret},state:view(r,p)};}
 const p=r.players.find(p=>p.secret===b.token);if(!p)fail('Sesja wygasła.');expire(r);
 const host=p.id===r.host;
 if(action==='predict'){const t=r.turn;if(r.players.length<2||r.status!=='running'||!t||t.serial!==b.serial||t.predLocked||r.order[r.pos]===p.id)fail('Typowanie zamknięte.');if(!t.predOptions.includes(b.pick))fail('Nieprawidłowy typ.');t.predEntries[p.id]=b.pick;return view(r,p,b);}
 if(action==='skip-replay'){if(r.status==='replay'&&b.serial===r.replay.serial){r.replay.votes.add(p.id);if(r.replay.votes.size===r.players.length)finishReplay(r);}return view(r,p,b);}
 if(action==='chat'){if(r.status!=='result'&&r.status!=='replay'&&(r.status!=='running'||r.order[r.pos]===p.id))fail('Czat jest dostępny dla widzów.');const text=String(b.text??'').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,160);if(!text)fail('Pusta wiadomość.');if(Date.now()-(p.lastChat||0)<700)fail('Wysyłasz za szybko.');p.lastChat=Date.now();r.chat??=[];r.chat.push({id:++r.chatSeq,name:p.name,text});if(r.chat.length>40)r.chat.splice(0,r.chat.length-40);return {ok:true};}
 if(action==='leave'){if(r.status==='lobby'||r.status==='intro'){r.players=r.players.filter(x=>x!==p);if(!r.players.length)rooms.delete(r.code);else if(host)r.host=r.players[0].id;}return {ok:true};}
 if(action==='music-kit'){if(r.status!=='lobby')fail('Music Kit zmienisz w lobby.');const id=String(b.id??'');if(id&&!r.assets.kits.some(k=>k.id===id))fail('Nieznany Music Kit.');if(id&&r.players.some(x=>x!==p&&x.musicKit===id))fail('Ten Music Kit jest już zajęty.');p.musicKit=id;return view(r,p);}
 if(action==='ready'){if(r.status!=='lobby')fail('Konkurs trwa.');p.ready=!!b.ready;return view(r,p);}
 if(action==='config'){if(!host||r.status!=='lobby')fail('Tylko gospodarz.');if(!Array.isArray(b.hills)||!b.hills.length||b.hills.length>23||new Set(b.hills).size!==b.hills.length||b.hills.some(id=>!physics.hills.some(h=>h.id===id)))fail('Wybierz skocznie.');r.hills=[...b.hills];return view(r,p);}
 if(action==='start'){if(!host||r.status!=='lobby'||!r.players.length||r.players.some(x=>!x.ready))fail('Wszyscy zawodnicy muszą być gotowi.');r.event=0;r.finalMusic='';r.predPoints={};r.predCarry=0;r.predLast=null;r.players.forEach(p=>p.cup=0);if(r.assets.introMs>0){r.status='intro';r.introAt=Date.now()+INTRO_LEAD_MS;r.turn=null;r.last=null;r.replay=null;r.audioEvents=[];}else nextHill(r);return view(r,p);}
 if(action==='next'){if(!host||r.status!=='between')fail('Tylko gospodarz może rozpocząć kolejny konkurs.');r.event++;nextHill(r);return view(r,p);}
 if(action==='rematch'){if(!host||r.status!=='finished')fail('Puchar jeszcze trwa.');r.status='lobby';r.players.forEach(x=>{x.ready=x.id===r.host;x.cup=0});r.scores={};r.last=null;r.replay=null;r.predPoints={};r.predCarry=0;r.predLast=null;r.event=0;r.round=1;return view(r,p);}
 if(action==='replay')fail('Powtórki są dostępne wyłącznie dla MVP skoczni.');
 if(action==='sync'){
  if(b.frames!==undefined&&r.status==='running'&&r.order[r.pos]===p.id&&r.turn?.serial===b.serial&&r.turn.started){const t=r.turn;if(!validFrames(b.frames)||b.frames.length>400||!Number.isInteger(b.offset)||b.offset<0||b.offset>t.inputs.length||b.offset+b.frames.length>6000)fail('Błędna sekwencja inputów.');const overlap=Math.min(t.inputs.length-b.offset,b.frames.length);for(let i=0;i<overlap;i++){const a=t.inputs[b.offset+i],f=b.frames[i];if(a.left!==f.left||a.right!==f.right||a.dy!==f.dy)fail('Niespójne inputy.');}const fresh=cleanFrames(b.frames.slice(overlap));t.inputs.push(...fresh);try{const observed=t.observe?.(fresh);if(observed){if(observed.tookOff||observed.result)t.predLocked=true;for(const e of observed.events){if(e==='long_flight')liveEvent(r,[e],.75,e);else if(e==='strong_flight')liveEvent(r,[e],.35,e);else liveEvent(r,[e],.53,e);}if(observed.result){const before=scoresSorted(r),id=r.order[r.pos],after=before.map(row=>{if(row.id!==id)return row;const jumps=row.jumps.slice();jumps[r.round-1]=observed.result;return {...row,jumps,total:Math.round(jumps.reduce((sum,j)=>sum+(j?.points??0),0)*10)/10};}).sort((a,b)=>b.total-a.total);outcome(r,observed.result,before,after,r.physics.hills.find(h=>h.id===r.hills[r.event])?.k??100);}}else if(fresh.length)t.predLocked=true;}catch{t.predLocked=true;/* observer isolated; fail closed for predictions */}}
  return view(r,p,b);}
 if(action==='finish'&&r.last?.serial===b.serial&&r.last.player.id===p.id)return view(r,p);
 if(r.status!=='running'||r.order[r.pos]!==p.id||r.turn?.serial!==b.serial)fail('To nie twoja kolej.');
 const t=r.turn;
 if(action==='begin'){if(t.started){if(t.inputs.length===0)return view(r,p);fail('Próba już trwa. W razie rozłączenia poczekaj na upływ limitu.');}t.started=Date.now();return view(r,p);}
 if(action==='forfeit'){advance(r,{distanceM:0,points:0,fell:false,dq:true});return view(r,p);}
 if(action==='finish'){if(!t.started||!validFrames(b.inputs)||!b.inputs.length||b.inputs.length<t.inputs.length)fail('Brak poprawnego zapisu skoku.');if(b.inputs.length/70*1000>Date.now()-t.started+3000)fail('Zapis skoku jest zbyt szybki.');for(let i=0;i<t.inputs.length;i++){const a=t.inputs[i],f=b.inputs[i];if(a.left!==f.left||a.right!==f.right||a.dy!==f.dy)fail('Niespójny zapis skoku.');}const inputs=cleanFrames(b.inputs);const result=physics.scoreInput(r.hills[r.event],t.seed,inputs);t.inputs=inputs;advance(r,result);return view(r,p);}
 fail('Nieznana operacja.');
};}
let apiPromise;const recordStore=createRecordStore();
export async function onlineApi(action,b){if(!apiPromise)apiPromise=(async()=>{await recordStore.init();return roomApiFactory(await getEngine(),{...readAudioCatalog(),hillPreviewMs:4000,records:recordStore});})();const api=await apiPromise;const result=api(action,b);if(action==='finish'&&recordStore.status()==='pending'){await recordStore.flush(true);result.recordStatus=recordStore.status();}else if(recordStore.status()==='pending'||recordStore.status()==='unavailable')void recordStore.flush();return result;}
