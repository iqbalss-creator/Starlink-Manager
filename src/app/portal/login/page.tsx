import { PortalLoginClient } from './portal-login-client'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { isPublicPurchasablePackage } from '@/lib/voucher-format'

export const dynamic = 'force-dynamic'

export default async function PortalLoginPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('portal_session')) {
    redirect('/portal')
  }

  const supabase = await createClient()
  const { data: packages } = await supabase
    .from('packages')
    .select('id, name, price, duration_days')
    .order('price', { ascending: true })

  const filteredPackages = (packages || []).filter((pkg) => isPublicPurchasablePackage(pkg.name))

  return <PortalLoginClient packages={filteredPackages} />
}
