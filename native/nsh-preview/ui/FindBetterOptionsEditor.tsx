import { Scroll, signal, View } from 'nsh'
import { PRICE_CURRENCY_OPTIONS } from '@/priceCheck/priceFormatting'
import type { TradeListedStatus } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { defaultOptions, type OptionsDraft, type Augment, WEIGHT_STATS } from './FindBetterOptions'

export function FindBetterOptionsEditor(props: {
  t: Translate; draft: OptionsDraft; disabled: boolean; onChange: (draft: OptionsDraft) => void
}) {
  const { t } = props
  const expanded = signal(false)
  const weightsOpen = signal(false)
  const currenciesOpen = signal(false)
  const patch = (change: Partial<OptionsDraft>) => props.onChange({ ...props.draft, ...change })
  const currencyLabel = () => {
    if (!props.draft.maxPriceCurrency) return t('Equivalent', '等价', '等價', '등가')
    const item = PRICE_CURRENCY_OPTIONS.find(option => option.id === props.draft.maxPriceCurrency)
    return item ? t(item.en, item.zhCN, item.zhTW, item.ko) : props.draft.maxPriceCurrency
  }
  const field = (key: 'maxPrice' | 'maxLevel' | 'sockets' | 'fetchPages', label: string) =>
    <View style={{ gap: 3, minWidth: 130, flexGrow: 1 }}><Caption value={label} />
      <Field label={label} value={props.draft[key]} disabled={props.disabled} onChange={value => patch({ [key]: value })} />
    </View>
  const augment = (key: 'runeBehavior' | 'anointBehavior', label: string) => <View style={{ gap: 4 }}>
    <Caption value={label} />
    <View style={row}>{([
      ['copy-current', t('Copy current', '复制当前', '複製目前', '현재 복사')],
      ['keep', t('Keep candidate', '保留候选', '保留候選', '후보 유지')],
      ['remove', t('Remove', '移除', '移除', '제거')],
    ] as [Augment, string][]).map(([value, text]) => <Action label={text} selected={props.draft[key] === value}
      disabled={props.disabled} onPress={() => patch({ [key]: value })} />)}</View>
  </View>
  return <View style={{ gap: 7, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <View style={row}>
      {field('maxPrice', t('Maximum price', '最高价格', '最高價格', '최대 가격'))}
      <Action label={t('Currency: ', '货币：', '貨幣：', '화폐: ') + currencyLabel() + ' ▾'}
        disabled={props.disabled} selected={currenciesOpen()} onPress={() => currenciesOpen.set(!currenciesOpen())} />
    </View>
    <If when={currenciesOpen()}><View style={row}>
      <Action label={t('Equivalent', '等价', '等價', '등가')} selected={!props.draft.maxPriceCurrency}
        disabled={props.disabled} onPress={() => { patch({ maxPriceCurrency: '' }); currenciesOpen.set(false) }} />
      {PRICE_CURRENCY_OPTIONS.map(option => <Action label={t(option.en, option.zhCN, option.zhTW, option.ko)}
        selected={props.draft.maxPriceCurrency === option.id} disabled={props.disabled}
        onPress={() => { patch({ maxPriceCurrency: option.id }); currenciesOpen.set(false) }} />)}
    </View></If>
    <View style={row}>
      {field('fetchPages', t('Pages to fetch (1–10)', '抓取页数（1–10）', '擷取頁數（1–10）', '가져올 페이지 (1–10)'))}
      <Action label={t('Match equipped base type', '匹配当前装备底材', '符合目前裝備基底', '장착 장비 베이스 일치')}
        selected={props.draft.useBaseType} disabled={props.disabled} onPress={() => patch({ useBaseType: !props.draft.useBaseType })} />
    </View>
    <Caption value={t('Listing status', '上架状态', '上架狀態', '판매 상태')} />
    <View style={row}>{([
      ['securable', t('Instant buyout', '一口价', '一口價', '즉시 구매')],
      ['available', t('Available', '可交易', '可交易', '거래 가능')],
      ['online', t('Online', '在线', '在線', '온라인')],
      ['any', t('Any', '全部', '全部', '전체')],
    ] as [TradeListedStatus, string][]).map(([value, label]) => <Action label={label} selected={props.draft.listedStatus === value}
      disabled={props.disabled} onPress={() => patch({ listedStatus: value })} />)}</View>
    <View style={row}>
      <Action label={t('Adjust weights', '调整搜索权重', '調整搜尋權重', '검색 가중치 조정')}
        selected={weightsOpen()} disabled={props.disabled} onPress={() => weightsOpen.set(!weightsOpen())} />
      <Action label={t('Search settings', '搜索设置', '搜尋設定', '검색 설정')}
        selected={expanded()} disabled={props.disabled} onPress={() => expanded.set(!expanded())} />
    </View>
    <If when={weightsOpen()}>
      <Caption value={t('Enter weights from 0 to 1; blank or 0 disables a metric.', '输入 0 至 1 的权重；留空或 0 表示关闭。', '輸入 0 至 1 的權重；留空或 0 表示關閉。', '0부터 1까지 입력하세요. 빈 값 또는 0은 사용하지 않습니다.')} />
      <Scroll style={{ height: 220, borderWidth: 1, borderColor: '#36362b' }}>
        <View style={{ gap: 4, padding: 7 }}>{WEIGHT_STATS.map(stat => <View style={row}>
          <View style={{ width: 180 }}><Caption value={t(stat.en, stat.zh, stat.zh, stat.en)} /></View>
          <Field label={t(stat.en + ' weight', stat.zh + '权重', stat.zh + '權重', stat.en + ' weight')}
            value={props.draft.weights[stat.stat] ?? ''} disabled={props.disabled}
            onChange={value => patch({ weights: { ...props.draft.weights, [stat.stat]: value } })} />
        </View>)}</View>
      </Scroll>
      <Action label={t('Reset default weights', '恢复默认权重', '恢復預設權重', '기본 가중치 복원')}
        disabled={props.disabled} onPress={() => patch({ weights: defaultOptions().weights })} />
    </If>
    <If when={expanded()}>
      <View style={row}>
        {field('maxLevel', t('Maximum required level', '最高需求等级', '最高需求等級', '최대 요구 레벨'))}
        {field('sockets', t('Minimum rune sockets', '最少符文孔数', '最少符文孔數', '최소 룬 홈'))}
      </View>
      <View style={row}>
        <Action label={t('Corrupted modifiers', '腐化词缀', '腐化詞綴', '타락 속성')}
          selected={props.draft.includeCorrupted} disabled={props.disabled} onPress={() => patch({ includeCorrupted: !props.draft.includeCorrupted })} />
        <Action label={t('Mirrored items', '镜像装备', '鏡像裝備', '복제 아이템')}
          selected={props.draft.includeMirrored} disabled={props.disabled} onPress={() => patch({ includeMirrored: !props.draft.includeMirrored })} />
      </View>
      {augment('runeBehavior', t('Runes in comparison', '比较时的符文', '比較時的符文', '비교 시 룬'))}
      {augment('anointBehavior', t('Anointments in comparison', '比较时的涂油', '比較時的塗油', '비교 시 성유'))}
      <View style={row}><Caption value={t('Jewel type', '珠宝类型', '珠寶類型', '주얼 유형')} />
        <Action label={t('Base', '普通珠宝', '普通珠寶', '기본')} selected={props.draft.jewelType === 'base'} disabled={props.disabled}
          onPress={() => patch({ jewelType: 'base' })} />
        <Action label={t('Radius', '范围珠宝', '範圍珠寶', '반경')} selected={props.draft.jewelType === 'radius'} disabled={props.disabled}
          onPress={() => patch({ jewelType: 'radius' })} />
      </View>
    </If>
  </View>
}
