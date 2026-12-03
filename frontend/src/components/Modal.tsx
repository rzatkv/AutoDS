import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useApp } from '../context'
import { formatBytes, formatDateTimeInSystem, t } from '../i18n'
import { usedPercentOf, type Alert, type ServiceItem } from '../mockData'
import { SEVERITY_LABEL, StatusPill } from './widgets'

/**
 * Shared animated glass modal: fade + scale-in panel on a
 * blurred backdrop, closable via ×, Escape and backdrop click. Rendered
 * through a portal to document.body so no ancestor's backdrop-filter
 * or overflow can clip it. Content is capped to the viewport with its
 * own scroll, so nothing overflows at 360px phone width.
 */

export function Modal({ title, onClose, size, testId, children, footer }: {
  title: string
  onClose: () => void
  size?: 'sm' | 'md'
  testId?: string
  children: ReactNode
  footer?: ReactNode
}) {
  const { lang } = useApp()
  const panelRef = useRef<HTMLDivElement>(null)
  // Durable typing fix (round 3, 2026-12-01): this effect MUST be
  // mount-only. It used to depend on `onClose`, and callers pass fresh
  // inline arrows, so every keystroke re-ran it and stole focus from
  // the input back to the panel (only the first typed character kept).
  // A ref holds the latest onClose so Escape still calls the current
  // handler without ever re-running the effect.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [])

  return createPortal(
    <div className="modal-root" data-testid={testId || 'modal'}>
      <div
        className="modal-backdrop"
        data-testid="modal-backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        className={`modal-panel${size === 'sm' ? ' modal-panel--sm' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
        tabIndex={-1}
      >
        <div className="modal-head">
          <h3 className="modal-title">{title}</h3>
          <button
            type="button"
            data-testid="modal-close"
            className="modal-close"
            aria-label={t(lang, 'close')}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-actions">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** Small confirm dialog for destructive actions (disable, delete,
 * reset): clear confirm/cancel, danger-styled confirm button. */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: {
  title: string
  message: string
  confirmLabel?: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const { lang } = useApp()
  return (
    <Modal title={title} onClose={onCancel} size="sm" testId="confirm-dialog">
      <p className="modal-message">{message}</p>
      <div className="modal-actions">
        <button type="button" data-testid="confirm-dialog-cancel" className="btn-ghost" onClick={onCancel}>
          {t(lang, 'cancel')}
        </button>
        <button type="button" data-testid="confirm-dialog-confirm" className="btn-danger" onClick={onConfirm}>
          {confirmLabel || t(lang, 'confirm')}
        </button>
      </div>
    </Modal>
  )
}

export type DetailRow = Record<string, string | number | boolean>

const BYTE_KEYS = new Set(['quota_bytes', 'used_bytes', 'remaining_bytes', 'monthly_quota_bytes', 'bytes_total'])

/** Generic key/value detail modal for one table row (devices, admins,
 * audit/system logs, notification history/channels, templates,
 * policies): every field of the row, byte values human-readable. */
export function RowDetailModal({ title, row, onClose }: {
  title: string
  row: DetailRow
  onClose: () => void
}) {
  const { lang } = useApp()
  return (
    <Modal title={title} onClose={onClose} testId="row-detail-modal">
      <dl className="stat-list">
        {Object.entries(row).map(([key, value]) => (
          <div key={key} className="stat-row">
            <dt>{key}</dt>
            <dd className="key-cell">
              {typeof value === 'number' && BYTE_KEYS.has(key) ? formatBytes(value, lang) : String(value)}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}

/** One alert, full text: threshold, severity, service, trigger time
 * and what happened, plus a shortcut to the notifications page. */
export function AlertDetailModal({ alert, onClose }: {
  alert: Alert
  onClose: () => void
}) {
  const { lang, calendarSystem, navigate } = useApp()
  const tone = alert.severity === 'critical'
    ? 'status-expired'
    : alert.severity === 'warning'
      ? 'status-revoked'
      : 'status-inactive'
  return (
    <Modal title={t(lang, 'alertDetails')} onClose={onClose} testId="alert-detail-modal">
      <dl className="stat-list">
        <div className="stat-row">
          <dt>{t(lang, 'threshold')}</dt>
          <dd>{alert.threshold_percent}%</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'severity')}</dt>
          <dd><span className={`status-pill ${tone}`}>{t(lang, SEVERITY_LABEL[alert.severity])}</span></dd>
        </div>
        {alert.service_public_id && (
          <div className="stat-row">
            <dt>{t(lang, 'service')}</dt>
            <dd className="key-cell">{alert.service_public_id}</dd>
          </div>
        )}
        <div className="stat-row">
          <dt>{t(lang, 'triggeredAt')}</dt>
          <dd>{formatDateTimeInSystem(alert.triggered_at, calendarSystem, lang)}</dd>
        </div>
      </dl>
      <p className="modal-message">{t(lang, 'alertMessage')}</p>
      <div className="modal-actions">
        <button
          type="button"
          data-testid="alert-detail-view-all"
          className="btn-ghost"
          onClick={() => { onClose(); navigate('notifications') }}
        >
          {t(lang, 'viewAll')}
        </button>
        <button type="button" className="btn-primary" onClick={onClose}>
          {t(lang, 'close')}
        </button>
      </div>
    </Modal>
  )
}

/** One service, full details: quota, used, remaining, used percent
 * with a progress bar, status. (The separate service-detail page was
 * removed in the dedup-ux round; this popup is the detail view now.) */
export function ServiceDetailModal({ service, onClose }: {
  service: ServiceItem
  onClose: () => void
}) {
  const { lang } = useApp()
  const used = service.used_bytes ?? 0
  const remaining = Math.max(0, service.monthly_quota_bytes - used)
  const percent = usedPercentOf(service)
  return (
    <Modal title={service.public_id} onClose={onClose} testId="service-detail-modal">
      <dl className="stat-list">
        {service.customer && (
          <div className="stat-row">
            <dt>{t(lang, 'customer')}</dt>
            <dd>{service.customer}</dd>
          </div>
        )}
        <div className="stat-row">
          <dt>{t(lang, 'package')}</dt>
          <dd>{service.package}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'quota')}</dt>
          <dd>{formatBytes(service.monthly_quota_bytes, lang)}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'used')}</dt>
          <dd>{formatBytes(used, lang)}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'remaining')}</dt>
          <dd>{formatBytes(remaining, lang)}</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'usedPercent')}</dt>
          <dd>{percent}%</dd>
        </div>
        <div className="stat-row">
          <dt>{t(lang, 'status')}</dt>
          <dd>
            <StatusPill
              status={service.status}
              label={t(lang, service.status === 'active' ? 'active' : 'suspended')}
            />
          </dd>
        </div>
      </dl>
      <div className="progress-track">
        <div
          role="progressbar"
          aria-label={t(lang, 'usedPercent')}
          aria-valuenow={Math.min(100, percent)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="progress-fill"
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
      <div className="modal-actions">
        <button type="button" className="btn-primary" onClick={onClose}>
          {t(lang, 'close')}
        </button>
      </div>
    </Modal>
  )
}

/** All alerts in one list modal (opened from the dashboard alerts
 * summary card); tapping one opens its detail modal. */
export function AlertsListModal({ alerts, onClose, onSelect }: {
  alerts: Alert[]
  onClose: () => void
  onSelect: (alert: Alert) => void
}) {
  const { lang } = useApp()
  return (
    <Modal title={t(lang, 'allAlerts')} onClose={onClose} testId="alerts-list-modal">
      {alerts.length === 0 ? (
        <p className="dashboard-empty">{t(lang, 'noAlerts')}</p>
      ) : (
        <ul className="alert-list">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <button
                type="button"
                data-testid={`alert-list-${alert.id}`}
                className="alert-row alert-row-btn"
                onClick={() => onSelect(alert)}
              >
                <span>{alert.threshold_percent}% · {alert.service_public_id}</span>
                <span className={`status-pill ${alert.severity === 'critical' ? 'status-expired' : alert.severity === 'warning' ? 'status-revoked' : 'status-inactive'}`}>{t(lang, SEVERITY_LABEL[alert.severity])}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
