'use strict';
const mergeState={version:'0.4.1',trials:{}};
let batchFiles=new Map(), batchGroups=[], scanIssues=[], batchOrigins=[];
const basename=p=>p.split('/').at(-1);
const issue=(key,error,source='')=>({key,error,source});
E('scan').onclick=async()=>{
  E('scan').disabled=true;E('runBatch').disabled=true;
  try{
    batchFiles=new Map();batchGroups=[];scanIssues=[];batchOrigins=[];
    E('batchCards').replaceChildren();
    const inputs=[...E('batchFolder').files,...E('batchFiles').files];
    if(!inputs.length)throw Error('請先選檔案或資料夾');
    const index=new Map(), refs=[], electrodes=[], qualities=[], bindings=[];
    const knownHashes=new Map();
    const fileHash=async file=>{if(!knownHashes.has(file))knownHashes.set(file,await hash(file));return knownHashes.get(file);};
    const group=key=>{
      if(!index.has(key))index.set(key,{key,side:[],front:[],emg:[]});
      return index.get(key);
    };
    const add=(path,f)=>{
      if(batchFiles.has(path)){
        scanIssues.push(issue('','重複路徑',path));
        let i=2, newPath='Duplicates/'+i+'/'+path;
        while(batchFiles.has(newPath)){i++;newPath='Duplicates/'+i+'/'+path;}
        batchFiles.set(newPath,f);
      }else batchFiles.set(path,f);
    };
    for(const f of inputs){
      const path=f.webkitRelativePath||f.name;
      try{
        if(/\.zip$/i.test(f.name)){
          batchOrigins.push({path,bytes:f.size,sha256:await hash(f)});
          let prefix=path,i=1;
          while([...batchFiles.keys()].some(k=>k.startsWith(prefix+'/'))){prefix=path+'_duplicate_'+(++i);}
          if(prefix!==path)scanIssues.push(issue('','重複 ZIP 來源',path));
          if(prefix!==path) add(prefix+'/Original_ZIP.zip',f);
          for(const x of await unzip(f))add(prefix+'/'+x.name,x.data);
        }else add(path,f);
      }catch(e){scanIssues.push(issue('',e.message,path));add('Unreadable/'+path,f);}
    }
    for(const [path,f] of batchFiles){
      const name=basename(path);
      let key='';
      try{
        if(name==='meta.json'||/_meta\.json$/i.test(name)){
          const meta=JSON.parse(await f.text()), prefix=path.slice(0,-'meta.json'.length);
          if(meta.version!=='0.4.1') {scanIssues.push(issue('','舊版影片資料，單列保留',path));continue;}
          key=A.identity(meta.config);const g=group(key);
          const frames=batchFiles.get(prefix+'frames.csv'), summary=batchFiles.get(prefix+'summary.csv');
          if(!frames||!summary)throw Error('缺少影格或摘要檔');
          if(!['side','front'].includes(meta.config.view))throw Error('拍攝方向無效');
          g[meta.config.view].push({path,meta,frames:A.csv(await frames.text()),summary:A.csv(await summary.text()),
            video:batchFiles.get(prefix+'video.mp4')||batchFiles.get(prefix+'video.webm')||batchFiles.get(prefix.replace(/_$/,'')+'.mp4')||batchFiles.get(prefix.replace(/_$/,'')+'.webm')});
        }else if(/_emg\.(txt|csv)$/i.test(name)){
          let id;
          try{id=A.filename(name);}catch{scanIssues.push(issue('','舊前測或無試次及重測編號，單列保留',path));continue;}
          key=id.key;group(key).emg.push({path,name,file:f});
        }else if(/\.json$/i.test(name)){
          const data=JSON.parse(await f.text());
          if(data.method==='maximum_of_3_selected_hold_500ms_processed_means')refs.push({data,path});
          else if(data.kind==='electrode_check')electrodes.push({data,path});
          else if(data.kind==='signal_quality')qualities.push({data,path});
          else if(data.kind==='emg_binding'){key=A.identity(data);group(key);bindings.push({data,path,key});}
        }
      }catch(e){scanIssues.push(issue(key,e.message,path));}
    }
    for(const g of index.values()){
      try{
        const bound=bindings.filter(b=>b.key===g.key);
        if([g.side.length,g.front.length,g.emg.length,bound.length].some(n=>n!==1))
          throw Error('側面／正面／EMG／配對紀錄須各一份，目前 '+[g.side.length,g.front.length,g.emg.length,bound.length].join('／'));
        const [side]=g.side,[front]=g.front,[emgSource]=g.emg,[binding]=bound;
        const ctx=binding.data, emg=A.parseEMG(await emgSource.file.text());
        A.checkView(side,'side',ctx);A.checkView(front,'front',ctx);
        const emgHash=await hash(emgSource.file);
        if(ctx.sha256!==emgHash||ctx.filename!==emgSource.name)throw Error('EMG 原檔與配對紀錄不一致');
        const related=x=>x.data.subject===ctx.subject&&x.data.session===ctx.session;
        const ed=electrodes.filter(related);
        if(ed.length>1)throw Error('有多筆同次貼片電極紀錄');
        const ownRefs=refs.filter(related);
        for(const entry of ownRefs) await verifyMVCSource(entry,batchFiles,fileHash);
        const reserved=ownRefs.flatMap(x=>x.data.trials.map(r=>r.sha256));
        if(new Set(reserved).size!==reserved.length||reserved.includes(emgHash))throw Error('MVC 重複使用同一原始錄製或與作業檔相同');
        batchGroups.push({key:g.key,side,front,emg,emgHash,emgSource,binding,context:ctx,
          refs:ownRefs,electrode:ed[0],qualities:qualities.filter(related)});
      }catch(e){scanIssues.push(issue(g.key,e.message,[...g.side,...g.front,...g.emg,...bindings.filter(b=>b.key===g.key)].map(x=>x.path).join(' | ')));}
    }
    const usage=new Map();
    for(const g of batchGroups){const list=usage.get(g.emgHash)||[];list.push(g);usage.set(g.emgHash,list);}
    batchGroups=batchGroups.filter(g=>{const same=usage.get(g.emgHash);if(same.length===1)return true;scanIssues.push(issue(g.key,'同一 EMG 原始內容綁到多個試次',same.map(x=>x.emgSource.path).join(' | ')));return false;});
    renderBatch();
    message('batchResult','✓ 找到 '+batchGroups.length+' 組可複核資料，'+scanIssues.length+' 項來源需處理。'+
      (scanIssues.length?'\n'+scanIssues.map(i=>[i.key,i.error,i.source].filter(Boolean).join(' · ')).join('\n'):''));
    E('runBatch').disabled=!batchFiles.size;
  }catch(e){message('batchResult',e);}
  finally{E('scan').disabled=false;}
};
function control(host,text,type='text',value=''){
  const l=document.createElement('label'), input=document.createElement('input');input.type=type;
  if(type==='checkbox')input.checked=!!value;else input.value=value??'';
  if(type==='checkbox'){l.className='check';l.append(input,document.createTextNode(text));}else{l.textContent=text;l.append(input);}
  host.append(l);return input;
}
function renderBatch(){
  for(const g of batchGroups)if(g.videoURL)URL.revokeObjectURL(g.videoURL);
  E('batchCards').replaceChildren();
  for(const g of batchGroups){
    const saved=mergeState.trials[g.key], values=saved?.sha256===g.emgHash&&saved.side_run===g.side.meta.run_id&&saved.front_run===g.front.meta.run_id?structuredClone(saved):{};
    values.sha256=g.emgHash;values.side_run=g.side.meta.run_id;values.front_run=g.front.meta.run_id;
    values.points??={};values.correction??={};
    const card=document.createElement('details');card.className='trialcard';
    const title=document.createElement('summary');title.textContent=g.key+' · 貼片 '+g.context.session;card.append(title);
    const expl=document.createElement('p');expl.textContent='先選要標記的事件，再從每條曲線各點一次。細線是候選，請對照影片及肌電確認。第三個事件只驗證前後兩點的校正效果。';card.append(expl);
    const roles=['side','front','emg'], selected=document.createElement('select');selected.setAttribute('aria-label','目前要標記的事件');
    for(const [i,t] of [[1,'前同步'],[3,'獨立驗證'],[2,'後同步']])selected.add(new Option(t,''+i));
    card.append(selected);
    const note=document.createElement('p');note.setAttribute('role','status');
    const describe=()=>{note.textContent=[1,3,2].map(n=>({1:'前同步',3:'獨立驗證',2:'後同步'})[n]+' '+roles.filter(v=>Number.isFinite(values.points[v+n])).length+'／3').join(' · ');};
    card.append(note);describe();
    const operator=control(card,'確認人','text',values.operator);
    const descriptions={};
    for(const [i,t] of [[1,'前同步事件或辨識依據'],[3,'獨立驗證事件或辨識依據'],[2,'後同步事件或辨識依據']])
      descriptions[i]=control(card,t,'text',values['event'+i]);
    const confirm=control(card,'我已核對三份資料中的同一物理事件','checkbox',values.confirmed);
    const traces={};const plots=document.createElement('div');card.insertBefore(plots,operator.parentElement);
    const check=document.createElement('button');check.textContent='檢查同步結果';
    const state=document.createElement('p');state.setAttribute('role','status');const comparison=document.createElement('div');card.append(check,state,comparison);
    const correction=document.createElement('details');correction.innerHTML='<summary>看側面影片與複核分段</summary><p>側面取放時間是分析起訖。程式用手腕進放料區代表放料。若需要修正，拖曳側面圖選取每次取放範圍，留下原因。</p>';
    const clip=document.createElement('video');clip.className='review-video';clip.controls=true;clip.preload='metadata';clip.playsInline=true;
    if(g.side.video){g.videoURL=URL.createObjectURL(g.side.video);clip.src=g.videoURL;correction.append(clip);}
    const initial=document.createElement('p');
    const origin=g.side.meta.start_epoch_ms??+g.side.frames[0].epoch_ms;
    initial.textContent=g.side.summary.map(r=>A.num(r.start_epoch_ms)===null?'第 '+r.cycle+' 次未辨識':'第 '+r.cycle+' 次 '+((+r.start_epoch_ms-origin)/1000).toFixed(2)+'–'+((+r.end_epoch_ms-origin)/1000).toFixed(2)+' 秒').join(' · ');
    correction.append(initial);
    const revise=control(correction,'使用人工修正區間','checkbox',values.correction.enabled);
    const corrWho=control(correction,'修正人','text',values.correction.operator), reason=control(correction,'修正原因','text',values.correction.reason);
    const cSelect=document.createElement('select');cSelect.setAttribute('aria-label','要修正的取放');cSelect.add(new Option('第 1 次取放','1'));cSelect.add(new Option('第 2 次取放','2'));
    const corrStatus=document.createElement('p');corrStatus.setAttribute('role','status');
    const describeCorrection=()=>{corrStatus.textContent=[1,2].map(i=>{const range=values.correction[i];return '第 '+i+' 次 '+(range?range.map(t=>((t-origin)/1000).toFixed(2)).join('–')+' 秒':'未選修正');}).join(' · ');};
    correction.append(cSelect,corrStatus);describeCorrection();card.append(correction);
    const graphLabel={side:'側面肩部投影角（°）',front:'正面肩部投影角（°）',emg:'肌電 Processed（µV）'};
    for(const role of roles){
      const host=document.createElement('div');host.className='trace-panel';
      const list=document.createElement('select');list.setAttribute('aria-label',graphLabel[role]+'候選');
      const button=document.createElement('button');button.textContent='選到目前事件';button.disabled=true;
      let pick;
      button.onclick=()=>pick?.(+list.value);
      const points=role==='emg'?g.emg.rows.map(r=>[r[0],r[2+1+g.context.channels.indexOf('UT')]]):
        g[role].frames.filter(r=>r.quality==='valid').map(r=>[+r.epoch_ms,A.num(r.angle_deg)]);
      traces[role]=points;
      const hints=role==='emg'?A.candidates(g.emg,1+g.context.channels.indexOf('UT')).events.map(x=>x.time):
        angleCandidates(points,(g[role].meta.sync_events||[]).map(r=>+r.epoch_ms).filter(Number.isFinite));
      list.add(new Option('候選位置（選用）',''));
      const zero=points[0]?.[0]??0;
      for(const t of hints)list.add(new Option(((t-zero)/1000).toFixed(2)+' 秒',''+t));
      list.onchange=()=>button.disabled=!list.value;
      const set=t=>{if(!Number.isFinite(t))return;values.points[role+selected.value]=t;confirm.checked=false;state.textContent='';comparison.replaceChildren();describe();};
      pick=set;
      HFChart(host,graphLabel[role],points,{hints,onPick:set,onRange:(a,b)=>{
        if(role!=='side'||!correction.open||!revise.checked)return;
        values.correction[cSelect.value]=[a,b];describeCorrection();
      }});
      host.append(list,button);plots.append(host);
    }
    const seek=document.createElement('label');seek.textContent='影片查看秒數（從錄影起點算）';
    const n=document.createElement('input');n.type='number';n.min='0';n.step='.01';seek.append(n);
    if(g.side.video){const jump=document.createElement('button');jump.textContent='跳到影片位置';
      jump.onclick=()=>{if(n.value!==''&&+n.value>=0&&Number.isFinite(clip.duration)&&+n.value<=clip.duration)clip.currentTime=+n.value;
        else corrStatus.textContent='請等待影片載入，並輸入影片內的秒數。';};
      correction.append(seek,jump);}
    card.oninput=()=>{if(!confirm.checked)state.textContent='';};
    check.onclick=()=>{
      try{
        const d=readCard(),p=A.limits(g.side.meta.config.quality_limits);
        const sm=A.syncModel(d.sideToEmg,p),fm=A.syncModel(d.frontToEmg,p);
        state.textContent=[['側面',sm],['正面',fm]].map(([v,m])=>v+' '+(m.pass?'✓ 通過':'⚠ 超過門檻')+
          ' · 前／後原始偏移 '+m.offset_before_ms.toFixed(1)+'／'+m.offset_after_ms.toFixed(1)+' ms · 斜率 '+m.slope.toFixed(7)+
          ' · 漂移 '+m.drift_ppm.toFixed(1)+' ppm · 第三事件校正時間 '+((m.corrected3-g.emg.audit.start)/1000).toFixed(3)+
          ' 秒（EMG 起點） · 殘差 '+m.residual.toFixed(1)+' ms').join('｜');
        comparison.replaceChildren();
        const heading=document.createElement('h4');heading.textContent='共同時間軸（從前同步起算）';comparison.append(heading);
        const domain=[sm.y1,sm.y2];
        for(const role of roles){const box=document.createElement('div');box.className='trace-panel';comparison.append(box);
          const map=role==='side'?sm.map:role==='front'?fm.map:t=>t;
          HFChart(box,graphLabel[role],traces[role].map(([t,v])=>[map(t),v]),{domain,hints:[sm.y1,sm.y3,sm.y2]});}
      }catch(e){comparison.replaceChildren();state.textContent='⚠ '+e.message;}
    };
    function readCard(){
      Object.assign(values,{operator:operator.value,confirmed:confirm.checked,event1:descriptions[1].value,
        event2:descriptions[2].value,event3:descriptions[3].value});
      Object.assign(values.correction,{enabled:revise.checked,operator:corrWho.value,reason:reason.value});
      mergeState.trials[g.key]=values;
      const {operator:who,confirmed,event1,event2,event3,points}=values;
      const timing=role=>({operator:who,confirmed,event1,event2,event3,x1:points[role+1],x2:points[role+2],x3:points[role+3],
        y1:points.emg1,y2:points.emg2,y3:points.emg3});
      return {sideToEmg:timing('side'),frontToEmg:timing('front'),correction:revise.checked?{operator:corrWho.value,reason:reason.value,
        cycles:[1,2].map(cycle=>({cycle,start:values.correction[cycle]?.[0],end:values.correction[cycle]?.[1]}))}:null};
    }
    g.read=readCard;
    E('batchCards').append(card);
  }
}
E('loadManifest').onchange=async()=>{
  try{
    const m=JSON.parse(await E('loadManifest').files[0].text());
    if(m.version!=='0.4.1'||!m.trials)throw Error('請使用 v0.4.1 整合設定');
    mergeState.trials=m.trials;renderBatch();
  }catch(e){message('batchResult',e);}
};
E('runBatch').onclick=async()=>{
  E('runBatch').disabled=true;
  try{
    const errors=[...scanIssues], all=[], audit=[], out=[], progress=[];
    for(const g of batchGroups){
      const {key,context}=g;
      try{
        const d=g.read();
        const rows=A.batchTrial({...g,...d,emgName:g.emgSource.name,emgBinding:g.binding.data,
          mvc:g.refs.map(x=>x.data),electrode:g.electrode?.data,signalQuality:g.qualities.map(x=>x.data)});
        all.push(...rows);
        const p=A.limits(g.side.meta.config.quality_limits);
        audit.push({key,context,...d,sideSync:A.syncModel(d.sideToEmg,p),frontSync:A.syncModel(d.frontToEmg,p),
          emg_audit:g.emg.audit,source_paths:[g.side.path,g.front.path,g.emgSource.path,g.binding.path,...g.refs.map(x=>x.path),g.electrode?.path,...g.qualities.map(x=>x.path)].filter(Boolean),
          original_side_intervals:g.side.summary.map(r=>({cycle:r.cycle,start:r.start_epoch_ms,end:r.end_epoch_ms}))});
      }catch(e){errors.push(issue(key,e.message,g.emgSource.path));}
    }
    const trials=A.trialMeans(all);
    const planned=plannedTrials(all);
    for(const t of trials)progress.push({...t,state:t.formal_eligible?'已完成':'需複核',view:'analysis',time:new Date().toISOString()});
    for(const e of errors.filter(e=>/^P[1-6]_C[1-6]_R0[1-5]_A\d\d$/.test(e.key))){
      const [subject,condition,r,a]=e.key.split('_');
      progress.push({key:e.key,subject,condition,trial:+r.slice(1),attempt:+a.slice(1),state:'缺少資料',view:'analysis',time:new Date().toISOString()});
    }
    for(const row of planned){
      const matches=progress.filter(x=>x.subject===row.subject&&x.condition===row.condition&&x.trial===row.trial);
      if(matches.some(x=>x.state==='缺少資料')&&row.status==='missing')row.status='missing_sources';
    }
    const hashes=[],seen=new Map();
    for(const [path,file] of batchFiles){
      const sha256=await hash(file), earlier=seen.get(sha256);
      if(earlier)errors.push(issue('','內容雜湊重複（原件已保留）',earlier+' | '+path));
      else seen.set(sha256,path);
      hashes.push({path,bytes:file.size,sha256});
      const preliminary=/PT_D\d/i.test(path)||scanIssues.some(e=>e.source===path&&/^舊/.test(e.error));
      out.push({name:(preliminary?'Pretest/':'Sources/')+path,data:file});
    }
    const json=(name,data)=>out.push({name:'Analysis/'+name+'.json',data:JSON.stringify(data,null,2)});
    const csv=(name,rows,keys)=>out.push({name:'Analysis/'+name+'.csv',data:A.toCSV(rows,keys)});
    const fallback=['key','subject','condition','session','trial','attempt','ch1_muscle','ch2_muscle',...A.measurementFields,'review_required','flags'];
    csv('all_cycles',all,all.length?undefined:[...fallback,'cycle','side_time_coverage_pct','front_time_coverage_pct','emg_coverage_pct','side_sync_residual_ms','front_sync_residual_ms']);
    csv('all_trials',trials,trials.length?undefined:[...fallback,'formal_eligible']);
    csv('planned_trials',planned);
    csv('missing_trials',planned.filter(x=>/missing|incomplete/.test(x.status)),Object.keys(planned[0]));
    csv('errors',errors,['key','error','source']);json('audit',audit);json('merge_settings',mergeState);
    json('progress',{kind:'hf_progress',records:progress});
    json('source_sha256',{entries:hashes,original_zip:batchOrigins});
    save('HF_Lab_v041_整合資料.zip',await LabStorage.zip(out),'application/zip');
    message('batchResult','✓ 已輸出 '+all.length+' 次取放，'+trials.filter(t=>t.formal_eligible).length+' 組可進正式分析，'+errors.length+' 項錯誤或異常紀錄。');
  }catch(e){message('batchResult',e);}
  finally{E('runBatch').disabled=false;}
};


