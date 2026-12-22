/**
 * CampusBee GABC / ABC / GA / 贪心增站内核（纯函数 / 无 DOM 依赖）
 * ------------------------------------------------------------
 * 相比原实现的三处关键改动：
 *   1) 适应度改为「相对归一化」，避免 1/(1+value) 在米级目标下退化；
 *   2) 全流程使用可播种 PRNG，同一 seed 结果完全可复现；
 *   3) 邻域扰动后做「可行性修复」（朝可行区质心收缩 + 拒绝采样兜底），
 *      而不是让不可行候选直接返回 Infinity 被丢弃。
 *
 * 加载方式：普通 <script>、Worker 的 importScripts、Node 的 require 均可。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CampusBeeABC = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------- 随机数：可播种、可复现 ---------------- */

  /** mulberry32：32 位状态，质量足够，无外部依赖 */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** 把任意 seed（数字或字符串）折成 uint32 */
  function hashSeed(input) {
    if (typeof input === 'number' && isFinite(input)) return Math.abs(Math.floor(input)) >>> 0;
    var s = String(input == null ? '' : input);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  /* ---------------- 几何 ---------------- */

  /** 射线法判断点是否在多边形内（顶点数组 [[x,y], ...]） */
  function pointInPoly(x, y, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1];
      var xj = poly[j][0], yj = poly[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function polygonCentroid(poly) {
    var sx = 0, sy = 0;
    for (var i = 0; i < poly.length; i++) { sx += poly[i][0]; sy += poly[i][1]; }
    return [sx / poly.length, sy / poly.length];
  }

  function polygonBBox(poly) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i];
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  /** 统一区域结构：{allowed: 多边形|null, forbidden:[{name, polygon}]} */
  function normalizeAreas(areas) {
    var src = areas || {};
    var allowed = Array.isArray(src.allowed) && src.allowed.length >= 3 ? src.allowed : null;
    var forbidden = [];
    if (Array.isArray(src.forbidden)) {
      for (var i = 0; i < src.forbidden.length; i++) {
        var f = src.forbidden[i];
        var poly = f && Array.isArray(f.polygon) ? f.polygon : null;
        if (poly && poly.length >= 3) forbidden.push({ name: f.name || '禁建区', polygon: poly });
      }
    }
    var bounds = allowed ? polygonBBox(allowed) : { minX: -10, minY: -10, maxX: 10, maxY: 10 };
    return {
      enabled: !!(allowed || forbidden.length),
      allowed: allowed,
      forbidden: forbidden,
      centroid: allowed ? polygonCentroid(allowed) : [0, 0],
      bounds: bounds
    };
  }

  function isFeasible(x, y, areas) {
    if (!areas.enabled) return true;
    if (areas.allowed && !pointInPoly(x, y, areas.allowed)) return false;
    for (var i = 0; i < areas.forbidden.length; i++) {
      if (pointInPoly(x, y, areas.forbidden[i].polygon)) return false;
    }
    return true;
  }

  /** 越界或落进禁建区时，把点拉回可行域；失败返回 null */
  function repair(x, y, areas, rng) {
    if (isFeasible(x, y, areas)) return [x, y];
    if (!areas.enabled) return [x, y];

    // 1) 朝可行区质心做二分收缩（对凸区域近似最优，对凹区域也通常有效）
    var cx = areas.centroid[0], cy = areas.centroid[1];
    var lo = 0, hi = 1, found = null;
    for (var it = 0; it < 22; it++) {
      var t = (lo + hi) / 2;
      var px = x + (cx - x) * t, py = y + (cy - y) * t;
      if (isFeasible(px, py, areas)) { found = [px, py]; hi = t; } else lo = t;
    }
    if (found) return found;

    // 2) 兜底：在允许区包围盒内拒绝采样
    var b = areas.bounds;
    for (var k = 0; k < 800; k++) {
      var sx = b.minX + rng() * (b.maxX - b.minX);
      var sy = b.minY + rng() * (b.maxY - b.minY);
      if (isFeasible(sx, sy, areas)) return [sx, sy];
    }
    return null;
  }

  /* ---------------- 目标函数 ---------------- */

  /** 预编译需求点，避免每次评估都做对象解引用与数组分配 */
  function prepareDemands(list) {
    var xs = [], ys = [], ws = [], total = 0;
    list = list || [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      var w = +d.parcels;
      if (!isFinite(w) || w <= 0) continue;
      xs.push(+d.x); ys.push(+d.y); ws.push(w);
      total += w;
    }
    return { xs: xs, ys: ys, ws: ws, count: xs.length, total: total };
  }

  /**
   * 目标函数：需求量加权的「到最近驿站的直线距离」均值（米）。
   * solution 为扁平数组 [x1,y1,x2,y2,...]。
   * 单层循环 + 局部变量，替代原来的 Math.min(...stations.map(...))。
   */
  function makeObjective(demands, scale, areas) {
    var xs = demands.xs, ys = demands.ys, ws = demands.ws;
    var n = demands.count, total = demands.total, q = scale > 0 ? scale : 50;
    return function (solution) {
      if (!n || !total) return Infinity;
      if (areas) {
        for (var t = 0; t < solution.length; t += 2) {
          if (!isFeasible(solution[t], solution[t + 1], areas)) return Infinity;
        }
      }
      var sum = 0;
      for (var i = 0; i < n; i++) {
        var xi = xs[i], yi = ys[i], best = Infinity;
        for (var j = 0; j < solution.length; j += 2) {
          var dx = solution[j] - xi, dy = solution[j + 1] - yi;
          var dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < best) best = dist;
        }
        sum += ws[i] * best;
      }
      return (sum * q) / total;
    };
  }

  function campusNetwork(config,areas) {
    if (!config.map) return null;
    const routing=typeof module==='object' && module.exports ? require('./walking.js') : globalThis.CampusWalking;
    return routing.create(config,(x,y)=>isFeasible(x,y,areas));
  }

  // 规划模式：四项指标分别用 500 米、500 米、完全失衡和 100 万元作固定参照。
  // 参照值不依赖站数或候选集，因而同一组偏好下不同站数的分数可以直接比较。
  function planningPolicy(plan) {
    if (plan == null) return null;
    const {capacity, unitCost, weights} = plan;
    if (!Number.isSafeInteger(capacity) || capacity < 0 || capacity > 1e12)
      throw new Error('单站容量必须为 0 至 10¹² 的整数，0 表示不限。');
    if (!Number.isFinite(unitCost) || unitCost < 0 || unitCost > 1e6)
      throw new Error('请填写有效的单站建设费（0 至 1,000,000 万元）。');
    const values = ['average', 'farthest', 'balance', 'cost'].map(key => weights?.[key]);
    if (values.some(w => !Number.isFinite(w) || w < 0 || w > 100))
      throw new Error('各项权重须在 0 至 100 之间。');
    if (!values.slice(0, 3).some(w => w > 0))
      throw new Error('平均距离、最远距离和负载均衡至少选择一项。建站费相同时只看费用无法区分位置。');
    return {capacity, unitCost, weights, totalWeight: values.reduce((a,b) => a+b, 0)};
  }

  // 保留与原始数据的索引关系，避免无效需求被过滤后，分配表指向其他地点。
  function checkedDemands(config) {
    const rows=config.demands;
    if (!Array.isArray(rows) || !rows.length || rows.some(row =>
      !row || !Number.isFinite(+row.x) || !Number.isFinite(+row.y) ||
      Math.abs(+row.x)>10 || Math.abs(+row.y)>10 || !(+row.parcels>0 && +row.parcels<=1e12)))
      throw new Error('请检查需求点坐标（−10 至 10）与日件量（大于 0 且不超过 10¹²）。');
    if (config.scale!=null && !(+config.scale>0 && +config.scale<=10000))
      throw new Error('每坐标单位距离须大于 0 且不超过 10000 米。');
    return prepareDemands(rows);
  }

  function requireCapacity(d, k, policy) {
    if (!policy?.capacity) return;
    if (d.ws.some(w => !Number.isSafeInteger(w)) || !Number.isSafeInteger(d.total))
      throw new Error('启用容量限制后，需求量须为正整数件。');
    const minimum = Math.ceil(d.total / policy.capacity);
    if (k < minimum) throw new Error('每天 ' + d.total + ' 件，' + k + ' 个站只能处理 ' +
      k*policy.capacity + ' 件。至少需要 ' + minimum + ' 个站，请增加站数或提高单站容量。');
  }

  // 启用容量时，优先分配改去次近站代价更大的地点。
  // 同一地点可按件分给多站；记录每条实际服务关系，保证地图与打分一致。
  function allocate(d, scale, policy, layout, details, network) {
    const ids=network?.indices(layout);
    const k = layout.length / 2, cap = policy?.capacity || 0;
    const loads = Array(k).fill(0), routes = details ? [] : null;
    let weighted = 0, farthest = 0;
    const pending = cap ? [] : null;
    function assign(i, station, amount, distance) {
      loads[station] += amount;
      weighted += amount * distance;
      if (distance > farthest) farthest = distance;
      if (routes) {
        const route={demand:i, station, parcels:amount, distance:distance*scale};
        if (network) route.path=network.path(i,ids[station]);
        routes.push(route);
      }
    }
    for (let i=0; i<d.count; i++) {
      let nearest=0, best=Infinity;
      const distances = cap ? [] : null;
      for (let j=0; j<k; j++) {
        const dx=layout[2*j]-d.xs[i], dy=layout[2*j+1]-d.ys[i];
        const distance=network ? network.distance(i,ids[j]) : Math.sqrt(dx*dx+dy*dy);
        if (cap) distances.push(distance);
        if (distance < best) { nearest=j; best=distance; }
      }
      if (!cap) assign(i, nearest, d.ws[i], best);
      else {
        const order=distances.map((_,j)=>j).sort((a,b)=>distances[a]-distances[b]);
        pending.push({i, order, distances, gap:k>1 ? distances[order[1]]-best : 0});
      }
    }
    if (cap) {
      pending.sort((a,b)=>b.gap-a.gap);
      for (const {i,order,distances} of pending) {
        let left=d.ws[i];
        for (const j of order) {
          const take=Math.min(left, cap-loads[j]);
          if (take>0) assign(i,j,take,distances[j]);
          left-=take;
          if (!left) break;
        }
        if (left>0) throw new Error('总容量不足，无法分配全部需求。');
      }
    }
    const average=weighted*scale/d.total;
    farthest *= scale;
    const imbalance=loads.reduce((sum,l)=>sum+Math.abs(l-d.total/k),0)/(2*d.total);
    const cost=(policy?.unitCost || 0)*k;
    const w=policy?.weights;
    const score=policy ? 100*(w.average*average/500+w.farthest*farthest/500+
      w.balance*imbalance+w.cost*cost/100)/policy.totalWeight : average;
    return details ? {score, average, farthest, imbalance, cost, loads, routes} : score;
  }

  function evaluateLayout(config, layout) {
    const d=checkedDemands(config), plan=planningPolicy(config.planning);
    if (!d.count || !layout.length || layout.length%2 || !layout.every(Number.isFinite))
      throw new Error('请提供有效的需求点和驿站坐标。');
    requireCapacity(d,layout.length/2,plan);
    const network=campusNetwork(config,normalizeAreas(config.constraintsEnabled===false ? {} : config.areas));
    return allocate(d,+config.scale || 50,plan,layout,true,network);
  }

  /* ---------------- 适应度 ---------------- */

  /**
   * fitnessMode（选择压力不同，见 bench/ablation.cjs 的实测结论）：
   *   'legacy'     —— 原实现 1/(1+value)。由于 roulette 自身会归一化，它并不是"失效"，
   *                   而是选择压力极弱：最优蜜源被跟随的概率仅比均匀随机高几个百分点；
   *   'moderate'   —— 线性压缩到 [0.25, 1]，最优/最差 ≈ 4:1（默认，实测最稳）；
   *   'normalized' —— 线性拉伸到 [0.01, 1]，压力最强，容易早熟；
   *   'rank'       —— 按排名线性赋权，对目标值的量纲完全不敏感。
   */
  function computeFitness(values, mode) {
    var n = values.length, i;
    var out = new Array(n);
    if (mode === 'legacy') {
      for (i = 0; i < n; i++) out[i] = 1 / (1 + Math.max(0, values[i]));
      return out;
    }
    var vmin = Infinity, vmax = -Infinity;
    for (i = 0; i < n; i++) {
      var v = values[i];
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    var span = vmax - vmin;
    if (!isFinite(span) || span < 1e-9) {
      for (i = 0; i < n; i++) out[i] = 1;
      return out;
    }
    if (mode === 'normalized') {
      for (i = 0; i < n; i++) out[i] = 0.01 + (0.99 * (vmax - values[i])) / span;
      return out;
    }
    if (mode === 'rank') {
      var order = [];
      for (i = 0; i < n; i++) order.push(i);
      order.sort(function (a, b) { return values[a] - values[b]; });
      for (var r = 0; r < n; r++) out[order[r]] = 1 - (0.8 * r) / Math.max(1, n - 1);
      return out;
    }
    // moderate
    for (i = 0; i < n; i++) out[i] = 0.25 + (0.75 * (vmax - values[i])) / span;
    return out;
  }

  function roulette(fits, rng) {
    var sum = 0, i;
    for (i = 0; i < fits.length; i++) sum += fits[i];
    if (!(sum > 0)) return Math.floor(rng() * fits.length);
    var t = rng() * sum;
    for (i = 0; i < fits.length; i++) {
      t -= fits[i];
      if (t <= 0) return i;
    }
    return fits.length - 1;
  }

  /* ---------------- 主流程 ---------------- */

  /**
   * run(config, hooks)
   * config:
   *   demands      [{x,y,parcels,name?}]
   *   areas        {allowed:[[x,y]...], forbidden:[{name,polygon}]}
   *   stationCount 驿站数量 K
   *   foodCount    蜜源数量 SN
   *   cycles       最大迭代轮数
   *   limit        侦察蜂阈值
   *   scale        每坐标单位的米数
   *   seed         随机种子（数字或字符串）
   *   algorithm    'abc'（默认）| 'gabc' | 'ga' | 'greedy'
   *   fitnessMode  'moderate' | 'normalized' | 'legacy' | 'rank'
   * hooks:
   *   onCycle({cycle, best, history})  每轮回调，Worker 里用于回传进度
   *   shouldStop()                     返回 true 时提前结束（支持中断）
   */
  function run(config, hooks, sharedNetwork) {
    hooks = hooks || {};
    var cfg = config || {};
    var algorithm = cfg.algorithm || 'abc';
    var guided = algorithm === 'gabc';
    var fixedBudget = cfg.fixedBudget === true;
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

    var seedInput = cfg.seed == null ? Date.now() : cfg.seed;
    var seed = hashSeed(seedInput);
    var rng = mulberry32(seed);

    var areas = normalizeAreas(cfg.constraintsEnabled === false ? {} : cfg.areas);
    var demands = cfg.planning || cfg.map ? checkedDemands(cfg) : prepareDemands(cfg.demands);
    var scale = +cfg.scale > 0 ? +cfg.scale : 50;
    const plan = planningPolicy(cfg.planning);
    const network=sharedNetwork || campusNetwork(cfg,areas);
    const original = makeObjective(demands, scale, areas);
    function objective(solution) {
      if (!plan && !network) return original(solution);
      // 贪心前缀未建齐时，只对临时容量不足的前缀放宽容量。完整方案始终执行硬约束。
      const partial = solution.length < dims && plan?.capacity && plan.capacity*solution.length/2 < demands.total;
      return allocate(demands, scale, partial ? {...plan, capacity:0} : plan, solution, false, network);
    }
    function complete(layout, result) {
      const metrics=allocate(demands, scale, plan, layout, true, network);
      return {...result, metrics, bestDistance:metrics.average, bestScore:metrics.score};
    }

    var K = Math.max(1, Math.min(64, Math.floor(+cfg.stationCount || 3)));
    var SN = Math.max(2, Math.floor(+cfg.foodCount || 24));
    var cycles = Math.max(1, Math.floor(+cfg.cycles || 120));
    var limit = Math.max(1, Math.floor(+cfg.limit || 18));
    var mode = cfg.fitnessMode || 'moderate';
    var moveMode = cfg.moveMode || 'mixed';        // 'coord' | 'station' | 'mixed'
    var useRepair = cfg.repair !== false;          // 默认开启可行性修复
    var doPolish = !network && !fixedBudget && algorithm === 'abc' && cfg.polish !== false;
    var dims = K * 2;

    var evals = 0;
    var bestSolution = null, bestValue = Infinity;
    function score(solution) {
      evals++;
      var value = objective(solution);
      // 保存坐标副本，侦察蜂重置或遗传选择都不能抹去历史最优。
      if (value < bestValue) {
        bestSolution = solution.slice();
        bestValue = value;
      }
      return value;
    }
    if (!demands.count) throw new Error('请提供有效的需求点和快递量。');

    requireCapacity(demands, K, plan);
    network?.check(K);
    function randomPoint() {
      var b = areas.bounds;
      for (var k = 0; k < 12000; k++) {
        var x = b.minX + rng() * (b.maxX - b.minX);
        var y = b.minY + rng() * (b.maxY - b.minY);
        if (isFeasible(x, y, areas)) return [x, y];
      }
      return null;
    }

    function randomSolution() {
      if (network) {
        const layout=[];
        for (let i=0;i<K;i++) {
          const id=network.sites[Math.floor(rng()*network.sites.length)];
          layout.push(...network.nodes[id]);
        }
        return network.snap(layout);
      }
      var sol = new Array(dims);
      for (var j = 0; j < dims; j += 2) {
        var p = randomPoint();
        if (!p) return null;
        sol[j] = p[0];
        sol[j + 1] = p[1];
      }
      return sol;
    }

    function clone(sol) { return sol.slice(); }

    function isBetter(a, b) { return a < b; }

    // 同一批可行候选点中逐次选出使当前目标值最低的点。
    // 前 K-1 步的目标值对应较少的站，不能纳入 K 站的历史最优。
    if (algorithm === 'greedy') {
      var pool = [], chosen = [], distance;
      const poolIds=network?.sites.slice();
      const poolSize=Math.min(Math.max(80,K*40),poolIds?.length ?? Infinity);
      for (var g = 0; g < poolSize; g++) {
        var point = network ? network.nodes[poolIds.splice(Math.floor(rng()*poolIds.length),1)[0]] : randomPoint();
        if (!point) throw new Error('无法生成贪心增站候选点，请调整约束。');
        pool.push(point);
      }
      while (chosen.length < K) {
        var index = -1;
        distance = Infinity;
        var partial = chosen.flat();
        for (var j = 0; j < pool.length; j++) {
          var cost = objective(partial.concat(pool[j]));
          evals++;
          if (cost < distance) { distance = cost; index = j; }
        }
        if (index < 0) throw new Error('无法完成贪心增站。');
        chosen.push(pool.splice(index, 1)[0]);
      }
      return complete(chosen.flat(), { algorithm: algorithm, stations: chosen, evals: evals,
        history: [], cycles: 0, seed: seed, seedInput: String(seedInput) });
    }

    /* 初始化蜂群 */
    var sources = [];
    for (var i = 0; i < SN; i++) {
      var sol = randomSolution();
      if (!sol) {
        throw new Error('可行区域过小，无法生成初始蜜源。请放宽可选区域或减少禁建区。');
      }
      sources.push({ p: sol, value: score(sol), trial: 0 });
    }

    var initialBest = bestValue;

    /**
     * 邻域搜索：以另一蜜源为参照做差分扰动，然后逐驿站 clamp + 可行性修复。
     * 修复失败时返回 null（本轮视作无改善），而不是让 Infinity 参与比较。
     */
    function neighbour(idx) {
      var ref = idx;
      var guard = 0;
      while (ref === idx && guard++ < 64) ref = Math.floor(rng() * SN);

      var base = sources[idx].p;
      var other = sources[ref].p;
      var cand = clone(base);

      var st = Math.floor(rng() * K) * 2;
      var phi1 = rng() * 2 - 1;
      var phi2 = rng() * 2 - 1;
      var whole = moveMode === 'station' ? true : moveMode === 'coord' ? false : rng() < 0.5;

      function perturb(axis, phi) {
        var guide = guided ? 1.5 * rng() * (bestSolution[axis] - base[axis]) : 0;
        cand[axis] = base[axis] + phi * (base[axis] - other[axis]) + guide;
      }
      if (whole) {
        perturb(st, phi1);
        perturb(st + 1, phi2);
      } else {
        perturb(st + (rng() < 0.5 ? 0 : 1), phi1);
      }
      return constrain(cand);
    }

    function constrain(cand) {
      if (network) return network.snap(cand);
      var b = areas.bounds;
      for (var j = 0; j < dims; j += 2) {
        if (cand[j] < b.minX) cand[j] = b.minX;
        if (cand[j] > b.maxX) cand[j] = b.maxX;
        if (cand[j + 1] < b.minY) cand[j + 1] = b.minY;
        if (cand[j + 1] > b.maxY) cand[j + 1] = b.maxY;
        if (areas.enabled && !isFeasible(cand[j], cand[j + 1], areas)) {
          if (!useRepair) return null;
          var fixed = repair(cand[j], cand[j + 1], areas, rng);
          if (!fixed) return null;
          cand[j] = fixed[0];
          cand[j + 1] = fixed[1];
        }
      }
      return cand;
    }

    function tournament() {
      var winner = sources[Math.floor(rng() * SN)];
      for (var t = 1; t < 3; t++) {
        var candidate = sources[Math.floor(rng() * SN)];
        if (candidate.value < winner.value) winner = candidate;
      }
      return winner.p;
    }

    // 实数编码，三元锦标赛选择，算术交叉，逐坐标变异，保留一个精英。
    function geneticRound() {
      var next = [{ p: bestSolution.slice(), value: bestValue }];
      for (var t = 0; t < 2 * SN; t++) {
        var a = tournament(), b = tournament(), child = a.slice();
        var cross = rng() < 0.9;
        for (var axis = 0; axis < dims; axis++) {
          if (cross) {
            var alpha = rng();
            child[axis] += alpha * (b[axis] - a[axis]);
          }
          if (rng() < 1 / dims) {
            var bounds = areas.bounds;
            var lo = axis % 2 ? bounds.minY : bounds.minX;
            var hi = axis % 2 ? bounds.maxY : bounds.maxX;
            child[axis] = lo + rng() * (hi - lo);
          }
        }
        child = constrain(child) || randomSolution() || a.slice();
        next.push({ p: child, value: score(child) });
      }
      next.sort(function (a, b) { return a.value - b.value; });
      sources = next.slice(0, SN);
    }

    function explore(index) {
      var source = sources[index];
      var candidate = neighbour(index);
      if (!candidate && fixedBudget) candidate = randomSolution() || source.p.slice();
      if (candidate) {
        var value = score(candidate);
        if (isBetter(value, source.value)) {
          sources[index] = { p: candidate, value: value, trial: 0 };
          return;
        }
      }
      source.trial++;
    }

    function restart(index) {
      var fresh = randomSolution();
      if (!fresh) return false;
      sources[index] = { p: fresh, value: score(fresh), trial: 0 };
      return true;
    }

    function beeRound() {
      for (var n = 0; n < SN; n++) {
        // 对比模式中，侦察蜂重启占用下一轮该蜜源的一次雇佣蜂评估。
        if (fixedBudget && sources[n].trial >= limit && restart(n)) continue;
        explore(n);
      }
      var fits = computeFitness(sources.map(function (s) { return s.value; }), mode);
      for (var t = 0; t < SN; t++) explore(roulette(fits, rng));
      if (!fixedBudget) {
        for (var i = 0; i < SN; i++) if (sources[i].trial >= limit) restart(i);
      }
    }

    /**
     * 末端精修：对全局最优做一次步长递减的模式搜索（坐标下降）。
     * ABC 擅长跳出局部最优但末端收敛慢，这一步通常能再降 1%~5%，
     * 且完全确定性，不引入额外随机性。
     */
    function polish(sol, budget) {
      var cur = sol.slice();
      var curVal = score(cur);
      var step = 0.6;
      var tries = 0;
      var b = areas.bounds;
      while (step > 0.004 && tries < budget) {
        var improved = false;
        for (var j = 0; j < dims; j += 2) {
          for (var axis = 0; axis < 2; axis++) {
            for (var dir = -1; dir <= 1; dir += 2) {
              if (tries >= budget) break;
              var cand = cur.slice();
              cand[j + axis] += dir * step;
              if (cand[j] < b.minX) cand[j] = b.minX;
              if (cand[j] > b.maxX) cand[j] = b.maxX;
              if (cand[j + 1] < b.minY) cand[j + 1] = b.minY;
              if (cand[j + 1] > b.maxY) cand[j + 1] = b.maxY;
              if (areas.enabled && !isFeasible(cand[j], cand[j + 1], areas)) {
                var fx = repair(cand[j], cand[j + 1], areas, function () { return 0.5; });
                if (!fx) continue;
                cand[j] = fx[0];
                cand[j + 1] = fx[1];
              }
              var v = score(cand);
              tries++;
              if (v < curVal - 1e-9) { cur = cand; curVal = v; improved = true; }
            }
          }
        }
        if (!improved) step /= 2;
      }
      return { sol: cur, value: curVal, tries: tries };
    }

    var history = [];
    var stopped = false;
    var cycle = 0;

    for (cycle = 1; cycle <= cycles; cycle++) {
      if (algorithm === 'ga') geneticRound();
      else beeRound();
      history.push(bestValue);
      if (typeof hooks.onCycle === 'function') {
        hooks.onCycle({ algorithm: algorithm, cycle: cycle, best: bestValue,
          initialBest: initialBest, history: history.slice() });
      }
      if (typeof hooks.shouldStop === 'function' && hooks.shouldStop()) {
        stopped = true;
        break;
      }
    }

    var polishEvals = 0;
    if (doPolish && !stopped && isFinite(bestValue)) {
      var before = evals;
      polish(bestSolution, 400);
      polishEvals = evals - before;
      if (history.length) history[history.length - 1] = bestValue;
    }

    var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    var stations = [];
    for (var s = 0; s < dims; s += 2) stations.push([bestSolution[s], bestSolution[s + 1]]);

    return complete(bestSolution, {
      algorithm: algorithm,
      sources: guided ? sources.map(function (s) { return { p: s.p.slice() }; }) : undefined,
      stations: stations,
      initialBest: initialBest,
      improvement: isFinite(initialBest) && initialBest > 0 ? (initialBest - bestValue) / initialBest : 0,
      history: history,
      cycles: history.length,
      stopped: stopped,
      evals: evals,
      polishEvals: polishEvals,
      seed: seed,
      seedInput: String(seedInput),
      fitnessMode: mode,
      moveMode: moveMode,
      repaired: useRepair,
      polished: doPolish,
      elapsedMs: t1 - t0
    });
  }

  // 三种迭代算法从同一批初始布局出发，分别消耗 SN + 2 × SN × cycles 次评估。
  function compare(config, hooks) {
    var cfg = Object.assign({}, config, {
      seed: String(config.seed == null || config.seed === '' ? Date.now() : config.seed),
      fixedBudget: true, repair: true, polish: false
    });
    if (cfg.map) checkedDemands(cfg);
    const network=campusNetwork(cfg, normalizeAreas(cfg.constraintsEnabled===false?{}:cfg.areas));
    var methods = [];
    let recommendation = null;
    if (cfg.recommend) {
      const policy=planningPolicy(cfg.planning);
      if (!policy) throw new Error('请先启用多目标规划。');
      const d=checkedDemands(cfg);
      requireCapacity(d, Math.min(8,network?.sites.length??8),policy);
      const options=[];
      let winner;
      for (let k=1; k<=8; k++) {
        if (policy.capacity && k*policy.capacity < d.total) {
          options.push({k, feasible:false, shortage:d.total-k*policy.capacity});
          continue;
        }
        if (network && k>network.sites.length) {
          options.push({k, feasible:false, sites:network.sites.length});
          continue;
        }
        const trial=run({...cfg,stationCount:k,algorithm:'gabc'}, {
          onCycle: info => hooks?.onCycle?.({...info, scanning:k}), shouldStop:hooks?.shouldStop
        },network);
        if (trial.stopped) return {methods:[], stopped:true};
        const {score,average,farthest,cost,imbalance,loads}=trial.metrics;
        const previous=options[k-2];
        options.push({k, feasible:true, score, average, farthest, cost, imbalance, loads,
          saved:previous?.feasible ? previous.average-average : null, stations:trial.stations});
        if (!winner || score<winner.bestScore) winner=trial;
      }
      cfg.stationCount=winner.stations.length;
      recommendation={selected:cfg.stationCount, options};
      methods.push(winner);
    }
    var order = ['gabc', 'abc', 'ga', 'greedy'];
    for (var i = methods.length; i < order.length; i++) {
      var result = run(Object.assign({}, cfg, { algorithm: order[i] }), hooks, network);
      methods.push(result);
      if (result.stopped) break;
    }
    return { methods: methods, seedInput: cfg.seed, recommendation };
  }

  return {
    planningPolicy, evaluateLayout,
    run: run,
    compare: compare,
    computeFitness: computeFitness,
    roulette: roulette,
    pointInPoly: pointInPoly,
    isFeasible: isFeasible,
    normalizeAreas: normalizeAreas,
    prepareDemands: prepareDemands,
    makeObjective: makeObjective,
    mulberry32: mulberry32,
    hashSeed: hashSeed
  };
});
