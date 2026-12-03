'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Loader2,
  KeyRound,
  ShoppingCart,
  Wifi,
  CheckCircle2,
  Copy,
  AlertCircle,
  ExternalLink,
} from 'lucide-react'
import { loginToPortal } from '../actions'
import { toast } from 'sonner'

interface PortalPackage {
  id: string
  name: string
  price: number
  duration_days: number
}

export function PortalLoginClient({ packages = [] }: { packages?: PortalPackage[] }) {
  const [isPending, setIsPending] = useState(false)
  const [error, setError] = useState('')

  // Buy voucher state
  const [selectedPkgId, setSelectedPkgId] = useState<string>(packages[0]?.id || '')
  const [buyerName, setBuyerName] = useState('')
  const [buyerPhone, setBuyerPhone] = useState('')
  const [isBuying, setIsBuying] = useState(false)
  const [buyError, setBuyError] = useState('')

  // Post-payment state
  const [paymentStatus, setPaymentStatus] = useState<'success' | 'cancelled' | null>(null)
  const [invoiceParam, setInvoiceParam] = useState<string | null>(null)
  const [purchasedVoucher, setPurchasedVoucher] = useState<string | null>(null)
  const [checkingVoucher, setCheckingVoucher] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const status = params.get('payment')
    const invoice = params.get('invoice')
    if (status === 'success' || status === 'cancelled') {
      setPaymentStatus(status)
    }
    if (invoice) {
      setInvoiceParam(invoice)
    }
  }, [])

  useEffect(() => {
    if (paymentStatus !== 'success' || !invoiceParam) return

    let cancelled = false
    let attempts = 0
    setCheckingVoucher(true)

    async function pollStatus() {
      if (cancelled) return
      attempts += 1
      try {
        const res = await fetch(
          `/api/payment/doku/status?invoice=${encodeURIComponent(invoiceParam!)}`
        )
        const data = await res.json()
        if (data.paid && data.voucherCode) {
          if (!cancelled) {
            setPurchasedVoucher(data.voucherCode)
            setCheckingVoucher(false)
          }
          return
        }
      } catch {
        // Ignore transient poll error
      }

      if (attempts < 10 && !cancelled) {
        setTimeout(pollStatus, 2500)
      } else if (!cancelled) {
        setCheckingVoucher(false)
      }
    }

    pollStatus()
    return () => {
      cancelled = true
    }
  }, [paymentStatus, invoiceParam])

  const selectedPkg = packages.find((p) => p.id === selectedPkgId) || packages[0]
  const requiresPhone = Boolean(
    selectedPkg &&
      (selectedPkg.duration_days === 30 ||
        selectedPkg.name.toLowerCase().includes('bulan') ||
        selectedPkg.name.toLowerCase().includes('30'))
  )

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setIsPending(true)
    setError('')
    const formData = new FormData(e.currentTarget)
    try {
      const res = await loginToPortal(formData)
      if (res?.error) {
        setError(res.error)
        setIsPending(false)
      }
    } catch (e: any) {
      setError(e.message || 'Terjadi kesalahan')
      setIsPending(false)
    }
  }

  async function handleBuyVoucher(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!selectedPkg) return
    if (!buyerName.trim()) {
      setBuyError('Nama wajib diisi sebelum membayar.')
      return
    }
    if (requiresPhone && buyerPhone.replace(/\D/g, '').length < 6) {
      setBuyError('Nomor WhatsApp wajib diisi dengan benar untuk paket 30 hari.')
      return
    }
    setIsBuying(true)
    setBuyError('')
    try {
      const res = await fetch('/api/payment/doku/buy-voucher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packageId: selectedPkg.id,
          buyerName,
          buyerPhone,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.paymentUrl) {
        throw new Error(data.error || 'Gagal membuat pembayaran DOKU')
      }
      window.location.href = data.paymentUrl
    } catch (err) {
      setBuyError((err as Error).message || 'Terjadi kesalahan')
      setIsBuying(false)
    }
  }

  async function handleQuickLogin(code: string) {
    setIsPending(true)
    const formData = new FormData()
    formData.set('voucher_code', code)
    try {
      const res = await loginToPortal(formData)
      if (res?.error) {
        setError(res.error)
        setIsPending(false)
      }
    } catch {
      setIsPending(false)
    }
  }

  function copyCode(code: string) {
    navigator.clipboard.writeText(code)
    toast.success('Kode voucher disalin!')
  }

  return (
    <div className="flex flex-col items-center justify-center py-10 px-4 space-y-6">
      {paymentStatus === 'success' && (
        <Card className="w-full max-w-lg border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/30">
          <CardContent className="p-5 space-y-3">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
              <CheckCircle2 className="w-5 h-5" />
              Pembayaran Berhasil!
            </div>
            {purchasedVoucher ? (
              <div className="space-y-3">
                <p className="text-sm text-emerald-800 dark:text-emerald-200">
                  Kode voucher WiFi Anda sudah siap digunakan:
                </p>
                <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-white dark:bg-slate-900 border">
                  <span className="font-mono text-2xl font-bold tracking-widest text-primary">
                    {purchasedVoucher}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => copyCode(purchasedVoucher)}
                  >
                    <Copy className="w-4 h-4 mr-1" /> Salin
                  </Button>
                </div>
                <Button
                  type="button"
                  className="w-full"
                  disabled={isPending}
                  onClick={() => handleQuickLogin(purchasedVoucher)}
                >
                  {isPending ? 'Memasuki Portal...' : 'Masuk ke Portal dengan Kode Ini'}
                </Button>
              </div>
            ) : checkingVoucher ? (
              <div className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
                <Loader2 className="w-4 h-4 animate-spin" />
                Sedang menerbitkan kode voucher dari konfirmasi DOKU...
              </div>
            ) : (
              <p className="text-sm text-emerald-800 dark:text-emerald-200">
                Pembayaran Anda sedang menunggu konfirmasi webhook dari DOKU (Invoice:{' '}
                <span className="font-mono">{invoiceParam}</span>). Refresh halaman ini beberapa saat lagi.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {paymentStatus === 'cancelled' && (
        <Card className="w-full max-w-lg border-amber-500/50 bg-amber-50 dark:bg-amber-950/30">
          <CardContent className="p-4 flex items-center gap-3 text-amber-800 dark:text-amber-200 text-sm">
            <AlertCircle className="w-5 h-5 shrink-0" />
            Pembayaran dibatalkan atau belum diselesaikan. Silakan pilih paket untuk mencoba lagi.
          </CardContent>
        </Card>
      )}

      <Card className="w-full max-w-lg shadow-xl border-t-4 border-t-primary">
        <CardHeader className="text-center space-y-2 pb-4">
          <div className="mx-auto w-12 h-12 bg-primary/10 text-primary rounded-full flex items-center justify-center mb-1">
            <Wifi className="w-6 h-6" />
          </div>
          <CardTitle className="text-2xl font-bold">Portal WiFi Pelanggan</CardTitle>
          <CardDescription>
            Beli voucher WiFi langsung atau masuk menggunakan kode voucher Anda
          </CardDescription>
        </CardHeader>

        <CardContent>
          <Tabs defaultValue={packages.length > 0 ? 'buy' : 'login'} className="w-full">
            <TabsList className="grid w-full grid-cols-2 mb-6">
              <TabsTrigger value="buy" className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4" /> Beli Voucher
              </TabsTrigger>
              <TabsTrigger value="login" className="flex items-center gap-2">
                <KeyRound className="w-4 h-4" /> Punya Kode
              </TabsTrigger>
            </TabsList>

            <TabsContent value="buy">
              <form onSubmit={handleBuyVoucher} className="space-y-4">
                {buyError && (
                  <div className="bg-destructive/15 text-destructive text-sm p-3 rounded-lg text-center font-medium">
                    {buyError}
                  </div>
                )}

                <div className="space-y-2">
                  <Label>Pilih Paket Internet</Label>
                  {packages.length === 0 ? (
                    <div className="p-4 text-sm text-center text-muted-foreground border rounded-lg">
                      Belum ada paket tersedia.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
                      {packages.map((pkg) => {
                        const isSelected = selectedPkg?.id === pkg.id
                        return (
                          <button
                            key={pkg.id}
                            type="button"
                            onClick={() => setSelectedPkgId(pkg.id)}
                            className={`text-left p-3 rounded-lg border transition-all ${
                              isSelected
                                ? 'border-primary bg-primary/10 ring-1 ring-primary'
                                : 'border-border hover:border-primary/50'
                            }`}
                          >
                            <div className="font-semibold text-sm">{pkg.name}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              Masa aktif {pkg.duration_days} hari
                            </div>
                            <div className="text-primary font-bold mt-1.5">
                              Rp {pkg.price.toLocaleString('id-ID')}
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className={`grid grid-cols-1 ${requiresPhone ? 'sm:grid-cols-2' : ''} gap-3`}>
                  <div className="space-y-1.5">
                    <Label htmlFor="buyer_name">
                      Nama Lengkap <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="buyer_name"
                      placeholder="Masukkan nama Anda"
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      required
                    />
                  </div>
                  {requiresPhone && (
                    <div className="space-y-1.5">
                      <Label htmlFor="buyer_phone">
                        No. WhatsApp <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="buyer_phone"
                        type="tel"
                        placeholder="0812xxxxxxxx"
                        value={buyerPhone}
                        onChange={(e) => setBuyerPhone(e.target.value)}
                        required
                      />
                    </div>
                  )}
                </div>

                {selectedPkg && (
                  <div className="p-3 rounded-lg bg-muted/60 flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Total Bayar ({selectedPkg.name})</span>
                    <span className="font-bold text-base text-primary">
                      Rp {selectedPkg.price.toLocaleString('id-ID')}
                    </span>
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full h-12 text-base font-semibold"
                  disabled={isBuying || !selectedPkg}
                >
                  {isBuying ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Mengalihkan ke DOKU...
                    </>
                  ) : (
                    <>
                      <ExternalLink className="mr-2 h-5 w-5" /> Beli & Bayar via DOKU
                    </>
                  )}
                </Button>
              </form>
            </TabsContent>

            <TabsContent value="login">
              <form onSubmit={onSubmit} className="space-y-4">
                {error && (
                  <div className="bg-destructive/15 text-destructive text-sm p-3 rounded-lg text-center font-medium">
                    {error}
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="voucher_code">Kode Voucher</Label>
                  <Input
                    id="voucher_code"
                    name="voucher_code"
                    placeholder="Contoh: VC842XX"
                    required
                    className="text-center text-lg tracking-widest font-mono"
                    autoComplete="off"
                  />
                </div>
                <Button type="submit" className="w-full h-12 text-base font-medium" disabled={isPending}>
                  {isPending ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Memproses...
                    </>
                  ) : (
                    'Masuk ke Portal'
                  )}
                </Button>
              </form>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  )
}
