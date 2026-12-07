import { useCallback, useState } from 'react'
import { Check, ChevronDown, ZoomIn } from 'lucide-react'
import { useApp } from '../context'
import { t, type TranslationKey } from '../i18n'
import { PageIntro } from './shared'
import { Modal } from '../components/Modal'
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

type GuidePin = { step: number; x_pct: number; y_pct: number }

type ExpandedShot = {
  image: string
  alt: string
  pins: GuidePin[]
  caption?: string
  testId: string
}

/** Minimal guide (2026-12-07): the section screenshot is a small
 * thumbnail now — the full shot opens in a popup on click, pins and
 * all. Pins are hidden on the thumbnail (unreadable at that size) and
 * shown only in the popup, where the image is full-size. */
function GuideThumbnail({ image, alt, hint, onExpand, testId }: {
  image: string
  alt: string
  hint: string
  onExpand: () => void
  testId: string
}) {
  return (
    <button type="button" className="guide-figure guide-figure--thumb" data-testid={testId}
      onClick={onExpand} aria-label={alt}>
      <img className="guide-shot" src={image} alt={alt} />
      <span className="guide-zoom-hint"><ZoomIn size={14} aria-hidden="true" />{hint}</span>
    </button>
  )
}

function GuideLargeFigure({ image, alt, pins, caption, testId }: {
  image: string
  alt: string
  pins: GuidePin[]
  caption?: string
  testId: string
}) {
  return (
    <figure className="guide-figure guide-figure--large" data-testid={testId}>
      <img className="guide-shot" src={image} alt={alt} />
      {pins.map((pin) => (
        <span key={pin.step} className="guide-pin" data-testid={`guide-pin-${pin.step}`}
          style={{ left: `${pin.x_pct}%`, top: `${pin.y_pct}%` }} aria-hidden="true">
          {pin.step}
        </span>
      ))}
      {caption && <figcaption className="guide-caption">{caption}</figcaption>}
    </figure>
  )
}

/** Admin FAQ (2026-12-07): real questions, answered from the panel's
 * actual behaviour — services/quotas, NfSen, WHMCS, roles, live data,
 * templates, settings, purchased traffic, sign-in. Anything not
 * verifiable from the code was left out (see the handoff report). */
const FAQ_KEYS: Array<{ q: TranslationKey; a: TranslationKey }> = [
  { q: 'guideFaqQ1', a: 'guideFaqA1' },
  { q: 'guideFaqQ2', a: 'guideFaqA2' },
  { q: 'guideFaqQ3', a: 'guideFaqA3' },
  { q: 'guideFaqQ4', a: 'guideFaqA4' },
  { q: 'guideFaqQ5', a: 'guideFaqA5' },
  { q: 'guideFaqQ6', a: 'guideFaqA6' },
  { q: 'guideFaqQ7', a: 'guideFaqA7' },
  { q: 'guideFaqQ8', a: 'guideFaqA8' },
  { q: 'guideFaqQ9', a: 'guideFaqA9' },
  { q: 'guideFaqQ10', a: 'guideFaqA10' },
]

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
  const [expanded, setExpanded] = useState<ExpandedShot | null>(null)
  const [openFaq, setOpenFaq] = useState<number | null>(null)
  const closeExpanded = useCallback(() => setExpanded(null), [])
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
        <GuideThumbnail image={SECTION_IMAGES[section.id]} alt={t(lang, keys.title)}
          hint={t(lang, 'guideZoomHint')} testId={`guide-figure-${section.id}`}
          onExpand={() => setExpanded({
            image: SECTION_IMAGES[section.id], alt: t(lang, keys.title), pins: mainPins,
            testId: `guide-figure-${section.id}-large`,
          })} />
        {section.id === 'policies' && (
          <GuideThumbnail image={GUIDE_IMAGES['device-actions']} alt={t(lang, 'guidePoliciesSecondaryCaption')}
            hint={t(lang, 'guideZoomHint')} testId="guide-figure-policies-secondary"
            onExpand={() => setExpanded({
              image: GUIDE_IMAGES['device-actions'], alt: t(lang, 'guidePoliciesSecondaryCaption'),
              pins: secondaryPin, caption: t(lang, 'guidePoliciesSecondaryCaption'),
              testId: 'guide-figure-policies-secondary-large',
            })} />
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
      <div className="col-span-full glass-card chart-card guide-faq" data-testid="guide-faq">
        <h3 className="chart-title">{t(lang, 'guideFaqTitle')}</h3>
        <div className="guide-faq-list">
          {FAQ_KEYS.map((entry, index) => {
            const open = openFaq === index
            return (
              <div key={entry.q} className="guide-faq-item">
                <button type="button" className="guide-faq-q" data-testid={`guide-faq-q-${index + 1}`}
                  aria-expanded={open} onClick={() => setOpenFaq(open ? null : index)}>
                  <span>{t(lang, entry.q)}</span>
                  <ChevronDown size={16} aria-hidden="true" className={open ? 'guide-faq-chevron-open' : undefined} />
                </button>
                {open && (
                  <p className="guide-faq-a" data-testid={`guide-faq-a-${index + 1}`}>{t(lang, entry.a)}</p>
                )}
              </div>
            )
          })}
        </div>
      </div>
      {expanded && (
        <Modal title={expanded.alt} onClose={closeExpanded} testId="guide-image-modal">
          <GuideLargeFigure image={expanded.image} alt={expanded.alt} pins={expanded.pins}
            caption={expanded.caption} testId={expanded.testId} />
        </Modal>
      )}
    </>
  )
}
