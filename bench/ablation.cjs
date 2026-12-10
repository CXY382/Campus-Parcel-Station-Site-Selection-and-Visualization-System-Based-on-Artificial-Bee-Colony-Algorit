/**
 * 消融实验：逐项打开改动，看每一项各自的贡献。
 * 运行：node bench/ablation.cjs
 */
const ABC = require('../core/abc.js');

function mulberry(seed) { return ABC.mulberry32(seed); }

function hardInstance() {
  const rnd = mulberry(991);
  const demands = [];
  for (let i = 0; i < 40; i++) {
    demands.push({
      name: 'H' + (i + 1),
      x: +((rnd() * 2 - 1) * 9).toFixed(2),
      y: +((rnd() * 2 - 1) * 9).toFixed(2),
      parcels: Math.round(60 + rnd() * 240)
    });
  }
  return {
    demands,
    areas: {
      allowed: [[-9, -9], [9, -9], [9, 9], [-9, 9]],
      forbidden: [
        { name: '主楼', polygon: [[-2, -1], [2, -1], [2, 2], [-2, 2]] },
        { name: '湖', polygon: [[4, -8], [7, -8], [6, -4], [3, -4]] }
      ]
    },
    stationCount: 4, foodCount: 16, cycles: 50, limit: 12, scale: 50
  };
}

function easyInstance() {
  const rnd = mulberry(20261210);
  const clusters = [
    { x: -6.5, y: 5.5, n: 8, w: [120, 260] },
    { x: 6.0, y: 6.0, n: 6, w: [90, 200] },
    { x: 0.0, y: -1.0, n: 5, w: [400, 900] },
    { x: -7.0, y: -6.0, n: 5, w: [80, 180] }
  ];
  const demands = [];
  let idx = 1;
  for (const c of clusters) {
    for (let i = 0; i < c.n; i++) {
      demands.push({
        name: 'P' + idx++,
        x: +Math.max(-9.5, Math.min(9.5, c.x + (rnd() - 0.5) * 2.4)).toFixed(2),
        y: +Math.max(-9.5, Math.min(9.5, c.y + (rnd() - 0.5) * 2.4)).toFixed(2),
        parcels: Math.round(c.w[0] + rnd() * (c.w[1] - c.w[0]))
      });
    }
  }
  return {
    demands,
    areas: {
      allowed: [[-9, -9], [9, -9], [9, 9], [-9, 9]],
      forbidden: [{ name: '主楼', polygon: [[-2.5, -0.5], [2.5, -0.5], [2.5, 2.5], [-2.5, 2.5]] }]
    },
    stationCount: 3, foodCount: 24, cycles: 120, limit: 18, scale: 50
  };
}

const VARIANTS = [
  { name: '原实现近似', opt: { fitnessMode: 'legacy', moveMode: 'coord', repair: false, polish: false } },
  { name: '+ 适度选择压力', opt: { fitnessMode: 'moderate', moveMode: 'coord', repair: false, polish: false } },
  { name: '+ 可行性修复', opt: { fitnessMode: 'moderate', moveMode: 'coord', repair: true, polish: false } },
  { name: '+ 整站平移算子', opt: { fitnessMode: 'moderate', moveMode: 'mixed', repair: true, polish: false } },
  { name: '+ 末端精修（默认）', opt: { fitnessMode: 'moderate', moveMode: 'mixed', repair: true, polish: true } },
  { name: '  对照：强选择压力', opt: { fitnessMode: 'normalized', moveMode: 'mixed', repair: true, polish: true } },
  { name: '  对照：排名选择', opt: { fitnessMode: 'rank', moveMode: 'mixed', repair: true, polish: true } }
];

const RUNS = 30;

function stats(a) {
  const n = a.length;
  const mean = a.reduce((x, y) => x + y, 0) / n;
  return { mean, sd: Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / n), min: Math.min(...a), max: Math.max(...a) };
}

for (const [label, make] of [['算例 B：需求分散 / 50 轮 / K=4', hardInstance], ['算例 A：多簇 / 120 轮 / K=3', easyInstance]]) {
  const inst = make();
  const runs = [];
  for (const v of VARIANTS) {
    const best = [], evals = [];
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = ABC.run(Object.assign({}, inst, v.opt, { seed }));
      best.push(r.bestDistance);
      evals.push(r.evals);
    }
    runs.push({ name: v.name, s: stats(best), evals: stats(evals), all: best });
  }
  const globalBest = Math.min(...runs.flatMap(r => r.all));

  console.log('=== ' + label + '（' + RUNS + ' 次独立重复）===');
  console.log('配置                     均值(m)    标准差     最好(m)    比最优差    达优率   平均评估');
  for (const r of runs) {
    const gap = ((r.s.mean - globalBest) / globalBest) * 100;
    const hit = r.all.filter(x => x <= globalBest * 1.01).length;
    console.log(
      r.name.padEnd(22),
      r.s.mean.toFixed(2).padStart(9),
      r.s.sd.toFixed(2).padStart(9),
      r.s.min.toFixed(2).padStart(9),
      (gap.toFixed(2) + '%').padStart(10),
      String(Math.round((hit / RUNS) * 100) + '%').padStart(8),
      Math.round(r.evals.mean).toString().padStart(10)
    );
  }
  console.log();
}
