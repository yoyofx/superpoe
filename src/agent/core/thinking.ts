// Shared by the composer, validated IPC policy and the desktop agent.
export const levels=['instant','fast','auto','deep','expert','maximum','explore'] as const
export type Depth=typeof levels[number]
function profile(mode:'fast'|'auto'|'deep',effort:string,historyK:number,outputK:number,rounds:number,tools:number,seconds:number,reviews:number,retries:number){
  return {mode,effort,historyK,outputK,rounds,tools,seconds,reviews,retries}
}
export const profiles={
  instant:profile('fast','minimal',8,4,4,6,60,0,1),
  fast:profile('fast','low',16,8,8,12,120,0,2),
  auto:profile('auto','medium',32,16,16,30,240,0,3),
  deep:profile('deep','high',64,32,30,60,480,1,4),
  expert:profile('deep','high',96,48,50,100,900,2,5),
  maximum:profile('deep','xhigh',128,64,80,160,1800,3,6),
  explore:profile('deep','xhigh',128,64,100,200,2400,3,6),
}
export function depthFor(policy?:{mode:string;depth?:Depth}):Depth{
  if(policy?.depth&&levels.includes(policy.depth)&&profiles[policy.depth].mode===policy.mode)return policy.depth
  return policy?.mode==='fast'||policy?.mode==='deep'?policy.mode:'auto'
}
