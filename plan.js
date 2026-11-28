/* Exchange a small trial plan between devices. Data stays in each browser. */
(function(){
  'use strict';
  const A=HFAnalysis, storageKey='hf041:plan', logKey='hf041:progress';
  const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
  const put=(key,value)=>localStorage.setItem(key,JSON.stringify(value));
  const pad=n=>String(n).padStart(2,'0');
  function validate(plan) {
    if (plan?.kind!=='hf_experiment_plan'||plan.version!=='0.4.1'||
      typeof plan.settings_id!=='string'||!plan.settings_id.trim()||
      !['AD,UT','UT,AD'].includes(plan.channels?.join(','))) throw Error('請選 v0.4.1 實驗設定檔');
    A.context(plan);
    A.limits(plan.limits);
    const captureBounds={threshold:[.1,1,.05],radius:[2,15,1],dwell:[60,500,20],gap:[200,2000,50],timeout:[3,60,1],minFps:[1,30,1],dark:[0,120,1],blur:[0,5000,1]};
    for(const [key,[min,max,step]] of Object.entries(captureBounds)) {
      const value=plan.capture?.[key], n=(value-min)/step;
      if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||Math.abs(n-Math.round(n))>1e-7)
        throw Error('拍攝參數超出允許範圍：'+key);
    }
    if (plan.capture.threshold>1||plan.capture.radius>15||plan.capture.gap<=plan.capture.dwell) throw Error('拍攝參數超出範圍');
    if (!Array.isArray(plan.order)||plan.order.length!==6||new Set(plan.order).size!==6||plan.order.some(x=>!A.conditions[x]))
      throw Error('請輸入研究原訂的六個條件順序');
    return plan;
  }
  function current(){const p=read(storageKey,null);try{return p?validate(p):null;}catch{return null;}}
  function savePlan(p){validate(p);put(storageKey,p);return p;}
  function download(name,data){
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function record(p,state,view) {
    const key=A.identity(p), log=read(logKey,{});
    log[key+'_'+view]={key,subject:p.subject,condition:A.condition(p),trial:+p.trial,attempt:+p.attempt,
      session:p.session,state,view,time:new Date().toISOString()};
    put(logKey,log);
  }
  function label(p){return A.identity(p)+' · 本次貼片 '+p.session+' · '+(A.arm(p.subject)==='left'?'左手':'右手');}
  function importer(input,output,onImport) {
    input.onchange=async()=>{
      try {
        const plan=validate(JSON.parse(await input.files[0].text()));
        onImport(plan);
        savePlan(plan);output.textContent='✓ '+label(plan);
      }catch(e){output.textContent='⚠ '+e.message;}
      finally{input.value='';}
    };
  }
  window.HFPlan={validate,current,savePlan,download,record,progress:()=>Object.values(read(logKey,{})),label,importer,pad};
})();

