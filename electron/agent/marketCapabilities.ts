import type {AgentBuildSnapshot} from '../../src/types/agent.js'
import type {AgentWorkflowDependencies} from './agentWorkflowTools.js'
import {offerSlots} from './officialOffers.js'

type Capability='market.online'|'market.modifiers'|'build.loaded'|'build.slots'|'pob.available'
const trial:Capability[]=['build.loaded','build.slots','pob.available']
const shopping:Capability[]=['market.online',...trial]
const requires=new Map<string,Capability[]>([
  ['lookup_trade_modifiers',['market.modifiers']],
  ['search_market',['market.online']],
  ['fetch_listings',['market.online']],
  ['probe_modifier',trial],
  ['simulate_equipment',shopping],
  ['compare_results',shopping],
  ['search_official_offers',shopping],
  ['optimize_loadout',shopping],
])

export function marketCapabilities(build:AgentBuildSnapshot|undefined,w:AgentWorkflowDependencies){
  const online=w.preferences?.online===true
  const available:Record<Capability,boolean>={
    'market.online':online&&!!w.searchOffers,
    'market.modifiers':online&&!!w.findModifiers,
    'build.loaded':!!build,
    'build.slots':!!build&&offerSlots(build).length>0,
    'pob.available':!!w.equipment?.calculate,
  }
  const missing=(name:string)=>requires.get(name)?.filter(key=>!available[key])??[]
  return {missing,allows:(name:string)=>!missing(name).length}
}
