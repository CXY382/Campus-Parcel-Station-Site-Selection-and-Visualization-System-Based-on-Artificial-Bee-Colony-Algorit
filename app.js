(()=>{
'use strict';
const $=s=>document.querySelector(s), canvas=$('#mapCanvas'),ctx=canvas.getContext('2d');
const DEFAULT_DEMAND=[
  {name:'北区宿舍',x:-6.8,y:6.1,parcels:128},{name:'东区宿舍',x:6.7,y:4.2,parcels:112},
  {name:'南区宿舍',x:5.7,y:-6.1,parcels:146},{name:'西区宿舍',x:-6.1,y:-4.8,parcels:96},
  {name:'教学楼',x:-1.3,y:1.9,parcels:83},{name:'图书馆',x:-3.7,y:-1.1,parcels:54},
  {name:'食堂',x:2.6,y:-2.2,parcels:102},{name:'体育馆',x:2.2,y:6.5,parcels:48}
];
const DEFAULT_AREAS={allowed:[[-9,-9],[9,-9],[9,9],[-9,9]],forbidden:[
  {name:'教学楼群',polygon:[[-2.7,.5],[.1,.5],[.1,3.2],[-2.7,3.2]]},
  {name:'湖区',polygon:[[1.2,-1],[4.3,-1],[4.3,1.6],[1.2,1.6]]}
]};
const yaohu=CampusBeeYaohu;
function imageBounds(image) {
  if(!image)return [[-10,-10],[10,-10],[10,10],[-10,10]];
  const unit=Math.max(image.naturalWidth,image.naturalHeight)/10;
  const x=image.naturalWidth/unit, y=image.naturalHeight/unit;
  return [[-x,-y],[x,-y],[x,y],[-x,y]];
}
const mapDefaults=kind=>kind==='yaohu'
  ? {demands:yaohu.demands, areas:{allowed:yaohu.allowed,forbidden:[]}, k:4, scale:yaohu.scale, distance:'walk'}
  : {demands:kind==='image'?[]:DEFAULT_DEMAND,areas:kind==='image'?{allowed:imageBounds(photo),forbidden:[]}:DEFAULT_AREAS,k:3,scale:50,distance:'line'};
let kind='yaohu', photo=null, zoom=1, center=[0,0], pins=[], measuring=false, selected=-1, gesture=null;
let demands=structuredClone(yaohu.demands), areas=structuredClone(mapDefaults(kind).areas);
const drafts=new Map();
const defaultTip='点击橙色需求点查看件量和路线，拖动可改位置。触屏请先点选再拖动。放大后拖动空白处平移。';
function mapSettings() {
  return {kind,distance:$('#distanceMode').value,version:kind==='yaohu'?yaohu.version:null};
}
function mapLabel(m) {
  return m?.kind==='yaohu' ? yaohu.title : m?.kind==='image'?'本地底图':'课程示例';
}
function metricName(m) {return m?.distance==='walk'?'沿路步行距离':'直线距离'}
function updateAtlas() {
  $('#mapKind').value=kind;
  $('#mapKind option[value="image"]').disabled=!photo && kind!=='image';
  $('#mapTitle').textContent=mapLabel(mapSettings());
  $('#distanceMode').disabled=kind!=='yaohu';
  $('#poiToggle').hidden=$('#osmCredit').hidden=kind!=='yaohu';
  $('#distanceNote').textContent=kind==='yaohu'
    ? ($('#distanceMode').value==='walk' ? '步行估算包括需求点到最近路网节点的直线接入段和沿路最短路。' : '按需求点与驿站之间的直线距离计算。')+
      '驿站候选限于校内道路节点。禁建区只限制建站，不封路。件量为模拟值。'
    : kind==='image' ? (photo?'图片仅留在当前页面，可选两点校准后放置需求点。':'请重新导入原底图以恢复图像。')+'本地图片没有路网，使用直线距离。'
    : '课程示例使用平面直线距离。要复算课程实验，请同时切换至课程模式。';
}
function home() {zoom=1;center=[0,0];drawMap()}
function endRuler() {
  pins=[];measuring=false;
  $('#ruler').hidden=true;
  $('#calibrate').setAttribute('aria-pressed','false');
}
function useMap(next,fresh=false) {
  if (!fresh && next===kind) return;
  if(!fresh) drafts.set(kind,{demands,areas,k:+$('#stationCount').value,scale,
    distance:$('#distanceMode').value,enabled:$('#useConstraints').checked});
  if(fresh)drafts.delete(next);
  const draft=structuredClone((!fresh && drafts.get(next)) || mapDefaults(next));
  kind=next;
  demands=draft.demands;areas=draft.areas;
  $('#useConstraints').checked=draft.enabled!==false;
  $('#distanceMode').value=draft.distance;
  $('#scale').value=draft.scale;
  $('#stationCount').value=draft.k;
  resetDrawing();syncConfig();updateAtlas();
  clearRun('已载入'+mapLabel(mapSettings())+'，请运行选址');
  syncAreasUI();renderTable();home();
}
let adding = false, drawingArea = false, areaPoints = [], areaPointer = null, scale = 50;
let sources = [], best = null, results = [], lastRun = null, runningJob = null;
let mapMode = 'all', curves = {};
const METHODS = {
  gabc:   { name: 'GABC',        prefix: 'S', color: '#7145bd', dash: [] },
  abc:    { name: 'ABC',         prefix: 'A', color: '#11795e', dash: [9, 4] },
  ga:     { name: 'GA 遗传算法', prefix: 'G', color: '#2875bb', dash: [2, 4] },
  greedy: { name: '贪心增站',    prefix: 'H', color: '#d94f46' }
};
function esc(s){return String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')}
function parseAreas(){let parsed;try{parsed=JSON.parse($('#constraintJson').value)}catch(e){throw new Error('区域 JSON 格式错误：'+e.message)}if(!parsed||!Array.isArray(parsed.allowed)||parsed.allowed.length<3)throw new Error('可选区域必须是至少包含 3 个顶点的多边形');if(!Array.isArray(parsed.forbidden))throw new Error('forbidden 必须是数组');const check=poly=>Array.isArray(poly)&&poly.length>=3&&poly.every(p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(+n)&&+n>=-10&&+n<=10));if(!check(parsed.allowed)||!parsed.forbidden.every(z=>z&&check(z.polygon)))throw new Error('多边形顶点需为 [x,y]，坐标范围 −10 至 10');parsed.allowed=parsed.allowed.map(p=>p.map(Number));parsed.forbidden.forEach(z=>z.polygon=z.polygon.map(p=>p.map(Number)));return parsed}
function renderForbiddenList(){$('#forbiddenList').innerHTML=areas.forbidden.map((z,i)=>`<div class="area-row" data-area="${i}"><span class="area-swatch"></span><input data-area-name="${i}" aria-label="禁建区名称" value="${esc(z.name||`禁建区 ${i+1}`)}"><small>${z.polygon.length} 个顶点</small><button class="remove-row" data-area-remove="${i}" aria-label="删除禁建区">×</button></div>`).join('')||'<div class="area-empty">还没有自定义禁建区</div>'}
function syncAreasUI(){areas.forbidden.forEach((z,i)=>{if(!z.name)z.name=`禁建区 ${i+1}`});$('#constraintJson').value=JSON.stringify(areas,null,2);renderForbiddenList();drawMap()}
function stationPoints(solution){return Array.from({length:solution.length/2},(_,i)=>[solution[i*2],solution[i*2+1]])}
function renderTable(){const body=$('#demandBody');body.innerHTML=demands.map((d,i)=>`<tr data-i="${i}"><td><input data-k="name" aria-label="需求点名称" value="${esc(d.name)}"></td><td><input data-k="x" type="number" min="-10" max="10" step="any" value="${d.x}"></td><td><input data-k="y" type="number" min="-10" max="10" step="any" value="${d.y}"></td><td><input data-k="parcels" type="number" min="1" step="1" value="${d.parcels}"></td><td><button class="remove-row" data-remove="${i}" title="删除需求点">×</button></td></tr>`).join('');$('#demandCount').textContent=`${demands.length} 个需求点 · ${demands.reduce((a,d)=>a+d.parcels,0).toLocaleString()} 件/日`;refreshPolicy();drawMap()}
function syncConfig(){scale=+$('#scale').value||0;$('#foodCountOut').value=$('#foodCount').value;$('#stationCountOut').value=$('#stationCount').value;$('#cyclesOut').value=$('#cycles').value;$('#limitOut').value=$('#limit').value;$('#scaleOut').value=scale+' m'}

let planningEnabled=true;
const weightKeys=['average','farthest','balance','cost'];
const defaultPolicy={weights:{average:50,farthest:20,balance:10,cost:20},capacity:300,unitCost:20};

function readPolicy() {
  if (!planningEnabled) return null;
  const weights=Object.fromEntries(weightKeys.map(key=>[key,+$('#'+key).value]));
  const plan={weights,capacity:$('#capacity').valueAsNumber,unitCost:$('#unitCost').valueAsNumber};
  CampusBeeABC.planningPolicy(plan);
  return plan;
}

function refreshPolicy() {
  $('#planningMode').setAttribute('aria-pressed',String(planningEnabled));
  $('#courseMode').setAttribute('aria-pressed',String(!planningEnabled));
  $('#policyOptions').hidden=!planningEnabled;
  $('#policyHint').textContent=planningEnabled
    ? '滑块设置相对权重，右侧显示折算后的占比。'
    : '只优化到最近站的加权平均距离，沿用课程实验的计分方式，不限制容量。';
  $('#rankingRule').textContent=planningEnabled?'综合评分越低越好':'加权平均距离越短越好';
  $('#curveMetric').textContent=planningEnabled?'每轮历史最低综合评分':'每轮历史最短加权平均距离（m）';
  $('#convergence').setAttribute('aria-label','横轴为迭代轮次，纵轴为'+$('#curveMetric').textContent);
  $('#cyclePicker').setAttribute('aria-label',planningEnabled?'查看各轮最低综合评分':'查看各轮最短加权平均距离');
  if (!planningEnabled) return;
  const sum=weightKeys.reduce((v,key)=>v+Number($('#'+key).value),0);
  for(const key of weightKeys) $('#'+key+'Out').value=sum ? Number((+$('#'+key).value*100/sum).toFixed(1))+'%' : '—';
  const hint=$('#capacityHint');
  try {
    const {capacity}=readPolicy();
    if (capacity && demands.some(d=>!Number.isSafeInteger(d.parcels) || d.parcels<1))
      throw new Error('设置容量后，请在需求表中填写正整数件量。');
    const demand=demands.reduce((s,d)=>s+d.parcels,0);
    const k=+$('#stationCount').value;
    const minimum=capacity?Math.ceil(demand/capacity):1;
    hint.classList.toggle('warn',k<minimum);
    hint.textContent=`日需求 ${demand.toLocaleString()} 件 · `+(capacity
      ? `${k} 站可处理 ${(k*capacity).toLocaleString()} 件 · 至少需要 ${minimum} 站`+
        (minimum>8?'，请提高容量':k<minimum?'，请调整站数或使用推荐':'')
      : '不限容量，按最近站分配');
  } catch(err) {
    hint.textContent=err.message;
    hint.classList.add('warn');
  }
}

function setPolicy(plan) {
  planningEnabled=!!plan;
  const opts=plan||defaultPolicy;
  for (const key of weightKeys) $('#'+key).value=opts.weights[key];
  $('#capacity').value=opts.capacity;
  $('#unitCost').value=opts.unitCost;
  refreshPolicy();
}

for (const id of [...weightKeys,'capacity','unitCost']) {
  $('#'+id).addEventListener('input',invalidateResults);
}
for (const mode of ['planning','course']) {
  $('#'+mode+'Mode').addEventListener('click',()=>{
    if (planningEnabled===(mode==='planning')) return;
    planningEnabled=!planningEnabled;
    refreshPolicy();
    invalidateResults();
    drawChart();
  });
}

function recommendationHtml(run) {
  const rec=run.recommendation;
  if (!rec) return '';
  const rows=rec.options.map(item=>{
    if (!item.feasible && Number.isInteger(item.sites)) return `<tr class="short"><td>${item.k} 站</td><td colspan="6">仅有 ${item.sites} 个可用路网节点</td></tr>`;
    if (!item.feasible) return `<tr class="short"><td>${item.k} 站</td><td colspan="6">容量不足，缺 ${item.shortage} 件/日</td></tr>`;
    const active=item.k===rec.selected;
    return `<tr class="${active?'selected':''}"><td>${item.k} 站${active?' · 推荐':''}</td>
      <td>${item.average.toFixed(2)}</td><td>${item.farthest.toFixed(2)}</td><td>${(100*item.imbalance).toFixed(1)}%</td>
      <td>${item.cost.toFixed(2)}</td><td>${item.saved==null?'—':item.saved.toFixed(2)}</td><td>${item.score.toFixed(3)}</td></tr>`;
  }).join('');
  const winner=rec.options[rec.selected-1];
  return `<h3>建议建 ${rec.selected} 站 · GABC 综合评分 ${winner.score.toFixed(3)}</h3>
    <p>已按推荐站数运行四种方案。平均距离 ${winner.average.toFixed(2)} 米，预计建设费 ${winner.cost.toFixed(2)} 万元。增站收益指比少建一站节省的平均距离。</p>
    <div class="plan-scroll"><table><thead><tr><th>站数</th><th>平均距离 (m)</th><th>最远距离 (m)</th><th>负载不均度</th><th>建设费 (万元)</th><th>增站收益 (m)</th><th>综合分 ↓</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function renderLoads(row) {
  const plan=lastRun.planning, {loads,routes}=row.metrics;
  const total=loads.reduce((a,b)=>a+b,0), cap=plan?.capacity;
  const m=METHODS[row.algorithm];
  const bars=loads.map((load,i)=>{
    const ratio=load/(cap||total);
    return `<div class="${cap&&ratio===1?'full-load':''}"><b>${m.prefix}${i+1}</b>
      <span>${load}${cap?' / '+cap:''} 件 · ${(100*ratio).toFixed(1)}%</span>
      <progress value="${ratio}" max="1" aria-label="${m.prefix}${i+1} 负载"></progress></div>`;
  }).join('');
  const links=routes.slice().sort((a,b)=>a.demand-b.demand).map(link=>
    `<tr><td>${esc(demands[link.demand].name)}</td><td>${m.prefix}${link.station+1}</td>
      <td>${link.parcels}</td><td>${link.distance.toFixed(2)} m</td></tr>`).join('');
  $('#loadPanel').hidden=false;
  $('#loadPanel').innerHTML=`<div class="load-title"><h3>${m.name} · 站点负载</h3>
    <span>合计 ${total.toLocaleString()} 件/日 · ${cap?'按单站容量显示利用率':'按总件量显示占比'}</span></div>
    <div class="loads">${bars}</div>
    <details><summary>查看各地点的分配件量和距离</summary><div class="plan-scroll">
    <table><thead><tr><th>需求点</th><th>驿站</th><th>件/日</th><th>${metricName(lastRun.map)}</th></tr></thead><tbody>${links}</tbody></table></div></details>`;
}

function clearRun(message) {
  if (runningJob) runningJob.cancel();
  runningJob = null;
  lastRun = best = null;
  $('#loadPanel').hidden=$('#recommendation').hidden=true;
  $('#recommendBtn').disabled=false;
  sources = [];
  results = [];
  curves = {};
  mapMode = 'all';
  $('#runBtn').disabled = false;
  $('#btnStop').hidden = true;
  $('#curveInspector').hidden = $('#comparisonNote').hidden = $('#mapSwitch').hidden = true;
  $('#comparison').innerHTML = `<div class="empty-state">${esc(message)}</div>`;
  for (const id of ['bestDistance','improvement','bestPosition','evaluations']) $('#'+id).textContent = '—';
  $('#mapSummary').textContent = '等待运行';
  $('#runStatus').textContent = message;
  drawMap();
  drawChart();
}

function invalidateResults() {
  refreshPolicy();
  selected=-1;$('#siteInfo').hidden=true;
  if (lastRun || runningJob) clearRun('设置已更改，请重新运行四种方案');
}

function settings() {
  if(!(scale>=.01 && scale<=10000)) throw new Error('请设置有效的比例尺，每单位 0.01 至 10000 米。');
  return {
    map:mapSettings(),
    stationCount: +$('#stationCount').value, foodCount: +$('#foodCount').value,
    cycles: +$('#cycles').value, limit: +$('#limit').value, scale,
    seed: $('#seed').value.trim(), planning:readPolicy()
  };
}

function validResults(rows, config) {
  return Array.isArray(rows) && rows.length === 4 && Object.keys(METHODS).every((key, i) => {
    const r = rows[i];
    return r?.algorithm === key && Number.isFinite(r.value) && Number.isInteger(r.evals)
      && Array.isArray(r.p) && r.p.length === config.stationCount * 2 && r.p.every(Number.isFinite)
      && Array.isArray(r.history) && r.history.every(Number.isFinite)
      && (key === 'greedy' ? !r.history.length :
        r.history.length === config.cycles + 1 && r.history[config.cycles] === r.value);
  });
}

async function runComparison(recommend=false) {
  if (runningJob) return;
  const currentAreas = parseAreas();
  if (demands.length < 2) throw new Error('至少需要两个需求点');
  if (demands.some(d => !d.name.trim() || !Number.isFinite(d.x) || !Number.isFinite(d.y)
    || Math.abs(d.x) > 10 || Math.abs(d.y) > 10 || !Number.isFinite(d.parcels) || d.parcels <= 0)) {
    throw new Error('请检查需求点名称、坐标和大于 0 的快递量。');
  }
  syncConfig();
  areas = currentAreas;
  const config = settings();
  clearRun(recommend?'正在比较 1 至 8 站…':'正在计算四种布局…');
  syncAreasUI();
  const constraintsEnabled = $('#useConstraints').checked;
  const job = CampusBeeABCClient.start({
    ...config, recommend, compare: true, demands: structuredClone(demands),
    areas: constraintsEnabled ? structuredClone(areas) : {}
  }, {
    onProgress(info) {
      if (runningJob !== job) return;
      if (info.scanning) {
        $('#runStatus').textContent=`正在比较 ${info.scanning} 站 · 第 ${info.cycle} 轮`;
        return;
      }
      curves[info.algorithm] = [info.initialBest, ...info.history];
      $('#runStatus').textContent = `${METHODS[info.algorithm].name} · 第 ${info.cycle} / ${config.cycles} 轮 · ${info.best.toFixed(2)} ${config.planning?"分":"m"}`;
      drawChart();
    }
  });
  runningJob = job;
  $('#recommendBtn').disabled = $('#runBtn').disabled = true;
  $('#btnStop').hidden = location.protocol === 'file:' || typeof Worker === 'undefined';
  try {
    const { methods, seedInput, recommendation } = await job.promise;
    if (runningJob !== job) return;
    if (recommendation) {
      config.stationCount=recommendation.selected;
      $('#stationCount').value=config.stationCount;
      syncConfig();
      refreshPolicy();
    }
    const rows = methods.map(r => ({
      algorithm: r.algorithm, name: METHODS[r.algorithm].name,
      p: r.stations.flat(), value: r.bestScore, metrics:r.metrics, evals: r.evals,
      history: r.history.length ? [r.initialBest, ...r.history] : []
    }));
    if (!validResults(rows, config)) throw new Error('方案不完整或驿站数量不符，请重新运行。');
    const main = methods[0];
    const run = {
      ...config, recommendation, seed: main.seed, seedInput, primary: 'gabc', constraintsEnabled,
      areas: structuredClone(areas), demands: structuredClone(demands), results: rows,
      stations: main.stations, initialBest: main.initialBest, improvement: main.improvement,
      evals: main.evals, history: rows[0].history.map((value, cycle) => ({cycle, value})),
      fitnessMode: main.fitnessMode, moveMode: main.moveMode, guidanceMax: 1.5,
      gaCrossover: 0.9, gaMutation: 1 / (2 * config.stationCount)
    };
    renderResults(run, main.sources);
  } catch (err) {
    if (runningJob !== job) return;
    clearRun(err.message || '计算未完成，请检查设置后重试');
    toast(err.message || '选址计算失败');
  } finally {
    if (runningJob === job) {
      runningJob = null;
      $('#btnStop').hidden = true;
      $('#recommendBtn').disabled = $('#runBtn').disabled = false;
    }
  }
}

function formatStations(r, separator = ' · ') {
  const prefix = METHODS[r.algorithm].prefix;
  return stationPoints(r.p).map(([x,y],i) => `${prefix}${i+1} (${x.toFixed(2)}, ${y.toFixed(2)})`).join(separator);
}

function distanceDelta(r) {
  const diff = Math.round(r.value*100) - Math.round(best.value*100);
  if (r === best) return '主方案';
  if (!diff) return '与 GABC 持平';
  if (lastRun.planning) return `比 GABC ${diff>0?'高':'低'} ${(Math.abs(diff)/100).toFixed(2)} 分`;
  return `比 GABC ${diff > 0 ? '长' : '短'} ${(Math.abs(diff)/100).toFixed(2)} m`;
}

function renderResults(run, points) {
  lastRun = run;
  results = run.results;
  best = results[0];
  $('#recommendation').hidden=!run.recommendation;
  $('#recommendation').innerHTML=recommendationHtml(run);
  sources = points || [];
  curves = Object.fromEntries(results.filter(r => r.history.length).map(r => [r.algorithm, r.history]));
  const shortest = Math.min(...results.map(r => Math.round(r.value*100)));
  const winners = results.filter(r => Math.round(r.value*100) === shortest);
  $('#comparison').innerHTML = results.map(r => {
    const key = r.algorithm, m = METHODS[key];
    const badge = winners.includes(r) ? `<span class="winner">${(winners.length>1?'并列':'本次')+(run.planning?'最低分':'最短')}</span>` : '';
    return `<article class="compare-card ${r === best ? 'featured' : ''}" style="--accent:${m.color}">
      <div class="compare-name"><i class="method-mark ${key}"></i>${m.name}${badge}</div>
      <div class="compare-value">${r.value.toFixed(2)} <small>${run.planning?'分':'m'}</small></div>
      <div class="compare-metrics">平均 ${r.metrics.average.toFixed(2)} m<br>最远 ${r.metrics.farthest.toFixed(2)} m<br>负载不均度 ${(100*r.metrics.imbalance).toFixed(1)}%${run.planning?'<br>建设费 '+r.metrics.cost.toFixed(2)+' 万元':''}</div>
      <div class="compare-delta">${distanceDelta(r)}</div>
      <div class="compare-meta">${run.stationCount} 站 · ${r.evals.toLocaleString()} 次评估</div>
      <div class="compare-coord">${formatStations(r,'<br>')}</div>
    </article>`;
  }).join('');
  $('#comparisonNote').hidden = false;
  $('#comparisonNote').textContent = `本次种子 ${run.seedInput} · 按${run.planning?'综合评分':'平均距离'}保留两位小数比较 · ${run.planning?.capacity?'满站后可按件分流，地图显示实际分配':'各地点由最近驿站服务'}。`;
  $('#bestDistance').textContent = best.metrics.average.toFixed(2) + ' m';
  $('#improvement').textContent = (run.improvement*100).toFixed(2) + '%';
  $('#bestPosition').textContent = `${run.stationCount} 站 · ${formatStations(best)}`;
  $('#evaluations').textContent = best.evals.toLocaleString();
  $('#runStatus').textContent = `已完成四种方案 · ${run.cycles} 轮搜索`;
  $('#mapSwitch').hidden = false;
  $('#mapSwitch').innerHTML = '<button data-map="all">全部方案</button>' + results.map(r => {
    const key = r.algorithm, m = METHODS[key];
    return `<button data-map="${key}" style="--accent:${m.color}"><i class="method-mark ${key}"></i>${m.name} · ${m.prefix}</button>`;
  }).join('');
  showMap(run.map?.kind==='yaohu'?'gabc':'all');
  $('#curveInspector').hidden = false;
  $('#cyclePicker').max = run.cycles;
  $('#cyclePicker').value = run.cycles;
  drawChart();
}

function showMap(mode) {
  mapMode = mode;
  for (const button of $('#mapSwitch').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.map === mode));
  }
  const row = results.find(r => r.algorithm === mode) || best;
  $('#mapSummary').textContent = `${METHODS[row.algorithm].name} · ${row.p.length/2} 站 · 平均 ${row.metrics.average.toFixed(2)} m${mode === 'all' ? ' · 显示 GABC 路线' : ''}`;
  renderLoads(row);
  drawMap();
}

$('#mapSwitch').addEventListener('click', e => {
  const btn = e.target.closest('[data-map]');
  if (btn && best) showMap(btn.dataset.map);
});

function drawMap() {
  const r=canvas.getBoundingClientRect(),d=devicePixelRatio||1;
  if(!r.width||!r.height)return;
  canvas.width=Math.round(r.width*d);canvas.height=Math.round(r.height*d);
  canvas.classList.toggle('edit-map',measuring||adding||drawingArea||zoom>1||selected>=0);
  const w=canvas.width,h=canvas.height,view=CampusMap.frame(w,h,kind,zoom,center),pt=view.point;
  CampusMap.draw(ctx,w,h,d,view,kind,photo,$('#showNames').checked,demands);
  {const active=$('#useConstraints').checked,poly=(points,color,stroke)=>{ctx.beginPath();points.forEach((p,i)=>{const q=pt(p);i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1])});ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.strokeStyle=stroke;ctx.lineWidth=1.5*d;ctx.stroke()};poly(areas.allowed,kind==='yaohu'?'#00000000':active?'#67aa781e':'#67aa780c',active?'#62a875':'#a8baa9');for(const z of areas.forbidden)poly(z.polygon,active?'#d875642e':'#d8756412',active?'#d87564':'#b9aaa6')}
  if(drawingArea&&areaPoints.length){const draft=[...areaPoints,...(areaPointer?[areaPointer]:[])];ctx.beginPath();draft.forEach((p,i)=>{const q=pt(p);i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1])});ctx.strokeStyle='#d87564';ctx.lineWidth=2*d;ctx.setLineDash([5*d,4*d]);ctx.stroke();ctx.setLineDash([]);for(const p of areaPoints){const q=pt(p);ctx.beginPath();ctx.arc(q[0],q[1],4*d,0,Math.PI*2);ctx.fillStyle='#d87564';ctx.fill()}}
  const shown = results.find(r => r.algorithm === mapMode) || best;
  inspectPoint(shown);
  if(shown && demands.length && !gesture?.preview){
    ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
    const stations=stationPoints(shown.p);
    for(const route of shown.metrics.routes) {
      if(selected>=0 && route.demand!==selected)continue;
      const dem=demands[route.demand];
      const path=route.path || [stations[route.station]];
      const color=METHODS[shown.algorithm].color;
      ctx.beginPath();ctx.moveTo(...pt([dem.x,dem.y]));ctx.lineTo(...pt(path[0]));
      ctx.lineWidth=2*d;ctx.strokeStyle=color;ctx.setLineDash([4*d,4*d]);ctx.stroke();
      if(path.length>1){
        ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(...pt(path[0]));
        for(const p of path.slice(1))ctx.lineTo(...pt(p));
        ctx.lineWidth=5*d;ctx.strokeStyle='#ffffffdf';ctx.stroke();
        ctx.lineWidth=(selected>=0?3.5:2.5)*d;ctx.strokeStyle=color;ctx.stroke();
      }
    }
    ctx.restore();
  }
  if (mapMode === 'all' || mapMode === 'gabc') {
  for(const s of sources)for(const station of stationPoints(s.p)){const [x,y]=pt(station);ctx.beginPath();ctx.arc(x,y,2.2*d,0,Math.PI*2);ctx.fillStyle='#edb83466';ctx.fill()}
  }
  // 保持站点坐标不变，重叠时用不同半径的外圈与错开的编号区分。
  const marks = [];
  for (const result of results) {
    const key = result.algorithm, method = METHODS[key];
    if (mapMode !== 'all' && mapMode !== key) continue;
    stationPoints(result.p).forEach((station,i) => {
      const [x,y] = pt(station);
      const nearby = marks.filter(p => Math.hypot(p.x-x,p.y-y) < 8*d);
      const radius = nearby.length ? Math.max(...nearby.map(p => p.radius)) + 4*d : (key === 'gabc' ? 7 : 8)*d;
      marks.push({x,y,radius,key,color:method.color,label:method.prefix+(i+1)});
    });
  }
  const labels = [], small=w/d<530;
  const dots=demands.map((dem,i)=>pt(gesture?.preview && gesture.hit===i?gesture.preview:[dem.x,dem.y]));
  const order=demands.map((_,i)=>i).sort((a,b)=>Number(b===selected)-Number(a===selected));
  for (const index of order) {
    const dem=demands[index], [x,y]=dots[index], rad=(small?5:Math.min(11,4+Math.sqrt(Math.max(0,dem.parcels))*.4))*d;
    if(x<-rad||x>w+rad||y<-rad||y>h+rad)continue;
    ctx.beginPath();ctx.arc(x,y,rad,0,Math.PI*2);
    ctx.fillStyle='#eb823c';ctx.fill();ctx.lineWidth=2*d;ctx.strokeStyle='#fff';ctx.stroke();
    if(selected===index) {
      ctx.beginPath();ctx.arc(x,y,rad+3*d,0,Math.PI*2);ctx.strokeStyle='#be5518';ctx.stroke();
    }
    if(small && zoom===1 && index!==selected)continue;
    ctx.font=`600 ${(small?11:12)*d}px "Microsoft YaHei",sans-serif`;
    ctx.textAlign='left';ctx.textBaseline='middle';ctx.lineJoin='round';
    const name=`${dem.name} · ${dem.parcels}`, width=ctx.measureText(name).width, gap=rad+6*d;
    for(const [left,cy] of [[x+gap,y],[x-gap-width,y],[x-width/2,y-gap-5*d],[x-width/2,y+gap+5*d]]) {
      if(left<3*d || left+width>w-3*d || cy<9*d||cy>h-9*d)continue;
      if(labels.some(([l,t,r,b])=>left+width+3*d>l && left-3*d<r && cy+10*d>t && cy-10*d<b))continue;
      if(marks.some(p=>p.x>left-p.radius-3*d && p.x<left+width+p.radius+3*d && Math.abs(p.y-cy)<p.radius+8*d))continue;
      if(dots.some(([u,v])=>u>left-10*d&&u<left+width+10*d&&Math.abs(v-cy)<12*d))continue;
      ctx.strokeStyle='#ffffffed';ctx.lineWidth=4*d;ctx.strokeText(name,left,cy);
      ctx.fillStyle='#28483b';ctx.fillText(name,left,cy);
      labels.push([left,cy-7*d,left+width,cy+7*d]);break;
    }
  }
  for (const {x,y,radius,key,color} of marks.slice().reverse()) {
    ctx.beginPath();
    ctx.arc(x,y,radius,0,Math.PI*2);
    if (key === 'gabc' || key === 'abc' && radius <= 8*d) {
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
    } else {
      ctx.strokeStyle = color;
    }
    ctx.lineWidth = 2.5*d;
    ctx.stroke();
  }
  ctx.font = `bold ${11*d}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const {x,y,radius,color,label} of marks) {
    const outer = marks.reduce((largest,other) => {
      const dist = Math.hypot(other.x-x,other.y-y);
      return dist < 8*d ? Math.max(largest,other.radius+dist) : largest;
    },radius);
    const gap = outer+9*d, half = ctx.measureText(label).width/2+2*d;
    const options = [[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[1,1],[-1,1],[1,-1]];
    for (const [dx,dy] of options) {
      const u = x+dx*(gap+half/2), v = y+dy*gap;
      if (u < half || u+half > w || v < 7*d || v+7*d > h) continue;
      if (labels.some(([l,t,r,b]) => u+half>l && u-half<r && v+7*d>t && v-7*d<b)) continue;
      if (dots.some(([a,b]) => Math.abs(a-u)<half+7*d && Math.abs(b-v)<14*d)) continue;
      if (marks.some(p => Math.hypot(u-p.x,v-p.y) < p.radius+6*d)) continue;
      ctx.strokeStyle = '#fffffff2';
      ctx.lineWidth = 3*d;
      ctx.strokeText(label,u,v);
      ctx.fillStyle = color;
      ctx.fillText(label,u,v);
      labels.push([u-half,v-7*d,u+half,v+7*d]);
      break;
    }
  }
  ctx.textBaseline = 'alphabetic';
  CampusMap.finish(ctx,w,h,d,view,scale>0?scale:50,kind,pins);
  $('#mapCoords').textContent=adding?'添加模式：点击地图放置需求点':`地图范围 −10 至 10 · 1 单位 = ${scale} m`;
}

function drawChart() {
  const canvas = $('#convergence'), bounds = canvas.getBoundingClientRect(), d = devicePixelRatio || 1;
  const w = bounds.width, h = bounds.height;
  if (!w || !h) return;
  canvas.width = Math.round(w*d);
  canvas.height = Math.round(h*d);
  const c = canvas.getContext('2d');
  c.scale(d,d);
  const all = Object.values(curves).flat();
  const low = all.length ? Math.min(...all) : 0, high = all.length ? Math.max(...all) : 1;
  const margin = Math.max((high-low)*0.08,0.05);
  const min = Math.max(0,low-margin), max = high+margin, span = max-min;
  const left = 75, right = w-18, top = 12, bottom = h-42;
  const cycles = +$('#cycles').value;
  const X = i => left+(right-left)*i/cycles;
  const Y = v => top+(bottom-top)*(max-v)/span;
  c.font = '12px sans-serif';
  c.fillStyle = '#52695f';
  c.strokeStyle = '#e1e9e3';
  c.textAlign = 'right';
  c.textBaseline = 'middle';
  for (let i=0;i<=4;i++) {
    const value = max-span*i/4, y = Y(value);
    c.beginPath(); c.moveTo(left,y); c.lineTo(right,y); c.stroke();
    c.fillText(value.toFixed(span > 10 ? 1 : 2),left-7,y);
  }
  c.textAlign = 'center';
  const ticks = w > 600 ? 10 : 4;
  for (let i=0;i<=ticks;i++) {
    const cycle = Math.round(cycles*i/ticks), x = X(cycle);
    c.beginPath(); c.moveTo(x,top); c.lineTo(x,bottom); c.stroke();
    c.fillText(String(cycle),x,bottom+13);
  }
  c.fillText('迭代轮数',(left+right)/2,h-8);
  c.save();
  c.translate(10,(top+bottom)/2);
  c.rotate(-Math.PI/2);
  c.fillText(planningEnabled?'综合评分（分）':'平均距离（m）',0,0);
  c.restore();
  if (!all.length) return;
  // 主曲线用宽实线，两个对照分别用虚线和点线，便于识别重合区间。
  for (const [key,series] of Object.entries(curves)) {
    c.strokeStyle = METHODS[key].color;
    c.lineWidth = key === 'gabc' ? 3.5 : 2;
    c.setLineDash(METHODS[key].dash);
    c.beginPath();
    series.forEach((v,i) => i ? c.lineTo(X(i),Y(v)) : c.moveTo(X(i),Y(v)));
    c.stroke();
  }
  if (!lastRun) return;
  const i = +$('#cyclePicker').value, x = X(i);
  c.setLineDash([3,3]);
  c.strokeStyle = '#84948c'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(x,top); c.lineTo(x,bottom); c.stroke();
  const values = Object.entries(curves).map(([key,series]) => {
    c.fillStyle = METHODS[key].color;
    c.beginPath(); c.arc(x,Y(series[i]),3.5,0,Math.PI*2); c.fill();
    return `<span style="color:${METHODS[key].color}">${key.toUpperCase()} ${series[i].toFixed(2)} ${planningEnabled?"分":"m"}</span>`;
  });
  $('#cycleReadout').innerHTML = `<strong>第 ${i} 轮</strong>${values.join('')}`;
}
$('#cyclePicker').addEventListener('input', drawChart);
$('#convergence').addEventListener('pointerdown', event => {
  if (!lastRun) return;
  const r = event.currentTarget.getBoundingClientRect();
  $('#cyclePicker').value = Math.round((event.clientX-r.left-75)/(r.width-93)*lastRun.cycles);
  drawChart();
});

function parseCSV(text){const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim());if(lines.length<2)throw new Error('CSV 至少需要表头和一行数据');const split=line=>{const out=[];let cell='',quoted=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&line[i+1]==='"'&&quoted){cell+='"';i++}else if(c==='"')quoted=!quoted;else if(c===','&&!quoted){out.push(cell.trim());cell=''}else cell+=c}out.push(cell.trim());return out};const head=split(lines[0]).map(x=>x.toLowerCase());const ix={name:head.indexOf('name'),x:head.indexOf('x'),y:head.indexOf('y'),parcels:head.indexOf('parcels')};if(ix.x<0||ix.y<0||ix.parcels<0)throw new Error('CSV 表头需包含 x,y,parcels，可选 name');return lines.slice(1).map((line,i)=>{const row=split(line),d={name:ix.name<0?`需求点${i+1}`:row[ix.name],x:+row[ix.x],y:+row[ix.y],parcels:+row[ix.parcels]};if(!d.name||![d.x,d.y,d.parcels].every(Number.isFinite)||d.x< -10||d.x>10||d.y< -10||d.y>10||d.parcels<=0)throw new Error(`第 ${i+2} 行数据无效`);return d})}
function download(name,data,type='text/plain;charset=utf-8'){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),500)}
function exportJSON() {
  if (!lastRun) return toast('请先运行四种方案');
  download('campusbee-result.json',JSON.stringify({
    mapAttribution:lastRun.map?.kind==='yaohu'?yaohu.credit+' · https://www.openstreetmap.org/copyright':undefined,
    software: 'CampusBee', version: '2.1-dev', generatedAt: new Date().toISOString(), ...lastRun
  },null,2),'application/json');
}

