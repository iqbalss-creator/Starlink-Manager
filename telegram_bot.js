/**
 * ═══════════════════════════════════════════════════════════════════
 *  STARLINK MANAGER - TELEGRAM BOT (Interactive Keyboard & Control)
 * ═══════════════════════════════════════════════════════════════════
 *  Fitur:
 *   1. 🔍 Cari Voucher Lengkap (MikroTik Live + Supabase Database)
 *   2. 📱 Informasi Perangkat / Device (Model, OS, Hostname, MAC, IP)
 *   3. ⏰ Deteksi Waktu Pertama Kali Login (Mikhmon Records & Validity)
 *   4. ⏳ Deteksi Waktu Habis & Sisa Masa Aktif Presisi
 *   5. Interactive Buttons Keyboard (Tombol menu cepat di Telegram)
 *   6. Remote Control MikroTik via Chat & Button
 *   7. Monitoring & Alert Otomatis (Server + MikroTik)
 *   8. Laporan Harian Otomatis (Jam 07:00 WIB)
 *   9. Last Backup Inspector & Instant Delivery
 *   10. Alert Keamanan (Login, Brute-force, Link down)
 * ═══════════════════════════════════════════════════════════════════
 */

const net = require('net')
const fs = require('fs')
const path = require('path')

// ─── CONFIGURATION ──────────────────────────────────────────────────────────
function loadEnv() {
    const envLocal = path.join(__dirname, '.env.local')
    const envExample = path.join(__dirname, '.env.example')
    const targetFile = fs.existsSync(envLocal) ? envLocal : (fs.existsSync(envExample) ? envExample : null)

    const cfg = {}
    if (targetFile) {
        fs.readFileSync(targetFile, 'utf8').split('\n').forEach(line => {
            const trimmed = line.trim()
            if (!trimmed || trimmed.startsWith('#')) return
            const m = trimmed.match(/^([A-Za-z0-9_]+)=["']?(.+?)["']?\s*$/)
            if (m) cfg[m[1]] = m[2]
        })
    }
    return {
        BOT_TOKEN: cfg.TELEGRAM_BOT_TOKEN || '',
        CHAT_ID: cfg.TELEGRAM_CHAT_ID || '',
        MT_HOST: cfg.MIKROTIK_HOST || '10.10.5.1',
        MT_PORT: parseInt(cfg.MIKROTIK_PORT || '8728'),
        MT_USER: cfg.MIKROTIK_USER || 'allstar',
        MT_PASS: cfg.MIKROTIK_PASS || '',
        SUPABASE_URL: cfg.NEXT_PUBLIC_SUPABASE_URL || '',
        SUPABASE_KEY: cfg.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
    }
}

const CONFIG = loadEnv()
const TELEGRAM_API = `https://api.telegram.org/bot${CONFIG.BOT_TOKEN}`
let lastUpdateId = 0

// State management for awaiting user input
const userState = {}

// ─── MENU KEYBOARD (TOMBOL TELEGRAM) ────────────────────────────────────────

const MAIN_KEYBOARD = {
    keyboard: [
        [{ text: '🔍 Cari Voucher' }, { text: '🎫 Buat Voucher' }],
        [{ text: '⚡ User Aktif' }, { text: '👥 Semua User' }],
        [{ text: '📊 Status Router' }, { text: '📈 Bandwidth' }],
        [{ text: '💾 Backup Sekarang' }, { text: '📦 Last Backup' }],
        [{ text: '🏥 Health Check' }, { text: '📋 Laporan' }],
        [{ text: '📜 Log Router' }, { text: '❓ Bantuan' }]
    ],
    resize_keyboard: true,
    persistent: true
}

// ─── MIKROTIK API CLIENT ────────────────────────────────────────────────────

function encodeLength(len) {
    if (len < 0x80) return Buffer.from([len])
    if (len < 0x4000) return Buffer.from([(len >> 8) | 0x80, len & 0xff])
    if (len < 0x200000) return Buffer.from([(len >> 16) | 0xc0, (len >> 8) & 0xff, len & 0xff])
    return Buffer.from([(len >> 24) | 0xe0, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff])
}
function encodeWord(w) {
    const d = Buffer.from(w, 'utf8')
    return Buffer.concat([encodeLength(d.length), d])
}
function encodeSentence(words) {
    return Buffer.concat([...words.map(encodeWord), Buffer.from([0])])
}

function decodeLength(buf, pos) {
    if (pos >= buf.length) return null
    const b = buf[pos]
    if (b < 0x80) return { len: b, headerLen: 1 }
    if (b < 0xc0) { if (pos + 1 >= buf.length) return null; return { len: ((b & 0x3f) << 8) | buf[pos + 1], headerLen: 2 } }
    if (b < 0xe0) { if (pos + 2 >= buf.length) return null; return { len: ((b & 0x1f) << 16) | (buf[pos + 1] << 8) | buf[pos + 2], headerLen: 3 } }
    if (pos + 3 >= buf.length) return null
    return { len: ((b & 0x0f) << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3], headerLen: 4 }
}

function parseSentences(buf) {
    const sentences = []
    let pos = 0
    outer: while (pos < buf.length) {
        const start = pos
        const words = []
        while (pos < buf.length) {
            const r = decodeLength(buf, pos)
            if (!r) return { sentences, remaining: buf.subarray(start) }
            pos += r.headerLen
            if (r.len === 0) { sentences.push(words); continue outer }
            if (pos + r.len > buf.length) return { sentences, remaining: buf.subarray(start) }
            words.push(buf.subarray(pos, pos + r.len).toString('utf8'))
            pos += r.len
        }
        return { sentences, remaining: buf.subarray(start) }
    }
    return { sentences, remaining: Buffer.alloc(0) }
}

function parseAttrs(words) {
    const a = {}
    words.forEach(w => { if (w.startsWith('=')) { const eq = w.indexOf('=', 1); if (eq > 0) a[w.substring(1, eq)] = w.substring(eq + 1) } })
    return a
}

function mikrotikQuery(command, params = []) {
    return new Promise((resolve, reject) => {
        const socket = new net.Socket()
        socket.setTimeout(15000)
        const results = []
        let recvBuf = Buffer.alloc(0)
        let done = false
        let loggedIn = false

        const finish = (err) => {
            if (done) return
            done = true
            socket.destroy()
            if (err) reject(err); else resolve(results)
        }

        socket.connect(CONFIG.MT_PORT, CONFIG.MT_HOST, () => {
            socket.write(encodeSentence(['/login', `=name=${CONFIG.MT_USER}`, `=password=${CONFIG.MT_PASS}`]))
        })

        socket.on('data', (data) => {
            recvBuf = Buffer.concat([recvBuf, data])
            const { sentences, remaining } = parseSentences(recvBuf)
            recvBuf = remaining

            for (const words of sentences) {
                if (!words.length) continue
                const type = words[0]
                const attrs = parseAttrs(words)

                if (!loggedIn) {
                    if (type === '!done') {
                        loggedIn = true
                        socket.write(encodeSentence([command, ...params]))
                    } else if (type === '!trap') {
                        finish(new Error(`Login gagal: ${attrs.message || 'Auth error'}`))
                    }
                } else {
                    if (type === '!re') results.push(attrs)
                    else if (type === '!done') { finish(); return }
                    else if (type === '!trap') { finish(new Error(attrs.message || 'Command error')); return }
                }
            }
        })

        socket.on('error', (err) => finish(new Error(`Koneksi error: ${err.message}`)))
        socket.on('timeout', () => finish(new Error('Timeout 15s - MikroTik tidak merespon')))
    })
}

// ─── TELEGRAM API HELPERS ───────────────────────────────────────────────────

async function sendMessage(chatId, text, replyMarkup = MAIN_KEYBOARD, parseMode = 'HTML') {
    try {
        const payload = {
            chat_id: chatId,
            text,
            parse_mode: parseMode,
            disable_web_page_preview: true
        }
        if (replyMarkup) payload.reply_markup = replyMarkup

        await fetch(`${TELEGRAM_API}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        })
    } catch (e) { console.error('sendMessage error:', e.message) }
}

async function sendDocument(chatId, filePath, caption = '') {
    try {
        const { exec } = require('child_process')
        await new Promise((resolve) => {
            const cmd = `curl.exe -s -F "chat_id=${chatId}" -F "caption=${caption}" -F "document=@${filePath}" "${TELEGRAM_API}/sendDocument"`
            exec(cmd, resolve)
        })
    } catch (e) { console.error('sendDocument error:', e.message) }
}

async function answerCallbackQuery(callbackQueryId, text = '') {
    try {
        await fetch(`${TELEGRAM_API}/answerCallbackQuery`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ callback_query_id: callbackQueryId, text })
        })
    } catch (e) {}
}

async function getUpdates() {
    try {
        const res = await fetch(`${TELEGRAM_API}/getUpdates?offset=${lastUpdateId + 1}&timeout=2`)
        const data = await res.json()
        if (data.ok && data.result.length > 0) {
            return data.result
        }
    } catch (e) { /* ignore polling errors */ }
    return []
}

// ─── HELPER FUNCTIONS ───────────────────────────────────────────────────────

function formatBytes(bytes) {
    const b = parseInt(bytes) || 0
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB'
    if (b >= 1048576) return (b / 1048576).toFixed(2) + ' MB'
    if (b >= 1024) return (b / 1024).toFixed(2) + ' KB'
    return b + ' B'
}

function formatUptime(uptime) {
    return uptime || 'N/A'
}

function isAuthorized(chatId) {
    return String(chatId) === String(CONFIG.CHAT_ID)
}

function parseUptimeToMs(uptimeStr) {
    if (!uptimeStr) return 0
    let totalMs = 0
    const w = uptimeStr.match(/(\d+)w/)
    const d = uptimeStr.match(/(\d+)d/)
    const h = uptimeStr.match(/(\d+)h/)
    const m = uptimeStr.match(/(\d+)m/)
    const s = uptimeStr.match(/(\d+)s/)
    if (w) totalMs += parseInt(w[1]) * 7 * 24 * 3600 * 1000
    if (d) totalMs += parseInt(d[1]) * 24 * 3600 * 1000
    if (h) totalMs += parseInt(h[1]) * 3600 * 1000
    if (m) totalMs += parseInt(m[1]) * 60 * 1000
    if (s) totalMs += parseInt(s[1]) * 1000
    return totalMs
}

function getValidityDurationMs(profileName = '', onLoginStr = '', validityStr = '') {
    const val = (validityStr || '').toLowerCase().trim()
    if (val.endsWith('d')) return parseInt(val) * 24 * 3600 * 1000
    if (val.endsWith('h')) return parseInt(val) * 3600 * 1000
    if (val.endsWith('w')) return parseInt(val) * 7 * 24 * 3600 * 1000
    if (val.endsWith('m')) return parseInt(val) * 60 * 1000

    if (onLoginStr) {
        const m = onLoginStr.match(/interval="?(\d+[dhwm])"?/i) || onLoginStr.match(/,(\d+[dhwm]),/i)
        if (m) return getValidityDurationMs('', '', m[1])
    }

    const p = (profileName || '').toLowerCase()
    if (p.includes('1-bulan') || p.includes('30-hari') || p.includes('30d') || p.includes('1bulan') || p.includes('bulanan')) return 30 * 24 * 3600 * 1000
    if (p.includes('2-minggu') || p.includes('14-hari') || p.includes('14d')) return 14 * 24 * 3600 * 1000
    if (p.includes('1-minggu') || p.includes('7-hari') || p.includes('7d') || p.includes('mingguan')) return 7 * 24 * 3600 * 1000
    if (p.includes('3-hari') || p.includes('3d')) return 3 * 24 * 3600 * 1000
    if (p.includes('2-hari') || p.includes('2d')) return 2 * 24 * 3600 * 1000
    if (p.includes('1-hari') || p.includes('24-jam') || p.includes('24jam') || p.includes('1d') || p.includes('harian')) return 24 * 3600 * 1000
    if (p.includes('12-jam') || p.includes('12jam') || p.includes('12h')) return 12 * 3600 * 1000
    if (p.includes('6-jam') || p.includes('6jam') || p.includes('6h')) return 6 * 3600 * 1000
    if (p.includes('5-jam') || p.includes('5jam') || p.includes('5h')) return 5 * 3600 * 1000
    if (p.includes('3-jam') || p.includes('3jam') || p.includes('3h')) return 3 * 3600 * 1000
    if (p.includes('2-jam') || p.includes('2jam') || p.includes('2h')) return 2 * 3600 * 1000
    if (p.includes('1-jam') || p.includes('1jam') || p.includes('1h')) return 1 * 3600 * 1000

    return 0
}

// ─── DEVICE INFORMATION INSPECTOR (DHCP & HOTSPOT LEASES) ───────────────────

async function getDeviceInfo(username, mtUser, activeSession, mikhmonData) {
    let macAddress = null
    let ipAddress = null
    let loginBy = null

    if (activeSession) {
        macAddress = activeSession['mac-address']
        ipAddress = activeSession.address
        loginBy = activeSession['login-by'] || 'HTTP Login'
    }

    if (!macAddress) {
        try {
            const cookies = await mikrotikQuery('/ip/hotspot/cookie/print')
            const userCookie = cookies.find(c => c.user === username)
            if (userCookie && userCookie['mac-address']) {
                macAddress = userCookie['mac-address']
                loginBy = 'MAC Cookie'
            }
        } catch (e) {}
    }

    if (!macAddress && mikhmonData && mikhmonData.mac) {
        macAddress = mikhmonData.mac
    }

    let hostName = null
    let osClass = null
    let lastSeen = null
    let dhcpIp = null

    try {
        const leases = await mikrotikQuery('/ip/dhcp-server/lease/print')
        let matchedLease = null
        if (macAddress) {
            matchedLease = leases.find(l => 
                (l['mac-address'] && l['mac-address'].toLowerCase() === macAddress.toLowerCase()) ||
                (l['active-mac-address'] && l['active-mac-address'].toLowerCase() === macAddress.toLowerCase())
            )
        }
        if (!matchedLease && ipAddress) {
            matchedLease = leases.find(l => l.address === ipAddress || l['active-address'] === ipAddress)
        }

        if (matchedLease) {
            hostName = matchedLease['host-name'] || matchedLease['active-host-name']
            osClass = matchedLease['class-id']
            lastSeen = matchedLease['last-seen']
            dhcpIp = matchedLease['active-address'] || matchedLease.address
            if (!macAddress) macAddress = matchedLease['mac-address'] || matchedLease['active-mac-address']
        }
    } catch (e) {}

    // Formatting OS & Model information
    let osFormatted = null
    if (osClass) {
        if (osClass.startsWith('android-dhcp-')) {
            const ver = osClass.replace('android-dhcp-', '')
            osFormatted = `Android ${ver}`
        } else if (osClass.includes('MSFT')) {
            osFormatted = 'Windows PC / Laptop'
        } else if (osClass.toLowerCase().includes('apple') || osClass.toLowerCase().includes('ios')) {
            osFormatted = 'Apple iOS (iPhone/iPad)'
        } else {
            osFormatted = osClass
        }
    }

    // Check MAC Randomization (Private MAC in iOS/Android)
    let macType = ''
    if (macAddress) {
        const secondChar = macAddress[1]?.toUpperCase()
        if (['2', '6', 'A', 'E'].includes(secondChar)) {
            macType = ' (Private / MAC Acak)'
        }
    }

    return {
        macAddress: macAddress ? `${macAddress}${macType}` : null,
        ipAddress: ipAddress || dhcpIp,
        hostName: hostName || (osFormatted ? `${osFormatted} Device` : null),
        osFormatted,
        loginBy: loginBy ? (loginBy === 'mac-cookie' ? 'Auto Login (MAC Cookie)' : loginBy) : null,
        lastSeen: lastSeen ? `${lastSeen} lalu` : null
    }
}

// ─── VOUCHER TIMELINE CALCULATOR (PERTAMA LOGIN & HABIS) ────────────────────

async function getVoucherTimeline(username, mtUser, activeSession, dbVoucher) {
    let firstLoginStr = null
    let currentSessionStr = null
    let expiryStr = null
    let remainingStr = null
    let expiryTimestamp = null
    let mikhmonData = null

    // 1. CARI DARI MIKROTIK SCRIPTS (Mikhmon Login Records)
    try {
        const scripts = await mikrotikQuery('/system/script/print')
        const userScript = scripts.find(s => 
            s.name.includes(`-|-${username}-|-`) || 
            (s.name.startsWith('20') && s.name.includes(`-${username}-`)) ||
            (s.comment === 'mikhmon' && s.name.includes(username))
        )
        if (userScript && userScript.name) {
            const parts = userScript.name.split('-|-')
            if (parts.length >= 7) {
                const dateStr = parts[0].trim()
                const timeStr = parts[1].trim()
                const price = parts[3] ? parts[3].trim() : ''
                const ip = parts[4] ? parts[4].trim() : ''
                const mac = parts[5] ? parts[5].trim() : ''
                const validity = parts[6] ? parts[6].trim() : ''
                const origComment = parts[8] ? parts[8].trim() : ''

                mikhmonData = { dateStr, timeStr, price, ip, mac, validity, origComment }

                const firstDate = new Date(`${dateStr} ${timeStr}`)
                if (!isNaN(firstDate.getTime())) {
                    firstLoginStr = firstDate.toLocaleString('id-ID', {
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit'
                    }) + ' WIB'
                }
            }
        }
    } catch (e) {}

    // 2. CARI WAKTU HABIS (EXPIRATION)
    // A. Dari comment MikroTik (Format "YYYY-MM-DD HH:mm:ss")
    if (mtUser && mtUser.comment) {
        const dateMatch = mtUser.comment.match(/(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?)/)
        if (dateMatch) {
            const expDate = new Date(dateMatch[1])
            if (!isNaN(expDate.getTime())) {
                expiryTimestamp = expDate.getTime()
                expiryStr = expDate.toLocaleString('id-ID', {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                }) + ' WIB'
            }
        }
    }

    // B. Dari Scheduler MikroTik
    if (!expiryStr) {
        try {
            const schedulers = await mikrotikQuery('/system/scheduler/print')
            const sched = schedulers.find(s => 
                s.name === `exp-${username}` || 
                s.name === username || 
                s.name === `suspend-${username}` ||
                (s.comment && s.comment.includes(username))
            )
            if (sched && sched['start-date']) {
                const datePart = sched['start-date']
                const timePart = sched['start-time'] || '00:00:00'
                expiryStr = `${datePart} ${timePart}`
                try {
                    const parsedDate = new Date(`${datePart} ${timePart}`)
                    if (!isNaN(parsedDate.getTime())) expiryTimestamp = parsedDate.getTime()
                } catch (e) {}
            }
        } catch (e) {}
    }

    // C. Dari Database Supabase
    if (!expiryStr && dbVoucher && dbVoucher.expiry_date) {
        const expDate = new Date(dbVoucher.expiry_date)
        if (!isNaN(expDate.getTime())) {
            expiryTimestamp = expDate.getTime()
            expiryStr = expDate.toLocaleString('id-ID', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            }) + ' WIB'
        }
    }

    // 3. JIKA PERTAMA LOGIN BELUM KETEMU, DEDUKSI DARI EXPIRY - PROFILE VALIDITY
    if (!firstLoginStr && expiryTimestamp) {
        let profileOnLogin = ''
        try {
            const profiles = await mikrotikQuery('/ip/hotspot/user/profile/print')
            const prof = profiles.find(p => p.name === mtUser?.profile)
            if (prof) profileOnLogin = prof['on-login'] || ''
        } catch (e) {}

        const durationMs = getValidityDurationMs(mtUser?.profile, profileOnLogin, mikhmonData?.validity)
        if (durationMs > 0) {
            const calculatedFirstLogin = new Date(expiryTimestamp - durationMs)
            firstLoginStr = calculatedFirstLogin.toLocaleString('id-ID', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            }) + ' WIB'
        }
    }

    // 4. HITUNG SISA WAKTU
    if (expiryTimestamp) {
        const diffMs = expiryTimestamp - Date.now()
        if (diffMs > 0) {
            const totalHours = Math.floor(diffMs / (1000 * 60 * 60))
            const days = Math.floor(totalHours / 24)
            const remainingHours = totalHours % 24
            const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60))
            if (days > 0) {
                remainingStr = `🟢 Masih Berlaku (Sisa ${days} Hari ${remainingHours} Jam)`
            } else {
                remainingStr = `🟢 Masih Berlaku (Sisa ${totalHours} Jam ${minutes} Menit)`
            }
        } else {
            const pastMs = Math.abs(diffMs)
            const pastHours = Math.floor(pastMs / (1000 * 60 * 60))
            const pastDays = Math.floor(pastHours / 24)
            if (pastDays > 0) {
                remainingStr = `🔴 Sudah Habis (Lewat ${pastDays} hari yang lalu)`
            } else {
                remainingStr = `🔴 Sudah Habis (Lewat ${pastHours} jam yang lalu)`
            }
        }
    }

    // 5. SESI LOGIN BERJALAN SAAT INI (Jika Online)
    if (activeSession && activeSession.uptime) {
        const ms = parseUptimeToMs(activeSession.uptime)
        const loginDate = new Date(Date.now() - ms)
        currentSessionStr = `${loginDate.toLocaleString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB (Uptime: ${formatUptime(activeSession.uptime)})`
    }

    // 6. DEFAULT JIKA BELUM LOGIN SAMA SEKALI
    if (!firstLoginStr) {
        if (mtUser && mtUser.uptime && mtUser.uptime !== '0s' && mtUser.uptime !== '') {
            firstLoginStr = `Tercatat Pernah Aktif (Total Akumulasi: ${mtUser.uptime})`
        } else {
            firstLoginStr = `⚪ Belum Pernah Login (Voucher Baru)`
        }
    }

    return {
        firstLogin: firstLoginStr,
        currentSession: currentSessionStr,
        expiry: expiryStr || '♾️ Unlimited / Sesuai Durasi Profil',
        remaining: remainingStr,
        mikhmonData
    }
}

async function findCustomerByName(nameQuery) {
    if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_KEY || !nameQuery) return null
    try {
        const q = nameQuery.trim()
        if (q.length < 2) return null

        // 1. Coba exact match terlebih dahulu
        const exactRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?name=ilike.${encodeURIComponent(q)}&select=id,name,whatsapp_number&order=created_at.desc&limit=1`, {
            headers: {
                'apikey': CONFIG.SUPABASE_KEY,
                'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
            }
        })
        if (exactRes.ok) {
            const exactData = await exactRes.json()
            if (exactData && exactData.length > 0) return exactData[0]
        }

        // 2. Coba partial match jika exact tidak ditemukan
        const partialRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?name=ilike.*${encodeURIComponent(q)}*&select=id,name,whatsapp_number&order=created_at.desc&limit=1`, {
            headers: {
                'apikey': CONFIG.SUPABASE_KEY,
                'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
            }
        })
        if (partialRes.ok) {
            const partialData = await partialRes.json()
            if (partialData && partialData.length > 0) return partialData[0]
        }
    } catch (e) {
        console.error('Error findCustomerByName:', e.message)
    }
    return null
}

async function getCustomerById(customerId) {
    if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_KEY || !customerId) return null
    try {
        const res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?id=eq.${encodeURIComponent(customerId)}&select=id,name,whatsapp_number,vouchers(mikrotik_username,status,payment_status,package_id,packages(name,price))`, {
            headers: {
                'apikey': CONFIG.SUPABASE_KEY,
                'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
            }
        })
        if (res.ok) {
            const data = await res.json()
            if (data && data.length > 0) return data[0]
        }
    } catch (e) {
        console.error('Error getCustomerById:', e.message)
    }
    return null
}

async function renderCustomerDetailCard(chatId, cust) {
    const vouchers = cust.vouchers || []
    let text = `👤 <b>INFORMASI PELANGGAN</b>\n`
    text += `━━━━━━━━━━━━━━━━━━━━━\n`
    text += `👤 <b>Nama:</b> <b>${cust.name}</b>\n`
    text += `📱 <b>WhatsApp:</b> <code>${cust.whatsapp_number || '-'}</code>\n`
    text += `📦 <b>Total Voucher:</b> ${vouchers.length} voucher\n\n`

    if (vouchers.length > 0) {
        text += `📋 <b>Daftar Voucher:</b>\n`
        vouchers.slice(0, 8).forEach((v, i) => {
            const pkgName = v.packages?.name || 'Paket'
            const isLunas = v.payment_status === 'Lunas' ? '🟢 Lunas' : '🔴 Belum Lunas'
            const statusIcon = v.status === 'Aktif' ? '⚡' : (v.status === 'Belum Digunakan' ? '🆕' : '⚪')
            text += `${i + 1}. ${statusIcon} <code>${v.mikrotik_username}</code> (${pkgName} | ${isLunas})\n`
        })
        if (vouchers.length > 8) text += `<i>... dan ${vouchers.length - 8} voucher lainnya.</i>\n`
    } else {
        text += `<i>Belum ada voucher yang tersimpan untuk pelanggan ini.</i>\n`
    }

    text += `━━━━━━━━━━━━━━━━━━━━━`

    const inlineKeyboard = [
        [{ text: `➕ Buat Voucher untuk ${cust.name}`, callback_data: `bv_cust_${cust.id}` }]
    ]

    if (vouchers.length > 0) {
        // Tampilkan tombol cek detail voucher maks 6 voucher (2 per baris)
        for (let i = 0; i < Math.min(vouchers.length, 6); i += 2) {
            const row = []
            const v1 = vouchers[i]
            row.push({ text: `🔎 ${v1.mikrotik_username}`, callback_data: `vc_detail_${v1.mikrotik_username}` })
            if (i + 1 < Math.min(vouchers.length, 6)) {
                const v2 = vouchers[i + 1]
                row.push({ text: `🔎 ${v2.mikrotik_username}`, callback_data: `vc_detail_${v2.mikrotik_username}` })
            }
            inlineKeyboard.push(row)
        }
    }

    inlineKeyboard.push([{ text: '🔍 Cari Pelanggan / Voucher Lain', callback_data: 'cmd_prompt_search' }])

    return sendMessage(chatId, text, { inline_keyboard: inlineKeyboard })
}

// ─── VOUCHER SEARCH ENGINE (MIKROTIK + DATABASE) ────────────────────────────

async function handleVoucherSearch(chatId, searchQuery) {
    const q = searchQuery.trim()
    if (!q) {
        return sendMessage(chatId, 'Silakan masukkan kode voucher atau nama pelanggan yang ingin dicari.\nContoh: <code>/voucher user01</code> atau <code>/cari Safii</code>')
    }

    await sendMessage(chatId, `🔍 Sedang mencari: <code>${q}</code> ...`, null)

    try {
        // 1. Ambil data dari MikroTik
        const mtUsers = await mikrotikQuery('/ip/hotspot/user/print')
        const mtActive = await mikrotikQuery('/ip/hotspot/active/print')

        // Cari yang cocok di MikroTik (username atau comment mikhmon)
        const matchedMt = mtUsers.filter(u => 
            (u.name && u.name.toLowerCase().includes(q.toLowerCase())) ||
            (u.comment && u.comment.toLowerCase().includes(q.toLowerCase()))
        )

        // 2. Ambil data dari Database Supabase (Customers & Vouchers)
        let matchedCustomers = []
        let dbVoucher = null

        if (CONFIG.SUPABASE_URL && CONFIG.SUPABASE_KEY) {
            // A. Cari Pelanggan berdasarkan Nama atau Nomor WhatsApp
            try {
                const custRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?or=(name.ilike.*${encodeURIComponent(q)}*,whatsapp_number.ilike.*${encodeURIComponent(q)}*)&select=id,name,whatsapp_number,vouchers(mikrotik_username,status,payment_status,package_id,packages(name,price))&limit=8`, {
                    headers: {
                        'apikey': CONFIG.SUPABASE_KEY,
                        'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
                    }
                })
                if (custRes.ok) {
                    matchedCustomers = await custRes.json()
                }
            } catch (e) { console.error('Error search customers:', e.message) }

            // B. Cari Voucher berdasarkan mikrotik_username
            try {
                const res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/vouchers?mikrotik_username=ilike.*${encodeURIComponent(q)}*&select=*,packages(name,price),agents(name),customers(id,name,whatsapp_number)`, {
                    headers: {
                        'apikey': CONFIG.SUPABASE_KEY,
                        'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
                    }
                })
                if (res.ok) {
                    const data = await res.json()
                    if (data && data.length > 0) dbVoucher = data[0]
                }
            } catch (e) { console.error('Error search db vouchers:', e.message) }
        }

        // KASUS 1: Tidak ditemukan di manapun -> TAMPILKAN OPSI LANGSUNG BUAT VOUCHER
        if (matchedMt.length === 0 && !dbVoucher && matchedCustomers.length === 0) {
            const inlineKeyboard = {
                inline_keyboard: [
                    [{ text: `🎫 Buat Voucher untuk "${q}"`, callback_data: `bv_prefill_${encodeURIComponent(q)}` }],
                    [{ text: '🔍 Cari Lagi', callback_data: 'cmd_prompt_search' }]
                ]
            }
            return sendMessage(chatId, `❌ Data dengan kata kunci <code>${q}</code> <b>tidak ditemukan</b> di MikroTik maupun Database.`, inlineKeyboard)
        }

        // KASUS 2: Ditemukan Pelanggan berdasarkan Nama
        const exactCust = matchedCustomers.find(c => c.name.toLowerCase() === q.toLowerCase())
        if (exactCust) {
            return renderCustomerDetailCard(chatId, exactCust)
        }
        if (matchedCustomers.length === 1 && !dbVoucher && (matchedMt.length === 0 || !matchedMt.some(u => u.name.toLowerCase() === q.toLowerCase()))) {
            return renderCustomerDetailCard(chatId, matchedCustomers[0])
        }

        // KASUS 3: Ditemukan 1 Voucher MikroTik atau cocok persis
        if (matchedMt.length === 1 || (matchedMt.length > 1 && matchedMt.some(u => u.name.toLowerCase() === q.toLowerCase()))) {
            const u = matchedMt.find(item => item.name.toLowerCase() === q.toLowerCase()) || matchedMt[0]
            const activeSession = mtActive.find(a => a.user === u.name)
            const timeline = await getVoucherTimeline(u.name, u, activeSession, dbVoucher)
            const deviceInfo = await getDeviceInfo(u.name, u, activeSession, timeline.mikhmonData)

            return renderVoucherDetailCard(chatId, u, activeSession, dbVoucher, timeline, deviceInfo)
        }

        // KASUS 4: Ditemukan banyak voucher di MikroTik
        if (matchedMt.length > 1) {
            let text = `🔍 Ditemukan <b>${matchedMt.length}</b> voucher yang cocok dengan "<code>${q}</code>":\n\n`
            const inlineButtons = []

            matchedMt.slice(0, 8).forEach((u, idx) => {
                const isOnline = mtActive.some(a => a.user === u.name)
                const statusIcon = isOnline ? '🟢' : (u.disabled === 'true' ? '🔴' : '⚪')
                text += `${idx + 1}. ${statusIcon} <b>${u.name}</b> (Paket: ${u.profile || 'default'})\n`
                inlineButtons.push([{ text: `🔎 Detail ${u.name}`, callback_data: `vc_detail_${u.name}` }])
            })

            if (matchedCustomers.length > 0) {
                text += `\n👤 <b>Pelanggan Terkait:</b>\n`
                matchedCustomers.slice(0, 3).forEach(c => {
                    text += `• <b>${c.name}</b> (WA: <code>${c.whatsapp_number || '-'}</code>)\n`
                    inlineButtons.push([
                        { text: `👤 ${c.name}`, callback_data: `view_cust_${c.id}` },
                        { text: `➕ Buat Voucher`, callback_data: `bv_cust_${c.id}` }
                    ])
                })
            }

            inlineButtons.push([{ text: `🎫 Buat Voucher Baru untuk "${q}"`, callback_data: `bv_prefill_${encodeURIComponent(q)}` }])

            if (matchedMt.length > 8) text += `\n<i>... dan ${matchedMt.length - 8} voucher lainnya.</i>`

            return sendMessage(chatId, text, { inline_keyboard: inlineButtons })
        }

        // KASUS 5: Ditemukan banyak Pelanggan di Database (dan tidak ada voucher spesifik)
        if (matchedCustomers.length > 1 && matchedMt.length === 0) {
            let text = `👤 Ditemukan <b>${matchedCustomers.length}</b> pelanggan yang cocok dengan "<code>${q}</code>":\n\n`
            const inlineButtons = []

            matchedCustomers.forEach((c, idx) => {
                text += `${idx + 1}. 👤 <b>${c.name}</b> (WA: <code>${c.whatsapp_number || '-'}</code> | ${c.vouchers?.length || 0} vc)\n`
                inlineButtons.push([
                    { text: `👤 ${c.name}`, callback_data: `view_cust_${c.id}` },
                    { text: `➕ Buat Voucher`, callback_data: `bv_cust_${c.id}` }
                ])
            })

            inlineButtons.push([{ text: `🎫 Buat Voucher Pelanggan Baru "${q}"`, callback_data: `bv_prefill_${encodeURIComponent(q)}` }])

            return sendMessage(chatId, text, { inline_keyboard: inlineButtons })
        }

        // KASUS 6: Hanya ada di Database Vouchers
        if (dbVoucher && matchedMt.length === 0) {
            const timeline = await getVoucherTimeline(dbVoucher.mikrotik_username, null, null, dbVoucher)
            return renderDbOnlyVoucherCard(chatId, dbVoucher, timeline)
        }

    } catch (e) {
        console.error('Error search:', e)
        await sendMessage(chatId, `❌ Error saat mencari: ${e.message}`, MAIN_KEYBOARD)
    }
}

function renderVoucherDetailCard(chatId, mtUser, activeSession, dbVoucher, timeline, deviceInfo) {
    const isOnline = !!activeSession
    const isDisabled = mtUser.disabled === 'true'
    const statusText = isDisabled ? '🔴 Nonaktif (Disabled)' : '🟢 Aktif (Enabled)'
    const onlineText = isOnline ? `🟢 <b>ONLINE SEKARANG</b>\n   • Sesi Berjalan: <b>${formatUptime(activeSession.uptime)}</b>` : '⚪ <b>OFFLINE / Tidak Terhubung</b>'

    const txBytes = formatBytes(mtUser['bytes-in'] || 0)
    const rxBytes = formatBytes(mtUser['bytes-out'] || 0)
    const totalUsage = formatBytes((parseInt(mtUser['bytes-in'] || 0) + parseInt(mtUser['bytes-out'] || 0)))
    const uptimeUsed = formatUptime(mtUser.uptime)
    const limitUptime = mtUser['limit-uptime'] ? mtUser['limit-uptime'] : 'Unlimited'
    const limitBytes = mtUser['limit-bytes-total'] ? formatBytes(mtUser['limit-bytes-total']) : 'Unlimited'

    let text = `🎟️ <b>INFORMASI LENGKAP VOUCHER</b>\n`
    text += `━━━━━━━━━━━━━━━━━━━━━\n`
    text += `👤 <b>Username:</b> <code>${mtUser.name}</code>\n`
    text += `🔑 <b>Password:</b> <code>${mtUser.password || mtUser.name}</code>\n`
    text += `📦 <b>Paket / Profile:</b> <b>${mtUser.profile || 'default'}</b>\n`
    text += `⚡ <b>Status Akun:</b> ${statusText}\n`
    text += `🌐 <b>Status Koneksi:</b> ${onlineText}\n\n`

    // 📱 Informasi Perangkat (Device)
    if (deviceInfo && (deviceInfo.macAddress || deviceInfo.hostName || deviceInfo.ipAddress)) {
        text += `📱 <b>Informasi Perangkat (Device):</b>\n`
        if (deviceInfo.hostName) {
            text += `• Nama Perangkat: <b>${deviceInfo.hostName}</b>\n`
        }
        if (deviceInfo.ipAddress) {
            text += `• IP Address: <code>${deviceInfo.ipAddress}</code>\n`
        }
        if (deviceInfo.macAddress) {
            text += `• MAC Address: <code>${deviceInfo.macAddress}</code>\n`
        }
        if (deviceInfo.vendor) {
            text += `• Manufaktur / Brand: <b>${deviceInfo.vendor}</b>\n`
        }
        if (deviceInfo.deviceModel) {
            text += `• Model / Tipe: <b>${deviceInfo.deviceModel}</b>\n`
        }
        if (deviceInfo.os) {
            text += `• Sistem Operasi: <b>${deviceInfo.os}</b>\n`
        }
        if (deviceInfo.status) {
            text += `• Status Perangkat: ${deviceInfo.status}\n`
        }
        if (deviceInfo.dhcpLeaseTime) {
            text += `• Sewa DHCP: <i>${deviceInfo.dhcpLeaseTime}</i>\n`
        }
        text += `\n`
    }

    // ⏰ Waktu & Masa Aktif
    text += `⏰ <b>Waktu & Masa Aktif:</b>\n`
    text += `• Pertama Kali Login: <b>${timeline.firstLogin}</b>\n`
    if (timeline.currentSession) {
        text += `• Sesi Login Hari Ini: <b>${timeline.currentSession}</b>\n`
    }
    text += `• Waktu Habis / Kadaluarsa: <b>${timeline.expiry}</b>\n`
    if (timeline.remaining) {
        text += `• Status Masa Aktif: <b>${timeline.remaining}</b>\n`
    }

    // 📊 Penggunaan & Kuota
    text += `\n📊 <b>Penggunaan & Kuota:</b>\n`
    text += `• Waktu Terpakai: <b>${uptimeUsed}</b> / ${limitUptime}\n`
    text += `• Total Data: <b>${totalUsage}</b> (⬇️ ${rxBytes} | ⬆️ ${txBytes})\n`
    text += `• Batas Kuota: <b>${limitBytes}</b>\n`
    if (mtUser.comment) text += `• Catatan: <i>${mtUser.comment}</i>\n`

    // 💾 Data Billing
    if (dbVoucher) {
        text += `\n💾 <b>Data Billing & Pelanggan:</b>\n`
        if (dbVoucher.customers) {
            text += `• Pelanggan: <b>${dbVoucher.customers.name || '-'}</b>\n`
            text += `• WhatsApp: <code>${dbVoucher.customers.whatsapp_number || '-'}</code>\n`
        }
        if (dbVoucher.packages) {
            text += `• Harga Paket: Rp ${(dbVoucher.packages.price || 0).toLocaleString('id-ID')}\n`
        }
        text += `• Status Pembayaran: <b>${dbVoucher.payment_status || 'Belum Lunas'}</b>\n`
        if (dbVoucher.agents) {
            text += `• Agen: ${dbVoucher.agents.name}\n`
        }
    } else if (timeline.mikhmonData && timeline.mikhmonData.price) {
        text += `\n🏷️ <b>Harga Paket:</b> Rp ${parseInt(timeline.mikhmonData.price).toLocaleString('id-ID')}\n`
    }

    text += `━━━━━━━━━━━━━━━━━━━━━`

    const inlineBtns = []

    if (dbVoucher && dbVoucher.customers && dbVoucher.customers.name) {
        const cId = dbVoucher.customer_id || dbVoucher.customers.id
        inlineBtns.push([
            { text: `➕ Tambah Voucher untuk ${dbVoucher.customers.name}`, callback_data: `bv_cust_${cId}` }
        ])
    }

    inlineBtns.push([
        { text: isDisabled ? '🟢 Aktifkan' : '🔴 Nonaktifkan', callback_data: `vc_toggle_${mtUser.name}_${isDisabled ? 'enable' : 'disable'}` },
        isOnline ? { text: '⚡ Kick User', callback_data: `vc_kick_${mtUser.name}` } : { text: '🔄 Refresh', callback_data: `vc_detail_${mtUser.name}` }
    ])

    inlineBtns.push([
        { text: '🗑️ Hapus Voucher', callback_data: `vc_del_${mtUser.name}` },
        { text: '🔍 Cari Voucher Lain', callback_data: 'cmd_prompt_search' }
    ])

    return sendMessage(chatId, text, { inline_keyboard: inlineBtns })
}

function renderDbOnlyVoucherCard(chatId, dbVoucher, timeline) {
    let text = `🎟️ <b>INFORMASI VOUCHER (HANYA DATABASE)</b>\n`
    text += `━━━━━━━━━━━━━━━━━━━━━\n`
    text += `👤 <b>Kode:</b> <code>${dbVoucher.mikrotik_username}</code>\n`
    text += `⚠️ <i>Catatan: Voucher ini belum terdaftar di MikroTik live router.</i>\n\n`
    
    text += `⏰ <b>Waktu & Masa Aktif:</b>\n`
    text += `• Pertama Kali Login: <b>${timeline.firstLogin}</b>\n`
    text += `• Waktu Habis / Kadaluarsa: <b>${timeline.expiry}</b>\n`
    if (timeline.remaining) {
        text += `• Status Masa Aktif: <b>${timeline.remaining}</b>\n`
    }
    
    if (dbVoucher.customers) {
        text += `\n• Pelanggan: <b>${dbVoucher.customers.name || '-'}</b>\n`
        text += `• WhatsApp: <code>${dbVoucher.customers.whatsapp_number || '-'}</code>\n`
    }
    if (dbVoucher.packages) {
        text += `• Paket: <b>${dbVoucher.packages.name}</b> (Rp ${(dbVoucher.packages.price || 0).toLocaleString('id-ID')})\n`
    }
    text += `• Status Pembayaran: <b>${dbVoucher.payment_status || 'Belum Lunas'}</b>\n`
    text += `━━━━━━━━━━━━━━━━━━━━━`

    return sendMessage(chatId, text, MAIN_KEYBOARD)
}

// ─── CUSTOMER VOUCHER GENERATOR (STARLINK MANAGER STANDARD) ────────────────

async function getAvailablePackages() {
    if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_KEY) return []
    try {
        const res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/packages?select=id,name,price,duration_days&order=price.asc`, {
            headers: {
                'apikey': CONFIG.SUPABASE_KEY,
                'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
            }
        })
        if (res.ok) {
            const data = await res.json()
            return data || []
        }
    } catch (e) {
        console.error('Error getAvailablePackages:', e.message)
    }
    return []
}

async function sendPackageSelectionPrompt(chatId, { title, subtitle, showChangeWa = false, customerId = null }) {
    const pkgs = await getAvailablePackages()
    if (!pkgs || pkgs.length === 0) {
        delete userState[chatId]
        return sendMessage(chatId, `❌ Gagal memuat daftar paket dari database.`, MAIN_KEYBOARD)
    }

    const displayPkgs = pkgs.filter(p => !['irul', 'tamu', 'Pemasangan-Baru'].includes(p.name))
    const listToUse = displayPkgs.length > 0 ? displayPkgs : pkgs

    const rows = []
    for (let i = 0; i < listToUse.length; i += 2) {
        const row = []
        const p1 = listToUse[i]
        row.push({ text: `⚡ ${p1.name} (Rp ${p1.price.toLocaleString('id-ID')})`, callback_data: `bv_pkg_${p1.id}` })
        if (i + 1 < listToUse.length) {
            const p2 = listToUse[i + 1]
            row.push({ text: `⚡ ${p2.name} (Rp ${p2.price.toLocaleString('id-ID')})`, callback_data: `bv_pkg_${p2.id}` })
        }
        rows.push(row)
    }

    const actionRow = []
    if (showChangeWa) {
        actionRow.push({ text: '✏️ Ganti No. WA', callback_data: `bv_edit_wa_${customerId || 'custom'}` })
    }
    actionRow.push({ text: '❌ Batal', callback_data: 'bv_cancel' })
    rows.push(actionRow)

    const fullText = `${title}\n\n${subtitle}`
    return sendMessage(chatId, fullText, { inline_keyboard: rows })
}

async function handleCreateVoucherWizardStep(chatId, text) {
    const state = userState[chatId]
    if (!state) return

    if (state.step === 'name') {
        const name = text.trim()
        if (name.length < 2) {
            return sendMessage(chatId, `⚠️ Nama terlalu pendek (minimal 2 huruf).\nSilakan ketik ulang nama pelanggan:\n<i>(Ketik /batal untuk membatalkan)</i>`, { force_reply: true })
        }

        // Cek apakah pelanggan sudah terdaftar di database Supabase!
        const existingCust = await findCustomerByName(name)
        if (existingCust && existingCust.whatsapp_number && existingCust.whatsapp_number !== '-' && existingCust.whatsapp_number.replace(/\D/g, '').length >= 5) {
            state.name = existingCust.name
            state.whatsapp = existingCust.whatsapp_number
            state.customerId = existingCust.id
            state.step = 'package'

            return sendPackageSelectionPrompt(chatId, {
                title: `✅ <b>Pelanggan Terdaftar Ditemukan!</b>`,
                subtitle: `👤 Nama: <b>${existingCust.name}</b>\n📱 WhatsApp: <code>${existingCust.whatsapp_number}</code>\n<i>(Nomor WhatsApp otomatis digunakan, Anda tidak perlu mengisi ulang)</i>\n\n📦 <b>Silakan Pilih Paket Internet:</b>`,
                showChangeWa: true,
                customerId: existingCust.id
            })
        }

        state.name = name
        state.step = 'wa'
        return sendMessage(chatId, `📱 <b>Langkah 2/3 untuk ${name}:</b>\nMasukkan <b>Nomor WhatsApp</b> pelanggan:\n<i>(Contoh: 081234567890 atau ketik <code>-</code> jika tanpa WA)</i>\n\n<i>Ketik /batal untuk membatalkan.</i>`, { force_reply: true })
    }

    if (state.step === 'wa') {
        const rawWa = text.trim()
        const cleanDigits = rawWa.replace(/\D/g, '')
        if (rawWa !== '-' && cleanDigits.length < 5) {
            return sendMessage(chatId, `⚠️ Nomor WhatsApp tidak valid. Masukkan minimal 5 digit atau ketik <code>-</code> jika tanpa WA:`, { force_reply: true })
        }
        state.whatsapp = rawWa === '-' ? '-' : cleanDigits
        state.step = 'package'

        return sendPackageSelectionPrompt(chatId, {
            title: `📦 <b>Langkah 3/3 untuk ${state.name}:</b>`,
            subtitle: `Pilih <b>Paket Internet</b> yang diinginkan:`,
            showChangeWa: false
        })
    }
}

async function executeCreateCustomerVoucher(chatId, { name, whatsapp = '-', packageId = null, packageInput = null, paymentStatus = 'Lunas', customerId = null }) {
    try {
        if (!name || name.trim().length < 2) {
            return sendMessage(chatId, '❌ Nama pelanggan tidak valid (minimal 2 karakter).', MAIN_KEYBOARD)
        }

        const pkgs = await getAvailablePackages()
        if (!pkgs || pkgs.length === 0) {
            return sendMessage(chatId, '❌ Gagal memuat daftar paket dari database Supabase.', MAIN_KEYBOARD)
        }

        let selectedPkg = null
        if (packageId) {
            selectedPkg = pkgs.find(p => p.id === packageId)
        } else if (packageInput) {
            const q = packageInput.toLowerCase().trim().replace(/\s+/g, '-')
            selectedPkg = pkgs.find(p => p.name.toLowerCase() === q || p.name.toLowerCase().replace(/-/g, '') === q.replace(/-/g, ''))
            if (!selectedPkg) {
                selectedPkg = pkgs.find(p => p.name.toLowerCase().includes(q))
            }
        }

        if (!selectedPkg) {
            const pkgNames = pkgs.map(p => `• <code>${p.name}</code> (Rp ${p.price.toLocaleString('id-ID')})`).join('\n')
            return sendMessage(chatId, `❌ Paket <b>${packageInput || ''}</b> tidak ditemukan.\n\n<b>Paket yang tersedia:</b>\n${pkgNames}\n\n<i>Contoh ketik:</i>\n<code>/buat ${name} ${whatsapp} 1-hari</code>`, MAIN_KEYBOARD)
        }

        // 1. Format username standar Starlink Manager:
        // 3 huruf pertama nama + 3 digit terakhir WA + nomor urut suffix
        let cleanName = name.substring(0, 3).toLowerCase().replace(/[^a-z]/g, '')
        while (cleanName.length < 3) cleanName += 'x'
        const cleanWa = (whatsapp || '').replace(/\D/g, '')
        const last3 = cleanWa.length >= 3 ? cleanWa.substring(cleanWa.length - 3) : '000'
        const prefix = `${cleanName}${last3}`

        // 2. Ambil user existing dari DB dan MikroTik untuk mencegah duplikasi
        const existingUsernames = new Set()
        try {
            const dbRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/vouchers?mikrotik_username=ilike.${encodeURIComponent(prefix)}*&select=mikrotik_username`, {
                headers: {
                    'apikey': CONFIG.SUPABASE_KEY,
                    'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`
                }
            })
            if (dbRes.ok) {
                const dbVouchers = await dbRes.json()
                ;(dbVouchers || []).forEach(v => existingUsernames.add((v.mikrotik_username || '').toLowerCase()))
            }
        } catch (e) { console.error('Error fetch db vouchers for prefix:', e.message) }

        try {
            const mtUsersList = await mikrotikQuery('/ip/hotspot/user/print')
            ;(mtUsersList || []).forEach(u => existingUsernames.add((u.name || '').toLowerCase()))
        } catch (e) { console.error('Error fetch mt users for prefix:', e.message) }

        let currentSuffix = 1
        let username = `${prefix}${currentSuffix}`
        while (existingUsernames.has(username.toLowerCase())) {
            currentSuffix++
            username = `${prefix}${currentSuffix}`
        }
        const password = username

        const today = new Date()
        const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
        const mikhmonDate = `${months[today.getMonth()]}/${today.getDate().toString().padStart(2, '0')}/${today.getFullYear()}`
        const shortCleanName = name.trim().substring(0, 5).toLowerCase().replace(/[^a-z0-9]/g, '')
        const commentStr = `vc-${mikhmonDate}-${shortCleanName}`

        // 3. Masukkan ke MikroTik Hotspot
        try {
            await mikrotikQuery('/ip/hotspot/user/add', [
                `=name=${username}`,
                `=password=${password}`,
                `=profile=${selectedPkg.name}`,
                `=server=all`,
                `=comment=${commentStr}`
            ])
        } catch (err) {
            const errMsg = err?.message || ''
            if (errMsg.includes('already have user') || errMsg.includes('already exists') || errMsg.includes('failure')) {
                await mikrotikQuery('/ip/hotspot/user/set', [
                    `=numbers=${username}`,
                    `=password=${password}`,
                    `=profile=${selectedPkg.name}`,
                    `=server=all`,
                    `=comment=${commentStr}`,
                    `=disabled=no`
                ])
            } else {
                throw new Error(`Gagal membuat user di MikroTik: ${errMsg}`)
            }
        }

        // 4. Hubungkan atau Buat Data Customer di Supabase
        let finalCustomerId = customerId || null
        try {
            if (!finalCustomerId) {
                let foundCust = null
                if (cleanWa.length >= 6) {
                    const searchRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?whatsapp_number=ilike.*${encodeURIComponent(cleanWa.slice(-8))}*&select=id,name,whatsapp_number`, {
                        headers: { 'apikey': CONFIG.SUPABASE_KEY, 'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}` }
                    })
                    if (searchRes.ok) {
                        const custs = await searchRes.json()
                        if (custs && custs.length > 0) foundCust = custs[0]
                    }
                }
                if (!foundCust) {
                    const nameRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?name=ilike.${encodeURIComponent(name.trim())}&select=id,name,whatsapp_number`, {
                        headers: { 'apikey': CONFIG.SUPABASE_KEY, 'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}` }
                    })
                    if (nameRes.ok) {
                        const custs = await nameRes.json()
                        if (custs && custs.length > 0) foundCust = custs[0]
                    }
                }

                if (foundCust) {
                    finalCustomerId = foundCust.id
                    // Jika pelanggan belum punya nomor WA dan user mengisi nomor valid, perbarui di DB
                    if ((!foundCust.whatsapp_number || foundCust.whatsapp_number === '-') && cleanWa.length >= 8) {
                        await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers?id=eq.${foundCust.id}`, {
                            method: 'PATCH',
                            headers: {
                                'apikey': CONFIG.SUPABASE_KEY,
                                'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
                                'Content-Type': 'application/json'
                            },
                            body: JSON.stringify({ whatsapp_number: whatsapp.trim() })
                        }).catch(() => {})
                    }
                } else {
                    const createRes = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/customers`, {
                        method: 'POST',
                        headers: {
                            'apikey': CONFIG.SUPABASE_KEY,
                            'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
                            'Content-Type': 'application/json',
                            'Prefer': 'return=representation'
                        },
                        body: JSON.stringify([{
                            name: name.trim(),
                            whatsapp_number: whatsapp.trim() || '-',
                            gender: null
                        }])
                    })
                    if (createRes.ok) {
                        const created = await createRes.json()
                        if (created && created.length > 0) finalCustomerId = created[0].id
                    }
                }
            }
        } catch (e) {
            console.error('Error create customer in Supabase:', e.message)
        }

        // 5. Simpan ke tabel vouchers Supabase
        try {
            await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/vouchers`, {
                method: 'POST',
                headers: {
                    'apikey': CONFIG.SUPABASE_KEY,
                    'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'return=representation'
                },
                body: JSON.stringify([{
                    customer_id: finalCustomerId,
                    mikrotik_username: username,
                    package_id: selectedPkg.id,
                    server: 'all',
                    status: 'Belum Digunakan',
                    payment_status: paymentStatus,
                    comment: commentStr,
                    expiry_date: null
                }])
            })
        } catch (e) {
            console.error('Error insert voucher to Supabase:', e.message)
        }

        // 6. Jika Lunas dan harga > 0, catat transaksi ke payments
        if (paymentStatus === 'Lunas' && selectedPkg.price > 0 && finalCustomerId) {
            try {
                await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/payments`, {
                    method: 'POST',
                    headers: {
                        'apikey': CONFIG.SUPABASE_KEY,
                        'Authorization': `Bearer ${CONFIG.SUPABASE_KEY}`,
                        'Content-Type': 'application/json',
                        'Prefer': 'return=representation'
                    },
                    body: JSON.stringify([{
                        customer_id: customerId,
                        amount: selectedPkg.price,
                        payment_date: new Date().toISOString(),
                        method: 'Tunai',
                        notes: `Pembelian Voucher: ${username}`
                    }])
                })
            } catch (e) {
                console.error('Error record payment:', e.message)
            }
        }

        // 7. Siapkan Format Template Pesan Pelanggan (Sesuai Starlink Manager)
        const custName = name.trim()
        const hargaStr = (selectedPkg.price || 0).toLocaleString('id-ID')
        const isLunas = paymentStatus === 'Lunas'

        let waText = `Halo ${custName}, ini detail voucher WiFi kamu:\n\n`
        waText += `Paket: *${selectedPkg.name}*\n`
        waText += `Kode Voucher: *${username}*\n`
        waText += `Harga: *Rp ${hargaStr}*\n\n`
        waText += `*Total Pembelian: Rp ${hargaStr}*\n`
        if (!isLunas) {
            waText += `*Total Tagihan (Belum Lunas): Rp ${hargaStr}*\n\n`
        } else {
            waText += `\n`
        }
        waText += `Selamat menikmati layanan internet kami!\n\n`
        waText += `Pantau sisa voucher dan tagihan Anda di:\n`
        waText += `https://allstar.my.id/portal`

        let waTarget = cleanWa
        if (waTarget.startsWith('0')) waTarget = '62' + waTarget.substring(1)
        const waUrl = waTarget.length >= 8 
            ? `https://wa.me/${waTarget}?text=${encodeURIComponent(waText)}`
            : `https://wa.me/?text=${encodeURIComponent(waText)}`

        let replyHtml = `✅ <b>VOUCHER BERHASIL DIBUAT!</b> 🎫\n\n`
        replyHtml += `👤 <b>Pelanggan:</b> ${custName}\n`
        replyHtml += `📱 <b>WhatsApp:</b> ${whatsapp.trim() || '-'}\n`
        replyHtml += `📦 <b>Paket:</b> ${selectedPkg.name}\n`
        replyHtml += `💰 <b>Harga:</b> Rp ${hargaStr}\n`
        replyHtml += `💳 <b>Status:</b> ${isLunas ? '🟢 Lunas (Tunai)' : '🔴 Belum Lunas (Hutang)'}\n`
        replyHtml += `🔑 <b>Kode Akses:</b> <code>${username}</code>\n`
        replyHtml += `🔐 <b>Password:</b> <code>${username}</code>\n\n`
        replyHtml += `━━━━━━━━━━━━━━━━━━━━━\n`
        replyHtml += `📋 <b>Template Pesan Pelanggan:</b>\n`
        replyHtml += `━━━━━━━━━━━━━━━━━━━━━\n`
        replyHtml += `<code>${waText}</code>`

        const inlineButtons = {
            inline_keyboard: [
                [{ text: '📲 Kirim ke WhatsApp Pelanggan', url: waUrl }],
                [{ text: '🔍 Cek Detail Voucher', callback_data: `vc_detail_${username}` }, { text: '➕ Buat Lagi', callback_data: 'bv_start' }]
            ]
        }

        await sendMessage(chatId, replyHtml, inlineButtons)

    } catch (e) {
        console.error('Error executeCreateCustomerVoucher:', e)
        await sendMessage(chatId, `❌ Gagal membuat voucher: ${e.message}`, MAIN_KEYBOARD)
    }
}

