// Run only on a trusted CI runner / owner machine. Never print keys or payloads.
const { createHash, createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const RECORD='samtv:private:quark-tv-auth:v1';
const key=secret=>createHash('sha256').update('samtv-quark-tv-v1\0'+secret).digest();
function decrypt(payload,secret){
  const parts=payload.split('.').map(x=>Buffer.from(x,'base64'));
  if(parts.length!==3||parts[0].length!==12||parts[1].length!==16)throw Error('Invalid encrypted record');
  const [iv,tag,data]=parts;
  const d=createDecipheriv('aes-256-gcm',key(secret),iv);d.setAuthTag(tag);
  const state=JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));
  if(!state||typeof state.enabled!=='boolean'||typeof state.clientId!=='string'||typeof state.deviceId!=='string')throw Error('Invalid authorization state');
  return state;
}
function encrypt(state,secret){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(secret),iv);
  const data=Buffer.concat([c.update(JSON.stringify(state),'utf8'),c.final()]);
  return [iv,c.getAuthTag(),data].map(x=>x.toString('base64')).join('.');
}
function parse(raw){
  if(typeof raw!=='string')throw Error('Authorization record missing or invalid');
  const i=raw.indexOf(':'),rev=Number(raw.slice(0,i));
  if(i<1||!Number.isSafeInteger(rev)||rev<1||rev>=Number.MAX_SAFE_INTEGER)throw Error('Invalid authorization revision');
  return {rev,payload:raw.slice(i+1)};
}
function readWith(payload,secret){try{return decrypt(payload,secret);}catch{return null;}}
function plan(raw,password,independent,allowLegacy){
  const {rev,payload}=parse(raw);
  const state=readWith(payload,independent||password);
  if(state)return {state,rev,needsMigration:false};
  if(!independent||!allowLegacy)throw Error('Authorization cannot be decrypted with configured key; deployment stopped');
  const old=readWith(payload,password);
  if(!old)throw Error('Legacy authorization key mismatch; deployment stopped');
  return {state:old,rev,needsMigration:true};
}
async function main(){
  if(process.argv.includes('--self-test')){
    const old='test-only-old',fresh=randomBytes(32).toString('hex');
    const state={enabled:true,clientId:'test',deviceId:'test',accessToken:'fake',refreshToken:'fake'};
    const raw='7:'+encrypt(state,old);
    assert.deepEqual(plan(raw,old,fresh,true).state,state);
    assert.throws(()=>plan(raw,old,fresh,false));
    assert.deepEqual(plan('8:'+encrypt(state,fresh),'changed',fresh,false).state,state);
    assert.throws(()=>plan(raw,'wrong',fresh,true));
    console.log('Quark migration crypto self-test passed');return;
  }
  const {PASSWORD,QUARK_TV_STORAGE_KEY:independent,UPSTASH_URL,UPSTASH_TOKEN}=process.env;
  const allowLegacy=process.env.MIGRATE_QUARK_KEY==='true';
  const migrate=process.argv.includes('--migrate');
  if(!PASSWORD||!UPSTASH_URL||!UPSTASH_TOKEN)throw Error('Required GitHub secrets missing');
  if(independent&&(!/^[a-fA-F0-9]{64}$/.test(independent)||independent===PASSWORD))throw Error('Independent key must be 64 random hex characters');
  if((allowLegacy||migrate)&&!independent)throw Error('Independent key required for migration');
  const url=new URL(UPSTASH_URL);
  if(url.protocol!=='https:'||!url.hostname.endsWith('.upstash.io')||url.username||url.password||url.search||url.hash||url.pathname!=='/'||(url.port&&url.port!=='443'))throw Error('Expected HTTPS Upstash REST endpoint');
  async function redis(...command){
    const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+UPSTASH_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!res.ok)throw Error('Upstash HTTP '+res.status);
    const body=await res.json();
    if(body.error||!Object.hasOwn(body,'result'))throw Error('Upstash command failed');
    return body.result;
  }
  for(let attempt=0;attempt<5;attempt++){
    const raw=await redis('GET',RECORD);
    if(raw===null)throw Error('Authorization record missing or invalid');
    const p=plan(raw,PASSWORD,independent,allowLegacy);
    if(!migrate){console.log(p.needsMigration?'Legacy key verified; migration required after compatible deploy':independent?'Independent key verified':'Current key verified; independent migration not yet requested');return;}
    if(!p.needsMigration){console.log('Independent key verified; authorization already migrated');return;}
    if((p.state.refreshLockUntil||0)>Date.now()||(p.state.pendingUntil||0)>Date.now())throw Error('Authorization busy; retry migration when idle');
    const state={...p.state,directoryCacheScope:p.state.directoryCacheScope||'rev-'+p.rev};
    const payload=encrypt(state,independent);
    assert.deepEqual(decrypt(payload,independent),state);
    const next=String(p.rev+1)+':'+payload;
    const script="local old=redis.call('GET',KEYS[1]); if old~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
    if(Number(await redis('EVAL',script,'1',RECORD,raw,next))!==1)continue;
    const verified=plan(await redis('GET',RECORD),PASSWORD,independent,false);
    if(verified.rev<p.rev+1)throw Error('Migration verification failed');
    console.log('Quark authorization migrated and independently verified; revision '+verified.rev);return;
  }
  throw Error('Authorization changed concurrently; retry migration when idle');
}
main().catch(e=>{
  const msg=e instanceof Error?e.message:'';
  const safe=/^(Invalid authorization|Authorization record missing or invalid$|Authorization cannot be decrypted with configured key; deployment stopped$|Legacy authorization key mismatch; deployment stopped$|Required GitHub secrets missing$|Independent key must be 64 random hex characters$|Independent key required for migration$|Expected HTTPS Upstash REST endpoint$|Upstash HTTP \d{3}$|Upstash command failed$|Authorization busy; retry migration when idle$|Migration verification failed$|Authorization changed concurrently; retry migration when idle$)/.test(msg);
  console.error(safe?msg:'Quark key operation failed; no credential values logged');process.exitCode=1;
});
