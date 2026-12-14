import { computed, signal, Text, View } from 'nsh'
import { newPlanGuideContent } from '@/components/market/currency/filter/shared/newPlanGuide'
import { Action, row } from './controls'
import type { Translate } from './editors'

function GuideStep(props: {
  number: number; title: string; description: string; wide: boolean; active?: boolean; badge?: string; children?: JSX.Element;
}) {
  return <View style={{ flexGrow: 1, flexBasis: props.wide ? '23%' : '46%', minWidth: 0, padding: 8, gap: 5,
    borderRadius: 3, borderWidth: 1, borderColor: props.active ? '#3c6270' : '#263b44',
    backgroundColor: props.active ? '#15242b' : '#0f171b' }}>
    <View style={{ ...row, gap: 5 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1,
        borderColor: props.active ? '#4d8fa7' : '#3c5661', backgroundColor: props.active ? '#173440' : '#121d22',
        alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: props.active ? '#9bdcf0' : '#7f929a', fontSize: 13 }}>{props.number}</Text>
      </View>
      <Text style={{ color: props.active ? '#d3ebf2' : '#b9d2db', fontSize: 14, fontWeight: 600 }}>{props.title}</Text>
      <If when={props.badge}><Text style={{ color: '#aedfcc', fontSize: 12 }}>{props.badge}</Text></If>
    </View>
    <Text style={{ color: '#91a7b0', fontSize: 13 }}>{props.description}</Text>
    {props.children}
  </View>
}

export type PlanInstallBlocker = 'unsaved' | 'base' | 'quotes'

