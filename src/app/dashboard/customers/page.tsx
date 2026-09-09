import { getCustomersPaginated, getContacts } from './actions'
import { getPackages } from '../packages/actions'
import { CustomerList } from './customer-list'
import { getUserRole } from '@/utils/roles'
import { mikrotikQuery } from '@/lib/mikrotik'

export const dynamic = 'force-dynamic'

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; search?: string; status?: string; pkg?: string }>
}) {
  const params = await searchParams
  const page = Math.max(1, parseInt(params.page || '1', 10))
  const search = params.search || ''
  const statusFilter = params.status || 'Semua'
  const packageFilter = params.pkg || 'Semua'

  // Semua fetch dijalankan parallel
  const [{ data: customers, total }, packages, role, hotspotResult] = await Promise.all([
    getCustomersPaginated({ page, search, statusFilter, packageFilter }),
    getPackages(),
    getUserRole(),
    mikrotikQuery('/ip/hotspot/print').catch(() => []),
  ])

  const hotspotServers: string[] = Array.isArray(hotspotResult)
    ? hotspotResult.map((s: any) => s.name)
    : []

  return (
    <CustomerList
      initialCustomers={customers as any}
      totalCustomers={total}
      currentPage={page}
      currentSearch={search}
      currentStatus={statusFilter}
      currentPackage={packageFilter}
      packages={packages}
      userRole={role}
      hotspotServers={hotspotServers}
    />
  )
}
