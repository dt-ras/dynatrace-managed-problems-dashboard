#!/usr/bin/env node
/*
 * build-dashboard.js - builds an offline, self-contained dashboard snapshot.
 *
 * It calls the Dynatrace Managed API from Node (no browser, so no CORS), embeds the problems in a copy of
 * dynatrace-managed-problems-dashboard.html and writes problems-dashboard-snapshot.html.
 * The resulting page makes no network requests and contains no token. It DOES contain your problem data,
 * so treat the file as confidential.
 *
 * Requirements: Node.js 18+ (no npm packages).
 *
 * Configuration - environment variables (they override dt-config.json):
 *   DT_TARGET    Cluster URL, e.g. https://managed.example.com        (HTTPS only)
 *   DT_ENV_ID    Environment ID                                      (or put /e/<id> in DT_TARGET)
 *   DT_TOKEN     Read-only token with problems.read. If unset you are prompted (input hidden).
 *                Add ReadConfig to the token if you want the management zone list from the Configuration API;
 *                without it zones are taken from the problems themselves.
 *   DT_DAYS      History to fetch, default 365. The dashboard timeframes can only look back this far.
 *   DT_MAX       Safety cap on problems, default 200000 (if hit, the snapshot is flagged INCOMPLETE).
 *   DT_OUT       Output file, default ./problems-dashboard-snapshot.html
 *   DT_MZ        Optional. Comma-separated management zone NAMES; only problems from these zones are fetched.
 *   DT_MZ_IDS    Optional. Comma-separated management zone IDs (same effect; may be combined with DT_MZ).
 *   DT_MZ_PICK   Set to 1 to list the cluster's management zones (needs ReadConfig) and choose one or more
 *                interactively, by number. Ignored when DT_MZ / DT_MZ_IDS is set.
 *   DT_NO_OPEN   Set to 1 to skip opening the result in the default browser.
 *   NODE_EXTRA_CA_CERTS   Path to your internal CA bundle if the cluster uses a private CA.
 *                TLS verification is never disabled by this script.
 * dt-config.json (optional, same folder, NEVER put the token in it): {"target":"https://…","envId":"…","days":365}
 */
'use strict';
const fs=require('fs'),path=require('path'),readline=require('readline'),cp=require('child_process');

// The fetching/paging/retry/normalisation code is the dashboard's own CORE section, so both always agree.
const TEMPLATE=path.join(__dirname,'dynatrace-managed-problems-dashboard.html');
const html=fs.readFileSync(TEMPLATE,'utf8');
const MARK='<script type="application/json" id="embeddedData">null</script>';
if(!html.includes(MARK)){console.error('Template does not contain the embeddedData placeholder.');process.exit(1);}
const coreSrc=html.split('/*CORE-START*/')[1].split('/*CORE-END*/')[0];
const core=new Function(coreSrc+';return{ApiError,normalizeBase,fetchAllProblems,fetchZones};')();

function askToken(){
  return new Promise(res=>{
    const rl=readline.createInterface({input:process.stdin,output:process.stdout,terminal:true});
    rl._writeToOutput=s=>{if(s.includes('API token'))process.stdout.write(s);}; // hide typed characters
    rl.question('API token (input hidden): ',a=>{rl.close();process.stdout.write('\n');res(a.trim());});
  });
}

function ask(q){
  return new Promise(res=>{const rl=readline.createInterface({input:process.stdin,output:process.stdout});rl.question(q,a=>{rl.close();res(a.trim());});});
}
const csv=v=>(v||'').split(',').map(x=>x.trim()).filter(Boolean);

