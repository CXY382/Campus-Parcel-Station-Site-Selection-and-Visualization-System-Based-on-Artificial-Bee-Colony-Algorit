'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const CampusSnapshot = require('../core/snapshot.js');
const code = fs.readFileSync(require.resolve('../core/projects.js'), 'utf8');

// 模拟浏览器的存储和网络，测试项目中心的保存时机，无需连接真实的账户服务。
function workspace() {
  const events = {}, elements = new Map(), local = new Map(), session = new Map();
  const storage = m => ({
    setItem:(k,v)=>m.set(k,v), getItem:k=>m.get(k) ?? null, removeItem:k=>m.delete(k)
  });
  function get(id) {
    if (!elements.has(id)) elements.set(id, {
      value:'', classList:{toggle(){}}, querySelectorAll:()=>[], reset(){}, replaceChildren(){},
      setAttribute(){}, removeAttribute(){}, showModal(){this.open=true}
    });
    return elements.get(id);
  }
  const window = {addEventListener:(key,fn)=>{events[key]=fn}};
  const document = {documentElement:{dataset:{}}, querySelector:get, addEventListener:window.addEventListener};
  const state = {invalid:false, online:false, downloaded:null, calls:[]};
  const fetch = async (url) => {
    state.calls.push(url);
    if (!state.online) throw new Error('offline');
    return {ok:true,json:async()=>({status:'ok'})};
  };
  const app = vm.runInNewContext(code+'\nCampusProjects', {
    window,document,location:{hostname:'localhost',protocol:'http:'},CampusSnapshot,
    localStorage:storage(local),sessionStorage:storage(session),fetch,DOMException,AbortController,
    clearTimeout,setTimeout
  });
  const data = {schemaVersion:3,demands:[{x:1,y:2,name:'食堂',parcels:70}],
    areas:{allowed:[[-9,-9],[9,-9],[9,9],[-9,9]],forbidden:[]},settings:{}};
  app.mount({
    running:()=>false,
    snapshot:()=>{
      if(state.invalid) throw new Error('请先应用区域 JSON。');
      return data;
    },
    toast:msg=>{state.error=msg},
    download:(_,body)=>{state.downloaded=body}
  });
  return {get,app,events,state,local,session,data};
}

test('页面离开时立即写入，未完成的区域编辑保留上一次有效草稿',()=>{
  const {app,events,state,local,session,data,get} = workspace();
  app.changed();
  events.pagehide();
  const good = local.get('campusbee.guest.v1');
  assert.deepEqual(JSON.parse(good).data,data);
  state.invalid=true;
  app.changed();
  let warned=false;
  events.beforeunload({preventDefault(){warned=true}});
  assert.equal(warned,true);
  assert.match(get('#draftStatus').textContent,/未保存/);
  assert.equal(local.get('campusbee.guest.v1'),good);
  assert.equal(session.size,0);
  assert.equal(state.calls.length,0);
});

test('服务中断时仍能导出本地项目，重新检测恢复连接且不上传草稿',async()=>{
  const {app,events,state,get,data} = workspace();
  app.changed();
  events.pagehide();
  get('#accountBtn').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(get('#serviceHelp').hidden,false);
  assert.match(get('#projectNotice').textContent,/无法连接/);
  get('#backupFile').onclick();
  assert.deepEqual(CampusSnapshot.read(state.downloaded).data,data);
  state.online=true;
  await get('#checkService').onclick();
  assert.equal(get('#serviceHelp').hidden,true);
  assert.equal(state.calls.length,2);
  assert.ok(state.calls.every(url=>url.endsWith('/api/health')));
});
