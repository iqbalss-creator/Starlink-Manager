import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')?.trim()
  if (!code) {
    return NextResponse.json(
      { found: false, error: 'Code parameter required' },
      { status: 400, headers: CORS_HEADERS }
    )
  }

  const supabase = await createClient()
  const { data: voucher } = await supabase
    .from('vouchers')
    .select('id, mikrotik_username, status, payment_status, expiry_date, created_at, packages(name, price, duration_days)')
    .eq('mikrotik_username', code)
    .maybeSingle()

  if (!voucher) {
    return NextResponse.json({ found: false }, { headers: CORS_HEADERS })
  }

  const pkg = Array.isArray(voucher.packages) ? voucher.packages[0] : voucher.packages

  return NextResponse.json(
    {
      found: true,
      code: voucher.mikrotik_username,
      status: voucher.status,
      paymentStatus: voucher.payment_status || 'Lunas',
      packageName: pkg?.name || '-',
      price: pkg?.price || 0,
      durationDays: pkg?.duration_days || 0,
      expiryDate: voucher.expiry_date,
      createdAt: voucher.created_at,
    },
    { headers: CORS_HEADERS }
  )
}
