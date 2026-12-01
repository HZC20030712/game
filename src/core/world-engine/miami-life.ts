import * as THREE from 'three';
import { createSculptedHumanoidParts, URBAN_PED_PALETTES } from './humanoid-mesh';

interface StreetPoint { x: number; z: number }
interface PlayerPose extends StreetPoint { yaw: number }
interface Obstacle { minX: number; maxX: number; minZ: number; maxZ: number }
type LifeAction = 'strike' | 'interact' | 'takeCar';
export type MiamiSound = 'strike' | 'hit' | 'cash' | 'alert' | 'shop' | 'recover';

interface Pedestrian extends PlayerPose {
  route: number;
  waypoint: number;
  direction: number;
  stride: number;
  speed: number;
  mode: 'walk' | 'flee' | 'retaliate' | 'down';
  timeLeft: number;
  hitPoints: number;
  nextHit: number;
  flinch: number;
}

const dispatch: StreetPoint = { x: -22, z: -17 };
const kiosk: StreetPoint = { x: -22, z: -14 };
const deliveries = [
  { x: -26, z: -24, name: '北湾唱片行', cargo: '黑胶唱片', base: 55 },
  { x: -20, z: -24, name: '日落放映厅', cargo: '电影胶片', base: 65 },
  { x: -26, z: -18, name: '棕榈旅社', cargo: '客房钥匙', base: 50 },
] as const;
const lanes = [
  [[-19.1,-15],[-19.1,-23.1],[-25.1,-23.1],[-25.1,-17.1],[-19.1,-17.1]],
  [[-21.0,-14],[-21.0,-17.0],[-27,-17.0],[-27,-25],[-21,-25],[-21,-17]],
  [[-18.9,-23],[-18.9,-10],[-20.8,-10],[-20.8,-23]],
  [[-27,-23],[-27,-19],[-25,-19],[-25,-23]],
] as const;
const colors = ['#ff8f79','#5fadae','#e4c59e','#47486c','#b5e0c7','#d3a8d6','#e7d5b4','#ca7e60'];
const STAFF_COUNT = 18;
const distance = (a: StreetPoint, b: StreetPoint) => Math.hypot(a.x-b.x,a.z-b.z);
const taskRange = 1.65;
const shopRange = 1.25;

