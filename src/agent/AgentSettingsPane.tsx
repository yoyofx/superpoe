import { useEffect, useRef, useState } from 'react'
import {changeWorkspace,useWorkspaceEnabled} from './workspaceFlag'
import { Cable, Keyboard, LoaderCircle, Settings2, X } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { DEFAULT_AGENT_SHORTCUT, recordAgentShortcut } from './core/shortcut'
import { normalizeAgentModelInput } from './core/modelSettingsInput'
import type { AgentConnectionResult, AgentModelUpdate, AgentSettings, AgentSettingsError, AgentShortcutSettings } from '@/types/agent'
import './agent.css'

const MODEL_FORM_ID = 'agent-model-settings'

type SettingsTab = 'model' | 'shortcut'

export function AgentSettingsDialog({ onClose }: { onClose: () => void }) {
  const { lang } = useTranslation()
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const enabled=useWorkspaceEnabled()
  const [tab, setTab] = useState<SettingsTab>('model')
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose])

  return <div className="modal-backdrop global-settings-backdrop" role="presentation">
    <section className="workflow-dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="agent-settings-title">
      <header className="dialog-header">
        <div className="settings-dialog-heading">
          <span className="settings-dialog-mark" aria-hidden="true"><Settings2 /></span>
          <div><span>{l('AI Workspace', 'AI 工作台', 'AI 工作台', 'AI 작업 공간')}</span>
            <h2 id="agent-settings-title">{l('Assistant settings', '助手设置', '助手設定', '도우미 설정')}</h2></div>
        </div>
        <button className="icon-command" aria-label={l('Close', '关闭', '關閉', '닫기')} onClick={onClose}><X /></button>
      </header>
      <div className="settings-tabs" role="tablist" aria-labelledby="agent-settings-title">
        {(['model', 'shortcut'] as const).map(id => <button key={id} role="tab" aria-selected={tab === id}
          className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
          {id === 'model' ? l('Model connection', '模型连接', '模型連線', '모델 연결') : l('Quick question', '快捷提问', '快捷提問', '빠른 질문')}
        </button>)}
      </div>
      <label style={{display:'flex',alignItems:'center',gap:8,padding:'8px 22px',cursor:'pointer'}}>
       <input type="checkbox" checked={enabled} onChange={()=>{
         if(enabled&&!confirm(l('Disable the workspace? Active tasks stop, temporary drafts are released, and external grants are revoked.','关闭工作台会停止当前任务、释放临时草稿并撤销外部授权。保留历史和助手快捷键，确定关闭？','關閉工作台會停止任務、釋放草稿並撤銷外部授權。確定關閉？','작업을 중지하고 임시 초안과 외부 권한을 삭제할까요?')))return
         try{changeWorkspace(!enabled);onClose()}catch{alert(l('Cannot save settings','无法保存设置','無法儲存設定','설정을 저장하지 못했습니다'))}
       }}/>
       {l('Enable AI Workspace','启用 AI 工作台','啟用 AI 工作台','AI 작업 공간 사용')}
      </label>
      <AgentSettingsPane tab={tab} onClose={onClose} />
    </section>
  </div>
}

