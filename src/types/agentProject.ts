export type ImageSpec = {
  kind: 'equipment' | 'tree' | 'skills'
  groups?: string[]
  slots?: string[]
  nodes?: string[]
  whole?: boolean
  caption?: string
  hideMarks?:boolean
  padding?:number
  marks?: { anchor: string; label: string }[]
}
export type StorySlide = {
  version?: string
  id: string
  title: string
  body: string
  notes: string
  image?: ImageSpec
  locked?: boolean
}
export type TrialStep =
  | {kind:'offer';slot:string;name:string;raw:string;fetchedAt?:string;price?:number;currency?:string}
  | { kind: 'tree'; version?:string;allocation?:0|1|2;level?:number;targets: string[]; refunds: string[]; budget: number; locked: string[]; exclude: string[] }
  | { kind: 'gem'; skill?:string;groupId: string; index: number; enabled: boolean; replacement?:SupportReplacement }
  | { kind: 'item'; slot: string; id: string; updatedAt: string }
  | { kind: 'mode'; mode: 'COMBAT' | 'UNBUFFED' }
export type SupportReplacement={skillId:string;gemId:string;variantId:string;nameSpec:string}
export type AgentProject = {
  exportCopy?: {handle:string;code:string;group:string;dps:number|null}
  focus?:number
  growth?: {from:number;to:number;steps:{level:number;node?:string;remaining:number}[]}
  charts?:{title:string;rows:{label:string;value:number;unit?:string;note?:string}[]}[]
  assets: ImageSpec[]
  slides: StorySlide[]
  plans: {
    steps?: TrialStep[]
    levelOnly?: Record<string,number|null>
    pointsUsed?: {budget:number;spent:number;refunded:number;remaining:number}
    target: string
    path: string[]
    score?: number
    before?:Record<string,number|null>
    after?:Record<string,number|null>
    mode?:string
    tested?:number
    objective: string
    refunds: string[]
    groupId?: string
  }[]
}
