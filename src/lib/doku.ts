import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto'

const DOKU_SANDBOX_URL = 'https://api-sandbox.doku.com'
const DOKU_PRODUCTION_URL = 'https://api.doku.com'

export function getDokuConfig() {
  const clientId = process.env.DOKU_CLIENT_ID
  const secretKey = process.env.DOKU_SECRET_KEY
  const isProduction = process.env.DOKU_IS_PRODUCTION === 'true'

  if (!clientId || !secretKey) {
    throw new Error('DOKU_CLIENT_ID dan DOKU_SECRET_KEY belum dikonfigurasi di environment variables')
  }

  return {
    clientId,
    secretKey,
    baseUrl: isProduction ? DOKU_PRODUCTION_URL : DOKU_SANDBOX_URL,
  }
}

export function generateDokuDigest(rawBody: string): string {
  return createHash('sha256').update(rawBody, 'utf8').digest('base64')
}

export function generateDokuSignature(params: {
  clientId: string
  requestId: string
  requestTimestamp: string
  requestTarget: string
  digest?: string
  secretKey: string
}): string {
  const lines = [
    `Client-Id:${params.clientId}`,
    `Request-Id:${params.requestId}`,
    `Request-Timestamp:${params.requestTimestamp}`,
    `Request-Target:${params.requestTarget}`,
  ]
  if (params.digest) {
    lines.push(`Digest:${params.digest}`)
  }

  const hmac = createHmac('sha256', params.secretKey)
    .update(lines.join('\n'), 'utf8')
    .digest('base64')

  return `HMACSHA256=${hmac}`
}

export interface CreateDokuCheckoutInput {
  invoiceNumber: string
  amount: number
  customerName: string
  customerEmail?: string
  customerPhone?: string
  itemName: string
  callbackUrl: string
  callbackUrlCancel: string
  paymentDueDateMinutes?: number
}

export async function createDokuCheckoutPayment(input: CreateDokuCheckoutInput) {
  const { clientId, secretKey, baseUrl } = getDokuConfig()
  const requestTarget = '/checkout/v1/payment'
  const requestId = randomUUID()
  // DOKU expects ISO-8601 UTC timestamp without milliseconds: YYYY-MM-DDTHH:mm:ssZ
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

  const payload = {
    order: {
      amount: Math.round(input.amount),
      invoice_number: input.invoiceNumber,
      currency: 'IDR',
      callback_url: input.callbackUrl,
      callback_url_cancel: input.callbackUrlCancel,
      language: 'ID',
      auto_redirect: true,
      line_items: [
        {
          name: input.itemName,
          price: Math.round(input.amount),
          quantity: 1,
        },
      ],
    },
    payment: {
      payment_due_date: input.paymentDueDateMinutes ?? 60,
    },
    customer: {
      name: input.customerName || 'Pelanggan WiFi',
      email: input.customerEmail || 'pelanggan@starlink-manager.local',
      phone: input.customerPhone || '081200000000',
    },
  }

  const rawBody = JSON.stringify(payload)
  const digest = generateDokuDigest(rawBody)
  const signature = generateDokuSignature({
    clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    digest,
    secretKey,
  })

  const response = await fetch(`${baseUrl}${requestTarget}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Client-Id': clientId,
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: signature,
    },
    body: rawBody,
  })

  const data = await response.json().catch(() => ({}))

  if (!response.ok || !data?.response?.payment?.url) {
    console.error('DOKU Checkout Error:', response.status, data)
    throw new Error(
      data?.error?.message ||
        data?.message?.[0] ||
        `Gagal membuat pembayaran DOKU (HTTP ${response.status})`
    )
  }

  return {
    paymentUrl: data.response.payment.url as string,
    invoiceNumber: input.invoiceNumber,
    tokenId: data.response.payment.token_id as string | undefined,
    rawResponse: data,
  }
}

export function verifyDokuWebhookSignature(params: {
  clientIdHeader: string | null
  requestIdHeader: string | null
  requestTimestampHeader: string | null
  signatureHeader: string | null
  requestTarget: string
  rawBody: string
}): boolean {
  const { clientId, secretKey } = getDokuConfig()

  if (
    !params.clientIdHeader ||
    !params.requestIdHeader ||
    !params.requestTimestampHeader ||
    !params.signatureHeader
  ) {
    return false
  }

  if (params.clientIdHeader !== clientId) {
    return false
  }

  const digest = generateDokuDigest(params.rawBody)
  const expectedSignature = generateDokuSignature({
    clientId: params.clientIdHeader,
    requestId: params.requestIdHeader,
    requestTimestamp: params.requestTimestampHeader,
    requestTarget: params.requestTarget,
    digest,
    secretKey,
  })

  const expectedBuf = Buffer.from(expectedSignature, 'utf8')
  const actualBuf = Buffer.from(params.signatureHeader, 'utf8')

  if (expectedBuf.length !== actualBuf.length) {
    return false
  }

  return timingSafeEqual(expectedBuf, actualBuf)
}

export async function checkDokuOrderStatus(invoiceNumber: string): Promise<{
  status: string | null
  channelId?: string | null
}> {
  const { clientId, secretKey, baseUrl } = getDokuConfig()
  const requestTarget = `/orders/v1/status/${encodeURIComponent(invoiceNumber)}`
  const requestId = randomUUID()
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

  const signature = generateDokuSignature({
    clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    secretKey,
  })

  const response = await fetch(`${baseUrl}${requestTarget}`, {
    method: 'GET',
    headers: {
      'Client-Id': clientId,
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: signature,
    },
    cache: 'no-store',
  })

  if (!response.ok) {
    return { status: null }
  }

  const data = await response.json().catch(() => ({}))
  return {
    status: data?.transaction?.status || null,
    channelId: data?.channel?.id || null,
  }
}
