// Verify binding types without printing settings or secret values.
async function main(){
  const {CLOUDFLARE_API_TOKEN:token,CLOUDFLARE_ACCOUNT_ID:account}=process.env;
  if(!token||!account)throw Error('Cloudflare credentials missing');
  const expected=['PASSWORD'];
  if(process.env.UPSTASH_TOKEN)expected.push('UPSTASH_TOKEN');
  if(process.env.QUARK_TV_STORAGE_KEY)expected.push('QUARK_TV_STORAGE_KEY');
  for(const name of expected){
    const url='https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(account)+'/workers/scripts/moontv-plus/secrets/'+name;
    const res=await fetch(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!res.ok)throw Error('Secret verification failed for '+name+' (HTTP '+res.status+')');
    const data=await res.json();
    if(!data.success||data.result?.name!==name||data.result?.type!=='secret_text')throw Error('Secret type verification failed for '+name);
    console.log(name+' verified as secret_text');
  }
}
main().catch(()=>{console.error('Cloudflare secret verification failed; inspect bindings before proceeding');process.exitCode=1;});
