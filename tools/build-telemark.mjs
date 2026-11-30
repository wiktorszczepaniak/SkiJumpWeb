// Build only the pinned Telemark revision; never change its simulation.
// The original MIT app remains in this repository and on backup-before-telemark.
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {patchMenu} from './telemark-menu-patch.mjs';
import {patchOnline} from './telemark-online-patch.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const sha='9e81ddabdbab474d47a85df07f18bbc949f24ba4';
const remote='https://github.com/visvaya/telemark.git';
const pnpmVersion='12.14.0';
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'dsj-telemark-'));
const out=path.join(root,'dist');

// Offline-only audio restoration. Never contact a synthesis service.
const expectedAudio=[
 {folder:'commentary-v2',version:'dsj-commentary-v2-host-20261130',archive:'DSJ_Commentary_v2.tar.gz',digest:'40e53ad275466f9b7400d55f803f26c5dbe5493c243c9565edaf85d224f3dcb0'},
 {folder:'commentary-v3',version:'dsj-commentary-v3-host-20261130',archive:'DSJ_Commentary_v3.tar.gz',digest:'25abbc884be01dbdc22ca8022bc2ba15bde523a56490e5de9556ad3d0c47504b'}
];
async function preserveAudio(stage){
 const base='https://puchar-skoczni-online.onrender.com/';
 async function readRemote(file){let last;for(let attempt=0;attempt<3;attempt++){try{const res=await fetch(base+file,{signal:AbortSignal.timeout(20000),redirect:'error'});if(!res.ok)throw Error('HTTP '+res.status);return Buffer.from(await res.arrayBuffer());}catch(e){last=e;}}throw last;}
 for(const spec of expectedAudio){
  const archivePath=path.join(root,spec.archive),localDir=path.join(out,spec.folder);
  const localArchive=fs.existsSync(archivePath)?archivePath:null;
  const local=fs.existsSync(path.join(localDir,'manifest.json'));
  // Local builds without supplied archives can remain offline; production must preserve all 64 clips.
  if(!localArchive&&!local&&process.env.RENDER!=='true')continue;
  const read=async name=>localArchive?execFileSync('tar',['-xOzf',localArchive,spec.folder+'/'+name],{maxBuffer:3*1024*1024}):local?fs.readFileSync(path.join(localDir,name)):readRemote(spec.folder+'/'+name);
  const m=JSON.parse((await read('manifest.json')).toString('utf8'));
  if(m.version!==spec.version||m.voice!=='8nm4Y8vHF1zcqJAafKwe'||!Array.isArray(m.clips)||m.clips.length!==32||new Set(m.clips.map(c=>c.file)).size!==32||new Set(m.clips.map(c=>c.id)).size!==32)throw Error('Cannot preserve complete '+spec.folder+' manifest');
  const dir=path.join(stage,spec.folder);fs.mkdirSync(dir,{recursive:true});
  const sorted=m.clips.slice().sort((a,b)=>a.file<b.file?-1:a.file>b.file?1:0);
  const digest=createHash('sha256');
  for(let i=0;i<sorted.length;i+=8){
   const batch=sorted.slice(i,i+8);
   const blobs=await Promise.all(batch.map(async c=>{if(typeof c.file!=='string'||!/^[a-zA-Z0-9_-]+\.mp3$/.test(c.file)||typeof c.event!=='string'||typeof c.group!=='string')throw Error('Invalid manifest entry');const bytes=await read(c.file);if(bytes.length!==c.bytes||bytes.length<1000||!(bytes.subarray(0,3).toString()==='ID3'||bytes[0]===255&&(bytes[1]&224)===224))throw Error('Invalid audio '+c.file);return bytes;}));
   batch.forEach((c,j)=>{const bytes=blobs[j];digest.update(c.file);digest.update(Buffer.from([0]));digest.update(bytes);fs.writeFileSync(path.join(dir,c.file),bytes);});
  }
  if(digest.digest('hex')!==spec.digest)throw Error('Audio differs from supplied pack '+spec.folder);
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(m,null,2));
  execFileSync('tar',['-czf',path.join(stage,spec.archive),'-C',stage,spec.folder]);
  console.log('DSJ_AUDIO_VERIFIED '+spec.folder+' '+m.clips.length+'/32 SHA256 matches uploaded pack');
 }
 // Preserve the optional previous audition if available; it is not part of either selection pool.
 const audition='commentary-host-test-20261130.mp3';
 try{const b=fs.existsSync(path.join(out,audition))?fs.readFileSync(path.join(out,audition)):process.env.RENDER==='true'?await readRemote(audition):null;if(b&&b.length>=1000)fs.writeFileSync(path.join(stage,audition),b);}catch{}
}

