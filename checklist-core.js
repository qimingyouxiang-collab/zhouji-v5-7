(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ZhoujiLists=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const TYPES=['someday','errands'],FREQUENCIES=['none','daily','weekly','free','legacy'];
function type(v){if(!TYPES.includes(v))throw Error('清单类型无效');return v}function clone(v){return JSON.parse(JSON.stringify(v))}function frequency(v,n){return n==='errands'?'none':FREQUENCIES.includes(v)?v:'none'}function pad(v){return String(v).padStart(2,'0')}
function beijingParts(now){const d=new Date(now||Date.now());if(Number.isNaN(d.getTime()))throw Error('完成时间无效');const x=new Date(d.getTime()+28800000);return{year:x.getUTCFullYear(),month:x.getUTCMonth()+1,day:x.getUTCDate()}}
function periodKey(freq,now){const p=beijingParts(now);if(freq==='daily')return`${p.year}-${pad(p.month)}-${pad(p.day)}`;if(freq==='weekly'){const d=new Date(Date.UTC(p.year,p.month-1,p.day)),weekday=d.getUTCDay()||7;d.setUTCDate(d.getUTCDate()+4-weekday);const y=d.getUTCFullYear(),start=new Date(Date.UTC(y,0,1)),week=Math.ceil((((d-start)/86400000)+1)/7);return`${y}-W${pad(week)}`}return''}
function cleanHistory(v){const seen=new Set();return(Array.isArray(v)?v:[]).slice(0,10000).map(r=>{if(!r||typeof r!=='object')return null;const period=String(r.period||''),completedAt=String(r.completedAt||'');if(!period||seen.has(period))return null;seen.add(period);return{period,completedAt}}).filter(Boolean)}
function groupOf(item){
 if(['list','practice'].includes(item.group))return item.group;
 return ['daily','weekly','free'].includes(item.frequency)?'practice':'list';
}
function cleanItem(v,i,n){if(!v||typeof v!=='object')return null;const title=String(v.title||'').trim().slice(0,200);if(!title)return null;const freq=frequency(v.frequency||(v.repeatable?'legacy':'none'),n);return{id:String(v.id||`legacy-${i}`),title,...(n==='someday'&&['list','practice'].includes(v.group)?{group:v.group}:{}),frequency:freq,completed:freq==='none'&&!!v.completed,count:Math.max(0,Math.floor(Number(v.count)||0)),completedAt:v.completedAt?String(v.completedAt):'',completionHistory:cleanHistory(v.completionHistory),order:i}}
function migrate(input){const db=input&&typeof input==='object'?clone(input):{},source=db.checklists&&typeof db.checklists==='object'?db.checklists:{};db.checklists={};TYPES.forEach(n=>{db.checklists[n]=(Array.isArray(source[n])?source[n]:[]).slice(0,5000).map((v,i)=>cleanItem(v,i,n)).filter(Boolean).map((v,i)=>({...v,order:i}))});db.version=Math.max(5,Number(db.version)||0);return db}
function update(db,n,fn){type(n);const next={...db,...migrate({version:db.version,checklists:db.checklists})};next.checklists[n]=fn(next.checklists[n]).map((v,i)=>({...v,order:i}));return next}
function add(db,n,title,freq,idFactory,group){const value=String(title||'').trim();if(!value)throw Error('名称不能为空');const makeId=typeof idFactory==='function'?idFactory:()=>`item-${Date.now()}-${Math.random().toString(36).slice(2,8)}`,selected=frequency(typeof freq==='string'?freq:(freq?'legacy':'none'),n);return update(db,n,list=>[...list,{id:String(makeId()),title:value.slice(0,200),frequency:selected,...(n==='someday'&&group?{group}:{}),completed:false,count:0,completedAt:'',completionHistory:[],order:list.length}])}
function edit(db,n,id,title,freq,group){
 const value=String(title||'').trim();
 if(!value)throw Error('名称不能为空');
 const selected=frequency(typeof freq==='string'?freq:(freq?'legacy':'none'),n);
 return update(db,n,list=>list.map(item=>{
  if(item.id!==id)return item;
  const next={...item,title:value.slice(0,200),frequency:selected};
  if(n==='someday'&&group)next.group=group;
  if(selected!=='none'&&item.completed){
   next.completed=false;
   next.count++;
   next.completionHistory=[...item.completionHistory,{period:'once-'+item.count,completedAt:item.completedAt}];
  }
  return next;
 }));
}
function remove(db,n,id){return update(db,n,list=>list.filter(v=>v.id!==id))}function isCompleted(v,now){if(v.frequency==='none')return!!v.completed;if(!['daily','weekly'].includes(v.frequency))return false;const key=periodKey(v.frequency,now);return v.completionHistory.some(r=>r.period===key)}
function complete(db,n,id,now,entryId){const at=String(now||new Date().toISOString());return update(db,n,list=>list.map(v=>{if(v.id!==id)return v;if(v.frequency==='legacy')throw Error('请先选择每天或每周');if(v.frequency==='none')return v.completed?v:{...v,completed:true,completedAt:at};
 const key=v.frequency==='free'?'free:'+(entryId||at+':'+v.count):periodKey(v.frequency,at);
 if(v.completionHistory.length>=10000)throw Error('记录已达上限，请先备份');
 if(v.completionHistory.some(r=>r.period===key))return v;return{...v,count:v.count+1,completed:false,completedAt:at,completionHistory:[...v.completionHistory,{period:key,completedAt:at}]}}))}
function undo(db,n,id,now,entryId){return update(db,n,list=>list.map(v=>{if(v.id!==id)return v;if(v.frequency==='none'||v.frequency==='legacy')return{...v,completed:false,completedAt:''};const key=v.frequency==='free'
  ?(entryId?'free:'+entryId:v.completionHistory.filter(r=>r.period.startsWith('free:')).at(-1)?.period)
  :periodKey(v.frequency,now||Date.now());
 const history=v.completionHistory.filter(r=>r.period!==key);if(history.length===v.completionHistory.length)return v;return{...v,count:Math.max(0,v.count-1),completionHistory:history,completedAt:history.at(-1)?.completedAt||''}}))}
function move(db,n,id,delta){return update(db,n,list=>{const from=list.findIndex(v=>v.id===id),to=Math.max(0,Math.min(list.length-1,from+Number(delta)));if(from<0||from===to)return list;const copy=[...list],[item]=copy.splice(from,1);copy.splice(to,0,item);return copy})}
function merge(local,incoming){const next=migrate(local),other=migrate(incoming);TYPES.forEach(n=>{const ids=new Set(next.checklists[n].map(v=>v.id));other.checklists[n].forEach(v=>{if(!ids.has(v.id)){next.checklists[n].push(v);ids.add(v.id)}});next.checklists[n]=next.checklists[n].map((v,i)=>({...v,order:i}))});return next}
return{groupOf,migrate,merge,add,edit,remove,complete,undo,move,isCompleted,periodKey};});
