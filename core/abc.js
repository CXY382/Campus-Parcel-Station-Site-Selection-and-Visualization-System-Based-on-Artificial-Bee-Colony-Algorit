/**
 * CampusBee ABC 内核（纯函数 / 无 DOM 依赖）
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
   *   fitnessMode  'normalized' | 'legacy'
   * hooks:
   *   onCycle({cycle, best, history})  每轮回调，Worker 里用于回传进度
   *   shouldStop()                     返回 true 时提前结束（支持中断）
   */
  function run(config, hooks) {
    hooks = hooks || {};
    var cfg = config || {};
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();

    var seedInput = cfg.seed == null ? Date.now() : cfg.seed;
    var seed = hashSeed(seedInput);
    var rng = mulberry32(seed);

    var areas = normalizeAreas(cfg.areas);
    var demands = prepareDemands(cfg.demands);
    var scale = +cfg.scale > 0 ? +cfg.scale : 50;
    var objective = makeObjective(demands, scale, areas);

    var K = Math.max(1, Math.min(64, Math.floor(+cfg.stationCount || 3)));
    var SN = Math.max(2, Math.floor(+cfg.foodCount || 24));
    var cycles = Math.max(1, Math.floor(+cfg.cycles || 120));
    var limit = Math.max(1, Math.floor(+cfg.limit || 18));
    var mode = cfg.fitnessMode || 'moderate';
    var moveMode = cfg.moveMode || 'mixed';        // 'coord' | 'station' | 'mixed'
    var useRepair = cfg.repair !== false;          // 默认开启可行性修复
    var doPolish = cfg.polish !== false;           // 默认开启末端模式搜索精修
    var dims = K * 2;

    var evals = 0;
    function score(solution) { evals++; return objective(solution); }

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

    /* 初始化蜂群 */
    var sources = [];
    for (var i = 0; i < SN; i++) {
      var sol = randomSolution();
      if (!sol) {
        throw new Error('可行区域过小，无法生成初始蜜源。请放宽可选区域或减少禁建区。');
      }
      sources.push({ p: sol, value: score(sol), trial: 0 });
    }

    var initialBest = Infinity;
    for (i = 0; i < SN; i++) if (sources[i].value < initialBest) initialBest = sources[i].value;

    var bestIndex = 0;
    for (i = 1; i < SN; i++) if (sources[i].value < sources[bestIndex].value) bestIndex = i;
    var bestSolution = clone(sources[bestIndex].p);
    var bestValue = sources[bestIndex].value;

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

      if (whole) {
        // 整个驿站平移（更符合"换位置"的语义）
        cand[st] += phi1 * (cand[st] - other[st]);
        cand[st + 1] += phi2 * (cand[st + 1] - other[st + 1]);
      } else {
        // 单坐标扰动（标准 ABC 行为）
        var axis = rng() < 0.5 ? 0 : 1;
        cand[st + axis] += phi1 * (cand[st + axis] - other[st + axis]);
      }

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
      /* 雇佣蜂 */
      for (i = 0; i < SN; i++) {
        var candE = neighbour(i);
        if (!candE) { sources[i].trial++; continue; }
        var valE = score(candE);
        if (isBetter(valE, sources[i].value)) {
          sources[i].p = candE;
          sources[i].value = valE;
          sources[i].trial = 0;
        } else {
          sources[i].trial++;
        }
      }

      /* 观察蜂：按适应度轮盘赌跟随 */
      var values = new Array(SN);
      for (i = 0; i < SN; i++) values[i] = sources[i].value;
      var fits = computeFitness(values, mode);

      for (i = 0; i < SN; i++) {
        var pick = roulette(fits, rng);
        var candO = neighbour(pick);
        if (!candO) { sources[pick].trial++; continue; }
        var valO = score(candO);
        if (isBetter(valO, sources[pick].value)) {
          sources[pick].p = candO;
          sources[pick].value = valO;
          sources[pick].trial = 0;
        } else {
          sources[pick].trial++;
        }
      }

      /* 侦察蜂：长期停滞的蜜源重新随机初始化 */
      for (i = 0; i < SN; i++) {
        if (sources[i].trial >= limit) {
          var fresh = randomSolution();
          if (!fresh) continue;
          sources[i].p = fresh;
          sources[i].value = score(fresh);
          sources[i].trial = 0;
        }
      }

      /* 记录本代全局最优 */
      for (i = 0; i < SN; i++) {
        if (sources[i].value < bestValue) {
          bestValue = sources[i].value;
          bestSolution = clone(sources[i].p);
        }
      }
      history.push(bestValue);

      if (typeof hooks.onCycle === 'function') {
        hooks.onCycle({ cycle: cycle, best: bestValue, history: history.slice() });
      }
      if (typeof hooks.shouldStop === 'function' && hooks.shouldStop()) {
        stopped = true;
        break;
      }
    }

    var polishEvals = 0;
    if (doPolish && !stopped && isFinite(bestValue)) {
      var before = evals;
      var pol = polish(bestSolution, 400);
      polishEvals = evals - before;
      if (pol.value < bestValue) {
        bestValue = pol.value;
        bestSolution = pol.sol;
        if (history.length) history[history.length - 1] = bestValue;
      }
    }

    var t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    var stations = [];
    for (var s = 0; s < dims; s += 2) stations.push([bestSolution[s], bestSolution[s + 1]]);

    return {
      stations: stations,
      bestDistance: bestValue,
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
    };
  }

  return {
    run: run,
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
