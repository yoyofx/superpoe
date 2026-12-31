import { readdir,readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { planAffixes,type AffixRule } from '../src/engine/buildOptimization.js'

// Only read the shipped data. All IDs are looked up, never used as paths or Lua.
async function loadRules(root:string){
  const bases=new Map<string,string[]>()
  const rules=new Map<string,AffixRule & {stats:string}>()
  const dir=join(root,'Bases')
  for(const file of await readdir(dir)){
    if(!file.endsWith('.lua'))continue
    const data=await readFile(join(dir,file),'utf8')
    for(const block of data.split('itemBases[').slice(1)){
      const name=block.match(/\bname = "([^"]+)"/)?.[1]
      const tags=block.match(/\btags = \{([^}]*)\}/)?.[1]
      if(name&&tags)bases.set(name.toLowerCase(),[...tags.matchAll(/(\w+) = true/g)].map(m=>m[1]))
    }
  }
  for(const line of (await readFile(join(root,'ModItem.lua'),'utf8')).split('\n')){
    const m=line.match(/\["([^"]+)"\] = \{ type = "(Prefix|Suffix)", affix = "[^"]*", (.*?), statOrder = \{.*?\}, level = (\d+), group = "([^"]+)", weightKey = \{([^}]*)\}, weightVal = \{([^}]*)\}/)
    if(!m)continue
    const [,id,type,stats,level,group,keys,values]=m
    const weights=values.split(',').map(v=>v.trim()).filter(Boolean).map(Number)
    const labels=[...keys.matchAll(/"([^"]+)"/g)].map(v=>v[1])
    if(labels.length!==weights.length||!weights.every(Number.isFinite))continue
    rules.set(id,{id,stats,type,group,level:Number(level),weights:labels.map((k,i)=>[k,weights[i]])})
  }
  const exclusive=new Map<string,{group:string;level:number}>()
  for(const line of (await readFile(join(root,'ModItemExclusive.lua'),'utf8')).split('\n')){
    const m=line.match(/\["([^"]+)"\] = \{ .*?level = (\d+), group = "([^"]+)"/)
    if(m)exclusive.set(m[1],{group:m[3],level:Number(m[2])})
  }
  return {bases,rules,exclusive}
}
export function createCraftPlanner(root:string){
  let catalog:ReturnType<typeof loadRules>|undefined
  return async(base:string,level:number,existing:string[],targets:string[])=>{
    const {bases,rules,exclusive}=await(catalog??=loadRules(root).catch(e=>{catalog=undefined;throw e}))
    const tags=bases.get(base.trim().toLowerCase())
    if(!tags)return {error:'unknown_base',hint:'Use the exact English base from the local catalog.'}
    const special=[...existing,...targets].flatMap(id=>{
      const key=id.replace(/^ModItemExclusive:/,'')
      const row=exclusive.get(key)
      return row&&!rules.has(key)?[{id,...row,reasons:['exclusive_pool']}]:[]
    })
    if(special.length)return {base,level,feasible:false,checks:special,source:'PoB2 Data/ModItemExclusive + ModItem',
      scope:'These IDs are absent from the ordinary rare affix pool. This does not exclude a different affix with similar text.'}
    const rows=[...existing,...targets].map(id=>rules.get(id.replace(/^ModItem:/,'')))
    if(rows.some(r=>!r))return {error:'unsupported_modifier',hint:'Use ModItem entityId from search_entities, not a trade stat ID.'}
    const verified=rows.filter(r=>!!r)
    const result=planAffixes(tags,level,verified.slice(0,existing.length),verified.slice(existing.length))
    return {...result,base,level,source:'PoB2 Data/Bases + ModItem',checks:result.checks.map((r,i)=>({...r,stats:verified[i].stats}))}
  }
}
