import { host, List, signal, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import { createReferenceSiteId } from '@/engine/referenceSites'
import type { ReferenceSiteConfig } from '@/types/reference'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

const KOOK_INVITATION = 'https://kook.vip/CU9Bfx'

type Change = { action: 'save'; id: string; name: string; url: string }
  | { action: 'remove'; id: string }
  | { action: 'restoreDefaults' }

function ExternalLink(props: { label: string; url: string; disabled?: boolean }) {
  return <Link href={props.url} openWith="system" accessibilityLabel={props.label} disabled={props.disabled}
    style={{ paddingHorizontal: 10, paddingVertical: 7, backgroundColor: '#185488', borderRadius: 5 }}>
    <Text style={{ color: '#ffffff', fontSize: 14 }}>{props.label}</Text>
  </Link>
}

export function ReferencePage(props: { t: Translate; locked: boolean; importLink: () => void }) {
  const { t } = props
  const sites = signal<ReferenceSiteConfig[]>([])
  const loading = signal(true)
  const available = signal(false)
  const busy = () => loading() || props.locked
  const edit = signal<string | null>(null)
  const name = signal('')
  const url = signal('')
  const error = signal('')
  const restoring = signal(false)

  async function load() {
    try {
      sites.set(await host.call('referenceSites.read') as ReferenceSiteConfig[])
      available.set(true)
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      loading.set(false)
    }
  }
  void load()

  function editSite(site?: ReferenceSiteConfig) {
    edit.set(site?.id ?? '')
    name.set(site?.name ?? '')
    url.set(site?.url ?? '')
    error.set('')
  }

  async function change(operation: Change) {
    if (busy()) return
    loading.set(true)
    error.set('')
    try {
      sites.set(await host.call('referenceSites.change', operation) as ReferenceSiteConfig[])
      edit.set(null)
      restoring.set(false)
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      loading.set(false)
    }
  }

  function save() {
    const id = edit()
    if (id === null) return
    void change({ action: 'save', id: id || createReferenceSiteId(sites()), name: name(), url: url() })
  }

  return <View style={{ flex: 1, gap: 10, padding: 14, backgroundColor: '#192536', borderRadius: 6 }}>
    <View style={row}>
      <Caption value={t('Reference sites open in your default browser.', '资料站会在默认浏览器打开。', '資料站會在預設瀏覽器開啟。', '참고 사이트는 기본 브라우저에서 열립니다.')} />
      <Action label={t('Import poe.ninja link…', '导入 poe.ninja 链接…', '匯入 poe.ninja 連結…', 'poe.ninja 링크 가져오기…')}
        disabled={busy()} onPress={props.importLink} />
      <ExternalLink label={t('Open KOOK community', '打开 KOOK 社区', '開啟 KOOK 社群', 'KOOK 커뮤니티 열기')} url={KOOK_INVITATION} disabled={busy()} />
    </View>
    <View style={row}>
      <Action label={t('Add reference site', '添加资料站', '新增資料站', '참고 사이트 추가')}
        disabled={busy() || !available() || restoring()} onPress={() => editSite()} />
      <Action label={t('Restore reference defaults', '恢复默认资料站', '還原預設資料站', '기본 참고 사이트 복원')}
        disabled={busy() || !available() || restoring()} onPress={() => { edit.set(null); restoring.set(true) }} />
    </View>
    <If when={restoring()}>
      <View style={row}>
        <Caption value={t('Replace your reference list with the defaults?', '用默认资料站替换当前列表？', '要以預設資料站取代目前清單嗎？', '현재 목록을 기본 목록으로 바꿀까요?')} />
        <Action label={t('Confirm restore defaults', '确认恢复默认', '確認還原預設', '기본 목록 복원 확인')}
          disabled={busy()} onPress={() => void change({ action: 'restoreDefaults' })} />
        <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => restoring.set(false)} />
      </View>
    </If>
    <If when={edit() !== null}>
      <View style={{ gap: 6 }}>
        <Field label={t('Site name', '资料站名称', '資料站名稱', '사이트 이름')} value={name()} onChange={name.set} disabled={busy()} />
        <Field label={t('HTTPS URL', 'HTTPS 地址', 'HTTPS 網址', 'HTTPS URL')} value={url()} onChange={url.set} disabled={busy()} />
        <View style={row}>
          <Action label={t('Save reference site', '保存资料站', '儲存資料站', '참고 사이트 저장')}
            disabled={busy() || !name().trim() || !url().trim()} onPress={save} />
          <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => edit.set(null)} />
        </View>
      </View>
    </If>
    <If when={error()}><Caption value={error()} /></If>
    <List each={sites()} keyExtractor={(site: ReferenceSiteConfig) => site.id}
      estimatedItemSize={68} style={{ flex: 1 }}>
      {(site: () => ReferenceSiteConfig) => <View style={{ gap: 4, paddingVertical: 4 }}>
        <View style={row}>
          <ExternalLink label={site().name} url={site().url} disabled={busy()} />
          <Action label={t('Edit', '编辑', '編輯', '편집') + ': ' + site().name}
            disabled={busy() || restoring()} onPress={() => editSite(site())} />
          <Action label={t('Remove', '移除', '移除', '제거') + ': ' + site().name}
            disabled={busy() || restoring() || sites().length === 1} onPress={() => void change({ action: 'remove', id: site().id })} />
        </View>
        <Caption value={site().url} />
      </View>}
    </List>
  </View>
}
