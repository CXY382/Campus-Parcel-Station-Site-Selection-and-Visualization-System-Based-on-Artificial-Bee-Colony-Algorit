/* 项目中心。浏览器草稿与主动提交到服务器的版本分开存储。 */
const CampusProjects=(()=>{
  'use strict';
  const $=s=>document.querySelector(s);
  const localHost=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const usePage=document.documentElement.dataset.api==='same-origin' ||
    (!localHost && location.protocol!=='file:');
  const base=(window.CAMPUSBEE_API_BASE || (usePage?location.origin:'http://127.0.0.1:8000')).replace(/\/$/,'');
  const sessionKey='campusbee.session.'+base;
  const dialog=$('#accountDialog'), title=$('#cloudProjectName');
  const initialName='瑶湖校区选址方案';
  const time=t=>new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  let user=null, token='', active=null, entries=[], page='projects', registering=false;
  let app, busy=false, pending=0, dirty=false, paused=true, generation=0, draftFailed=false;
  const projectName=()=>title.value.trim() || initialName;
  const draftKey=()=>user?'campusbee.draft.'+base+'.'+user.id:'campusbee.guest.v1';
  const storage=()=>user?sessionStorage:localStorage;

  function notice(message='',warning=false){
    const el=$('#projectNotice');
    el.hidden=!message;
    el.classList.toggle('warning',warning);
    el.textContent=message;
    if(message)dialog.scrollTop=0;
  }
  function service(connected){
    $('#serviceStatus').classList.toggle('warning',!connected);
    $('#serviceStatus').textContent=connected?'项目服务已连接':'服务不可用，可继续本机规划';
    $('#serviceHelp').hidden=connected;
  }
  function status(text,warning=false){
    $('#projectLabel').textContent=projectName();
    $('#draftStatus').textContent=text;
    $('#draftStatus').classList.toggle('warning',warning);
    $('#cloudState').textContent=active?`版本 ${active.revision} · ${dirty?'有未提交修改':'已保存'}`:'未关联云端项目';
    $('#saveCloudProject').textContent=active?'保存修改':'保存到云端';
    $('#quickSave').textContent=active?'保存修改':'保存到云端';
    $('#saveCopy').hidden=!active;
  }
  function writeDraft(){
    clearTimeout(pending);pending=0;
    if(paused)return;
    try{
      const data=app.snapshot(), now=Date.now();
      storage().setItem(draftKey(),JSON.stringify({name:projectName(),data,active,dirty,now}));
      draftFailed=false;
      const state=active&&!dirty?'已保存到云端 · 版本 '+active.revision:
        user?'本标签页草稿 · 未提交':'访客草稿 · 已保存在本机';
      status(state+' · '+time(now));
    }catch(err){
      draftFailed=true;
      const text=err instanceof DOMException?'浏览器存储不可用，请导出项目文件':err.message;
      status('本次草稿未保存 · '+text,true);
    }
  }
  function changed(){
    if(paused)return;
    generation++; dirty=true;
    clearTimeout(pending);
    status('正在保存草稿…');
    pending=setTimeout(writeDraft,450);
  }
  function replace(data,name,link,modified){
    CampusSnapshot.validate(data);
    paused=true;
    try {app.restore(data)}
    finally {paused=false}
    generation++;active=link;title.value=name;dirty=modified;
    writeDraft();
  }
  function readDraft(){
    try{
      const raw=storage().getItem(draftKey());
      if(!raw)return false;
      const draft=JSON.parse(raw);
      const link=user && draft.active && typeof draft.active.id==='string' &&
        Number.isSafeInteger(draft.active.revision)?draft.active:null;
      replace(draft.data,draft.name,link,!!draft.dirty);
      return true;
    }catch{
      status('草稿读取失败，当前保留默认方案',true);
      return false;
    }
  }
  function fresh(){
    paused=true;clearTimeout(pending);pending=0;
    try{app.reset()}finally{paused=false}
    generation++;active=null;dirty=false;draftFailed=false;
    title.value=initialName;
    status(user?'新方案 · 尚未提交':'访客工作台 · 修改后自动保存草稿');
  }
  function mayReplace(){
    return !(dirty || app.running()) || confirm('当前工作台有未提交的修改或正在计算。继续将替换本页草稿，是否继续？');
  }

  function storeToken(value){
    token=value;
    try{
      if(token)sessionStorage.setItem(sessionKey,token);
      else sessionStorage.removeItem(sessionKey);
    }catch{if(token)notice('浏览器存储受限，刷新页面后需要重新登录。',true)}
  }
  async function api(path,method='GET',payload){
    const headers={};
    if(token)headers.Authorization='Bearer '+token;
    if(payload)headers['Content-Type']='application/json';
    const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),10000);
    let response,body;
    try{
      response=await fetch(base+'/api'+path,{method,headers,cache:'no-store',signal:ctl.signal,
        body:payload?JSON.stringify(payload):undefined});
      body=await response.json();
      service(true);
    }catch{
      service(false);
      throw new Error('暂时无法连接项目服务。请检查服务地址，恢复连接后先刷新项目列表。');
    }finally{clearTimeout(timer)}
    if(!response.ok){
      if(response.status===401 && user){
        leave(true);
        throw new Error('登录已失效，请用原账号重新登录以恢复本标签页的草稿。');
      }
      throw new Error(typeof body.detail==='string'?body.detail:'操作未完成，请检查输入内容（'+response.status+'）。');
    }
    return body;
  }
  async function task(action){
    if(busy)return;
    busy=true;
    dialog.setAttribute('aria-busy','true');
    $('#projectContent').inert=true;
    notice();
    try{await action()}
    catch(err){if(dialog.open)notice(err.message,true);else app.toast(err.message)}
    finally{
      busy=false;
      $('#projectContent').inert=false;
      dialog.removeAttribute('aria-busy');
    }
  }
  function mode(create){
    registering=create;
    $('#accountTitle').textContent=user?'项目中心':create?'创建账户':'登录项目中心';
    $('#authModeSwitch').textContent=create?'已有账户，去登录':'创建新账户';
    $('#authSubmit').textContent=create?'注册并登录':'登录';
    $('#authPassword').autocomplete=create?'new-password':'current-password';
    $('#confirmField').hidden=!create;
    $('#authConfirm').required=create;
    $('#authConfirm').value='';
    $('#authPassword').value='';
  }
  function tab(name){
    page=name;
    for(const el of $('#projectTabs').querySelectorAll('button'))el.setAttribute('aria-pressed',String(el.dataset.page===name));
    $('#library').hidden=name==='settings';
    $('#saveForm').hidden=name!=='projects';
    $('#trashHint').hidden=name!=='trash';
    $('#accountSettings').hidden=name!=='settings';
    $('#passwordForm').reset();
    $('#searchProjects').value='';
    entries=[];$('#projectList').replaceChildren();
  }
  function identity(){
    $('#visitorSection').hidden=!!user;
    $('#cloudSection').hidden=!user;
    $('#accountBtn').textContent=user?'我的项目':'项目中心';
    $('#signedInName').textContent=user?.username||'';
    $('#authForm').reset();
    mode(false);tab('projects');
  }
  function leave(expired=false){
    if(expired && (pending || dirty))writeDraft();
    if(!expired && user)try{storage().removeItem(draftKey())}catch{}
    storeToken('');user=null;identity();fresh();
  }
  async function login(){
    const username=$('#authUsername').value.trim(),password=$('#authPassword').value;
    if(registering && password!==$('#authConfirm').value)throw new Error('两次密码不一致。');
    const result=await api(registering?'/auth/register':'/auth/login','POST',{username,password});
    if(pending)writeDraft();
    user=result.user;storeToken(result.token);
    identity();
    // 会话过期时恢复原账号草稿；登录前的访客草稿在本机独立保存。
    const recovered=readDraft();
    if(!recovered && dirty)writeDraft();
    if(!recovered && !dirty)status('已登录 · 保存后可在其他设备打开');
    await refresh();
    notice(recovered?'已恢复本标签页的账户草稿。':'已登录。保存当前工作台，或从列表打开已有项目。');
  }

  function node(tag,text,cls){
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    if(cls)el.className=cls;
    return el;
  }
  function action(text,handler,cls){
    const btn=node('button',text,cls);
    btn.type='button';btn.onclick=()=>task(handler);
    return btn;
  }
  async function refresh(){
    const trash=page==='trash';
    const list=await api('/projects'+(trash?'?trash=true':''));
    entries=list;renderList();
    if(!trash && active){
      const remote=list.find(p=>p.id===active.id);
      if(!remote || remote.revision!==active.revision)
        notice('云端项目可能已更新或被移入回收站。可先另存为新项目，再打开最新版本。',true);
    }
  }
  function renderList(){
    const list=$('#projectList'),q=$('#searchProjects').value.trim().toLowerCase();
    list.replaceChildren();
    for(const p of entries){
      if(!p.name.toLowerCase().includes(q))continue;
      const entry=node('article',null,'project-entry'),row=node('div',null,'project-row');
      const meta=node('div'),ops=node('div',null,'project-ops');
      const current=active?.id===p.id?'当前项目 · ':'';
      meta.append(node('strong',p.name),node('small',current+'版本 '+p.revision+' · '+time(p.updatedAt)));
      row.append(meta,ops);entry.append(row);list.append(entry);
      if(page==='trash'){
        ops.append(action('恢复项目',()=>move(p,true),'open-action'));
      }else{
        const history=node('div',null,'history-list');
        history.hidden=true;entry.append(history);
        ops.append(action('打开',()=>openProject(p),'open-action'),
          action('历史版本',()=>showHistory(p,history)),
          action('移入回收站',()=>move(p,false),'trash-action'));
      }
    }
    if(!list.children.length)list.append(node('p',q?'没有匹配的项目。':
      page==='trash'?'回收站是空的。':'还没有云端项目。保存当前方案后，在这里继续编辑。','project-hint'));
  }
  async function showHistory(p,container){
    if(!container.hidden){container.hidden=true;return}
    const versions=await api('/projects/'+p.id+'/versions');
    container.replaceChildren(node('p',versions.length?'保留最近 10 个历史版本。载入副本不会修改云端原件。':'首次更新后会在这里保留旧版本。'));
    for(const v of versions){
      const line=node('div',null,'version-row');
      line.append(node('span',`版本 ${v.revision} · ${v.name} · ${time(v.updatedAt)}`),
        action('载入副本',()=>openProject(p,v.revision)));
      container.append(line);
    }
    container.hidden=false;
  }
  async function openProject(p,revision){
    if(!mayReplace())return;
    const data=await api('/projects/'+p.id+(revision?'/versions/'+revision:''));
    const link=revision?null:{id:data.id,revision:data.revision};
    const name=revision?data.name.slice(0,64)+' · 版本 '+revision+' 副本':data.name;
    replace(data.data,name,link,!!revision);
    dialog.close();
    $('#workspace').scrollIntoView();
    app.toast(revision?'已载入历史副本，请另行保存':'已打开 '+name);
  }
  async function move(p,restore){
    if(!restore && !confirm('将「'+p.name+'」移入回收站？之后可恢复。'))return;
    await api('/projects/'+p.id+(restore?'/restore':'')+'?revision='+p.revision,restore?'POST':'DELETE');
    if(active?.id===p.id){active=null;dirty=true;writeDraft()}
    await refresh();
    notice(restore?'已恢复，可在「我的项目」打开。':'已移入回收站，未删除本地工作台。');
  }
  async function save(copy=false){
    const name=title.value.trim();
    if(!name)throw new Error('请填写项目名称。');
    if(app.running())throw new Error('请等待本次选址完成，或停止计算后保存。');
    const link=copy?null:active;
    const submitted={name,data:app.snapshot()};
    if(link)submitted.revision=link.revision;
    const start=generation;
    const saved=await api(link?'/projects/'+link.id:'/projects',link?'PUT':'POST',submitted);
    active={id:saved.id,revision:saved.revision};title.value=saved.name;
    dirty=start!==generation;writeDraft();
    $('#searchProjects').value='';
    notice('已保存「'+saved.name+'」 · 版本 '+saved.revision);
    await refresh();
  }
  function mount(bridge){
    app=bridge;title.value=initialName;
    const bind=(id,fn)=>{$('#'+id).onclick=()=>task(fn)};
    const submit=(id,fn)=>{$('#'+id).onsubmit=e=>{e.preventDefault();task(fn)}};
    const check=()=>api('/health');
    const show=()=>{
      if(busy)return;
      notice();tab('projects');dialog.showModal();
      task(user?refresh:check);
    };
    $('#accountBtn').onclick=show;
    $('#quickSave').onclick=()=>{
      if(!active || !user || busy)return show();
      tab('projects');dialog.showModal();
      task(async()=>{
        try {await save()}
        catch(err){
          // 冲突时同时展示当前工作台和服务器列表，用户可以安全地另存。
          try{if(user)await refresh()}catch{}
          throw err;
        }
      });
    };
    $('#closeAccountDialog').onclick=()=>{if(!busy)dialog.close()};
    dialog.oncancel=e=>{if(busy)e.preventDefault()};
    dialog.onclose=()=>{mode(false);$('#passwordForm').reset();notice()};
    $('#authModeSwitch').onclick=()=>{mode(!registering);notice()};
    submit('authForm',login);
    submit('saveForm',()=>save());
    bind('saveCopy',()=>save(true));
    bind('refreshCloudProjects',refresh);
    bind('checkService',check);
    $('#searchProjects').oninput=renderList;
    title.oninput=changed;
    bind('newProject',()=>{
      if(!mayReplace())return;
      fresh();writeDraft();renderList();
      notice('已新建瑶湖校区方案，原云端项目保持不变。');
    });
    for(const btn of $('#projectTabs').querySelectorAll('button')){
      btn.onclick=()=>task(async()=>{
        tab(btn.dataset.page);
        if(page!=='settings')await refresh();
      });
    }
    bind('logoutBtn',async()=>{
      if((dirty||app.running())&&!confirm('当前工作台尚未提交。退出会清除本标签页的账户草稿，仍要退出吗？'))return;
      let msg='已退出登录并清空账户工作台。';
      try{await api('/auth/logout','POST')}
      catch{msg='已退出本机，未能确认服务器会话已注销。'}
      leave(); notice(msg);
    });
    bind('logoutOthers',async()=>{
      const result=await api('/auth/logout-others','POST');
      notice('已退出其他 '+result.revoked+' 个登录会话。');
    });
    submit('passwordForm',async()=>{
      const currentPassword=$('#oldPassword').value,newPassword=$('#newPassword').value;
      if(newPassword!==$('#repeatPassword').value)throw new Error('两次新密码不一致。');
      const result=await api('/auth/password','POST',{currentPassword,newPassword});
      storeToken(result.token);$('#passwordForm').reset();notice('密码已更新，其他登录会话已退出。');
    });
    $('#backupFile').onclick=()=>{
      try{
        if(app.running())throw new Error('请等待本次选址完成后再导出项目。');
        const file=CampusSnapshot.backup(projectName(),app.snapshot());
        app.download('CampusBee-'+projectName().replace(/[\\/:*?"<>|]/g,'-')+'.json',
          JSON.stringify(file),'application/json');
      }catch(err){app.toast(err.message)}
    };
    $('#openFile').onclick=()=>$('#projectFile').click();
    $('#projectFile').onchange=async e=>{
      const file=e.target.files[0];e.target.value='';
      if(!file)return;
      const start=generation;
      try{
        if(file.size>16000000)throw new Error('项目文件超过 16 MB。');
        const item=CampusSnapshot.read(await file.text());
        if(start!==generation || busy || dialog.open)throw new Error('工作台已变化，请重新导入。');
        if(!mayReplace())return;
        replace(item.data,item.name,null,true);
        app.toast('已导入为独立方案，未修改云端项目。');
      }catch(err){app.toast(err.message)}
    };
    window.addEventListener('pagehide',()=>{if(pending)writeDraft()});
    window.addEventListener('beforeunload',e=>{
      if(pending)writeDraft();
      if(draftFailed){e.preventDefault();e.returnValue=''}
    });
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&pending)writeDraft()});
    try{token=sessionStorage.getItem(sessionKey)||''}catch{}
    identity();
    if(!token){
      paused=false;status('访客工作台 · 修改后自动保存草稿');readDraft();
      return;
    }
    // 等待校验时不把账户数据当作访客草稿写回，也不覆盖用户刚开始的操作。
    document.querySelector('main').inert=true;
    $('#accountBtn').disabled=true;
    status('正在恢复登录…');
    api('/auth/me').then(account=>{
      user=account;identity();paused=false;
      status('已登录 · 打开项目中心选择云端方案');
      readDraft();
    }).catch(()=>{
      storeToken('');paused=false;readDraft();
      app.toast('无法恢复登录。请重新登录原账号以找回本页账户草稿。');
    }).finally(()=>{
      document.querySelector('main').inert=false;
      $('#accountBtn').disabled=false;
    });
  }
  return {mount,changed,workspaceId:()=>generation};
})();
