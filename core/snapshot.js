/* 校验项目文件和云端快照。先校验，再替换工作台；不从文件恢复登录或云端项目 ID。 */
(function(root) {
  'use strict';
  const abc=typeof module==='object' && module.exports ? require('./abc.js') : root.CampusBeeABC;
  const inBounds=n=>Number.isFinite(n) && Math.abs(n)<=10;
  const polygon=points=>Array.isArray(points) && points.length>=3 &&
    points.every(p=>Array.isArray(p) && p.length===2 && p.every(inBounds));
  const limits={stationCount:[1,8,1],foodCount:[8,60,4],cycles:[20,400,20],limit:[4,60,2]};

  function validate(data) {
    if(!data || !Array.isArray(data.demands) || !data.areas ||
       ![1,2,3,4,5].includes(data.schemaVersion??1))
      throw new Error('项目格式或版本不支持，请使用 CampusBee 导出的项目备份。');
    if(data.demands.some(d=>!d || typeof d.name!=='string' || !d.name.trim() ||
       !inBounds(d.x) || !inBounds(d.y) || !Number.isFinite(d.parcels) || d.parcels<=0 || d.parcels>1e12))
      throw new Error('请检查需求点名称、坐标和日件量。');
    if(!polygon(data.areas.allowed) || !Array.isArray(data.areas.forbidden) ||
       !data.areas.forbidden.every(z=>z && polygon(z.polygon) && (z.name==null || typeof z.name==='string')))
      throw new Error('可选区或禁建区数据无效。');
    const cfg=data.settings??{};
    if(data.schemaVersion===5){
      const map=cfg.map;
      if(!map || !['yaohu','grid','image'].includes(map.kind) ||
         !(map.distance==='line' || (map.kind==='yaohu' && map.distance==='walk')))
        throw new Error('不支持此底图或距离模式。');
      for(const [id,[min,max,step]] of Object.entries(limits)){
        const n=cfg[id];
        if(!Number.isInteger(n) || n<min || n>max || (n-min)%step!==0)
          throw new Error('项目的选址参数超出了工作台范围。');
      }
      if(typeof cfg.seed!=='string' || cfg.seed.length>64 || !Number.isFinite(cfg.scale) ||
         cfg.scale<.01 || cfg.scale>10000) throw new Error('项目种子或比例尺无效。');
    }
    if(data.schemaVersion>=4 && cfg.planning!=null){
      const plan=abc.planningPolicy(cfg.planning);
      if(Object.values(plan.weights).some(w=>!Number.isInteger(w)))throw new Error('规划权重须为整数。');
      if(plan.capacity && data.demands.some(d=>!Number.isSafeInteger(d.parcels)))
        throw new Error('设置容量时请填写整数件量。');
    }
    return data;
  }

  function backup(name,data) {
    return {format:'CampusBee.project',version:1,name,exportedAt:new Date().toISOString(),
      mapAttribution:data.settings?.map?.kind==='yaohu'?
        '© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright':undefined,
      data:validate(data)};
  }
  function read(text) {
    let item;
    try {item=JSON.parse(text.replace(/^\uFEFF/,''))}
    catch {throw new Error('项目文件不是有效的 JSON。')}
    if(item?.format!=='CampusBee.project' || item.version!==1 || typeof item.name!=='string' ||
       !item.name.trim() || item.name.length>80)
      throw new Error('请导入「导出项目」生成的备份文件，实验结果 JSON 仅用于复算。');
    return {name:item.name.trim(), data:validate(item.data)};
  }
  const api={validate,backup,read};
  if(typeof module==='object' && module.exports)module.exports=api;
  else root.CampusSnapshot=api;
})(globalThis);
