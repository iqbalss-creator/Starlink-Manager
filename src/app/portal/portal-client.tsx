'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  LogOut,
  Wifi,
  Clock,
  Activity,
  CreditCard,
  Ticket,
  PlusCircle,
  CheckCircle,
  Loader2,
  ExternalLink,
  AlertCircle,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { logoutPortal } from './actions'
import { toast } from 'sonner'

const ADMIN_WA = '08124869807'

interface PortalPackage {
  id: string
  name: string
  price: number
  duration_days: number
}

export function PortalClient({
  customer,
  vouchers,
  payments,
  packages = [],
  totalBelumLunas,
  totalLunas,
}: {
  customer: any
  vouchers: any[]
  payments: any[]
  packages?: PortalPackage[]
  totalBelumLunas: number
  totalLunas: number
}) {
  const [isRenewOpen, setIsRenewOpen] = useState(false)
  const [selectedVoucher, setSelectedVoucher] = useState<any>(null)
  const [selectedPkgId, setSelectedPkgId] = useState<string>(packages[0]?.id || '')
  const [renewQty, setRenewQty] = useState('1')
  const [isPaying, setIsPaying] = useState(false)
  const [payingVoucherId, setPayingVoucherId] = useState<string | null>(null)
  const [paymentBanner, setPaymentBanner] = useState<'success' | 'cancelled' | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const status = params.get('payment')
    if (status === 'success' || status === 'cancelled') {
      setPaymentBanner(status)
    }
  }, [])

  const selectedPackage = packages.find((p) => p.id === selectedPkgId) || packages[0]
  const qtyNumber = Math.max(1, parseInt(renewQty || '1', 10) || 1)
  const estimatedTotal = selectedPackage ? selectedPackage.price * qtyNumber : 0

  function handleLogout() {
    logoutPortal()
  }

  function openRenew(voucher: any) {
    setSelectedVoucher(voucher)
    if (voucher.package_id && packages.some((p) => p.id === voucher.package_id)) {
      setSelectedPkgId(voucher.package_id)
    } else if (packages[0]) {
      setSelectedPkgId(packages[0].id)
    }
    setRenewQty('1')
    setIsRenewOpen(true)
  }

  async function handleDokuPayment(params: {
    voucherId: string
    packageId?: string
    quantity?: number
    mode: 'pay_bill' | 'renew'
  }) {
    setIsPaying(true)
    if (params.mode === 'pay_bill') {
      setPayingVoucherId(params.voucherId)
    }
    try {
      const res = await fetch('/api/payment/doku/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      })
      const data = await res.json()
      if (!res.ok || !data.paymentUrl) {
        throw new Error(data.error || 'Gagal membuat link pembayaran DOKU')
      }
      window.location.href = data.paymentUrl
    } catch (err) {
      toast.error((err as Error).message || 'Terjadi kesalahan saat memproses pembayaran')
      setIsPaying(false)
      setPayingVoucherId(null)
    }
  }

  function sendRenewWA() {
    if (!selectedVoucher) return
    const pkgName = selectedPackage?.name || selectedVoucher.packages?.name || 'Paket Internet'
    const text = `Halo Admin, saya ingin memperpanjang paket untuk voucher *${selectedVoucher.mikrotik_username}*.\n\nDetail:\nPaket: ${pkgName}\nJumlah: ${qtyNumber}x\n\nMohon diproses ya.`
    const url = `https://wa.me/${ADMIN_WA}?text=${encodeURIComponent(text)}`
    window.open(url, '_blank')
    setIsRenewOpen(false)
  }

  function formatBytes(bytes: number) {
    if (!bytes || bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-800 dark:text-slate-100 flex items-center gap-2">
            Selamat Datang, {customer?.name || 'Pelanggan'}!
          </h1>
          <p className="text-slate-500 dark:text-slate-400 mt-1">
            Kelola voucher dan tagihan WiFi Anda dengan mudah
          </p>
        </div>
        <Button variant="outline" onClick={handleLogout}>
          <LogOut className="w-4 h-4 mr-2" /> Keluar
        </Button>
      </div>

      {paymentBanner === 'success' && (
        <div className="flex items-center gap-3 p-4 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200">
          <CheckCircle className="w-5 h-5 shrink-0" />
          <p className="text-sm font-medium">
            Pembayaran Anda telah diproses. Status voucher dan masa aktif akan diperbarui otomatis setelah konfirmasi DOKU diterima.
          </p>
        </div>
      )}

      {paymentBanner === 'cancelled' && (
        <div className="flex items-center gap-3 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <p className="text-sm font-medium">
            Pembayaran dibatalkan atau belum diselesaikan. Anda dapat mencoba membayar kembali kapan saja.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="bg-emerald-50 dark:bg-emerald-950/30 border-emerald-100 dark:border-emerald-900">
          <CardContent className="p-6 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">Total Lunas</p>
              <h3 className="text-2xl font-bold text-emerald-900 dark:text-emerald-100 mt-1">
                Rp {totalLunas.toLocaleString('id-ID')}
              </h3>
            </div>
            <div className="w-12 h-12 bg-emerald-100 dark:bg-emerald-900/50 rounded-full flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <CheckCircle className="w-6 h-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-rose-50 dark:bg-rose-950/30 border-rose-100 dark:border-rose-900">
          <CardContent className="p-6 flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
                Total Belum Lunas (Tagihan)
              </p>
              <h3 className="text-2xl font-bold text-rose-900 dark:text-rose-100 mt-1">
                Rp {totalBelumLunas.toLocaleString('id-ID')}
              </h3>
            </div>
            <div className="w-12 h-12 bg-rose-100 dark:bg-rose-900/50 rounded-full flex items-center justify-center text-rose-600 dark:text-rose-400">
              <CreditCard className="w-6 h-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      <h2 className="text-xl font-bold mt-8 mb-4">Voucher Anda ({vouchers.length})</h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {vouchers.map((v: any) => (
          <Card key={v.id} className="overflow-hidden">
            <CardHeader className="bg-slate-50 dark:bg-slate-900/50 py-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg font-mono flex items-center gap-2">
                  <Ticket className="w-5 h-5 text-primary" />
                  {v.mikrotik_username}
                </CardTitle>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                    v.status === 'Belum Digunakan'
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {v.status}
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-4 space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-muted-foreground mb-1 flex items-center gap-1">
                    <Wifi className="w-4 h-4" /> Paket
                  </p>
                  <p className="font-medium">{v.packages?.name || '-'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground mb-1 flex items-center gap-1">
                    <Activity className="w-4 h-4" /> Data Terpakai
                  </p>
                  <p className="font-medium">{formatBytes(v.dataUsageBytes)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground mb-1 flex items-center gap-1">
                    <Clock className="w-4 h-4" /> Dibuat
                  </p>
                  <p className="font-medium">{new Date(v.created_at).toLocaleDateString('id-ID')}</p>
                </div>
                <div>
                  <p className="text-muted-foreground mb-1 flex items-center gap-1">
                    <CreditCard className="w-4 h-4" /> Pembayaran
                  </p>
                  <p
                    className={`font-medium ${
                      v.payment_status === 'Lunas' ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {v.payment_status}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                {v.payment_status === 'Belum Lunas' && v.packages?.price > 0 && (
                  <Button
                    className="flex-1"
                    disabled={isPaying}
                    onClick={() =>
                      handleDokuPayment({
                        voucherId: v.id,
                        mode: 'pay_bill',
                      })
                    }
                  >
                    {payingVoucherId === v.id ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Memproses...
                      </>
                    ) : (
                      <>
                        <CreditCard className="w-4 h-4 mr-2" /> Bayar Tagihan (Rp{' '}
                        {v.packages.price.toLocaleString('id-ID')})
                      </>
                    )}
                  </Button>
                )}

                <Button
                  variant="outline"
                  className="flex-1 border-primary text-primary hover:bg-primary/5"
                  onClick={() => openRenew(v)}
                >
                  <PlusCircle className="w-4 h-4 mr-2" />
                  Perpanjang Paket
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {vouchers.length === 0 && (
          <div className="col-span-full p-8 text-center border border-dashed rounded-lg text-muted-foreground">
            Tidak ada voucher yang ditemukan.
          </div>
        )}
      </div>

      <h2 className="text-xl font-bold mt-8 mb-4">Riwayat Pembayaran</h2>
      <Card>
        <div className="divide-y">
          {payments.map((p: any) => (
            <div key={p.id} className="p-4 flex items-center justify-between gap-4">
              <div>
                <p className="font-medium">
                  {new Date(p.payment_date || p.created_at).toLocaleDateString('id-ID', {
                    dateStyle: 'long',
                  })}
                </p>
                <p className="text-sm text-muted-foreground">
                  Metode: {p.method || p.payment_method || '-'}
                  {p.status ? ` • Status: ${p.status}` : ''}
                </p>
              </div>
              <div className="text-right">
                <p
                  className={`font-bold ${
                    p.status === 'Pending' ? 'text-amber-600' : 'text-emerald-600'
                  }`}
                >
                  Rp {Number(p.amount || 0).toLocaleString('id-ID')}
                </p>
                <p className="text-xs text-muted-foreground truncate max-w-[220px]">
                  {p.notes || '-'}
                </p>
              </div>
            </div>
          ))}
          {payments.length === 0 && (
            <div className="p-8 text-center text-muted-foreground">
              Belum ada riwayat pembayaran.
            </div>
          )}
        </div>
      </Card>

      <Dialog open={isRenewOpen} onOpenChange={setIsRenewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Perpanjang Voucher</DialogTitle>
            <DialogDescription>
              Pilih paket untuk langsung bayar online via DOKU (QRIS / VA / E-Wallet) atau konfirmasi ke Admin via WhatsApp.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Pilih Paket</Label>
              <Select
                value={selectedPkgId}
                onValueChange={(val) => setSelectedPkgId(val || packages[0]?.id || '')}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Pilih paket" />
                </SelectTrigger>
                <SelectContent>
                  {packages.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name} — Rp {p.price.toLocaleString('id-ID')} ({p.duration_days} hari)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Jumlah (Kelipatan Masa Aktif)</Label>
              <Input
                type="number"
                min="1"
                max="12"
                value={renewQty}
                onChange={(e) => setRenewQty(e.target.value)}
              />
            </div>
            {selectedPackage && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">Total Pembayaran</span>
                <span className="font-bold text-base">
                  Rp {estimatedTotal.toLocaleString('id-ID')}
                </span>
              </div>
            )}
          </div>
          <div className="flex flex-col sm:flex-row justify-end gap-2">
            <Button variant="outline" onClick={() => setIsRenewOpen(false)} disabled={isPaying}>
              Batal
            </Button>
            <Button
              variant="secondary"
              onClick={sendRenewWA}
              disabled={isPaying}
              className="bg-[#25D366] hover:bg-[#128C7E] text-white"
            >
              WhatsApp Admin
            </Button>
            {selectedPackage && selectedVoucher && (
              <Button
                disabled={isPaying}
                onClick={() =>
                  handleDokuPayment({
                    voucherId: selectedVoucher.id,
                    packageId: selectedPackage.id,
                    quantity: qtyNumber,
                    mode: 'renew',
                  })
                }
              >
                {isPaying ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Mengalihkan...
                  </>
                ) : (
                  <>
                    <ExternalLink className="w-4 h-4 mr-2" /> Bayar Online (DOKU)
                  </>
                )}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