function angleCandidates(points,marks){
  const rates=[];
  for(let i=1;i<points.length;i++){const [t,x]=points[i],[p,y]=points[i-1];if(t>p&&t-p<250&&Number.isFinite(x)&&Number.isFinite(y)){const speed=Math.abs(x-y)*1000/(t-p);if(speed>=20)rates.push({t,speed});}}
  const out=[];
  for(const a of rates.sort((a,b)=>b.speed-a.speed)){if(out.every(t=>Math.abs(t-a.t)>600))out.push(a.t);if(out.length>=16)break;}
  return [...new Set([...marks,...out])].sort((a,b)=>a-b);
}

async function verifyMVCSource(entry,files,getHash){
  const ref=entry.data;
  if(ref.version!=='0.4.1'||ref.confirmed!==true||!ref.operator?.trim()||
    ref.trials?.length!==3||new Set(ref.trials.map(x=>x.trial)).size!==3)throw Error('MVC 參考缺少新版三次確認紀錄');
  const dir=entry.path.slice(0,entry.path.lastIndexOf('/')+1);
  const results=[];
  for(const trial of ref.trials){
    if(![1,2,3].includes(trial.trial)||basename(trial.source)!==trial.source)throw Error('MVC 原始來源路徑無效');
    const file=files.get(dir+'MVIC'+trial.trial+'/'+trial.source);
    if(!file||await getHash(file)!==trial.sha256)throw Error('MVC 參考缺少對應的原始錄製，或雜湊不同');
    const emg=A.parseEMG(await file.text());
    if(emg.signature!==ref.signature)throw Error('MVC 原始檔的訊號處理設定不符');
    const result=A.maximum500(emg,trial.selected_start,trial.selected_end,ref.channel);
    if(result.value!==trial.value||result.start!==trial.start||result.end!==trial.end)throw Error('MVC 原始維持區間和參考不一致');
    results.push(result.value);
  }
  if(ref.value!==Math.max(...results))throw Error('MVC 參考值和三次原始錄製不一致');
}