export function LiveFilterPlanGuide(props: {
  t: Translate; baseName?: string; standalone?: boolean; hasPresetRules: boolean; ruleCount: number; enabled: boolean; canSave: boolean;
  expanded: boolean; onToggle: () => void;
  onNeverSink: () => void; onScan: () => void; onReviewRules: () => void; onSave: () => void;
  saved?: { dirty: boolean; installBlocker?: PlanInstallBlocker; onInstall: () => void; onRefreshQuotes: () => void };
}) {
  const { t } = props
  const guide = computed(() => newPlanGuideContent(t))
  const wide = signal(false)
  const baseReady = () => !!props.baseName || !!props.standalone
  const baseDescription = () => props.standalone
    ? t('This plan generates a filter without a base filter.', '此方案无需底滤即可生成过滤器。',
      '此方案無需底濾即可產生篩選器。', '이 계획은 기본 필터 없이 필터를 생성합니다.')
    : props.baseName ? guide().base.chosen : guide().base.required
  const savedAndClean = () => !!props.saved && !props.saved.dirty
  const intro = () => {
    if (!baseReady()) return guide().chooseBase
    if (props.saved) return props.saved.dirty ? guide().saved.needsSave : guide().saved.nextInstall
    if (props.hasPresetRules) return guide().review
    return { title: guide().review.title, description: t('Review the draft rules, save the plan, then install it.', '检查草稿规则后保存方案，再安装到游戏。',
      '檢查草稿規則後儲存方案，再安裝到遊戲。', '초안의 규칙을 검토한 뒤 계획을 저장하고 설치하세요.') }
  }
  const reviewDescription = () => props.hasPresetRules ? guide().rules.presetDescription : props.ruleCount === 0
    ? guide().rules.emptyDescription
    : t('Review which items match, whether to show them, and what effects to apply.', '检查规则命中的物品，以及显示、隐藏和使用的特效。',
      '檢查規則命中的物品，以及顯示、隱藏和使用的特效。', '어떤 아이템이 일치하는지, 표시 여부와 적용할 효과를 검토하세요.')
  const saveDescription = () => {
    if (!savedAndClean()) return guide().save.description
    if (!props.saved?.installBlocker) return guide().saved.savedDescription
    return t('The latest version of the plan is saved.', '方案的最新版本已保存。', '方案的最新版本已儲存。', '최신 계획이 저장되었습니다.')
  }
  const installReason = () => {
    switch (props.saved?.installBlocker) {
      case 'unsaved': return t('Save your changes first.', '请先保存修改。', '請先儲存修改。', '먼저 변경 사항을 저장하세요.')
      case 'base': return t('Choose a base filter first.', '请先选择基础过滤器。', '請先選擇基礎篩選器。', '먼저 기본 필터를 선택하세요.')
      case 'quotes': return t('Installing requires fresh quotes for this realm and league.', '安装需要本区服、本赛季的新鲜行情。',
        '安裝需要本伺服器、本賽季的最新行情。', '설치하려면 이 서버와 리그의 최신 시세가 필요합니다.')
    }
  }

  return <View onLayout={({ bounds }) => wide.set(bounds.size.width > 1120)}
    style={{ padding: 9, gap: 7, borderRadius: 4, borderWidth: 1, borderColor: '#2b424c',
      borderLeftWidth: 3, borderLeftColor: '#5d9fb6', backgroundColor: '#0f171b' }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 8, backgroundColor: '#121d22' }}>
      <View style={{ width: 26, height: 26, flexShrink: 0, borderWidth: 1, borderColor: '#3b6270', borderRadius: 3,
        backgroundColor: '#11242c', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#8acadd', fontSize: 15 }}>✦</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: '#c9e4ed', fontSize: 16, fontWeight: 600 }}>{intro().title}</Text>
        <Text style={{ color: '#91a7b0', fontSize: 13 }}>{intro().description}</Text>
      </View>
      <Action label={props.expanded ? guide().collapse : guide().expand} onPress={props.onToggle} />
    </View>
    <If when={props.expanded}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <GuideStep number={1} title={guide().base.title} wide={wide()} active={!baseReady()}
          badge={baseReady() ? guide().base.ready : undefined} description={baseDescription()}>
          <If when={baseReady()} else={<View style={row}>
            <Action label="NeverSink" onPress={props.onNeverSink} disabled={!props.enabled} />
            <Action label={guide().base.scan} onPress={props.onScan} disabled={!props.enabled} />
          </View>}>
            <Text style={{ color: '#a6c7d2', fontSize: 13 }}>{props.standalone
              ? t('Custom rules only', '仅自定义规则', '僅自訂規則', '사용자 규칙만') : props.baseName}</Text>
          </If>
        </GuideStep>
        <GuideStep number={2} title={guide().rules.title} wide={wide()} active={props.ruleCount === 0}
          badge={props.hasPresetRules ? guide().rules.preset : undefined} description={reviewDescription()}>
          <View style={row}><Action label={guide().rules.review} disabled={!props.enabled} onPress={props.onReviewRules} /></View>
        </GuideStep>
        <GuideStep number={3} title={guide().save.title} wide={wide()} active={props.canSave}
          badge={savedAndClean() ? guide().saved.badge : undefined}
          description={saveDescription()}>
          <If when={props.canSave}>
            <View style={row}><Action label={props.saved ? guide().saved.saveChanges : t('Save plan', '保存方案', '儲存方案', '계획 저장')}
              onPress={props.onSave} /></View>
          </If>
          <If when={!props.canSave && !props.saved}><Text style={{ color: '#748992', fontSize: 12 }}>{t(
            'Enter the name and league and choose a base filter to save.', '填写方案名称、赛季并选择底滤后即可保存。',
            '填寫方案名稱、賽季並選擇底濾後即可儲存。', '이름과 리그를 입력하고 기본 필터를 선택하면 저장할 수 있습니다.',
          )}</Text></If>
        </GuideStep>
        <GuideStep number={4} title={guide().install} wide={wide()} active={savedAndClean() && !props.saved?.installBlocker}
          description={props.saved ? t(
            'Review the saved filter preview and confirm the destination before writing the filter.',
            '核对已保存方案的预览和目标路径，确认后写入过滤器。', '核對已儲存方案的預覽和目標路徑，確認後寫入篩選器。',
            '저장한 계획의 미리보기와 대상 경로를 확인하면 필터가 기록됩니다.',
          ) : t(
            'After saving, choose Install in the plan library. Review the preview and confirm the destination before writing the filter.',
            '保存后，在方案库选择「安装…」。核对预览和目标路径，确认后写入过滤器。',
            '儲存後，在方案庫選擇「安裝…」。核對預覽和目標路徑，確認後寫入篩選器。',
            '저장한 뒤 계획 목록에서 설치를 선택하세요. 미리보기와 대상 경로를 확인하면 필터가 기록됩니다.',
          )}>
          <If when={props.saved}>
            <If when={installReason()}><Text style={{ color: '#ffcf9c', fontSize: 13 }}>{installReason()}</Text></If>
            <View style={row}>
              <Action label={t('Install to game', '安装到游戏', '安裝到遊戲', '게임에 설치')}
                disabled={!props.enabled || !!props.saved?.installBlocker} onPress={() => props.saved?.onInstall()} />
              <If when={props.saved?.installBlocker === 'quotes'}>
                <Action label={t('Refresh quotes', '刷新行情', '重新整理行情', '시세 새로 고침')}
                  disabled={!props.enabled} onPress={() => props.saved?.onRefreshQuotes()} />
              </If>
            </View>
          </If>
        </GuideStep>
      </View>
      <Text style={{ color: '#748992', fontSize: 12 }}>{t(
        'Select the installed filter once in the game. Installed price tiers update when automatic refresh is enabled for the realm.',
        '安装后还需在游戏内选中一次同名过滤器。本区启用自动刷新后，已安装的价格档方案会随行情更新。',
        '安裝後還需在遊戲內選取一次同名篩選器。本區啟用自動重新整理後，已安裝的價格檔方案會隨行情更新。',
        '설치한 필터를 게임에서 한 번 선택하세요. 서버의 자동 새로고침이 켜져 있으면 설치된 가격 구간 계획이 시세에 맞춰 업데이트됩니다.',
      )}</Text>
    </If>
  </View>
}
