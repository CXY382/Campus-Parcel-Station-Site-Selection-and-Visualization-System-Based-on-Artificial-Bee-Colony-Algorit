// 校园步行模型。图上坐标单位统一由 scale 换算为米。
(function(root) {
  'use strict';
  const data = typeof module === 'object' && module.exports ? require('../data/yaohu.js') : root.CampusBeeYaohu;
  const squared = (a,b) => (a[0]-b[0])**2 + (a[1]-b[1])**2;
  const length = (a,b) => Math.sqrt(squared(a,b));

  function create(config, feasible) {
    const map = config.map;
    if (map?.kind !== 'yaohu') {
      if (map?.distance === 'walk') throw new Error('步行计算需要瑶湖校区路网。');
      return null;
    }
    if (!data || map.version !== data.version || !['walk','line'].includes(map.distance))
      throw new Error('地图版本或距离模式不匹配，请重新载入瑶湖校区地图。');
    const {nodes,edges} = data;
    const graph = nodes.map(()=>[]);
    for (const [a,b] of edges) {
      const len = length(nodes[a],nodes[b]);
      graph[a].push([b,len]);
      graph[b].push([a,len]);
    }
    const sites = data.sites.filter(i => feasible(...nodes[i]));
    if (!sites.length) throw new Error('可选区内没有可用的校园道路节点，请调整选址区域。');
    const byPoint = new Map(sites.map(i=>[nodes[i].join(','),i]));
    function nearest(point, pool, omit) {
      let best=-1, distance=Infinity;
      for (const i of pool) {
        const q=squared(nodes[i], point);
        if (q<distance && !omit?.has(i)) { best=i; distance=q; }
      }
      return best;
    }
    function check(k) {
      if (sites.length<k) throw new Error('可用路网节点仅有 '+sites.length+' 个，请减少站数或放宽选址约束。');
    }
    // 每个需求点只做一次 Dijkstra，后续迭代按站点索引查表。
    const ids=nodes.map((_,i)=>i);
    function routesFrom(demand) {
      const start=nearest(demand,ids);
      const dist=new Float64Array(nodes.length).fill(Infinity);
      const prev=new Int32Array(nodes.length).fill(-1);
      dist[start]=length(demand,nodes[start]);
      if (map.distance==='line') {
        for (const i of sites) dist[i]=length(demand,nodes[i]);
      } else {
        const queue=[[dist[start],start]];
        while (queue.length) {
          queue.sort((a,b)=>b[0]-a[0] || b[1]-a[1]);
          const [cost,u]=queue.pop();
          if (cost!==dist[u]) continue;
          for (const [v,w] of graph[u]) {
            const next=cost+w;
            if (next>=dist[v]) continue;
            dist[v]=next;
            prev[v]=u;
            queue.push([next,v]);
          }
        }
        if (sites.some(i=>!Number.isFinite(dist[i]))) throw new Error('路网不连通，无法计算步行距离。');
      }
      return {dist,prev};
    }
    const cache=new Map();
    const paths=config.demands.map(d=>{
      const pt=[+d.x,+d.y], key=pt.join(',');
      if (!cache.has(key)) cache.set(key,routesFrom(pt));
      return cache.get(key);
    });

    function snap(layout) {
      check(layout.length/2);
      const used=new Set();
      for (let j=0;j<layout.length;j+=2) {
        const p=[layout[j],layout[j+1]];
        let id=byPoint.get(p.join(','));
        if (id==null || used.has(id)) id=nearest(p,sites,used);
        used.add(id);
        [layout[j],layout[j+1]]=nodes[id];
      }
      return layout;
    }
    function indices(layout) {
      const result=[];
      for (let j=0;j<layout.length;j+=2) {
        const id=byPoint.get(layout[j]+','+layout[j+1]);
        if (id==null || result.includes(id)) throw new Error('驿站未落在独立可用的校园道路节点上。');
        result.push(id);
      }
      return result;
    }
    function path(i,node) {
      const points=[];
      for (let id=node;id>=0;id=paths[i].prev[id]) points.push(nodes[id]);
      return points.reverse();
    }
    return {sites,nodes,indices,snap,check,path,distance:(i,id)=>paths[i].dist[id]};
  }
  const api={create};
  if (typeof module==='object' && module.exports) module.exports=api;
  else root.CampusWalking=api;
})(globalThis);
