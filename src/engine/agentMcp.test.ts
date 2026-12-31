import { it, expect, vi } from 'vitest'
import { AgentMcp } from '../../electron/agent/agentMcp'
it('keeps snapshot calculations scoped to the approved client without exposing XML',async()=>{
  const calculate=vi.fn().mockResolvedValue({success:true,data:{Life:123}})
  const service=new AgentMcp(async()=>({items:[]}),calculate)
  try{
    const readOnly=await service.grant('read')
    const approved=await service.grant('trial',{name:'PRIVATE_NAME',xml:'<PathOfBuilding2><Build/></PathOfBuilding2>',revision:1,weaponSet:1,configOverrides:{}})
    const call=async(grant:typeof approved,args:object={})=>(await fetch(grant.url,{method:'POST',headers:{Authorization:'Bearer '+grant.token},body:JSON.stringify({id:1,jsonrpc:'2.0',method:'tools/call',params:{name:'calculate_snapshot',arguments:args}})})).json()
    expect((await call(readOnly)).result.isError).toBe(true)
    expect((await call(approved,{groupId:'missing'})).result.isError).toBe(true)
    expect(calculate).not.toHaveBeenCalled()
    const response=JSON.stringify(await call(approved))
    expect(response).toContain('123')
    expect(response).not.toMatch(/PathOfBuilding|PRIVATE_NAME/)
    service.revoke(approved.id)
    await expect(call(approved)).rejects.toThrow()
    expect(calculate).toHaveBeenCalledOnce()
  }finally{service.clear()}
})
it('cancels pending authorization on sign out', async () => {
  const service = new AgentMcp(async () => ({ items: [] }), vi.fn())
  const pending = service.grant('old account')
  service.clear()
  await expect(pending).rejects.toThrow('cancelled')
  expect(service.list()).toEqual([])
})
it('keeps MCP opt-in, isolated, restricted and revocable', async () => {
  const service = new AgentMcp(async () => ({ items: [] }), vi.fn())
  expect(service.list()).toHaveLength(0)
  try {
    const a = await service.grant('test')
    const b = await service.grant('other')
    expect(JSON.stringify(service.list())).not.toContain(a.token)
    const call = (method: string, token = a.token, params = {}) =>
      fetch(a.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
      })
    expect((await call('tools/list', b.token)).status).toBe(403)
    const stream=await fetch(a.url,{headers:{Authorization:'Bearer '+a.token}})
    expect(stream.status).toBe(405)
    expect(stream.headers.get('Allow')).toBe('POST')
    const result = await (await call('tools/list')).json()
    expect(result.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'search_entities',
      'get_entity',
      'get_related_entities',
    ])
    expect((await (await call('tools/call', a.token, { name: 'write_build' })).json()).result.isError).toBe(true)
    service.revoke(a.id)
    await expect(call('tools/list')).rejects.toThrow()
    expect(service.list()).toHaveLength(1)
  } finally {
    service.clear()
  }
})
