(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ZhoujiSyncCore=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const clone=value=>JSON.parse(JSON.stringify(value));
const hash=value=>JSON.stringify(value);
function stable(value){if(Array.isArray(value))return`[${value.map(stable).join(',')}]`;if(value&&typeof value==='object')return`{${Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+stable(value[key])).join(',')}}`;return JSON.stringify(value)}
function comparable(type,value){const copy=clone(value);if(type==='category'&&copy)delete copy.order;return copy}
const equivalent=(type,a,b)=>stable(comparable(type,a))===stable(comparable(type,b));
function entities(db){const out=[];const add=(entityType,entityId,payload)=>out.push({key:`${entityType}:${entityId}`,entityType,entityId:String(entityId),payload:clone(payload)});
 (db.categories||[]).forEach((item,order)=>add('category',item.id,{...item,order}));
 (db.entries||[]).forEach(item=>add('entry',item.id,item));
 (db.blocks||[]).forEach(item=>add('block',item.id,item));
 (db.offDays||[]).forEach(date=>add('off_day',date,{date}));
 (db.checklists?.someday||[]).forEach((item,order)=>add('someday',item.id,{...item,order}));
 (db.checklists?.errands||[]).forEach((item,order)=>add('errand',item.id,{...item,order}));
 (db.workItems||[]).forEach(item=>add('work',item.id,item));
 return out.sort((a,b)=>a.key.localeCompare(b.key));
}
function initialState(db){const known={};entities(db).forEach(item=>known[item.key]={hash:hash(item.payload),version:0,deleted:false});return{schema:1,known,outbox:[],conflicts:[],cursor:0,lastSyncAt:'',lastError:''}}
function capture(input,db,idFactory){const state=clone(input||initialState(db)),current=new Map(entities(db).map(item=>[item.key,item])),makeId=idFactory||(()=>`sync-${Date.now()}-${Math.random().toString(36).slice(2,9)}`);state.known=state.known||{};state.outbox=state.outbox||[];state.conflicts=state.conflicts||[];
 const keys=new Set([...Object.keys(state.known),...current.keys()]);keys.forEach(key=>{const item=current.get(key),before=state.known[key],nextHash=item?hash(item.payload):'';if(before&&before.hash===nextHash&&before.deleted===!item)return;
  const split=key.indexOf(':'),entityType=item?.entityType||key.slice(0,split),entityId=item?.entityId||key.slice(split+1),existing=state.outbox.find(op=>op.entityType===entityType&&op.entityId===entityId);
  const conflict=state.conflicts.find(value=>value.entityType===entityType&&value.entityId===entityId);
  if(conflict){
   // Further edits update the local candidate, never imply consent to overwrite the other device.
   conflict.localPayload=item?item.payload:null;
   state.known[key]={hash:nextHash,version:conflict.remoteVersion,deleted:!item};
   state.outbox=state.outbox.filter(op=>op!==existing);
   return;
  }
  const change={opId:existing&&!existing.sent?existing.opId:String(makeId()),entityType,entityId,baseVersion:existing?.baseVersion??before?.version??0,payload:item?item.payload:null,deleted:!item};
  if(existing)Object.assign(existing,change,{sent:false});else state.outbox.push(change);state.known[key]={hash:nextHash,version:before?.version||0,deleted:!item};
 });return state}
function put(db,type,id,payload,deleted){const remove=(list)=>list.filter(item=>String(item.id)!==String(id));if(type==='category'){db.categories=remove(db.categories||[]);if(!deleted)db.categories.push(clone(payload));db.categories.sort((a,b)=>(a.order||0)-(b.order||0));db.categories.forEach(x=>delete x.order)}
 else if(type==='entry'){db.entries=remove(db.entries||[]);if(!deleted)db.entries.push(clone(payload))}
 else if(type==='block'){db.blocks=remove(db.blocks||[]);if(!deleted)db.blocks.push(clone(payload))}
 else if(type==='off_day'){db.offDays=(db.offDays||[]).filter(date=>date!==id);if(!deleted)db.offDays.push(payload.date||id);db.offDays=[...new Set(db.offDays)].sort()}
 else if(type==='someday'||type==='errand'){const name=type==='someday'?'someday':'errands';db.checklists=db.checklists||{someday:[],errands:[]};db.checklists[name]=remove(db.checklists[name]||[]);if(!deleted)db.checklists[name].push(clone(payload));db.checklists[name].sort((a,b)=>(a.order||0)-(b.order||0));db.checklists[name].forEach((x,i)=>x.order=i)}
 else if(type==='work'){db.workItems=remove(db.workItems||[]);if(!deleted)db.workItems.push(clone(payload))}return db}
function applyRemote(input,sourceDb,rows){const state=clone(input),db=clone(sourceDb);state.conflicts=state.conflicts||[];state.known=state.known||{};(rows||[]).forEach(row=>{const type=row.entity_type,id=String(row.entity_id),key=`${type}:${id}`,pending=(state.outbox||[]).find(op=>op.entityType===type&&op.entityId===id),unresolved=state.conflicts.find(c=>c.entityType===type&&c.entityId===id),deleted=!!row.deleted_at;
 // A delayed page or replay must never roll back a newer edit or tombstone.
 const version=Math.max(state.known[key]?.version||0,unresolved?.remoteVersion||0);
 if(Number(row.version)<version)return;
 if(pending&&((deleted&&pending.deleted)||(!deleted&&!pending.deleted&&equivalent(type,pending.payload,row.payload)))){state.known[key]={hash:deleted?'':hash(pending.payload),version:Number(row.version)||0,deleted};return}
 if(pending&&!unresolved){const duplicate=state.conflicts.some(c=>c.entityType===type&&c.entityId===id&&c.remoteVersion===row.version);if(!duplicate)state.conflicts.push({id:`conflict-${Date.now()}-${state.conflicts.length}`,entityType:type,entityId:id,localPayload:clone(pending.payload),remotePayload:clone(row.payload),remoteDeleted:deleted,remoteVersion:Number(row.version)||0,createdAt:new Date().toISOString()});return}
 if(unresolved){if(pending)unresolved.localPayload=clone(pending.payload);unresolved.remotePayload=clone(row.payload);unresolved.remoteDeleted=deleted;unresolved.remoteVersion=Number(row.version)||0;state.known[key]={...(state.known[key]||{}),version:Number(row.version)||0};return}
 put(db,type,id,row.payload,deleted);state.known[key]={hash:deleted?'':hash(row.payload),version:Number(row.version)||0,deleted};
 });return{state,db}}
function resolveEquivalentConflicts(input,db){const state=clone(input),current=new Map(entities(db).map(item=>[item.key,item]));state.known=state.known||{};state.conflicts=(state.conflicts||[]).filter(conflict=>{const key=`${conflict.entityType}:${conflict.entityId}`,item=current.get(key),same=conflict.remoteDeleted?!item:!!item&&equivalent(conflict.entityType,item.payload,conflict.remotePayload);if(!same)return true;state.known[key]={hash:item?hash(item.payload):'',version:Number(conflict.remoteVersion)||0,deleted:!!conflict.remoteDeleted};return false});return state}
function resolve(input,db,expected,choice){
 const state=clone(input);
 const conflict=state.conflicts.find(c=>c.id===expected.id);
 if(!conflict||stable(conflict)!==stable(expected))throw Error('冲突已变化，请重新查看');
 const {entityType,entityId,remoteVersion,remoteDeleted,remotePayload}=conflict;
 const key=entityType+':'+entityId;
 const local=entities(db).find(item=>item.key===key)?.payload??null;
 if(!equivalent(entityType,local,conflict.localPayload))throw Error('本地记录已变化，请重新查看');
 state.conflicts=state.conflicts.filter(c=>c.entityType!==entityType||c.entityId!==entityId);
 state.outbox=state.outbox.filter(op=>op.entityType!==entityType||op.entityId!==entityId);
 const next=clone(db);
 if(choice==='remote'){
  if(remoteDeleted&&entityType==='category'&&(next.categories.length===1||next.entries.some(e=>e.plan?.categoryId===entityId||e.actual?.categoryId===entityId)))throw Error('分类仍在使用，请先调整相关日程');
  put(next,entityType,entityId,remotePayload,remoteDeleted);
 }else if(choice==='local'){
  state.outbox.push({entityType,entityId,payload:local,deleted:!local,baseVersion:remoteVersion,opId:'resolve-'+Date.now()+'-'+Math.random().toString(36).slice(2)});
 }else throw Error('请选择保留版本');
 const value=choice==='local'?local:remoteDeleted?null:remotePayload;
 state.known[key]={version:remoteVersion,hash:value?hash(value):'',deleted:!value};
 return {state,db:next};
}
function compare(db,rows){
 const local=new Map(entities(db).map(item=>[item.key,item.payload]));
 const remote=new Map();
 let invalid=0,changed=0,onlyCloud=0;
 for(const row of rows){
  if(row.deleted_at)continue;
  if(!row.payload||String(row.payload.id??row.payload.date)!==String(row.entity_id)){invalid++;continue}
  remote.set(row.entity_type+':'+row.entity_id,row);
 }
 for(const [key,row] of remote){
  if(!local.has(key))onlyCloud++;
  else if(!equivalent(row.entity_type,local.get(key),row.payload))changed++;
  local.delete(key);
 }
 return {onlyLocal:local.size,onlyCloud,changed,invalid};
}
return{entities,initialState,capture,applyRemote,resolveEquivalentConflicts,resolve,compare};
});