export class MiamiLife {
  private cash = 35;
  private heat = 0;
  private health = 100;
  private moneyEarned = 0;
  private completed = 0;
  private upgrades = 0;
  private carrying = false;
  private clock = 0;
  private deadline = 0;
  private quietUntil = 0;
  private nextStrike = 0;
  private nextInteract = 0;
  private captureLock = 0;
  private wasCaught = false;
  private previousHealth = 100;
  private notice = '';
  private noticeUntil = 0;
  private prompt = '';
  private readonly sounds: MiamiSound[] = [];
  private readonly people: Pedestrian[] = [];
  private readonly group = new THREE.Group();
  private readonly parts: THREE.InstancedMesh[];
  private readonly material = new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.85});
  private readonly markers: THREE.InstancedMesh;
  private readonly proxy = new THREE.Object3D();
  private readonly torso = new THREE.Object3D();
  private readonly local = new THREE.Matrix4();
  private disposed = false;

  constructor(scene: THREE.Scene, private readonly blocks: readonly Obstacle[]) {
    this.group.name = 'Ocean Drive · residents and destinations';
    const g = createSculptedHumanoidParts(URBAN_PED_PALETTES[5], true);
    this.parts = [g.torsoHead,g.leftArm,g.rightArm,g.leftLeg,g.rightLeg].map(geometry=>{
      const m = new THREE.InstancedMesh(geometry,this.material,STAFF_COUNT);
      m.castShadow=true;
      m.receiveShadow=true;
      m.frustumCulled=false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
      return m;
    });
    for (let i=0;i<STAFF_COUNT;i++) {
      const route=i%lanes.length, lane=lanes[route];
      const start=Math.floor(i/lanes.length)%lane.length;
      const next=(start+1)%lane.length;
      const t = (i*0.271)%0.8;
      const x=THREE.MathUtils.lerp(lane[start][0],lane[next][0],t);
      const z=THREE.MathUtils.lerp(lane[start][1],lane[next][1],t);
      const ped:Pedestrian = {x,z,yaw:0,route,waypoint:next,direction:1,stride:i*1.7,
        speed:0.48+0.095*(i%5),mode:'walk',timeLeft:0,hitPoints:2,nextHit:0,flinch:0};
      this.people.push(ped);
      for (const part of this.parts.slice(0,3)) part.setColorAt(i,new THREE.Color(colors[i%colors.length]));
      this.pose(ped,i,false);
    }
    const ring = new THREE.RingGeometry(0.56,0.64,40);
    ring.rotateX(-Math.PI/2);
    this.markers=new THREE.InstancedMesh(ring,new THREE.MeshBasicMaterial({toneMapped:false,depthWrite:false}),2);
    this.markers.frustumCulled=false;
    this.group.add(this.markers);
    this.drawMarkers();
    scene.add(this.group);
  }

  get state() {
    const stop=deliveries[this.completed%deliveries.length];
    return {
      cash:this.cash,heat:this.heat,health:this.health,deliveries:this.completed,
      upgrades:this.upgrades,earned:this.moneyEarned,carrying:this.carrying,
      objective:this.carrying ? `把${stop.cargo}送到${stop.name}` : '到青色圆环接取派送',
      target:this.carrying ? {x:stop.x,z:stop.z} : {...dispatch},
      message:this.clock<this.noticeUntil ? this.notice : '',
      prompt:this.prompt, combatSwing:Math.max(0,1-(this.clock-(this.nextStrike-0.48))/0.33),
    };
  }

  drainSounds(): MiamiSound[] { return this.sounds.splice(0); }

  private announce(text:string,sound?:MiamiSound) {
    this.notice=text; this.noticeUntil=this.clock+3.6;
    if (sound) this.sounds.push(sound);
  }

  private alert(amount:number) {
    this.heat=Math.min(5,this.heat+amount);
    this.quietUntil=this.clock+16;
  }

  private dealWithCapture() {
    const fine=Math.min(this.cash,15+5*this.heat);
    this.cash-=fine; this.heat=0; this.health=100; this.carrying=false;
    this.captureLock=this.clock+4;
    this.announce(`获释 · 罚金 $${fine}，体力已恢复`,'recover');
    for(const p of this.people) if(p.mode==='retaliate'){p.mode='walk';p.hitPoints=2;}
  }

  act(action:LifeAction,player:PlayerPose,driving:boolean) {
    if(this.disposed) return;
    if(action==='takeCar') {
      this.alert(1); this.announce('车辆警报 · 巡逻车正在赶来','alert'); return;
    }
    if(action==='strike') {
      if(driving || this.clock<this.nextStrike) return;
      this.nextStrike=this.clock+0.48; this.sounds.push('strike');
      let best:Pedestrian|undefined, closest=1.30;
      for(const person of this.people) {
        const dx=person.x-player.x,dz=person.z-player.z,d=Math.hypot(dx,dz);
        if(person.mode==='down' || d>=closest || dx*Math.sin(player.yaw)+dz*Math.cos(player.yaw)<-0.16*d) continue;
        best=person; closest=d;
      }
      if(!best){this.announce('挥拳');return;}
      best.hitPoints--;best.flinch=this.clock+0.24;
      best.mode=best.hitPoints<=0?'down':'retaliate'; best.timeLeft=best.mode==='down'?6:4;
      best.nextHit=this.clock+0.7;
      this.alert(1);
      for (const person of this.people) {
        if(person===best || person.mode!=='walk' || distance(person,best)>3.2)continue;
        person.mode='flee';person.timeLeft=3.5;
      }
      this.announce(best.mode==='down'?'对手倒地 · 路人正在散开':'街头交锋 · 对手靠近','hit');
      return;
    }
    if(this.clock<this.nextInteract) return;
    this.nextInteract=this.clock+0.25;
    const stop=deliveries[this.completed%deliveries.length];
    if(this.carrying && distance(player,stop)<taskRange) {
      const tip=this.clock<=this.deadline?15:0, payout=stop.base+tip+this.upgrades*4;
      this.moneyEarned+=payout;this.cash+=payout;this.completed++;this.carrying=false;
      this.announce(`派送完成 +$${payout}${tip?' · 含准时小费':''}`,'cash');
    } else if(distance(player,kiosk)<shopRange) {
      if(this.health<100 && this.cash>=10) {
        this.cash-=10;this.health=100;this.announce('冰饮 −$10 · 体力已恢复','shop');
      } else if(this.cash>=this.passPrice() && this.upgrades<3) {
        const price=this.passPrice();this.cash-=price;this.upgrades++;
        this.announce(`购买会员 −$${price} · 每单永久加成 +$${this.upgrades*4}`,'shop');
      } else this.announce(this.upgrades===3?'已是最高会员等级':`会员升级需要 $${this.passPrice()}`);
    } else if(distance(player,dispatch)<taskRange && !this.carrying) {
      this.carrying=true;this.deadline=this.clock+45;
      this.announce(`取件成功 · 目的地：${stop.name}`,'cash');
    } else this.announce(this.carrying?`送往${stop.name} · 距离 ${Math.ceil(distance(player,stop))} m`:'靠近青色派送点或金色商店再互动');
    this.drawMarkers();
    this.updatePrompt(player);
  }

  private passPrice(){return 25+this.upgrades*35;}

  private updatePrompt(player:StreetPoint) {
    const stop=deliveries[this.completed%deliveries.length];
    if(this.carrying && distance(player,stop)<taskRange)this.prompt='交付货物';
    else if(distance(player,kiosk)<shopRange)this.prompt=this.health<100?'购买冰饮 $10':this.upgrades<3?`升级会员 $${this.passPrice()}`:'会员等级已满';
    else if(!this.carrying && distance(player,dispatch)<taskRange)this.prompt='接取派送';
    else this.prompt='';
  }

  private drawMarkers() {
    const stop=this.carrying?deliveries[this.completed%deliveries.length]:dispatch;
    for(const [i,point] of [stop,kiosk].entries()) {
      this.proxy.position.set(point.x,0.105,point.z);
      this.proxy.rotation.set(0,0,0);this.proxy.scale.setScalar(1);
      this.proxy.updateMatrix();
      this.markers.setMatrixAt(i,this.proxy.matrix);
      this.markers.setColorAt(i,new THREE.Color(i?'#ffcb6e':'#31f2d3'));
    }
    this.markers.instanceMatrix.needsUpdate=true;
    if(this.markers.instanceColor)this.markers.instanceColor.needsUpdate=true;
  }

  private passable(x:number,z:number) {
    return x>-29.8 && x<9.8 && z>-27.8 && z<9.8 &&
      !this.blocks.some(b=>x>b.minX-0.09 && x<b.maxX+0.09 && z>b.minZ-0.09 && z<b.maxZ+0.09);
  }

  update(dt:number,player:PlayerPose,driving:boolean,caught:boolean) {
    if(this.disposed || !Number.isFinite(dt) || dt<=0)return;
    this.clock+=dt;
    if(this.heat && this.clock>=this.quietUntil) {
      this.heat--;this.quietUntil=this.clock+10;
      if(!this.heat)this.announce('警报解除');
    }
    if((caught && !this.wasCaught && this.heat || this.health<=0) && this.clock>=this.captureLock){
      this.dealWithCapture();this.drawMarkers();
    }
    this.wasCaught=caught;
    this.previousHealth=this.health;
    for(const [i,p] of this.people.entries()) {
      const lane=lanes[p.route];
      let dx=lane[p.waypoint][0]-p.x,dz=lane[p.waypoint][1]-p.z;
      let speed=p.speed;
      if(p.mode!=='walk') {
        p.timeLeft-=dt;
        if(p.timeLeft<=0) {p.mode='walk';p.hitPoints=2;}
      }
      if(p.mode==='down'){ this.pose(p,i,false);continue;}
      if(p.mode==='retaliate' || p.mode==='flee'){
        const sign=p.mode==='flee'?-1:1;
        dx=(player.x-p.x)*sign;dz=(player.z-p.z)*sign;speed=p.speed*2.25;
        if(p.mode==='retaliate' && driving){p.mode='flee';p.timeLeft=3;}
        else if(p.mode==='retaliate' && Math.hypot(dx,dz)<0.88) {
          speed=0;
          if(this.clock>=p.nextHit && this.clock>=this.captureLock && this.clock>=p.flinch){
            this.health=Math.max(0,this.health-11);p.nextHit=this.clock+1.25;
          }
        }
      } else if(Math.hypot(dx,dz)<0.25){
        p.waypoint=(p.waypoint+p.direction+lane.length)%lane.length;
      }
      const d=Math.hypot(dx,dz);
      if(d>0.001) {
        p.yaw=Math.atan2(dx,dz);const step=Math.min(speed*dt,d);
        const x=p.x+dx/d*step,z=p.z+dz/d*step;
        const canX=this.passable(x,p.z), canZ=this.passable(canX?x:p.x,z);
        if(canX)p.x=x;
        if(canZ)p.z=z;
        if(!canX && !canZ && p.mode==='walk'){p.direction*=-1;p.waypoint=(p.waypoint+p.direction+lane.length)%lane.length;}
        p.stride+=step*10;
      }
      this.pose(p,i,speed>0);
    }
    if(this.health<this.previousHealth)this.sounds.push('hit');
    this.parts.forEach(m=>m.instanceMatrix.needsUpdate=true);
    this.updatePrompt(player);
  }

  private pose(p:Pedestrian,i:number,moving:boolean) {
    const swing=moving?Math.sin(p.stride)*0.49:0;
    this.torso.position.set(p.x,0.08+(moving?0.015*Math.abs(Math.sin(p.stride)):0),p.z);
    this.torso.rotation.set(p.mode==='down'?-1.47:0,p.yaw,p.flinch>this.clock?0.12:0,'YXZ');
    this.torso.updateMatrix();
    this.parts[0].setMatrixAt(i,this.torso.matrix);
    const armPose=p.mode==='retaliate'?-0.83:0;
    for(let j=1;j<5;j++){
      const arm=j<=2, left=j%2===1;
      this.proxy.position.set((left?-1:1)*(arm?0.165:0.064),arm?0.70:0.43,0);
      this.proxy.rotation.set((arm?-0.68:1)*(left?1:-1)*swing+(arm?armPose:0),0,0);
      this.proxy.updateMatrix();
      this.local.multiplyMatrices(this.torso.matrix,this.proxy.matrix);
      this.parts[j].setMatrixAt(i,this.local);
    }
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.group.removeFromParent();this.sounds.length=0;
    for(const m of this.parts){m.geometry.dispose();m.dispose();}
    this.material.dispose();this.markers.geometry.dispose();
    (this.markers.material as THREE.Material).dispose();this.markers.dispose();
  }
}
