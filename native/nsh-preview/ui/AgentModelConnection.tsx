import { cleanup, host, signal, View } from 'nsh'
import { normalizeAgentModelInput } from '@/agent/core/modelSettingsInput'
import { probeAgentModel } from '@/agent/core/probeModel'
import type { AgentConnectionResult, AgentModelSettings } from '@/types/agent'
import { createStreamingProvider } from './agentStreamingProvider'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

type StoredModel = AgentModelSettings & { hasApiKey: boolean }
type Feedback = AgentConnectionResult | 'saved' | 'removed' | 'storage'

export function modelErrorText(t: Translate, reason: Feedback) {
  switch (reason) {
    case 'auth': return t('Model authentication failed. Check the API key.', '模型鉴权失败，请检查 API Key。', '模型驗證失敗，請檢查 API Key。', '모델 인증 실패. API 키를 확인하세요.')
    case 'rate-limit': return t('The model is rate limited. Try again later.', '模型请求受限，请稍后重试。', '模型請求受限，請稍後重試。', '요청 한도에 도달했습니다. 나중에 다시 시도하세요.')
    case 'network': return t('Could not reach the model service.', '无法连接模型服务。', '無法連線至模型服務。', '모델 서비스에 연결할 수 없습니다.')
    case 'timeout': return t('The model request timed out.', '模型请求超时。', '模型請求逾時。', '모델 요청 시간이 초과되었습니다.')
    case 'endpoint-not-found': return t('Model endpoint not found. Check the service URL.', '模型接口不存在，请检查服务地址。', '找不到模型端點，請檢查服務網址。', '모델 엔드포인트를 찾을 수 없습니다.')
    case 'missing-address': case 'invalid-address': case 'missing-model': case 'invalid-model': case 'invalid-key': case 'request-rejected':
      return t('Check the model URL, model name and key. Use HTTPS or a loopback HTTP address.', '请检查服务地址、模型名和密钥；使用 HTTPS 或回环 HTTP 地址。', '請檢查服務網址、模型名稱與金鑰；使用 HTTPS 或回送 HTTP 位址。', 'HTTPS 또는 루프백 HTTP 주소와 모델 이름, 키를 확인하세요.')
    case 'secure-storage': return t('Could not access the protected API key. Check system credential access or enter it again.', '无法访问受保护的 API Key，请检查系统凭据访问权限或重新输入。', '無法存取受保護的 API Key，請檢查系統憑證存取權限或重新輸入。', '보호된 API 키에 접근할 수 없습니다. 자격 증명 권한을 확인하거나 키를 다시 입력하세요.')
    case 'storage': return t('Could not read or save the model connection.', '无法读取或保存模型连接。', '無法讀取或儲存模型連線。', '모델 연결을 읽거나 저장할 수 없습니다.')
    case 'ok': return t('Connection verified: streaming and tool calling work.', '连接通过：支持流式回复和工具调用。', '連線通過：支援串流回覆與工具呼叫。', '연결 확인: 스트리밍 및 도구 호출이 작동합니다.')
    case 'text-only': return t('Streaming text works; tool calling was not verified.', '流式文字可用，工具调用未通过验证。', '串流文字可用，工具呼叫未通過驗證。', '텍스트 스트리밍 가능. 도구 호출은 확인되지 않았습니다.')
    case 'tool-calling': return t('The model returned an invalid tool call.', '模型返回了无效的工具调用。', '模型傳回了無效的工具呼叫。', '모델이 잘못된 도구 호출을 반환했습니다.')
    case 'saved': return t('Model connection saved.', '已保存模型连接。', '已儲存模型連線。', '모델 연결을 저장했습니다.')
    case 'removed': return t('Saved API key removed.', '已移除保存的 API Key。', '已移除已儲存的 API Key。', '저장된 API 키를 제거했습니다.')
    default: return t('The model reply could not be completed. Try again.', '模型回复未完成，请重试。', '模型回覆未完成，請重試。', '모델 답변을 완료할 수 없습니다. 다시 시도하세요.')
  }
}

