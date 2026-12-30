import { Image, Scroll, signal, Text, View } from 'nsh'
import { Button, Link, Menu, MenuItem, Tooltip } from 'nsh/base'
import assets from '@shell-assets'
import sponsor from '../../../public/assets/ui/superpoe-sponsor-qr.png'
import type { Translate } from '@/i18n/desktop'

declare const __SUPERPOE_NSH_MARKET__: boolean
declare const __SUPERPOE_NSH_WINDOWS__: boolean
export const KOOK_INVITATION = 'https://kook.vip/CU9Bfx'
export type Workspace = 'center' | 'build' | 'market' | 'reference' | 'currency' | 'equipmentLibrary' | 'campaign' | 'overlays' | 'controller-coop' | 'macros' | 'changelog' | 'about'
export const focusRing = { outlineWidth: 1, outlineColor: '#f1f1f1' } as const
const line = { flexDirection: 'row', alignItems: 'center' } as const
export const panel = {
  borderWidth: 1, borderRadius: 18, borderColor: '#262626', backgroundImage: 'linear-gradient(#0f0f0f, #070707)',
} as const
const glow = { backgroundColor: '#202020' }

export function Icon(props: { name: string; size?: number }) {
  return <Image src={assets[props.name]} style={{ width: props.size ?? 16, height: props.size ?? 16, flexShrink: 0, objectFit: 'contain' }} />
}

export function Command(props: {
  icon?: string; label: string; accessibilityLabel?: string; compact?: boolean; primary?: boolean; disabled?: boolean; onPress: () => void
}) {
  return <View tooltip={props.compact ? <Tooltip>{props.label}</Tooltip> : undefined}>
    <Button accessibilityLabel={props.accessibilityLabel ?? props.label} disabled={props.disabled} onPress={props.onPress}
      style={{ ...line, justifyContent: 'center', gap: 6, height: 32, paddingHorizontal: props.compact ? 7 : 12,
        borderWidth: 1, borderRadius: 16, borderColor: props.primary ? '#626262' : '#333333',
        backgroundImage: props.primary ? 'linear-gradient(#292929, #202020)' : 'linear-gradient(#202020, #101010)' }}
      hoverStyle={{ borderColor: '#909090', backgroundImage: 'linear-gradient(#292929, #202020)' }}
      focusVisibleStyle={focusRing} disabledStyle={{ opacity: 0.42 }}>
      <If when={props.icon}><Icon name={props.icon!} size={props.compact ? 16 : 14} /></If>
      <If when={!props.compact}><Text style={{ fontSize: 13, color: props.primary ? '#f1f1f1' : '#d2d2d2' }}>{props.label}</Text></If>
    </Button>
  </View>
}

function Destination(props: { label: string; icon: string; compact: boolean; selected?: boolean; disabled: boolean; go: () => void; tab?: boolean }) {
  return <View tooltip={<Tooltip>{props.label}</Tooltip>}>
    <Button accessibilityLabel={props.label} selected={props.selected} disabled={props.disabled} onPress={props.go}
      style={{ ...line, height: 38, borderRadius: 9, paddingHorizontal: 12, gap: 8 }} selectedStyle={glow} hoverStyle={glow}
      focusVisibleStyle={focusRing} disabledStyle={{ opacity: 0.45 }}>
      <Icon name={props.icon} />
      <If when={!props.compact}><Text style={{ fontSize: props.tab ? 13 : 15, color: props.selected ? '#f1f1f1' : '#c7c7c7' }}>{props.label}</Text></If>
      <If when={props.selected}><View style={{ position: 'absolute', ...(props.tab ? { bottom: 0, left: 8, right: 8, height: 2 } : { top: 10, left: 1, height: 18, width: 2 }), borderRadius: 1,
        backgroundColor: '#ededed' }} /></If>
    </Button>
  </View>
}

