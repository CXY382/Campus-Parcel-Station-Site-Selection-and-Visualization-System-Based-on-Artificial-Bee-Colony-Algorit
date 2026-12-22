'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const project = require('../core/snapshot.js');
const yaohu = require('../data/yaohu.js');
const data = {schemaVersion:5,demands:yaohu.demands,areas:{allowed:yaohu.allowed,forbidden:[]},
  settings:{map:{kind:'yaohu',version:yaohu.version,distance:'walk'},scale:80,seed:'2026',
    cycles:120,foodCount:24,limit:18,stationCount:4,
    planning:{weights:{average:50,farthest:20,balance:10,cost:20},unitCost:20,capacity:300}}};

test('项目备份能恢复地图和参数，导入不关联原账户和云端 ID',()=>{
  const copy=project.backup('校区规划',data);
  const item=project.read(JSON.stringify({...copy,active:{id:'old'},user:{id:'other'}}));
  assert.deepEqual(item,{name:'校区规划',data});
});
test('损坏文件、非法坐标和越界参数不能替换当前项目',()=>{
  assert.throws(()=>project.read('not-json'));
  assert.throws(()=>project.read(JSON.stringify({results:[]})));
  assert.throws(()=>project.validate({...data,demands:[{name:'X',x:'0',y:0,parcels:1}]}));
  assert.throws(()=>project.validate({...data,areas:{allowed:[],forbidden:[]}}));
  assert.throws(()=>project.validate({...data,settings:{...data.settings,stationCount:10}}));
  assert.throws(()=>project.validate({...data,settings:{...data.settings,map:{kind:'image',distance:'walk'}}}));
});
test('兼容旧平面项目，允许尚未放置点位的本地底图',()=>{
  assert.ok(project.validate({...data,schemaVersion:3,settings:{}}));
  assert.ok(project.validate({...data,demands:[],settings:{...data.settings,map:{kind:'image',distance:'line'}}}));
});
