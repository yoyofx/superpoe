import { Image, Scroll, signal, Text, View } from 'nsh'
import { Button, Link } from 'nsh/base'
import assets from '@shell-assets'
import sponsor from '../../../public/assets/ui/superpoe-sponsor-qr.png'
import type { Translate } from './editors'

declare const __SUPERPOE_NSH_MARKET__: boolean
export const KOOK_INVITATION = 'https://kook.vip/CU9Bfx'
export type Workspace = 'center' | 'build' | 'market' | 'reference' | 'currency' | 'equipmentLibrary' | 'campaign' | 'overlays' | 'about'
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
  return <View tooltip={props.compact ? props.label : undefined}>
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

function Destination(props: { label: string; icon: string; compact: boolean; selected?: boolean; disabled: boolean; go: () => void }) {
  return <View tooltip={props.label}>
    <Button accessibilityLabel={props.label} selected={props.selected} disabled={props.disabled} onPress={props.go}
      style={{ ...line, height: 42, borderRadius: 12, paddingHorizontal: 12, gap: 9 }} selectedStyle={glow} hoverStyle={glow}
      focusVisibleStyle={focusRing} disabledStyle={{ opacity: 0.45 }}>
      <Icon name={props.icon} />
      <If when={!props.compact}><Text style={{ fontSize: 16, color: props.selected ? '#f1f1f1' : '#aaaaaa' }}>{props.label}</Text></If>
      <If when={props.selected}><View style={{ position: 'absolute', top: 12, left: 1, height: 18, width: 2, borderRadius: 1,
        backgroundColor: '#ededed' }} /></If>
    </Button>
  </View>
}

export function Navigation(props: {
  t: Translate; active: Workspace; compact: boolean; version: string; locked: boolean; go: (page: Workspace) => void
  overlays?: () => void; about?: () => void
}) {
  const { t } = props
  const short = signal(true)
  const item = (page: Workspace, icon: string, label: string) => <Destination icon={icon} label={label} selected={props.active === page}
    compact={props.compact} disabled={props.locked} go={() => props.go(page)} />
  const community = () => t('Voice community', '语音社区', '語音社群', '음성 커뮤니티')
  return <Scroll style={{ ...panel, width: props.compact ? 56 : 210, flexShrink: 0, marginLeft: 8, marginVertical: 8 }} onLayout={({ bounds }) => short.set(bounds.size.height < 824)}
    contentStyle={{ flexGrow: 1, paddingHorizontal: props.compact ? 6 : 16, paddingVertical: short() ? 8 : 14 }}>
    <View style={{ ...line, height: props.compact ? 46 : short() ? 74 : 86, gap: 8 }}>
      <Icon name="logo" size={props.compact ? 41 : 68} />
      <If when={!props.compact}>
        <View style={{ gap: 4 }}>
          <Text style={{ fontFamily: 'Georgia', color: '#f1f1f1', fontSize: 18 }}>SuperPoE2</Text>
          <Text style={{ color: '#aaaaaa', fontSize: 11 }}>{'NSH ' + props.version}</Text>
          <Link href="https://superpoe2.vip" openWith="system"><Text style={{ fontSize: 12, color: '#d2d2d2' }}>superpoe2.vip ↗</Text></Link>
        </View>
      </If>
    </View>
    <View style={{ paddingTop: props.compact || short() ? 10 : 24, gap: props.compact ? 4 : short() ? 2 : 9 }}>
      {item('center', 'LayoutDashboard', t('Build workspace', '构筑中心', '構築中心', '빌드 센터'))}
      <If when={__SUPERPOE_NSH_MARKET__}>
        {item('equipmentLibrary', 'Archive', t('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리'))}
        {item('market', 'Store', t('Official marketplace', '集市增强', '市集增強', '공식 거래소'))}
      </If>
      {item('currency', 'ChartNoAxesCombined', t('Currency market', '通货行情', '通貨行情', '화폐 시세'))}
      {item('campaign', 'Timer', t('Campaign statistics', '竞速统计', '競速統計', '캠페인 통계'))}
      <If when={props.overlays}><Destination selected={props.active === 'overlays'} icon="Layers" label={t('Game overlays', '游戏浮层', '遊戲浮層', '게임 오버레이')}
        compact={props.compact} disabled={props.locked} go={() => props.overlays?.()} /></If>
      <View tooltip={community()}>
        <Link href={KOOK_INVITATION} openWith="system" accessibilityLabel={community()} style={{ ...line, gap: 9, height: 42, borderRadius: 12, paddingHorizontal: 12 }} hoverStyle={glow}>
          <Icon name="Headphones" />
          <If when={!props.compact}><Text style={{ color: '#8acb9b', fontSize: 16 }}>{community()}</Text></If>
        </Link>
      </View>
      <View style={{ height: 1, backgroundColor: '#262626', marginVertical: 4 }} />
      {item('reference', 'NotebookText', t('Reference', '资料参考', '資料參考', '참고 자료'))}
      <If when={props.about}><Destination selected={props.active === 'about'} icon="Info" label={t('About', '关于', '關於', '정보')}
        compact={props.compact} disabled={props.locked} go={() => props.about?.()} /></If>
    </View>
    <If when={!props.compact}>
      <View style={{ flexGrow: 1, justifyContent: 'flex-end', paddingLeft: 26, paddingTop: 14, gap: 7 }}>
        <Image src={sponsor} accessibilityLabel={t('Support SuperPoE2', '支持 SuperPoE2', '支援 SuperPoE2', 'SuperPoE2 후원')}
          style={{ width: 112, height: 112, objectFit: 'contain', borderColor: '#c8a45b', borderWidth: 1 }} />
        <Text style={{ color: '#909090', fontSize: 10 }}>{t('Your support keeps SuperPoE2 running long term.', '你的支持是我长期运营 SuperPoE2 的动力。', '你的支持是我長期營運 SuperPoE2 的動力。', '여러분의 응원이 SuperPoE2를 오래 운영하는 힘이 됩니다.')}</Text>
      </View>
    </If>
  </Scroll>
}
