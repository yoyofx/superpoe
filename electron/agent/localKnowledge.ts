import { defineAgentTool } from '../../src/agent/core/toolRegistry.js'
import { entityKinds, type CatalogQuery, type CatalogReader, type CatalogItem } from '../../src/types/agentKnowledge.js'

const short = { type: 'string', minLength: 1, maxLength: 100 }
const limit = { type: 'integer', minimum: 1, maximum: 12 }
const fields = ['names', 'stats', 'tags', 'source', 'recipe', 'description', 'currency','skill','modifier']
const isText = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 100
export function knowledgeTools(
  read: CatalogReader,
  signal: AbortSignal,
  publish: () => void,
  cite: (row: CatalogItem, handle:string, preferred:boolean) => void,
  includeSourceChecks=false,
) {
  const refs = new Map<string, CatalogItem['ref']>()
  const handles = new Map<string, string>()
  const facts=new Map<string,{source:string;version:string;kind:string;id:string}>()
  const add = (
    name: string,
    description: string,
    properties: Record<string, unknown>,
    required: string[],
    parse: (args: Record<string, unknown>) => CatalogQuery | undefined,
  ) =>
    defineAgentTool(
      { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
      (args) => {
        if (Object.keys(args).some((k) => !Object.prototype.hasOwnProperty.call(properties, k))) return
        if (
          args.limit !== undefined &&
          (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 12)
        )
          return
        if (args.cursor !== undefined && !isText(args.cursor)) return
        return parse(args)
      },
      async (query) => {
        signal.throwIfAborted()
        publish()
        let answer = await read(query, signal)
        if(answer.error==='catalog_unavailable'&&!signal.aborted){
          await new Promise(resolve=>setTimeout(resolve,650))
          signal.throwIfAborted()
          answer=await read(query,signal)
        }
        signal.throwIfAborted()
        if (answer.error) return { error: answer.error }
        const items = answer.items.slice(0, 12).map((row, i) => {
          const key = JSON.stringify([row.ref.source, row.ref.kind, row.ref.version, row.ref.id])
          const ref = handles.get(key) ?? 'entity-' + (refs.size + 1)
          handles.set(key, ref)
          refs.set(ref, row.ref)
          if(includeSourceChecks)facts.set(ref,{source:row.ref.source,version:row.ref.version,kind:row.ref.kind,id:row.ref.id})
          cite(row,ref,query.op === 'detail' || i < 2)
          return {
            ...row,
            ref,
            entityId: row.ref.id,
            ...(includeSourceChecks?{provenance:{source:row.ref.source,version:row.ref.version,kind:row.ref.kind,scope:'catalog_definition',engineVerified:false}}:{}),
            kind: row.ref.kind,
            source: row.ref.source,
            version: row.ref.version,
          }
        })
        return { items, nextCursor: answer.nextCursor, unresolved: answer.unresolved }
      },
    )
  const page = { limit, cursor: short }
  return [
    ...(includeSourceChecks?[defineAgentTool({
      name:'check_mechanism_sources',
      description:'Audit previously retrieved catalog refs before drawing a mechanic conclusion. Compares provenance and versions, not engine behaviour. Player observations are separate from measured results.',
      parameters:{type:'object',additionalProperties:false,required:['refs'],properties:{
        refs:{type:'array',minItems:1,maxItems:8,uniqueItems:true,items:short},version:short
      }}
    },args=>{
      if(!Array.isArray(args.refs)||!args.refs.length||args.refs.length>8||new Set(args.refs).size!==args.refs.length||
        !args.refs.every(isText)||(args.version!==undefined&&!isText(args.version)))return
      return {refs:args.refs,version:args.version}
    },async({refs,version})=>{
      signal.throwIfAborted()
      const evidence=refs.map(ref=>({ref,definition:facts.get(ref)}))
      if(evidence.some(e=>!e.definition))return {error:'unknown_reference'}
      const versions=new Set(evidence.map(e=>e.definition!.version))
      return {evidence,requestedVersion:version,versionStatus:versions.size>1?'mixed':
        !version?'not_checked':versions.has(version)?'match':'mismatch',
        engineEffect:'unverified',inGameEffect:'unverified',
        limitation:'Definitions do not prove a simulated effect. Cite observation separately from simulation and inference. Do not combine values across versions.'}
    })]:[]),
    add(
      'search_entities',
      'Find local PoE2 definitions first. Use short names, IDs or aliases. entityId is the public ID. Use ref for follow-up tools in this turn.',
      {
        query: short,
        kind: { enum: entityKinds },
        source: { enum: ['pob', 'supplement', 'poe2db'] },
        version: short,
        ...page,
      },
      ['query'],
      (a) => {
        if (
          !isText(a.query) ||
          (a.kind !== undefined && !entityKinds.some((k) => k === a.kind)) ||
          (a.source !== undefined && !['pob', 'supplement', 'poe2db'].some((k) => k === a.source)) ||
          (a.version !== undefined && !isText(a.version))
        )
          return
        return { ...a, op: 'search', query: a.query.trim() } as CatalogQuery
      },
    ),
    add(
      'get_entity',
      'Read one verified local entity. Recipe slots preserve order and repeats. Currency effects are source-specific. An empty list means unknown usage. Check related entities for more details.',
      { ref: short, fields: { type: 'array', items: { enum: fields }, maxItems: fields.length } },
      ['ref'],
      (a) => {
        const ref = isText(a.ref) && refs.get(a.ref)
        if (
          !ref ||
          (a.fields !== undefined &&
            (!Array.isArray(a.fields) || a.fields.length > fields.length || !a.fields.every((k) => fields.includes(k))))
        )
          return
        return { op: 'detail', ref, fields: a.fields as string[] | undefined }
      },
    ),
    add(
      'get_related_entities',
      'Look up one hop of linked sources, passive neighbors or mentions. Links alone do not prove compatibility.',
      { ref: short, direction: { enum: ['in', 'out'] }, relation: short, ...page },
      ['ref'],
      (a) => {
        const ref = isText(a.ref) && refs.get(a.ref)
        if (
          !ref ||
          (a.direction !== undefined && a.direction !== 'in' && a.direction !== 'out') ||
          (a.relation !== undefined && !isText(a.relation))
        )
          return
        return { ...a, op: 'links', ref } as CatalogQuery
      },
    ),
  ]
}
