(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ZhoujiSupabaseRest=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const SESSION_KEY='zhouji-sync-session-v1';
function createApi(config,storage,fetchImpl){const base=String(config?.url||'').replace(/\/$/,''),key=String(config?.publishableKey||''),request=fetchImpl||fetch;
 function configured(){return /^https:\/\/.+\.supabase\.co$/.test(base)&&key.length>10}
 const ownerKey='zhouji-local-owner-v1';
 function getSession(){
  const session=JSON.parse(storage.getItem(SESSION_KEY)||'null');
  const owner=storage.getItem(ownerKey);
  if(!session?.user?.id||owner&&owner!==session.user.id)return null;
  if(!owner)storage.setItem(ownerKey,session.user.id);
  return session;
 }
 getSession();
 function saveSession(data){
  const owner=storage.getItem(ownerKey);
  if(!data?.user?.id||owner&&owner!==data.user.id)throw Error('本地数据已绑定其他账号，请使用原账号或独立浏览器配置登录');
  storage.setItem(ownerKey,data.user.id);
  const session={...data,expires_at:Date.now()+Math.max(60,Number(data.expires_in)||3600)*1000};storage.setItem(SESSION_KEY,JSON.stringify(session));return session}
 async function call(path,options={}){if(!configured())throw Error('云同步尚未配置');const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),20000);
 try{
 const response=await request(base+path,{...options,signal:controller.signal,headers:{apikey:key,'Content-Type':'application/json',...(options.headers||{})}});let body=null;try{body=await response.json()}catch{}if(!response.ok)throw Error(body?.msg||body?.message||body?.error_description||`网络请求失败（${response.status}）`);return body
 }catch(error){
  if(controller.signal.aborted)throw Error('网络请求超时，请重试');
  throw error;
 }finally{clearTimeout(timer)}
 }
 async function signIn(email,password){return saveSession(await call('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email:String(email).trim(),password:String(password)})}))}
 async function activeSession(){let session=getSession();if(!session)throw Error('请先登录');if(session.expires_at>Date.now()+60000)return session;const data=await call('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})});if(getSession()?.refresh_token!==session.refresh_token)throw Error('登录状态已变更');session=saveSession(data);return session}
 async function rpc(name,args){const session=await activeSession();return call(`/rest/v1/rpc/${name}`,{method:'POST',headers:{Authorization:`Bearer ${session.access_token}`},body:JSON.stringify(args)})}
 async function apply(operations){return rpc('zhouji_apply_changes',{p_operations:operations.map(op=>({op_id:op.opId,entity_type:op.entityType,entity_id:op.entityId,base_version:op.baseVersion,payload:op.payload,deleted:!!op.deleted}))})}
 async function pull(cursor){return rpc('zhouji_pull_changes',{p_after_seq:Number(cursor)||0,p_limit:500})}
 async function signOut(){const session=getSession();try{if(session?.access_token)await call('/auth/v1/logout',{method:'POST',headers:{Authorization:`Bearer ${session.access_token}`}})}finally{storage.removeItem(SESSION_KEY)}}
 return{configured,getSession,signIn,signOut,apply,pull};
}
return{createApi,SESSION_KEY};
});
