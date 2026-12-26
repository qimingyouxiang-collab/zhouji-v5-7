(function(root,factory){const core=typeof module==='object'&&module.exports?require('./sync-core.js'):root.ZhoujiSyncCore;const api=factory(core);if(typeof module==='object'&&module.exports)module.exports=api;else root.ZhoujiSyncRuntime=api})(typeof globalThis!=='undefined'?globalThis:this,function(Core){
'use strict';
const STATE_KEY='zhouji-sync-state-v1',BACKUP_KEY='zhouji-sync-first-backup-v1';
function create(options){const {storage,api,getDb,setDb}=options,now=options.now||(()=>new Date().toISOString());let state=null,busy=false,timer=null,dirtyWhileBusy=false,lastAuto=0,onStatus=options.onStatus||(()=>{});
 const persist=()=>{storage.setItem(STATE_KEY,JSON.stringify(state));onStatus(status())};
 function init(db){try{state=JSON.parse(storage.getItem(STATE_KEY)||'null')}catch{}if(!state||state.schema!==1)state={...Core.initialState(db),everSynced:false};state=Core.resolveEquivalentConflicts(state,db);persist();return status()}
 function canAuto(){return api.configured()&&!!api.getSession()&&(typeof navigator==='undefined'||navigator.onLine)&&(typeof document==='undefined'||!document.hidden)}
 function schedule(delay=1200){if(!canAuto())return;clearTimeout(timer);timer=setTimeout(()=>{timer=null;if(busy){dirtyWhileBusy=true;return}lastAuto=Date.now();sync().catch(()=>{})},delay);timer.unref?.()}
 function autoSync(){if(!canAuto()||busy)return;if(Date.now()-lastAuto<4000)return;schedule(0)}
 function capture(db){if(!state)init(db);state=Core.capture(state,db);persist();if(busy)dirtyWhileBusy=true;else schedule();return status()}
 function status(){const session=api.getSession?.();return{configured:api.configured(),signedIn:!!session,email:session?.user?.email||'',online:typeof navigator==='undefined'||navigator.onLine,pending:state?.outbox?.length||0,conflicts:state?.conflicts?.length||0,lastSyncAt:state?.lastSyncAt||'',lastError:state?.lastError||'',busy}}
 async function sync(){if(busy)return status();if(!api.configured())throw Error('云同步尚未配置');if(!api.getSession())throw Error('请先登录');busy=true;state.lastError='';onStatus(status());try{
   const current=getDb();if(!storage.getItem(BACKUP_KEY))storage.setItem(BACKUP_KEY,JSON.stringify({createdAt:now(),db:current}));
   if(!state.everSynced){state.known={};state=Core.capture(state,current);state.everSynced=true;persist()}
   if(state.outbox.length){for(const op of state.outbox)op.sent=true;
   persist();
   const sent=state.outbox.map(op=>JSON.parse(JSON.stringify(op))),results=await api.apply(sent);for(const result of results||[]){const original=sent.find(x=>x.opId===result.op_id),op=original&&state.outbox.find(x=>x.entityType===original.entityType&&x.entityId===original.entityId);if(!op||!original)continue;const changed=JSON.stringify(op.payload)!==JSON.stringify(original.payload)||op.deleted!==original.deleted;if(result.status==='conflict'){const applied=Core.applyRemote(state,getDb(),[{entity_type:op.entityType,entity_id:op.entityId,version:result.version,payload:result.payload,deleted_at:result.deleted_at||null}]);setDb(applied.db);state=applied.state}if(changed&&result.status==='conflict'){state.outbox=state.outbox.filter(x=>x.opId!==op.opId);continue}if(changed&&result.status!=='conflict'){op.opId=`sync-${Date.now()}-${Math.random().toString(36).slice(2,9)}`;op.baseVersion=Number(result.version)||op.baseVersion;dirtyWhileBusy=true}else state.outbox=state.outbox.filter(x=>x.opId!==result.op_id);const known=state.known[`${op.entityType}:${op.entityId}`];if(known&&result.status!=='conflict')known.version=Number(result.version)||known.version}}
   let rows=await api.pull(state.cursor||0);while(rows?.length){const fresh=rows.filter(row=>!state.outbox.some(op=>op.entityType===row.entity_type&&op.entityId===String(row.entity_id)&&op.baseVersion>=Number(row.version)));const applied=Core.applyRemote(state,getDb(),fresh);setDb(applied.db);state=applied.state;state.cursor=Math.max(state.cursor||0,...rows.map(row=>Number(row.change_seq)||0));if(rows.length<500)break;rows=await api.pull(state.cursor)}
   state.lastSyncAt=now();state.lastError='';persist();return status();
 }catch(error){state.lastError=String(error.message||error);persist();throw error}finally{busy=false;onStatus(status());if(dirtyWhileBusy){dirtyWhileBusy=false;schedule(1200)}}}
 function clearSessionData(){state={...Core.initialState(getDb()),everSynced:false};persist()}
 if(typeof window!=='undefined'){window.addEventListener('online',()=>{onStatus(status());autoSync()});window.addEventListener('offline',()=>onStatus(status()));window.addEventListener('focus',autoSync);document.addEventListener('visibilitychange',()=>{if(!document.hidden)autoSync()});const poll=setInterval(()=>{if(!document.hidden&&!state?.lastError)autoSync()},60000);poll.unref?.()}
 return{init,capture,sync,autoSync,status,clearSessionData,api};
}
return{create,STATE_KEY,BACKUP_KEY};
});
