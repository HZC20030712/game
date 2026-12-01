import { useEffect, useRef, useState } from 'react';
import type { CityAction, CityStatus } from '@/core/world-engine/miami-status';

function Radar({state:s}:{state:CityStatus}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const ctx=ref.current?.getContext('2d'); if(!ctx)return;
    const x=(n:number)=>(n+31)*4.4, z=(n:number)=>(n+29)*4.4;
    ctx.fillStyle='#193b40';ctx.fillRect(0,0,190,178);
    ctx.fillStyle='#50605c';ctx.fillRect(x(-30),z(-28),176,167);
    ctx.strokeStyle='#a6a694';ctx.lineWidth=4;
    for(const lane of [-26,-20,-1.6]){ctx.beginPath();ctx.moveTo(x(lane),4);ctx.lineTo(x(lane),166);ctx.stroke();}
    for(const lane of [-24,-18,-1.6,5.5]){ctx.beginPath();ctx.moveTo(4,z(lane));ctx.lineTo(178,z(lane));ctx.stroke();}
    ctx.font='bold 14px sans-serif';ctx.fillStyle='#ffcf78';ctx.fillText('$',x(-22)-4,z(-14)+5);
    if(s.target){ctx.strokeStyle='#ffe990';ctx.lineWidth=2;ctx.beginPath();ctx.arc(x(s.target.x),z(s.target.z),6,0,Math.PI*2);ctx.stroke();}
    ctx.save();ctx.translate(x(s.x),z(s.z));ctx.rotate(-s.yaw);ctx.fillStyle='#affff4';ctx.strokeStyle='#143c40';ctx.lineWidth=1.6;ctx.beginPath();ctx.moveTo(0,7);ctx.lineTo(-5,-5);ctx.lineTo(0,-3);ctx.lineTo(5,-5);ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
  },[s]);return <canvas ref={ref} width={190} height={178} className="h-20 w-[86px] rounded-md border border-white/30 shadow-xl sm:h-28 sm:w-[120px]" aria-label="街区地图：黄色圆圈为目的地" />;
}

export function MiamiHud({state:s,action,overview,move}:{state:CityStatus|null;action:(a:CityAction)=>void;overview:()=>void;move:(key:string,down:boolean)=>void}){
  const [help,setHelp]=useState(false);
  const panel='rounded-lg border border-white/20 bg-[#101d24]/85 px-3 py-2 text-white shadow-lg';
  const button='cursor-pointer rounded border border-white/20 bg-[#17282f]/95 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2b494d]';
  const touchKey=(key:string,label:string)=><button key={key} className={button+' touch-none select-none'} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);move(key,true)}} onLostPointerCapture={()=>move(key,false)}>{label}</button>;
  if(!s)return <div className={'absolute left-4 top-4 '+panel}>正在进入海湾街区…</div>;
  const min=Math.floor(s.hour*60)%1440;
  return <div className="pointer-events-none absolute inset-0 z-30 text-white">
    <div className={'absolute left-3 top-3 max-w-[56%] sm:left-6 sm:top-5 '+panel}>
      <p className="text-[10px] font-semibold tracking-[.18em] text-teal-200">海湾城 · 1986</p>
      <p className="mt-1 text-sm font-bold">{s.objective}</p>
      {s.message&&<p className="mt-1 text-xs text-amber-100">{s.message}</p>}
    </div>
    <div className={'absolute right-3 top-3 text-right sm:right-6 sm:top-5 '+panel}>
      <div className="font-mono text-lg font-bold text-emerald-200">${s.cash} <small className="text-xs text-white/70">{String(Math.floor(min/60)).padStart(2,'0')}:{String(min%60).padStart(2,'0')}</small></div>
      <div className="text-xs">体力 {Math.round(s.health)} {s.heat>0&&<span className="text-amber-300">　追缉 {'★'.repeat(Math.min(5,Math.ceil(s.heat)))}</span>}</div>
      {s.driving&&<div className="mt-1 font-mono text-xs">{Math.round(Math.abs(s.speed)*3.6)} km/h · {s.speed<-.1?'R':s.gear} 档 · 车损 {Math.round(s.damage)}</div>}
    </div>
    <div className="absolute bottom-4 left-3 sm:bottom-6 sm:left-6"><Radar state={s}/></div>
    <div className="pointer-events-auto absolute bottom-3 right-3 flex max-w-[68%] flex-col items-end gap-2 sm:bottom-5 sm:right-6">
      {s.prompt&&<p className={panel+' text-xs'}>{s.prompt}</p>}
      <div className="flex flex-wrap justify-end gap-1">
        <button className={button} data-testid="city-vehicle" onClick={()=>action('vehicle')}>{s.driving?'下车':s.nearbyCar?'进入车辆':'找车'} E</button>
        <button className={button} onClick={()=>action('strike')}>出拳 J</button>
        <button className={button} data-testid="city-interact" onClick={()=>action('interact')}>互动 F</button>
        <button className={button} onClick={()=>setHelp(!help)}>操控</button>
        <button className={button} onClick={overview}>大厅地图</button>
      </div>
      {help&&<div className={panel+' max-w-80 text-xs'}>WASD 移动或驾驶，Shift 奔跑，空格手刹。拖动画面环视。黄色圆圈标出任务位置，$ 标出商店。<button className={button+' ml-1'} onClick={()=>action('mute')}>{s.muted?'开启':'关闭'}声音</button></div>}
      <div className="hidden gap-1 [@media(pointer:coarse)]:flex">{[['KeyA','左'],['KeyW','前'],['KeyS','后'],['KeyD','右'],['Space','刹']].map(([key,label])=>touchKey(key,label))}</div>
    </div>
  </div>
}

