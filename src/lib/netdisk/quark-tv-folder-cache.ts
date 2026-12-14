import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { redisClient } from './quark-tv.store';
import { listQuarkTVFolder } from './quark-tv.server';
import type { QuarkSort } from '@/lib/quark-tv-library.client';

type Folder = Awaited<ReturnType<typeof listQuarkTVFolder>>;
type Snapshot = { data: Folder; updatedAt: number };
const RETENTION = 90 * 86400;
// A separate encrypted metadata namespace, never the authorization record.
// Expiry removes abandoned folders/old authorizations; there is no scheduled refresh.
function secret(){
  const key=process.env.QUARK_TV_STORAGE_KEY||process.env.PASSWORD;
  if(!key)throw Error('TV_STORAGE_KEY_MISSING');
  return createHash('sha256').update('samtv-quark-folder-v1\0'+key).digest();
}
function seal(snapshot:Snapshot,aad:string){
  const iv=randomBytes(12);
  const c=createCipheriv('aes-256-gcm',secret(),iv);
  c.setAAD(Buffer.from(aad));
  const body=Buffer.concat([c.update(JSON.stringify(snapshot),'utf8'),c.final()]);
  return [iv,c.getAuthTag(),body].map(x=>x.toString('base64')).join('.');
}
function open(value:string,aad:string):Snapshot{
  const [iv,tag,body]=value.split('.').map(x=>Buffer.from(x,'base64'));
  const d=createDecipheriv('aes-256-gcm',secret(),iv);
  d.setAAD(Buffer.from(aad));d.setAuthTag(tag);
  const snapshot=JSON.parse(Buffer.concat([d.update(body),d.final()]).toString('utf8')) as Snapshot;
  if(!snapshot||!Array.isArray(snapshot.data?.items)||!Number.isFinite(snapshot.updatedAt))throw Error('Invalid cache');
  return snapshot;
}
const pending=new Map<string,Promise<Folder>>();
function load(key:string,id:string,page:number,sort:QuarkSort){
  const found=pending.get(key);if(found)return found;
  const task=listQuarkTVFolder(id,page,sort).finally(()=>pending.delete(key));
  pending.set(key,task);return task;
}

export async function cachedQuarkFolder(scope:string,id:string,page:number,sort:QuarkSort,refresh=false){
  const redis=redisClient();
  const namespace=process.env.QUARK_TV_STORAGE_KEY?'v2':'v1';
  const key='samtv:private:quark-folder:'+namespace+':'+scope+':'+createHash('sha256').update(id).digest('hex');
  const field=sort+':'+page;
  let generation='0';
  if(redis&&!refresh){
    try{
      const result=await redis.eval("return {redis.call('HGET',KEYS[1],'generation') or '0',redis.call('HGET',KEYS[1],ARGV[1]) or ''}",[key],[field]) as unknown;
      if(Array.isArray(result)){
        generation=String(result[0]||'0');
        if(typeof result[1]==='string'&&result[1]){
          const snapshot=open(result[1],key+':'+generation+':'+field);
          return {...snapshot.data,updatedAt:snapshot.updatedAt,cachePersisted:true,fromCache:true};
        }
      }
    }catch{ /* Redis failure never prevents an authorized live directory read. */ }
  }
  // Fetch before replacing metadata: a failed manual refresh preserves old data.
  const data=await load(key+':'+field+':'+(refresh?'refresh':generation),id,page,sort);
  const updatedAt=Date.now();
  let cachePersisted=false;
  if(redis){
    try{
      const next=refresh?randomUUID():generation;
      const payload=seal({data,updatedAt},key+':'+next+':'+field);
      // The generation check prevents an older in-flight request from overwriting
      // a manually refreshed folder. Refresh invalidates every cached sort/page.
      const script=refresh
        ?"redis.call('DEL',KEYS[1]);redis.call('HSET',KEYS[1],'generation',ARGV[1],ARGV[2],ARGV[3]);redis.call('EXPIRE',KEYS[1],ARGV[4]);return 1"
        :"local g=redis.call('HGET',KEYS[1],'generation') or '0';if g~=ARGV[1] then return 0 end;redis.call('HSET',KEYS[1],'generation',ARGV[1],ARGV[2],ARGV[3]);redis.call('EXPIRE',KEYS[1],ARGV[4]);return 1";
      cachePersisted=Number(await redis.eval(script,[key],[next,field,payload,String(RETENTION)]))===1;
    }catch{ /* return live data and report unsuccessful persistence */ }
  }
  return {...data,updatedAt,cachePersisted,fromCache:false};
}
