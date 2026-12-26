(function(root,factory){const core=typeof module==='object'&&module.exports?require('./sync-core.js'):root.ZhoujiSyncCore;const api=factory(core);if(typeof module==='object'&&module.exports)module.exports=api;else root.ZhoujiSyncRuntime=api})(typeof globalThis!=='undefined'?globalThis:this,function(Core){
'use strict';
const STATE_KEY='zhouji-sync-state-v1',BACKUP_KEY='zhouji-sync-first-backup-v1';
function create(options){const {storage,api,getDb,setDb}=options,now=options.now||(()=>new Date().toISOString());let state=null,busy=false,timer=null,dirtyWhileBusy=false,lastAuto=0,onStatus=options.onStatus||(()=>{});
 const persist=()=>{storage.setItem(STATE_KEY,JSON.stringify(state));onStatus(status())};
 let blocked=false;
 function init(db){
  blocked=true;
  state=JSON.parse(storage.getItem(STATE_KEY)||'null');
  if(state&&(state.schema!==1||!Array.isArray(state.outbox)||!state.known))throw Error('同步状态异常，已暂停');
  if(!state)state={...Core.initialState(db),everSynced:false};state=Core.resolveEquivalentConflicts(state,db);
  if(storage.getItem('zhouji-write-pending'))state=Core.capture(state,db);
  persist();blocked=false;return status()}
 function canAuto(){return !blocked&&api.configured()&&!!api.getSession()&&(typeof navigator==='undefined'||navigator.onLine)&&(typeof document==='undefined'||!document.hidden)}
 function schedule(delay=1200){if(!canAuto())return;clearTimeout(timer);timer=setTimeout(()=>{timer=null;if(busy){dirtyWhileBusy=true;return}lastAuto=Date.now();sync().catch(()=>{})},delay);timer.unref?.()}
 function autoSync(){if(!canAuto()||busy)return;if(Date.now()-lastAuto<4000)return;schedule(0)}
 function capture(db){
  if(blocked)throw Error('同步存储异常，请备份后重启');
  if(!state)init(db);
  state=Core.capture(state,db);
  try{persist()}catch(error){blocked=true;throw error}
  if(busy)dirtyWhileBusy=true;else schedule();return status()}
 function status(){const session=api.getSession?.();return{configured:api.configured(),signedIn:!!session,email:session?.user?.email||'',online:typeof navigator==='undefined'||navigator.onLine,pending:state?.outbox?.length||0,conflicts:state?.conflicts?.length||0,lastSyncAt:state?.lastSyncAt||'',lastError:state?.lastError||'',busy}}
 async function sync(){
  if(blocked||options.paused?.())throw Error('本地存储异常，请先备份');
  if(busy)return status();if(!api.configured())throw Error('云同步尚未配置');if(!api.getSession())throw Error('请先登录');busy=true;state.lastError='';onStatus(status());try{
   const current=getDb();if(!storage.getItem(BACKUP_KEY))storage.setItem(BACKUP_KEY,JSON.stringify({createdAt:now(),db:current}));
   if(!state.everSynced){state.known={};state=Core.capture(state,current);state.everSynced=true;persist()}
   // Only send operations queued at the beginning of this cycle. Edits made
   // during a request are persisted separately and retried on the next cycle.
   const ids=state.outbox.map(op=>op.opId);
   for(let offset=0;offset<ids.length;offset+=500){
    const batch=new Set(ids.slice(offset,offset+500));
    const pending=state.outbox.filter(op=>batch.has(op.opId));
    if(!pending.length)continue;
    pending.forEach(op=>op.sent=true);
    persist();
    const sent=JSON.parse(JSON.stringify(pending));
    const results=await api.apply(sent);
    if(!Array.isArray(results)||results.length!==sent.length||new Set(results.map(r=>r.op_id)).size!==sent.length||
       results.some(r=>!batch.has(r.op_id)||!['applied','conflict'].includes(r.status)||!(Number(r.version)>0))){
      throw Error('上传确认不完整，已保留待上传记录');
    }
    for(const result of results){
     const original=sent.find(x=>x.opId===result.op_id);
     const op=state.outbox.find(x=>x.entityType===original.entityType&&x.entityId===original.entityId);
     if(!op)continue;
     if(result.status==='conflict'){
      const row={entity_type:op.entityType,entity_id:op.entityId,version:result.version,payload:result.payload,deleted_at:result.deleted_at||null};
      state=Core.applyRemote(state,getDb(),[row]).state;
      state.outbox=state.outbox.filter(x=>x.opId!==op.opId);
     }else{
      if(op.opId!==original.opId){
       op.baseVersion=Number(result.version);
       dirtyWhileBusy=true;
      }else state.outbox=state.outbox.filter(x=>x!==op);
      const known=state.known[op.entityType+':'+op.entityId];
      if(known)known.version=Number(result.version);
     }
    }
    persist();
   }
   await readPages(state.cursor||0,(rows,cursor)=>{
    const fresh=rows.filter(row=>!state.outbox.some(op=>op.entityType===row.entity_type&&op.entityId===String(row.entity_id)&&op.baseVersion>=Number(row.version)));
    const applied=Core.applyRemote(state,getDb(),fresh);
    setDb(applied.db);
    state=applied.state;
    state.cursor=cursor;
    persist();
   });
   state.lastSyncAt=now();state.lastError='';persist();return status();
 }catch(error){state.lastError=String(error.message||error);persist();throw error}finally{busy=false;onStatus(status());if(dirtyWhileBusy){dirtyWhileBusy=false;schedule(1200)}}}
 async function readPages(cursor,consume){
  while(true){
   const rows=await api.pull(cursor);
   if(!Array.isArray(rows))throw Error('拉取结果异常，已保留同步进度');
   if(!rows.length)return;
   const next=Math.max(...rows.map(row=>Number(row.change_seq)));
   if(!Number.isSafeInteger(next)||next<=cursor)throw Error('云端进度异常，请稍后重试');
   consume(rows,next);
   if(rows.length<500)return;
   cursor=next;
  }
 }
 async function diagnose(){
  if(!api.getSession())throw Error('请先登录');
  const rows=[];
  await readPages(0,page=>rows.push(...page));
  return Core.compare(getDb(),rows);
 }
 function conflicts(){return JSON.parse(JSON.stringify(state?.conflicts||[]))}
 function resolve(expected,choice){
  if(busy||blocked||options.paused?.())throw Error('请等待同步和保存完成');
  const next=Core.resolve(state,getDb(),expected,choice);
  if(choice==='remote')setDb(next.db);
  state=next.state;
  try{persist()}catch(error){blocked=true;throw error}
  if(choice==='local')schedule();
 }
 function clearSessionData(){state={...Core.initialState(getDb()),everSynced:false};persist()}
 if(typeof window!=='undefined'){window.addEventListener('online',()=>{onStatus(status());autoSync()});window.addEventListener('offline',()=>onStatus(status()));window.addEventListener('focus',autoSync);document.addEventListener('visibilitychange',()=>{if(!document.hidden)autoSync()});const poll=setInterval(()=>{if(!document.hidden&&!state?.lastError)autoSync()},60000);poll.unref?.()}
 return{init,capture,sync,autoSync,status,clearSessionData,api,diagnose,conflicts,resolve};
}
return{create,STATE_KEY,BACKUP_KEY};
});