// ─── COMMAND HANDLERS ───────────────────────────────────────────────────────

const COMMANDS = {}

COMMANDS['/start'] = COMMANDS['/help'] = async (chatId) => {
    const text = `<b>Selamat Datang di Starlink Manager Bot!</b> 🚀

Gunakan tombol menu di bawah atau ketik perintah langsung:

<b>🎫 Pembuatan & Manajemen Voucher:</b>
• <b>/buat &lt;nama&gt; &lt;wa&gt; &lt;paket&gt; [status]</b> - Buat voucher pelanggan otomatis
• <b>/buatvoucher</b> - Panduan interaktif buat voucher baru
• <b>/voucher &lt;kode&gt;</b> atau <b>/cari &lt;kode&gt;</b> - Info detail voucher & status
• <b>/active</b> - User voucher yang sedang online
• <b>/users</b> - Seluruh user voucher yang terdaftar
• <b>/deluser &lt;nama&gt;</b> - Hapus voucher
• <b>/kick &lt;nama&gt;</b> - Putus koneksi user

<b>📊 Monitoring & Status:</b>
• <b>/status</b> - Info CPU, RAM, Uptime & Router
• <b>/bandwidth</b> - Monitor traffic interface real-time
• <b>/health</b> - Cek kesehatan server & MikroTik
• <b>/report</b> - Laporan ringkasan sistem
• <b>/log</b> - Log sistem MikroTik

<b>💾 Backup & Recovery:</b>
• <b>/backup</b> - Buat backup baru sekarang
• <b>/lastbackup</b> - Info & download backup terakhir`
    await sendMessage(chatId, text, MAIN_KEYBOARD)
}

