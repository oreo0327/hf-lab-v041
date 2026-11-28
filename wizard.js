'use strict';
(function(){
  const select=(s)=>document.querySelector(s), A=HFAnalysis;
  const original=$('start').closest('section'), setup=$('config').closest('section'), camera=$('cameraBox').closest('section');
  const validation=$('validationPanel'), archive=$('zipExport').closest('section'), main=select('main');
  const cameraBox=$('cameraBox'), metrics=select('.metrics'), qualityGrid=select('.qualitygrid');
  const zonesPanel=document.createElement('section'), reviewPanel=document.createElement('section');
  const headings=['實驗資料確認','相機架設','角度校驗','區域設定','同步及正式錄製','品質確認','資料下載'];
  const steps=[setup,camera,validation,zonesPanel,original,reviewPanel,archive];
  const view=new URLSearchParams(location.search).get('view')==='front'?'front':'side';
  
  const plans=document.createElement('div');
  plans.innerHTML='<label class="plan-select">開啟負責人提供的實驗設定<input id="capturePlan" type="file" accept=".json"></label><p id="capturePlanState" role="status">尚未載入設定</p>';
  setup.prepend(plans);setup.querySelector('.sectionhead').hidden=true;
  $('config').hidden=true;setup.querySelector('details').hidden=true;
  
  $('session04').closest('label').hidden=true;
  setup.querySelector('.filepreview').querySelector('small').textContent='本次影片與肌電的檔名';
  camera.prepend($('load').parentElement,$('modelStatus'));
  const zoneBar=select('.zonebar');
  zonesPanel.append(zoneBar.previousElementSibling,zoneBar,$('clearZones').parentElement,$('calStatus'));
  // The baseline button is needed before angular sampling. Keep it by the camera.
  camera.append($('viewCal'));camera.querySelector('.sectionhead')?.querySelector('#ready')?.setAttribute('hidden','');
  original.append(metrics,qualityGrid);
  const controlsBar=document.createElement('nav');controlsBar.className='wizard-nav';controlsBar.setAttribute('aria-label','量測步驟');
  controlsBar.innerHTML='<p id="stepProgress" aria-live="polite"></p><h2 id="stepTitle"></h2><p id="stepHelp"></p><p id="stepGate" role="status"></p><div class="buttons"><button id="previousStep" class="secondary">上一步</button><button id="nextStep">下一步</button></div>';
  main.querySelector('.guide').hidden=true;
  main.prepend(controlsBar);
  original.after(reviewPanel);
  validation.after(zonesPanel);
  const review=document.createElement('div');
  review.innerHTML='<p id="reviewSummary"></p><p id="reviewTiming"></p><label class="check"><input id="reviewAck" type="checkbox"> 我已看過品質結果與異常記錄</label><button id="retake" class="secondary">建立下一個重測編號</button>';
  reviewPanel.append(review);
  original.querySelector('h2').textContent='這次取放與共同事件';
  camera.querySelector('h2').textContent='相機與基準視角';
  archive.querySelector('h2').textContent='保存本次資料';
  const guide=document.createElement('p');guide.className='record-identity';original.prepend(guide);
  const sound=document.createElement('label');
  sound.className='check';sound.innerHTML='<input id="soundCue" type="checkbox"> 取放完成時播放語音';
  original.prepend(sound);
  const independent=document.createElement('button');
  independent.type='button';independent.textContent='標記獨立驗證事件';
  independent.onclick=()=>{
    if(run?.syncStage!=='await_arm'||run.validationMarked)return;
    mark('sync_validation_hint',null,performance.now(),'操作者按鈕提示');
    run.validationMarked=true;controls();refresh();
  };
  $('sync').after(independent);
  const originalSync=$('sync').onclick;
  $('sync').onclick=()=>{
    if(run?.syncStage==='await_arm'&&!run.validationMarked){
      status('⚠ 請先完成並標記獨立驗證事件，再開始取放。');return;
    }
    originalSync();
  };
  $('syncHelp').innerHTML='<strong>依同一口令做三個共同事件</strong><p>FlexVolt 和兩支手機都開始錄製後，做前同步事件。停頓後做一次可辨識的獨立事件並按標記，回到起點後啟用取放。兩次取放結束，再做後同步事件。</p><p>先確認同一動作在兩支影片和肌電上都容易辨識。按鈕只提供附近位置，整理人員仍須看片和波形。</p>';
  let step=0, plan=null, reportId=null;
  function apply(p){
    if(run||stopping) throw Error('請先停止錄製。');
    const old=plan;
    plan=p;
    for(const [key,value] of Object.entries({subject:p.subject,hand:A.arm(p.subject),view,height:p.height,tilt:p.tilt,
      trial:p.trial,attempt:p.attempt,session04:p.session,mode:view==='side'?'auto':'manual',autoStop:'no',saveVideo:'yes',...p.capture})) $(key).value=value;
    const needsReset=!old||old.subject!==p.subject||old.session!==p.session||old.settings_id!==p.settings_id||
      JSON.stringify(old.limits)!==JSON.stringify(p.limits)||JSON.stringify(old.capture)!==JSON.stringify(p.capture);
    if(needsReset){generation++;invalidate();}else if(old.condition!==p.condition){zones={};renderZones();}
    guide.textContent=window.HFPlan.label(p);
    $('capturePlanState').textContent='✓ '+guide.textContent+' · '+(view==='side'?'側面':'正面');
    controls();refresh();
  }
  window.HFPlan.importer($('capturePlan'),$('capturePlanState'),apply);
  const details=[
    ['選取本次設定檔，核對人員與料盒','同一份設定可讓兩台手機與肌電使用同一試次。核對貼片紀錄與料盒，資料不同時請負責人重發。'],
    ['固定手機，載入模型，開啟後置相機','讓肩、肘、髖與手腕入鏡。側面垂直操作平面，正面朝向受測者。若權限被拒，從瀏覽器設定重新允許相機。'],
    ['量角器讀值與三個靜止姿勢','每個姿勢按取樣後先等倒數，保持至少兩秒。若骨架跳動或角度誤差過大，先改善光線、視角或遮擋。'],
    ['設定手腕起點、取料和放料區','側面依序按位置，再點相機畫面。三區不可重疊。正面可依口令人工標記兩次取放，分析時使用側面時間。'],
    ['跟口令標記前同步、獨立事件及後同步','錄影期間保持這頁在前景。背景切換、相機中斷或畫面停滯都應檢查並保留原始試次。'],
    ['核對取放數與品質警示','異常時先保留本次檔案。若需要重測，由負責人統一發送新的重測設定給所有人。'],
    ['下載與核對已儲存的資料','先用 ZIP。空間不足或 ZIP 建立失敗時，在「單獨匯出」保存 CSV、紀錄及原始影片。瀏覽器存檔各自獨立。']
  ];
  function gate(){
    switch(step){
      case 0:return plan?'':'請先選取負責人提供的實驗設定。';
      case 1:return !session?'先載入姿勢模型。':!stream?'先開啟相機。':!viewRef?'請確認鏡頭方向與基準姿勢。':'';
      case 2:return window.HFCapture04.error(cfg());
      case 3:return view==='side'?LabAuto.validateZones(zones):'';
      case 4:return run||stopping?'錄製或存檔中，請等待。':!last?.files?'請完成一筆錄製，或照畫面提示保存已錄資料。':'';
      case 5:return $('reviewAck').checked?'':'請先確認品質結果。';
      default:return '';
    }
  }
  function refresh(){
    const error=gate(), active=!!run||stopping||window.HFCapture04.active();
    $('previousStep').disabled=step===0||active;
    $('nextStep').hidden=step===steps.length-1;
    $('nextStep').disabled=!!error||active;
    $('stepGate').textContent=error?'⚠ '+error:step===6?'✓ 請核對下載完成':'✓ 本步驟已就緒';
    independent.disabled=run?.syncStage!=='await_arm'||run.validationMarked||stopping;
    if(last?.meta && reportId!==last.id){
      reportId=last.id;
      $('reviewAck').checked=false;
      $('reviewSummary').textContent=(last.meta.review_required?'⚠ 需複核':'✓ 手機端檢查完成')+' · 完成 '+last.meta.complete_cycles+' / 2 次取放 · '+(last.saved?'已寫入瀏覽器':'尚未寫入瀏覽器，請立即下載');
      $('reviewTiming').textContent=(last.meta.frame_quality||[]).map(q=>'第 '+q.cycle+' 次 · 有效 '+q.valid_pct.toFixed(0)+'% · 時間覆蓋 '+q.time_coverage_pct.toFixed(0)+'% · 最大間隔 '+q.max_gap_ms.toFixed(0)+' ms · 推論 '+q.inferred_fps.toFixed(1)+' 張／秒').join('｜');
      if(plan) try{HFPlan.record(plan,last.meta.review_required?'需複核':'缺少其他設備資料',view);}catch{}
    }
  }
  const show=index=>{
    step=index;
    steps.forEach((p,i)=>p.hidden=i!==step);
    if(step>=1 && step<=4) steps[step].prepend(cameraBox);
    $('stepProgress').textContent='步驟 '+(step+1)+'／'+steps.length+' · '+(view==='side'?'側面攝影':'正面攝影');
    $('stepTitle').textContent=headings[step];
    $('stepHelp').textContent=details[step].join('。');
    refresh();controlsBar.scrollIntoView({block:'start'});
  };
  $('previousStep').onclick=()=>show(step-1);
  $('nextStep').onclick=()=>{if(!gate())show(step+1);};
  $('reviewAck').onchange=refresh;
  $('retake').onclick=()=>{
    if(!plan)return;
    if(last&&!last.saved&&!last.recovered){$('reviewTiming').textContent='⚠ 本機儲存失敗，請先從下一步下載本次資料，再建立重測。';return;}
    if(plan.attempt>=99){$('reviewTiming').textContent='重測編號已達上限。';return;}
    try{
      const next={...plan,attempt:+plan.attempt+1,updated_utc:new Date().toISOString()};
      HFPlan.record(plan,'需重測',view);HFPlan.savePlan(next);
      HFPlan.download(A.identity(next)+'_plan.json',next);
      apply(next);last=null;show(0);
    }catch(e){$('reviewTiming').textContent='⚠ '+e.message;}
  };
  const previousStart=$('start').onclick;
  $('start').onclick=()=>{
    if(last?.cfg&&plan&&A.identity(last.cfg)===A.identity(plan)){
      status('⚠ 此次錄製已存在。請下載原檔並使用新的重測編號。');return;
    }
    const plannedKey=plan&&A.identity(plan);
    if(HFPlan.progress().some(p=>p.key===plannedKey&&p.view===view&&p.state!=='量測中')){
      status('⚠ 此編號已有記錄。請改用新重測編號。');return;
    }
    previousStart();
    if(run){try{HFPlan.record(plan,'量測中',view);}catch{}}
  };
  window.HFWizard={update:refresh,plan:()=>plan,cue:cycle=>{
    if($('soundCue').checked&&'speechSynthesis' in window){
      const msg=new SpeechSynthesisUtterance('第 '+cycle+' 次取放完成');msg.lang='zh-TW';speechSynthesis.speak(msg);
    }
  }};
  const exportLog=document.createElement('button');exportLog.textContent='下載此手機進度';exportLog.onclick=()=>HFPlan.download('HF041_'+view+'_進度.json',{kind:'hf_progress',records:HFPlan.progress()});archive.append(exportLog);
  const stored=HFPlan.current();
  if(stored)apply(stored);
  show(0);
})();