export function Navigation(props: {
  t: Translate; active: Workspace; compact: boolean; version?: string; locked: boolean; go: (page: Workspace) => void
  overlays: boolean; menu?: boolean; tabs?: boolean; hasBuild?: boolean
}) {
  const { t } = props
  const short = signal(true)
  const item = (page: Workspace, icon: string, label: string) => {
    const disabled = () => props.locked || (page === 'build' && !props.hasBuild)
    if (!props.menu) return <Destination icon={icon} label={label} selected={props.active === page}
      compact={props.compact} tab={props.tabs} disabled={disabled()} go={() => props.go(page)} />
    return <MenuItem accessibilityLabel={label} disabled={disabled()} onSelect={() => { if (!disabled()) props.go(page) }}
      style={{ ...line, gap: 10, height: 35, paddingHorizontal: 12, borderRadius: 9, opacity: disabled() ? 0.45 : 1,
        backgroundColor: props.active === page ? '#282828' : '#101010' }} hoverStyle={glow} focusVisibleStyle={glow}>
      <Icon name={icon} />
      <Text style={{ flex: 1, color: '#ededed', fontSize: 13 }}>{label}</Text>
      <If when={props.active === page}><Text style={{ color: '#aaa', fontSize: 11 }}>{t('common.current')}</Text></If>
    </MenuItem>
  }
  const community = () => t('app.voiceCommunity')
  const reference = () => item('reference', 'NotebookText', t('common.reference'))
  function Entries() {
    return <>
      {item('center', 'LayoutDashboard', t('common.buildWorkspace'))}
      <If when={props.menu || props.tabs}>
        {item('build', 'Swords', t('app.buildEditor'))}
        {reference()}
      </If>
      <If when={__SUPERPOE_NSH_MARKET__}>
        {item('equipmentLibrary', 'Archive', t('common.equipmentLibrary'))}
        {item('market', 'Store', t('common.officialMarketplace'))}
      </If>
      {item('currency', 'ChartNoAxesCombined', t('app.currencyMarket'))}
      {item('campaign', 'Timer', t('common.campaignStatistics'))}
      <If when={props.overlays}>{item('overlays', 'Layers', t('app.gameOverlays'))}</If>
      {item('controller-coop', 'Gamepad2', t('common.controllerCoOp'))}
      {__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ && item('macros', 'Keyboard', t('common.keySprites'))}
      <View tooltip={<Tooltip>{community()}</Tooltip>}>
        <Link href={KOOK_INVITATION} openWith="system" accessibilityLabel={community()} style={{ ...line, gap: 9, height: 42, borderRadius: 12, paddingHorizontal: 12 }} hoverStyle={glow}>
          <Icon name="Headphones" />
          <If when={props.menu || !props.compact}><Text style={{ color: '#8acb9b', fontSize: props.tabs ? 13 : 15 }}>{community()}</Text></If>
        </Link>
      </View>
      <If when={!props.tabs}>
        <View style={{ height: 1, backgroundColor: '#262626', marginVertical: 4 }} />
        <If when={!props.menu}>{reference()}</If>
        {item('changelog', 'FileText', t('app.releaseNotes'))}
        {item('about', 'Info', t('app.about'))}
      </If>
    </>
  }
  if (props.tabs) return <Scroll horizontal style={{ height: 44, flexShrink: 0, borderBottomWidth: 1, borderColor: '#262626' }}
    contentStyle={{ ...line, gap: 4, flexGrow: 1, justifyContent: 'flex-end' }}><Entries /></Scroll>
  if (props.menu) return <Menu align="start" offset={5} popupStyle={{ width: 245, padding: 6, borderRadius: 14,
    borderWidth: 1, borderColor: '#3a3a3a', backgroundColor: '#101010' }}
    trigger={<Button accessibilityLabel={t('app.openNavigation')} disabled={props.locked}
      style={{ ...line, gap: 6, paddingHorizontal: 10, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#333', backgroundColor: '#161616' }}
      hoverStyle={glow} focusVisibleStyle={focusRing}>
      <Icon name="Menu" /><If when={!props.compact}><Text style={{ color: '#eee', fontSize: 13 }}>{t('app.navigate')}</Text><Icon name="ChevronDown" size={13} /></If>
    </Button>}>
    <Entries />
  </Menu>
  return <Scroll style={{ ...panel, width: props.compact ? 56 : 210, flexShrink: 0, marginLeft: 8, marginVertical: 8 }} onLayout={({ bounds }) => short.set(bounds.size.height < 824)}
    contentStyle={{ flexGrow: 1, paddingHorizontal: props.compact ? 6 : 16, paddingVertical: short() ? 8 : 14 }}>
    <View style={{ ...line, height: props.compact ? 46 : short() ? 74 : 86, gap: 8 }}>
      <Icon name="logo" size={props.compact ? 41 : 48} />
      <If when={!props.compact}>
        <View style={{ gap: 4 }}>
          <Text style={{ fontFamily: 'Georgia', color: '#f1f1f1', fontSize: 18 }}>SuperPoE2</Text>
          <Text style={{ color: '#aaaaaa', fontSize: 11 }}>{'NSH ' + props.version}</Text>
          <Link href="https://superpoe2.vip" openWith="system"><Text style={{ fontSize: 12, color: '#d2d2d2' }}>superpoe2.vip ↗</Text></Link>
        </View>
      </If>
    </View>
    <View style={{ paddingTop: props.compact || short() ? 10 : 24, gap: props.compact ? 4 : short() ? 2 : 9 }}>
      <Entries />
    </View>
    <If when={!props.compact}>
      <View style={{ flexGrow: 1, justifyContent: 'flex-end', paddingLeft: 26, paddingTop: 14, gap: 7 }}>
        <Image src={sponsor} accessibilityLabel={t('app.supportSuperPoE2')}
          style={{ width: 112, height: 112, objectFit: 'contain', borderColor: '#c8a45b', borderWidth: 1 }} />
        <Text style={{ color: '#909090', fontSize: 10 }}>{t('app.yourSupportKeepsSuperPoE2RunningLongTerm')}</Text>
      </View>
    </If>
  </Scroll>
}
