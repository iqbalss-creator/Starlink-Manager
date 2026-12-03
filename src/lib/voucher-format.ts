const EXCLUDED_PACKAGE_KEYWORDS = ['pemasangan baru', 'tamu', 'irul', '1 tahun']

/**
 * Returns true if a package is allowed to be purchased on the public portal login page.
 */
export function isPublicPurchasablePackage(packageName: string): boolean {
  const normalized = packageName
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return !EXCLUDED_PACKAGE_KEYWORDS.some((kw) => normalized.includes(kw))
}

function randomDigits(count: number): string {
  let out = ''
  for (let i = 0; i < count; i++) {
    out += Math.floor(Math.random() * 10).toString()
  }
  return out
}

function randomLowerLetters(count: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz'
  let out = ''
  for (let i = 0; i < count; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return out
}

function randomMixedAlnum(count: number): string {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyz'
  let out = ''
  for (let i = 0; i < count; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return out
}

function getShortDurationPrefix(packageName: string, durationDays: number): string {
  const lower = packageName.toLowerCase()
  const jamMatch = lower.match(/(\d+)[\s_-]*jam/)
  if (jamMatch) {
    return `${jamMatch[1]}j`
  }
  const hariMatch = lower.match(/(\d+)[\s_-]*hari/)
  if (hariMatch) {
    return `${hariMatch[1]}h`
  }
  const mingguMatch = lower.match(/(\d+)[\s_-]*minggu/)
  if (mingguMatch) {
    return `${parseInt(mingguMatch[1], 10) * 7}h`
  }
  return `${Math.max(1, durationDays)}h`
}

/**
 * Generates a voucher code based on package duration:
 * - 30 days: <3 first letters of name><3 last digits of WA><2 random digits><1 random lowercase letter>
 * - Other durations: <duration prefix e.g. 1j / 6j / 1h><4 random mixed lowercase alphanumeric chars>
 */
export function generatePurchasedVoucherCode(params: {
  packageName: string
  durationDays: number
  buyerName: string
  buyerPhone: string
}): string {
  const isThirtyDays =
    params.durationDays === 30 ||
    params.packageName.toLowerCase().includes('30 hari') ||
    params.packageName.toLowerCase().includes('30-hari') ||
    params.packageName.toLowerCase().includes('1 bulan') ||
    params.packageName.toLowerCase().includes('1-bulan')

  if (isThirtyDays) {
    const suffix = `${randomDigits(2)}${randomLowerLetters(1)}`
    const cleanName = params.buyerName.toLowerCase().replace(/[^a-z]/g, '')
    const nameInitial = (cleanName + 'usr').slice(0, 3)

    const cleanDigits = params.buyerPhone.replace(/\D/g, '')
    const waLast3 = cleanDigits.slice(-3).padStart(3, '0')

    return `${nameInitial}${waLast3}${suffix}`
  }

  const prefix = getShortDurationPrefix(params.packageName, params.durationDays)
  return `${prefix}${randomMixedAlnum(4)}`
}
