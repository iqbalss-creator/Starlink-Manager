import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createClient } from '@/utils/supabase/server'
import { createDokuCheckoutPayment } from '@/lib/doku'

export async function POST(request: NextRequest) {
  try {
    if (process.env.DOKU_PAYMENTS_ENABLED !== 'true') {
      return NextResponse.json(
        { error: 'Pembayaran online sedang dikunci/dinonaktifkan sementara.' },
        { status: 503 }
      )
    }

    const cookieStore = await cookies()
    const sessionStr = cookieStore.get('portal_session')?.value

    if (!sessionStr) {
      return NextResponse.json({ error: 'Sesi portal tidak ditemukan, silakan login ulang.' }, { status: 401 })
    }

    const session = JSON.parse(sessionStr) as { voucherId?: string; customerId?: string | null }
    const body = await request.json()
    const { voucherId, packageId, quantity = 1, mode = 'renew' } = body as {
      voucherId?: string
      packageId?: string
      quantity?: number
      mode?: 'pay_bill' | 'renew'
    }

    if (!voucherId) {
      return NextResponse.json({ error: 'ID voucher wajib diisi.' }, { status: 400 })
    }

    const supabase = await createClient()

    // Fetch voucher & its linked package
    const { data: voucher, error: voucherError } = await supabase
      .from('vouchers')
      .select('id, customer_id, mikrotik_username, payment_status, package_id, packages(id, name, price, duration_days)')
      .eq('id', voucherId)
      .single()

    if (voucherError || !voucher) {
      return NextResponse.json({ error: 'Voucher tidak ditemukan.' }, { status: 404 })
    }

    // Verify ownership against portal session
    const ownsByCustomer = session.customerId && voucher.customer_id === session.customerId
    const ownsByVoucher = session.voucherId && voucher.id === session.voucherId
    if (!ownsByCustomer && !ownsByVoucher) {
      return NextResponse.json({ error: 'Akses ditolak untuk voucher ini.' }, { status: 403 })
    }

    let targetPkg: { id: string; name: string; price: number; duration_days: number } | null = null
    const qty = Math.max(1, Math.min(12, Number(quantity) || 1))

    if (mode === 'renew' && packageId) {
      const { data: pkgData, error: pkgError } = await supabase
        .from('packages')
        .select('id, name, price, duration_days')
        .eq('id', packageId)
        .single()

      if (pkgError || !pkgData) {
        return NextResponse.json({ error: 'Paket yang dipilih tidak ditemukan.' }, { status: 404 })
      }
      targetPkg = pkgData
    } else {
      const rawPkg = Array.isArray(voucher.packages) ? voucher.packages[0] : voucher.packages
      if (rawPkg) {
        targetPkg = rawPkg
      }
    }

    if (!targetPkg || !targetPkg.price || targetPkg.price <= 0) {
      return NextResponse.json({ error: 'Harga paket tidak valid untuk pembayaran online.' }, { status: 400 })
    }

    const totalAmount = mode === 'pay_bill' ? targetPkg.price : targetPkg.price * qty
    const totalDays = mode === 'pay_bill' ? targetPkg.duration_days : targetPkg.duration_days * qty

    // Fetch customer details if available
    let customerName = 'Pelanggan WiFi'
    let customerPhone = ''
    if (voucher.customer_id) {
      const { data: cust } = await supabase
        .from('customers')
        .select('name, whatsapp_number')
        .eq('id', voucher.customer_id)
        .single()
      if (cust) {
        customerName = cust.name || customerName
        customerPhone = cust.whatsapp_number || ''
      }
    }

    const invoiceNumber = `INV-DOKU-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`
    const itemLabel =
      mode === 'pay_bill'
        ? `Tagihan Voucher ${voucher.mikrotik_username} (${targetPkg.name})`
        : `Perpanjang ${voucher.mikrotik_username} - ${targetPkg.name} x${qty}`

    const origin = request.nextUrl.origin
    const callbackUrl = `${origin}/portal?payment=success&invoice=${encodeURIComponent(invoiceNumber)}`
    const callbackUrlCancel = `${origin}/portal?payment=cancelled&invoice=${encodeURIComponent(invoiceNumber)}`

    const dokuResult = await createDokuCheckoutPayment({
      invoiceNumber,
      amount: totalAmount,
      customerName,
      customerPhone,
      itemName: itemLabel,
      callbackUrl,
      callbackUrlCancel,
    })

    const notes = `[DOKU:${invoiceNumber}] voucher:${voucher.id} days:${totalDays} | ${itemLabel}`

    if (voucher.customer_id) {
      const { error: insertError } = await supabase.from('payments').insert([
        {
          customer_id: voucher.customer_id,
          amount: totalAmount,
          method: 'DOKU Checkout',
          notes,
          status: 'Pending',
        },
      ])

      if (insertError) {
        console.error('Failed to insert pending payment:', insertError)
      }
    }

    await supabase.from('system_logs').insert([
      {
        action_type: 'INSERT',
        entity_type: 'DOKU_CHECKOUT',
        entity_id: voucher.customer_id || voucher.id,
        new_data: {
          invoice_number: invoiceNumber,
          amount: totalAmount,
          voucher_code: voucher.mikrotik_username,
          mode,
        },
      },
    ])

    return NextResponse.json({
      paymentUrl: dokuResult.paymentUrl,
      invoiceNumber: dokuResult.invoiceNumber,
    })
  } catch (error) {
    console.error('Create DOKU Payment Error:', error)
    return NextResponse.json(
      { error: (error as Error).message || 'Gagal memproses pembayaran DOKU' },
      { status: 500 }
    )
  }
}
