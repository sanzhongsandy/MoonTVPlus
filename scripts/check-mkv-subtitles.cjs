// Optional smoke test: node scripts/check-mkv-subtitles.cjs
// Requires ffmpeg and the project's installed TypeScript dev dependency.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const ts=require('typescript');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'samtv-mkv-'));
(async()=>{
  const parser=path.resolve(__dirname,'../src/lib/netdisk/mkv-indexed-subtitles.ts');
  const compiled=ts.transpileModule(fs.readFileSync(parser,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.CommonJS}}).outputText;
  const js=path.join(dir,'parser.cjs');fs.writeFileSync(js,compiled);
  const {inspectMkv,readMkvWindow}=require(js);
  const srt=path.join(dir,'sample.srt'),ass=path.join(dir,'sample.ass');
  fs.writeFileSync(srt,'1\n00:00:01,000 --> 00:00:03,000\n中文字幕测试\n\n2\n00:00:29,000 --> 00:00:32,000\n跨段字幕\n\n3\n00:00:34,000 --> 00:00:37,000\n第二段\n');
  execFileSync('ffmpeg',['-v','error','-i',srt,'-y',ass]);
  for(const [input,codec] of [[srt,'srt'],[ass,'ass']]){
    const movie=path.join(dir,codec+'.mkv');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x72:rate=5:duration=40','-i',input,'-map','0:v','-map','1:s','-c:v','libx264','-g','10','-c:s',codec,'-metadata:s:s:0','language=chi','-y',movie]);
    const file=fs.readFileSync(movie);let bytes=0,requests=0;
    const read=async(offset,length)=>{bytes+=length;requests++;return file.subarray(offset,offset+length);};
    const index=await inspectMkv(read);
    assert.equal(index.tracks.length,1);const track=index.tracks[0];assert.equal(track.language,'chi');assert.equal(track.indexed,3);assert.equal(track.supported,true);
    const a=await readMkvWindow(read,index,track.number,0,0),b=await readMkvWindow(read,index,track.number,1,0);
    assert.deepEqual(a.cues.map(x=>[x.start,x.end,x.text]),[[1,3,'中文字幕测试'],[29,32,'跨段字幕']]);
    assert.deepEqual(b.cues.map(x=>[x.start,x.end,x.text]),[[29,32,'跨段字幕'],[34,37,'第二段']]);
    assert.equal(a.skipped+b.skipped,0);assert.equal(a.nextCursor,null);assert.equal(b.nextCursor,null);
    assert(bytes<file.length);console.log(codec,'PASS',{bytes,requests,fileSize:file.length});
    // A transient failure on the second cue must preserve the first and resume at its cursor.
    const {MkvSubtitleError}=require(js);
    const entries=index.entries.get(track.number);
    const second=entries[1];
    let failed=false;
    const flaky=async(offset,length)=>{
      if(!failed&&offset===index.segment+second.cluster&&second.cluster!==entries[0].cluster){
        failed=true;throw new MkvSubtitleError('TIMEOUT','simulated transient Range timeout');
      }
      return file.subarray(offset,offset+length);
    };
    if(second.cluster!==entries[0].cluster){
      const partial=await readMkvWindow(flaky,index,track.number,0,0);
      assert.equal(partial.retry?.code,'TIMEOUT');
      assert.equal(partial.nextCursor,1);
      assert.equal(partial.cues[0].text,'中文字幕测试');
      const resumed=await readMkvWindow(read,index,track.number,0,partial.nextCursor);
      assert.equal(resumed.retry,null);
      assert.equal(resumed.cues[0].text,'跨段字幕');
      console.log(codec,'partial retry/resume PASS');
    }
  }
  await assert.rejects(()=>inspectMkv(async()=>new Uint8Array([0,1,2,3])),e=>e.code==='NOT_MKV');
  console.log('Invalid container rejection PASS');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