COMMANDS['/buat'] = COMMANDS['/buatvoucher'] = COMMANDS['/bikin'] = async (chatId, args = []) => {
    if (args && args.length >= 2) {
        // Cek apakah argumen kedua BUKAN nomor HP (misal: /buat Safii 1-hari [lunas])
        const cleanArg1 = (args[1] || '').replace(/\D/g, '')
        const isArg1Phone = cleanArg1.length >= 6

        if (!isArg1Phone) {
            const custNameInput = args[0]
            const existingCust = await findCustomerByName(custNameInput)
            if (existingCust && existingCust.whatsapp_number && existingCust.whatsapp_number !== '-' && existingCust.whatsapp_number.replace(/\D/g, '').length >= 5) {
                const pkgInput = args[1]
                let paymentStatus = 'Lunas'
                if (args.length >= 3) {
                    const st = args.slice(2).join(' ').toLowerCase()
                    if (st.includes('belum') || st.includes('hutang') || st.includes('unpaid')) {
                        paymentStatus = 'Belum Lunas'
                    }
                }
                await sendMessage(chatId, `⏳ Pelanggan <b>${existingCust.name}</b> terdaftar (WA: <code>${existingCust.whatsapp_number}</code>).\nSedang memproses voucher di MikroTik & Database...`, null)
                await executeCreateCustomerVoucher(chatId, {
                    name: existingCust.name,
                    whatsapp: existingCust.whatsapp_number,
                    customerId: existingCust.id,
                    packageInput: pkgInput,
                    paymentStatus
                })
                return
            }
        }

        // Format standar 3 argumen: /buat <Nama> <No_WA> <Paket> [Status]
        if (args.length >= 3) {
            const name = args[0]
            const wa = args[1]
            const pkgInput = args[2]
            let paymentStatus = 'Lunas'
            if (args.length >= 4) {
                const st = args.slice(3).join(' ').toLowerCase()
                if (st.includes('belum') || st.includes('hutang') || st.includes('unpaid')) {
                    paymentStatus = 'Belum Lunas'
                }
            }
            await sendMessage(chatId, '⏳ Sedang memproses pembuatan voucher di MikroTik & Database...', null)
            await executeCreateCustomerVoucher(chatId, { name, whatsapp: wa, packageInput: pkgInput, paymentStatus })
            return
        }
    }

    const text = `🎫 <b>Menu Pembuatan Voucher Pelanggan</b>

Format voucher otomatis sesuai standar <b>Starlink Manager</b>:
• Kode & Password: <code>[3 huruf nama][3 digit WA][nomor urut]</code>
• Terdaftar di MikroTik & Database Supabase
• Menghasilkan template pesan resmi untuk dikirim ke WhatsApp

<b>Pilihan Cara Buat:</b>
1️⃣ <b>Pelanggan Terdaftar (Otomatis tanpa isi No. WA):</b>
<code>/buat &lt;Nama&gt; &lt;Paket&gt; [Lunas/Hutang]</code>
<i>Contoh:</i>
<code>/buat Safii 1-hari</code>
<code>/buat Novita 1-bulan-premium hutang</code>

2️⃣ <b>Pelanggan Baru (Dengan No. WA):</b>
<code>/buat &lt;Nama&gt; &lt;No_WA&gt; &lt;Paket&gt; [Lunas/Hutang]</code>
<i>Contoh:</i>
<code>/buat Budi 08123456789 1-hari</code>
<code>/buat Siti 085244623900 1-bulan-basic lunas</code>

3️⃣ <b>Atau Klik Tombol Panduan di Bawah:</b>`

    const inlineKeyboard = {
        inline_keyboard: [
            [{ text: '✨ Mulai Panduan Interaktif', callback_data: 'bv_start' }],
            [{ text: '📋 Lihat Daftar Paket & Harga', callback_data: 'bv_list_packages' }],
            [{ text: '❌ Batal', callback_data: 'bv_cancel' }]
        ]
    }
    await sendMessage(chatId, text, inlineKeyboard)
}

