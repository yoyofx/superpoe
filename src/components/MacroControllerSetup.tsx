import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Download, ExternalLink, Gamepad2, RefreshCw, ShieldCheck, X } from 'lucide-react'
import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'
import type { MacroState } from '@/types/macro'

interface MacroControllerSetupProps {
  language: Language
  status: MacroState['virtualGamepad']
  onToggle: (enabled: boolean) => Promise<MacroState | null>
  onInstallDriver: () => Promise<void>
  autoStart?: boolean
  onClose?: () => void
}

type ControllerSetupStage = 'idle' | 'checking' | 'connecting' | 'installing' | 'waiting' | 'connected' | 'error'
type ControllerSetupStep = 1 | 2 | 3 | 4

const VIGEMBUS_DOWNLOAD_URL = 'https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe'

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

const SETUP_STEP_DURATION: Record<ControllerSetupStep, number> = {
  1: 1_400,
  2: 1_650,
  3: 1_500,
  4: 1_850,
}

export function MacroControllerSetup({ language, status, onToggle, onInstallDriver, autoStart = false, onClose }: MacroControllerSetupProps) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  const ready = status.enabled === true && status.supported && status.available && status.connected
  const [expanded, setExpanded] = useState(!ready)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stage, setStage] = useState<ControllerSetupStage>(ready ? 'connected' : status.available ? 'idle' : 'error')
  const [setupStep, setSetupStep] = useState<ControllerSetupStep>(ready ? 4 : 1)
  const autoStartConsumed = useRef(false)
  const controllerLabel = status.xInputIndex == null ? null : 'Xbox Controller #' + (status.xInputIndex + 1)

  const showStep = async (step: ControllerSetupStep) => {
    setSetupStep(step)
    await wait(SETUP_STEP_DURATION[step])
  }

  const runSetup = async () => {
    if (busy) return
    setBusy(true)
    setExpanded(true)
    setError(null)
    setStage('checking')
    setSetupStep(1)

    try {
      await showStep(1)
      let connected = await onToggle(true)

      if (!connected?.virtualGamepad.connected) {
        if (connected?.virtualGamepad.available) {
          throw new Error(connected.virtualGamepad.message || '虚拟手柄连接失败')
        }

        setStage('installing')
        await onInstallDriver()
        setStage('waiting')

        const deadline = Date.now() + 180_000
        while (Date.now() < deadline) {
          await wait(2_000)
          setStage('connecting')
          connected = await onToggle(true)
          if (connected?.virtualGamepad.connected) break
          setStage('waiting')
        }

        if (!connected?.virtualGamepad.connected) {
          throw new Error('驱动安装完成后仍未检测到虚拟手柄，请完成安装后重试')
        }
      }

      setStage('connecting')
      await showStep(2)
      setStage('connecting')
      await showStep(3)
      setStage('connected')
      await showStep(4)
    } catch (reason) {
      setStage('error')
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const toggleGamepad = async () => {
    if (busy) return
    if (status.enabled) {
      setBusy(true)
      setError(null)
      try {
        await onToggle(false)
        setStage('idle')
        setSetupStep(1)
      } catch (reason) {
        setStage('error')
        setError(reason instanceof Error ? reason.message : String(reason))
      } finally {
        setBusy(false)
      }
      return
    }
    await runSetup()
  }

  useEffect(() => {
    if (ready) {
      setStage('connected')
      if (!busy) setSetupStep(4)
    }
  }, [busy, ready])

  useEffect(() => {
    if (!autoStart) {
      autoStartConsumed.current = false
      return
    }
    if (autoStartConsumed.current) return
    autoStartConsumed.current = true
    void runSetup()
  }, [autoStart])

  const flowTitle = stage === 'checking'
    ? l('Checking controller support', '正在检测手柄支持', '正在偵測手柄支援', '컨트롤러 지원 확인 중')
    : stage === 'connecting'
      ? l('Connecting virtual controller', '正在连接虚拟手柄', '正在連線虛擬手柄', '가상 컨트롤러 연결 중')
    : stage === 'installing'
      ? l('Downloading the driver', '正在下载驱动', '正在下載驅動', '드라이버 다운로드 중')
      : stage === 'waiting'
        ? l('Waiting for installation', '等待驱动安装完成', '等待驅動安裝完成', '설치 완료 대기 중')
        : stage === 'connected'
          ? l('Controller is connected', '虚拟手柄已连接', '虛擬手柄已連線', '컨트롤러 연결됨')
          : l('Controller setup required', '需要完成手柄设置', '需要完成手柄設定', '컨트롤러 설정 필요')
  const flowText = stage === 'checking'
    ? l('Checking the driver and creating the virtual Xbox controller.', '正在检查驱动并创建虚拟 Xbox 手柄。', '正在檢查驅動並建立虛擬 Xbox 手柄。', '드라이버를 확인하고 가상 Xbox 컨트롤러를 만듭니다.')
    : stage === 'connecting'
      ? l('Connecting to ViGEmBus and waiting for the Xbox Controller number.', '正在连接 ViGEmBus，并等待 Xbox Controller 编号。', '正在連線 ViGEmBus，並等待 Xbox Controller 編號。', 'ViGEmBus에 연결하고 Xbox Controller 번호를 기다립니다.')
    : stage === 'installing'
      ? l('The installer will open automatically after the download finishes.', '下载完成后会自动打开安装程序。', '下載完成後會自動開啟安裝程式。', '다운로드가 끝나면 설치 프로그램이 자동으로 열립니다.')
      : stage === 'waiting'
        ? l('Complete the Windows installer. SuperPoE2 will keep checking and connect when it is ready.', '请完成 Windows 安装程序，SuperPoE2 会持续检测并在完成后自动连接。', '請完成 Windows 安裝程式，SuperPoE2 會持續偵測並在完成後自動連線。', 'Windows 설치를 완료하면 SuperPoE2가 계속 확인하고 준비되면 연결합니다.')
        : stage === 'connected'
          ? l('The virtual Xbox controller is ready for controller sprites.', '虚拟 Xbox 手柄已准备好，可以运行手柄精灵。', '虛擬 Xbox 手柄已準備好，可以執行手柄精靈。', '가상 Xbox 컨트롤러가 준비되어 있습니다.')
          : l('Turn on the connection switch to start the guided setup.', '打开连接开关后开始自动设置。', '開啟連線開關後開始自動設定。', '연결 스위치를 켜면 자동 설정을 시작합니다.')

  const statusText = busy
    ? flowTitle
    : ready
      ? l('Ready', '已就绪', '已就緒', '준비됨')
      : status.message
  const statusClass = ready ? 'ready' : busy ? 'checking' : 'pending'
  const flowProgress = !busy && ready
    ? 100
    : busy
      ? setupStep === 1
        ? 25
        : setupStep === 2
          ? 50
          : setupStep === 3
            ? 75
            : 92
      : 0
  const stepClass = (step: ControllerSetupStep, actualDone: boolean) => {
    if (!busy) return actualDone ? 'done' : ''
    if (setupStep > step) return 'done'
    if (setupStep === step) return 'current'
    return ''
  }
  const stepDone = (step: ControllerSetupStep, actualDone: boolean) => busy ? setupStep > step : actualDone

  return (
    <section className={'macro-controller-setup' + (ready ? ' ready' : '') + (expanded ? ' expanded' : '') + (busy ? ' is-busy' : '')}>
      <header className="macro-controller-setup-head">
        <div className="macro-controller-setup-title">
          <span className="macro-controller-setup-icon"><Gamepad2 /></span>
          <div>
            <span className="macro-eyebrow">{l('CONTROLLER SETUP', '手柄支持', '手柄支援', '컨트롤러 설정')}</span>
            <h2 id="macro-controller-dialog-title">{ready ? l('Controller is ready', '手柄支持已就绪', '手柄支援已就緒', '컨트롤러 준비됨') : l('Set up controller support', '完成手柄支持设置', '完成手柄支援設定', '컨트롤러 지원 설정')}</h2>
            <p>{ready ? l('Your virtual Xbox controller can be used by controller sprites.', '虚拟 Xbox 手柄已经可以被手柄精灵使用。', '虛擬 Xbox 手柄已經可以被手柄精靈使用。', '가상 Xbox 컨트롤러를 손잡이 스프라이트에서 사용할 수 있습니다.') : l('Finish these steps before creating a controller sprite.', '创建手柄精灵前，先完成下面的设置。', '建立手柄精靈前，先完成下面的設定。', '컨트롤러 스프라이트를 만들기 전에 아래 설정을 완료하세요.')}</p>
          </div>
        </div>
        <div className="macro-controller-setup-head-actions">
          <span className={'macro-controller-setup-status ' + statusClass}>{busy ? <RefreshCw className="macro-controller-status-spinner" /> : <i />}{statusText}{busy && <span className="macro-controller-loading-dots" aria-hidden="true"><b>.</b><b>.</b><b>.</b></span>}</span>
          <button type="button" className={'macro-controller-toggle ' + (status.enabled ? 'on' : '')} onClick={() => void toggleGamepad()} disabled={busy || (!status.available && status.enabled !== true)} aria-pressed={status.enabled === true}>{status.enabled ? l('Controller on', '手柄已开启', '手柄已開啟', '컨트롤러 켜짐') : l('Controller off', '手柄已关闭', '手柄已關閉', '컨트롤러 꺼짐')}<span className="macro-control-switch" aria-hidden="true"><i /></span></button>
          <button type="button" className="icon-command compact" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-label={expanded ? l('Collapse controller setup', '收起手柄设置', '收起手柄設定', '컨트롤러 설정 접기') : l('Expand controller setup', '展开手柄设置', '展開手柄設定', '컨트롤러 설정展开')}>{expanded ? <ChevronUp /> : <ChevronDown />}</button>
          {onClose && <button type="button" className="icon-command compact macro-controller-setup-close" onClick={onClose} aria-label={l('Close controller setup', '关闭手柄设置', '關閉手柄設定', '컨트롤러 설정 닫기')}><X /></button>}
        </div>
      </header>
      {expanded && <div className="macro-controller-setup-body">
        {stage !== 'idle' && <div className={'macro-controller-flow-status ' + stage}><RefreshCw className={busy ? 'macro-controller-spin' : undefined} /><div><strong>{flowTitle}</strong><small>{error || flowText}</small></div><div className="macro-controller-flow-progress" role="progressbar" aria-label={l('Controller setup progress', '手柄设置进度', '手柄設定進度', '컨트롤러 설정 진행률')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={flowProgress}><i style={{ width: flowProgress + '%' }} /></div></div>}
        <ol className="macro-controller-setup-steps">
          <li className={stepClass(1, status.available)} aria-current={setupStep === 1 && busy ? 'step' : undefined}><span className="macro-controller-step-no">{stepDone(1, status.available) ? <CheckCircle2 /> : '1'}</span><div><strong>{l('Install the virtual controller driver', '安装虚拟手柄驱动', '安裝虛擬手柄驅動', '가상 컨트롤러 드라이버 설치')}</strong><small>{status.available ? l('The driver backend is available to SuperPoE2.', 'SuperPoE2 已检测到驱动后端。', 'SuperPoE2 已偵測到驅動後端。', 'SuperPoE2에서 드라이버를 확인했습니다.') : l('The driver will download and open automatically when you start setup.', '开始设置后会自动下载并打开安装程序。', '開始設定後會自動下載並開啟安裝程式。', '설정을 시작하면 드라이버가 자동으로 다운로드되고 설치 프로그램이 열립니다.')}</small></div>{!status.available && <a className="secondary-command" href={VIGEMBUS_DOWNLOAD_URL} target="_blank" rel="noreferrer"><Download />{l('Download manually', '手动下载', '手動下載', '수동 다운로드')}</a>}</li>
          <li className={stepClass(2, status.enabled === true && status.connected === true)} aria-current={setupStep === 2 && busy ? 'step' : undefined}><span className="macro-controller-step-no">{stepDone(2, status.enabled === true && status.connected === true) ? <CheckCircle2 /> : '2'}</span><div><strong>{l('Enable virtual controller connection', '开启虚拟手柄连接', '開啟虛擬手柄連線', '가상 컨트롤러 연결 켜기')}</strong><small>{l('The switch creates one virtual Xbox controller for this app session.', '开关会在本次程序运行期间创建一个虚拟 Xbox 手柄。', '開關會在本次程式執行期間建立一個虛擬 Xbox 手柄。', '스위치를 켜면 이 앱 세션에서 가상 Xbox 컨트롤러 하나를 만듭니다.')}</small></div>{status.enabled && status.connected && <span className="macro-controller-step-badge">{l('Complete', '已完成', '已完成', '완료')}</span>}</li>
          <li className={stepClass(3, status.connected)} aria-current={setupStep === 3 && busy ? 'step' : undefined}><span className="macro-controller-step-no">{stepDone(3, status.connected) ? <CheckCircle2 /> : '3'}</span><div><strong>{l('Check the virtual controller', '检测虚拟手柄', '偵測虛擬手柄', '가상 컨트롤러 확인')}</strong><small>{status.connected ? l('The virtual device is connected and ready to receive input.', '虚拟设备已连接，可以接收输入。', '虛擬裝置已連線，可以接收輸入。', '가상 장치가 연결되어 입력을 받을 수 있습니다.') : l('The guided setup checks the device automatically after installation.', '安装完成后，向导会自动检测设备。', '安裝完成後，精靈會自動偵測裝置。', '설치가 완료되면 마법사가 장치를 자동으로 확인합니다.')}</small></div><button type="button" className="secondary-command" onClick={() => void runSetup()} disabled={busy || status.enabled !== true}><RefreshCw className={busy ? 'macro-controller-spin' : undefined} />{l('Check now', '立即检测', '立即偵測', '지금 확인')}</button></li>
          <li className={stepClass(4, status.connected) + ' macro-controller-game-step'} aria-current={setupStep === 4 && busy ? 'step' : undefined}><span className="macro-controller-step-no">{stepDone(4, status.connected) ? <CheckCircle2 /> : '4'}</span><div className="macro-controller-game-step-content"><strong>{l('Select it in the game', '去游戏里选择虚拟手柄', '去遊戲裡選擇虛擬手柄', '게임에서 가상 컨트롤러 선택')}</strong><small>{l('This is required before the game can receive controller sprite input.', '这是使用手柄精灵前必须完成的设置。', '這是使用手柄精靈前必須完成的設定。', '컨트롤러 스프라이트를 사용하기 전에 반드시 설정해야 합니다.')}</small><span className="macro-controller-game-target"><Gamepad2 /><span><small>{l('Game setting', '游戏内设置', '遊戲內設定', '게임 설정')}</small><b>{controllerLabel || 'Xbox Controller'}</b></span><ArrowRight /></span></div><span className="macro-controller-required-badge">{l('Required', '必须设置', '必須設定', '필수 설정')}</span></li>
        </ol>
        <div className="macro-controller-setup-foot"><ShieldCheck /><span>{l('The real controller is forwarded through the virtual controller, so the game should use the virtual Xbox device.', '真实手柄会通过虚拟手柄转发，游戏里应使用虚拟 Xbox 设备。', '真實手柄會透過虛擬手柄轉發，遊戲裡應使用虛擬 Xbox 裝置。', '실제 컨트롤러 입력은 가상 컨트롤러를 통해 전달되므로 게임에서는 가상 Xbox 장치를 사용해야 합니다.')}</span>{error && <span className="macro-controller-setup-error">{error}</span>}<a href={VIGEMBUS_DOWNLOAD_URL} target="_blank" rel="noreferrer"><ExternalLink />{l('Driver download', '下载驱动', '下載驅動', '드라이버 다운로드')}</a></div>
      </div>}
    </section>
  )
}
