'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const abc = require('../core/abc.js');
const rows = fs.readFileSync(path.join(__dirname, '../data/demand-points.csv'), 'utf8');
const demands = rows.trim().split(/\r?\n/).slice(1).map(line => {
  const [name, x, y, parcels] = line.split(',');
  return {name, x:+x, y:+y, parcels:+parcels};
});
const course = {
  demands, areas:require('../data/areas.json'), stationCount:3,
  foodCount:24, cycles:120, limit:18, scale:50, seed:'2026'
};
const planning = {capacity:300, unitCost:20, weights:{average:50, farthest:20, balance:10, cost:20}};
const config = {...course, planning};
const scan = {...config, recommend:true};
const sum = a => a.reduce((x,y) => x+y, 0);
const close = (x,y) => assert.ok(Math.abs(x-y) < 1e-8, [x,y].join(' != '));
let count = 0;
function test(name, check) {
  check();
  count++;
  console.log('ok', name);
}

test('课程模式保留原有三站结果和距离单位', () => {
  const {methods} = abc.compare(course);
  assert.deepEqual(methods.map(r => r.bestDistance.toFixed(2)), ['158.49','161.29','158.98','185.50']);
  for (const m of methods) assert.equal(m.bestDistance, m.bestScore);
  assert.equal(Math.max(...methods[0].metrics.loads), 361);
});

test('单个地点允许分流，按实际配送路径计距，评分按权重归一化', () => {
  const simple = {scale:50, planning, demands:[{x:0,y:0,parcels:360},{x:2,y:0,parcels:140}]};
  const points = [0,0,2,0];
  const m = abc.evaluateLayout(simple, points);
  assert.deepEqual(m.loads, [300,200]);
  assert.equal(m.routes.length, 3);
  assert.equal(m.average, 12);
  assert.equal(m.farthest, 100);
  assert.equal(m.imbalance, .1);
  assert.equal(m.cost, 40);
  close(m.score, 14.2);
  const half = {...planning, weights:{average:25,farthest:10,balance:5,cost:10}};
  close(abc.evaluateLayout({...simple,planning:half}, points).score, m.score);
  const free = abc.evaluateLayout({...simple,planning:{...planning,capacity:0}},points);
  assert.deepEqual(free.loads, [360,140]);
  assert.equal(free.average, 0);
});

test('转站代价较大的需求优先，同距离平局按站号分配', () => {
  const m = abc.evaluateLayout({planning, demands:[
    {x:1,y:0,parcels:200}, {x:0,y:0,parcels:250}
  ]}, [0,0,2,0]);
  assert.deepEqual(m.routes.map(r=>[r.demand,r.station,r.parcels]), [[1,0,250],[0,0,50],[0,1,150]]);
});

test('四种方案满足区域约束、件量守恒、单站上限，按分数记录历史', () => {
  const {methods} = abc.compare(config);
  assert.deepEqual(methods.map(r => r.algorithm), ['gabc','abc','ga','greedy']);
  assert.deepEqual(methods[0].metrics.loads, [248,243,278]);
  for (const m of methods) {
    const {loads,routes,score,average} = m.metrics;
    for (const [x,y] of m.stations) assert.ok(abc.isFeasible(x,y,abc.normalizeAreas(course.areas)));
    assert.equal(m.stations.length, 3);
    assert.equal(sum(loads), 769);
    assert.ok(loads.every(v => v <= planning.capacity));
    for (const [i,d] of demands.entries())
      assert.equal(sum(routes.filter(r=>r.demand===i).map(r=>r.parcels)), d.parcels);
    for (const [i,v] of loads.entries())
      assert.equal(sum(routes.filter(r=>r.station===i).map(r=>r.parcels)), v);
    close(sum(routes.map(r=>r.parcels*r.distance))/769, average);
    assert.equal(average,m.bestDistance);
    assert.equal(score,m.bestScore);
    if (m.algorithm !== 'greedy') {
      assert.equal(m.history.at(-1),score);
      assert.ok(m.history.every((v,i,a) => !i || v<=a[i-1]));
      assert.equal(m.evals,5784);
    }
  }
});

test('排除容量不足的站数，复核最低分、增站收益及推荐结果复用', () => {
  const {methods,recommendation} = abc.compare(scan);
  const {selected,options} = recommendation;
  assert.equal(options.length,8);
  assert.deepEqual(options.slice(0,2).map(o=>o.shortage),[469,169]);
  assert.equal(selected,5);
  assert.ok(methods.every(r=>r.stations.length===selected));
  assert.equal(methods[0].bestScore, Math.min(...options.filter(r=>r.feasible).map(r=>r.score)));
  assert.equal(options[2].saved,null);
  for (let i=3;i<8;i++) close(options[i].saved,options[i-1].average-options[i].average);
  assert.deepEqual(methods[0].stations,options[selected-1].stations);
  const repeat = abc.run({...config,stationCount:selected,algorithm:'gabc',fixedBudget:true});
  assert.deepEqual(methods[0].history,repeat.history);
});

test('高费用下选最低可行站数，完全平分时优先少建站', () => {
  const fast = {...scan,foodCount:4,cycles:3};
  const costly = {...planning,unitCost:10000};
  assert.equal(abc.compare({...fast,planning:costly}).recommendation.selected,3);
  const uniform = {...planning,capacity:0,weights:{average:0,farthest:0,balance:1,cost:0}};
  assert.equal(abc.compare({...fast,planning:uniform}).recommendation.selected,1);
  const two = [{x:-3,y:0,parcels:1},{x:3,y:0,parcels:1}];
  const tie = abc.compare({...fast,demands:two,planning:{...uniform,capacity:1}});
  assert.equal(tie.recommendation.selected,2);
});

test('错误的容量、件量、权重与参数均给出可读提示', () => {
  assert.throws(()=>abc.compare({...config,stationCount:2}),/至少需要 3/);
  assert.throws(()=>abc.compare({...scan,planning:{...planning,capacity:50}}),/至少需要 16/);
  assert.throws(()=>abc.compare({...config,demands:[{x:0,y:0,parcels:.5}]}),/整数/);
  assert.throws(()=>abc.compare({...config,demands:[{x:NaN,y:0,parcels:1}]}),/坐标/);
  assert.throws(()=>abc.planningPolicy({...planning,capacity:-1}),/容量/);
  assert.throws(()=>abc.planningPolicy({...planning,unitCost:-1}),/建设费/);
  assert.throws(()=>abc.planningPolicy({...planning,weights:{average:0,farthest:0,balance:0,cost:1}}),/至少选择一项/);
});
console.log(count, '项规划测试通过');