COMMANDS['/voucher'] = COMMANDS['/cari'] = COMMANDS['/search'] = async (chatId, args) => {
    if (args.length === 0) {
        userState[chatId] = 'awaiting_voucher_search'
        return sendMessage(chatId, `🔍 <b>Ketik Kode Voucher atau Nama User yang ingin dicari:</b>\n<i>(Contoh: 1234 atau user01)</i>`, {
            force_reply: true
        })
    }
    await handleVoucherSearch(chatId, args.join(' '))
}

COMMANDS['/status'] = async (chatId) => {
    try {
        const data = await mikrotikQuery('/system/resource/print')
        if (data.length === 0) return sendMessage(chatId, 'Tidak ada data resource.')
        const r = data[0]
        const usedMem = parseInt(r['total-memory']) - parseInt(r['free-memory'])
        const memPct = ((usedMem / parseInt(r['total-memory'])) * 100).toFixed(1)
        const usedHdd = parseInt(r['total-hdd-space']) - parseInt(r['free-hdd-space'])
        const hddPct = ((usedHdd / parseInt(r['total-hdd-space'])) * 100).toFixed(1)

        const identity = await mikrotikQuery('/system/identity/print')
        const name = identity.length > 0 ? identity[0].name : 'MikroTik'

        const text = `<b>Status Router: ${name}</b>

<b>Model:</b> ${r['board-name'] || 'N/A'}
<b>Versi:</b> ${r.version || 'N/A'}
<b>Uptime:</b> ${formatUptime(r.uptime)}
<b>CPU:</b> ${r['cpu-count']}x ${r.cpu} @ ${r['cpu-frequency']}MHz
<b>CPU Load:</b> ${r['cpu-load']}%
<b>RAM:</b> ${formatBytes(usedMem)} / ${formatBytes(r['total-memory'])} (${memPct}%)
<b>Disk:</b> ${formatBytes(usedHdd)} / ${formatBytes(r['total-hdd-space'])} (${hddPct}%)
<b>IP VPN:</b> ${CONFIG.MT_HOST}`

        const inlineBtn = {
            inline_keyboard: [
                [{ text: '⚡ User Aktif', callback_data: 'cmd_active' }, { text: '📈 Bandwidth', callback_data: 'cmd_bandwidth' }],
                [{ text: '🔍 Cari Voucher', callback_data: 'cmd_prompt_search' }, { text: '💾 Backup', callback_data: 'cmd_backup' }]
            ]
        }
        await sendMessage(chatId, text, inlineBtn)
    } catch (e) { await sendMessage(chatId, `Error: ${e.message}`) }
}

