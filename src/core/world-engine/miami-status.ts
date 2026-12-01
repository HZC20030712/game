export type CityAction = 'vehicle' | 'strike' | 'interact' | 'mute';
export interface CityStatus {
  x:number; z:number; yaw:number; cash:number; heat:number; health:number;
  objective:string; message:string; prompt:string; deliveries:number;
  target:{x:number;z:number}|null; driving:boolean; speed:number; gear:number;
  damage:number; hour:number; muted:boolean; nearbyCar:boolean;
}

