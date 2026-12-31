import {measureContributions,type RemovalStudy} from './contributions.js'
import {verifyPrediction,type Prediction} from '../../src/agent/core/analysisEvidence.js'
import { damageScope } from './damageScope.js'
import { planRefunds } from '../../src/agent/core/refundPlanner.js'
import { deflateSync,inflateSync } from 'node:zlib'
import { optimizeBuild } from '../../src/agent/core/optimizeBuild.js'
import {supportTrials,type supportCatalog} from './supportOptions.js'
import {compareSupports} from './supportTrials.js'
import { growthSteps } from '../../src/agent/core/growth.js'
import { parseSkillsXml } from '../../src/engine/skills.js'
import { gemIdentity, applyTrialSteps } from '../../src/agent/core/trialSteps.js'
import type { TrialStep } from '../../src/types/agentProject.js'
import type { EquipmentLibraryEntry } from '../../src/types/market.js'
import { defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import {
  damageEvidence,
  compareMetrics,
  createLab,
  readTree,
  revise,
  skillChoices,
  suggestPaths,
} from '../../src/agent/core/lab.js'
import type { CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import type { AgentBuildSnapshot } from '../../src/types/agent.js'
import type { AgentProject, ImageSpec, StorySlide } from '../../src/types/agentProject.js'
import type { TreeData } from '../../src/types/tree.js'

type Args = Record<string, unknown>
const str = { type: 'string', minLength: 1, maxLength: 120 }
const numbers = { type: 'array', items: str, maxItems: 150 }
const budget = { type: 'integer', minimum: 0, maximum: 150 }
const metrics = ['SkillDPS', 'FullDPS', 'TotalEHP', 'Life', 'EnergyShield', 'Armour', 'Evasion']
const verificationMetrics=[...metrics,'FireResist','ColdResist','LightningResist','ChaosResist','Mana','PhysicalMaximumHitTaken','FireMaximumHitTaken','ColdMaximumHitTaken','LightningMaximumHitTaken','ChaosMaximumHitTaken']
const keys = (a: unknown, n = 150): a is string[] =>
  Array.isArray(a) && a.length <= n && a.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 120)
const valid = (s: unknown, n = 120): s is string => typeof s === 'string' && !!s.trim() && s.length <= n
const known = (o: Args, k: string) => Object.prototype.hasOwnProperty.call(o, k)
function tool(
  name: string,
  description: string,
  properties: Args,
  required: string[],
  run: (a: Args) => Promise<unknown>,
) {
  return defineAgentTool(
    { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
    (a) => (Object.keys(a).every((k) => known(properties, k)) && required.every((k) => known(a, k)) ? a : undefined),
    async (a) => {
      try {
        return await run(a)
      } catch {
        return { error: 'invalid_or_unavailable_plan' }
      }
    },
  )
}
export function projectTools(
  build: AgentBuildSnapshot,
  calculate: CharacterCalculation,
  load: (version: string) => Promise<TreeData>,
  signal: AbortSignal,
  project: AgentProject,
  stage: () => void,
  revealed: ReadonlyMap<string, EquipmentLibraryEntry> = new Map(),
  priorDraft?: StorySlide[],
  priorOffers?: import('../../src/types/agent.js').OfferReport,
  priorPlans?: AgentProject['plans'],
  catalog?:ReturnType<typeof supportCatalog>,
  rankSkills?:import('./agentWorkflowTools.js').AgentWorkflowDependencies['rankSkills'],
) {
  const check = createLab(build, calculate, signal)
  const selectBasis=damageScope(build,check,signal,rankSkills)
  const history = new Map<string, TrialStep[]>([['base', []]])
  const versions = new Map([['base', build.xml]])
  priorOffers?.candidates.forEach((item,i)=>{
    if(!item.localRaw)return
    const key='offer-'+String.fromCharCode(65+i)
    const steps:TrialStep[]=[{kind:'offer',slot:priorOffers.slotName,name:item.name,raw:item.localRaw,fetchedAt:priorOffers.fetchedAt}]
    try {
      const trial=applyTrialSteps(build,steps,undefined,new Map())
      versions.set(key,trial.xml)
      history.set(key,steps)
    }catch{ /* Reject stale or unparseable history. */ }
  })
  const assets = new Map<string, ImageSpec>()
  const docs = new Map<string, StorySlide[]>()
  if (priorDraft?.length) docs.set('previous-draft', priorDraft)
  function asset(img: ImageSpec) {
    const handle = 'image-' + (assets.size + 1)
    assets.set(handle, img)
    project.assets.push(img)
    return { handle, kind: img.kind, anchors: img.nodes || img.slots || img.groups || [], status: 'preview' }
  }
  function doc(slides: StorySlide[], kind: string) {
    const handle = kind + '-' + (docs.size + 1)
    docs.set(handle, slides)
    project.slides = slides
    return { handle, sections: slides.map((s) => ({ id: s.id, title: s.title })), status: 'draft' }
  }
  let tree: TreeData | undefined
  const getTree = async () => (tree ??= await load(readTree(build.xml).treeVersion))
  async function resolveParent(handle:string){
    if(!versions.has(handle)&&priorPlans){
      const steps=priorPlans.find((_,i)=>handle==='previous-'+(i+1))?.steps
      if(steps?.length&&steps.length<=32&&!steps.some(s=>s.kind==='item')){
        try{
          const trial=applyTrialSteps(build,steps,steps.some(s=>s.kind==='tree')?await getTree():undefined,revealed)
          versions.set(handle,trial.xml)
          history.set(handle,steps)
        }catch{signal.throwIfAborted();return undefined}
      }
    }
    if(!versions.has(handle)){
      const p=project.plans.find(plan=>plan.target===handle)
      if(p?.steps?.length && p.steps.every(s=>s.kind==='offer')){
        const trial=applyTrialSteps(build,p.steps,undefined,revealed)
        versions.set(handle,trial.xml)
        history.set(handle,p.steps)
      }
    }
    return versions.get(handle)
  }
  const revisionFloors=new Map<string,Record<string,number>>()
  const revisionGroups=new Map<string,string>()
  const bases = new Map<string, { parent: string; group: string; mode: 'COMBAT' | 'UNBUFFED'; objective: string }>()
  function invalidRevision(field:string,received:unknown){
    const basis=typeof received==='string'?bases.get(received):undefined
    const available=[...new Set([...versions.keys(),...project.plans
      .filter(p=>p.steps?.length&&p.steps.every(s=>s.kind==='offer')).map(p=>p.target)])]
    return {
      error:field==='baselineHandle'?'invalid_baseline_reference':'unknown_revision',
      field, received:valid(received)?received:undefined,available,
      ...(basis?{basisParent:basis.parent,groupId:basis.group,mode:basis.mode}:{}),
      hint:(basis?'This is a damage basis, usable only as basisHandle. ':'')+
        (field.startsWith('revisionHandles')?'Choose a returned candidate revision from available.':
        'Use base for the original build (or omit this field), or a verified build revision. Keep the intended comparison scope.')
    }
  }
  function invalidBasis(parent:unknown){
    return {error:'basis_mismatch',field:'basisHandle',
      available:[...bases].filter(([,b])=>b.parent===parent).map(([basisHandle,b])=>({basisHandle,...b})),
      hint:'Use a damage basis matching parent, skill group, mode and damage objective. Resolve a new basis on this parent if needed.'}
  }
  const options = {
    basisHandle: {...str,description:'Damage scope from resolve_damage_basis on this parent. Never a build revision.'},
    budget,
    targets: numbers,
    refunds: numbers,
    locked: numbers,
    exclude: numbers,
    objective: { enum: metrics },
    groupId: str,
    parentHandle: str,
  }
  const plan = (name: string, desc: string, required: string[]) =>
    tool(
      name,
      desc,
      name === 'preview_plan_revision'
        ? {
            ...options,
            operations: {
              type: 'array',
              minItems: 1,
              maxItems: 32,
              items: {
                type: 'object',
                properties: {
                  kind: { enum: ['gem', 'item', 'mode', 'passives'] },
                  groupId: str,
                  index: { type: 'integer', minimum: 1, maximum: 30 },
                  enabled: { type: 'boolean' },
                  slot: str,
                  id: str,
                  mode: { enum: ['COMBAT', 'UNBUFFED'] },
                  handle: str,
                },
                required: ['kind'],
                additionalProperties: false,
              },
            },
          }
        : name === 'plan_passives'
          ? {
              ...options,
              scope: { enum: ['near', 'all'] },
              allocation: { enum: [0, 1, 2] },
              refundCount: { type:'integer',minimum:0,maximum:10 },
              targetLevel: { type: 'integer', minimum: 2, maximum: 100 },
              minimum: {
                type: 'object',
                properties: Object.fromEntries(
                  verificationMetrics.map((key) => [
                    key,
                    { type: 'number' },
                  ]),
                ),
                additionalProperties: false,
              },
            }
          : options,
      required,
      async (a) => {
        const parent = a.parentHandle ?? 'base'
        const xml = valid(parent) && await resolveParent(parent)
        if(!xml)return invalidRevision('parentHandle',parent)
        const cost = a.budget ?? 0,
          targets = a.targets ?? [],
          refunds = a.refunds ?? [],
          locked = a.locked ?? [],
          exclude = a.exclude ?? []
        const basis = valid(a.basisHandle) ? bases.get(a.basisHandle) : undefined
        if (
          a.basisHandle !== undefined &&
          (!basis ||
            basis.parent !== parent ||
            (a.groupId !== undefined && a.groupId !== basis.group) ||
            ((a.objective==='SkillDPS'||a.objective==='FullDPS') && a.objective !== basis.objective))
        )
          return invalidBasis(parent)
        if ((a.groupId!=null && typeof a.groupId!=='string') || (a.objective!=null && typeof a.objective!=='string'))
          return {error:'invalid_arguments'}
        let groupId: string = a.groupId ?? basis?.group ?? (a.objective !== 'FullDPS' ? build.damageBasis?.slice(6) : '') ?? ''
        let objective: string = a.objective ?? basis?.objective ?? 'TotalEHP'
        if (
          typeof cost !== 'number' ||
          !Number.isInteger(cost) ||
          cost < 0 ||
          cost > 150 ||
          !keys(targets) ||
          !keys(refunds) ||
          !keys(locked) ||
          !keys(exclude) ||
          typeof groupId !== 'string' ||
          !valid(objective) ||
          !metrics.includes(objective)
        )
          return { error: 'invalid_arguments' }
        if(locked.some(id=>exclude.includes(id)||refunds.includes(id)))return {error:'conflicting_nodes'}
        if (objective === 'SkillDPS' && !groupId && name !== 'plan_passives')
          return { status: 'needs_choice', choices: skillChoices(xml, build.weaponSet) }
        if (objective === 'FullDPS' && !skillChoices(xml, build.weaponSet).some((s) => s.full))
          return { error: 'no_full_dps_groups' }
        if (!valid(parent) || versions.size > 40) return { error: 'plan_limit' }
        const prior = history.get(parent)!
        if (a.operations !== undefined) {
          if (
            !Array.isArray(a.operations) ||
            !a.operations.length ||
            a.operations.length > 32 ||
            targets.length ||
            refunds.length
          )
            return { error: 'invalid_operations' }
          const steps = [...prior]
          for (const op of a.operations) {
            if (!op || typeof op !== 'object' || Array.isArray(op)) return { error: 'invalid_operation' }
            const count = Object.keys(op).length
            if (
              op.kind === 'gem' &&
              count === 4 &&
              valid(op.groupId) &&
              Number.isSafeInteger(op.index) &&
              op.index >= 1 &&
              op.index <= 30 &&
              typeof op.enabled === 'boolean'
            )
              steps.push({
                kind: 'gem',
                skill: gemIdentity(xml, op.groupId, op.index),
                groupId: op.groupId,
                index: op.index,
                enabled: op.enabled,
              })
            else if (op.kind === 'item' && count === 3 && valid(op.slot) && valid(op.id) && revealed.has(op.id))
              steps.push({ kind: 'item', slot: op.slot, id: op.id, updatedAt: revealed.get(op.id)!.updatedAt })
            else if (op.kind === 'mode' && count === 2 && ['COMBAT', 'UNBUFFED'].includes(op.mode))
              steps.push({ kind: 'mode', mode: op.mode })
            else if (op.kind === 'passives' && count === 2 && valid(op.handle)) {
              const branch = history.get(op.handle)
              if (!branch || branch.length !== 1 || branch[0].kind !== 'tree') return { error: 'unknown_passive_plan' }
              steps.push(branch[0])
            } else return { error: 'invalid_operation' }
          }
          stage()
          const trial = applyTrialSteps(
            build,
            steps,
            steps.some((s) => s.kind === 'tree') ? await getTree() : undefined,
            revealed,
          )
          if (basis && trial.mode !== basis.mode) return invalidBasis(parent)
          const before = await check(xml, groupId, trial.mode)
          const values = await check(trial.xml, groupId, trial.mode)
          signal.throwIfAborted()
          const handle = 'revision-' + (project.plans.length+1)
          versions.set(handle, trial.xml)
          history.set(handle, steps)
          project.plans.push({ before,after:values,mode:trial.mode,target: handle, steps, path: trial.path, refunds: [], objective, groupId })
          return { handle, parent, mode: trial.mode, changes: compareMetrics(before, values), values }
        }
        if (!targets.length && !refunds.length && name !== 'plan_passives') return { error: 'empty_revision' }
        stage()
        const data = await getTree()
        const mode = prior.reduce<'COMBAT' | 'UNBUFFED'>((m, s) => (s.kind === 'mode' ? s.mode : m), 'COMBAT')
        if (basis && basis.mode !== mode) return invalidBasis(parent)
        let autoBasis: {groupId:string;name:string;source:string;dps:number}|undefined
        if (objective === 'SkillDPS' && !groupId && name === 'plan_passives') {
          if (build.damageBasis === 'full') {
            if (!skillChoices(xml,build.weaponSet).some(g=>g.full)) return {error:'no_full_dps_groups'}
            objective = 'FullDPS'
          } else {
            autoBasis=await selectBasis(xml,mode)
            if (!autoBasis) return {error:'damage_basis_missing',hint:'No measurable active skill. For general leveling offer a separate TotalEHP route. Never report a DPS gain without a measurement.'}
            groupId=autoBasis.groupId
          }
        }
        const evaluate = (value: string) => check(value, groupId, mode)
        const base = await evaluate(xml)
        if (objective.endsWith('DPS') && !(Number(base[objective])>0))
          return {error:'damage_basis_missing',groupId,observed:base[objective],hint:'Zero or missing baseline. Omit groupId for an inferred trial only if the player did not specify a skill. Otherwise retain the requested scope and report the missing evidence.'}
        const original = prior.some(s=>s.kind==='offer') ? await evaluate(build.xml) : base
        const allocation = a.allocation ?? 0
        if (
          (allocation !== 0 && allocation !== 1 && allocation !== 2) ||
          (a.scope !== undefined && a.scope !== 'near' && a.scope !== 'all')
        )
          return { error: 'invalid_scope' }
        const minimum: Record<string, number> = {}
        if (a.minimum !== undefined) {
          if (!a.minimum || Array.isArray(a.minimum) || typeof a.minimum !== 'object')
            return { error: 'invalid_constraints' }
          for (const [key, value] of Object.entries(a.minimum)) {
            if (
              !verificationMetrics.includes(key) ||
              typeof value !== 'number' ||
              !Number.isFinite(value)
            )
              return { error: 'invalid_constraints' }
            minimum[key] = value
          }
        }
        const failed = (values: Record<string, number | null>) =>
          Object.keys(minimum).filter((k) => values[k] == null || values[k]! < minimum[k])
        const change = { budget: cost, targets, refunds, locked, exclude, allocation: allocation as 0 | 1 | 2 }
        const register = (
          item: { xml: string; path: string[] },
          values: Record<string, number | null>,
          level?: number,
          points = cost,
          tested?: number,
          returned=refunds,
          levelOnly?: Record<string,number|null>,
        ) => {
          const handle = 'revision-' + (project.plans.length+1)
          const steps: TrialStep[] = [
            ...prior,
            { ...change, refunds:returned, level, budget: points, targets: item.path, version: data.version.version, kind: 'tree' },
          ]
          if (steps.length > 32) throw new Error('plan_limit')
          history.set(handle, steps)
          versions.set(handle, item.xml)
          const score = compareMetrics(base, values).find((v) => v.key === objective)?.delta ?? undefined
          const target = item.path[item.path.length - 1] || 'refund'
          const pointsUsed={budget:points,spent:item.path.length,refunded:returned.length,remaining:points+returned.length-item.path.length}
          const nodes=item.path.map(id=>({id,name:build.nodes?.find(n=>n.id===id)?.name||data.nodes[id]?.name,stats:data.nodes[id]?.stats}))
          revisionFloors.set(handle,{...minimum})
          revisionGroups.set(handle,groupId)
          project.plans.push({ levelOnly, pointsUsed, before:original,after:values,mode,tested,steps, path: item.path, target, score, objective, refunds:returned, groupId })
          return { handle, target, pointsUsed,nodes,groupId, path: item.path, refunds:returned, score, values, ...(original!==base?{original,combinedChanges:compareMetrics(original,values)}:{}) }
        }
        if(a.refundCount!==undefined&&a.refundCount!==0){
          const count=a.refundCount
          if(name!=='plan_passives'||typeof count!=='number'||!Number.isInteger(count)||count<1||count>10||allocation||refunds.length||a.targetLevel!==undefined)return {error:'invalid_refund_request'}
          if(cost||targets.length){
            const allocation=readTree(xml)
            const area=allocation.nodes.filter(id=>!exclude.includes(id))
            const keep=[...locked,...targets.filter(id=>area.includes(id))]
            if(targets.length){
              try{
                const direct=revise(xml,change,data)
                const values=await evaluate(direct.xml)
                if(!failed(values).length)return {base,objective,plan:register(direct,values),refundsNeeded:0}
              }catch{signal.throwIfAborted()}
            }
            const plans=[]
            const result=await planRefunds(xml,data,area,keep,count,objective,evaluate,signal)
            for(const row of result.plans){
              try{
                const linked={...change,refunds:row.refunds}
                const trial=targets.length?revise(xml,linked,data):(await suggestPaths(xml,data,linked,objective,evaluate,signal,minimum)).plans[0]
                if(!trial)continue
                const values=await evaluate(trial.xml)
                if(!failed(values).length)plans.push(register(trial,values,undefined,cost,result.attempted,row.refunds))
              }catch{signal.throwIfAborted()}
            }
            return plans.length?{plans,base,objective,limited:true}:{error:'no_connected_route',budget:cost,refundLimit:count}
          }
          const area=readTree(xml).nodes.filter(id=>!exclude.includes(id))
          if(area.length<count)return {error:'not_enough_allocated_nodes',allocated:area.length}
          try{
            const result=await planRefunds(xml,data,area,locked,count,objective,evaluate,signal,minimum)
            const plans=[]
            for(const row of result.plans){
              plans.push(register({xml:row.xml,path:[]},await evaluate(row.xml),undefined,0,result.attempted,row.refunds))
            }
            return {plans,base,objective,limited:result.limited,tested:result.attempted}
          }catch(e){
            signal.throwIfAborted()
            return {error:'refund_unavailable',reason:e instanceof Error&&/^(未找到|没有可验证|缺少目标|请框选)/.test(e.message)?e.message.slice(0,100):undefined}
          }
        }
        if (a.targetLevel !== undefined) {
          const from = Number(xml.match(/<Build\b[^>]*\blevel=["'](\d+)["']/)?.[1])
          const end = a.targetLevel
          if (
            allocation ||
            refunds.length ||
            typeof end !== 'number' ||
            !Number.isInteger(end) ||
            !Number.isInteger(from) ||
            end <= from ||
            end > 100 ||
            cost !== end - from
          )
            return { error: 'invalid_growth_budget', from }
          let tested=0
          const coverage:{reachable:number;valid:number;tested:number;stopReason:string}[]=[]
          if (!targets.length) {
            const started=Date.now()
            const routes=await suggestPaths(xml,data,change,objective,evaluate,signal,minimum,a.scope==='all')
            coverage.push({reachable:routes.reachable,valid:routes.valid,tested:routes.tested,stopReason:routes.stopReason})
            tested=routes.tested
            const chosen=routes.plans.find(p=>p.score>0)
            if (!chosen) return {error:'no_improving_route',tested:routes.tested,coverage,from}
            change.targets=chosen.path
            // Continue from the verified branch, keeping the original order and total point cap.
            let branch=chosen
            for(let round=0;round<3 && change.targets.length<cost && Date.now()-started<32000;round++){
              const extra=await suggestPaths(branch.xml,data,{...change,targets:[],budget:cost-change.targets.length},
                objective,evaluate,signal,minimum)
              coverage.push({reachable:extra.reachable,valid:extra.valid,tested:extra.tested,stopReason:extra.stopReason})
              tested+=extra.tested
              const next=extra.plans.find(p=>p.score>0 && p.path.length>0)
              if(!next)break
              change.targets=[...change.targets,...next.path]
              branch=next
            }
          }
          const steps = growthSteps(xml, data, change, from, end)
          const milestones = steps.filter((s) => (s.level - from) % 5 === 0 || s.level === end)
          if (milestones.length + versions.size > 41 || prior.length >= 32) return { error: 'plan_limit' }
          const evaluated = []
          for (const { level, remaining } of milestones) {
            signal.throwIfAborted()
            const targets = steps.slice(0, level - from).flatMap((s) => (s.node ? [s.node] : []))
            const copy = revise(xml, { ...change, targets, level, budget: level - from }, data)
            const values = await evaluate(copy.xml)
            if (failed(values).length || values[objective] == null)
              return { error: 'unverified_milestone', level, failed: failed(values) }
            const levelOnly=await evaluate(revise(xml,{...change,targets:[],level,budget:level-from},data).xml)
            evaluated.push({ level, remaining, copy, values,levelOnly })
          }
          signal.throwIfAborted()
          project.growth={from,to:end,steps}
          return {
            from,
            autoBasis,
            tested,coverage,
            steps,
            objective,
            base,
            plans: evaluated.map(({ level, remaining, copy, values, levelOnly }) => ({
              levelOnly,
              level,
              remaining,
              ...register(copy, values, level, level - from, tested || undefined, [], levelOnly),
            })),
          }
        }
        if ((!targets.length || a.scope === 'all') && name === 'plan_passives') {
          const result = await suggestPaths(xml, data, change, objective, evaluate, signal, minimum, a.scope === 'all')
          return { ...result, plans: result.plans.map((item) => register(item, item.metrics, undefined, cost, result.tested)), objective, base, autoBasis }
        }
        const revision = revise(xml, change, data)
        const values = await evaluate(revision.xml)
        if (failed(values).length) return { error: 'constraint_failed', failed: failed(values) }
        return { base, objective, plan: register(revision, values), autoBasis }
      },
    )
  const corePlan=plan('plan_passives','Internal solver',['budget','objective'])
  const fields=corePlan.schema.function.parameters.properties as Args
  const {targetLevel,refundCount,allocation,refunds:refundIds,budget:pointBudget,...growthFields}=fields
  const common={...growthFields,budget:pointBudget}
  const growthTool=tool('plan_growth','Level up on a copy. Supply exactly one of levels gained or targetLevel. One shared point per level up to 100. Defaults to SkillDPS. Compare base, levelOnly and allocated values. Report every step by level and name.',
    {...growthFields,levels:{type:'integer',minimum:1,maximum:99},targetLevel},[],async a=>{
      if((a.levels===undefined)===(a.targetLevel===undefined))return {error:'invalid_growth_budget',hint:'Pass levels or targetLevel alone.'}
      const {levels,...args}=a
      const xml=await resolveParent(String(a.parentHandle??'base'))
      const from=Number(xml?.match(/<Build\b[^>]*\blevel=["'](\d+)["']/)?.[1])
      const end=typeof levels==='number'?from+levels:a.targetLevel
      if(!Number.isInteger(from)||typeof end!=='number'||!Number.isInteger(end)||end<=from||end>100)return {error:'invalid_growth_budget',from,maxLevel:100,availableLevels:Number.isInteger(from)?Math.max(0,100-from):undefined}
      return corePlan.invoke({objective:'SkillDPS',...args,budget:end-from,targetLevel:end})
    })
  const refundTool=tool('plan_refunds','Find up to refundCount refundable points. Default new budget 0. Keep locked nodes. Cannot combine with leveling or weapon points.',
    {...common,refundCount:{type:'integer',minimum:1,maximum:10}},['objective','refundCount'],a=>
      typeof a.refundCount==='number'&&a.refundCount>=1?corePlan.invoke({budget:0,...a}):Promise.resolve({error:'invalid_refund_request'}))
  const passiveTool=tool('plan_passives','Fixed new point budget. Give objective or objectives for two independent routes on one baseline. preserve=SkillDPS enforces no damage loss. Omit groupId for a verified trial. scope all samples distant clusters. allocation 0 shared, 1/2 weapon. Report spent, remaining, autoBasis and sampling limits.',
    {...common,budget:{...budget,minimum:1},allocation,refunds:refundIds,objectives:{type:'array',minItems:1,maxItems:2,uniqueItems:true,items:options.objective},preserve:{enum:['SkillDPS']}},['budget'],async a=>{
      if(typeof a.budget!=='number'||!Number.isInteger(a.budget)||a.budget<1||a.budget>150)return {error:'invalid_budget',hint:'Use plan_refunds for a zero new-point budget.'}
      const {objectives,preserve,...args}=a
      if(objectives===undefined&&preserve===undefined)return corePlan.invoke(args)
      const goals=objectives??[args.objective]
      if((objectives&&args.objective)||!Array.isArray(goals)||!goals.length||goals.length>2||new Set(goals).size!==goals.length||goals.some(g=>!metrics.includes(g))||
         (preserve!==undefined&&preserve!=='SkillDPS'))return {error:'invalid_arguments'}
      const xml=await resolveParent(String(args.parentHandle??'base'))
      if(!xml)return invalidRevision('parentHandle',args.parentHandle)
      const sourceBasis=bases.get(String(args.basisHandle))
      if(args.basisHandle!==undefined&&(!sourceBasis||sourceBasis.parent!==(args.parentHandle??'base')||
        sourceBasis.objective==='FullDPS'||(args.groupId!==undefined&&args.groupId!==sourceBasis.group)))
        return invalidBasis(args.parentHandle??'base')
      const requested=args.groupId??bases.get(String(args.basisHandle))?.group??build.damageBasis?.slice(6)??''
      if(typeof requested!=='string'||build.damageBasis==='full'||goals.includes('FullDPS'))return {error:'basis_mismatch'}
      const mode=history.get(String(args.parentHandle??'base'))?.reduce<'COMBAT'|'UNBUFFED'>((m,s)=>s.kind==='mode'?s.mode:m,'COMBAT')??'COMBAT'
      const skillRequired=preserve||requested||args.minimum&&typeof args.minimum==='object'&&'SkillDPS' in args.minimum
      const needsSkill=skillRequired||goals.includes('SkillDPS')
      const basis=needsSkill?await selectBasis(xml,mode,requested):undefined
      if(!basis&&skillRequired)
        return {error:'damage_basis_missing',hint:'Cannot verify the requested skill or damage floor. Keep this requirement pending.'}
      if(preserve&&args.minimum!==undefined&&(!args.minimum||typeof args.minimum!=='object'||Array.isArray(args.minimum)))return {error:'invalid_constraints'}
      if(preserve)args.minimum={...(args.minimum as Args),SkillDPS:Math.max(basis!.dps,Number((args.minimum as Args)?.SkillDPS??0))}
      const routes=[]
      for(const objective of goals){
        signal.throwIfAborted()
        if(!basis&&objective==='SkillDPS'){
          routes.push({objective,error:'damage_basis_missing'})
          continue
        }
        const r=await corePlan.invoke({...args,objective,...(basis?{groupId:basis.groupId}:{})}) as Args
        const first=Array.isArray(r.plans)?r.plans[0]:r.plan
        routes.push({objective,base:r.base,tested:r.tested,valid:r.valid,reachable:r.reachable,stopReason:r.stopReason,plan:first,error:r.error??(!first?'no_feasible_route':undefined)})
      }
      const partial=routes.some(r=>!r.plan)
      return {basis,routes,partial,scope:'Sampled only. Unspent points do not establish that another legal or improving node does not exist.',status:partial?'partial':'complete'}
    })
  // Preserve old calls without advertising duplicate controls.
  const fixed=passiveTool.invoke
  passiveTool.invoke=a=>a.targetLevel!==undefined||a.refundCount!==undefined?corePlan.invoke(a):fixed(a)
  return [
    tool('measure_contributions',
      'Independently remove 1-6 candidate sets from base. Each inner array is a branch of allocated node IDs or occupied slots removed together. pair=true adds joint loss for two disjoint candidates. Use compare_supports for gems.',
      {kind:{enum:['nodes','slots']},metric:{enum:['SkillDPS','TotalEHP']},groupId:str,pair:{type:'boolean'},
        candidates:{type:'array',minItems:1,maxItems:6,items:{...numbers,minItems:1,maxItems:12,uniqueItems:true}}},
      ['kind','metric','candidates'],async a=>{
        const groupId=a.groupId??(a.metric==='SkillDPS'?(await selectBasis(build.xml))?.groupId:'')
        if(groupId&&!skillChoices(build.xml,build.weaponSet).some(s=>s.id===groupId))return {error:'invalid_skill_group'}
        stage()
        return measureContributions(build,{...a,groupId} as RemovalStudy,check,getTree,signal)
      }),
    tool('compare_supports',
      'By default compare removing individual supports and net mana per second on one socket group. With experiment=boss instead recompute the same links against non-boss and normal boss using EFFECTIVE. For real replacements use optimize_build supportOptions.',
      {groupId:str,pair:{type:'array',minItems:2,maxItems:2,uniqueItems:true,items:{type:'integer',minimum:1},description:'Optional two gem indices from remove_each to test the joint loss.'},experiment:{enum:['boss','remove_each'],description:'boss compares EFFECTIVE modes. remove_each disables one linked support per COMBAT trial.'},boss:{type:'boolean',description:'Legacy alias only. Prefer experiment.'}},['groupId'],async a=>{
        if(a.experiment!==undefined){
          if(a.boss!==undefined||!['boss','remove_each'].includes(String(a.experiment)))return {error:'invalid_experiment'}
          a={...a,boss:a.experiment==='boss'}
        }
        if(a.boss===undefined)a={...a,boss:false}
        if(!valid(a.groupId)||typeof a.boss!=='boolean'||!skillChoices(build.xml,build.weaponSet).some(g=>g.id===a.groupId))
          return {error:'invalid_skill_group'}
        stage()
        if(a.pair!==undefined&&(a.boss||!Array.isArray(a.pair)||a.pair.length!==2||new Set(a.pair).size!==2||!a.pair.every(Number.isInteger)))return {error:'invalid_pair'}
        return await compareSupports({...build,damageBasis:`group:${a.groupId}`},'',calculate,signal,a.boss,a.pair as number[]|undefined)??{error:'comparison_unavailable'}
      }),
    tool('export_build_code',
      'Deliver an importable local PoB copy of base or a revision on explicit request. Reopen and verify it locally. No overwrite or character write. The user receives the code directly in a card.',
      {parentHandle:str,groupId:str},[],async a=>{
        const handle=a.parentHandle??'base'
        let group=a.groupId??(build.damageBasis?.startsWith('group:')?build.damageBasis.slice(6):'')
        if(!valid(handle)||typeof group!=='string'||group.length>120)return {error:'invalid_arguments'}
        const xml=await resolveParent(handle)
        if(!xml||!xml.includes('<PathOfBuilding2'))return invalidRevision('parentHandle',handle)
        if(history.get(handle)?.some(s=>s.kind==='mode'&&s.mode!=='COMBAT'))return {error:'basis_mismatch'}
        stage()
        const code=deflateSync(xml).toString('base64url')
        const restored=inflateSync(Buffer.from(code,'base64url')).toString('utf8')
        if(restored!==xml)return {error:'roundtrip_failed'}
        const result=await createLab(build,calculate,signal)(restored,group)
        signal.throwIfAborted()
        const dps=group?result.SkillDPS:result.FullDPS
        project.exportCopy={handle,code,group,dps}
        return {handle,group,dps,delivery:'local_copy_card',verified:'XML round trip and PoB computation. Configuration overrides are not embedded.'}
      }),
    tool('optimize_build',
      'Compare socketed support combinations, reallocate passive points or optimize both on the same isolated BD. Use parentHandle from optimize_loadout or a previous revision. For SkillDPS supply the group ID. For sustained mana set minimum.ManaBalance=0. budget is NEW passive points only. Lock core nodes. Returns rechecked revision handles.',
      {parentHandle:str,objective:options.objective,groupId:str,budget,locked:numbers,targets:numbers,
        refundCount:{type:'integer',minimum:0,maximum:5},supports:{type:'boolean'},
        supportOptions:{type:'array',minItems:1,maxItems:4,description:'For real support replacements supply up to 4 alternative sets, each 1–2 swaps. Use list_build_gems for 1-based indices and search_entities for exact support names or IDs. Level 1, quality 0. Set supports=true.',
          items:{type:'array',minItems:1,maxItems:2,items:{type:'object',properties:{index:{type:'integer',minimum:1},skill:str},required:['index','skill'],additionalProperties:false}}},
        minimum:{type:'object',properties:Object.fromEntries([...metrics,'ManaBalance','FireResist','ColdResist','LightningResist','ChaosResist','SpiritUnreserved'].map(key=>[key,{type:'number'}])),additionalProperties:false}},
      ['objective','budget','supports'],async a=>{
        const {objective,budget:points,supports,parentHandle='base',locked=[],targets=[],refundCount=0,minimum={}}=a
        if(a.groupId!==undefined&&typeof a.groupId!=='string')return {error:'invalid_arguments'}
        let group:string=a.groupId??(revisionGroups.get(String(parentHandle))||(build.damageBasis?.startsWith('group:')?build.damageBasis.slice(6):''))
        if(!valid(parentHandle)||!valid(objective)||!metrics.includes(objective)||typeof group!=='string'||
          !keys(locked)||!keys(targets)||typeof supports!=='boolean'||typeof points!=='number'||!Number.isInteger(points)||points<0||points>150||
          typeof refundCount!=='number'||!Number.isInteger(refundCount)||refundCount<0||refundCount>5||
          !minimum||typeof minimum!=='object'||Array.isArray(minimum)||Object.entries(minimum).some(([k,v])=>
            ![...metrics,'ManaBalance','FireResist','ColdResist','LightningResist','ChaosResist','SpiritUnreserved'].includes(k)||!Number.isFinite(v)))return {error:'invalid_arguments'}
        const xml=await resolveParent(parentHandle)
        if(!xml)return invalidRevision('parentHandle',parentHandle)
        const floors={...minimum} as Record<string,number>
        const inherited=revisionFloors.get(parentHandle)
        if(inherited?.SkillDPS!==undefined&&group!==revisionGroups.get(parentHandle))return {error:'basis_mismatch',hint:'Keep the parent skill for its DPS floor or start a fresh comparison from base.'}
        for(const [key,n] of Object.entries(inherited??{}))floors[key]=Math.max(floors[key]??n,n)
        const prior=history.get(parentHandle)!
        if(prior.some(s=>s.kind==='mode'&&s.mode!=='COMBAT'))return {error:'basis_mismatch'}
        if((supports||objective==='SkillDPS')&&!group&&build.damageBasis!=='full')
          group=(await selectBasis(xml))?.groupId||''
        if((supports||objective==='SkillDPS')&&!group)return {error:'damage_basis_missing',choices:skillChoices(xml,build.weaponSet)}
        if(!supports&&!points&&!refundCount&&!targets.length)return {error:'empty_revision'}
        stage()
        const evaluate=createLab(build,calculate,signal,true)
        const tree=points||refundCount||targets.length?await getTree():undefined
        const alternatives=supports&&catalog&&a.supportOptions!==undefined? supportTrials(xml,group,a.supportOptions,await catalog()):undefined
        if(a.supportOptions!==undefined&&!alternatives)return {error:'invalid_support_options',hint:'Use unique visible catalog support names and distinct existing support sockets in the chosen group. A family may appear only once.'}
        const result=await optimizeBuild({...build,xml},{objective,budget:points,group,locked,targets,supports,alternatives,refundCount,minimum:floors},tree,x=>evaluate(x,group),signal)
        signal.throwIfAborted()
        const plans=result.plans.flatMap(p=>{
          const steps=[...prior,...p.steps]
          if(steps.length>32||versions.size>=40)return []
          const handle='revision-'+(project.plans.length+1)
          const refunds=p.steps.flatMap(s=>s.kind==='tree'?s.refunds:[])
          revisionGroups.set(handle,group)
          revisionFloors.set(handle,floors)
          versions.set(handle,p.xml)
          history.set(handle,steps)
          project.plans.push({target:handle,before:result.before,after:p.after,steps,objective,groupId:group,mode:'COMBAT',path:p.path,refunds,tested:result.tested})
          return [{handle,path:p.path,refunds,gems:p.steps.filter(s=>s.kind==='gem'),changes:compareMetrics(result.before,p.after).filter(d=>d.key===objective||d.key==='ManaBalance'||d.delta)}]
        })
        const preexistingSpirit=(result.before.SpiritUnreserved??0)<0&&result.invalid.includes('spirit')
        return {parentHandle,objective,group,minimum:floors,
          ...(preexistingSpirit?{baselineSpirit:result.before.SpiritUnreserved,
            limitation:'Spirit is already negative on the parent. Report the pre-existing resource deficit. A rejected candidate does not establish damage loss or the absence of a better path.'}:{}),
          supportTrials:result.supportTrials,tested:result.tested,invalid:result.invalid,rejected:result.rejected,plans,scope:alternatives?'sampled catalog replacements, verified against applied PoB effects':'sampled, socketed supports only'}
      }),
    tool(
      'resolve_damage_basis',
      'List candidate skills and trial DPS. Returned basisHandle selects damage, never a baseline. Use parent for the build and groupId for the skill. Inferred selection is provisional.',
      { groupId: str, parentHandle: str, scope: { enum: ['single', 'full', 'highest'] } },
      [],
      async (a) => {
        const parent = a.parentHandle ?? 'base'
        if (!valid(parent) || !await resolveParent(parent))return invalidRevision('parentHandle',parent)
        if (!['single', 'full', 'highest'].includes(String(a.scope ?? 'single')))
          return { error: 'invalid_basis' }
        const xml = versions.get(parent)!
        const mode = history
          .get(parent)!
          .reduce<'COMBAT' | 'UNBUFFED'>((m, s) => (s.kind === 'mode' ? s.mode : m), 'COMBAT')
        const choices = skillChoices(xml, build.weaponSet)
        if (a.groupId !== undefined && !choices.some((c) => c.id === a.groupId)) return { error: 'unknown_skill_group' }
        stage()
        const confirmed = a.groupId === undefined && a.scope === undefined ? build.damageBasis : undefined
        const inferred = !confirmed && !a.groupId && a.scope!=='full' ? await selectBasis(xml,mode,'',a.scope==='highest') : undefined
        const selected = typeof a.groupId === 'string' ? a.groupId : (confirmed?.slice(6) ?? inferred?.groupId ?? '')
        const full = a.scope === 'full' || confirmed === 'full'
        if (full && selected) return { error: 'ambiguous_scope' }
        const values = await check(xml, selected, mode),
          info = damageEvidence(values)
        const objective = full ? 'FullDPS' : 'SkillDPS'
        const ready = (full || !!selected) && Number(values[objective]) > 0
        const basisHandle = ready ? 'basis-' + (bases.size + 1) : undefined
        if (basisHandle) bases.set(basisHandle, { parent, group: selected, mode, objective })
        return {
          status: ready ? 'trial' : !selected && !full ? 'needs_choice' : 'missing_damage',
          basisHandle,
          autoBasis:inferred,groupId:selected,
          mode,
          weaponSet: build.weaponSet,
          objective,
          parent,
          choices: choices.slice(0, 20),
          values,
          actor: info?.actor,
          source: info?.source,
          minion: info?.minion,
          contributors: info?.contributors
            .slice(0, 20)
            .map(({ name, groupId, dps, count, trigger, kind }) => ({ name, groupId, dps, count, trigger, kind })),
        }
      },
    ),
    plan(
      'evaluate_passive_path',
      'Verify a route to ordered target node IDs in the shared point pool. Return PoB results.',
      ['budget', 'targets'],
    ),
    passiveTool, growthTool, refundTool,
    plan(
      'preview_plan_revision',
      'Branch from base or parentHandle. Use ordered operations to combine passives (base route handle), gem (groupId, 1-based index, enabled), item (revealed library id and slot), mode. Or pass targets, budget and refunds directly. Preview only.',
      [],
    ),
    tool(
      'compare_plan_revisions',
      'Compare 1-3 revisions in one mode and skill. Verify expectations against baseline: up/down/flat use absolute tolerance, atLeast/atMost require absolute threshold. Unknown never passes.',
      { expectations:{type:'array',minItems:1,maxItems:10,items:{type:'object',additionalProperties:false,required:['metric','direction'],properties:{
        metric:{enum:verificationMetrics},direction:{enum:['up','down','flat','atLeast','atMost']},threshold:{type:'number'},tolerance:{type:'number',minimum:0}
      }}},
        baselineHandle: {...str,description:'Original build: omit this field or use base. A verified revision may be used for incremental changes. Never pass a basisHandle.'},
        revisionHandles: {...numbers,minItems:1,maxItems:3,description:'One to three returned build handles such as revision-1. Never node IDs, damage bases or listing IDs.'}, groupId: str, mode: { enum: ['COMBAT', 'UNBUFFED'] } },
      ['revisionHandles'],
      async (a) => {
        const expected=(a.expectations??[]) as Prediction[]
        if(!Array.isArray(expected)||expected.length>10||expected.some(x=>!x||!verificationMetrics.includes(x.metric)||
          !['up','down','flat','atLeast','atMost'].includes(x.direction)||
          (['atLeast','atMost'].includes(x.direction)?!Number.isFinite(x.threshold)||x.tolerance!==undefined:
          x.threshold!==undefined||(x.tolerance!==undefined&&(!Number.isFinite(x.tolerance)||x.tolerance<0)))))return {error:'invalid_expectations'}
        const base = a.baselineHandle===undefined?'base':a.baselineHandle
        if(Array.isArray(a.revisionHandles)&&a.revisionHandles.length>3)return {error:'too_many_revisions',limit:3,hint:'Compare up to 3 per batch using the same baseline.'}
        if(!keys(a.revisionHandles,3)||!a.revisionHandles.length)return {error:'invalid_arguments',field:'revisionHandles'}
        if(!valid(base)||!await resolveParent(base))return invalidRevision('baselineHandle',base)
        for(const [index,handle] of a.revisionHandles.entries()){
          if(!await resolveParent(handle))return invalidRevision('revisionHandles['+index+']',handle)
        }
        const groups=new Set(a.revisionHandles.map(h=>revisionGroups.get(h)).filter(Boolean))
        if(groups.size>1&&!a.groupId)return {error:'basis_mismatch',hint:'Specify one groupId to recalculate all copies.'}
        const group = a.groupId ?? [...groups][0] ?? (build.damageBasis?.slice(6) || (build.damageBasis==='full'?'':(await selectBasis(build.xml))?.groupId??''))
        if(typeof group!=='string')return {error:'invalid_arguments',field:'groupId'}
        stage()
        const mode = a.mode ?? 'COMBAT'
        if (mode !== 'COMBAT' && mode !== 'UNBUFFED') return { error: 'invalid_mode' }
        const baseline = await check(versions.get(base)!, group, mode)
        const result = []
        for (const id of a.revisionHandles){
          const next=await check(versions.get(id)!, group, mode)
          const checks=expected.map(x=>verifyPrediction(baseline,next,x))
          result.push({id,changes:compareMetrics(baseline,next),...(checks.length?{checks,verified:checks.every(c=>c.status==='pass')}:{})})
        }
        return { result, mode,baselineHandle:base,groupId:group,weaponSet:build.weaponSet }
      },
    ),
    tool(
      'capture_equipment',
      'Prepare a local image. Specify equipped slots OR 1-4 skillGroups (XML group IDs) for a gem and support chart. No file or image leaves the device.',
      { slots: {...numbers,minItems:1,maxItems:96}, skillGroups: {...numbers,minItems:1,maxItems:4} },
      [],
      async (a) => {
        if (a.skillGroups !== undefined) {
          const available = new Set(
            parseSkillsXml(build.xml)
              .groups.filter((g) => g.gems.length)
              .map((g) => g.id),
          )
          if (
            a.slots !== undefined ||
            !keys(a.skillGroups, 4) ||
            !a.skillGroups.length ||
            a.skillGroups.some((id) => !available.has(id))
          )
            return { error: 'unknown_skill_group' }
          return asset({ kind: 'skills', groups: [...new Set(a.skillGroups)] })
        }
        const ids = build.slots?.filter((s) => s.raw).map((s) => s.name) || []
        const slots = a.slots ?? ids
        if (!keys(slots, 96) || !slots.length || slots.some((s) => !ids.includes(s))) return { error: 'unknown_slot' }
        return asset({ kind: 'equipment', slots })
      },
    ),
    tool(
      'capture_passive_tree',
      'Prepare whole tree, allocated tree or a crop around node IDs.',
      { nodes: numbers, whole: { type: 'boolean' } },
      [],
      async (a) => {
        const data = await getTree()
        const nodes = a.nodes ?? []
        if (!keys(nodes) || nodes.some((n) => !Object.prototype.hasOwnProperty.call(data.nodes, n)))
          return { error: 'unknown_node' }
        return asset({ kind: 'tree', nodes, whole: a.whole === true })
      },
    ),
    tool(
      'annotate_asset',
      'Add one numbered callout to an anchor in a previous asset.',
      { assetHandle: str, anchor: str, label: str },
      ['assetHandle', 'anchor', 'label'],
      async (a) => {
        const img = valid(a.assetHandle) && assets.get(a.assetHandle)
        if (
          !img ||
          !valid(a.anchor) ||
          !valid(a.label) ||
          !(img.nodes || img.slots || img.groups || []).includes(a.anchor)
        )
          return { error: 'invalid_anchor' }
        return asset({ ...img, marks: [...(img.marks || []), { anchor: a.anchor, label: a.label }] })
      },
    ),
    tool(
      'compose_build_story',
      'Create editable local teaching sections from confirmed evidence. Do not invent numbers.',
      {
        sections: {
          type: 'array',
          maxItems: 12,
          items: {
            type: 'object',
            properties: { title: str, body: { type: 'string', maxLength: 800 }, assetHandle: str },
            required: ['title', 'body'],
            additionalProperties: false,
          },
        },
      },
      ['sections'],
      async (a) => {
        if (!Array.isArray(a.sections) || !a.sections.length || a.sections.length > 12)
          return { error: 'invalid_sections' }
        const slides: StorySlide[] = []
        for (const s of a.sections) {
          if (!s || !valid(s.title) || !valid(s.body, 800) || (s.assetHandle && !assets.has(s.assetHandle)))
            return { error: 'invalid_section' }
          slides.push({
            id: String(slides.length + 1),
            title: s.title,
            body: s.body,
            notes: '',
            image: assets.get(s.assetHandle),
          })
        }
        return doc(slides, 'story')
      },
    ),
    ...['revise_story_section', 'revise_build_slide'].map((name) =>
      tool(
        name,
        'Revise a single section of a previously returned draft.',
        { handle: str, id: str, title: str, markNodes:numbers, body: { type: 'string', maxLength: 800 } },
        ['handle', 'id', 'body'],
        async (a) => {
          const slides = valid(a.handle) && docs.get(a.handle)
          const body = a.body,
            title = a.title
          if (
            !slides ||
            !slides.some((s) => s.id === a.id && !s.locked) ||
            !valid(body, 800) ||
            (title !== undefined && !valid(title))
          )
            return { error: 'invalid_section' }
          const nodes=a.markNodes
          if(nodes&&(!keys(nodes,3)||!nodes.length||!nodes.every(id=>readTree(build.xml).nodes.includes(id))||slides.find(s=>s.id===a.id)?.image?.kind!=='tree'))return {error:'invalid_marks'}
          return doc(
            slides.map((s) => (s.id === a.id ? { ...s, notes:body,...(keys(nodes,3)?{image:{kind:'tree' as const,nodes,marks:nodes.map((anchor:string)=>({anchor,label:'#'+anchor}))}}:{}), title: typeof title === 'string' ? title : s.title, body } : s)),
            name.includes('slide') ? 'deck' : 'story',
          )
        },
      ),
    ),
    tool(
      'compose_build_deck',
      'Prepare an editable PPT draft from a story. The player previews and exports locally.',
      { storyHandle: str },
      ['storyHandle'],
      async (a) => {
        const slides = valid(a.storyHandle) && docs.get(a.storyHandle)
        return slides
          ? doc(
              slides.map((s) => ({ ...s, notes: s.notes || s.body })),
              'deck',
            )
          : { error: 'unknown_story' }
      },
    ),
  ]
}
