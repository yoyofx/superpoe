import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'

const surface = new URLSearchParams(location.search).get('surface')
const Root = surface === 'price-check'
  ? React.lazy(() => import('./priceCheck/PriceCheckApp').then((module) => ({ default: module.PriceCheckApp })))
  : surface === 'find-better'
    ? React.lazy(() => import('./priceCheck/FindBetterApp').then((module) => ({ default: module.FindBetterApp })))
  : surface === 'price-check-detail'
    ? React.lazy(() => import('./priceCheck/PriceCheckDetailApp').then((module) => ({ default: module.PriceCheckDetailApp })))
      : surface === 'equipment-try-on'
        ? React.lazy(() => import('./components/equipment/EquipmentTryOnWindow').then((module) => ({ default: module.EquipmentTryOnWindow })))
      : surface === 'equipment-calculator'
        ? React.lazy(() => import('./components/equipment/EquipmentCalculatorWindow').then((module) => ({ default: module.EquipmentCalculatorWindow })))
      : surface === 'timer' || surface === 'timer-preview'
          ? React.lazy(() => import('./timer/TimerApp').then((module) => ({ default: module.TimerApp })))
          : surface === 'timer-settings' || surface === 'timer-campaign'
            ? React.lazy(() => import('./timer/TimerApp').then((module) => ({ default: module.TimerApp })))
            : surface === 'agent-quick'
              ? React.lazy(() => import('./agent/AgentQuickQuestion').then((module) => ({ default: module.AgentQuickQuestion })))
              : surface === 'game-radar-settings'
                ? React.lazy(() => import('./components/overlays/GameRadarControl').then((module) => ({ default: module.GameRadarSettings })))
                : surface === 'game-radar-diagnostics'
                  ? React.lazy(() => import('./components/overlays/GameRadarLogWindow').then((module) => ({ default: module.GameRadarLogWindow })))
                    : surface === 'reference-overlay'
                      ? React.lazy(() => import('./components/ReferenceOverlayApp').then((module) => ({ default: module.ReferenceOverlayApp })))
                  : React.lazy(() => import('./App').then((module) => ({ default: module.default })))

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><React.Suspense fallback={null}><Root /></React.Suspense></React.StrictMode>,
)
