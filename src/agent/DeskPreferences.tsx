import {depthFor,levels} from './core/thinking'
import { useRef, useEffect, useState } from 'react'
import type { AgentPolicy, AgentGrant, AgentBuildSnapshot } from '@/types/agent'
const preferenceKey = (owner?: string) => 'superpoe.agent.preferences.v1' + (owner ? '.' + owner : '')
export type DeskPolicy = AgentPolicy & { market: 'global' | 'cn'; damage: 'ask' | 'single' | 'full' }
export const defaults: DeskPolicy = {
  market: 'global',
  damage: 'ask',
  mode: 'auto',
  goal: 'balanced',
  budget: 0,
  currency: 'divine',
  history: true,
  online: true,
  library: true,
}
export function readPreferences(owner?: string): DeskPolicy {
  try {
    const p = JSON.parse(localStorage.getItem(preferenceKey(owner)) || 'null')
    if (
      !p ||
      !['local', 'auto', 'fast', 'deep'].includes(p.mode) ||
      !['balanced', 'damage', 'survival', 'cost'].includes(p.goal) ||
      !['exalted', 'chaos', 'divine'].includes(p.currency) ||
      !Number.isFinite(p.budget) ||
      p.budget < 0 ||
      p.budget > 1000000
    )
      return defaults
    return {
      ...defaults,
      online: p.online !== false,
      library: p.library !== false,
      history: p.history !== false,
      market: p.market === 'cn' ? 'cn' : 'global',
      damage: ['single', 'full'].includes(p.damage) ? p.damage : 'ask',
      mode: p.mode,
      depth:p.mode==='local'&&levels.includes(p.depth)?p.depth:depthFor(p),
      goal: p.goal,
      budget: p.budget,
      currency: p.currency,
    }
  } catch {
    return defaults
  }
}
export function saveDepth(owner:string|undefined,policy:DeskPolicy){
  localStorage.setItem(preferenceKey(owner),JSON.stringify({...readPreferences(owner),mode:policy.mode,depth:policy.depth}))
  window.dispatchEvent(new Event('agent-preferences-changed'))
}
export function Preferences({
  owner,
  policy,
  change,
  close,
  snapshot,
}: {
  owner?: string
  snapshot: () => AgentBuildSnapshot | undefined
  policy: DeskPolicy
  change: (p: DeskPolicy) => void
  close: () => void
}) {
  const key = preferenceKey(owner)
  const bridge = window.pob2Agent
  const [clients, setClients] = useState<AgentGrant[]>([])
  const [name, setName] = useState('')
  const [scope, setScope] = useState(false)
  const [grant, setGrant] = useState<AgentGrant & { token: string }>()
  const [issue, setIssue] = useState('')
  const refresh = () => bridge?.listClients?.().then(setClients, () => setIssue('无法获取授权'))
  useEffect(() => {
    void refresh()
  }, [])
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function set(value: Partial<DeskPolicy>) {
    if ('online' in value || 'library' in value || 'history' in value) {
      try {
        localStorage.setItem(key, JSON.stringify({ ...readPreferences(owner), ...value }))
        window.dispatchEvent(new Event('agent-preferences-changed'))
      } catch { setIssue('未能保存偏好，本次工作台仍可使用') }
    }
    change({ ...policy, ...value })
  }
  return (
    <dialog ref={ref} className="desk-prefs" onCancel={close}>
      <h2>分析偏好与权限</h2>
      <label>
        优化目标
        <select value={policy.goal} onChange={(e) => set({ goal: e.target.value as AgentPolicy['goal'] })}>
          <option value="balanced">综合表现</option>
          <option value="damage">输出</option>
          <option value="survival">生存</option>
          <option value="cost">性价比</option>
        </select>
      </label>
      <label>
        预算上限
        <input
          type="number"
          min={0}
          max={1000000}
          placeholder="不限"
          value={policy.budget || ''}
          onChange={(e) => set({ budget: Math.max(0, Math.min(1000000, Number(e.target.value))) })}
        />
        <select value={policy.currency} onChange={(e) => set({ currency: e.target.value as AgentPolicy['currency'] })}>
          <option value="divine">神圣石</option>
          <option value="exalted">崇高石</option>
          <option value="chaos">混沌石</option>
        </select>
      </label>
      <label>
        预算试算区服
        <select value={policy.market} onChange={(e) => set({ market: e.target.value as DeskPolicy['market'] })}>
          <option value="global">国际服</option>
          <option value="cn">国服</option>
        </select>
      </label>
      <label>
        输出规划偏好
        <select value={policy.damage} onChange={(e) => set({ damage: e.target.value as DeskPolicy['damage'] })}>
          <option value="ask">每次选择</option>
          <option value="single">单技能</option>
          <option value="full">Full DPS</option>
        </select>
      </label>
      <details>
        <summary>逐项清除已保存的偏好</summary>
        <p>清除后使用默认值，不影响已发送的消息和已打开的实验。</p>
        {(['mode', 'goal', 'budget', 'market', 'damage'] as const).map((k) => (
          <button
            key={k}
            onClick={() => {
              try {
                const old = readPreferences(owner)
                const patch = { [k]: defaults[k], ...(k==='mode'?{depth:undefined}:{}), ...(k === 'budget' ? { currency: defaults.currency } : {}) }
                const { mode, depth, goal, budget, currency, market, damage, online, library, history } = { ...old, ...patch }
                localStorage.setItem(key, JSON.stringify({ mode, depth, goal, budget, currency, market, damage, online, library, history }))
                set(patch)
                setIssue('已恢复默认值')
              } catch {
                setIssue('无法清除该项偏好')
              }
            }}
          >
            清除{{ mode: '分析模式', goal: '目标', budget: '预算', market: '区服', damage: '输出偏好' }[k]}
          </button>
        ))}
      </details>
      <h3>对话工具与历史 · 自动保存</h3>
      {(['online', 'library', 'history'] as const).map((k) => (
        <label key={k}>
          {
            {
              online: '联网查资料、搜索官方集市与读取最近查价',
              library: '查找本地装备库',
              history: '带上同一上下文的近期对话',
            }[k]
          }
          <input type="checkbox" checked={policy[k]} onChange={(e) => set({ [k]: e.target.checked })} />
        </label>
      ))}
      <p>
        提问后直接发送问题和工具摘要。仅本地模式不调用模型。游戏内快捷提问沿用联网偏好，不附带历史和装备库。
      </p>
      {bridge?.grantClient && (
        <details>
          <summary>外部工具 MCP · {clients.length} 项授权</summary>
          <p>仅限本机，每项授权有效一小时，最多 300 次请求。令牌只展示一次，持有人可检索游戏资料。退出程序会撤销。</p>
          <label>
            客户端
            <input maxLength={64} placeholder="客户端名称" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            同时授权当前快照试算
            <input type="checkbox" checked={scope} onChange={(e) => setScope(e.target.checked)} />
          </label>
          <button
            disabled={!name.trim()}
            onClick={async () => {
              const build = scope ? snapshot() : undefined
              if (scope && !build) return setIssue('请先打开或固定构筑')
              if (!confirm('允许 ' + name + ' 检索游戏知识库' + (build ? '并试算「' + build.name + '」' : '') + '？'))
                return
              try {
                setIssue('')
                setGrant(await bridge.grantClient(name, build))
                setName('')
                await refresh()
              } catch {
                setIssue('授权失败，请检查客户端数量或连接')
              }
            }}
          >
            授权新客户端
          </button>

          {grant && (
            <textarea
              aria-label="MCP 连接信息"
              readOnly
              style={{ width: '100%' }}
              rows={4}
              value={grant.url + '\nAuthorization: Bearer ' + grant.token}
            />
          )}
          {clients.map((c) => (
            <label key={c.id}>
              {c.name} · {c.snapshot || '仅资料'} · {new Date(c.expires).toLocaleTimeString()} 到期
              <button
                onClick={async () => {
                  await bridge.revokeClient(c.id)
                  if (grant?.id === c.id) setGrant(undefined)
                  await refresh()
                }}
              >
                撤销
              </button>
            </label>
          ))}
        </details>
      )}
      {issue && <p role="alert">{issue}</p>}
      <footer>
        <button
          onClick={() => {
            try {
              localStorage.removeItem(key)
              window.dispatchEvent(new Event('agent-preferences-changed'))
            } catch {
              return setIssue('无法清除偏好')
            }
            change(defaults)
          }}
        >
          清除偏好
        </button>
        <button
          onClick={() => {
            const { mode, depth, goal, budget, currency, market, damage, online, library, history } = policy
            try {
              localStorage.setItem(key, JSON.stringify({ mode, depth, goal, budget, currency, market, damage, online, library, history }))
            } catch {
              return setIssue('无法保存偏好，请检查磁盘空间')
            }
            close()
          }}
        >
          记住偏好
        </button>
        <button className="desk-primary" onClick={close}>
          完成
        </button>
      </footer>
    </dialog>
  )
}