(async()=>{
  let fileCfg={};
  try{fileCfg=JSON.parse(fs.readFileSync(path.join(__dirname,'dt-config.json'),'utf8'));}catch(e){}
  const target=process.env.DT_TARGET||fileCfg.target,envId=process.env.DT_ENV_ID||fileCfg.envId;
  const days=Math.max(1,+(process.env.DT_DAYS||fileCfg.days||365));
  if(!target){console.error('Set DT_TARGET (or "target" in dt-config.json).');process.exit(1);}
  const token=process.env.DT_TOKEN||await askToken();
  if(!token){console.error('No token supplied.');process.exit(1);}

  const cfg={baseUrl:core.normalizeBase(target,envId),token,timeoutMs:60000,retries:3,maxProblems:+(process.env.DT_MAX||200000)};
  const generatedAt=Date.now(),fromMs=generatedAt-days*86400e3;

  // Optional management zone scope: only these zones are pulled from the cluster.
  let mzNames=csv(process.env.DT_MZ||(fileCfg.mz||[]).join(',')),mzIds=csv(process.env.DT_MZ_IDS||(fileCfg.mzIds||[]).join(','));
  if(!mzNames.length&&!mzIds.length&&process.env.DT_MZ_PICK==='1'){
    const list=(await core.fetchZones(cfg,null,null)).sort((a,b)=>a.name.localeCompare(b.name));
    if(!list.length)console.log('The cluster reports no management zones; fetching all problems.');
    else{
      list.forEach((z,i)=>console.log('  '+String(i+1).padStart(3)+'. '+z.name+'  ('+z.id+')'));
      const ans=await ask('Select zones by number (comma-separated, ranges like 2-4 allowed; empty = all zones): ');
      const picked=new Set();
      csv(ans).forEach(t=>{const m=t.match(/^(\d+)(?:-(\d+))?$/);if(!m)return;for(let i=+m[1];i<=(+m[2]||+m[1]);i++)if(list[i-1])picked.add(list[i-1]);});
      mzIds=[...picked].map(z=>z.id);
    }
  }
  const scoped=mzNames.length||mzIds.length;
  if(scoped)console.log('Management zone scope: '+[...mzNames,...mzIds.map(i=>'id '+i)].join(', '));
  console.log('Fetching problems for the last '+days+' days from '+new URL(cfg.baseUrl,'http://x').host+' …');
  const res=await core.fetchAllProblems(cfg,{fromMs,toMs:generatedAt,mzIds,mzNames},null,
    p=>process.stdout.write('\r  page '+p.pages+' · '+p.count+(p.totalCount!=null?' of '+p.totalCount:'')+' problems   '),null);
  process.stdout.write('\n');

  let zones=[];
  try{zones=await core.fetchZones(cfg,null,null);console.log('Management zones: '+zones.length+' (Configuration API)');}
  catch(e){console.log('Management zone list unavailable ('+e.kind+'); zones will be taken from the problems.');}

  const snap={version:1,generatedAt,fromMs,days,complete:res.complete,reason:res.reason,totalCount:res.totalCount,pages:res.pages,zones,scope:scoped?{ids:mzIds,names:mzNames}:null,problems:res.problems};
  const json=JSON.stringify(snap).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const out=path.resolve(process.env.DT_OUT||'problems-dashboard-snapshot.html');
  fs.writeFileSync(out,html.split(MARK).join('<script type="application/json" id="embeddedData">'+json+'</script>'));

  console.log('Wrote '+out+' ('+(fs.statSync(out).size/1048576).toFixed(1)+' MB, '+res.problems.length+' problems, '+res.pages+' page(s)).');
  res.warnings.forEach(w=>console.warn('WARNING: '+w));
  if(!res.complete)console.warn('WARNING: DATA IS INCOMPLETE - '+res.reason+'\nThe dashboard shows an INCOMPLETE banner; do not use its figures as totals.');
  if(process.env.DT_NO_OPEN!=='1'){
    const o=process.platform==='win32'?['cmd',['/c','start','',out]]:process.platform==='darwin'?['open',[out]]:['xdg-open',[out]];
    try{cp.spawn(o[0],o[1],{detached:true,stdio:'ignore'}).unref();}catch(e){console.log('Open the file manually.');}
  }
  process.exit(res.complete?0:3);
})().catch(e=>{
  console.error('\nFAILED ['+(e.kind||'error')+']'+(e.status?' HTTP '+e.status:'')+': '+e.message);
  process.exit(1);
});