export function createModelConnection() {
  const address = signal('')
  const model = signal('')
  const apiKey = signal('')
  const busy = signal(true)
  const feedback = signal<Feedback | null>(null)
  const stored = signal<StoredModel | null>(null)
  let probe: AbortController | undefined
  cleanup(() => probe?.abort())

  function editAddress(value: string) {
    if (value !== address()) apiKey.set('')
    address.set(value)
  }

  function applySaved(result: StoredModel) {
    stored.set(result)
    address.set(result.baseUrl)
    model.set(result.model)
  }
  void host.call('agent.model.settings', {}).then((value) => applySaved(value as StoredModel))
    .catch(() => feedback.set('storage')).finally(() => busy.set(false))

  const input = () => normalizeAgentModelInput({ baseUrl: address(), model: model(), apiKey: apiKey().trim() || undefined })
  const hasSavedKey = () => {
    const settings = input()
    return typeof settings !== 'string' && !!stored()?.hasApiKey && settings.baseUrl === stored()?.baseUrl
  }
  const connection = () => {
    const settings = input()
    return typeof settings === 'string' ? settings : { ...settings, useSavedKey: !settings.apiKey && hasSavedKey() }
  }

  async function save(removeKey = false) {
    if (busy()) return
    const value = input()
    if (typeof value === 'string') { feedback.set(value); return }
    busy.set(true)
    try {
      const result = await host.call('agent.model.saveSettings', {
        ...value, apiKey: removeKey ? undefined : value.apiKey, removeKey,
      }) as StoredModel
      applySaved(result)
      apiKey.set('')
      feedback.set(removeKey ? 'removed' : 'saved')
      return true
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      feedback.set(reason === 'secure-storage' || reason === 'request-rejected' ? reason : 'storage')
    } finally { busy.set(false) }
  }

  async function test() {
    if (busy()) return
    const value = connection()
    if (typeof value === 'string') { feedback.set(value); return }
    const controller = new AbortController()
    probe = controller
    const timeout = setTimeout(() => controller.abort(), 15_000)
    busy.set(true)
    feedback.set(null)
    try { feedback.set(await probeAgentModel(createStreamingProvider(value), controller.signal)) }
    finally { clearTimeout(timeout); probe = undefined; busy.set(false) }
  }

  return { address, editAddress, model, apiKey, busy, feedback, connection, hasSavedKey, save, test }
}

export function AgentModelConnection(props: { close: () => void; settings: ReturnType<typeof createModelConnection>; disabled: boolean; t: Translate }) {
  const { t, settings } = props
  const remove = signal(false)
  const locked = () => props.disabled || settings.busy()
  return <View style={{ gap: 5 }}>
    <View style={row}>
      <Field label={t('Model service URL', '模型服务地址', '模型服務網址', '모델 서비스 URL')} value={settings.address()} onChange={value => { remove.set(false); settings.editAddress(value) }} disabled={locked()} />
      <Field label={t('Model name', '模型名', '模型名稱', '모델 이름')} value={settings.model()} onChange={settings.model.set} disabled={locked()} />
      <Field label={t('API key (optional)', 'API Key（可选）', 'API Key（選填）', 'API 키 (선택)')} value={settings.apiKey()} onChange={settings.apiKey.set} disabled={locked() || remove()} masked />
    </View>
    <View style={row}>
      <Action label={t('Test model connection', '测试模型连接', '測試模型連線', '모델 연결 테스트')} disabled={locked() || remove()} onPress={() => void settings.test()} />
      <Action label={t('Save and close', '保存并关闭', '儲存並關閉', '저장 후 닫기')} disabled={locked()} onPress={async () => {
        if (await settings.save(remove() && settings.hasSavedKey())) props.close()
      }} />
        <If when={settings.hasSavedKey()}>
          <Caption value={t('Protected API key is saved for this service.', '已为此服务保存受保护的 API Key。', '已為此服務儲存受保護的 API Key。', '이 서비스에 보호된 API 키가 저장되어 있습니다.')} />
          <Action label={t('Remove API key on save', '保存时移除密钥', '儲存時移除金鑰', '저장 시 API 키 제거')} selected={remove()} disabled={locked()} onPress={() => remove.set(!remove())} />
        </If>
    </View>
    <If when={settings.feedback()}><Caption value={modelErrorText(t, settings.feedback()!)} /></If>
  </View>
}
