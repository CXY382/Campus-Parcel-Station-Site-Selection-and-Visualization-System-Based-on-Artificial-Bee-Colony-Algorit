'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const abc = require('../core/abc.js');
const routing = require('../core/walking.js');
const data = require('../data/yaohu.js');
const cfg = {
  demands:data.demands, areas:{allowed:data.allowed, forbidden:[]},
  map:{kind:'yaohu', version:data.version, distance:'walk'},
  scale:data.scale, stationCount:4, seed:'2026', cycles:120, limit:18, foodCount:24,
  planning:{capacity:300, unitCost:20, weights:{average:50, farthest:20, balance:10, cost:20}}
};
const {methods, recommendation} = abc.compare({...cfg, recommend:true});
const layout=methods[0].stations.flat();
const near=(u,v)=>assert.ok(Math.abs(u-v)<1e-7, u+' != '+v);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

test('瑶湖示例按容量和综合分选择站数，四种算法使用独立的可建节点',()=>{
  assert.deepEqual(recommendation.options.map(o=>o.feasible), [false,false,false,true,true,true,true,true]);
  assert.equal(recommendation.selected,6);
  near(methods[0].metrics.average,193.2091206348886);
  assert.deepEqual(methods.map(m=>m.algorithm),['gabc','abc','ga','greedy']);
  const available=new Set(data.sites.map(i=>data.nodes[i].join(',')));
  for (const {stations,metrics} of methods) {
    assert.equal(new Set(stations.map(String)).size,6);
    assert.ok(stations.every(p=>available.has(String(p))));
    assert.ok(metrics.loads.every(n=>n<=300));
    assert.equal(metrics.loads.reduce((a,b)=>a+b),921);
  }
});

test('按图上每条路段复算服务距离及加权平均值',()=>{
  const ids=new Map(data.nodes.map((p,i)=>[String(p),i]));
  const edges=new Set(data.edges.flatMap(([a,b])=>[a+':'+b,b+':'+a]));
  for(const {stations,metrics} of methods){
    const assigned=cfg.demands.map(()=>0);
    let total=0;
    for(const route of metrics.routes) {
      const {path,demand,parcels,station}=route;
      const dem=cfg.demands[demand], origin=[dem.x,dem.y];
      let len=distance(origin,path[0]);
      near(len,Math.min(...data.nodes.map(p=>distance(origin,p))));
      for(let i=1;i<path.length;i++){
        assert.ok(edges.has(ids.get(String(path[i-1]))+':'+ids.get(String(path[i]))));
        len+=distance(path[i-1],path[i]);
      }
      assert.deepEqual(path.at(-1),stations[station]);
      assert.ok(len+1e-8>=distance(origin,stations[station]));
      near(len*cfg.scale,route.distance);
      total+=parcels*route.distance;
      assigned[demand]+=parcels;
    }
    assert.deepEqual(assigned,cfg.demands.map(d=>d.parcels));
    near(total/921,metrics.average);
  }
});

test('固定布局切换直线与步行，比例尺只改变物理距离',()=>{
  const line=abc.evaluateLayout({...cfg,map:{...cfg.map,distance:'line'}},layout);
  const doubled=abc.evaluateLayout({...cfg,scale:160},layout);
  assert.ok(line.routes.every(r=>r.path.length===1));
  assert.ok(line.average<methods[0].metrics.average);
  near(doubled.average,2*methods[0].metrics.average);
  assert.deepEqual(doubled.loads,methods[0].metrics.loads);
});

test('拒绝重复站点、禁建站点、无路网或过期地图，自动修复重合候选',()=>{
  const [x,y]=layout, net=routing.create(cfg,()=>true);
  const repeated=[x,y,x,y,...layout.slice(4)];
  assert.throws(()=>abc.evaluateLayout(cfg,repeated),/独立/);
  assert.equal(new Set(net.indices(net.snap(repeated))).size,6);
  const forbidden=[{polygon:[[x-.02,y-.02],[x+.02,y-.02],[x+.02,y+.02],[x-.02,y+.02]]}];
  assert.throws(()=>abc.evaluateLayout({...cfg,areas:{...cfg.areas,forbidden}},layout),/独立/);
  assert.throws(()=>routing.create(cfg,()=>false),/节点/);
  assert.throws(()=>routing.create({...cfg,map:{...cfg.map,version:'old'}}),/版本/);
  assert.throws(()=>routing.create({...cfg,map:{kind:'image',distance:'walk'}}),/路网/);
});
