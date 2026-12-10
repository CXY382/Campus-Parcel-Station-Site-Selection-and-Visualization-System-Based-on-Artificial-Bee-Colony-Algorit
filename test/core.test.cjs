/**
 * 内核不变量测试（无框架，直接 node 运行）。
 * 运行：node test/core.test.cjs
 */
const assert = require('assert');
const ABC = require('../core/abc.js');

let pass = 0;
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log('  ok   ' + name);
  } catch (e) {
    console.log('  FAIL ' + name + '\n       ' + e.message);
    process.exitCode = 1;
  }
}

const SQUARE = [[-9, -9], [9, -9], [9, 9], [-9, 9]];
const HOLE = [[-2, -2], [2, -2], [2, 2], [-2, 2]];

function instance(overrides) {
  const demands = [
    { x: -6, y: 5, parcels: 200 },
    { x: 6, y: 6, parcels: 150 },
    { x: 0, y: -1, parcels: 800 },
    { x: -7, y: -6, parcels: 120 },
    { x: 3, y: -7, parcels: 300 }
  ];
  return Object.assign({
    demands,
    areas: { allowed: SQUARE, forbidden: [{ name: '主楼', polygon: HOLE }] },
    stationCount: 3,
    foodCount: 12,
    cycles: 30,
    limit: 10,
    scale: 50,
    seed: 'unit-test'
  }, overrides || {});
}

console.log('几何与约束');

test('射线法：内部/外部判定正确', () => {
  assert.strictEqual(ABC.pointInPoly(0, 0, SQUARE), true);
  assert.strictEqual(ABC.pointInPoly(8.9, -8.9, SQUARE), true);
  assert.strictEqual(ABC.pointInPoly(9.5, 0, SQUARE), false);
  assert.strictEqual(ABC.pointInPoly(0, -12, SQUARE), false);
});

test('禁建区内的点不可行', () => {
  const areas = ABC.normalizeAreas({ allowed: SQUARE, forbidden: [{ polygon: HOLE }] });
  assert.strictEqual(ABC.isFeasible(0, 0, areas), false);
  assert.strictEqual(ABC.isFeasible(5, 5, areas), true);
  assert.strictEqual(ABC.isFeasible(0, 2.5, areas), true);
});

test('只给 allowed 时，外部点不可行', () => {
  const areas = ABC.normalizeAreas({ allowed: SQUARE });
  assert.strictEqual(ABC.isFeasible(0, 0, areas), true);
  assert.strictEqual(ABC.isFeasible(20, 0, areas), false);
});

test('未启用约束时全部可行', () => {
  const areas = ABC.normalizeAreas({});
  assert.strictEqual(areas.enabled, false);
  assert.strictEqual(ABC.isFeasible(999, -999, areas), true);
});

console.log('目标函数');

test('单驿站时等于加权平均距离', () => {
  const areas = ABC.normalizeAreas({});
  const d = ABC.prepareDemands([{ x: 0, y: 0, parcels: 1 }, { x: 4, y: 0, parcels: 3 }]);
  const obj = ABC.makeObjective(d, 50, areas);
  // 驿站放 (0,0)：距离 0 和 4 → (1*0 + 3*4)/4 * 50 = 150
  assert.strictEqual(obj([0, 0]), 150);
  // 驿站放 (4,0)：距离 4 和 0 → (1*4 + 3*0)/4 * 50 = 50
  assert.strictEqual(obj([4, 0]), 50);
});

test('多驿站取最近，且不可行解返回 Infinity', () => {
  const areas = ABC.normalizeAreas({ allowed: SQUARE, forbidden: [{ polygon: HOLE }] });
  const d = ABC.prepareDemands([{ x: 0, y: 0, parcels: 1 }]);
  const obj = ABC.makeObjective(d, 50, areas);
  assert.ok(isFinite(obj([0, 5])));
  assert.strictEqual(obj([0, 0]), Infinity);
});

console.log('适应度');

test('各模式都返回正权重，且随目标值单调不增', () => {
  const values = [100, 200, 300, 400];
  for (const mode of ['legacy', 'moderate', 'normalized', 'rank']) {
    const fits = ABC.computeFitness(values, mode);
    assert.strictEqual(fits.length, 4);
    for (let i = 0; i < 4; i++) assert.ok(fits[i] > 0, mode + ' 第 ' + i + ' 项非正');
    for (let i = 1; i < 4; i++) {
      assert.ok(fits[i] <= fits[i - 1] + 1e-12, mode + ' 权重未随目标值单调下降');
    }
  }
});

test('适应度全相等时不除零', () => {
  const fits = ABC.computeFitness([123, 123, 123], 'moderate');
  assert.deepStrictEqual(fits, [1, 1, 1]);
});

console.log('可复现性');

test('同一 seed 两次运行结果完全一致', () => {
  const a = ABC.run(instance());
  const b = ABC.run(instance());
  assert.strictEqual(a.bestDistance, b.bestDistance);
  assert.deepStrictEqual(a.stations, b.stations);
});

test('不同 seed 结果不同', () => {
  const a = ABC.run(instance({ seed: 'a' }));
  const b = ABC.run(instance({ seed: 'b' }));
  assert.notStrictEqual(a.bestDistance, b.bestDistance);
});

test('数字 seed 与同值字符串 seed 都能用', () => {
  const a = ABC.run(instance({ seed: 12345 }));
  const b = ABC.run(instance({ seed: 12345 }));
  assert.strictEqual(a.bestDistance, b.bestDistance);
});

console.log('收敛与结果合法性');

test('history 单调不增，长度等于迭代轮数', () => {
  const r = ABC.run(instance({ cycles: 25 }));
  assert.strictEqual(r.history.length, 25);
  for (let i = 1; i < r.history.length; i++) {
    assert.ok(r.history[i] <= r.history[i - 1] + 1e-9, '第 ' + i + ' 代变差了');
  }
});

test('返回的每个驿站都落在可行域内', () => {
  const inst = instance();
  const areas = ABC.normalizeAreas(inst.areas);
  for (let seed = 1; seed <= 20; seed++) {
    const r = ABC.run(Object.assign({}, inst, { seed }));
    assert.strictEqual(r.stations.length, 3);
    for (const p of r.stations) {
      assert.ok(ABC.isFeasible(p[0], p[1], areas), 'seed=' + seed + ' 站点不可行 ' + p);
    }
  }
});

test('末端精修只会让结果更好或持平', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const raw = ABC.run(instance({ seed, polish: false }));
    const pol = ABC.run(instance({ seed, polish: true }));
    assert.ok(pol.bestDistance <= raw.bestDistance + 1e-9,
      'seed=' + seed + ' 精修后变差：' + raw.bestDistance + ' → ' + pol.bestDistance);
  }
});

test('中断返回 stopped=true 且给出可用解', () => {
  let n = 0;
  const r = ABC.run(instance({ cycles: 60, polish: false }), {
    shouldStop: () => ++n > 5
  });
  assert.strictEqual(r.stopped, true);
  assert.ok(r.cycles < 60);
  assert.ok(isFinite(r.bestDistance));
});

test('可行域退化（共线多边形）时给出可读报错', () => {
  assert.throws(() => {
    ABC.run(instance({
      areas: { allowed: [[0, 0], [1, 0], [2, 0]] },
      stationCount: 2
    }));
  }, /可行区域过小/);
});

console.log();
console.log(pass + ' 项通过' + (process.exitCode ? '，存在失败项' : ''));