COMMANDS['/users'] = async (chatId) => {
    try {
        const data = await mikrotikQuery('/ip/hotspot/user/print')
        if (data.length === 0) return sendMessage(chatId, 'Tidak ada user hotspot.')
        let text = `<b>Daftar User Hotspot (${data.length})</b>\n\n`
        data.slice(0, 30).forEach((u, i) => {
            const status = u.disabled === 'true' ? '🔴 Nonaktif' : '🟢 Aktif'
            text += `${i + 1}. <b>${u.name}</b> | Profile: ${u.profile || '-'} | ${status}\n`
        })
        if (data.length > 30) text += `\n... dan ${data.length - 30} user lainnya.`
        await sendMessage(chatId, text)
    } catch (e) { await sendMessage(chatId, `Error: ${e.message}`) }
}

COMMANDS['/active'] = async (chatId) => {
    try {
        const data = await mikrotikQuery('/ip/hotspot/active/print')
        if (data.length === 0) return sendMessage(chatId, 'Tidak ada user hotspot yang sedang online saat ini.')
        let text = `<b>User Hotspot Aktif / Online (${data.length})</b>\n\n`
        data.slice(0, 30).forEach((u, i) => {
            text += `${i + 1}. <b>${u.user || u['mac-address']}</b>\n   IP: ${u.address || '-'} | Uptime: ${formatUptime(u.uptime)} | Bytes: ${formatBytes(u['bytes-out'] || 0)}\n`
        })
        if (data.length > 30) text += `\n... dan ${data.length - 30} user lainnya.`
        await sendMessage(chatId, text)
    } catch (e) { await sendMessage(chatId, `Error: ${e.message}`) }
}

