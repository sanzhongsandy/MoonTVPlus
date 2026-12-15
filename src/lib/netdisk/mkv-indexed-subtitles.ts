// Bounded Matroska text-subtitle reader. No video/audio decode or sequential cluster scan.
// RFC 9559: Segment-relative SeekPosition/CueClusterPosition; Cluster-payload-relative CueRelativePosition.
export type MkvCue = { start:number; end:number; text:string };
export type MkvTrack = { number:number; language:string; name:string; codec:string; indexed:number; supported:boolean };
type Element = { id:number; start:number; end:number; size:number|null };
type Entry = { time:number; cluster:number; relative:number|null; duration:number|null };
export type MkvIndex = { segment:number; scale:number; tracks:MkvTrack[]; entries:Map<number,Entry[]> };
export type ReadRange = (offset:number, length:number)=>Promise<Uint8Array>;

const IDS = { EBML:0x1a45dfa3, SEGMENT:0x18538067, SEEKHEAD:0x114d9b74,
  SEEK:0x4dbb, SEEK_ID:0x53ab, SEEK_POSITION:0x53ac, INFO:0x1549a966,
  SCALE:0x2ad7b1, TRACKS:0x1654ae6b, TRACK:0xae, NUMBER:0xd7, TYPE:0x83,
  CODEC:0x86, NAME:0x536e, LANGUAGE:0x22b59c, LANGUAGE_IETF:0x22b59d,
  ENCODINGS:0x6d80, TRACK_SCALE:0x23314f, CUES:0x1c53bb6b, CUE_POINT:0xbb,
  CUE_TIME:0xb3, CUE_POSITIONS:0xb7, CUE_TRACK:0xf7, CUE_CLUSTER:0xf1,
  CUE_RELATIVE:0xf0, CUE_DURATION:0xb2, CUE_BLOCK_NUMBER:0x5378,
  CLUSTER:0x1f43b675, SIMPLE_BLOCK:0xa3, BLOCK_GROUP:0xa0, BLOCK:0xa1, BLOCK_DURATION:0x9b };
const TEXT_CODECS = ['S_TEXT/UTF8','S_TEXT/ASS','S_TEXT/SSA'];
const decoder = new TextDecoder('utf-8');
const HEADER_BYTES = 64*1024;
const MAX_INDEX_BYTES = 1024*1024;
const MAX_BLOCK_BYTES = 16*1024;
const MAX_POINTS = 40000;
export const MKV_WINDOW_SECONDS = 30;
const MAX_BATCH = 4;
const FIRST_BLOCK_BYTES = 1024;

