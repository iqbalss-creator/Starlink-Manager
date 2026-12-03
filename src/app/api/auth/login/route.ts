import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { cookies } from 'next/headers'

export async function POST(request: NextRequest) {
  try {
    let username = ''
    let password = ''
    const contentType = request.headers.get('content-type') || ''
    const isJson = contentType.includes('application/json')

    if (isJson) {
      const body = await request.json()
      username = (body.username || '').trim()
      password = (body.password || '').trim()
    } else {
      const formData = await request.formData()
      username = String(formData.get('username') || '').trim()
      password = String(formData.get('password') || '').trim()
    }

    if (!username || !password) {
      const msg = 'Username dan password harus diisi'
      if (isJson) return NextResponse.json({ error: msg }, { status: 400 })
      return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, request.url), 303)
    }

    const supabase = await createClient()

    // Cari user di tabel app_users (case-insensitive)
    const { data: users, error } = await supabase
      .from('app_users')
      .select('*')
      .ilike('username', username)
      .limit(1)

    const user = users && users.length > 0 ? users[0] : null

    if (error || !user) {
      const msg = 'Username tidak ditemukan'
      if (isJson) return NextResponse.json({ error: msg }, { status: 401 })
      return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, request.url), 303)
    }

    if (user.password !== password) {
      const msg = 'Password salah'
      if (isJson) return NextResponse.json({ error: msg }, { status: 401 })
      return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, request.url), 303)
    }

    // Set cookie session
    const cookieStore = await cookies()
    cookieStore.set('starlink_session', JSON.stringify({
      id: user.id,
      username: user.username,
      role: user.role,
      full_name: user.full_name
    }), {
      httpOnly: true,
      secure: false, // Memastikan dapat diakses via HTTP lokal maupun HTTPS reverse proxy
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 7, // 1 minggu
      path: '/',
    })

    if (isJson) {
      return NextResponse.json({ success: true, redirect: '/dashboard' })
    }

    return NextResponse.redirect(new URL('/dashboard', request.url), 303)
  } catch (err: any) {
    console.error('API Auth Login Error:', err)
    const msg = err.message || 'Terjadi kesalahan sistem'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return NextResponse.redirect(new URL('/login', request.url))
}