function run(bin,args,dir=cwd){execFileSync(bin,args,{cwd:dir,stdio:'inherit',env:{...process.env,CI:'true'}});}
function pnpm(...args){run('npx',['--yes','pnpm@'+pnpmVersion,...args]);}
try {
  run('git',['init','-q']);
  run('git',['remote','add','origin',remote]);
  run('git',['fetch','--depth=1','origin',sha]);
  run('git',['checkout','--detach','FETCH_HEAD']);
  const actual=execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8'}).trim();
  if(actual!==sha)throw Error('Unexpected Telemark revision');
  const license=fs.readFileSync(path.join(cwd,'LICENSE'),'utf8');
  if(!license.includes('GNU GENERAL PUBLIC LICENSE'))throw Error('License missing');
  // Only modify source-code link. Gameplay, input, graphics and physics remain unchanged.
  const link=path.join(cwd,'src/game/version.ts');
  const old=fs.readFileSync(link,'utf8');
  const updated=old.replace('https://github.com/visvaya/telemark','/source.html');
  if(updated===old)throw Error('Source link not found');
  fs.writeFileSync(link,updated);
  patchMenu(cwd);
  patchOnline(cwd);
  // TV21: identical workflow to the approved TV PNG package. No geometric substitute.
  const ceremonyZip=path.join(root,'ceremony-assets.zip');
  if(!fs.existsSync(ceremonyZip))throw Error('TV21: upload ceremony-assets.zip to the tv20-ceremonies branch root; keep current LIVE release unchanged.');
  const ceremonyBytes=fs.readFileSync(ceremonyZip);
  if(ceremonyBytes.length!==4416394||createHash('sha256').update(ceremonyBytes).digest('hex')!=='33374a39abaa7116631f99c2fe7890d5be91e7e1db77a8d480d3dbcc285b76a5')throw Error('TV21: approved ceremony package hash mismatch');
  const ceremonyDir=path.join(cwd,'public','ceremony-assets');
  fs.mkdirSync(ceremonyDir,{recursive:true});
  const ceremonyManifest=JSON.parse(execFileSync('unzip',['-p',ceremonyZip,'manifest.json'],{encoding:'utf8'}));
  if(ceremonyManifest.version!==1||ceremonyManifest.width!==1448||ceremonyManifest.height!==1086)throw Error('Invalid ceremony layout');
  const pngNames=new Set();
  for(const name of ['medal','cup']){
    const scene=ceremonyManifest.scenes[name];
    if(scene.base!==name+'-base.png'||scene.plate!==name+'-plate.png'||scene.sprites.length!==3||scene.labels.length!==3)throw Error('Invalid ceremony scene '+name);
    pngNames.add(scene.base);pngNames.add(scene.plate);
    for(let i=0;i<3;i++){const s=scene.sprites[i];if(s.file!==name+'-'+(i+1)+'.png'||s.mask!==name+'-'+(i+1)+'-mask.png')throw Error('Invalid ceremony sprite');pngNames.add(s.file);pngNames.add(s.mask);}
  }
  for(const name of pngNames){const data=execFileSync('unzip',['-p',ceremonyZip,name],{maxBuffer:5*1024*1024});if(data.length<24||data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Invalid ceremony PNG '+name);if(name.endsWith('-base.png')&&(data.readUInt32BE(16)!==1448||data.readUInt32BE(20)!==1086))throw Error('Invalid master size');fs.writeFileSync(path.join(ceremonyDir,name),data);}
  fs.writeFileSync(path.join(ceremonyDir,'manifest.json'),JSON.stringify(ceremonyManifest));
  fs.writeFileSync(path.join(cwd,'src/ui/podium-layout.ts'),'export default '+JSON.stringify(ceremonyManifest)+' as const;\n');
  run('git',['add','-f','public/ceremony-assets']);
  console.log('DSJ_CEREMONY_ASSETS_VERIFIED 2 approved masters, 6 sprites, 6 outfit masks');
  // Production images are exact crops from the approved artwork uploaded to this repository.
  const tvDir=path.join(cwd,'public','tv-assets');
  fs.mkdirSync(tvDir,{recursive:true});
  const required={'logo.png':[344,124],'target.png':[571,63],'lower-third.png':[767,109],'chat.png':[304,322],'fullscreen.png':[195,57],'hide-chat.png':[190,57],'top-rail.png':[1672,118],'bottom-rail.png':[1672,168]};
  for(const [name,[width,height]] of Object.entries(required)){
    const bytes=execFileSync('unzip',['-p',path.join(root,'tv-assets.zip'),name],{maxBuffer:4*1024*1024});
    if(bytes.length<24||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)throw Error('Invalid approved TV asset: '+name);
    fs.writeFileSync(path.join(tvDir,name),bytes);
  }
  fs.writeFileSync(path.join(tvDir,'layout.json'),execFileSync('unzip',['-p',path.join(root,'tv-assets.zip'),'layout.json']));
  run('git',['add','-f','public/tv-assets']);
  fs.mkdirSync(path.join(cwd,'online-host'),{recursive:true});
  for(const name of ['telemark-rooms.mjs','telemark-records.mjs','telemark-profiles.mjs','telemark-commentary.mjs','telemark-online.test.mjs','build-telemark.mjs','telemark-menu-patch.mjs','telemark-online-patch.mjs','online-server.mjs'])fs.copyFileSync(path.join(root,'tools',name),path.join(cwd,'online-host',name));
  run('git',['add','src','online-host']);
  run('git',['-c','user.name=Build','-c','user.email=build@example.invalid','commit','-qm','Compact Polish menu and exact corresponding source']);
  pnpm('install','--frozen-lockfile');
  pnpm('test','src/sim/','src/game/');
  pnpm('build');
  pnpm('exec','vite','build','--ssr','src/online-engine.ts','--outDir',path.join(root,'telemark-engine'),'--emptyOutDir');
  if(!fs.existsSync(path.join(root,'telemark-engine','online-engine.js')))throw Error('Server physics bundle missing');
  run('node',['--test','tools/telemark-online.test.mjs'],root);
  run('node',['scripts/build-single-file.mjs']);
  const single=fs.readFileSync(path.join(cwd,'dist-single','telemark.html'),'utf8');
  if(!single.includes('<div id="root">')||!single.includes('<script type="module">'))throw Error('Incomplete Telemark bundle');
  const stage=fs.mkdtempSync(path.join(root,'dist-telemark-'));
  try{
    fs.cpSync(tvDir,path.join(stage,'tv-assets'),{recursive:true});
    fs.cpSync(ceremonyDir,path.join(stage,'ceremony-assets'),{recursive:true});
    const kitZip=path.join(root,'music-kits.zip');
    if(fs.existsSync(kitZip)){
      const m=JSON.parse(execFileSync('unzip',['-p',kitZip,'manifest.json'],{encoding:'utf8'}));const dir=path.join(stage,'music-kits');fs.mkdirSync(dir,{recursive:true});const clips=[];
      for(const c of m.clips??[]){if(!/^kit-[0-9]{2}$/.test(c.id)||c.file!==c.id+'.mp3'||typeof c.name!=='string')continue;try{const bytes=execFileSync('unzip',['-p',kitZip,c.file],{maxBuffer:2*1024*1024});if(bytes.length!==c.bytes||bytes.length<1000)continue;fs.writeFileSync(path.join(dir,c.file),bytes);clips.push(c);}catch{}}
      fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({clips}));console.log('DSJ_MUSIC_KITS '+clips.length);
    }else console.log('DSJ_MUSIC_KITS awaiting music-kits.zip');
    fs.writeFileSync(path.join(stage,'index.html'),'<!doctype html>\n<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body>'+single+'</body></html>');
    run('git',['archive','--format=tar.gz','--output='+path.join(stage,'telemark-source.tar.gz'),'HEAD']);
    fs.copyFileSync(path.join(cwd,'LICENSE'),path.join(stage,'GPL-3.0.txt'));
    fs.copyFileSync(path.join(cwd,'src/ui/fonts/OFL.txt'),path.join(stage,'silkscreen-OFL.txt'));
    fs.copyFileSync(fileURLToPath(import.meta.url),path.join(stage,'build-telemark.mjs'));
    fs.copyFileSync(path.join(root,'tools/telemark-menu-patch.mjs'),path.join(stage,'telemark-menu-patch.mjs'));
    fs.copyFileSync(path.join(root,'tools/telemark-online-patch.mjs'),path.join(stage,'telemark-online-patch.mjs'));
    fs.writeFileSync(path.join(stage,'telemark-build.json'),JSON.stringify({upstream:remote,commit:sha,version:JSON.parse(fs.readFileSync(path.join(cwd,'package.json'),'utf8')).version,physics:'upstream unchanged',ui:'online-tv-v22-persistent-profiles',goldenTests:'require original game and traces; not available'},null,2));
    fs.writeFileSync(path.join(stage,'source.html'),'<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Telemark — kod źródłowy</title><h1>Telemark — kod źródłowy</h1><p>Copyright © 2026 Maciej Budzyński. GPL-3.0-or-later. Niezależny projekt inspirowany Deluxe Ski Jump 2, bez powiązania z Mediamond. Fizyka i sterowanie Telemarka nie zostały zmienione. Zmieniono menu, nazwy skoczni, dodano multiplayer, widok telewizyjny z zatwierdzonymi assetami PNG, czat i weryfikację skoków na serwerze.</p><p><a href="/telemark-source.tar.gz">Pobierz kompletny kod źródłowy tej wersji</a> · <a href="/build-telemark.mjs">Skrypt budowania</a> · <a href="/telemark-menu-patch.mjs">Modyfikacje menu</a> · <a href="/telemark-online-patch.mjs">Modyfikacje multiplayer</a> · <a href="/GPL-3.0.txt">GPL 3.0</a> · <a href="/silkscreen-OFL.txt">Licencja fontu</a></p><p>Oryginalny projekt: <a href="https://github.com/visvaya/telemark/tree/'+sha+'">Telemark '+sha+'</a>. Licencja nie obejmuje plików oryginalnego DSJ. Nie dołączamy plików EXE ani DAT.</p><p><a href="/">Wróć do gry</a></p>');
    const introFile=path.join(root,'intro.mp4');
    if(fs.existsSync(introFile)){const bytes=fs.readFileSync(introFile);if(bytes.length!==3040965||createHash('sha256').update(bytes).digest('hex')!=='044db5470fb82fd4c2f9111022983755bf167d16d8cfdc1890f9242f71a75db8')throw Error('Intro differs from approved MP4');const dir=path.join(stage,'intro');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'intro.mp4'),bytes);fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({duration:26100,bytes:bytes.length}));console.log('DSJ_INTRO_VERIFIED 26100ms');}else console.log('DSJ_INTRO_PENDING root intro.mp4');
    await preserveAudio(stage);
    fs.rmSync(out,{recursive:true,force:true});fs.renameSync(stage,out);
  }finally{fs.rmSync(stage,{recursive:true,force:true});}
  console.log('Telemark build ready: '+sha);
}finally{fs.rmSync(cwd,{recursive:true,force:true});}
