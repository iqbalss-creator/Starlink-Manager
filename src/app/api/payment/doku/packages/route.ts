import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { isPublicPurchasablePackage } from '@/lib/voucher-format'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('packages')
      .select('id, name, price, duration_days')
      .order('price', { ascending: true })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: CORS_HEADERS })
    }

    const packages = (data || []).filter(
      (pkg) => pkg.price > 0 && isPublicPurchasablePackage(pkg.name)
    )

    return NextResponse.json({ packages }, { headers: CORS_HEADERS })
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Gagal mengambil paket' },
      { status: 500, headers: CORS_HEADERS }
    )
  }
}