COMMANDS['/adduser'] = async (chatId, args) => {
    if (args.length < 2) return sendMessage(chatId, 'Format: /adduser &lt;nama&gt; &lt;password&gt; [profile]\nContoh: /adduser user01 pass123 default')
    const [name, password, profile] = args
    try {
        const params = [`=name=${name}`, `=password=${password}`]
        if (profile) params.push(`=profile=${profile}`)
        await mikrotikQuery('/ip/hotspot/user/add', params)
        await sendMessage(chatId, `✅ User <b>${name}</b> berhasil ditambahkan ke MikroTik!`)
    } catch (e) { await sendMessage(chatId, `❌ Gagal menambah user: ${e.message}`) }
}

COMMANDS['/deluser'] = async (chatId, args) => {
    if (args.length < 1) return sendMessage(chatId, 'Format: /deluser &lt;nama&gt;')
    try {
        await mikrotikQuery('/ip/hotspot/user/remove', [`=numbers=${args[0]}`])
        await sendMessage(chatId, `✅ User <b>${args[0]}</b> berhasil dihapus!`)
    } catch (e) { await sendMessage(chatId, `❌ Gagal hapus user: ${e.message}`) }
}

COMMANDS['/kick'] = async (chatId, args) => {
    if (args.length < 1) return sendMessage(chatId, 'Format: /kick &lt;nama&gt;')
    try {
        const active = await mikrotikQuery('/ip/hotspot/active/print')
        const target = active.find(u => u.user === args[0])
        if (!target) return sendMessage(chatId, `User <b>${args[0]}</b> tidak ditemukan di daftar aktif.`)
        await mikrotikQuery('/ip/hotspot/active/remove', [`=numbers=${target['.id']}`])
        await sendMessage(chatId, `✅ User <b>${args[0]}</b> berhasil diputus koneksinya (kicked)!`)
    } catch (e) { await sendMessage(chatId, `❌ Gagal kick user: ${e.message}`) }
}

COMMANDS['/bandwidth'] = async (chatId) => {
    try {
        const ifaces = await mikrotikQuery('/interface/print')
        const running = ifaces.filter(i => i.running === 'true' && i.disabled !== 'true').slice(0, 10)
        if (running.length === 0) return sendMessage(chatId, 'Tidak ada interface yang sedang aktif.')

        let text = `<b>Monitor Traffic Interface</b>\n\n`
        for (const iface of running) {
            const tx = formatBytes(iface['tx-byte'] || '0')
            const rx = formatBytes(iface['rx-byte'] || '0')
            text += `🔹 <b>${iface.name}</b> (${iface.type || '-'})\n   ⬆️ TX: ${tx} | ⬇️ RX: ${rx}\n\n`
        }
        await sendMessage(chatId, text)
    } catch (e) { await sendMessage(chatId, `Error: ${e.message}`) }
}

COMMANDS['/log'] = async (chatId) => {
    try {
        const data = await mikrotikQuery('/log/print')
        if (data.length === 0) return sendMessage(chatId, 'Log kosong.')
        const recent = data.slice(-15)
        let text = `<b>Log Terbaru MikroTik (${recent.length})</b>\n\n`
        recent.forEach(l => {
            text += `[${l.time || ''}] ${l.topics || ''}: ${l.message || ''}\n`
        })
        await sendMessage(chatId, text)
    } catch (e) { await sendMessage(chatId, `Error: ${e.message}`) }
}

let isBackupRunning = false

async function executeBackup(chatId, isAuto = false) {
    const targetChat = chatId || CONFIG.CHAT_ID
    if (isBackupRunning) {
        if (!isAuto) {
            await sendMessage(targetChat, '⏳ <b>Backup Sedang Berjalan!</b>\nProses backup sedang diproses di latar belakang. Mohon tunggu pengiriman file selesai...', MAIN_KEYBOARD)
        }
        return
    }

    isBackupRunning = true
    const prefix = isAuto ? '🤖 <b>[AUTO-BACKUP HARIAN 02:00 WIB]</b>\n' : '💾 <b>[BACKUP MANUAL SERVER & MIKROTIK]</b>\n'
    await sendMessage(targetChat, `${prefix}⏳ <b>Sedang Memproses Backup Lengkap...</b>\n\n1. Mengambil binary backup & export RSC dari MikroTik\n2. Mengumpulkan file aplikasi & konfigurasi server\n3. Mengompresi arsip ZIP dan mengirimkan ke Telegram\n\n<i>Estimasi waktu sekitar 20-40 detik, mohon tunggu...</i>`)

    try {
        const { exec } = require('child_process')
        const scriptPath = path.join(__dirname, 'backup_server.ps1')

        exec(`powershell.exe -ExecutionPolicy Bypass -File "${scriptPath}" -ChatId "${targetChat}"`, {
            cwd: __dirname,
            timeout: 300000,
            maxBuffer: 10 * 1024 * 1024
        }, async (err, stdout, stderr) => {
            isBackupRunning = false
            if (err) {
                console.error('[BACKUP] Error:', err.message)
                await sendMessage(targetChat, `❌ <b>Gagal Menjalankan Backup:</b>\n<code>${err.message}</code>\n\n<i>Silakan periksa koneksi MikroTik atau ruang disk server.</i>`, MAIN_KEYBOARD)
            } else {
                console.log('[BACKUP] Selesai dengan sukses.')
                await sendMessage(targetChat, `${prefix}✅ <b>Backup Berhasil Selesai & Terkirim!</b>\nSeluruh file (.zip, .backup, .rsc) telah dikirimkan ke chat ini dan diarsipkan di server.`, MAIN_KEYBOARD)
            }
        })
    } catch (e) {
        isBackupRunning = false
        console.error('[BACKUP] Exception:', e.message)
        await sendMessage(targetChat, `❌ <b>Error Backup:</b> ${e.message}`, MAIN_KEYBOARD)
    }
}

COMMANDS['/backup'] = async (chatId) => {
    await executeBackup(chatId, false)
}

COMMANDS['/lastbackup'] = async (chatId) => {
    try {
        const serverBackupDir = 'C:\\Backups\\StarlinkManager'
        const mtBackupDir = 'C:\\Backups\\MikroTik'

        let latestFullZip = null
        let latestMtBackup = null
        let latestMtRsc = null

        if (fs.existsSync(serverBackupDir)) {
            const zips = fs.readdirSync(serverBackupDir)
                .filter(f => f.startsWith('backup_') && f.endsWith('.zip'))
                .map(f => ({ name: f, path: path.join(serverBackupDir, f), stat: fs.statSync(path.join(serverBackupDir, f)) }))
                .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
            if (zips.length > 0) latestFullZip = zips[0]
        }

        if (fs.existsSync(mtBackupDir)) {
            const backups = fs.readdirSync(mtBackupDir)
                .filter(f => f.endsWith('.backup'))
                .map(f => ({ name: f, path: path.join(mtBackupDir, f), stat: fs.statSync(path.join(mtBackupDir, f)) }))
                .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
            if (backups.length > 0) latestMtBackup = backups[0]

            const rscs = fs.readdirSync(mtBackupDir)
                .filter(f => f.endsWith('.rsc'))
                .map(f => ({ name: f, path: path.join(mtBackupDir, f), stat: fs.statSync(path.join(mtBackupDir, f)) }))
                .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
            if (rscs.length > 0) latestMtRsc = rscs[0]
        }

        if (!latestFullZip && !latestMtBackup) {
            return sendMessage(chatId, 'Belum ada file backup yang tersimpan di server. Ketik /backup untuk membuat sekarang.')
        }

        let text = `<b>Informasi File Backup Terakhir</b> 📦\n\n`
        if (latestFullZip) {
            const size = (latestFullZip.stat.size / (1024 * 1024)).toFixed(2)
            const date = new Date(latestFullZip.stat.mtime).toLocaleString('id-ID')
            text += `🗂️ <b>Backup Total Server (.zip):</b>\n   File: <code>${latestFullZip.name}</code>\n   Ukuran: ${size} MB\n   Waktu: ${date}\n\n`
        }
        if (latestMtBackup) {
            const size = (latestMtBackup.stat.size / 1024).toFixed(2)
            const date = new Date(latestMtBackup.stat.mtime).toLocaleString('id-ID')
            text += `⚙️ <b>MikroTik Winbox (.backup):</b>\n   File: <code>${latestMtBackup.name}</code>\n   Ukuran: ${size} KB\n   Waktu: ${date}\n\n`
        }
        if (latestMtRsc) {
            const size = (latestMtRsc.stat.size / 1024).toFixed(2)
            const date = new Date(latestMtRsc.stat.mtime).toLocaleString('id-ID')
            text += `📜 <b>MikroTik Config Export (.rsc):</b>\n   File: <code>${latestMtRsc.name}</code>\n   Ukuran: ${size} KB\n\n`
        }

        text += `<i>Klik tombol di bawah untuk mengunduh ulang file backup ke chat ini.</i>`

        const inlineKeyboard = {
            inline_keyboard: [
                [{ text: '📥 Kirim File ZIP Server', callback_data: 'send_last_zip' }],
                [{ text: '📥 Kirim MikroTik .backup', callback_data: 'send_last_backup' }, { text: '📥 Kirim .rsc', callback_data: 'send_last_rsc' }],
                [{ text: '🔄 Buat Backup Baru', callback_data: 'cmd_backup' }]
            ]
        }

        await sendMessage(chatId, text, inlineKeyboard)
    } catch (e) {
        await sendMessage(chatId, `Error memeriksa last backup: ${e.message}`)
    }
}

COMMANDS['/health'] = async (chatId) => {
    await checkHealth(chatId, true)
}

COMMANDS['/report'] = async (chatId) => {
    await sendDailyReport(chatId)
}

// ─── MONITORING & HEALTH CHECK ──────────────────────────────────────────────

let lastMikrotikStatus = true
let lastServerStatus = true

