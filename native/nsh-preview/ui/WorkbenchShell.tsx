import { Image, Scroll, signal, Text, View } from 'nsh'
import { Button, Link } from 'nsh/base'
import assets from '@shell-assets'
import background from '../../../public/assets/ui/workbench/page-bg-21pjpjtV.jpg'
import adornment from '../../../public/assets/ui/workbench/share-top-adorn-BD-e8kpz.png'
import sponsor from '../../../public/assets/ui/superpoe-sponsor-qr.png'
import type { Translate } from './editors'

declare const __SUPERPOE_NSH_MARKET__: boolean
export const KOOK_INVITATION = 'https://kook.vip/CU9Bfx'
export type Workspace = 'center' | 'build' | 'market' | 'reference' | 'currency' | 'liveFilter' | 'equipmentLibrary' | 'story' | 'about'
export const focusRing = { outlineWidth: 1, outlineColor: '#d7b46b' } as const
const line = { flexDirection: 'row', alignItems: 'center' } as const
const glow = { backgroundImage: 'radial-gradient(ellipse at 30% 50%, #d4b48332, #b89a5f00 75%)' }

export function Icon(props: { name: string; size?: number }) {
  return <Image src={assets[props.name]} style={{ width: props.size ?? 16, height: props.size ?? 16, flexShrink: 0, objectFit: 'contain' }} />
}

export function Command(props: {
  icon?: string; label: string; accessibilityLabel?: string; compact?: boolean; primary?: boolean; disabled?: boolean; onPress: () => void
}) {
  return <View tooltip={props.compact ? props.label : undefined}>
    <Button accessibilityLabel={props.accessibilityLabel ?? props.label} disabled={props.disabled} onPress={props.onPress}
      style={{ ...line, justifyContent: 'center', gap: 6, height: 32, paddingHorizontal: props.compact ? 7 : 12,
        borderWidth: 1, borderRadius: 3, borderColor: props.primary ? '#937848' : '#494438',
        backgroundImage: props.primary ? 'linear-gradient(#3a3022, #201a13)' : 'linear-gradient(#22231f, #121412)' }}
      hoverStyle={{ borderColor: '#b89a5f', backgroundImage: 'linear-gradient(#393327, #211e17)' }}
      focusVisibleStyle={focusRing} disabledStyle={{ opacity: 0.42 }}>
      <If when={props.icon}><Icon name={props.icon!} size={props.compact ? 16 : 14} /></If>
      <If when={!props.compact}><Text style={{ fontSize: 13, color: props.primary ? '#e9cf94' : '#cbc2ae' }}>{props.label}</Text></If>
    </Button>
  </View>
}

export function Backdrop(props: { width: number }) {
  return <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, pointerEvents: 'none' }}>
    <Image src={background} style={{ width: '100%', height: '100%', objectFit: 'cover', opacity: 0.13 }} />
    <Image src={adornment} style={{ position: 'absolute', top: 0, width: '100%', height: Math.max(122, Math.min(210, props.width * 0.11875)), objectFit: 'fill', opacity: 0.82 }} />
  </View>
}

function Destination(props: { label: string; icon: string; compact: boolean; selected?: boolean; disabled: boolean; go: () => void }) {
  return <View tooltip={props.label}>
    <Button accessibilityLabel={props.label} selected={props.selected} disabled={props.disabled} onPress={props.go}
      style={{ ...line, height: 42, paddingHorizontal: 12, gap: 9 }} selectedStyle={glow} hoverStyle={glow}
      focusVisibleStyle={focusRing} disabledStyle={{ opacity: 0.45 }}>
      <Icon name={props.icon} />
      <If when={!props.compact}><Text style={{ fontSize: 16, color: props.selected ? '#e9d294' : '#aba493' }}>{props.label}</Text></If>
      <If when={props.selected}><View style={{ position: 'absolute', bottom: 1, left: 12, height: 2, width: props.compact ? 16 : 42,
        backgroundColor: '#bd9f61', boxShadow: '0 0 8px #b89a5fc0' }} /></If>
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
  return <Scroll style={{ width: props.compact ? 54 : 210, flexShrink: 0 }} onLayout={({ bounds }) => short.set(bounds.size.height < 824)}
    contentStyle={{ flexGrow: 1, paddingHorizontal: props.compact ? 6 : 16, paddingVertical: short() ? 8 : 14 }}>
    <View style={{ ...line, height: props.compact ? 46 : short() ? 74 : 86, gap: 8 }}>
      <Icon name="logo" size={props.compact ? 41 : 68} />
      <If when={!props.compact}>
        <View style={{ gap: 4 }}>
          <Text style={{ fontFamily: 'Georgia', color: '#e8d8b5', fontSize: 18 }}>SuperPoE2</Text>
          <Text style={{ color: '#b8aa8d', fontSize: 11 }}>{'NSH ' + props.version}</Text>
          <Link href="https://superpoe2.vip" openWith="system"><Text style={{ fontSize: 12, color: '#dcc79d' }}>superpoe2.vip ↗</Text></Link>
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
      {item('liveFilter', 'ListFilter', t('Live filter', '实时过滤器', '即時過濾器', '실시간 필터'))}
      {item('story', 'BookOpen', t('Campaign racing', '剧情竞速', '劇情競速', '캠페인 레이싱'))}
      <If when={props.overlays}><Destination icon="Layers" label={t('Game overlays', '游戏浮层', '遊戲浮層', '게임 오버레이')}
        compact={props.compact} disabled={props.locked} go={() => props.overlays?.()} /></If>
      <View tooltip={community()}>
        <Link href={KOOK_INVITATION} openWith="system" accessibilityLabel={community()} style={{ ...line, gap: 9, height: 42, paddingHorizontal: 12 }} hoverStyle={glow}>
          <Icon name="Headphones" />
          <If when={!props.compact}><Text style={{ color: '#8acb9b', fontSize: 16 }}>{community()}</Text></If>
        </Link>
      </View>
      {item('reference', 'NotebookText', t('Reference', '资料参考', '資料參考', '참고 자료'))}
      <If when={props.about}><Destination selected={props.active === 'about'} icon="Info" label={t('About', '关于', '關於', '정보')}
        compact={props.compact} disabled={props.locked} go={() => props.about?.()} /></If>
    </View>
    <If when={!props.compact}>
      <View style={{ flexGrow: 1, justifyContent: 'flex-end', paddingLeft: 26, paddingTop: 14, gap: 7 }}>
        <Image src={sponsor} accessibilityLabel={t('Support SuperPoE2', '支持 SuperPoE2', '支援 SuperPoE2', 'SuperPoE2 후원')}
          style={{ width: 112, height: 112, objectFit: 'contain', borderColor: '#c8a45b', borderWidth: 1 }} />
        <Text style={{ color: '#988a70', fontSize: 10 }}>{t('Your support keeps SuperPoE2 running long term.', '你的支持是我长期运营 SuperPoE2 的动力。', '你的支持是我長期營運 SuperPoE2 的動力。', '여러분의 응원이 SuperPoE2를 오래 운영하는 힘이 됩니다.')}</Text>
      </View>
    </If>
  </Scroll>
}
