// 底图与鼠标/触屏操作共用同一等比例变换，坐标轴向北为正。
const CampusMap = (() => {
  const data=CampusBeeYaohu;
  function frame(w,h,kind,zoom=1,center=[0,0]) {
    const unit=Math.min(w/20,h/(kind==='yaohu'?17.6:20))*zoom;
    const cx=w/2-center[0]*unit, cy=h/2+center[1]*unit;
    return {
      unit, point:([x,y])=>[cx+x*unit,cy-y*unit],
      inverse:(x,y)=>[(x-cx)/unit,(cy-y)/unit]
    };
  }

  function draw(ctx,w,h,d,view,kind,photo,names,demands,thumbnail=false) {
    const pt=view.point, unit=view.unit;
    function line(coords) {
      ctx.beginPath();
      coords.forEach((v,i)=>i ? ctx.lineTo(...pt(v)) : ctx.moveTo(...pt(v)));
    }
    function shape(coords,fill,edge,width=1) {
      line(coords);
      ctx.closePath();
      ctx.fillStyle=fill; ctx.fill();
      if(edge) {ctx.lineWidth=width*d;ctx.strokeStyle=edge;ctx.stroke()}
    }
    ctx.save();
    ctx.clearRect(0,0,w,h);
    ctx.lineJoin='round';ctx.lineCap='round';
    if(!thumbnail) {ctx.fillStyle='#edf2ea';ctx.fillRect(0,0,w,h)}
    if (kind==='image' && photo) {
      const factor=20*unit/Math.max(photo.width,photo.height);
      const [cx,cy]=pt([0,0]);
      ctx.drawImage(photo,cx-photo.width*factor/2,cy-photo.height*factor/2,photo.width*factor,photo.height*factor);
    } else if(kind!=='yaohu') {
      shape([[-10,-10],[-10,10],[10,10],[10,-10]],'#fbfcfa','#bccfc4');
      ctx.strokeStyle='#e1e8df';ctx.fillStyle='#768c82';ctx.lineWidth=d;
      ctx.font=`${10*d}px sans-serif`;
      for(let v=-10;v<=10;v+=2){
        line([[v,-10],[v,10]]);ctx.stroke();
        line([[-10,v],[10,v]]);ctx.stroke();
        const [x,y]=pt([v,v]);
        ctx.fillText(v,x+2*d,pt([0,-10])[1]-5*d);
        ctx.fillText(v,pt([-10,0])[0]+3*d,y-4*d);
      }
    } else {
      if(thumbnail) {
        ctx.shadowColor='#36645320';ctx.shadowBlur=d*18;ctx.shadowOffsetY=d*8;
      }
      shape(data.allowed,'#ddeede','#98c3ab',1.3);
      ctx.shadowColor='transparent';
      for(const p of data.green) shape(p,'#c0e1bc');
      for(const p of data.paved) shape(p,'#efeade','#e2ddcf');
      for(const p of data.pitches) shape(p,'#a7d7b8','#f7fff7',1);
      for(const p of data.water) shape(p,'#91d3e6','#79bfd6');
      ctx.strokeStyle='#94d4e6';ctx.lineWidth=Math.max(3*d,unit*.105);
      for(const p of data.rivers){line(p);ctx.stroke()}
      for(const p of data.buildings) shape(p,thumbnail?'#83ab9c':'#c7d4d3',thumbnail?'#68998b':'#9fb6b2',.9);
      // 道路先统一绘制轮廓，再绘制中心，保持交叉口连续。
      for(const casing of [true,false]) for(let level=0;level<=2;level++){
        ctx.beginPath();
        for (const [i,j,rank] of data.edges) if(rank===level) {
          ctx.moveTo(...pt(data.nodes[i]));ctx.lineTo(...pt(data.nodes[j]));
        }
        ctx.lineWidth=Math.max([1.2,2.4,4][level]*d,unit*[.032,.067,.118][level])+(casing?1.6*d:0);
        ctx.strokeStyle=casing?'#cddccc':level===2?'#fff8df':'#fff';
        ctx.stroke();
      }
      const small=w/d<520;
      const blocked=demands.map(p=>pt([p.x,p.y]));
      const occupied=[];
      function stamp(x,y,text,color,size,angle=0) {
        const [u,v]=pt([x,y]);
        if(u<0 || u>w || v<0 || v>h)return;
        ctx.font=`600 ${size*d}px "Microsoft YaHei",sans-serif`;
        const half=ctx.measureText(text).width/2;
        if(blocked.some(([a,b])=>Math.abs(u-a)<half+14*d && Math.abs(v-b)<19*d))return;
        if(occupied.some(([a,b,r])=>Math.abs(u-a)<half+r+6*d && Math.abs(v-b)<16*d))return;
        occupied.push([u,v,half]);
        ctx.save();ctx.translate(u,v);ctx.rotate(angle);
        ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.lineWidth=3*d;ctx.strokeStyle='#ffffffcf';ctx.strokeText(text,0,0);
        ctx.fillStyle=color;ctx.fillText(text,0,0);ctx.restore();
      }
      if(names) {
        const major=['静湖','鹅湖湾','正大门','正大广场','长胜体育场','瑶湖体育场','现有快递中心','图书馆','惟义楼','先骕楼'];
        const landmarks=data.landmarks.slice().sort((a,b)=>Number(major.includes(b[2]))-Number(major.includes(a[2])));
        for(const [x,y,title] of landmarks) {
          if(!major.includes(title) && (thumbnail || unit/d<56))continue;
          if(!thumbnail && demands.some(p=>p.name===title && Math.hypot(p.x-x,p.y-y)<.2))continue;
          stamp(x,y,title,['静湖','鹅湖湾'].includes(title)?'#216d8c':'#436a5d',small?10:12);
        }
        if(!thumbnail && unit/d>48)for(const [x,y,title,angle] of data.streets) {
          const a=Math.abs(angle)>Math.PI/2 ? Math.PI-angle : -angle;
          stamp(x,y,title,'#78948b',11,a);
        }
      }
      if (thumbnail) for(const p of data.demands) {
        ctx.beginPath();ctx.arc(...pt([p.x,p.y]),(2.8+Math.sqrt(p.parcels)*.25)*d,0,Math.PI*2);
        ctx.fillStyle='#ed8b48';ctx.fill();ctx.lineWidth=1.7*d;ctx.strokeStyle='#fff';ctx.stroke();
      }
    }
    ctx.restore();
  }

  function finish(ctx,w,h,d,view,scale,kind,pins) {
    ctx.save();
    if (pins.length) {
      ctx.strokeStyle='#234bc4';ctx.fillStyle='#fff';ctx.lineWidth=2.5*d;
      ctx.beginPath();pins.forEach((p,i)=>i?ctx.lineTo(...view.point(p)):ctx.moveTo(...view.point(p)));ctx.stroke();
      for (const p of pins) {ctx.beginPath();ctx.arc(...view.point(p),5*d,0,Math.PI*2);ctx.fill();ctx.stroke()}
    }
    const target=Math.min(100*d,.26*w)*scale/view.unit;
    const base=10**Math.floor(Math.log10(target));
    const meters=([5,2,1].find(n=>n*base<=target)||1)*base;
    const width=meters*view.unit/scale;
    ctx.translate(12*d,h-13*d);
    ctx.fillStyle='#ffffffec';ctx.fillRect(-5*d,-21*d,Math.max(width+12*d,72*d),28*d);
    ctx.fillStyle=ctx.strokeStyle='#25473e';ctx.textAlign='left';ctx.font=`600 ${11*d}px sans-serif`;
    ctx.textBaseline='bottom';ctx.fillText(`${+meters.toPrecision(2)} m`,0,-3*d);
    ctx.lineWidth=1.6*d;ctx.beginPath();ctx.moveTo(0,-5*d);ctx.lineTo(0,0);ctx.lineTo(width,0);ctx.lineTo(width,-5*d);ctx.stroke();
    if(kind==='yaohu') {
      ctx.translate(12*d,36*d-h);ctx.textAlign='center';ctx.fillText('N',0,-1*d);
      ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(6*d,16*d);ctx.lineTo(0,12*d);ctx.lineTo(-6*d,16*d);ctx.closePath();ctx.fill();
    }
    ctx.restore();
  }

  function preview(canvas) {
    const {width,height}=canvas.getBoundingClientRect(),d=devicePixelRatio||1;
    if (!width || !height) return;
    const w=canvas.width=Math.round(width*d),h=canvas.height=Math.round(height*d);
    draw(canvas.getContext('2d'),w,h,d,frame(w,h,'yaohu'),'yaohu',null,true,data.demands,true);
  }
  return {frame,draw,finish,preview};
})();
