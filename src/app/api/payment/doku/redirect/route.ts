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

  // Resolve voucher details first if payment succeeded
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

  // If caller came from an http(s) MikroTik login.html URL, bounce straight back with code so welcome popup opens immediately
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
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Voucher WiFi — ALLSTAR</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f5f5f5; color: #333; margin: 0; padding: 24px 16px; display: flex; justify-content: center; align-items: center; min-height: 100vh; box-sizing: border-box; }
    .card { background: #fff; border: 1px solid #d0d5dd; border-top: 4px solid #e45235; border-radius: 6px; padding: 22px 18px; max-width: 400px; width: 100%; text-align: center; }
    h2 { margin: 0 0 8px; font-size: 18px; color: #1f2328; }
    p { margin: 0 0 12px; font-size: 13px; color: #6b7280; line-height: 1.5; }
    .info-warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 9px 11px; border-radius: 4px; font-size: 12px; margin-bottom: 12px; text-align: left; }
    .code-box { background: #fff5f2; border: 1px solid #f5c6bc; border-radius: 6px; padding: 14px; margin: 12px 0; font-family: monospace; font-size: 24px; font-weight: 800; letter-spacing: 2px; color: #e45235; }
    .pkg-meta { font-size: 12px; color: #4b5563; margin-bottom: 10px; font-weight: 600; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn { flex: 1; min-width: 130px; display: inline-block; padding: 10px 12px; background: #e45235; color: #fff; border: none; border-radius: 4px; font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .btn-outline { background: #fff; color: #333; border: 1px solid #d0d5dd; }
  </style>
</head>
<body>
  <div class="card">
    ${
      status === 'cancelled'
        ? `<h2>Pembayaran Dibatalkan</h2><p>Silakan kembali ke halaman login WiFi untuk memilih paket kembali.</p>`
        : safeCode
          ? `
            <h2>Pembayaran Berhasil!</h2>
            <div class="pkg-meta">${safePkgName}${formattedPrice ? ' • ' + formattedPrice : ''}</div>
            <div class="code-box" id="vc">${safeCode}</div>
            <div class="info-warn"><strong>Penting:</strong> Simpan atau download foto voucher ini sebelum login agar kode tetap ada jika koneksi terputus.</div>
            <div class="actions">
              <button class="btn btn-outline" onclick="navigator.clipboard.writeText('${safeCode}');this.textContent='Tersalin!';">Salin Kode</button>
              <button class="btn" onclick="downloadVoucherImage()">Simpan ke Galeri</button>
              <button class="btn" style="flex-basis: 100%; background: #1f2328;" onclick="goBackToLogin()">Kembali ke Halaman Login</button>
            </div>
            <script>
              function goBackToLogin() {
                if (window.opener && !window.opener.closed) {
                  window.close();
                  return;
                }
                if (window.history.length > 2) {
                  window.history.go(-2);
                } else {
                  window.history.back();
                }
              }
              function downloadVoucherImage() {
                var c = document.createElement('canvas');
                c.width = 640; c.height = 380;
                var ctx = c.getContext('2d');
                ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 640, 380);
                ctx.fillStyle = '#e45235'; ctx.fillRect(0, 0, 640, 74);
                ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px Arial'; ctx.textAlign = 'center';
                ctx.fillText('ALLSTAR WiFi — VOUCHER HOTSPOT', 320, 46);
                ctx.fillStyle = '#4b5563'; ctx.font = '600 18px Arial';
                ctx.fillText('${safePkgName}${formattedPrice ? ' • ' + formattedPrice : ''}', 320, 122);
                ctx.fillStyle = '#fff5f2'; ctx.strokeStyle = '#e45235'; ctx.lineWidth = 3;
                ctx.fillRect(90, 146, 460, 100); ctx.strokeRect(90, 146, 460, 100);
                ctx.fillStyle = '#e45235'; ctx.font = 'bold 44px monospace';
                ctx.fillText('${safeCode}', 320, 211);
                ctx.fillStyle = '#6b7280'; ctx.font = '14px Arial';
                ctx.fillText('Invoice: ${safeInvoice}', 320, 286);
                ctx.fillText('Masukkan kode di atas pada halaman login WiFi ALLSTAR', 320, 322);
                var link = document.createElement('a');
                link.download = 'voucher-ALLSTAR-${safeCode}.png';
                link.href = c.toDataURL('image/png');
                link.click();
              }
            </script>
          `
          : `<h2>Menunggu Konfirmasi Pembayaran</h2><p>Invoice: <strong>${safeInvoice}</strong><br/>Jika Anda sudah menyelesaikan pembayaran, silakan refresh halaman ini.</p><button class="btn" onclick="location.reload()">Cek Lagi</button>`
    }
  </div>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
