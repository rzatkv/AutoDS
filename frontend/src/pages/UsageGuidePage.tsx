import { useState } from 'react'
import { Check } from 'lucide-react'
import { useApp } from '../context'
import { t, type TranslationKey } from '../i18n'
import { PageIntro } from './shared'
import { GUIDE_SECTIONS, type GuideSectionId } from './guideContent'
import manifest from '../assets/guide/manifest.json'
import { GUIDE_IMAGES } from '../assets/guide/images'

/** Pin coordinates measured on each screenshot (manifest.json):
 * image filename -> step number -> { x_pct, y_pct }. A step whose pin
 * is null in guideContent, or missing from the manifest, renders with
 * NO pin marker — coordinates are never invented. */
const PINS_BY_IMAGE: Record<string, Record<number, { x_pct: number; y_pct: number }>> = {}
for (const image of manifest.images) {
  const byStep: Record<number, { x_pct: number; y_pct: number }> = {}
  for (const pin of image.pins) byStep[pin.step] = { x_pct: pin.x_pct, y_pct: pin.y_pct }
  PINS_BY_IMAGE[image.filename] = byStep
}

const SECTION_IMAGES: Record<GuideSectionId, string> = {
  login: GUIDE_IMAGES['login'],
  dashboard: GUIDE_IMAGES['dashboard'],
  devices: GUIDE_IMAGES['devices'],
  nfsen: GUIDE_IMAGES['nfsen'],
  customers: GUIDE_IMAGES['customers'],
  services: GUIDE_IMAGES['services'],
  'traffic-basis': GUIDE_IMAGES['traffic-basis'],
  templates: GUIDE_IMAGES['templates'],
  policies: GUIDE_IMAGES['policies'],
  reports: GUIDE_IMAGES['reports'],
  settings: GUIDE_IMAGES['settings'],
}

/** i18n keys per section (guideContent.ts GUIDE_I18N_KEYS). Typed as
 * TranslationKey so a missing key fails the build, not the render. */
const SECTION_KEYS: Record<GuideSectionId, { title: TranslationKey; intro: TranslationKey; steps: TranslationKey[] }> = {
  login: { title: 'guideLoginTitle', intro: 'guideLoginIntro', steps: ['guideLoginStep1', 'guideLoginStep2', 'guideLoginStep3', 'guideLoginStep4', 'guideLoginStep5'] },
  dashboard: { title: 'guideDashboardTitle', intro: 'guideDashboardIntro', steps: ['guideDashboardStep1', 'guideDashboardStep2', 'guideDashboardStep3', 'guideDashboardStep4'] },
  devices: { title: 'guideDevicesTitle', intro: 'guideDevicesIntro', steps: ['guideDevicesStep1', 'guideDevicesStep2', 'guideDevicesStep3', 'guideDevicesStep4'] },
  nfsen: { title: 'guideNfsenTitle', intro: 'guideNfsenIntro', steps: ['guideNfsenStep1', 'guideNfsenStep2', 'guideNfsenStep3'] },
  customers: { title: 'guideCustomersTitle', intro: 'guideCustomersIntro', steps: ['guideCustomersStep1', 'guideCustomersStep2', 'guideCustomersStep3', 'guideCustomersStep4'] },
  services: { title: 'guideServicesTitle', intro: 'guideServicesIntro', steps: ['guideServicesStep1', 'guideServicesStep2', 'guideServicesStep3', 'guideServicesStep4', 'guideServicesStep5'] },
  'traffic-basis': { title: 'guideTrafficBasisTitle', intro: 'guideTrafficBasisIntro', steps: ['guideTrafficBasisStep1', 'guideTrafficBasisStep2', 'guideTrafficBasisStep3', 'guideTrafficBasisStep4'] },
  templates: { title: 'guideTemplatesTitle', intro: 'guideTemplatesIntro', steps: ['guideTemplatesStep1', 'guideTemplatesStep2', 'guideTemplatesStep3', 'guideTemplatesStep4', 'guideTemplatesStep5'] },
  policies: { title: 'guidePoliciesTitle', intro: 'guidePoliciesIntro', steps: ['guidePoliciesStep1', 'guidePoliciesStep2', 'guidePoliciesStep3', 'guidePoliciesStep4'] },
  reports: { title: 'guideReportsTitle', intro: 'guideReportsIntro', steps: ['guideReportsStep1', 'guideReportsStep2', 'guideReportsStep3', 'guideReportsStep4'] },
  settings: { title: 'guideSettingsTitle', intro: 'guideSettingsIntro', steps: ['guideSettingsStep1', 'guideSettingsStep2', 'guideSettingsStep3', 'guideSettingsStep4'] },
}