function exportCSV() {
  if (!lastRun) return toast('请先运行四种方案');
  const rows = [['底图','距离方式','方案','角色','驿站编号','x','y','加权平均距离(m)','距离减去GABC距离(m)','函数评估次数','最远距离(m)','负载不均度(%)','建设费(万元)','综合评分','本站件量','单站容量(件/日)']];
  for (const r of results) {
    const m = METHODS[r.algorithm];
    stationPoints(r.p).forEach(([x,y],i) => rows.push([
      mapLabel(lastRun.map), metricName(lastRun.map), m.name, r === best ? '主方案' : '对照', m.prefix+(i+1), x.toFixed(5), y.toFixed(5),
      r.metrics.average.toFixed(4), (r.metrics.average-best.metrics.average).toFixed(4), r.evals,
      r.metrics.farthest.toFixed(4), (100*r.metrics.imbalance).toFixed(3), lastRun.planning?r.metrics.cost:'',
      lastRun.planning?r.value.toFixed(5):'',r.metrics.loads[i],lastRun.planning?.capacity||'不限'
    ]));
  }
  if(lastRun.map?.kind==='yaohu') rows.forEach((row,i)=>row.push(i?yaohu.credit+' · https://www.openstreetmap.org/copyright':'地图数据来源'));
  download('campusbee-comparison.csv','\uFEFF'+rows.map(r=>r.join(',')).join('\r\n'),'text/csv;charset=utf-8');
}

