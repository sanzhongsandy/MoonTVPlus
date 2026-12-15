import { NextRequest, NextResponse } from 'next/server';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { requireFeaturePermission } from '@/lib/permissions';
import { quarkTVStatus, invalidateQuarkSubtitleStatus, getQuarkTVLinks, diagnoseQuarkTVLinks, readQuarkTVSubtitle } from '@/lib/netdisk/quark-tv.server';
import { cachedQuarkFolder } from '@/lib/netdisk/quark-tv-folder-cache';
import { getQuarkMkvTracks, getQuarkMkvWindow } from '@/lib/netdisk/quark-mkv-subtitles.server';
import { MkvSubtitleError } from '@/lib/netdisk/mkv-indexed-subtitles';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){return handle(request,false);}
export async function POST(request:NextRequest){
  if(request.headers.get('origin')!==request.nextUrl.origin||request.nextUrl.searchParams.get('action')!=='refresh')return NextResponse.json({error:'无效刷新请求'},{status:403,headers:{'Cache-Control':'private, no-store'}});
  return handle(request,true);
}
async function handle(request:NextRequest,refresh:boolean){
  const auth=getAuthInfoFromCookie(request);
  // A personal drive cookie belongs to the site owner, not every registered viewer.
  if(!auth?.username || auth.username!==process.env.USERNAME) return NextResponse.json({error:'仅站长可访问个人夸克网盘'},{status:403});
  const permission=await requireFeaturePermission(request,'private_library');
  if(permission instanceof NextResponse)return permission;
  const q=request.nextUrl.searchParams;
  const tv=await quarkTVStatus(q.get('action')==='subtitle-window').catch(()=>null);
  if(q.get('action')==='status')return tv?NextResponse.json(tv,{headers:{'Cache-Control':'private, no-store'}}):NextResponse.json({error:'QuarkTV 存储暂不可用，请检查数据库迁移或密钥'},{status:503});
  if(!tv?.enabled||!tv.configured)return NextResponse.json({error:'请先在管理后台完成夸克扫码登录'},{status:503,headers:{'Cache-Control':'private, no-store'}});
  const id=q.get('id')||'0';
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(id))return NextResponse.json({error:'无效文件编号'},{status:400});
  const headers={'Cache-Control':'private, no-store'};
  try{
    if(q.get('action')==='subtitle'){
      const folder=q.get('folder')||'';
      if(!/^[a-zA-Z0-9_-]{1,128}$/.test(folder)||id==='0')return NextResponse.json({error:'无效字幕编号'},{status:400,headers});
      try{return NextResponse.json(await readQuarkTVSubtitle(folder,id),{headers});}catch{return NextResponse.json({error:'字幕读取失败，仅支持同目录 1 MB 内 SRT / VTT 字幕'},{status:502,headers});}
    }
    if(q.get('action')==='subtitle-tracks'||q.get('action')==='subtitle-window'){
      if(id==='0')return NextResponse.json({error:'请选择视频文件'},{status:400,headers});
      try{
        if(q.get('action')==='subtitle-tracks')return NextResponse.json({...await getQuarkMkvTracks(tv.directoryCacheScope,id),cacheScope:tv.directoryCacheScope},{headers});
        const track=Number(q.get('track')),window=Number(q.get('window')),cursor=Number(q.get('cursor')||'0');
        if(!q.has('track')||!q.has('window')||!Number.isInteger(track)||track<1||track>65535||
          !Number.isInteger(window)||window<0||window>12000||!Number.isInteger(cursor)||cursor<0||cursor>100)
          return NextResponse.json({error:'字幕分段参数无效'},{status:400,headers});
        const result=await getQuarkMkvWindow(tv.directoryCacheScope,id,track,window,cursor);
        if(result.retry?.code==='FORBIDDEN')invalidateQuarkSubtitleStatus();
        return NextResponse.json({...result,cacheScope:tv.directoryCacheScope},{headers});
      }catch(error){
        if(error instanceof MkvSubtitleError||((error as Error|undefined)?.name==='MkvSubtitleError')){
          const e=error as MkvSubtitleError;
          if(e.code==='FORBIDDEN')invalidateQuarkSubtitleStatus();
          return NextResponse.json({error:e.message,code:e.code},{status:422,headers});
        }
        return NextResponse.json({error:'内嵌字幕读取失败，请重试或使用外挂字幕'},{status:502,headers});
      }
    }
    if(q.get('action')==='subtitle-range'){
      // Owner-only bounded two-byte probe, never returns a signed URL or video bytes.
      if(id==='0')return NextResponse.json({error:'请选择视频文件'},{status:400,headers});
      const lines=await diagnoseQuarkTVLinks(id,true);
      return NextResponse.json({result:lines[0]?.result||'无原画线路'},{headers});
    }
    if(q.get('action')==='diagnose'){
      if(process.env.NODE_ENV!=='development'||process.env.SAMTV_LOCAL_DEV!=='1')return NextResponse.json({error:'仅本地开发环境支持直连检测'},{status:403,headers});
      if(id==='0')return NextResponse.json({error:'请选择视频文件'},{status:400,headers});
      return NextResponse.json({lines:await diagnoseQuarkTVLinks(id)},{headers});
    }
    if(q.get('action')==='play'){
      if(id==='0')return NextResponse.json({error:'请选择视频文件'},{status:400});
      const candidates=await getQuarkTVLinks(id);return NextResponse.json({...candidates[0],alternatives:candidates.slice(1),mode:'tv'},{headers});
    }
    const page=Number(q.get('page')||'1');
    if(!Number.isInteger(page)||page<1||page>200)return NextResponse.json({error:'无效页码'},{status:400});
    const sort=q.get('sort')||'name';
    if(sort!=='name'&&sort!=='newest'&&sort!=='oldest')return NextResponse.json({error:'无效排序'},{status:400,headers});
    if(refresh&&page!==1)return NextResponse.json({error:'刷新必须从第一页开始'},{status:400,headers});
    return NextResponse.json(await cachedQuarkFolder(tv.directoryCacheScope,id,page,sort,refresh),{headers});
  }catch(error){const message=error instanceof Error?error.message:'';return NextResponse.json({error:message==='TV_AUTH_REJECTED'?'QuarkTV 授权被拒绝或已失效，请重新授权':/^TV_(?:API|TOKEN|TOKEN_HTTP)_(?:HTTP_\d{3}|RESPONSE_-?\d+|NETWORK|TIMEOUT|INVALID_RESPONSE|REJECTED)$/.test(message)?'夸克取流接口失败：'+message:'QuarkTV 接口暂不可用，请检查授权配置'},{status:502});}
}