function GuideFigure({ image, alt, pins, testId }: {
  image: string
  alt: string
  pins: Array<{ step: number; x_pct: number; y_pct: number }>
  testId: string
}) {
  return (
    <figure className="guide-figure" data-testid={testId}>
      <img className="guide-shot" src={image} alt={alt} />
      {pins.map((pin) => (
        <span key={pin.step} className="guide-pin" data-testid={`guide-pin-${pin.step}`}
          style={{ left: `${pin.x_pct}%`, top: `${pin.y_pct}%` }} aria-hidden="true">
          {pin.step}
        </span>
      ))}
    </figure>
  )
}

/** Visual usage guide (2026-12-04 rebuild): 11 sections, each with a
 * screenshot carrying numbered pins overlaid at the manifest
 * coordinates, and a numbered step list below. Pins are positioned in
 * % so they track the image at any width.
 *
 * Pin reconciliation notes (do not "fix" by inventing coordinates):
 * - policies step 2 («سیاست جدید») lives on the Device Actions page,
 *   not on policies.jpg: it renders as a captioned second figure with
 *   the device-actions.jpg pin 2.
 * - settings step 1 has no pin (the General tab bar cannot share a
 *   viewport with the calendar setting); it renders without a marker.
 * - dashboard step 1 has no pin either: the hourly-traffic widget it
 *   describes sits below the fold of dashboard.jpg, so no coordinate
 *   on that shot points at it; the step renders without a marker. */
export function UsageGuidePage() {
  const { lang } = useApp()
  const [sectionId, setSectionId] = useState<GuideSectionId>('login')
  const section = GUIDE_SECTIONS.find((entry) => entry.id === sectionId) ?? GUIDE_SECTIONS[0]
  const keys = SECTION_KEYS[section.id]
  const mainPins = section.steps
    .filter((step) => step.pin !== null && PINS_BY_IMAGE[section.image]?.[step.pin])
    .map((step) => ({ step: step.pin as number, ...PINS_BY_IMAGE[section.image][step.pin as number] }))
  // Policies step 2 is pinned on the secondary (device-actions) shot.
  const secondaryPin = section.id === 'policies'
    ? PINS_BY_IMAGE['device-actions.jpg']?.[2]
      ? [{ step: 2, ...PINS_BY_IMAGE['device-actions.jpg'][2] }]
      : []
    : []
  return (
    <>
      <PageIntro title={t(lang, 'usageGuide')} />
      <div className="col-span-full">
        <div className="chip-row" data-testid="usage-guide-tabs" role="tablist">
          {GUIDE_SECTIONS.map((entry) => (
            <button key={entry.id} type="button" role="tab" data-testid={`guide-tab-${entry.id}`}
              aria-selected={sectionId === entry.id}
              onClick={() => setSectionId(entry.id)}
              className={`chip${sectionId === entry.id ? ' active' : ''}`}>
              {sectionId === entry.id && <Check size={14} aria-hidden="true" />}
              {t(lang, SECTION_KEYS[entry.id].title)}
            </button>
          ))}
        </div>
      </div>
      <div className="col-span-full glass-card chart-card" data-testid="usage-guide-panel">
        <h3 className="chart-title">{t(lang, keys.title)}</h3>
        <p className="guide-intro">{t(lang, keys.intro)}</p>
        <GuideFigure image={SECTION_IMAGES[section.id]} alt={t(lang, keys.title)}
          pins={mainPins} testId={`guide-figure-${section.id}`} />
        {section.id === 'policies' && (
          <figure className="guide-figure" data-testid="guide-figure-policies-secondary">
            <img className="guide-shot" src={GUIDE_IMAGES['device-actions']} alt={t(lang, 'guidePoliciesSecondaryCaption')} />
            {secondaryPin.map((pin) => (
              <span key={pin.step} className="guide-pin" data-testid={`guide-pin-${pin.step}`}
                style={{ left: `${pin.x_pct}%`, top: `${pin.y_pct}%` }} aria-hidden="true">
                {pin.step}
              </span>
            ))}
            <figcaption className="guide-caption">{t(lang, 'guidePoliciesSecondaryCaption')}</figcaption>
          </figure>
        )}
        <ol className="guide-steps">
          {keys.steps.map((stepKey, index) => (
            <li key={stepKey} className="guide-step" data-testid={`guide-step-${index + 1}`}>
              <span className="guide-step-num" aria-hidden="true">{index + 1}</span>
              <span>{t(lang, stepKey)}</span>
            </li>
          ))}
        </ol>
      </div>
    </>
  )
}
