import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { verifyDokuWebhookSignature } from '@/lib/doku'
import {
  extendCustomerAndSyncMikrotik,
  fulfillPublicVoucherPurchase,
} from '@/lib/payment-activation'

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text()

    const isValid = verifyDokuWebhookSignature({
      clientIdHeader: request.headers.get('client-id'),
      requestIdHeader: request.headers.get('request-id'),
      requestTimestampHeader: request.headers.get('request-timestamp'),
      signatureHeader: request.headers.get('signature'),
      requestTarget: '/api/payment/doku/webhook',
      rawBody,
    })

    if (!isValid) {
      console.warn('Invalid DOKU webhook signature')
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    const payload = JSON.parse(rawBody)
    const invoiceNumber: string | undefined = payload?.order?.invoice_number
    const transactionStatus: string | undefined = payload?.transaction?.status
    const channelId: string | undefined = payload?.channel?.id

    if (!invoiceNumber) {
      return NextResponse.json({ error: 'Missing invoice_number' }, { status: 400 })
    }

    const supabase = await createClient()

    if (invoiceNumber.startsWith('INV-BUY-')) {
      if (transactionStatus === 'SUCCESS') {
        const result = await fulfillPublicVoucherPurchase({
          supabase,
          invoiceNumber,
          channelId,
        })
        return NextResponse.json({ received: true, ...result })
      }
      return NextResponse.json({ received: true, status: transactionStatus })
    }

    const { data: paymentRecord } = await supabase
      .from('payments')
      .select('id, customer_id, status, notes')
      .ilike('notes', `%[DOKU:${invoiceNumber}]%`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (transactionStatus === 'SUCCESS') {
      if (paymentRecord?.status === 'Lunas') {
        return NextResponse.json({ received: true, alreadyProcessed: true })
      }

      const methodLabel = channelId ? `DOKU (${channelId})` : 'DOKU'

      if (paymentRecord) {
        await supabase
          .from('payments')
          .update({
            status: 'Lunas',
            method: methodLabel,
            payment_date: new Date().toISOString(),
          })
          .eq('id', paymentRecord.id)

        const notes = paymentRecord.notes || ''
        const voucherMatch = notes.match(/voucher:([^\s]+)/)
        const daysMatch = notes.match(/days:(\d+)/)

        const voucherId = voucherMatch?.[1] || null
        const durationDays = daysMatch ? parseInt(daysMatch[1], 10) : 30

        if (paymentRecord.customer_id) {
          await extendCustomerAndSyncMikrotik({
            supabase,
            customerId: paymentRecord.customer_id,
            durationDays,
            voucherId,
          })
        }
      }

      await supabase.from('system_logs').insert([
        {
          action_type: 'UPDATE',
          entity_type: 'DOKU_WEBHOOK',
          entity_id: paymentRecord?.customer_id || invoiceNumber,
          new_data: {
            invoice_number: invoiceNumber,
            status: transactionStatus,
            channel: channelId || null,
          },
        },
      ])
    } else if (transactionStatus === 'FAILED' || transactionStatus === 'EXPIRED') {
      if (paymentRecord && paymentRecord.status !== 'Lunas') {
        await supabase
          .from('payments')
          .update({ status: transactionStatus === 'EXPIRED' ? 'Expired' : 'Gagal' })
          .eq('id', paymentRecord.id)
      }
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('DOKU Webhook Error:', error)
    return NextResponse.json(
      { error: (error as Error).message || 'Webhook processing error' },
      { status: 500 }
    )
  }
}
