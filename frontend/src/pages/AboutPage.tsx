import { useLiveQuery } from '../components/widgets'
import { usePanelName } from '../components/Layout'
import { useApp } from '../context'
import { t } from '../i18n'
import { useState } from 'react'
import { PANEL_VERSION } from '../version'
import { Globe, Heart, Info, Sparkles } from 'lucide-react'
import './AboutPage.css'

const GITHUB_URL = 'https://github.com/rzatkv/AutoDS'
const AUTHOR_URL = 'https://github.com/rzatkv'

type AboutTab = 'whatsNew' | 'systemInfo' | 'links' | 'credits'

const TABS: AboutTab[] = ['whatsNew', 'systemInfo', 'links', 'credits']
const TAB_KEYS: Record<AboutTab, string> = {
  whatsNew: 'aboutWhatsNew',
  systemInfo: 'aboutSystemInfo',
  links: 'aboutLinks',
  credits: 'aboutCredits',
}
const TAB_ICONS: Record<AboutTab, React.ReactNode> = {
  whatsNew: <Sparkles size={16} aria-hidden="true" />,
  systemInfo: <Info size={16} aria-hidden="true" />,
  links: <Globe size={16} aria-hidden="true" />,
  credits: <Heart size={16} aria-hidden="true" />,
}
const FEATURE_KEYS = [
  'aboutFeatureOrders',
  'aboutFeatureMonitoring',
  'aboutFeaturePolicies',
  'aboutFeatureDevices',
] as const

/** About page (rebuild 2026-12-01): mirrors the LicenseManagerPro About
 * look and structure — hero card on top (logo, gradient app name,
 * panel version, description) + a pill tab strip + one glass card per
 * tab, centered in a max-width 880px column — with AutoDS's own
 * content: panel version (from package.json via src/version.ts),
 * WHMCS module version (GET /whmcs/module/info), AutoDS features,
 * links and credits; no price anywhere. The WHMCS module version is
 * a separate value from the panel version, shown under its own label. */
export function AboutPage() {
  const { lang, navigate } = useApp()
  const [tab, setTab] = useState<AboutTab>('whatsNew')
  // Panel display name (round 3, item J): the admin-set name, fa only
  // for the Persian UI and en for every other locale.
  const panelName = usePanelName()
  const moduleInfo = useLiveQuery<{ version: string; filename: string; name: string }>(
    '/whmcs/module/info', { version: '1.1.0', filename: '', name: 'AutoDS Traffic WHMCS Module' },
  )
  // Panel version (single source of truth: package.json) vs module
  // version (GET /whmcs/module/info) — two different versions, shown
  // under their own labels; the module version is never the panel version.
  const moduleVersion = moduleInfo.data.version || '1.1.0'
  return (
    <div className="about-container col-span-full">
      <section className="about-hero glass-card" data-testid="about-hero">
        <img className="about-logo" src={`${import.meta.env.BASE_URL}logo.svg`} alt="AutoDS" />
        <div className="about-hero-text">
          <h1 className="gradient-text">{panelName}</h1>
          <p className="about-version">
            {t(lang, 'aboutPanelVersion')}: <span data-testid="about-version">{PANEL_VERSION}</span>
          </p>
          <p className="about-description">{t(lang, 'aboutDescription')}</p>
        </div>
      </section>

      <div className="about-tabs" data-testid="about-tabs" role="tablist" aria-label={t(lang, 'about')}>
        {TABS.map((id) => (
          <button key={id} type="button" role="tab" data-testid={`about-tab-${id}`}
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`about-tab${tab === id ? ' active' : ''}`}>
            {TAB_ICONS[id]}
            <span>{t(lang, TAB_KEYS[id] as never)}</span>
          </button>
        ))}
      </div>

      <div className="about-tab-panel" data-testid="about-tab-panel" key={tab}>
        {tab === 'whatsNew' && (
          <section className="about-card glass-card">
            <h2>{t(lang, 'aboutWhatsNew')}</h2>
            <ul className="about-whats-new" data-testid="about-features">
              {FEATURE_KEYS.map((key) => (
                <li key={key}>{t(lang, key)}</li>
              ))}
            </ul>
          </section>
        )}
        {tab === 'systemInfo' && (
          <section className="about-card glass-card">
            <h2>{t(lang, 'aboutSystemInfo')}</h2>
            <dl className="about-info-list" data-testid="about-system-info">
              <div><dt>{t(lang, 'aboutProduct')}</dt><dd>{panelName}</dd></div>
              <div><dt>{t(lang, 'aboutPanelVersion')}</dt><dd data-testid="about-panel-version">{PANEL_VERSION}</dd></div>
              <div><dt>{t(lang, 'whmcsModule')}</dt><dd>{moduleInfo.data.name}</dd></div>
              <div><dt>{t(lang, 'moduleVersion')}</dt><dd data-testid="about-module-version">{moduleVersion}</dd></div>
            </dl>
          </section>
        )}
        {tab === 'links' && (
          <section className="about-card glass-card">
            <h2>{t(lang, 'aboutLinks')}</h2>
            <ul className="about-links">
              <li><button type="button" className="about-link-button" onClick={() => navigate('api-docs')}>{t(lang, 'apiDocs')}</button></li>
              <li><button type="button" className="about-link-button" onClick={() => navigate('downloads')}>{t(lang, 'downloads')}</button></li>
              <li><button type="button" className="about-link-button" onClick={() => navigate('settings')}>{t(lang, 'settings')}</button></li>
              <li><button type="button" className="about-link-button" onClick={() => navigate('usage-guide')}>{t(lang, 'usageGuide')}</button></li>
              <li>
                <span>{t(lang, 'githubRepo')}: </span>
                <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" data-testid="about-github-link">
                  {GITHUB_URL}
                </a>
              </li>
            </ul>
          </section>
        )}
        {tab === 'credits' && (
          <section className="about-card glass-card">
            <h2>{t(lang, 'aboutCredits')}</h2>
            <p className="about-credit" data-testid="about-credit">
              {lang === 'fa' ? (
                <>ساخته شده با <Heart size={14} aria-hidden="true" fill="currentColor" /> توسط <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">Reza Karimi</a></>
              ) : (
                <>Built with <Heart size={14} aria-hidden="true" fill="currentColor" /> by <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">Reza Karimi</a></>
              )}
            </p>
            <p>{t(lang, 'aboutCreditsNote')}</p>
          </section>
        )}
      </div>
    </div>
  )
}