async function checkHealth(chatId = null, manual = false) {
    const targetChat = chatId || CONFIG.CHAT_ID
    let mikrotikOk = false
    let serverOk = true
    let alertMessages = []

    try {
        const res = await mikrotikQuery('/system/resource/print')
        if (res.length > 0) {
            mikrotikOk = true
            const r = res[0]
            const cpuLoad = parseInt(r['cpu-load'] || '0')
            const totalMem = parseInt(r['total-memory'] || '1')
            const freeMem = parseInt(r['free-memory'] || '0')
            const memPct = (((totalMem - freeMem) / totalMem) * 100).toFixed(1)

            if (cpuLoad > 85) alertMessages.push(`CPU MikroTik TINGGI: ${cpuLoad}%`)
            if (parseFloat(memPct) > 90) alertMessages.push(`RAM MikroTik TINGGI: ${memPct}%`)
        }
    } catch (e) {
        mikrotikOk = false
        alertMessages.push(`MikroTik OFFLINE: ${e.message}`)
    }

    try {
        const res = await fetch('http://127.0.0.1:3000/api/mikrotik?action=config')
        if (!res.ok) serverOk = false
    } catch (e) {
        serverOk = false
        alertMessages.push('Web Server (Next.js) OFFLINE!')
    }

    if (manual) {
        let text = `<b>Laporan Health Check Sistem</b> 🏥\n\n`
        text += `🔹 <b>MikroTik Router:</b> ${mikrotikOk ? '🟢 ONLINE' : '🔴 OFFLINE'}\n`
        text += `🔹 <b>Web Server (allstar.my.id):</b> ${serverOk ? '🟢 ONLINE' : '🔴 OFFLINE'}\n`
        text += `🔹 <b>VPN WireGuard Tunnel:</b> ${mikrotikOk ? '🟢 TERHUBUNG' : '🔴 TERPUTUS'}\n`
        if (alertMessages.length > 0) text += `\n<b>⚠️ Peringatan:</b>\n${alertMessages.map(a => '- ' + a).join('\n')}`
        else text += `\n✨ Semua layanan server dan router beroperasi normal.`
        await sendMessage(targetChat, text)
    } else {
        if (!mikrotikOk && lastMikrotikStatus) {
            await sendMessage(targetChat, `🚨 <b>ALERT: MikroTik Router OFFLINE!</b>\n${alertMessages.join('\n')}`)
        } else if (mikrotikOk && !lastMikrotikStatus) {
            await sendMessage(targetChat, `✅ <b>MikroTik Router kembali ONLINE!</b>`)
        }
        if (!serverOk && lastServerStatus) {
            await sendMessage(targetChat, `🚨 <b>ALERT: Web Server (allstar.my.id) OFFLINE!</b>`)
        } else if (serverOk && !lastServerStatus) {
            await sendMessage(targetChat, `✅ <b>Web Server kembali ONLINE!</b>`)
        }
        if (alertMessages.length > 0 && mikrotikOk) {
            for (const msg of alertMessages) {
                if (msg.includes('TINGGI')) await sendMessage(targetChat, `⚠️ <b>PERINGATAN:</b> ${msg}`)
            }
        }
    }

    lastMikrotikStatus = mikrotikOk
    lastServerStatus = serverOk
}

// ─── DAILY REPORT ───────────────────────────────────────────────────────────

async function sendDailyReport(chatId = null) {
    const targetChat = chatId || CONFIG.CHAT_ID

    try {
        const resource = await mikrotikQuery('/system/resource/print')
        const identity = await mikrotikQuery('/system/identity/print')
        const users = await mikrotikQuery('/ip/hotspot/user/print')
        const active = await mikrotikQuery('/ip/hotspot/active/print')
        const ifaces = await mikrotikQuery('/interface/print')

        const r = resource[0] || {}
        const name = identity.length > 0 ? identity[0].name : 'MikroTik'
        const runningIfaces = ifaces.filter(i => i.running === 'true').length
        const usedMem = parseInt(r['total-memory'] || '0') - parseInt(r['free-memory'] || '0')
        const memPct = ((usedMem / parseInt(r['total-memory'] || '1')) * 100).toFixed(1)

        const now = new Date()
        const dateStr = now.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })

        let text = `<b>📊 LAPORAN HARIAN STARLINK MANAGER</b>\n`
        text += `📅 <i>${dateStr}</i>\n\n`
        text += `🏢 <b>Router:</b> ${name} (${r['board-name'] || '-'})\n`
        text += `⏱️ <b>Uptime:</b> ${formatUptime(r.uptime)}\n`
        text += `⚙️ <b>CPU Load:</b> ${r['cpu-load'] || '0'}%\n`
        text += `💾 <b>RAM:</b> ${formatBytes(usedMem)} / ${formatBytes(r['total-memory'])} (${memPct}%)\n\n`
        text += `👥 <b>Total User Hotspot:</b> ${users.length}\n`
        text += `⚡ <b>User Aktif Sekarang:</b> ${active.length}\n`
        text += `🌐 <b>Interface Aktif:</b> ${runningIfaces} / ${ifaces.length}\n\n`
        text += `🟢 <b>Status Sistem:</b> Semua service aktif dan normal.\n\n`
        text += `<i>Laporan otomatis dikirim setiap hari jam 07:00 WIB.</i>`

        await sendMessage(targetChat, text)
    } catch (e) {
        await sendMessage(targetChat, `Gagal membuat laporan harian: ${e.message}`)
    }
}

// ─── SECURITY MONITORING ────────────────────────────────────────────────────

let lastLogCount = 0

async function checkSecurityAlerts() {
    try {
        const logs = await mikrotikQuery('/log/print')
        if (logs.length <= lastLogCount) { lastLogCount = logs.length; return }

        const newLogs = logs.slice(lastLogCount)
        lastLogCount = logs.length

        for (const log of newLogs) {
            const msg = (log.message || '').toLowerCase()
            const topics = (log.topics || '').toLowerCase()

            if (msg.includes('logged in') && (topics.includes('system') || topics.includes('info'))) {
                await sendMessage(CONFIG.CHAT_ID, `🔔 <b>LOGIN DETECTED</b>\n${log.message}\nWaktu: ${log.time || 'N/A'}`)
            }
            if (msg.includes('login failure') || msg.includes('login failed')) {
                await sendMessage(CONFIG.CHAT_ID, `🚨 <b>ALERT: Percobaan Login Gagal!</b>\n${log.message}\nWaktu: ${log.time || 'N/A'}`)
            }
            if (msg.includes('link down') && topics.includes('interface')) {
                await sendMessage(CONFIG.CHAT_ID, `⚠️ <b>ALERT: Interface Link Down!</b>\n${log.message}\nWaktu: ${log.time || 'N/A'}`)
            }
        }
    } catch (e) { /* ignore */ }
}

// ─── CALLBACK QUERY HANDLER (INLINE BUTTONS) ────────────────────────────────