function exportReport() {
  if (!lastRun) return toast('请先运行四种方案');
  const rows = results.map(r => `<tr><td>${METHODS[r.algorithm].name}</td>
    <td>${r.metrics.average.toFixed(2)} m</td><td>${r.metrics.farthest.toFixed(2)} m</td>
    <td>${(r.metrics.imbalance*100).toFixed(1)}%</td><td>${lastRun.planning?r.value.toFixed(2):'—'}</td><td>${distanceDelta(r)}</td>
    <td>${r.evals.toLocaleString()}</td><td>${formatStations(r,'<br>')}</td></tr>`).join('');
  const data = lastRun.demands.map(d => `<tr><td>${esc(d.name)}</td><td>${d.x}</td><td>${d.y}</td><td>${d.parcels}</td></tr>`).join('');
  const policy=lastRun.planning;
  const rule=policy?`平均距离、最远距离、均衡和费用的相对权重为 ${weightKeys.map(k=>policy.weights[k]).join(' / ')}。单站容量 ${policy.capacity?policy.capacity+' 件/日':'不限'}，单站建设费 ${policy.unitCost} 万元，共 ${best.metrics.cost} 万元。`:'课程模式按到最近站的平均距离选址。';
  const links=best.metrics.routes.map(r=>`<tr><td>${esc(lastRun.demands[r.demand].name)}</td><td>S${r.station+1}</td><td>${r.parcels}</td><td>${r.distance.toFixed(2)} m</td></tr>`).join('');
  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <title>CampusBee 选址实验报告</title>
    <style>
      body{font:14px/1.7 Arial,'Microsoft YaHei',sans-serif;max-width:920px;margin:40px auto;padding:0 18px;color:#20312c;overflow-wrap:anywhere}
      h1{color:#167b63}table{border-collapse:collapse;width:100%;margin:16px 0}tr{break-inside:avoid}
      td,th{border:1px solid #dce5dd;padding:8px;text-align:left}th{background:#eff7f2}
      button{padding:9px 15px;background:#167b63;color:white;border:0;border-radius:5px}@media print{button{display:none}}
    </style>
    <h1>校园快递驿站选址优化报告</h1>
    <p>${new Date().toLocaleString()} · 随机种子 ${esc(lastRun.seedInput)}</p>
    <h2>GABC 主方案</h2>
    <p>规划 ${lastRun.stationCount} 个驿站，需求加权平均${metricName(lastRun.map)}为 ${best.metrics.average.toFixed(2)} m，目标值较初始最优布局改善 ${(lastRun.improvement*100).toFixed(2)}%。</p>
    <p>${rule}</p>
    ${recommendationHtml(lastRun)}
    <h2>方案对比</h2>
    <table><thead><tr><th>方案</th><th>加权平均距离</th><th>最远距离</th><th>不均度</th><th>综合分</th><th>与主方案比较</th><th>评估次数</th><th>驿站坐标</th></tr></thead><tbody>${rows}</tbody></table>
    <p>GABC、ABC 与 GA 使用相同初始布局，种群规模 ${lastRun.foodCount}，共 ${lastRun.cycles} 轮。
    侦察蜂阈值 ${lastRun.limit}，引导系数上限 1.5。贪心增站单独统计逐站评估次数。</p>
    <p>区域约束${lastRun.constraintsEnabled ? '已启用' : '未启用'}，每个坐标单位 ${lastRun.scale} 米。
    ${mapLabel(lastRun.map)} · ${metricName(lastRun.map)}。${lastRun.map?.kind==='yaohu'?'地图数据 © OpenStreetMap contributors，https://www.openstreetmap.org/copyright 。按公开路网与模拟件量估算，通行条件需核实。':'未计道路绕行。'}</p>
    <h2>GABC 服务分配</h2>
    <p>${best.metrics.loads.map((v,i)=>'S'+(i+1)+' 站 '+v+' 件').join(' · ')}</p>
    <table><thead><tr><th>地点</th><th>站点</th><th>件/日</th><th>距离</th></tr></thead><tbody>${links}</tbody></table>
    <h2>需求点数据</h2>
    <table><thead><tr><th>需求点</th><th>X</th><th>Y</th><th>日快递量</th></tr></thead><tbody>${data}</tbody></table>
    <button onclick="window.print()">打印 / 另存为 PDF</button></html>`;
  const w = window.open('','_blank');
  if (!w) return toast('浏览器拦截了报告窗口，请允许本站打开新窗口');
  w.document.write(html);
  w.document.close();
}
function toast(s){const t=$('#toast');t.textContent=s;t.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove('show'),2600)}
const API_BASE=(window.CAMPUSBEE_API_BASE||'http://127.0.0.1:8000').replace(/\/$/,'');
let cloudUser=null,cloudProjects=[],authMode='login';
function getToken(){return sessionStorage.getItem('campusbeeToken')}
async function cloudApi(path,options={}){const headers={'Content-Type':'application/json',...(options.headers||{})},token=getToken();if(token)headers.Authorization=`Bearer ${token}`;let response;try{response=await fetch(`${API_BASE}${path}`,{...options,headers})}catch(e){throw new Error(`无法连接账户服务：${API_BASE}`)}let body={};try{body=await response.json()}catch{}if(!response.ok){const err=new Error(body.detail||`请求失败 (${response.status})`);err.status=response.status;throw err}return body}
function setAuthMode(mode){authMode=mode;$('#accountTitle').textContent=mode==='login'?'账户登录':'创建账户';$('#authSubmit').textContent=mode==='login'?'登录':'注册并登录';$('#authModeSwitch').textContent=mode==='login'?'创建新账户':'已有账户，去登录';$('#authPassword').autocomplete=mode==='login'?'current-password':'new-password'}
function showAccountState(){const signed=Boolean(cloudUser);$('#authForm').hidden=signed;$('#cloudSection').hidden=!signed;$('#accountBtn').textContent=signed?`${cloudUser.username} · 云端项目`:'登录 / 云端项目';if(signed)$('#signedInName').textContent=cloudUser.username}
async function restoreCloudSession(){if(!getToken())return;try{cloudUser=await cloudApi('/api/auth/me');showAccountState()}catch(err){if(err.status===401){sessionStorage.removeItem('campusbeeToken');cloudUser=null}showAccountState()}}
async function refreshCloudProjects(){if(!cloudUser)return;const selected=$('#cloudProjectSelect').value;cloudProjects=await cloudApi('/api/projects');const menu=$('#cloudProjectSelect');menu.innerHTML='<option value="">新建云端项目…</option>';for(const project of cloudProjects){const option=document.createElement('option');option.value=project.id;option.textContent=project.name;menu.append(option)}if(cloudProjects.some(p=>p.id===selected))menu.value=selected;else menu.value='';if(menu.value)$('#cloudProjectName').value=cloudProjects.find(p=>p.id===menu.value).name;else $('#cloudProjectName').value='我的校园选址方案'}
function projectSnapshot() {
  return {
    schemaVersion: 5, demands, areas, constraintsEnabled: $('#useConstraints').checked,
    settings: settings(), sources, lastRun
  };
}

function restoreProject(data) {
  if (!Array.isArray(data?.demands) || !Array.isArray(data.areas?.allowed)
      || !Array.isArray(data.areas?.forbidden)) throw new Error('云端项目数据格式不正确');
  clearRun(data.lastRun ? '已载入项目设置，请重新运行四种方案' : '已载入项目，可开始计算');
  resetDrawing();
  demands = structuredClone(data.demands);
  areas = structuredClone(data.areas);
  $('#useConstraints').checked = data.constraintsEnabled !== false;
  const config = data.settings || {};
  const savedMap=data.schemaVersion===5 ? config.map : {kind:'grid',distance:'line'};
  if(!savedMap || !['yaohu','grid','image'].includes(savedMap.kind))throw new Error('未知的项目底图');
  kind=savedMap.kind;
  drafts.clear();photo=null;selected=-1;zoom=1;center=[0,0];
  $('#distanceMode').value=kind==='yaohu'&&savedMap.distance==='walk'?'walk':'line';
  updateAtlas();
  const savedPolicy = data.schemaVersion>=4 ? config.planning : null;
  if (savedPolicy) CampusBeeABC.planningPolicy(savedPolicy);
  setPolicy(savedPolicy);
  for (const id of ['foodCount','stationCount','cycles','limit','scale']) {
    if (Number.isFinite(+config[id])) $('#'+id).value = +config[id];
  }
  if (!Number.isFinite(+config.stationCount)) {
    $('#stationCount').value = data.lastRun?.stationCount || data.best?.p?.length/2 || 3;
  }
  $('#seed').value = String(config.seed ?? '');
  syncConfig();
  syncAreasUI();
  renderTable();
  drawChart();
  const run = data.lastRun;
  // 旧版项目缺少 GABC 和 GA，保留输入，等待用户重新计算。
  if(data.schemaVersion===5 && JSON.stringify(run?.map)!==JSON.stringify(mapSettings()))return;
  if ([3,4,5].includes(data.schemaVersion) && run?.primary === 'gabc'
      && validResults(run.results,settings()) && Number.isFinite(run.improvement)) {
    const current = settings();
    if (['stationCount','foodCount','cycles','limit','scale'].some(id => run[id] !== current[id])) return;
    const points = Array.isArray(data.sources) ? data.sources.filter(s =>
      Array.isArray(s?.p) && s.p.length === 2*current.stationCount && s.p.every(Number.isFinite)) : [];
    if (JSON.stringify(run.planning??null)!==JSON.stringify(current.planning)
        || JSON.stringify(run.demands)!==JSON.stringify(demands)) return;
    if(JSON.stringify(run.areas)!==JSON.stringify(areas) || run.constraintsEnabled!==$('#useConstraints').checked)return;
    for (const r of run.results) {
      r.metrics=CampusBeeABC.evaluateLayout({...current,demands,areas,constraintsEnabled:run.constraintsEnabled},r.p);
      if (Math.abs(r.metrics.score-r.value)>1e-7) return;
    }
    if (run.recommendation) {
      const {selected,options}=run.recommendation;
      if (!current.planning || selected!==current.stationCount || !Array.isArray(options) || options.length!==8
        || !options.every((r,i)=>r?.k===i+1 && (r.feasible ?
          [r.score,r.average,r.farthest,r.imbalance,r.cost,r.saved??0].every(Number.isFinite)
          : Number.isFinite(r.shortage)||Number.isInteger(r.sites))) || !options[selected-1].feasible) run.recommendation=null;
    }
    renderResults(run,points);
  }
}

function resetDrawing() {
  endRuler();selected=-1;gesture=null;
  adding = drawingArea = false;
  areaPoints = [];
  areaPointer = null;
  $('#finishAreaBtn').disabled = true;
  $('#cancelAreaBtn').hidden = true;
  $('#placeModeBtn').classList.remove('button-primary');
  $('#placeModeBtn').textContent = '＋ 地图选址';
  $('#mapTip').textContent = defaultTip;
}

async function handleAuthSubmit(e){e.preventDefault();const username=$('#authUsername').value.trim(),password=$('#authPassword').value;try{const result=await cloudApi(authMode==='login'?'/api/auth/login':'/api/auth/register',{method:'POST',body:JSON.stringify({username,password})});sessionStorage.setItem('campusbeeToken',result.token);cloudUser=result.user;$('#cloudProjectSelect').innerHTML='<option value="">新建云端项目…</option>';$('#cloudProjectName').value='我的校园选址方案';showAccountState();await refreshCloudProjects();toast(authMode==='login'?'登录成功':'账户创建成功');$('#authPassword').value=''}catch(err){toast(err.message)}}
async function saveCloudProject(){if(!cloudUser){$('#accountDialog').hidden=false;return toast('请先登录账户')}const name=$('#cloudProjectName').value.trim();if(!name)return toast('请填写项目名称');const selected=$('#cloudProjectSelect').value;try{const payload={name,data:projectSnapshot()};const saved=await cloudApi(selected?`/api/projects/${selected}`:'/api/projects',{method:selected?'PUT':'POST',body:JSON.stringify(payload)});await refreshCloudProjects();$('#cloudProjectSelect').value=saved.id;$('#cloudProjectName').value=saved.name;toast('项目已保存到云端')}catch(err){toast(err.message)}}
async function loadCloudProject(){const id=$('#cloudProjectSelect').value;if(!id)return toast('请先选择一个云端项目');try{const project=await cloudApi(`/api/projects/${id}`);restoreProject(project.data);$('#cloudProjectName').value=project.name;toast(`已打开项目：${project.name}`)}catch(err){toast(err.message)}}
async function deleteCloudProject(){const id=$('#cloudProjectSelect').value;if(!id)return toast('请先选择一个云端项目');if(!confirm('删除后无法恢复这个云端项目，确定继续吗？'))return;try{await cloudApi(`/api/projects/${id}`,{method:'DELETE'});$('#cloudProjectName').value='我的校园选址方案';await refreshCloudProjects();toast('云端项目已删除')}catch(err){toast(err.message)}}
async function logoutCloud(){try{await cloudApi('/api/auth/logout',{method:'POST'})}catch{}sessionStorage.removeItem('campusbeeToken');cloudUser=null;cloudProjects=[];showAccountState();$('#cloudProjectSelect').innerHTML='<option value="">选择项目</option>';$('#cloudProjectName').value='我的校园选址方案';toast('已退出登录；当前页面数据保留在工作区')}
function addDemand(x=0,y=0,name=null,parcels=50){demands.push({name:name||`新需求点${demands.length+1}`,x:+x.toFixed(2),y:+y.toFixed(2),parcels:+parcels});invalidateResults();renderTable()}
$('#demandBody').addEventListener('input',e=>{const tr=e.target.closest('tr');if(!tr)return;const d=demands[+tr.dataset.i],k=e.target.dataset.k;if(!d||!k)return;d[k]=k==='name'?e.target.value:+e.target.value;$('#demandCount').textContent=`${demands.length} 个需求点 · ${demands.reduce((a,v)=>a+(+v.parcels||0),0).toLocaleString()} 件/日`;invalidateResults();drawMap()});
$('#demandBody').addEventListener('click',e=>{const b=e.target.closest('[data-remove]');if(b){demands.splice(+b.dataset.remove,1);invalidateResults();renderTable()}});
$('#addDemandBtn').addEventListener('click',()=>addDemand());$('#restoreDemand').addEventListener('click',()=>{demands=structuredClone(mapDefaults(kind).demands);invalidateResults();renderTable();toast('已恢复演示需求数据')});$('#resetBtn').addEventListener('click',()=>{
  $('#foodCount').value=24;$('#cycles').value=120;$('#limit').value=18;$('#seed').value='';
  setPolicy(defaultPolicy);useMap(kind,true);
  toast('已恢复当前底图的默认设置');
});
$('#csvInput').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;try{demands=parseCSV(await f.text());invalidateResults();renderTable();toast(`已导入 ${demands.length} 个需求点`)}catch(err){toast(err.message)}e.target.value=''});
$('#downloadTemplate').addEventListener('click',()=>{
  const sample=kind==='yaohu'?yaohu.demands:DEFAULT_DEMAND.slice(0,2);
  const rows=sample.map(p=>[p.name,p.x,p.y,p.parcels].join(','));
  download('campusbee-demand-template.csv','\uFEFFname,x,y,parcels\r\n'+rows.join('\r\n'),'text/csv;charset=utf-8');
});
$('#applyConstraints').addEventListener('click',()=>{try{areas=parseAreas();invalidateResults();syncAreasUI();toast('区域约束已应用')}catch(e){toast(e.message)}});
$('#useConstraints').addEventListener('change',()=>{invalidateResults();drawMap()});
['foodCount','stationCount','cycles','limit','scale','seed'].forEach(id=>$('#'+id).addEventListener('input',()=>{syncConfig();invalidateResults();if(id==='scale')drawMap()}));
function startRun(recommend) {
  runComparison(recommend).catch(err => {
    toast(err.message);
    $('#runStatus').textContent = err.message;
  });
}
$('#runBtn').addEventListener('click',()=>startRun(false));
$('#recommendBtn').addEventListener('click',()=>startRun(true));
$('#constraintJson').addEventListener('input',invalidateResults);
$('#btnStop').addEventListener('click', () => clearRun('已停止计算，可重新运行'));
$('#placeModeBtn').addEventListener('click',()=>{endRuler();adding=!adding;drawingArea=false;areaPoints=[];$('#finishAreaBtn').disabled=true;$('#cancelAreaBtn').hidden=true;$('#placeModeBtn').textContent=adding?'✓ 点击地图放置':'＋ 地图选址';$('#placeModeBtn').classList.toggle('button-primary',adding);$('#mapTip').textContent=adding?'点击地图放置所选地点；名称和日件量可在下方表格修改':defaultTip;drawMap()});
$('#drawForbiddenBtn').addEventListener('click',()=>{endRuler();drawingArea=true;adding=false;areaPoints=[];areaPointer=null;$('#placeModeBtn').classList.remove('button-primary');$('#placeModeBtn').textContent='＋ 地图选址';$('#finishAreaBtn').disabled=true;$('#cancelAreaBtn').hidden=false;$('#mapTip').textContent='绘制模式：逐点点击地图边界，至少 3 个点后点击“完成绘制”。';drawMap()});
$('#finishAreaBtn').addEventListener('click',()=>{if(areaPoints.length<3)return toast('禁建区至少需要 3 个边界点');areas.forbidden.push({name:`自定义禁建区 ${areas.forbidden.length+1}`,polygon:areaPoints.map(p=>[...p])});drawingArea=false;areaPoints=[];areaPointer=null;$('#finishAreaBtn').disabled=true;$('#cancelAreaBtn').hidden=true;invalidateResults();syncAreasUI();$('#mapTip').textContent=defaultTip;toast('禁建区已添加，可在左侧列表修改名称或删除')});
$('#cancelAreaBtn').addEventListener('click',()=>{drawingArea=false;areaPoints=[];areaPointer=null;$('#finishAreaBtn').disabled=true;$('#cancelAreaBtn').hidden=true;$('#mapTip').textContent=defaultTip;drawMap()});
$('#forbiddenList').addEventListener('change',e=>{const i=+e.target.dataset.areaName;if(!Number.isInteger(i)||!areas.forbidden[i])return;areas.forbidden[i].name=e.target.value.trim()||`禁建区 ${i+1}`;invalidateResults();syncAreasUI()});
$('#forbiddenList').addEventListener('click',e=>{const b=e.target.closest('[data-area-remove]');if(!b)return;areas.forbidden.splice(+b.dataset.areaRemove,1);invalidateResults();syncAreasUI();toast('禁建区已删除')});
$('#accountBtn').addEventListener('click',async()=>{$('#accountDialog').hidden=false;if(getToken()&&!cloudUser)await restoreCloudSession();if(cloudUser)try{await refreshCloudProjects()}catch(err){toast(err.message)}});
$('#closeAccountDialog').addEventListener('click',()=>$('#accountDialog').hidden=true);
$('#accountDialog').addEventListener('click',e=>{if(e.target===$('#accountDialog'))$('#accountDialog').hidden=true});
$('#authForm').addEventListener('submit',handleAuthSubmit);
$('#authModeSwitch').addEventListener('click',()=>setAuthMode(authMode==='login'?'register':'login'));
$('#saveCloudProject').addEventListener('click',saveCloudProject);
$('#refreshCloudProjects').addEventListener('click',async()=>{try{await refreshCloudProjects();toast('项目列表已刷新')}catch(err){toast(err.message)}});
$('#cloudProjectSelect').addEventListener('change',()=>{const p=cloudProjects.find(x=>x.id===$('#cloudProjectSelect').value);if(p)$('#cloudProjectName').value=p.name});
$('#loadCloudProject').addEventListener('click',loadCloudProject);
$('#deleteCloudProject').addEventListener('click',deleteCloudProject);
$('#logoutBtn').addEventListener('click',logoutCloud);
function position(event) {
  const r=canvas.getBoundingClientRect(), x=event.clientX-r.left,y=event.clientY-r.top;
  const view=CampusMap.frame(r.width,r.height,kind,zoom,center);
  return {x,y,view,point:view.inverse(x,y).map(v=>Math.max(-10,Math.min(10,v)))};
}
function inspectPoint(row) {
  const dem=demands[selected], info=$('#siteInfo');
  info.hidden=!dem;
  if(!dem)return;
  const lines=row?.metrics.routes.filter(r=>r.demand===selected).map(r=>
    `${METHODS[row.algorithm].prefix}${r.station+1} · ${r.parcels} 件 · ${r.distance.toFixed(1)} 米`) || [];
  info.textContent=`${dem.name} · ${dem.parcels} 件/日`+(lines.length?' → '+lines.join(' / '):'')+'　再次点击取消选中';
}
function place(point) {
  if (measuring) {
    if(pins.length===2)pins=[];
    pins.push(point);updateRuler();drawMap();return;
  }
  const [x,y]=point;
  if (drawingArea) {
    areaPoints.push([+x.toFixed(3),+y.toFixed(3)]);
    $('#finishAreaBtn').disabled=areaPoints.length<3;
    drawMap();return;
  }
  if(adding){
    const count=+$('#placeParcels').value;
    if(!Number.isFinite(count)||count<=0 || (planningEnabled && +$('#capacity').value && !Number.isSafeInteger(count)))
      return toast('请检查日件量，启用容量时应为正整数');
    addDemand(x,y,$('#placeType').value,count);
  }
}
canvas.addEventListener('pointerdown',e=>{
  if(!e.isPrimary || e.button!==0)return;
  const {x,y,point,view}=position(e);
  let hit=-1, bestRadius=19;
  for(const [index,d] of demands.entries()) {
    const [u,v]=view.point([d.x,d.y]),dist=Math.hypot(u-x,v-y);
    if(dist<bestRadius){bestRadius=dist;hit=index}
  }
  gesture={id:e.pointerId,x,y,hit,origin:center.slice(),moved:false,edit:adding||drawingArea||measuring};
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove',e=>{
  const {x,y,point,view}=position(e);
  $('#mapCoords').textContent=`坐标 (${point[0].toFixed(2)}, ${point[1].toFixed(2)})`;
  if(drawingArea){areaPointer=point;drawMap()}
  const g=gesture;
  if(!g || g.id!==e.pointerId)return;
  const dx=x-g.x,dy=y-g.y;
  if(!g.moved && Math.hypot(dx,dy)<4)return;
  g.moved=true;
  if(g.edit)return;
  if(g.hit<0 && zoom>1) {
    center=g.origin.map((v,i)=>Math.max(-10,Math.min(10,v+(i?dy:-dx)/view.unit)));
    drawMap();
  } else if (g.hit>=0) {
    // 松开后才改变输入，触屏取消手势不会清除原有计算。
    canvas.classList.add('drag-map');
    g.preview=point;
    drawMap();
  }
});
canvas.addEventListener('pointerup',e=>{
  const g=gesture;
  if(!g || g.id!==e.pointerId)return;
  gesture=null;canvas.classList.remove('drag-map');
  const {point}=position(e);
  if(g.edit){if(!g.moved)place(point);return}
  if(g.hit>=0 && g.moved) {
    const dem=demands[g.hit];
    dem.x=+point[0].toFixed(3);dem.y=+point[1].toFixed(3);
    invalidateResults();selected=g.hit;renderTable();return;
  }
  if(!g.moved){selected=selected===g.hit?-1:g.hit;drawMap()}
});
canvas.addEventListener('pointercancel',()=>{gesture=null;canvas.classList.remove('drag-map');drawMap()});
$('#zoomIn').onclick=()=>{zoom=Math.min(5,zoom*1.5);drawMap()};
$('#zoomOut').onclick=()=>{zoom=Math.max(1,zoom/1.5);if(zoom===1)home();else drawMap()};
$('#homeView').onclick=home;
$('#showNames').onchange=drawMap;
$('#mapKind').onchange=e=>useMap(e.target.value);
$('#distanceMode').onchange=()=>{updateAtlas();invalidateResults();drawMap()};
$('#imageBtn').onclick=()=>$('#imageFile').click();
$('#imageFile').onchange=async e=>{
  const file=e.target.files[0]; e.target.value='';
  if(!file)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>16*1024*1024)
    return toast('请选择不超过 16 MB 的 PNG、JPG 或 WebP 底图');
  const url=URL.createObjectURL(file);
  try {
    const image=new Image();image.src=url;await image.decode();
    if(image.naturalWidth*image.naturalHeight>36000000)throw new Error();
    const draft=kind==='image'?{areas}:drafts.get('image');
    if(photo && draft && JSON.stringify(draft.areas.allowed)===JSON.stringify(imageBounds(photo))) {
      draft.areas.allowed=imageBounds(image);
    }
    photo=image;
    if(kind!=='image')useMap('image');
    else {resetDrawing();invalidateResults();syncAreasUI();updateAtlas();home()}
    toast('已载入本地底图，图片不会随项目上传。请核对比例尺。');
  } catch {toast('底图读取失败，请使用小于 3600 万像素的有效图片')}
  finally {URL.revokeObjectURL(url)}
};
function updateRuler() {
  const len=pins.length===2?Math.hypot(pins[1][0]-pins[0][0],pins[1][1]-pins[0][1]):0;
  const value=+$('#knownLength').value/len;
  const valid=len>.001 && value>=.01 && value<=10000;
  $('#measureStatus').textContent=pins.length<2 ? (pins.length?'请点终点':'请点起点和终点') :
    valid?'每单位 '+Number(value.toFixed(5))+' 米':'请重新选择两点或核对实际距离';
  $('#useRuler').disabled=!valid;
  return valid?+value.toFixed(5):null;
}
$('#knownLength').oninput=updateRuler;
$('#calibrate').onclick=()=>{
  if(measuring) {endRuler();drawMap();return}
  resetDrawing();measuring=true;$('#ruler').hidden=false;
  $('#calibrate').setAttribute('aria-pressed','true');updateRuler();drawMap();
};
$('#cancelRuler').onclick=()=>{endRuler();drawMap()};
$('#useRuler').onclick=()=>{
  const value=updateRuler();if(!value)return;
  $('#scale').value=value;endRuler();syncConfig();invalidateResults();drawMap();
  toast('比例尺已更新，请重新运行选址');
};
$('#clearBeeBtn').addEventListener('click',()=>{sources=[];drawMap();toast('已清除地图上的蜜源点')});$('#reportBtn').addEventListener('click',exportReport);$('#exportCsv').addEventListener('click',exportCSV);$('#exportJson').addEventListener('click',exportJSON);
window.addEventListener('resize',()=>{drawMap();drawChart();CampusMap.preview($('#atlasThumb'))});
function init(){CampusMap.preview($('#atlasThumb'));useMap('yaohu',true);drawChart();setAuthMode('login');showAccountState();restoreCloudSession()}
init();
})();
