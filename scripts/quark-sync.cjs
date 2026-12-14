// Owner-operated local transfer only. No public import endpoint.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const Database = require('better-sqlite3');
const dir = path.join(__dirname, '..', '.data', 'local-dev');
const redisKey = 'samtv:private:quark-tv-auth:v1';
const key = secret => createHash('sha256').update('samtv-quark-tv-v1\0' + secret).digest();
function decrypt(blob, secret) {
  const parts = blob.split('.').map(x => Buffer.from(x, 'base64'));
  if (parts.length !== 3 || parts[0].length !== 12 || parts[1].length !== 16) throw Error('Invalid encrypted record');
  const [iv, tag, data] = parts;
  const d = createDecipheriv('aes-256-gcm', key(secret), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString('utf8'));
}
function encrypt(state, secret) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(state), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map(x => x.toString('base64')).join('.');
}
async function main() {
  const { UPSTASH_URL, UPSTASH_TOKEN, QUARK_SYNC_CLOUD_KEY } = process.env;
  if (!UPSTASH_URL || !UPSTASH_TOKEN || !QUARK_SYNC_CLOUD_KEY) throw Error('Missing cloud connection or encryption configuration');
  const url = new URL(UPSTASH_URL);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.upstash.io') || url.username || url.password || url.search || url.hash || url.pathname !== '/' || (url.port && url.port !== '443')) throw Error('Expected an HTTPS Upstash REST endpoint');
  async function redis(...command) {
    const response = await fetch(url, {method:'POST', headers:{Authorization:'Bearer '+UPSTASH_TOKEN,'Content-Type':'application/json'}, body:JSON.stringify(command), redirect:'error', signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error('Upstash HTTP '+response.status);
    const body = await response.json();
    if (body.error || !Object.hasOwn(body,'result')) throw Error('Upstash command failed');
    return body.result;
  }
  const localSecret = fs.readFileSync(path.join(dir,'owner-password'),'utf8').trim();
  if (!/^[a-f0-9]{36}$/.test(localSecret)) throw Error('Local encryption key file has unexpected format');
  const db = new Database(path.join(dir,'samtv.db'),{readonly:true,fileMustExist:true});
  let row;
  try { row = db.prepare('SELECT revision,payload FROM quark_tv_auth WHERE id=1').get(); } finally { db.close(); }
  if (!row) throw Error('No local authorization; scan first');
  let state;
  try { state = decrypt(row.payload,localSecret); } catch { throw Error('Local encryption key does not match'); }
  if (!state.enabled || !['clientId','signKey','deviceId','accessToken','refreshToken'].every(k=>typeof state[k]==='string'&&state[k].length>0)) throw Error('Local authorization incomplete or disabled');
  if (state.queryToken || (state.refreshLockUntil||0)>Date.now()) throw Error('Local authorization still in progress');
  if (state.lastBrokerProtocol!=='https') throw Error('Local authorization must be renewed using HTTPS');
  if (state.expiresAt !== undefined && (!Number.isFinite(state.expiresAt)||state.expiresAt<Date.now()+60000)) throw Error('Local token expired or nearly expired; authorize again');
  const clean = {enabled:true,clientId:state.clientId,signKey:state.signKey,deviceId:state.deviceId,accessToken:state.accessToken,refreshToken:state.refreshToken,expiresAt:state.expiresAt,allowHttpBroker:false,lastBrokerProtocol:'https'};
  const old = await redis('GET',redisKey);
  let rev=0;
  if (old !== null) {
    if (typeof old !== 'string'||!/^\d+:/.test(old)) throw Error('Unexpected cloud record format');
    const sep=old.indexOf(':'); rev=Number(old.slice(0,sep));
    if (!Number.isSafeInteger(rev)||rev<1||rev>=Number.MAX_SAFE_INTEGER) throw Error('Invalid cloud revision');
    let previous;
    try { previous=decrypt(old.slice(sep+1),QUARK_SYNC_CLOUD_KEY); } catch { throw Error('Cloud encryption key does not match existing record'); }
    if ((previous.refreshLockUntil||0)>Date.now() || (previous.pendingUntil||0)>Date.now()) throw Error('Cloud authorization is busy; retry later');
    if (previous.accessToken===clean.accessToken && previous.refreshToken===clean.refreshToken && previous.deviceId===clean.deviceId && previous.enabled && !previous.allowHttpBroker) { console.log('Cloud already has this authorization.'); return; }
    if ((previous.accessToken||previous.refreshToken) && !process.argv.includes('--replace')) throw Error('Cloud already has credentials; use --replace only after fresh local authorization');
  }
  const next=String(rev+1)+':'+encrypt(clean,QUARK_SYNC_CLOUD_KEY);
  const lua="local old=redis.call('GET',KEYS[1]); if ARGV[1]=='0' then if old then return 0 end else if old~=ARGV[2] then return 0 end end; redis.call('SET',KEYS[1],ARGV[3]); return 1";
  if (Number(await redis('EVAL',lua,'1',redisKey,old===null?'0':'1',old||'',next))!==1) throw Error('Cloud record changed; no overwrite performed');
  const check=await redis('GET',redisKey);
  if(check!==next) throw Error('Write completed but verification changed; check cloud status before retrying');
  console.log('Quark authorization synced and verified. Cloud revision: '+(rev+1));
}
main().catch(e=>{
  const msg=e instanceof Error?e.message:'';
  const safe=/^(Missing cloud|Expected an HTTPS|Upstash HTTP \d{3}$|Upstash command|No local authorization|Local encryption|Local authorization|Local token|Unexpected cloud|Invalid cloud|Cloud encryption|Cloud authorization|Cloud already|Cloud record|Write completed)/.test(msg);
  console.error(safe?msg:'Sync failed; check local database, dependencies and HTTPS connectivity.'); process.exitCode=1;
});
