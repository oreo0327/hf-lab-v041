'use strict';
const A=HFAnalysis, by=id=>document.getElementById(id);
const fields={mae:'平均絕對角度誤差（°）',rmse:'均方根角度誤差（°）',max:'單角最大差（°）',sampleMs:'靜態取樣（毫秒）',
  stableSD:'穩定角度標準差（°）',validPct:'有效影格率（%）',coveragePct:'影格時間覆蓋（%）',maxGap:'最大影格間隔（毫秒）',
  fps:'最低推論張數／秒',emgPct:'EMG 樣本覆蓋（%）',syncMs:'獨立同步事件誤差（毫秒）',
  threshold:'關鍵點可信度',radius:'區域半徑（短邊百分比）',dwell:'區域停留（毫秒）',gap:'追蹤中斷上限（毫秒）',
  timeout:'單次取放上限（秒）',minFps:'相機提示推論張數',dark:'相機亮度提示',blur:'模糊警示'};
const initial=HFPlan.current();
for(const [id,values] of [['limits',{...A.defaults,...initial?.limits}],['capture',{...A.captureDefaults,...initial?.capture}]]){
  for(const [key,value] of Object.entries(values)){
    const label=document.createElement('label'),input=document.createElement('input');
    label.textContent=fields[key];input.id=key;input.type='number';input.step='any';input.value=value;label.append(input);by(id).append(label);
  }
}
let progress=HFPlan.progress();
function restore(p){
  by('person').value=p.subject;by('session').value=p.session;by('condition').value=p.condition;by('trial').value=p.trial;
  by('attempt').value=p.attempt;by('channels').value=p.channels.join(',');by('order').value=p.order.join(' ');
  by('settingsId').value=p.settings_id;
  for(const vals of [p.limits,p.capture])for(const [k,v] of Object.entries(vals))if(by(k))by(k).value=v;
}
if(initial) restore(initial);
const numeric=obj=>Object.fromEntries(Object.keys(obj).map(k=>[k,by(k).value===''?NaN:+by(k).value]));
function plan(retake=false){
  const condition=by('condition').value,[height,tilt]=A.conditions[condition],subject=by('person').value;
  const limits=numeric(A.defaults),capture=numeric(A.captureDefaults);
  const settings_id=by('settingsId').value.trim();
  if(!settings_id)throw Error('請填品質設定版本。');
  const prior=JSON.parse(localStorage.getItem('hf041:settings_log')||'[]');
  const existing=prior.find(x=>x.settings_id===settings_id);
  if(existing&&(A.limitKey(existing.limits)!==A.limitKey(limits)||JSON.stringify(existing.capture)!==JSON.stringify(capture)))
    throw Error('此版本已鎖定。調整參數時請另填新版本名稱。');
  const p={kind:'hf_experiment_plan',version:'0.4.1',subject,side:A.arm(subject),session:by('session').value.trim(),
    condition,height,tilt,trial:+by('trial').value,attempt:+by('attempt').value+(retake?1:0),channels:by('channels').value.split(','),
    order:by('order').value.trim().toUpperCase().split(/[\s,，、]+/),limits,capture,settings_id,updated_utc:new Date().toISOString()};
  if(!p.order.includes(condition))throw Error('條件必須在原訂順序內。');
  HFPlan.savePlan(p);
  if(!existing){prior.push({settings_id,limits,capture,time:p.updated_utc});localStorage.setItem('hf041:settings_log',JSON.stringify(prior));}
  return p;
}
function issue(retake){
  try{
    const p=plan(retake);
    if(retake){HFPlan.record({...p,attempt:p.attempt-1},'需重測','leader');by('attempt').value=p.attempt;}
    HFPlan.download(A.identity(p)+'_plan.json',p);
    by('planMessage').textContent='✓ 已下載 '+HFPlan.label(p);
    progress=HFPlan.progress();render();
  }catch(e){by('planMessage').textContent='⚠ '+e.message;}
}
by('export').onclick=()=>issue(false);
by('retry').onclick=()=>issue(true);
by('settingsLog').onclick=()=>HFPlan.download('HF041_品質設定異動.json',JSON.parse(localStorage.getItem('hf041:settings_log')||'[]'));
HFPlan.importer(by('import'),by('planMessage'),restore);
function render(){
  const selected=by('person').value,t=by('progress');
  t.replaceChildren();
  const order=by('order').value.trim().toUpperCase().split(/[\s,，、]+/).filter(x=>A.conditions[x]);
  let counts={};
  for(let i=1;i<=6;i++)for(const condition of new Set([...order,...Object.keys(A.conditions)]))for(let trial=1;trial<=5;trial++){
    const subject='P'+i;
    const records=progress.filter(r=>r.subject===subject&&r.condition===condition&&+r.trial===trial);
    const newest=Math.max(...records.map(r=>+r.attempt),1);
    const attempts=records.filter(r=>+r.attempt===newest);
    const state=attempts.some(r=>r.state==='需重測')?'需重測':attempts.some(r=>r.state==='需複核')?'需複核':
      attempts.some(r=>r.state==='已完成')?'已完成':attempts.some(r=>r.state==='量測中')?'量測中':attempts.length?'缺少資料':'未量測';
    counts[state]=(counts[state]||0)+1;
    if(subject!==selected)continue;
    const row=t.insertRow();
    for(const text of [condition,trial,newest,state])row.insertCell().textContent=text;
  }
  by('counter').textContent='全組 180 個試次 · '+Object.entries(counts).map(([k,v])=>k+' '+v).join(' · ');
}
by('person').onchange=render;by('order').oninput=render;
by('exportProgress').onclick=()=>HFPlan.download('HF041_此裝置進度.json',{kind:'hf_progress',records:progress});
by('importProgress').onchange=async()=>{
  try{
    const d=JSON.parse(await by('importProgress').files[0].text());
    if(d.kind!=='hf_progress'||!Array.isArray(d.records))throw Error('請選進度紀錄 JSON');
    const latest=new Map(progress.map(r=>[r.key+'_'+r.view,r]));
    for(const r of d.records){
      if(!/^P[1-6]$/.test(r.subject)||!A.conditions[r.condition]||!Number.isInteger(+r.trial)||
        +r.trial<1||+r.trial>5||!Number.isInteger(+r.attempt)||+r.attempt<1||
        !['未量測','量測中','已完成','需複核','需重測','缺少資料','缺少其他設備資料'].includes(r.state))throw Error('進度紀錄格式錯誤');
      const k=r.key+'_'+r.view, old=latest.get(k);
      if(!old||String(r.time)>=String(old.time))latest.set(k,r);
    }
    progress=[...latest.values()];localStorage.setItem('hf041:progress',JSON.stringify(Object.fromEntries(latest)));render();
    by('planMessage').textContent='✓ 進度已匯入';
  }catch(e){by('planMessage').textContent='⚠ '+e.message;}
};
render();