async function processCallbackQuery(cq) {
    const chatId = cq.message.chat.id
    const data = cq.data

    await answerCallbackQuery(cq.id, 'Memproses...')

    if (data === 'cmd_status') return COMMANDS['/status'](chatId)
    if (data === 'cmd_active') return COMMANDS['/active'](chatId)
    if (data === 'cmd_bandwidth') return COMMANDS['/bandwidth'](chatId)
    if (data === 'cmd_backup') return COMMANDS['/backup'](chatId)
    if (data === 'cmd_health') return COMMANDS['/health'](chatId)

    if (data === 'cmd_prompt_search') {
        userState[chatId] = 'awaiting_voucher_search'
        return sendMessage(chatId, `🔍 <b>Ketik Kode Voucher atau Nama User yang ingin dicari:</b>\n<i>(Contoh: 1234 atau user01)</i>`, {
            force_reply: true
        })
    }

    if (data.startsWith('vc_detail_')) {
        const username = data.replace('vc_detail_', '')
        return handleVoucherSearch(chatId, username)
    }

    if (data.startsWith('vc_kick_')) {
        const username = data.replace('vc_kick_', '')
        try {
            const active = await mikrotikQuery('/ip/hotspot/active/print')
            const target = active.find(u => u.user === username)
            if (target) {
                await mikrotikQuery('/ip/hotspot/active/remove', [`=numbers=${target['.id']}`])
                await sendMessage(chatId, `✅ User <b>${username}</b> berhasil di-kick!`)
            } else {
                await sendMessage(chatId, `User <b>${username}</b> sudah tidak online.`)
            }
        } catch (e) {
            await sendMessage(chatId, `Gagal kick: ${e.message}`)
        }
        return handleVoucherSearch(chatId, username)
    }

    if (data.startsWith('vc_toggle_')) {
        const parts = data.split('_')
        const username = parts[2]
        const action = parts[3]
        try {
            const cmd = action === 'enable' ? '/ip/hotspot/user/enable' : '/ip/hotspot/user/disable'
            await mikrotikQuery(cmd, [`=numbers=${username}`])
            await sendMessage(chatId, `✅ Status voucher <b>${username}</b> diubah ke: <b>${action.toUpperCase()}</b>`)
        } catch (e) {
            await sendMessage(chatId, `Gagal update voucher: ${e.message}`)
        }
        return handleVoucherSearch(chatId, username)
    }

    if (data.startsWith('vc_del_')) {
        const username = data.replace('vc_del_', '')
        try {
            await mikrotikQuery('/ip/hotspot/user/remove', [`=numbers=${username}`])
            await sendMessage(chatId, `✅ Voucher <b>${username}</b> berhasil dihapus permanen dari MikroTik!`, MAIN_KEYBOARD)
        } catch (e) {
            await sendMessage(chatId, `Gagal hapus: ${e.message}`, MAIN_KEYBOARD)
        }
    }

    if (data === 'send_last_zip') {
        const p = 'C:\\Backups\\StarlinkManager\\latest_backup.zip'
        if (fs.existsSync(p)) {
            await sendMessage(chatId, 'Mengirim file ZIP backup server...')
            await sendDocument(chatId, p, 'Backup Lengkap Server Starlink Manager')
        } else {
            await sendMessage(chatId, 'File latest_backup.zip tidak ditemukan.')
        }
    }

    if (data === 'send_last_backup') {
        const mtDir = 'C:\\Backups\\MikroTik'
        const files = fs.existsSync(mtDir) ? fs.readdirSync(mtDir).filter(f => f.endsWith('.backup')).map(f => path.join(mtDir, f)).sort((a,b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs) : []
        if (files.length > 0) {
            await sendMessage(chatId, 'Mengirim file .backup MikroTik Winbox...')
            await sendDocument(chatId, files[0], 'MikroTik Winbox Backup File')
        } else {
            await sendMessage(chatId, 'File .backup MikroTik tidak ditemukan.')
        }
    }

    if (data === 'send_last_rsc') {
        const mtDir = 'C:\\Backups\\MikroTik'
        const files = fs.existsSync(mtDir) ? fs.readdirSync(mtDir).filter(f => f.endsWith('.rsc')).map(f => path.join(mtDir, f)).sort((a,b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs) : []
        if (files.length > 0) {
            await sendMessage(chatId, 'Mengirim script .rsc MikroTik...')
            await sendDocument(chatId, files[0], 'MikroTik Config Export Script')
        } else {
            await sendMessage(chatId, 'File .rsc MikroTik tidak ditemukan.')
        }
    }

    if (data === 'cmd_buat_voucher' || data === 'bv_start') {
        userState[chatId] = { action: 'create_voucher', step: 'name' }
        return sendMessage(chatId, `👤 <b>Langkah 1/3:</b> Masukkan <b>Nama Pelanggan</b>:\n<i>(Contoh: Budi Santoso atau Safii)</i>\n\n<i>Ketik /batal untuk membatalkan.</i>`, {
            force_reply: true
        })
    }

    if (data.startsWith('view_cust_')) {
        const custId = data.replace('view_cust_', '')
        const cust = await getCustomerById(custId)
        if (!cust) return sendMessage(chatId, '❌ Data pelanggan tidak ditemukan.', MAIN_KEYBOARD)
        return renderCustomerDetailCard(chatId, cust)
    }

    if (data.startsWith('bv_cust_')) {
        const custId = data.replace('bv_cust_', '')
        const cust = await getCustomerById(custId)
        if (!cust) return sendMessage(chatId, '❌ Data pelanggan tidak ditemukan.', MAIN_KEYBOARD)

        userState[chatId] = {
            action: 'create_voucher',
            name: cust.name,
            whatsapp: cust.whatsapp_number || '-',
            customerId: cust.id,
            step: 'package'
        }

        const hasWa = cust.whatsapp_number && cust.whatsapp_number !== '-' && cust.whatsapp_number.replace(/\D/g, '').length >= 5
        if (hasWa) {
            return sendPackageSelectionPrompt(chatId, {
                title: `👤 <b>Buat Voucher untuk: ${cust.name}</b>`,
                subtitle: `📱 WhatsApp: <code>${cust.whatsapp_number}</code> <i>(Data tersimpan otomatis dipakai)</i>\n\n📦 <b>Silakan Pilih Paket Internet:</b>`,
                showChangeWa: true,
                customerId: cust.id
            })
        } else {
            userState[chatId].step = 'wa'
            return sendMessage(chatId, `👤 <b>Pelanggan: ${cust.name}</b>\n⚠️ Pelanggan ini belum memiliki nomor WhatsApp tersimpan.\n\n📱 <b>Langkah 2/3:</b> Masukkan <b>Nomor WhatsApp</b> pelanggan:\n<i>(Contoh: 081234567890 atau ketik <code>-</code> jika tanpa WA)</i>\n\n<i>Ketik /batal untuk membatalkan.</i>`, {
                force_reply: true
            })
        }
    }

    if (data.startsWith('bv_prefill_')) {
        const rawName = decodeURIComponent(data.replace('bv_prefill_', '')).trim()
        const existingCust = await findCustomerByName(rawName)
        if (existingCust && existingCust.whatsapp_number && existingCust.whatsapp_number !== '-' && existingCust.whatsapp_number.replace(/\D/g, '').length >= 5) {
            userState[chatId] = {
                action: 'create_voucher',
                name: existingCust.name,
                whatsapp: existingCust.whatsapp_number,
                customerId: existingCust.id,
                step: 'package'
            }
            return sendPackageSelectionPrompt(chatId, {
                title: `✅ <b>Pelanggan Terdaftar Ditemukan!</b>`,
                subtitle: `👤 Nama: <b>${existingCust.name}</b>\n📱 WhatsApp: <code>${existingCust.whatsapp_number}</code> <i>(Otomatis dipakai, tidak perlu isi ulang nomor WA)</i>\n\n📦 <b>Silakan Pilih Paket Internet:</b>`,
                showChangeWa: true,
                customerId: existingCust.id
            })
        }

        userState[chatId] = {
            action: 'create_voucher',
            name: rawName,
            step: 'wa'
        }
        return sendMessage(chatId, `🎫 <b>Membuat Voucher untuk "${rawName}"</b>\n\n📱 <b>Langkah 2/3:</b> Masukkan <b>Nomor WhatsApp</b> pelanggan:\n<i>(Contoh: 081234567890 atau ketik <code>-</code> jika tanpa WA)</i>\n\n<i>Ketik /batal untuk membatalkan.</i>`, {
            force_reply: true
        })
    }

    if (data.startsWith('bv_edit_wa_')) {
        if (!userState[chatId]) userState[chatId] = { action: 'create_voucher' }
        userState[chatId].step = 'wa'
        const custName = userState[chatId].name || 'Pelanggan'
        return sendMessage(chatId, `📱 <b>Ganti Nomor WhatsApp untuk ${custName}:</b>\nMasukkan nomor WhatsApp baru:\n<i>(Contoh: 081234567890 atau ketik <code>-</code> jika tanpa WA)</i>\n\n<i>Ketik /batal untuk membatalkan.</i>`, {
            force_reply: true
        })
    }

    if (data === 'bv_list_packages') {
        const pkgs = await getAvailablePackages()
        let text = `📋 <b>Daftar Paket & Tarif Internet</b>\n\n`
        pkgs.forEach(p => {
            text += `• <b>${p.name}</b>: Rp ${(p.price || 0).toLocaleString('id-ID')} (${p.duration_days || 1} hari)\n`
        })
        text += `\n<i>Untuk membuat voucher langsung, ketik:</i>\n<code>/buat &lt;Nama&gt; &lt;No_WA&gt; &lt;Paket&gt;</code>`
        return sendMessage(chatId, text, {
            inline_keyboard: [
                [{ text: '✨ Mulai Buat Voucher', callback_data: 'bv_start' }],
                [{ text: '🔙 Menu Utama', callback_data: 'bv_cancel' }]
            ]
        })
    }

    if (data.startsWith('bv_pkg_')) {
        const pkgId = data.replace('bv_pkg_', '')
        const pkgs = await getAvailablePackages()
        const pkg = pkgs.find(p => p.id === pkgId)
        if (!pkg) {
            return sendMessage(chatId, '❌ Paket tidak ditemukan.', MAIN_KEYBOARD)
        }

        if (!userState[chatId]) userState[chatId] = { action: 'create_voucher' }
        userState[chatId].packageId = pkg.id
        userState[chatId].packageName = pkg.name
        userState[chatId].packagePrice = pkg.price

        const custName = userState[chatId].name || 'Pelanggan'
        const hargaStr = (pkg.price || 0).toLocaleString('id-ID')

        const payKeyboard = {
            inline_keyboard: [
                [{ text: '🟢 Lunas (Tunai)', callback_data: 'bv_pay_lunas' }],
                [{ text: '🔴 Belum Lunas (Hutang / Tagihan)', callback_data: 'bv_pay_hutang' }],
                [{ text: '❌ Batal', callback_data: 'bv_cancel' }]
            ]
        }

        return sendMessage(chatId, `💳 <b>Pilih Status Pembayaran:</b>\n\n👤 Pelanggan: <b>${custName}</b>\n📦 Paket: <b>${pkg.name}</b>\n💰 Total: <b>Rp ${hargaStr}</b>\n\nPilih status pembayaran voucher ini:`, payKeyboard)
    }

    if (data === 'bv_pay_lunas' || data === 'bv_pay_hutang') {
        const paymentStatus = data === 'bv_pay_lunas' ? 'Lunas' : 'Belum Lunas'
        const state = userState[chatId] || {}
        delete userState[chatId]

        if (!state.name || !state.packageId) {
            return sendMessage(chatId, '⚠️ Sesi pembuatan voucher telah berakhir. Silakan klik /buat lagi.', MAIN_KEYBOARD)
        }

        await sendMessage(chatId, '⏳ Sedang memproses pembuatan voucher di MikroTik & Database...', null)
        return executeCreateCustomerVoucher(chatId, {
            name: state.name,
            whatsapp: state.whatsapp || '-',
            customerId: state.customerId || null,
            packageId: state.packageId,
            paymentStatus
        })
    }

    if (data === 'bv_cancel') {
        delete userState[chatId]
        return sendMessage(chatId, '❌ Pembuatan voucher dibatalkan.', MAIN_KEYBOARD)
    }
}

// ─── MESSAGE PROCESSOR ─────────────────────────────────────────────────────

async function processMessage(msg) {
    const chatId = msg.chat.id
    const text = (msg.text || '').trim()

    if (!isAuthorized(chatId)) {
        return sendMessage(chatId, 'Akses Ditolak. Bot ini hanya dapat diakses oleh Admin.', null)
    }

    const textLower = text.toLowerCase()

    // Batal / Cancel active interactive session
    if (textLower === '/batal' || textLower === 'batal' || textLower === '/cancel' || textLower === 'cancel') {
        if (userState[chatId]) {
            delete userState[chatId]
            return sendMessage(chatId, '❌ Sesi interaktif dibatalkan.', MAIN_KEYBOARD)
        }
    }

    // 1. Cek apakah ini tombol Menu Keyboard Utama atau Perintah Garis Miring (/)
    const isMenuButton = 
        textLower.includes('backup sekarang') ||
        textLower.includes('last backup') ||
        textLower.includes('cari voucher') ||
        textLower.includes('buat voucher') ||
        textLower.includes('bikin voucher') ||
        textLower.includes('status router') ||
        textLower === '📊 status' ||
        textLower.includes('user aktif') ||
        textLower.includes('semua user') ||
        textLower.includes('bandwidth') ||
        textLower.includes('health check') ||
        textLower.includes('laporan') ||
        textLower.includes('log router') ||
        textLower.includes('log mikrotik') ||
        textLower.includes('bantuan');

    // Jika user menekan tombol menu utama atau perintah slash (/), batalkan sesi interaktif sebelumnya
    if ((isMenuButton || text.startsWith('/')) && userState[chatId]) {
        delete userState[chatId]
    }

    // Check if user is in an active state
    if (userState[chatId] === 'awaiting_voucher_search' && !text.startsWith('/')) {
        delete userState[chatId]
        return handleVoucherSearch(chatId, text)
    }

    if (userState[chatId] && typeof userState[chatId] === 'object' && userState[chatId].action === 'create_voucher' && !text.startsWith('/')) {
        return handleCreateVoucherWizardStep(chatId, text)
    }

    // Map Keyboard button text to commands
    let commandToRun = text
    let args = []

    if (textLower.includes('cari voucher') || textLower === '🔍 cari voucher') {
        userState[chatId] = 'awaiting_voucher_search'
        return sendMessage(chatId, `🔍 <b>Ketik Kode Voucher atau Nama User yang ingin dicari:</b>\n<i>(Contoh: 1234 atau user01)</i>`, {
            force_reply: true
        })
    }
    else if (textLower.includes('buat voucher') || textLower === '🎫 buat voucher' || textLower.includes('bikin voucher')) commandToRun = '/buat'
    else if (textLower.includes('status router') || textLower === '📊 status router' || textLower === '📊 status') commandToRun = '/status'
    else if (textLower.includes('user aktif') || textLower === '⚡ user aktif') commandToRun = '/active'
    else if (textLower.includes('semua user') || textLower === '👥 semua user') commandToRun = '/users'
    else if (textLower.includes('bandwidth') || textLower === '📈 bandwidth') commandToRun = '/bandwidth'
    else if (textLower.includes('backup sekarang') || textLower === '💾 backup sekarang') commandToRun = '/backup'
    else if (textLower.includes('last backup') || textLower === '📦 last backup') commandToRun = '/lastbackup'
    else if (textLower.includes('health check') || textLower === '🏥 health check') commandToRun = '/health'
    else if (textLower.includes('laporan') || textLower === '📋 laporan') commandToRun = '/report'
    else if (textLower.includes('log router') || textLower === '📜 log router' || textLower.includes('log mikrotik')) commandToRun = '/log'
    else if (textLower.includes('bantuan') || textLower === '❓ bantuan') commandToRun = '/help'
    else if (text.startsWith('/')) {
        const parts = text.split(/\s+/)
        commandToRun = parts[0].toLowerCase().split('@')[0]
        args = parts.slice(1)
    }

    const handler = COMMANDS[commandToRun]
    if (handler) {
        await handler(chatId, args)
    } else {
        await sendMessage(chatId, `Perintah tidak dikenali: <b>${text}</b>\nGunakan tombol menu di bawah atau ketik /help.`, MAIN_KEYBOARD)
    }
}

async function pollLoop() {
    while (true) {
        try {
            const updates = await getUpdates()
            for (const update of updates) {
                lastUpdateId = update.update_id
                if (update.message) {
                    if (update.message.text) {
                        console.log(`[MSG] from ${update.message.chat.id}: "${update.message.text}"`)
                    }
                    await processMessage(update.message)
                }
                if (update.callback_query) {
                    if (update.callback_query.data) {
                        console.log(`[CALLBACK] from ${update.callback_query.message?.chat?.id}: "${update.callback_query.data}"`)
                    }
                    await processCallbackQuery(update.callback_query)
                }
            }
        } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 1500))
    }
}

// ─── SCHEDULER ──────────────────────────────────────────────────────────────

let lastReportDate = ''
let lastBackupDate = ''

function startSchedulers() {
    setInterval(() => checkHealth(), 5 * 60 * 1000)
    setInterval(() => checkSecurityAlerts(), 2 * 60 * 1000)
    setInterval(() => {
        const now = new Date()
        // Waktu Indonesia Barat (WIB = UTC+7)
        const wibTime = new Date(now.getTime() + (7 * 60 * 60 * 1000))
        const wibHours = wibTime.getUTCHours()
        const wibMinutes = wibTime.getUTCMinutes()
        const dateKey = `${wibTime.getUTCFullYear()}-${String(wibTime.getUTCMonth() + 1).padStart(2, '0')}-${String(wibTime.getUTCDate()).padStart(2, '0')}`

        // 1. Backup Otomatis Harian (Setiap Hari jam 02:00 WIB)
        if (wibHours === 2 && wibMinutes === 0 && lastBackupDate !== dateKey) {
            lastBackupDate = dateKey
            console.log(`[SCHEDULER] Menjalankan Backup Harian Otomatis (${dateKey} 02:00 WIB)...`)
            executeBackup(CONFIG.CHAT_ID, true)
        }

        // 2. Laporan Harian Otomatis (Setiap Hari jam 07:00 WIB)
        if (wibHours === 7 && wibMinutes === 0 && lastReportDate !== dateKey) {
            lastReportDate = dateKey
            console.log(`[SCHEDULER] Mengirim Laporan Harian Otomatis (${dateKey} 07:00 WIB)...`)
            sendDailyReport()
        }
    }, 30 * 1000)
}

// ─── STARTUP ────────────────────────────────────────────────────────────────

async function main() {
    console.log('=================================================')
    console.log(' Starlink Manager Telegram Bot (Device Info Active)')
    console.log('=================================================')
    console.log(`Bot Token: ...${CONFIG.BOT_TOKEN.slice(-8)}`)
    console.log(`Chat ID: ${CONFIG.CHAT_ID}`)
    console.log(`MikroTik: ${CONFIG.MT_HOST}:${CONFIG.MT_PORT}`)
    console.log('')

    try {
        const logs = await mikrotikQuery('/log/print')
        lastLogCount = logs.length
    } catch (e) {}

    startSchedulers()
    console.log('Schedulers started (health: 5min, security: 2min, auto-backup: daily 02:00 WIB, report: daily 07:00 WIB)')
    console.log('Telegram polling started...\n')
    await pollLoop()
}

main().catch(console.error)
