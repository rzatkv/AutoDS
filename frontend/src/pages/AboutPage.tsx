import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { PageIntro } from './shared'
import { useState } from 'react'
import { PANEL_VERSION } from '../version'
import { Check, Heart } from 'lucide-react'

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

/** About page: hero card on top + the four cards behind tabs — one card
 * at a time, so the page never scrolls at any width. Panel version
 * (from package.json via src/version.ts), product info, links and
 * branding; no price anywhere. The WHMCS module version is a separate
 * value from GET /whmcs/module/info, labelled as the module version. */
export function AboutPage() {
  const { lang } = useApp()
  const [tab, setTab] = useState<AboutTab>('whatsNew')
  const moduleInfo = useLiveQuery<{ version: string; filename: string; name: string }>(
    '/whmcs/module/info', { version: '1.1.0', filename: '', name: 'AutoDS Traffic WHMCS Module' },
  )
  // Panel version (single source of truth: package.json) vs module
  // version (GET /whmcs/module/info) — two different versions, shown
  // under their own labels; the module version is never the panel version.
  const moduleVersion = moduleInfo.data.version || '1.1.0'
  return (
    <>
      <PageIntro title={t(lang, 'about')} />
      <div className="col-span-full glass-card chart-card" data-testid="about-hero">
        <div className="layout-brand">
          <img className="layout-brand-logo" src={`${import.meta.env.BASE_URL}logo.svg`} alt="AutoDS" />
          <span className="gradient-text">{t(lang, 'appName')}</span>
        </div>
        <p className="settings-meta">
          {t(lang, 'aboutPanelVersion')}: <span data-testid="about-version">{PANEL_VERSION}</span>
        </p>
        <p>{t(lang, 'aboutDescription')}</p>
      </div>
      <div className="col-span-full">
        <div className="chip-row" data-testid="about-tabs" role="tablist">
          {TABS.map((id) => (
            <button key={id} type="button" role="tab" data-testid={`about-tab-${id}`}
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`chip${tab === id ? ' active' : ''}`}>
              {tab === id && <Check size={14} aria-hidden="true" />}
              {t(lang, TAB_KEYS[id] as never)}
            </button>
          ))}
        </div>
      </div>
      <div className="col-span-full glass-card chart-card" data-testid="about-tab-panel">
        {tab === 'whatsNew' && (
          <ul className="stat-list">
            <li className="stat-row"><span>{t(lang, 'serviceStatusGroups')}</span></li>
            <li className="stat-row"><span>{t(lang, 'hourlyTraffic')}</span></li>
            <li className="stat-row"><span>{t(lang, 'whmcsModule')}</span></li>
            <li className="stat-row"><span>{t(lang, 'apiKeys')}</span></li>
          </ul>
        )}
        {tab === 'systemInfo' && (
          <dl className="stat-list">
            <div className="stat-row"><dt>{t(lang, 'aboutProduct')}</dt><dd>{t(lang, 'appName')}</dd></div>
            <div className="stat-row"><dt>{t(lang, 'aboutPanelVersion')}</dt><dd data-testid="about-panel-version">{PANEL_VERSION}</dd></div>
            <div className="stat-row"><dt>{t(lang, 'whmcsModule')}</dt><dd>{moduleInfo.data.name}</dd></div>
            <div className="stat-row"><dt>{t(lang, 'moduleVersion')}</dt><dd data-testid="about-module-version">{moduleVersion}</dd></div>
          </dl>
        )}
        {tab === 'links' && (
          <ul className="stat-list">
            <li className="stat-row">
              <span>{t(lang, 'githubRepo')}</span>
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" data-testid="about-github-link">
                {GITHUB_URL}
              </a>
            </li>
          </ul>
        )}
        {tab === 'credits' && (
          <p data-testid="about-credit">
            {lang === 'fa' ? (
              <>ساخته شده با <Heart size={14} aria-hidden="true" fill="currentColor" /> توسط <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">Reza Karimi</a></>
            ) : (
              <>Built with <Heart size={14} aria-hidden="true" fill="currentColor" /> by <a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer">Reza Karimi</a></>
            )}
          </p>
        )}
      </div>
    </>
  )
}
