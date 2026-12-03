import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { checkDokuOrderStatus } from '@/lib/doku'
import { fulfillPublicVoucherPurchase } from '@/lib/payment-activation'

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function GET(request: NextRequest) {
  const invoice = request.nextUrl.searchParams.get('invoice') || ''
  const status = request.nextUrl.searchParams.get('status') || 'success'
  const target = request.nextUrl.searchParams.get('target') || ''
  const view = request.nextUrl.searchParams.get('view') || ''
  const codeParam = request.nextUrl.searchParams.get('code') || ''

  // Preview of post-login Active Voucher page (status.html equivalent)
  if (view === 'status' && codeParam) {
    const supabase = await createClient()
    const { data: v } = await supabase
      .from('vouchers')
      .select('mikrotik_username, status, payment_status, packages(name, price, duration_days)')
      .eq('mikrotik_username', codeParam)
      .maybeSingle()

    const pkg = v?.packages ? (Array.isArray(v.packages) ? v.packages[0] : v.packages) : null
    const sCode = escapeHtml(v?.mikrotik_username || codeParam)
    const sPkg = escapeHtml(pkg?.name || 'Paket WiFi')
    const sPrice = pkg?.price ? `Rp ${Number(pkg.price).toLocaleString('id-ID')}` : ''
    const sDays = pkg?.duration_days ? `${pkg.duration_days} hari` : '-'
    const sPay = escapeHtml(v?.payment_status || 'Lunas')

    const statusHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
  <title>ALLSTAR WiFi — Status Voucher Aktif</title>
  <link rel="icon" href="/icon.png" />
  <style>
    :root {
      --bg: #f5f5f5;
      --surface: rgba(255, 255, 255, 0.85);
      --border-strong: #d0d5dd;
      --border-light: #e5e7eb;
      --text: #333333;
      --text-strong: #1f2328;
      --muted: #6b7280;
      --accent: #e45235;
      --accent-soft: #fff5f2;
      --accent-border: #f5c6bc;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; padding-bottom: 40px; position: relative; }
    .bg-watermark { position: fixed; inset: 0; z-index: 0; pointer-events: none; display: flex; align-items: center; justify-content: center; overflow: hidden; }
    .bg-watermark img { width: 440px; max-width: 86vw; height: auto; opacity: 0.30; user-select: none; }
    .navbar, .container { position: relative; z-index: 1; }
    .navbar { background: var(--accent); border-bottom: 1px solid #d1452a; padding: 13px 16px; text-align: center; }
    .brand-title { font-size: 17px; font-weight: 700; color: #fff; }
    .brand-sub { font-size: 11px; color: rgba(255,255,255,0.92); }
    .container { max-width: 720px; margin: 0 auto; padding: 16px 14px 0; }
    .card { background: var(--surface); border: 1px solid var(--border-strong); border-radius: 6px; overflow: hidden; }
    .card-head { padding: 14px 16px; border-bottom: 1px solid var(--border-strong); display: flex; justify-content: space-between; align-items: center; }
    .card-title { font-size: 14px; font-weight: 700; color: var(--text-strong); text-transform: uppercase; }
    .status-pill { font-size: 12px; font-weight: 700; color: #15803d; background: #f0fdf4; border: 1px solid #bbf7d0; padding: 4px 10px; border-radius: 999px; }
    .voucher-hero { padding: 18px 16px; text-align: center; border-bottom: 1px solid var(--border-strong); }
    .voucher-label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    .voucher-code { font-family: monospace; font-size: 26px; font-weight: 800; letter-spacing: 2px; color: var(--accent); background: var(--accent-soft); border: 1px solid var(--accent-border); display: inline-block; padding: 8px 20px; border-radius: 6px; margin: 4px 0 8px; }
    .voucher-pkg { font-size: 13px; font-weight: 600; color: var(--text-strong); }
    .warn-note { margin: 12px 16px 0; background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 9px 12px; border-radius: 4px; font-size: 12px; }
    .info-table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    .info-table tr { border-top: 1px solid var(--border-light); }
    .info-table td { padding: 10px 16px; font-size: 13px; }
    .info-table td:first-child { color: var(--muted); width: 44%; }
    .info-table td:last-child { text-align: right; font-weight: 600; color: var(--text-strong); }
    .actions { padding: 16px; border-top: 1px solid var(--border-strong); display: flex; flex-wrap: wrap; gap: 10px; }
    .btn { flex: 1; min-width: 140px; padding: 10px 14px; border-radius: 4px; font-size: 13px; font-weight: 600; cursor: pointer; text-align: center; border: none; text-decoration: none; }
    .btn-save { background: var(--accent-soft); border: 1px solid var(--accent-border); color: var(--accent); }
    .btn-logout { background: var(--accent); color: #fff; }
  </style>
</head>
<body>
  <div class="bg-watermark" aria-hidden="true"><img src="/icon.png" alt="" /></div>
  <header class="navbar">
    <div class="brand-title">ALLSTAR WiFi</div>
    <div class="brand-sub">Informasi Voucher Aktif</div>
  </header>
  <main class="container">
    <div class="card">
      <div class="card-head">
        <span class="card-title">Status Koneksi WiFi</span>
        <span class="status-pill">● Voucher Aktif</span>
      </div>
      <div class="voucher-hero">
        <div class="voucher-label">Kode Voucher Anda</div>
        <div class="voucher-code">${sCode}</div>
        <div class="voucher-pkg">${sPkg}${sPrice ? ' • ' + sPrice : ''}</div>
      </div>
      <div class="warn-note"><strong>Info:</strong> Simpan kode atau foto voucher ini agar Anda mudah masuk kembali apabila koneksi WiFi terputus.</div>
      <table class="info-table">
        <tr><td>Status Pembayaran</td><td>${sPay}</td></tr>
        <tr><td>Masa Aktif Paket</td><td>${sDays}</td></tr>
        <tr><td>Sisa Waktu (MikroTik)</td><td>Tersedia saat terhubung di WiFi</td></tr>
        <tr><td>Durasi Terpakai</td><td>Tersedia saat terhubung di WiFi</td></tr>
        <tr><td>Data (Upload | Download)</td><td>Tersedia saat terhubung di WiFi</td></tr>
      </table>
      <div class="actions">
        <button type="button" class="btn btn-save" onclick="savePhoto()">Simpan ke Galeri</button>
        <button type="button" class="btn btn-logout" onclick="history.back()">Logout / Kembali ke Login</button>
      </div>
    </div>
  </main>
  <script>
    function savePhoto() {
      var c = document.createElement('canvas'); c.width = 640; c.height = 400;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 400);
      ctx.fillStyle = '#e45235'; ctx.fillRect(0, 0, 640, 76);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 24px Arial'; ctx.textAlign = 'center';
      ctx.fillText('ALLSTAR WiFi — VOUCHER AKTIF', 320, 47);
      ctx.fillStyle = '#334155'; ctx.font = 'bold 18px Arial';
      ctx.fillText('${sPkg}${sPrice ? ' • ' + sPrice : ''}', 320, 122);
      ctx.fillStyle = '#fff5f2'; ctx.strokeStyle = '#e45235'; ctx.lineWidth = 3;
      ctx.fillRect(90, 146, 460, 106); ctx.strokeRect(90, 146, 460, 106);
      ctx.fillStyle = '#e45235'; ctx.font = 'bold 46px monospace';
      ctx.fillText('${sCode}', 320, 214);
      ctx.fillStyle = '#15803d'; ctx.font = 'bold 15px Arial';
      ctx.fillText('Status: Aktif • ' + new Date().toLocaleString('id-ID'), 320, 290);
      var a = document.createElement('a'); a.download = 'voucher-ALLSTAR-${sCode}.png'; a.href = c.toDataURL('image/png'); a.click();
    }
  </script>
</body>
</html>`
    return new NextResponse(statusHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }

  let voucherCode = ''
  let pkgName = 'Paket WiFi'
  let pkgPrice = 0

  if (status === 'success' && invoice) {
    const supabase = await createClient()
    const { data: existing } = await supabase
      .from('vouchers')
      .select('mikrotik_username, packages(name, price)')
      .eq('comment', `DOKU:${invoice}`)
      .maybeSingle()

    if (existing?.mikrotik_username) {
      voucherCode = existing.mikrotik_username
      const pkg = Array.isArray(existing.packages) ? existing.packages[0] : existing.packages
      if (pkg) {
        pkgName = pkg.name || pkgName
        pkgPrice = pkg.price || 0
      }
    } else if (invoice.startsWith('INV-BUY-')) {
      try {
        const dokuStatus = await checkDokuOrderStatus(invoice)
        if (dokuStatus.status === 'SUCCESS') {
          const fulfilled = await fulfillPublicVoucherPurchase({
            supabase,
            invoiceNumber: invoice,
            channelId: dokuStatus.channelId,
          })
          voucherCode = fulfilled.voucherCode
          const { data: created } = await supabase
            .from('vouchers')
            .select('packages(name, price)')
            .eq('mikrotik_username', voucherCode)
            .maybeSingle()
          const pkg = created?.packages
            ? Array.isArray(created.packages)
              ? created.packages[0]
              : created.packages
            : null
          if (pkg) {
            pkgName = pkg.name || pkgName
            pkgPrice = pkg.price || 0
          }
        }
      } catch {
        // Ignore if not yet paid
      }
    }
  }

  // If caller came from an http(s) MikroTik login.html URL, bounce straight back with code
  if (target && (target.startsWith('http://') || target.startsWith('https://'))) {
    const sep = target.includes('?') ? '&' : '?'
    let redirectUrl = `${target}${sep}payment=${encodeURIComponent(status)}&invoice=${encodeURIComponent(invoice)}`
    if (voucherCode) {
      redirectUrl += `&code=${encodeURIComponent(voucherCode)}&pkg=${encodeURIComponent(pkgName)}&price=${encodeURIComponent(String(pkgPrice))}`
    }
    return NextResponse.redirect(redirectUrl)
  }

  const safeInvoice = escapeHtml(invoice)
  const safeCode = escapeHtml(voucherCode)
  const safePkgName = escapeHtml(pkgName)
  const formattedPrice = pkgPrice > 0 ? `Rp ${Number(pkgPrice).toLocaleString('id-ID')}` : ''

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
  <title>ALLSTAR WiFi — Beli Voucher &amp; Login</title>
  <link rel="icon" href="/icon.png" />
  <style>
    :root {
      --bg: #f5f5f5;
      --surface: rgba(255, 255, 255, 0.80);
      --border-strong: #d0d5dd;
      --border-light: #e5e7eb;
      --text: #333333;
      --text-strong: #1f2328;
      --muted: #6b7280;
      --accent: #e45235;
      --accent-hover: #cc4429;
      --accent-soft: #fff5f2;
      --accent-border: #f5c6bc;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      min-height: 100vh;
      line-height: 1.5;
      padding-bottom: 44px;
      -webkit-font-smoothing: antialiased;
      position: relative;
    }
    .bg-watermark {
      position: fixed;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .bg-watermark img {
      width: 440px;
      max-width: 86vw;
      height: auto;
      opacity: 0.35;
      user-select: none;
    }
    .navbar, .container { position: relative; z-index: 1; transition: filter 0.2s ease; }
    body.is-blurred .navbar, body.is-blurred .container {
      filter: blur(5px);
      pointer-events: none;
      user-select: none;
    }
    .navbar { background-color: var(--accent); border-bottom: 1px solid #d1452a; }
    .nav-inner { max-width: 920px; margin: 0 auto; padding: 13px 16px; display: flex; align-items: center; justify-content: center; text-align: center; }
    .brand-title { font-size: 17px; font-weight: 700; color: #ffffff; letter-spacing: 0.4px; }
    .brand-sub { font-size: 11px; color: rgba(255,255,255,0.92); font-weight: 400; }
    .container { max-width: 920px; margin: 0 auto; padding: 14px 14px 0; }
    .info-banner {
      background-color: var(--surface); border: 1px solid var(--border-strong); border-left: 4px solid var(--accent);
      border-radius: 4px; padding: 11px 14px; margin-bottom: 12px; font-size: 13px; color: var(--text);
    }
    .info-banner strong { color: var(--accent); font-weight: 700; }
    .main-stack { display: flex; flex-direction: column; gap: 12px; }
    .login-card {
      background-color: var(--surface); border: 1px solid var(--border-strong); border-radius: 4px;
      padding: 18px 16px; text-align: center;
    }
    .login-card-title { font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; color: var(--text-strong); margin-bottom: 12px; }
    .login-row { display: flex; flex-direction: column; align-items: center; gap: 10px; max-width: 320px; margin: 0 auto; }
    .input-box {
      width: 100%; padding: 10px 12px; border-radius: 4px; border: 1px solid #cbd5e1;
      background-color: #fafafa; color: var(--text-strong); font-size: 14px; font-weight: 700; outline: none;
    }
    .input-box:focus { background-color: #ffffff; border-color: var(--accent); }
    .login-row .input-box { text-align: center; }
    .btn-login {
      width: auto; min-width: 112px; padding: 8px 26px; border-radius: 4px; border: none;
      background-color: var(--accent); color: #ffffff; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .btn-login:hover { background-color: var(--accent-hover); }
    .catalog-section { background-color: transparent; border: 1px solid var(--border-strong); border-radius: 4px; overflow: hidden; }
    .section-head {
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px;
      padding: 13px 16px; border-bottom: 2px solid var(--border-strong); background-color: var(--surface);
    }
    .section-title { font-size: 14px; font-weight: 700; color: var(--accent); text-transform: uppercase; letter-spacing: 0.4px; }
    .section-note { font-size: 12px; color: var(--muted); font-weight: 500; }
    .product-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0; background-color: transparent; margin-right: -1px; margin-bottom: -1px; }
    @media (min-width: 600px) { .product-grid { grid-template-columns: repeat(3, 1fr); } }
    .product-card {
      background-color: var(--surface); border-right: 1px solid var(--border-strong); border-bottom: 1px solid var(--border-strong);
      padding: 16px 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 12px; cursor: pointer; position: relative;
    }
    .product-card:hover { background-color: rgba(255, 251, 250, 0.88); }
    .product-name { font-size: 14px; font-weight: 700; color: var(--text-strong); }
    .product-meta { font-size: 12px; color: var(--muted); margin-top: 3px; }
    .product-divider { height: 1px; background-color: var(--border-light); margin: 10px 0 8px; }
    .product-price { font-size: 17px; font-weight: 700; color: var(--accent); }
    .btn-buy-card {
      width: 100%; padding: 8px 10px; border-radius: 3px; border: 1px solid var(--accent-border);
      background-color: var(--accent-soft); color: var(--accent); font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .product-card:hover .btn-buy-card { background-color: var(--accent); border-color: var(--accent); color: #ffffff; }
    .payment-footer {
      background-color: var(--surface); border: 1px solid var(--border-strong); border-top: 2px solid var(--accent);
      border-radius: 4px; padding: 16px; text-align: center;
    }
    .payment-footer-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.4px; color: var(--text-strong); margin-bottom: 12px; }
    .payment-badges { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 10px; }
    .pay-tile {
      background-color: #ffffff; border: 1px solid var(--border-strong); border-radius: 4px; padding: 6px 12px;
      height: 38px; min-width: 82px; display: inline-flex; align-items: center; justify-content: center; box-shadow: 0 1px 2px rgba(0,0,0,0.06);
    }
    .pay-tile img { max-height: 22px; max-width: 68px; width: auto; height: auto; object-fit: contain; display: block; }
    .payment-footer-note { font-size: 11px; color: var(--muted); margin-top: 10px; }

    /* Blur Overlay */
    .blur-overlay {
      position: fixed; inset: 0; z-index: 99999;
      background: rgba(15, 23, 42, 0.28);
      backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
      display: flex; align-items: center; justify-content: center; padding: 16px;
    }
    .card {
      background: #fff; border: 1px solid var(--border-strong); border-top: 4px solid var(--accent);
      border-radius: 6px; padding: 22px 18px; max-width: 390px; width: 100%; text-align: center;
      box-shadow: 0 18px 36px rgba(15, 23, 42, 0.22);
    }
    h2 { margin: 0 0 6px; font-size: 17px; color: #1f2328; }
    .pkg-meta { font-size: 12px; color: #4b5563; margin-bottom: 10px; font-weight: 600; }
    .code-box {
      background: var(--accent-soft); border: 1px solid var(--accent-border); border-radius: 6px;
      padding: 12px; margin: 10px 0 12px; font-family: monospace; font-size: 24px; font-weight: 800; letter-spacing: 2px; color: var(--accent);
    }
    .info-warn {
      background: #fffbeb; border: 1px solid #fde68a; color: #92400e;
      padding: 9px 11px; border-radius: 4px; font-size: 12px; margin-bottom: 12px; text-align: left;
    }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn {
      flex: 1; min-width: 130px; padding: 10px 12px; background: var(--accent); color: #fff;
      border: none; border-radius: 4px; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .btn-outline { background: #fff; color: #333; border: 1px solid var(--border-strong); }
    .btn-dark { flex-basis: 100%; background: #1f2328; color: #fff; }
  </style>
</head>
<body class="is-blurred">
  <div class="bg-watermark" aria-hidden="true">
    <img src="/icon.png" alt="" />
  </div>

  <header class="navbar">
    <div class="nav-inner">
      <div>
        <div class="brand-title">ALLSTAR WiFi</div>
        <div class="brand-sub">Hotspot &amp; Voucher Online</div>
      </div>
    </div>
  </header>

  <main class="container">
    <div class="info-banner">
      <strong>Info:</strong> Sekarang pembelian voucher WiFi bisa dilakukan langsung di halaman ini lewat QRIS atau Virtual Account Bank BNI &amp; BRI.
    </div>

    <div class="main-stack">
      <section class="login-card">
        <div class="login-card-title">Masuk dengan Kode Voucher</div>
        <div class="login-row">
          <input id="loginCodeInput" class="input-box" type="text" placeholder="Masukkan kode voucher" value="${safeCode}" />
          <button type="button" class="btn-login" onclick="goToStatusPreview()">Login</button>
        </div>
        <div id="filledHint" style="display:none; margin-top:8px; font-size:12px; color:#15803d; font-weight:600;">
          Kode voucher sudah terisi otomatis. Silakan klik Login.
        </div>
      </section>

      <section class="catalog-section">
        <div class="section-head">
          <span class="section-title">Pilih Paket Voucher</span>
          <span class="section-note">QRIS • Bank BNI • Bank BRI</span>
        </div>
        <div class="product-grid">
          <div class="product-card"><div><div class="product-name">1 Jam</div><div class="product-meta">1 Device • 1 Jam</div><div class="product-divider"></div><div class="product-price">Rp 2.000</div></div><button type="button" class="btn-buy-card">Beli Paket</button></div>
          <div class="product-card"><div><div class="product-name">6 Jam</div><div class="product-meta">1 Device • 6 Jam</div><div class="product-divider"></div><div class="product-price">Rp 5.000</div></div><button type="button" class="btn-buy-card">Beli Paket</button></div>
          <div class="product-card"><div><div class="product-name">1 Hari</div><div class="product-meta">1 Device • 24 Jam</div><div class="product-divider"></div><div class="product-price">Rp 8.000</div></div><button type="button" class="btn-buy-card">Beli Paket</button></div>
          <div class="product-card"><div><div class="product-name">1 Minggu</div><div class="product-meta">1 Device • 7 Hari</div><div class="product-divider"></div><div class="product-price">Rp 22.000</div></div><button type="button" class="btn-buy-card">Beli Paket</button></div>
          <div class="product-card"><div><div class="product-name">1 Bulan Basic</div><div class="product-meta">1 Device • 30 Hari</div><div class="product-divider"></div><div class="product-price">Rp 70.000</div></div><button type="button" class="btn-buy-card">Beli Paket</button></div>
          <div class="product-card"><div><div class="product-name">1 Bulan Premium</div><div class="product-meta">1 Device • 30 Hari</div><div class="product-divider"></div><div class="product-price">Rp 150.000</div></div><button type="button" class="btn-buy-card">Beli Paket</button></div>
        </div>
      </section>

      <footer class="payment-footer">
        <div class="payment-footer-title">Pembayaran</div>
        <div class="payment-badges">
          <div class="pay-tile" title="Bank BNI Virtual Account"><img src="/payment/bni.svg" alt="BNI" /></div>
          <div class="pay-tile" title="Bank BRI Virtual Account"><img src="/payment/bri.svg" alt="BRI" /></div>
          <div class="pay-tile" title="QRIS"><img src="/payment/qris.svg" alt="QRIS" /></div>
        </div>
        <div class="payment-footer-note">Metode pembayaran lain akan segera tersedia</div>
      </footer>
    </div>
  </main>

  <div id="blurOverlay" class="blur-overlay">
    <div class="card">
      ${
        status === 'cancelled'
          ? `<h2>Pembayaran Dibatalkan</h2><p style="font-size:13px;color:#6b7280;margin-bottom:14px;">Anda membatalkan pembayaran.</p><button class="btn btn-dark" onclick="dismissBlur(false)">Kembali ke Halaman Login</button>`
          : safeCode
            ? `
              <h2>Pembayaran Berhasil!</h2>
              <div class="pkg-meta">${safePkgName}${formattedPrice ? ' • ' + formattedPrice : ''}</div>
              <div class="code-box" id="vc">${safeCode}</div>
              <div class="info-warn"><strong>Penting:</strong> Simpan atau download foto voucher ini sebelum login agar kode tetap ada jika koneksi terputus.</div>
              <div class="actions">
                <button class="btn btn-outline" onclick="copyAndReturn()">Salin Kode</button>
                <button class="btn" onclick="downloadVoucherImage()">Simpan ke Galeri</button>
                <button class="btn btn-dark" onclick="dismissBlur(true)">Kembali ke Halaman Login</button>
              </div>
            `
            : `<h2>Menunggu Konfirmasi Pembayaran</h2><p style="font-size:13px;color:#6b7280;margin-bottom:14px;">Invoice: <strong>${safeInvoice}</strong><br/>Jika Anda sudah menyelesaikan pembayaran, klik Cek Lagi.</p><div class="actions"><button class="btn" onclick="location.reload()">Cek Lagi</button><button class="btn btn-dark" onclick="dismissBlur(false)">Kembali ke Halaman Login</button></div>`
      }
    </div>
  </div>

  <script>
    function goToStatusPreview() {
      var c = document.getElementById('loginCodeInput').value.trim();
      if (!c) return;
      window.location.href = '/api/payment/doku/redirect?view=status&code=' + encodeURIComponent(c) + '&invoice=${safeInvoice}';
    }
    function dismissBlur(fillCode) {
      document.body.classList.remove('is-blurred');
      document.getElementById('blurOverlay').style.display = 'none';
      if (fillCode && '${safeCode}') {
        var inp = document.getElementById('loginCodeInput');
        inp.value = '${safeCode}';
        inp.focus();
        document.getElementById('filledHint').style.display = 'block';
      }
    }
    function copyAndReturn() {
      if (navigator.clipboard && '${safeCode}') {
        navigator.clipboard.writeText('${safeCode}');
      }
      dismissBlur(true);
    }
    function downloadVoucherImage() {
      var c = document.createElement('canvas');
      c.width = 640; c.height = 400;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 640, 400);
      ctx.fillStyle = '#e45235'; ctx.fillRect(0, 0, 640, 76);
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px Arial'; ctx.textAlign = 'center';
      ctx.fillText('ALLSTAR WiFi — VOUCHER HOTSPOT', 320, 47);
      ctx.fillStyle = '#334155'; ctx.font = 'bold 18px Arial';
      ctx.fillText('${safePkgName}${formattedPrice ? ' • ' + formattedPrice : ''}', 320, 122);
      ctx.fillStyle = '#fff5f2'; ctx.strokeStyle = '#e45235'; ctx.lineWidth = 3;
      ctx.fillRect(90, 146, 460, 106); ctx.strokeRect(90, 146, 460, 106);
      ctx.fillStyle = '#e45235'; ctx.font = 'bold 46px monospace';
      ctx.fillText('${safeCode}', 320, 214);
      ctx.fillStyle = '#64748b'; ctx.font = '14px Arial';
      ctx.fillText('Invoice: ${safeInvoice}', 320, 286);
      ctx.fillText('Masukkan kode di atas pada halaman login WiFi ALLSTAR', 320, 322);
      var link = document.createElement('a');
      link.download = 'voucher-ALLSTAR-${safeCode}.png';
      link.href = c.toDataURL('image/png');
      link.click();
    }
  </script>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
