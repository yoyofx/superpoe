import { cleanup, host, List, signal, View } from 'nsh'
import { validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import type { FilterBaseFile } from './liveFilterInputs'
import { LiveFilterPickerDialog } from './LiveFilterPickerDialog'

interface ScannedBases { folder: string; files: string[] }

export function LiveFilterBasePicker(props: { t: Translate; locked: boolean; onUse: (base: FilterBaseFile) => void; onClose: () => void }) {
  const { t } = props
  const listing = signal<ScannedBases | null | undefined>(undefined)
  const working = signal(false)
  const error = signal('')
  let mounted = true
  cleanup(() => { mounted = false })

  async function run(action: () => Promise<void>) {
    if (working() || props.locked) return
    working.set(true)
    error.set('')
    try { await action() } catch (cause) {
      if (mounted) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (mounted) working.set(false)
    }
  }

  function scan() {
    void run(async () => {
      listing.set(undefined)
      const next = await host.call<ScannedBases | null>('liveFilter.scanBaseFilters')
      if (mounted) listing.set(next)
    })
  }

  function choose(name: string) {
    const current = listing()
    if (!current) return
    void run(async () => {
      const base = await host.call<FilterBaseFile>('liveFilter.readScannedBase', { folder: current.folder, name })
      if (!mounted) return
      validateLiveFilterBase(base.text)
      props.onUse(base)
    })
  }

  scan()
  return <LiveFilterPickerDialog title={t('liveFilter.chooseInGameFilter')} onClose={props.onClose}>
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <View style={row}>
      <Caption value={t('liveFilter.baseFiltersInThePreferredFolder')} />
      <Action label={t('liveFilter.scanAgain')} disabled={working() || props.locked} onPress={scan} />
      <Action label={t('liveFilter.cancelBaseSelection')} onPress={props.onClose} />
    </View>
    <Caption value={t('liveFilter.scanTheGameFilterDirectoryChoosingOne')} />
    <If when={listing()?.folder}><Caption value={listing()!.folder} /></If>
    <If when={working()}><Caption value={t('liveFilter.readingFilterFilesProgress')} /></If>
    <If when={error()}><Caption value={error()} /></If>
    <If when={listing() === null}>
      <Caption value={t('liveFilter.setAPreferredFolderInFilterFolderSettingsFirst')} />
    </If>
    <If when={listing()?.files.length === 0}>
      <Caption value={t('liveFilter.noFilterFilesInThisFolder')} />
    </If>
    <If when={listing()?.files.length}>
      <List each={listing()?.files ?? []} keyExtractor={(name: string) => name} estimatedItemSize={38} style={{ flex: 1 }}>
        {(name: () => string) => <Action label={t('liveFilter.useBase', { name: name() })}
          disabled={working() || props.locked} onPress={() => choose(name())} />}
      </List>
    </If>
    </View>
  </LiveFilterPickerDialog>
}
