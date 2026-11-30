import { Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'


export function CustomersPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{
    customers: Array<{
      id: number; whmcs_client_id: number; display_name: string; email: string
      status: string; service_count: number; total_quota_bytes: number
      used_bytes: number; used_percent: number
    }>
  }>('/customers', { customers: [] })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const detail = useLiveQuery<{
    customer: {
      id: number; whmcs_client_id: number; display_name: string; email: string
      status: string; service_count: number; total_quota_bytes: number
      used_bytes: number; used_percent: number
      services: Array<{
        public_id: string; package: string; status: string
        monthly_quota_bytes: number; used_bytes: number; used_percent: number
        service_group: string | null
      }>
    } | null
  }>(selectedId === null ? '' : `/customers/${selectedId}`, { customer: null })
  return (
    <>
      <PageIntro title={t(lang, 'customers')} note={t(lang, 'whmcsSource')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          data.customers.length === 0 ? (
            <EmptyState testId="customers-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="customers-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'email')}</th>
                    <th scope="col">{t(lang, 'whmcsClient')}</th>
                    <th scope="col">{t(lang, 'serviceCount')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.customers.map((customer) => (
                    <tr key={customer.id} onClick={() => setSelectedId(customer.id)} className="table-row-clickable">
                      <td>{customer.display_name}</td>
                      <td className="key-cell">{customer.email}</td>
                      <td>{customer.whmcs_client_id}</td>
                      <td>{customer.service_count}</td>
                      <td className="nowrap">{formatBytes(customer.used_bytes, lang)}</td>
                      <td>{customer.used_percent}%</td>
                      <td>
                        <StatusPill
                          status={customer.status === 'active' ? 'active' : 'suspended'}
                          label={t(lang, customer.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      {/* Popups round (user, 2026-11-30): a customer's services open
          as a portaled modal (row detail, like ServiceDetailModal),
          not as an inline panel under the table. */}
      {selectedId !== null && detail.data.customer && (
        <Modal title={detail.data.customer.display_name} onClose={() => setSelectedId(null)} testId="customer-detail-modal">
          <LoadState loading={detail.loading} error={detail.error} onRetry={detail.retry} />
          {!detail.loading && !detail.error && (
            <div className="table-wrap">
              <table data-testid="customer-services-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'package')}</th>
                    <th scope="col">{t(lang, 'quota')}</th>
                    <th scope="col">{t(lang, 'used')}</th>
                    <th scope="col">{t(lang, 'usedPercent')}</th>
                    <th scope="col">{t(lang, 'serviceGroups')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.customer.services.map((service) => (
                    <tr key={service.public_id}>
                      <td className="key-cell">{service.public_id}</td>
                      <td>{service.package}</td>
                      <td className="nowrap">{formatBytes(service.monthly_quota_bytes, lang)}</td>
                      <td className="nowrap">{formatBytes(service.used_bytes, lang)}</td>
                      <td>{service.used_percent}%</td>
                      <td>{service.service_group ?? '—'}</td>
                      <td>
                        <StatusPill
                          status={service.status === 'active' ? 'active' : 'suspended'}
                          label={t(lang, service.status === 'active' ? 'active' : 'suspended')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