export class MkvSubtitleError extends Error {
  constructor(public readonly code:string, message:string) { super(message); this.name='MkvSubtitleError'; }
}
function fail(code:string,message:string):never { throw new MkvSubtitleError(code,message); }
function vint(data:Uint8Array,offset:number,keepMarker=false):{value:number;length:number;unknown:boolean}|null {
  const first=data[offset];
  if(!first)return null;
  let length=1, marker=128;
  while(!(first&marker)&&length<8){marker/=2;length++;}
  if(offset+length>data.length||(keepMarker&&length>4))return null;
  let value=keepMarker?first:first&(marker-1);
  let unknown=!keepMarker&&value===marker-1;
  for(let i=1;i<length;i++){const b=data[offset+i];value=value*256+b;unknown=unknown&&b===255;}
  if(!unknown&&!Number.isSafeInteger(value))return null;
  return {value,length,unknown};
}
function element(data:Uint8Array,offset:number):Element|null {
  const id=vint(data,offset,true);if(!id)return null;
  const size=vint(data,offset+id.length);if(!size)return null;
  const start=offset+id.length+size.length;
  const end=size.unknown?data.length:start+size.value;
  if(!Number.isSafeInteger(end))return null;
  return {id:id.value,start,end,size:size.unknown?null:size.value};
}
function children(data:Uint8Array,start:number,end:number):Element[]{
  const result:Element[]=[];
  for(let pos=start;pos<end;){
    const e=element(data,pos);
    if(!e||e.size===null||e.end>end||e.end>data.length||e.end<=pos)break;
    result.push(e);pos=e.end;
  }
  return result;
}
function uint(data:Uint8Array,e:Element|undefined):number|null{
  if(!e||e.size===null||e.size<1||e.size>8||e.end>data.length)return null;
  let n=0;for(let i=e.start;i<e.end;i++)n=n*256+data[i];
  return Number.isSafeInteger(n)?n:null;
}
function str(data:Uint8Array,e:Element|undefined):string{
  return e&&e.end<=data.length?decoder.decode(data.subarray(e.start,e.end)).replace(/\0/g,'').trim():'';
}
function child(items:Element[],id:number){return items.find(e=>e.id===id);}
function parseSeek(data:Uint8Array,e:Element,positions:Map<number,number>){
  for(const entry of children(data,e.start,e.end)){
    if(entry.id!==IDS.SEEK)continue;
    const items=children(data,entry.start,entry.end);
    const id=uint(data,child(items,IDS.SEEK_ID)), pos=uint(data,child(items,IDS.SEEK_POSITION));
    if(id!==null&&pos!==null&&!positions.has(id))positions.set(id,pos);
  }
}
async function readElement(read:ReadRange,offset:number,wanted:number,max:number){
  const first=await read(offset,16), e=element(first,0);
  if(!e||e.id!==wanted||e.size===null||e.end>max)fail('INDEX_LIMIT','MKV 索引缺失、无效或超过读取上限');
  const data=e.end<=first.length?first:await read(offset,e.end);
  const full=element(data,0);
  if(!full||full.id!==wanted||full.end>data.length)fail('INDEX_INVALID','MKV 索引数据不完整');
  return {data,e:full};
}
export async function inspectMkv(read:ReadRange):Promise<MkvIndex>{
  const head=await read(0,HEADER_BYTES);
  const ebml=element(head,0);
  if(!ebml||ebml.id!==IDS.EBML||ebml.size===null||ebml.end>head.length)fail('NOT_MKV','原画不是可读取的 MKV / WebM 文件');
  let segmentElement:Element|null=null;
  for(let pos=ebml.end;pos<head.length;){
    const e=element(head,pos);if(!e)break;
    if(e.id===IDS.SEGMENT){segmentElement=e;break;}
    if(e.size===null||e.end<=pos||e.end>head.length)break;pos=e.end;
  }
  if(!segmentElement)fail('NOT_MKV','未找到 MKV Segment');
  const segment=segmentElement.start;
  const positions=new Map<number,number>();
  const local=new Map<number,Element>();
  for(let pos=segment;pos<head.length;){
    const e=element(head,pos);if(!e)break;
    if(!positions.has(e.id))positions.set(e.id,pos-segment);
    if(e.size===null||e.end>head.length||e.end<=pos)break;
    if(!local.has(e.id))local.set(e.id,e);
    if(e.id===IDS.SEEKHEAD)parseSeek(head,e,positions);
    if(e.id===IDS.CLUSTER)break;
    pos=e.end;
  }
  const get=async(id:number,max:number)=>{
    const e=local.get(id);
    if(e&&e.size!==null&&e.end-e.start<=max)return {data:head,e};
    const pos=positions.get(id);
    return pos===undefined?null:readElement(read,segment+pos,id,max);
  };
  const tracksData=await get(IDS.TRACKS,HEADER_BYTES);
  if(!tracksData)fail('TRACKS_MISSING','未找到 MKV 轨道索引');
  const info=await get(IDS.INFO,HEADER_BYTES);
  const scale=info?uint(info.data,child(children(info.data,info.e.start,info.e.end),IDS.SCALE))??1000000:1000000;
  if(scale<=0||scale>1000000000)fail('INDEX_INVALID','MKV 时间基准无效');
  const tracks:MkvTrack[]=[];
  const entries=new Map<number,Entry[]>();
  for(const track of children(tracksData.data,tracksData.e.start,tracksData.e.end)){
    if(track.id!==IDS.TRACK)continue;
    const items=children(tracksData.data,track.start,track.end);
    if(uint(tracksData.data,child(items,IDS.TYPE))!==17)continue;
    const number=uint(tracksData.data,child(items,IDS.NUMBER));
    if(number===null||number<1||number>65535||entries.has(number))continue;
    const codec=str(tracksData.data,child(items,IDS.CODEC));
    const language=str(tracksData.data,child(items,IDS.LANGUAGE_IETF))||str(tracksData.data,child(items,IDS.LANGUAGE))||'und';
    const name=str(tracksData.data,child(items,IDS.NAME));
    // Compression/encryption and non-default TrackTimestampScale require a different reader.
    const supported=TEXT_CODECS.includes(codec)&&!child(items,IDS.ENCODINGS)&&!child(items,IDS.TRACK_SCALE);
    tracks.push({number,language:language.slice(0,32),name:name.slice(0,100),codec:codec.slice(0,64),indexed:0,supported});
    entries.set(number,[]);
  }
  if(!tracks.some(t=>t.supported))return {segment,scale,tracks,entries};
  const cues=await get(IDS.CUES,MAX_INDEX_BYTES);
  if(!cues)return {segment,scale,tracks,entries};
  let points=0;
  for(let pos=cues.e.start;pos<cues.e.end;){
    const point=element(cues.data,pos);
    if(!point||point.size===null||point.end>cues.e.end||point.end<=pos)fail('INDEX_INVALID','MKV Cues 索引无效');
    pos=point.end;
    if(point.id!==IDS.CUE_POINT)continue;
    if(++points>MAX_POINTS)fail('INDEX_LIMIT','MKV Cues 条目超过安全上限');
    const parts=children(cues.data,point.start,point.end);
    const time=uint(cues.data,child(parts,IDS.CUE_TIME));
    if(time===null)continue;
    for(const item of parts){
      if(item.id!==IDS.CUE_POSITIONS)continue;
      const fields=children(cues.data,item.start,item.end);
      const number=uint(cues.data,child(fields,IDS.CUE_TRACK));
      if(number===null)continue;
      const list=entries.get(number);
      if(!list)continue;
      const cluster=uint(cues.data,child(fields,IDS.CUE_CLUSTER));
      if(cluster===null)continue;
      const relative=uint(cues.data,child(fields,IDS.CUE_RELATIVE));
      // Without a relative offset, only the first block can be located with a bounded read.
      const blockNumber=uint(cues.data,child(fields,IDS.CUE_BLOCK_NUMBER))??1;
      if(relative===null&&blockNumber!==1)continue;
      const duration=uint(cues.data,child(fields,IDS.CUE_DURATION));
      list.push({time:time*scale/1000000000,cluster,relative,duration:duration===null?null:duration*scale/1000000000});
    }
  }
  for(const track of tracks){
    const list=entries.get(track.number)!;
    list.sort((a,b)=>a.time-b.time);
    track.indexed=list.length;
  }
  return {segment,scale,tracks,entries};
}
function subtitleText(data:Uint8Array,codec:string):string{
  let text=decoder.decode(data).replace(/\0/g,'');
  if(codec==='S_TEXT/ASS'||codec==='S_TEXT/SSA'){
    let offset=0;
    for(let i=0;i<8;i++){const comma=text.indexOf(',',offset);if(comma<0)return '';offset=comma+1;}
    text=text.slice(offset).replace(/\{[^}]*\}/g,'').replace(/\\[Nn]/g,'\n').replace(/\\h/g,' ');
  }
  return text.replace(/\r\n?/g,'\n').trim().slice(0,8000);
}
function decodeBlock(data:Uint8Array,e:Element,track:MkvTrack,scale:number,entry:Entry):MkvCue|null{
  let block=e, duration=entry.duration;
  if(e.id===IDS.BLOCK_GROUP){
    const items=children(data,e.start,e.end);
    const b=child(items,IDS.BLOCK);if(!b)return null;block=b;
    const d=uint(data,child(items,IDS.BLOCK_DURATION));if(d!==null)duration=d*scale/1000000000;
  }else if(e.id!==IDS.SIMPLE_BLOCK)return null;
  const number=vint(data,block.start);
  if(!number||number.unknown||number.value!==track.number)return null;
  const headerEnd=block.start+number.length+3;
  if(headerEnd>block.end||block.end>data.length||(data[headerEnd-1]&6)!==0)return null;
  if(duration===null||!Number.isFinite(duration)||duration<=0)return null;
  const text=subtitleText(data.subarray(headerEnd,block.end),track.codec);
  return text?{start:entry.time,end:entry.time+duration,text}:null;
}
async function readCue(read:ReadRange,index:MkvIndex,track:MkvTrack,entry:Entry,headers:Map<number,Promise<Element>>):Promise<MkvCue|null>{
  const clusterOffset=index.segment+entry.cluster;
  if(!Number.isSafeInteger(clusterOffset)||clusterOffset<0)fail('INDEX_INVALID','MKV Cluster 地址无效');
  let pending=headers.get(clusterOffset);
  if(!pending){
    pending=(async()=>{
      let raw:Uint8Array;
      try{raw=await read(clusterOffset,16);}catch(e){if(e instanceof MkvSubtitleError||(e as Error)?.name==='MkvSubtitleError')fail((e as MkvSubtitleError).code,'Cluster 头：'+(e as Error).message);throw e;}
      const cluster=element(raw,0);
      if(!cluster||cluster.id!==IDS.CLUSTER)fail('INDEX_INVALID','字幕索引未指向有效 Cluster');
      return cluster;
    })();
    headers.set(clusterOffset,pending);
  }
  const cluster=await pending;
  const relative=entry.relative??0;
  const limit=cluster.size===null?MAX_BLOCK_BYTES:Math.min(MAX_BLOCK_BYTES,cluster.size-relative);
  if(limit<=0||relative<0)fail('INDEX_INVALID','字幕索引偏移无效');
  const offset=clusterOffset+cluster.start+relative;
  const readBlock=async(length:number)=>{
    try{return await read(offset,length);}catch(e){if(e instanceof MkvSubtitleError||(e as Error)?.name==='MkvSubtitleError')fail((e as MkvSubtitleError).code,'字幕块：'+(e as Error).message);throw e;}
  };
  let data=await readBlock(entry.relative===null?limit:Math.min(limit,FIRST_BLOCK_BYTES));
  if(entry.relative!==null){
    let block=element(data,0);
    if(!block||block.size===null||block.end>limit)fail('BLOCK_LIMIT','字幕块超过安全读取上限');
    if(block.end>data.length){data=await readBlock(block.end);block=element(data,0);}
    if(!block||block.size===null||block.end>data.length)fail('BLOCK_LIMIT','字幕块不完整');
    return decodeBlock(data,block,track,index.scale,entry);
  }
  // Missing CueRelativePosition: only inspect the first complete block in the Cluster.
  for(const block of children(data,0,data.length)){
    if(block.id===IDS.SIMPLE_BLOCK||block.id===IDS.BLOCK_GROUP)return decodeBlock(data,block,track,index.scale,entry);
  }
  return null;
}
export async function readMkvWindow(read:ReadRange,index:MkvIndex,number:number,window:number,cursor:number){
  const track=index.tracks.find(t=>t.number===number);
  if(!track?.supported)fail('TRACK_UNSUPPORTED','该字幕格式暂不支持');
  const list=index.entries.get(number)||[];
  if(!list.length)fail('NO_CUES','该内嵌字幕没有可用分段索引');
  const start=window*MKV_WINDOW_SECONDS,end=start+MKV_WINDOW_SECONDS;
  // Include overlapping preceding entries and one preceding unknown-duration cue.
  const relevant:Entry[]=[];
  let previous:Entry|undefined;
  for(const e of list){
    if(e.time>=end)break;
    if(e.time>=start||(e.duration!==null&&e.time+e.duration>start))relevant.push(e);
    else if(e.duration===null)previous=e;
  }
  if(previous&&previous.time>=start-60)relevant.unshift(previous);
  const batch=relevant.slice(cursor,cursor+MAX_BATCH);
  const cues:MkvCue[]=[];
  let skipped=0;
  const headers=new Map<number,Promise<Element>>();
  let processed=0;
  let retry:{code:string;message:string}|null=null;
  for(let i=0;i<batch.length;i+=2){
    const found=await Promise.all(batch.slice(i,i+2).map(async e=>{
      try{return {cue:await readCue(read,index,track,e,headers),error:null};}
      catch(error){return {cue:null,error};}
    }));
    for(const result of found){
      if(result.error){
        const e=result.error as MkvSubtitleError;
        if(['TIMEOUT','NETWORK','FORBIDDEN','LIMIT'].includes(e.code)){
          retry={code:e.code,message:e.message};break;
        }
        // Structural errors on a single cue should not discard other subtitles.
        if(!['INDEX_INVALID','BLOCK_LIMIT'].includes(e.code))throw result.error;
        skipped++;
      }else if(result.cue){if(result.cue.end>start&&result.cue.start<end)cues.push(result.cue);}
      else skipped++;
      processed++;
    }
    if(retry)break;
  }
  return {cues,nextCursor:cursor+processed<relevant.length?cursor+processed:null,skipped,retry};
}
