import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { createDokuCheckoutPayment } from '@/lib/doku'
import { isPublicPurchasablePackage } from '@/lib/voucher-format'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function normalizePkgName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function POST(request: NextRequest) {
  try {
    if (process.env.DOKU_PAYMENTS_ENABLED !== 'true') {
      return NextResponse.json(
        { error: 'Pembayaran online sedang dikunci/dinonaktifkan sementara.' },
        { status: 503, headers: CORS_HEADERS }
      )
    }

    const body = await request.json()
    const { packageId, packageName, buyerName, buyerPhone, returnUrl } = body as {
      packageId?: string
      packageName?: string
      buyerName?: string
      buyerPhone?: string
      returnUrl?: string
    }

    if (!packageId && !packageName) {
      return NextResponse.json(
        { error: 'Silakan pilih paket WiFi terlebih dahulu.' },
        { status: 400, headers: CORS_HEADERS }
      )
    }

    const cleanName = buyerName?.trim() || ''
    const rawPhone = buyerPhone?.trim() || ''

    if (!cleanName) {
      return NextResponse.json(
        { error: 'Nama wajib diisi sebelum melakukan pembayaran.' },
        { status: 400, headers: CORS_HEADERS }
      )
    }

    const supabase = await createClient()
    let pkg: { id: string; name: string; price: number; duration_days: number } | null = null

    if (packageId) {
      const { data } = await supabase
        .from('packages')
        .select('id, name, price, duration_days')
        .eq('id', packageId)
        .single()
      pkg = data
    } else if (packageName) {
      const target = normalizePkgName(packageName)
      const { data: allPkgs } = await supabase
        .from('packages')
        .select('id, name, price, duration_days')
      pkg = (allPkgs || []).find((p) => normalizePkgName(p.name) === target) || null
    }

    if (!pkg || !isPublicPurchasablePackage(pkg.name)) {
      return NextResponse.json(
        { error: 'Paket tidak ditemukan atau tidak tersedia.' },
        { status: 404, headers: CORS_HEADERS }
      )
    }

    if (!pkg.price || pkg.price <= 0) {
      return NextResponse.json(
        { error: 'Harga paket tidak valid.' },
        { status: 400, headers: CORS_HEADERS }
      )
    }

    const isThirtyDays =
      pkg.duration_days === 30 ||
      pkg.name.toLowerCase().includes('bulan') ||
      pkg.name.toLowerCase().includes('30')

    if (isThirtyDays && rawPhone.replace(/\D/g, '').length < 6) {
      return NextResponse.json(
        { error: 'Nomor WhatsApp wajib diisi untuk paket 30 hari.' },
        { status: 400, headers: CORS_HEADERS }
      )
    }

    const cleanPhone = rawPhone.replace(/\D/g, '').length >= 6 ? rawPhone : '081200000000'
    const invoiceNumber = `INV-BUY-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`

    const publicBaseUrl =
      request.nextUrl.origin.includes('allstar.my.id')
        ? request.nextUrl.origin
        : 'https://allstar.my.id'
    const safeTarget =
      returnUrl && (returnUrl.startsWith('http://') || returnUrl.startsWith('https://'))
        ? `&target=${encodeURIComponent(returnUrl)}`
        : ''
    const callbackUrl = `${publicBaseUrl}/api/payment/doku/redirect?status=success&invoice=${encodeURIComponent(invoiceNumber)}${safeTarget}`
    const callbackUrlCancel = `${publicBaseUrl}/api/payment/doku/redirect?status=cancelled&invoice=${encodeURIComponent(invoiceNumber)}${safeTarget}`

    const dokuResult = await createDokuCheckoutPayment({
      invoiceNumber,
      amount: pkg.price,
      customerName: cleanName,
      customerPhone: cleanPhone,
      itemName: `Voucher WiFi ${pkg.name} (${pkg.duration_days} hari)`,
      callbackUrl,
      callbackUrlCancel,
    })

    await supabase.from('system_logs').insert([
      {
        action_type: 'INSERT',
        entity_type: 'DOKU_PUBLIC_ORDER',
        entity_id: invoiceNumber,
        new_data: {
          invoice_number: invoiceNumber,
          package_id: pkg.id,
          package_name: pkg.name,
          price: pkg.price,
          duration_days: pkg.duration_days,
          buyer_name: cleanName,
          buyer_phone: rawPhone || null,
          status: 'Pending',
        },
      },
    ])

    return NextResponse.json(
      {
        paymentUrl: dokuResult.paymentUrl,
        invoiceNumber: dokuResult.invoiceNumber,
      },
      { headers: CORS_HEADERS }
    )
  } catch (error) {
    console.error('Public Buy Voucher DOKU Error:', error)
    return NextResponse.json(
      { error: (error as Error).message || 'Gagal membuat pembayaran DOKU' },
      { status: 500, headers: CORS_HEADERS }
    )
  }
}