function AgentSettingsPane({ onClose, tab }: { onClose: () => void; tab: SettingsTab }) {
  const { lang } = useTranslation()
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const bridge = window.pob2Agent
  const [settings, setSettings] = useState<AgentSettings>()
  const [shortcut, setShortcut] = useState<AgentShortcutSettings>({ enabled: false, accelerator: DEFAULT_AGENT_SHORTCUT })
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [key, setKey] = useState('')
  const [removeKey, setRemoveKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [shortcutStatus, setShortcutStatus] = useState<AgentSettingsError | 'saved'>()
  const [modelStatus, setModelStatus] = useState<AgentConnectionResult | AgentSettingsError>()
  const modelForm = useRef<HTMLFormElement>(null)
  const modelFeedback = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!bridge) return
    let active = true
    void bridge.getSettings().then((value) => {
      if (!active) return
      setSettings(value)
      setShortcut(value.shortcut)
      setBaseUrl(value.model.baseUrl)
      setModel(value.model.model)
    }, () => { if (active) setLoadError(true) })
    return () => { active = false }
  }, [bridge])

  const closeButton = <button type="button" className="secondary-command" onClick={onClose}>{l('Close', '关闭', '關閉', '닫기')}</button>
  if (!bridge || !settings) return <>
    <div className="settings-body">
      <p className="poe-agent-settings-note" role="status">{!bridge
        ? l('Assistant settings require the desktop app.', '请在桌面版中配置助手。', '請在桌面版中設定助手。', '데스크톱 앱에서 도우미를 설정하세요.')
        : loadError ? l('Unable to load settings. Reopen this tab to retry.', '加载失败，请重新打开此标签页重试。', '載入失敗，請重新開啟此分頁再試。', '설정을 불러올 수 없습니다. 탭을 다시 여세요.')
          : l('Loading assistant settings…', '正在加载助手设置…', '正在載入助手設定…', '도우미 설정을 불러오는 중…')}</p>
    </div>
    <footer className="dialog-footer">{closeButton}</footer>
  </>

  const updateShortcut = (value: AgentShortcutSettings) => {
    setShortcut(value)
    setShortcutStatus(undefined)
  }
  const saveShortcut = async () => {
    setBusy(true)
    try {
      const result = await bridge.saveShortcut(shortcut)
      if (result.ok) {
        setSettings(result.settings)
        setShortcut(result.settings.shortcut)
      }
      setShortcutStatus(result.ok ? 'saved' : result.error)
    } catch { setShortcutStatus('storage') } finally { setBusy(false) }
  }
  const modelInput: AgentModelUpdate = { baseUrl, model, apiKey: removeKey ? null : key.trim() || undefined }
  const validated = normalizeAgentModelInput(modelInput)
  const configured = Boolean(settings.model.baseUrl && settings.model.model)
  const hasEdits = baseUrl !== settings.model.baseUrl || model !== settings.model.model || Boolean(key.trim()) || removeKey
  const usesSavedKey = settings.model.hasApiKey && !removeKey && typeof validated !== 'string' && validated.baseUrl === settings.model.baseUrl
  const submitModel = async (test: boolean) => {
    if (busy) return
    if (!test && configured && !hasEdits) {
      onClose()
      return
    }
    modelFeedback.current?.scrollIntoView({ block: 'nearest' })
    if (typeof validated === 'string') {
      setModelStatus(validated)
      const field = validated.endsWith('address') ? 'baseUrl' : validated === 'invalid-key' ? 'apiKey' : 'model'
      const input = modelForm.current?.elements.namedItem(field)
      if (input instanceof HTMLInputElement) input.focus()
      return
    }
    setBusy(true)
    setTesting(test)
    setModelStatus(undefined)
    try {
      if (test) setModelStatus(await bridge.testModel(validated))
      else {
        const result = await bridge.saveModel(validated)
        if (result.ok) { window.dispatchEvent(new Event('agent-settings-updated')); onClose() }
        else setModelStatus(result.error)
      }
    } catch { setModelStatus(test ? 'network' : 'storage') } finally { setBusy(false); setTesting(false) }
  }

  const feedback = {
    'invalid-shortcut': l('Use Ctrl, Alt, or the system key with a letter, number, or function key.', '请用 Ctrl、Alt 或系统键搭配字母、数字或功能键。', '請用 Ctrl、Alt 或系統鍵搭配字母、數字或功能鍵。', 'Ctrl, Alt 또는 시스템 키와 문자, 숫자, 기능 키를 조합하세요.'),
    'shortcut-conflict': l('This shortcut is in use. Try another combination.', '快捷键已被占用，请换一个组合。', '快捷鍵已被佔用，請換一個組合。', '이미 사용 중인 단축키입니다. 다른 조합을 사용하세요.'),
    'missing-address': l('Enter the OpenAI-compatible API address from your provider.', '请填写供应商文档中的 OpenAI 兼容 API 地址。', '請填寫供應商文件中的 OpenAI 相容 API 位址。', '제공업체의 OpenAI 호환 API 주소를 입력하세요.'),
    'invalid-address': l('Enter a complete HTTP or HTTPS API URL without query parameters.', '请输入完整的 HTTP 或 HTTPS API 地址，去掉查询参数。', '請輸入完整的 HTTP 或 HTTPS API 位址，移除查詢參數。', '쿼리 없이 전체 HTTP 또는 HTTPS API 주소를 입력하세요.'),
    'missing-model': l('Enter the exact model ID listed by your provider.', '请填写供应商控制台或文档列出的完整模型 ID。', '請填寫供應商控制台或文件列出的完整模型 ID。', '제공업체가 표시하는 정확한 모델 ID를 입력하세요.'),
    'invalid-model': l('Enter a model ID up to 256 characters on a single line.', '请填写不超过 256 个字符的单行模型 ID。', '請填寫不超過 256 個字元的單行模型 ID。', '모델 ID는 한 줄, 최대 256자까지 입력하세요.'),
    'invalid-key': l('Paste only the API key, without a Bearer prefix or spaces.', '请只粘贴 API Key，去掉 Bearer 前缀和空格。', '請只貼上 API Key，去掉 Bearer 前綴和空格。', 'Bearer 접두사와 공백 없이 API 키만 붙여넣으세요.'),
    'secure-storage': l('Secure key storage is unavailable. Check your system key store.', '无法访问系统安全存储，请检查系统密钥库。', '無法存取系統安全儲存空間，請檢查系統金鑰庫。', '보안 저장소에 접근할 수 없습니다. 시스템 키 저장소를 확인하세요.'),
    storage: l('Unable to save settings. Try again.', '无法保存设置，请重试。', '無法儲存設定，請重試。', '설정을 저장할 수 없습니다. 다시 시도하세요.'),
    ok: l('Connected. The model returned the test tool call.', '连接成功，模型已返回测试工具调用。', '連線成功，模型已傳回測試工具呼叫。', '연결되었습니다. 모델이 테스트 도구 호출을 반환했습니다.'),
    auth: key.trim() || usesSavedKey
      ? l('Authentication failed (HTTP 401 or 403). Check the key and its access to this model.', '鉴权失败（HTTP 401 或 403）。请核对 API Key 和模型权限。', '驗證失敗（HTTP 401 或 403）。請核對 API Key 與模型權限。', '인증에 실패했습니다(HTTP 401 또는 403). API 키와 모델 권한을 확인하세요.')
      : l('The service requires authentication. Enter an API key and test again.', '服务要求鉴权。请填写该供应商的 API Key 后重试。', '服務要求驗證。請填寫該供應商的 API Key 後重試。', '인증이 필요합니다. 제공업체의 API 키를 입력한 후 다시 테스트하세요.'),
    'text-only': l('The model responded with text only. To query build stats, select a model with tool calling and test again.', '模型已连通，但本次只返回了文字。要查询构筑数值，请选用支持 Tool Calling 的模型后重试。', '模型已連通，但這次只傳回文字。要查詢構築數值，請選用支援 Tool Calling 的模型後重試。', '모델이 텍스트만 반환했습니다. 빌드 수치를 확인하려면 도구 호출을 지원하는 모델을 선택하세요.'),
    'rate-limit': l('The service is rate limited. Try again later.', '服务已限流，请稍后重试。', '服務已限流，請稍後重試。', '서비스 호출 제한에 도달했습니다. 잠시 후 다시 시도하세요.'),
    'tool-calling': l('The model did not complete the tool call. Select a model that supports function calling.', '模型未完成工具调用，请选择支持 Tool Calling 的模型。', '模型未完成工具呼叫，請選擇支援 Tool Calling 的模型。', '도구를 호출할 수 없습니다. 함수 호출을 지원하는 모델을 선택하세요.'),
    'endpoint-not-found': l('The service returned HTTP 404. Check the API base URL and exact model ID.', '服务返回 404，请核对兼容接口的服务地址和完整模型 ID。', '服務傳回 404，請核對相容 API 位址與完整模型 ID。', '서비스가 404를 반환했습니다. API 주소와 모델 ID를 확인하세요.'),
    'request-rejected': l('The service rejected the request (HTTP 400 or 422). Check the model ID and tool calling support.', '服务拒绝了请求（HTTP 400 或 422）。请核对模型 ID，确认该接口支持 Tool Calling。', '服務拒絕了請求（HTTP 400 或 422）。請核對模型 ID 與 Tool Calling 支援情況。', '서비스가 요청을 거부했습니다(HTTP 400 또는 422). 모델 ID와 도구 호출 지원을 확인하세요.'),
    timeout: l('No reply within 15 seconds. Check that the service is running and retry.', '15 秒内没有收到回复。请确认服务正在运行，再点测试连接。', '15 秒內未收到回覆。請確認服務正在執行，再測試連線。', '15초 안에 응답하지 않았습니다. 서비스가 실행 중인지 확인하고 다시 테스트하세요.'),
    'service-error': l('The service returned an error. Check the base URL and model name.', '服务返回错误，请检查服务地址和模型名。', '服務傳回錯誤，請檢查服務地址和模型名稱。', '서비스 오류가 발생했습니다. 주소와 모델명을 확인하세요.'),
    network: l('Unable to connect. Check the service address and network.', '连接失败，请检查服务地址和网络。', '連線失敗，請檢查服務地址和網路。', '연결할 수 없습니다. 주소와 네트워크를 확인하세요.'),
  }
  const active = settings.registration === 'active'
  const shortcutMessage = shortcutStatus && shortcutStatus !== 'saved' ? feedback[shortcutStatus]
    : settings.registration === 'conflict' ? feedback['shortcut-conflict']
      : active ? l('Registered', '已注册', '已註冊', '등록됨') : l('Off', '未开启', '未啟用', '꺼짐')

  const stateLabel = hasEdits ? l('Unsaved changes', '修改尚未保存', '修改尚未儲存', '저장되지 않은 변경 사항')
    : configured ? l('Model settings saved', '模型设置已保存', '模型設定已儲存', '모델 설정이 저장됨')
      : l('No model configured', '尚未配置模型', '尚未設定模型', '설정된 모델 없음')
  const testNote = l('Test connection checks tool calling. Save to use this configuration in chat.', '测试连接会检查模型能否调用工具。保存后，配置才会用于提问。', '測試連線會檢查模型能否呼叫工具。儲存後，設定才會用於提問。', '연결 테스트로 모델의 도구 호출을 확인할 수 있습니다. 채팅에 사용하려면 설정을 저장하세요.')
  const detail = testing
    ? l('Waiting for a test tool call. This may take up to 15 seconds.', '正在等待模型返回测试工具调用，最多等待 15 秒。', '正在等待模型傳回測試工具呼叫，最多等待 15 秒。', '테스트 도구 호출을 기다리는 중입니다. 최대 15초 걸릴 수 있습니다.')
    : modelStatus ? feedback[modelStatus] : testNote
  const statusKind = !modelStatus ? 'info' : modelStatus === 'ok' ? 'success' : 'warning'

  return <>
    <div className="settings-body">
    {tab === 'shortcut' ? <section className="settings-section poe-agent-settings">
      <p>{l('Shift + Q is reserved for price checks. Use borderless mode if the panel is hidden in exclusive fullscreen.', 'Shift + Q 为查价器默认快捷键。独占全屏下若无法显示，请切换为无边框窗口。','Shift + Q 為查價器預設快捷鍵。獨佔全螢幕若無法顯示，請切換無邊框視窗。','Shift + Q는 가격 확인 기본 키입니다. 전체 화면에서 보이지 않으면 테두리 없는 창을 사용하세요.')}</p>
      <header><Keyboard /><h3>{l('Global quick question', '全局快捷提问', '全域快捷提問', '전역 빠른 질문')}</h3></header>
      <label className="settings-row settings-toggle-row">
        <span>{l('Enable global shortcut', '启用全局快捷键', '啟用全域快捷鍵', '전역 단축키 사용')}</span>
        <input type="checkbox" checked={shortcut.enabled} disabled={busy} onChange={(event) => updateShortcut({ ...shortcut, enabled: event.target.checked })} />
      </label>
      <label className="settings-row">
        <span>{l('Shortcut', '快捷键', '快捷鍵', '단축키')}</span>
        <input className="poe-agent-shortcut-input" readOnly value={shortcut.accelerator} disabled={busy} onKeyDown={(event) => {
          if (event.key === 'Tab') return
          event.stopPropagation()
          if (event.key === 'Escape') { event.currentTarget.blur(); return }
          event.preventDefault()
          const accelerator = recordAgentShortcut(event)
          if (accelerator) updateShortcut({ ...shortcut, accelerator })
        }} />
      </label>
      <p className="poe-agent-settings-note">{l('Focus the shortcut field and press a key combination. Once saved, it opens the question bar while SuperPoE2 runs in the background.', '点进快捷键输入框后按下组合键。保存后，SuperPoE2 在后台运行时也能用它打开提问条。', '點選快捷鍵欄位後按下組合鍵。儲存後，SuperPoE2 在背景執行時也能開啟提問列。', '단축키 필드를 선택하고 키 조합을 누르세요. 저장하면 앱이 백그라운드에 있을 때도 질문 창을 열 수 있습니다.')}</p>
      <div className="poe-agent-setting-actions">
        <span className="poe-agent-shortcut-status" data-active={active} role="status">{shortcutMessage}</span>
        <button type="button" className="secondary-command" disabled={busy} onClick={() => void saveShortcut()}>{l('Save shortcut', '保存快捷键', '儲存快捷鍵', '단축키 저장')}</button>
      </div>
    </section> : <form ref={modelForm} id={MODEL_FORM_ID} className="settings-section poe-agent-settings" onSubmit={(event) => {
      event.preventDefault()
      void submitModel(false)
    }}>
      <header><Cable /><h3>OpenAI · Chat Completions</h3></header>
      <label className="settings-row"><span>{l('Base URL', '服务地址', '服務地址', '서비스 주소')}</span>
        <input name="baseUrl" value={baseUrl} disabled={busy} spellCheck={false} maxLength={2048} placeholder={l('OpenAI-compatible API URL', '供应商的 OpenAI 兼容 API 地址', '供應商的 OpenAI 相容 API 位址', 'OpenAI 호환 API 주소')} aria-invalid={modelStatus === 'missing-address' || modelStatus === 'invalid-address'} onChange={(event) => { setBaseUrl(event.target.value); setModelStatus(undefined) }} />
      </label>
      <label className="settings-row"><span>{l('Model', '模型名', '模型名稱', '모델명')}</span>
        <input name="model" value={model} disabled={busy} spellCheck={false} maxLength={256} placeholder={l('Exact model ID', '供应商提供的完整模型 ID', '供應商提供的完整模型 ID', '정확한 모델 ID')} aria-invalid={modelStatus === 'missing-model' || modelStatus === 'invalid-model'} onChange={(event) => { setModel(event.target.value); setModelStatus(undefined) }} />
      </label>
      <label className="settings-row"><span>API Key</span>
        <input name="apiKey" type="password" autoComplete="new-password" value={key} disabled={busy} maxLength={2048} placeholder={usesSavedKey ? l('Saved securely', '已加密保存', '已加密儲存', '암호화하여 저장됨') : l('If required by the provider', '服务需要时填写', '服務需要時填寫', '서비스에서 요구할 때 입력')} aria-invalid={modelStatus === 'invalid-key' || modelStatus === 'auth'} onChange={(event) => { setKey(event.target.value); setRemoveKey(false); setModelStatus(undefined) }} />
      </label>
      {settings.model.hasApiKey && <label className="settings-row settings-toggle-row">
        <span>{l('Remove saved key on save', '保存时移除已有密钥', '儲存時移除既有金鑰', '저장할 때 기존 키 삭제')}</span>
        <input type="checkbox" checked={removeKey} disabled={busy} onChange={(event) => { setRemoveKey(event.target.checked); setKey(''); setModelStatus(undefined) }} />
      </label>}
      <div ref={modelFeedback} className="poe-agent-model-feedback" data-kind={statusKind} role="status" aria-atomic="true">
        <strong>{stateLabel}</strong><p>{detail}</p>
      </div>
    </form>}
    </div>
    <footer className="dialog-footer poe-agent-settings-footer">
      {closeButton}
      {tab === 'model' && <>
      <button type="button" className="secondary-command" disabled={busy} onClick={() => void submitModel(true)}>{testing && <LoaderCircle className="animate-spin" aria-hidden="true" />}{l('Test connection', '测试连接', '測試連線', '연결 테스트')}</button>
      <button type="submit" form={MODEL_FORM_ID} className="primary-command" disabled={busy}>{l('Save and close', '保存并关闭', '儲存並關閉', '저장 후 닫기')}</button>
      </>}
    </footer>
  </>
}
