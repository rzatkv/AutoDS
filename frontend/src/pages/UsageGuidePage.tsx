import { useApp } from '../context'
import { t } from '../i18n'
import { PageIntro } from './shared'
import { useState } from 'react'
import { Check } from 'lucide-react'

type GuideTab = 'device' | 'nfsen' | 'general'

const TABS: Array<{ id: GuideTab; label: string; steps: string[] }> = [
  { id: 'device', label: 'guideAddDevice', steps: ['guideDeviceStep1', 'guideDeviceStep2', 'guideDeviceStep3'] },
  { id: 'nfsen', label: 'guideAddNfsen', steps: ['guideNfsenStep1', 'guideNfsenStep2', 'guideNfsenStep3'] },
  { id: 'general', label: 'guideGeneral', steps: ['guideGeneralStep1', 'guideGeneralStep2', 'guideGeneralStep3', 'guideGeneralStep4'] },
]

/** Usage guide (widgets round): three tabs — how to add a device, how
 * to add an NfSen server, general step-by-step guide. */
export function UsageGuidePage() {
  const { lang } = useApp()
  const [tab, setTab] = useState<GuideTab>('device')
  const active = TABS.find((entry) => entry.id === tab) ?? TABS[0]
  return (
    <>
      <PageIntro title={t(lang, 'usageGuide')} />
      <div className="col-span-full">
        <div className="chip-row" data-testid="usage-guide-tabs" role="tablist">
          {TABS.map((entry) => (
            <button key={entry.id} type="button" role="tab" data-testid={`guide-tab-${entry.id}`}
              aria-selected={tab === entry.id}
              onClick={() => setTab(entry.id)}
              className={`chip${tab === entry.id ? ' active' : ''}`}>
              {tab === entry.id && <Check size={14} aria-hidden="true" />}
              {t(lang, entry.label as never)}
            </button>
          ))}
        </div>
      </div>
      <div className="col-span-full glass-card chart-card" data-testid="usage-guide-panel">
        <h3 className="chart-title">{t(lang, active.label as never)}</h3>
        <ol className="stat-list">
          {active.steps.map((step, index) => (
            <li key={step} className="stat-row" data-testid={`guide-step-${index + 1}`}>
              <span>{index + 1}. {t(lang, step as never)}</span>
            </li>
          ))}
        </ol>
      </div>
    </>
  )
}
