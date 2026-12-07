import { ActiveSessionsSection } from '../components/ActiveSessionsSection'
import { ChangePasswordSection } from '../components/ChangePasswordSection'
import { ConnectedAccountsSection } from '../components/ConnectedAccountsSection'
import { TwoFactorSection } from '../components/TwoFactorSection'
import { useApp } from '../context'
import { t, type TranslationKey } from '../i18n'
import { PageIntro } from './shared'

/** Role codes (e.g. 'super_admin') shown as translated labels;
 * genuinely unknown codes fall back to the raw value. */
const ROLE_LABEL: Record<string, TranslationKey> = {
  super_admin: 'roleSuperAdmin',
  operator: 'roleOperator',
  viewer: 'roleViewer',
  client: 'roleClient',
}


export function ProfilePage() {
  const { lang, user } = useApp()
  // Gradient avatar circle with initials, name + role
  // badge + email in the header, then the account fields as a labelled
  // read-only form inside a glass card. AutoDS has no profile-update
  // endpoint and no OAuth, so the fields stay read-only — the same
  // data as before, presented the same way. Two-factor authentication
  // (TOTP authenticator app) lives in the section below.
  const name = user?.username || '—'
  const roleKey = user?.role ? ROLE_LABEL[user.role] : undefined
  const roleLabel = roleKey ? t(lang, roleKey) : (user?.role ?? '')
  const initials = name
    .split(/[@\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('') || '?'
  return (
    <>
      <PageIntro title={t(lang, 'profile')} />
      <div className="profile-container col-span-full">
        <div className="profile-cards">
          <div className="profile-column">
          <section data-testid="profile-card" className="glass-card profile-card" aria-label={t(lang, 'profile')}>
            <h3>{t(lang, 'profile')}</h3>
            <div className="avatar-row">
              <span className="avatar-preview" aria-hidden="true">
                <span className="avatar-initials">{initials}</span>
              </span>
              <div className="avatar-name">
                <span className="avatar-name-text">{name}</span>
                {user?.role && <span className="badge badge-accent">{roleLabel}</span>}
                {user?.email && <span className="avatar-email">{user.email}</span>}
              </div>
            </div>
            <form className="profile-form" onSubmit={(event) => event.preventDefault()}>
              <label className="field-label" htmlFor="profile-username">{t(lang, 'username')}</label>
              <input id="profile-username" type="text" value={user?.username || ''} readOnly />
              <label className="field-label" htmlFor="profile-email">{t(lang, 'email')}</label>
              <input id="profile-email" type="email" value={user?.email || ''} readOnly />
              <label className="field-label" htmlFor="profile-role">{t(lang, 'role')}</label>
              <input id="profile-role" type="text" value={roleLabel} readOnly />
              <label className="field-label" htmlFor="profile-language">{t(lang, 'language')}</label>
              <input id="profile-language" type="text" value={lang.toUpperCase()} readOnly />
            </form>
          </section>
          <ChangePasswordSection lang={lang} />
          </div>
          <div className="profile-column">
          <TwoFactorSection lang={lang} />
          <ConnectedAccountsSection lang={lang} />
          <ActiveSessionsSection lang={lang} />
          </div>
        </div>
      </div>
    </>
  )
}
