import { cleanup, host, signal, View } from 'nsh'
import { normalizeAgentModelInput } from '@/agent/core/modelSettingsInput'
import { probeAgentModel } from '@/agent/core/probeModel'
import type { AgentConnectionResult, AgentModelSettings } from '@/types/agent'
import { createStreamingProvider } from './agentStreamingProvider'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

type StoredModel = AgentModelSettings & { hasApiKey: boolean }
type Feedback = AgentConnectionResult | 'saved' | 'removed' | 'storage'

export function modelErrorText(t: Translate, reason: Feedback) {
  switch (reason) {
    case 'auth': return t('agent.modelAuthenticationFailedCheckTheApiKey')
    case 'rate-limit': return t('agent.theModelIsRateLimitedTryAgainLater')
    case 'network': return t('agent.couldNotReachTheModelService')
    case 'timeout': return t('agent.theModelRequestTimedOut')
    case 'endpoint-not-found': return t('agent.modelEndpointNotFoundCheckTheServiceUrl')
    case 'missing-address': case 'invalid-address': case 'missing-model': case 'invalid-model': case 'invalid-key': case 'request-rejected':
      return t('agent.checkTheModelUrlModelNameAndKeyUseHttpsOrA')
    case 'secure-storage': return t('agent.couldNotAccessTheProtectedApiKeyCheckSystem')
    case 'storage': return t('agent.couldNotReadOrSaveTheModelConnection')
    case 'ok': return t('agent.connectionVerifiedStreamingAndToolCallingWork')
    case 'text-only': return t('agent.streamingTextWorksToolCallingWasNotVerified')
    case 'tool-calling': return t('agent.theModelReturnedAnInvalidToolCall')
    case 'saved': return t('agent.modelConnectionSaved')
    case 'removed': return t('agent.savedApiKeyRemoved')
    default: return t('agent.theModelReplyCouldNotBeCompletedTryAgain')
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
      <Field label={t('agent.modelServiceUrl')} value={settings.address()} onChange={value => { remove.set(false); settings.editAddress(value) }} disabled={locked()} />
      <Field label={t('agent.modelName')} value={settings.model()} onChange={settings.model.set} disabled={locked()} />
      <Field label={t('agent.apiKeyOptional')} value={settings.apiKey()} onChange={settings.apiKey.set} disabled={locked() || remove()} masked />
    </View>
    <View style={row}>
      <Action label={t('agent.testModelConnection')} disabled={locked() || remove()} onPress={() => void settings.test()} />
      <Action label={t('agent.saveAndClose')} disabled={locked()} onPress={async () => {
        if (await settings.save(remove() && settings.hasSavedKey())) props.close()
      }} />
        <If when={settings.hasSavedKey()}>
          <Caption value={t('agent.protectedApiKeyIsSavedForThisService')} />
          <Action label={t('agent.removeApiKeyOnSave')} selected={remove()} disabled={locked()} onPress={() => remove.set(!remove())} />
        </If>
    </View>
    <If when={settings.feedback()}><Caption value={modelErrorText(t, settings.feedback()!)} /></If>
  </View>
}
