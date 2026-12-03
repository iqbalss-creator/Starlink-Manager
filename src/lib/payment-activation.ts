import type { SupabaseClient } from '@supabase/supabase-js'
import { mikrotikQuery } from '@/lib/mikrotik'
import { generatePurchasedVoucherCode } from '@/lib/voucher-format'

function formatMikrotikDate(date: Date) {
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  const d = date.getDate().toString().padStart(2, '0')
  const m = months[date.getMonth()]
  const y = date.getFullYear()
  return `${m}/${d}/${y}`
}

function formatMikrotikTime(date: Date) {
  const h = date.getHours().toString().padStart(2, '0')
  const m = date.getMinutes().toString().padStart(2, '0')
  const s = date.getSeconds().toString().padStart(2, '0')
  return `${h}:${m}:${s}`
}

/**
 * Extends a customer's expiry_date, activates their account, and syncs MikroTik hotspot/scheduler.
 */
export async function extendCustomerAndSyncMikrotik(params: {
  supabase: SupabaseClient
  customerId: string
  durationDays: number
  voucherId?: string | null
}) {
  const { supabase, customerId, durationDays, voucherId } = params

  const { data: customerData, error: custError } = await supabase
    .from('customers')
    .select('id, mikrotik_username, expiry_date')
    .eq('id', customerId)
    .single()

  if (custError || !customerData) {
    throw new Error('Gagal mengambil data pelanggan: ' + (custError?.message || 'Tidak ditemukan'))
  }

  // Mark voucher as paid if provided
  if (voucherId) {
    await supabase
      .from('vouchers')
      .update({ payment_status: 'Lunas' })
      .eq('id', voucherId)
  }

  let newExpiryDate = new Date()
  const currentExpiryDate = customerData.expiry_date ? new Date(customerData.expiry_date) : null
  if (currentExpiryDate && currentExpiryDate > new Date()) {
    newExpiryDate = new Date(currentExpiryDate)
  }
  newExpiryDate.setDate(newExpiryDate.getDate() + Math.max(1, durationDays))

  const { error: updateError } = await supabase
    .from('customers')
    .update({
      expiry_date: newExpiryDate.toISOString(),
      status: 'Aktif',
    })
    .eq('id', customerId)

  if (updateError) {
    throw new Error('Gagal mengupdate masa aktif pelanggan: ' + updateError.message)
  }

  const mkUser = customerData.mikrotik_username
  if (mkUser) {
    try {
      await mikrotikQuery('/ip/hotspot/user/set', [`=numbers=${mkUser}`, '=disabled=no'])

      const schedulerName = `suspend-${mkUser}`
      const mDate = formatMikrotikDate(newExpiryDate)
      const mTime = formatMikrotikTime(newExpiryDate)

      try {
        await mikrotikQuery('/system/scheduler/remove', [`=numbers=${schedulerName}`])
      } catch {
        // Ignore if scheduler doesn't exist yet
      }

      await mikrotikQuery('/system/scheduler/add', [
        `=name=${schedulerName}`,
        `=start-date=${mDate}`,
        `=start-time=${mTime}`,
        `=on-event=/ip hotspot user disable [find name="${mkUser}"]`,
      ])
    } catch (err) {
      console.error('MikroTik Sync Error:', err)
    }
  }

  return newExpiryDate
}

/**
 * Fulfills a paid public voucher order (idempotent by invoice number).
 */
export async function fulfillPublicVoucherPurchase(params: {
  supabase: SupabaseClient
  invoiceNumber: string
  channelId?: string | null
}) {
  const { supabase, invoiceNumber, channelId } = params

  const { data: existingVoucher } = await supabase
    .from('vouchers')
    .select('id, mikrotik_username')
    .eq('comment', `DOKU:${invoiceNumber}`)
    .maybeSingle()

  if (existingVoucher) {
    return { alreadyProcessed: true, voucherCode: existingVoucher.mikrotik_username as string }
  }

  const { data: orderLog } = await supabase
    .from('system_logs')
    .select('new_data')
    .eq('entity_type', 'DOKU_PUBLIC_ORDER')
    .eq('entity_id', invoiceNumber)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const orderData = orderLog?.new_data as
    | {
        package_id: string
        package_name: string
        price: number
        duration_days: number
        buyer_name?: string
        buyer_phone?: string
      }
    | undefined

  if (!orderData?.package_id) {
    throw new Error(`Order publik untuk ${invoiceNumber} tidak ditemukan`)
  }

  const voucherCode = generatePurchasedVoucherCode({
    packageName: orderData.package_name,
    durationDays: orderData.duration_days,
    buyerName: orderData.buyer_name || '',
    buyerPhone: orderData.buyer_phone || '',
  })

  try {
    await mikrotikQuery('/ip/hotspot/user/add', [
      `=name=${voucherCode}`,
      `=password=${voucherCode}`,
      `=profile=${orderData.package_name}`,
      `=comment=DOKU:${invoiceNumber}`,
    ])
  } catch (err) {
    console.error('MikroTik public voucher add error:', err)
  }

  const { error: insertVoucherError } = await supabase.from('vouchers').insert([
    {
      customer_id: null,
      agent_id: null,
      mikrotik_username: voucherCode,
      package_id: orderData.package_id,
      server: 'all',
      status: 'Belum Digunakan',
      payment_status: 'Lunas',
      comment: `DOKU:${invoiceNumber}`,
    },
  ])

  if (insertVoucherError) {
    throw new Error('Gagal menyimpan voucher baru: ' + insertVoucherError.message)
  }

  await supabase.from('system_logs').insert([
    {
      action_type: 'UPDATE',
      entity_type: 'DOKU_PUBLIC_ORDER_PAID',
      entity_id: invoiceNumber,
      new_data: {
        invoice_number: invoiceNumber,
        voucher_code: voucherCode,
        package_name: orderData.package_name,
        amount: orderData.price,
        channel: channelId || null,
      },
    },
  ])

  return { alreadyProcessed: false, voucherCode }
}
