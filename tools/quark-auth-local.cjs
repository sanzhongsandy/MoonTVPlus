#!/usr/bin/env node
'use strict';
// Standalone, owner-operated loopback tool. Node.js 20+, no npm dependencies.
// Uses the existing encrypted cloud profile; never embeds account or signing secrets.
const http = require('node:http');
const { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');

const REDIS_KEY = 'samtv:private:quark-tv-auth:v1';
const API = 'https://open-api-drive.quark.cn';
const BROKER = 'https://api.extscreen.com/quarkdrive/token';
const COMPAT_CLIENT_ID = "d3194e61504e493eb6222857bccfed94";
const key = secret => createHash('sha256').update('samtv-quark-tv-v1\0' + secret).digest();
function encrypt(state, secret) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(state),'utf8'), c.final()]);
  return [iv,c.getAuthTag(),data].map(x=>x.toString('base64')).join('.');
}
function decrypt(blob,secret) {
  const parts=blob.split('.').map(x=>Buffer.from(x,'base64'));
  if(parts.length!==3||parts[0].length!==12||parts[1].length!==16)throw Error('INVALID_RECORD');
  const [iv,tag,data]=parts;
  const d=createDecipheriv('aes-256-gcm',key(secret),iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(data),d.final()]).toString('utf8'));
}
function cloudRecord(raw,secret) {
  if(typeof raw!=='string'||!/^\d+:/.test(raw))throw Error('NO_EXISTING_PROFILE');
  const i=raw.indexOf(':'),rev=Number(raw.slice(0,i));
  if(!Number.isSafeInteger(rev)||rev<1||rev>=Number.MAX_SAFE_INTEGER)throw Error('INVALID_RECORD');
  let state;
  try{state=decrypt(raw.slice(i+1),secret);}catch{throw Error('CLOUD_KEY_MISMATCH');}
  if(!state||!['clientId','signKey','deviceId'].every(k=>valid(state[k],8192)))throw Error('NO_EXISTING_PROFILE');
  if((state.refreshLockUntil||0)>Date.now()||(state.pendingUntil||0)>Date.now())throw Error('CLOUD_BUSY');
  return {rev,state};
}
const valid=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
function makeRedis(rawUrl,token) {
  let url;
  try{url=new URL(rawUrl);}catch{throw Error('INVALID_UPSTASH_URL');}
  if(url.protocol!=='https:'||!url.hostname.endsWith('.upstash.io')||url.username||url.password||url.search||url.hash||url.pathname!=='/'||(url.port&&url.port!=='443'))throw Error('INVALID_UPSTASH_URL');
  if(!valid(token,8192))throw Error('MISSING_CONFIG');
  return async (...command)=>{
    const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(10000),cache:'no-store'});
    if(!r.ok)throw Error('UPSTASH_HTTP_'+r.status);
    const body=await r.json();
    if(body.error||!Object.hasOwn(body,'result'))throw Error('UPSTASH_COMMAND_FAILED');
    return body.result;
  };
}
async function providerJson(url,init,stage) {
  let r;
  try{r=await fetch(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});}catch{throw Error(stage+'_NETWORK');}
  if(!r.ok)throw Error(stage+'_HTTP_'+r.status);
  try{return await r.json();}catch{throw Error(stage+'_INVALID_RESPONSE');}
}
function deviceQuery(p) {
  const base={device_id:p.deviceId,platform:'tv'};
  return p.clientId===COMPAT_CLIENT_ID?{...base,app_ver:'1.8.2.2',channel:'GENERAL',device_brand:'Xiaomi',device_name:'M2004J7AC',device_model:'M2004J7AC',build_device:'M2004J7AC',build_product:'M2004J7AC',device_gpu:'Adreno (TM) 550',activity_rect:'{}'}:base;
}
function requestId(p,tm) {
  return p.clientId===COMPAT_CLIENT_ID?createHash('md5').update(p.deviceId+tm).digest('hex'):randomUUID();
}
async function signed(p,path,query,accessToken,stage) {
  const tm=String(Date.now()),signature=createHash('sha256').update('GET&'+path+'&'+tm+'&'+p.signKey).digest('hex');
  const qs=new URLSearchParams({...query,req_id:requestId(p,tm),access_token:accessToken||'',...deviceQuery(p)});
  const headers={Accept:'application/json','x-pan-tm':tm,'x-pan-token':signature,'x-pan-client-id':p.clientId};
  if(p.clientId===COMPAT_CLIENT_ID)headers['User-Agent']='Mozilla/5.0 (Linux; U; Android 13; zh-cn; M2004J7AC Build/UKQ1.231108.001) AppleWebKit/533.1 (KHTML, like Gecko) Mobile Safari/533.1';
  const data=await providerJson(API+path+'?'+qs.toString(),{headers},stage);
  if(!data||typeof data!=='object')throw Error(stage+'_INVALID_RESPONSE');
  if(stage!=='CONFIRM'&&((data.errno!==undefined&&Number(data.errno)!==0)||(data.status!==undefined&&(!Number.isFinite(Number(data.status))||Number(data.status)>=400))))throw Error(stage+'_REJECTED');
  return data;
}
async function exchange(p,code) {
  const result=await providerJson(BROKER,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({req_id:requestId(p,String(Date.now())),...deviceQuery(p),...(p.clientId===COMPAT_CLIENT_ID?{}:{client_id:p.clientId}),code})},'TOKEN');
  const d=result?.data;
  if(result?.code!==200||!d||!valid(d.access_token,8192)||!valid(d.refresh_token,8192)||(d.errno!==undefined&&Number(d.errno)!==0)||(d.status!==undefined&&(!Number.isFinite(Number(d.status))||Number(d.status)<0||Number(d.status)>=400)))throw Error('TOKEN_REJECTED');
  const seconds=Number(d.expires_in);
  return {enabled:true,clientId:p.clientId,signKey:p.signKey,deviceId:p.deviceId,accessToken:d.access_token,refreshToken:d.refresh_token,expiresAt:Number.isFinite(seconds)&&seconds>0?Date.now()+seconds*1000:undefined,allowHttpBroker:false,lastBrokerProtocol:'https'};
}
const CAS="local old=redis.call('GET',KEYS[1]); if old~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
async function upload(s) {
  if(s.state.expiresAt!==undefined&&s.state.expiresAt<Date.now()+60000)throw Error('TOKEN_EXPIRED');
  const next=String(s.rev+1)+':'+encrypt(s.state,s.secret);
  if(Number(await s.redis('EVAL',CAS,'1',REDIS_KEY,s.old,next))!==1)throw Error('CLOUD_CHANGED');
  if(await s.redis('GET',REDIS_KEY)!==next)throw Error('WRITE_VERIFICATION_CHANGED');
  return s.rev+1;
}
const messages={
  MISSING_CONFIG:'请填写全部连接信息', INVALID_UPSTASH_URL:'请输入有效的 HTTPS Upstash REST URL',
  NO_EXISTING_PROFILE:'云端没有可用的既有夸克配置；请先使用 SamTV 完成首次配置',
  CLOUD_KEY_MISMATCH:'云端加密密钥不正确', INVALID_RECORD:'云端授权记录格式异常',
  CLOUD_BUSY:'云端正在处理授权或刷新，请稍后重新开始', CLOUD_CHANGED:'云端记录已变化，未覆盖；请重新开始',
  QR_EXPIRED:'二维码已过期，请重新生成', QR_INVALID:'未获得有效二维码',
  NOT_READY:'请先扫码并通过账户校验', TOKEN_EXPIRED:'令牌即将过期，请重新授权',
  WRITE_VERIFICATION_CHANGED:'写入后记录发生变化，请先检查线上状态，不要直接重试',
  UPSTASH_COMMAND_FAILED:'Upstash 命令失败', CONFIRM_REJECTED:'扫码确认被拒绝，请重新授权',
  TOKEN_REJECTED:'令牌交换被拒绝，未上传任何数据', USER_REJECTED:'账户校验被拒绝，未上传任何数据',
  KEYCHAIN_UNAVAILABLE:'未安装 macOS 钥匙串助手，请手动填写配置', KEYCHAIN_EMPTY:'钥匙串尚未保存配置', KEYCHAIN_FAILED:'钥匙串操作失败或未获授权',
  BUSY:'操作进行中', BAD_REQUEST:'请求格式错误'
};
function publicError(e){
  const m=e instanceof Error?e.message:'';
  return messages[m]||(/^(?:UPSTASH|QR|CONFIRM|TOKEN|USER)_(?:HTTP_\d{3}|NETWORK|INVALID_RESPONSE|REJECTED)$/.test(m)?m:'操作失败，请检查连接和授权配置');
}
function selfTest(){
  const state={clientId:'test',signKey:'fake',deviceId:'device',enabled:true,accessToken:'fake-access',refreshToken:'fake-refresh'};
  const secret='test-key';const blob=encrypt(state,secret);
  assert.deepEqual(decrypt(blob,secret),state);
  assert.throws(()=>decrypt(blob,'wrong'));
  assert.equal(cloudRecord('54:'+blob,secret).rev,54);
  assert.throws(()=>cloudRecord('54:'+blob,'wrong'));
  assert.throws(()=>makeRedis('http://example.upstash.io','fake'));
  assert.throws(()=>makeRedis('https://example.upstash.io.evil.test','fake'));
  return (async()=>{
    let value='54:'+blob;
    const mock=async(cmd,...args)=>{
      if(cmd==='GET')return value;
      if(cmd==='EVAL'){if(value!==args[3])return 0;value=args[4];return 1;}
      throw Error('unexpected command');
    };
    const s={state,secret,rev:54,old:value,redis:mock};
    assert.equal(await upload(s),55);
    assert.deepEqual(cloudRecord(value,secret).state,state);
    await assert.rejects(upload(s),/CLOUD_CHANGED/);
    console.log('Self-test passed (encryption, wrong key, URL validation, CAS, readback).');
  })();
}
// Optional native macOS Keychain helper. Credentials travel through stdin/stdout,
// never command-line arguments, logs, localStorage or the browser's saved config.
const keychainHelper=process.platform==='darwin'&&process.env.QUARK_AUTH_KEYCHAIN_HELPER;
function keychain(action,config){
  if(!keychainHelper||!path.isAbsolute(keychainHelper))return Promise.reject(Error('KEYCHAIN_UNAVAILABLE'));
  return new Promise((resolve,reject)=>{
    const child=spawn(keychainHelper,[action],{stdio:['pipe','pipe','ignore']});
    let parts=[],size=0,done=false;
    const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve(value);};
    const timer=setTimeout(()=>{child.kill();finish(Error('KEYCHAIN_FAILED'));},60000);
    child.on('error',()=>finish(Error('KEYCHAIN_FAILED')));
    child.stdout.on('data',part=>{size+=part.length;if(size>32768){child.kill();finish(Error('KEYCHAIN_FAILED'));}else parts.push(part);});
    child.stdin.on('error',()=>{});
    child.on('close',code=>{
      if(code===4)return finish(Error('KEYCHAIN_EMPTY'));
      if(code!==0)return finish(Error('KEYCHAIN_FAILED'));
      try{finish(null,action==='get'?JSON.parse(Buffer.concat(parts).toString('utf8')):true);}
      catch{finish(Error('KEYCHAIN_FAILED'));}
    });
    child.stdin.end(config?JSON.stringify(config):undefined);
  });
}
function html(nonce){
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>4U2X · 本地夸克授权</title><style nonce="'+nonce+'">*{box-sizing:border-box}body{margin:0;background:#101319;color:#f1f5f9;font:16px system-ui,sans-serif}main{max-width:530px;margin:36px auto;padding:24px}h1{font-size:26px;margin:0 0 8px}p,small{color:#aab4c3;line-height:1.55}label{display:block;margin:15px 0 6px}input{width:100%;padding:13px;border:1px solid #364152;border-radius:10px;background:#1a202a;color:#fff;font:inherit}button{background:#d71920;color:#fff;border:0;border-radius:10px;padding:13px 18px;font:inherit;font-weight:600;margin:12px 0;cursor:pointer}button:disabled{opacity:.45}#qr{display:block;width:min(280px,100%);height:auto;margin:16px auto;border-radius:12px}#qr[hidden]{display:none}.remember{display:flex;align-items:center;gap:8px}.remember input{width:auto}#saved,#forget,#quit{background:#2b3441}#status{white-space:pre-wrap;min-height:28px;color:#dbeafe}section{border:1px solid #303846;background:#171c25;border-radius:16px;padding:20px;margin-top:20px}</style><main><h1>4U2X · 夸克授权</h1><p>仅本机运行 · 不需要 SamTV 项目</p><section><form id="form" autocomplete="off"><label for="url">Upstash REST URL</label><input id="url" type="url" required placeholder="https://xxxxx.upstash.io"><label for="token">Upstash REST Token</label><input id="token" type="password" required autocomplete="off"><label for="key">云端加密密钥</label><input id="key" type="password" required autocomplete="off"><label class="remember"><input id="remember" type="checkbox">同步成功后保存到 macOS 钥匙串</label><button id="start" type="submit">生成二维码</button> <button id="saved" type="button">使用已保存配置</button> <button id="forget" type="button">清除已保存配置</button></form><small>复用已有云端客户端配置；不会自动覆盖授权。钥匙串功能仅在 macOS App 中可用。</small></section><section><img id="qr" alt="夸克扫码授权二维码" hidden><button id="confirm" disabled>完成扫码</button> <button id="upload" disabled>加密并同步到 Upstash</button><p id="status" role="status">请输入连接信息，或使用已保存配置。</p><button id="quit" type="button">退出工具</button></section><small>扫码后先验证账户；只有点击同步才写入 Redis。授权使用现有 HTTPS 令牌交换服务。完成后关闭工具即可。</small></main><script nonce="'+nonce+'">const $=id=>document.getElementById(id);let busy=false;async function call(action,data={}){if(busy)return null;busy=true;const buttons=[...document.querySelectorAll("button")],disabled=buttons.map(b=>b.disabled);buttons.forEach(b=>b.disabled=true);try{const r=await fetch("/action",{method:"POST",headers:{"Content-Type":"application/json","X-Local-Session":"'+nonce+'"},body:JSON.stringify({action,...data}),cache:"no-store"});const result=await r.json();if(!r.ok)throw Error(result.error||"操作失败");return result}catch(e){$("status").textContent=e.message;return null}finally{buttons.forEach((b,i)=>b.disabled=disabled[i]);busy=false}}$("form").addEventListener("submit",async e=>{e.preventDefault();$("qr").hidden=true;$("confirm").disabled=true;$("upload").disabled=true;$("status").textContent="正在读取云端配置并生成二维码…";const r=await call("start",{url:$("url").value,token:$("token").value,key:$("key").value,remember:$("remember").checked});if(r){$("token").value="";$("key").value="";$("qr").src=r.qr;$("qr").hidden=false;$("confirm").disabled=false;$("status").textContent="请使用夸克 APP 扫码确认（3 分钟内）。"}});$("saved").onclick=async()=>{$("qr").hidden=true;$("confirm").disabled=true;$("upload").disabled=true;$("status").textContent="正在从钥匙串读取配置…";const r=await call("start",{saved:true});if(r){$("token").value="";$("key").value="";$("qr").src=r.qr;$("qr").hidden=false;$("confirm").disabled=false;$("status").textContent="请使用夸克 APP 扫码确认（3 分钟内）。"}};$("forget").onclick=async()=>{if(!window.confirm("仅删除本机钥匙串配置？不会修改云端授权。"))return;const r=await call("forget");if(r)$("status").textContent="本机保存的配置已清除。"};$("quit").onclick=async()=>{const r=await call("quit");if(r){document.querySelectorAll("button,input").forEach(x=>x.disabled=true);$("qr").hidden=true;$("status").textContent="本地服务已退出，可以关闭此页面。"}};$("confirm").onclick=async()=>{$("status").textContent="正在校验账户…";const r=await call("confirm");if(r){if(r.pending){$("status").textContent="尚未完成扫码，请在手机确认后再点击。"}else{$("qr").hidden=true;$("confirm").disabled=true;$("upload").disabled=false;$("status").textContent="授权校验成功。确认后可同步至 Upstash。"}}};$("upload").onclick=async()=>{if(!window.confirm("使用刚刚授权的账户替换现有云端夸克授权？"))return;$("status").textContent="正在加密同步…";const r=await call("upload");if(r){$("upload").disabled=true;$("status").textContent="同步成功并已回读验证。Cloud revision: "+r.revision+(r.keychainSaved===true?"。配置已存入钥匙串。":r.keychainSaved===false?"。云端同步成功，但钥匙串保存失败。":"。")+" 点击退出工具即可结束本地服务。"}};</script></html>';
}
async function main(){
  if(process.argv.includes('--self-test'))return selfTest();
  if(typeof fetch!=='function'||Number(process.versions.node.split('.')[0])<20)throw Error('Requires Node.js 20+');
  const nonce=randomBytes(24).toString('hex');
  let session=null,busy=false,origin,host,lastActivity=Date.now();
  const shutdown=()=>{session=null;server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),1000).unref();};
  const server=http.createServer(async(req,res)=>{
    const send=(status,body,type='application/json; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});res.end(type.startsWith('application/json')?JSON.stringify(body):body);};
    if(req.headers.host!==host)return send(403,{error:'Forbidden'});
    if(req.method==='GET'&&req.url==='/')return send(200,html(nonce),'text/html; charset=utf-8');
    if(req.method!=='POST'||req.url!=='/action'||req.headers.origin!==origin||req.headers['x-local-session']!==nonce)return send(403,{error:'Forbidden'});
    if(busy)return send(409,{error:messages.BUSY});
    busy=true;lastActivity=Date.now();
    try{
      let length=0,parts=[];
      for await(const part of req){length+=part.length;if(length>32768)throw Error('BAD_REQUEST');parts.push(part);}
      const body=JSON.parse(Buffer.concat(parts).toString('utf8'));
      if(body.action==='quit'){res.once('finish',()=>setTimeout(shutdown,100));return send(200,{ok:true});}
      if(body.action==='forget'){await keychain('delete');return send(200,{ok:true});}
      if(body.action==='start'){
        session=null;
        const config=body.saved===true?await keychain('get'):{url:body.url,token:body.token,key:body.key};
        if(!config||!valid(config.key,8192)||!valid(config.token,8192)||!valid(config.url,2048))throw Error('MISSING_CONFIG');
        const redis=makeRedis(config.url,config.token),old=await redis('GET',REDIS_KEY);
        const {rev,state:p}=cloudRecord(old,config.key);
        const profile={clientId:p.clientId,signKey:p.signKey,deviceId:p.deviceId};
        const qr=await signed(profile,'/oauth/authorize',{auth_type:'code',client_id:profile.clientId,scope:'netdisk',qrcode:'1',qr_width:'460',qr_height:'460'},undefined,'QR');
        if(!valid(qr.query_token,8192)||typeof qr.qr_data!=='string'||qr.qr_data.length>512000||!/^[A-Za-z0-9+/=\r\n]+$/.test(qr.qr_data))throw Error('QR_INVALID');
        const bytes=Buffer.from(qr.qr_data,'base64'),jpeg=bytes[0]===255&&bytes[1]===216,png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71;
        if(!jpeg&&!png)throw Error('QR_INVALID');
        session={redis,old,rev,secret:config.key,profile,query:qr.query_token,until:Date.now()+180000,state:null,remember:body.saved!==true&&body.remember===true?config:null};
        return send(200,{qr:'data:image/'+(jpeg?'jpeg':'png')+';base64,'+bytes.toString('base64')});
      }
      if(body.action==='confirm'){
        if(!session||!session.query||session.until<=Date.now())throw Error('QR_EXPIRED');
        const p=session.profile;
        const result=await signed(p,'/oauth/code',{client_id:p.clientId,scope:'netdisk',query_token:session.query},undefined,'CONFIRM');
        if(!valid(result.code,8192)){if(Number(result.status)>=400||[10001,11001].includes(Number(result.errno)))throw Error('CONFIRM_REJECTED');return send(200,{pending:true});}
        session.query=null; // Never replay a possibly consumed code.
        const state=await exchange(p,result.code);
        await signed(p,'/user',{method:'user_info'},state.accessToken,'USER');
        session.state=state;
        return send(200,{pending:false});
      }
      if(body.action==='upload'){
        if(!session?.state)throw Error('NOT_READY');
        const revision=await upload(session);
        const remember=session.remember;
        session=null;
        let keychainSaved;
        if(remember){try{await keychain('put',remember);keychainSaved=true;}catch{keychainSaved=false;}}
        return send(200,{revision,keychainSaved});
      }
      throw Error('BAD_REQUEST');
    }catch(e){return send(400,{error:publicError(e)});}finally{busy=false;}
  });
  server.listen(0,'127.0.0.1',()=>{
    host='127.0.0.1:'+server.address().port;origin='http://'+host;
    console.log('Open '+origin+' (local only; Ctrl+C to exit)');
    const command=process.platform==='darwin'?'open':process.platform==='linux'?'xdg-open':null;
    if(command){const child=spawn(command,[origin],{stdio:'ignore'});child.on('error',()=>{});child.unref();}
  });
  server.on('error',()=>{console.error('Local server could not start');process.exitCode=1;});
  setInterval(()=>{if(!busy&&Date.now()-lastActivity>10*60*1000)shutdown();},30000).unref();
  process.on('SIGINT',shutdown);
  process.on('SIGTERM',shutdown);
}
main().catch(e=>{console.error(publicError(e));process.exitCode=1;});
