import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'
import './modifierPercentageSlider.css'

interface ModifierPercentageSliderProps {
  language: Language
  percentage: number
  onChange: (percentage: number) => void
}

export function ModifierPercentageSlider({ language, percentage, onChange }: ModifierPercentageSliderProps) {
  const label = uiText(language, 'Modifier percentage', '词缀取值比例', '詞綴取值比例', '속성 수치 비율')
  const percentageText = `${percentage}%`

  return (
    <label className="modifier-percentage-slider">
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={200}
        step={1}
        value={percentage}
        aria-label={label}
        aria-valuetext={percentageText}
        onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
      />
      <span className="modifier-percentage-value" aria-hidden="true">{percentageText}</span>
    </label>
  )
}
