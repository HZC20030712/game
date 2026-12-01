// All voices are synthesized locally. No samples or network media.
export class MiamiAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private motor: OscillatorNode | null = null;
  private volume: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private siren: OscillatorNode | null = null;
  private alarm: GainNode | null = null;
  private ambience = 0;
  private stride = 0;
  muted = false;

  unlock() {
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      const c = new AudioContext();
      this.ctx = c;
      this.master = c.createGain();
      this.master.gain.value = 0.35;
      this.master.connect(c.destination);
      const voice = (type: OscillatorType) => {
        const osc = c.createOscillator(), gain = c.createGain();
        osc.type = type;
        gain.gain.value = 0;
        osc.connect(gain).connect(this.master!);
        osc.start();
        return { osc, gain };
      };
      const motor = voice('triangle'), alarm = voice('sine');
      this.motor = motor.osc; this.volume = motor.gain;
      this.siren = alarm.osc; this.alarm = alarm.gain;
      this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(()=>{});
  }

  burst(freq: number, seconds: number, gain: number, noisy = false) {
    const c = this.ctx;
    if (!c || this.muted || c.state !== 'running') return;
    const env = c.createGain(), filter = c.createBiquadFilter();
    let src: AudioScheduledSourceNode;
    if (noisy) {
      const b = c.createBufferSource(); b.buffer = this.noise; src = b;
    } else {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(freq,c.currentTime);
      o.frequency.exponentialRampToValueAtTime(freq*0.65,c.currentTime+seconds); src = o;
    }
    filter.frequency.value = freq*2;
    env.gain.setValueAtTime(gain,c.currentTime);
    env.gain.exponentialRampToValueAtTime(0.0001,c.currentTime+seconds);
    src.connect(filter).connect(env).connect(this.master!);
    src.onended=()=>{src.disconnect();filter.disconnect();env.disconnect()};
    src.start(); src.stop(c.currentTime+seconds);
  }

  update(dt:number,t:number,walking:boolean,speed:number,gear:number,driving:boolean,heat:number,slip:number) {
    const c=this.ctx;
    if (!c || !this.master || c.state!=='running') return;
    const now=c.currentTime;
    this.master.gain.setTargetAtTime(this.muted?0:0.35,now,0.04);
    this.motor!.frequency.setTargetAtTime(31+Math.abs(speed)*18/Math.max(1,gear),now,0.08);
    this.volume!.gain.setTargetAtTime(driving?0.18:0,now,0.08);
    this.siren!.frequency.setTargetAtTime(540+210*Math.sin(t*3.5),now,0.04);
    this.alarm!.gain.setTargetAtTime(heat>0?0.045:0,now,0.12);
    this.stride-=dt; this.ambience-=dt;
    if(this.stride<=0 && (walking || Math.abs(slip)>0.35)){
      this.burst(walking?215:1900,walking?0.08:0.15,0.13,true); this.stride=walking?0.31:0.18;
    }
    if(this.ambience<=0){this.burst(800,0.7,0.024,true);this.ambience=2+Math.random()*1.2;}
  }
  suspend(){if(this.ctx?.state==='running') void this.ctx.suspend().catch(()=>{});}
  dispose(){if(this.ctx)void this.ctx.close().catch(()=>{});this.ctx=null;}
}

