import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { checkDokuOrderStatus } from '@/lib/doku'
import { fulfillPublicVoucherPurchase } from '@/lib/payment-activation'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function GET(request: NextRequest) {
  const invoice = request.nextUrl.searchParams.get('invoice')
  if (!invoice) {
    return NextResponse.json(
      { error: 'Invoice parameter required' },
      { status: 400, headers: CORS_HEADERS }
    )
  }

  const supabase = await createClient()

  // 1. Check if voucher already exists in database
  const { data: voucher } = await supabase
    .from('vouchers')
    .select('id, mikrotik_username, payment_status, packages(name, price, duration_days)')
    .eq('comment', `DOKU:${invoice}`)
    .maybeSingle()

  if (voucher) {
    const pkg = Array.isArray(voucher.packages) ? voucher.packages[0] : voucher.packages
    return NextResponse.json(
      {
        paid: true,
        invoiceNumber: invoice,
        voucherCode: voucher.mikrotik_username,
        packageName: pkg?.name || '-',
        price: pkg?.price || 0,
        durationDays: pkg?.duration_days || 0,
      },
      { headers: CORS_HEADERS }
    )
  }

  // 2. Fallback: verify directly with DOKU Order Status API
  if (invoice.startsWith('INV-BUY-')) {
    try {
      const dokuStatus = await checkDokuOrderStatus(invoice)
      if (dokuStatus.status === 'SUCCESS') {
        const fulfilled = await fulfillPublicVoucherPurchase({
          supabase,
          invoiceNumber: invoice,
          channelId: dokuStatus.channelId,
        })
        const { data: createdVoucher } = await supabase
          .from('vouchers')
          .select('packages(name, price, duration_days)')
          .eq('mikrotik_username', fulfilled.voucherCode)
          .maybeSingle()
        const pkg = createdVoucher?.packages
          ? Array.isArray(createdVoucher.packages)
            ? createdVoucher.packages[0]
            : createdVoucher.packages
          : null

        return NextResponse.json(
          {
            paid: true,
            invoiceNumber: invoice,
            voucherCode: fulfilled.voucherCode,
            packageName: pkg?.name || '-',
            price: pkg?.price || 0,
            durationDays: pkg?.duration_days || 0,
          },
          { headers: CORS_HEADERS }
        )
      }
    } catch (err) {
      console.error('DOKU status fallback error:', err)
    }
  }

  return NextResponse.json(
    {
      paid: false,
      invoiceNumber: invoice,
    },
    { headers: CORS_HEADERS }
  )
}
