import type {AgentTaskResult} from '../types/agent'

// Show provenance separately. Never infer a search from the assistant's prose.
export function turnEvidence(result:AgentTaskResult) {
  if(result.status!=='answered')return
  const offers=result.offers
  if(offers?.error==='trade_login_required')return 'login'
  if(offers?.error==='rate_limited')return 'rate_limit'
  if(offers?.error)return 'unverified'
  if(offers?.rounds?.length&&!offers.stop&&!offers.assessed&&offers.rounds.every(r=>r.total===0))return 'empty'
  if(offers?.listings?.length)return
  if(offers&&!offers.assessed)return 'unverified'
  const attempts=result.trace?.attempts??[]
  if(!offers&&attempts.some(a=>a.code==='outside_budget'))return 'budget'
  if(!offers&&attempts.some(a=>a.tool==='prepare_trade_query'&&a.ok)&&!attempts.some(a=>a.tool==='optimize_loadout'))return 'draft'
  if(result.trace?.pending.length)return 'pending'
}
