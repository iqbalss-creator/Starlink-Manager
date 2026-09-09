const { Client } = require('ssh2');
const net = require('net');
const fs = require('fs');
const path = require('path');

// Load .env.local
function loadEnv() {
  const envLocal = path.join(__dirname, '.env.local');
  const envExample = path.join(__dirname, '.env.example');
  const targetFile = fs.existsSync(envLocal) ? envLocal : (fs.existsSync(envExample) ? envExample : null);
  const cfg = {};
  if (targetFile) {
    fs.readFileSync(targetFile, 'utf8').split('\n').forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const m = trimmed.match(/^([A-Za-z0-9_]+)=["']?(.+?)["']?\s*$/);
      if (m) cfg[m[1]] = m[2];
    });
  }
  return {
    host: process.env.VPS_HOST || cfg.VPS_HOST || '103.181.143.132',
    port: parseInt(process.env.VPS_PORT || cfg.VPS_PORT || '22'),
    username: process.env.VPS_USER || cfg.VPS_USER || 'Iqbal',
    password: process.env.VPS_PASS || cfg.VPS_PASS || '',
    keepaliveInterval: 10000,
    keepaliveCountMax: 3,
    readyTimeout: 20000
  };
}

const config = loadEnv();

// Port mappings: { remote, local, bindAddr, name }
const ports = [
  { remote: 3000, local: 3000, bindAddr: '127.0.0.1', name: 'Web Next.js' },
  { remote: 3389, local: 3389, bindAddr: '0.0.0.0', name: 'Windows RDP' }
];

let reconnectTimer = null;
let currentConn = null;

function scheduleReconnect(delayMs = 5000) {
  if (reconnectTimer) return;
  console.log(`[${new Date().toISOString()}] Scheduling SSH Tunnel reconnect in ${delayMs / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startTunnel();
  }, delayMs);
}

function startTunnel() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (currentConn) {
    try { currentConn.end(); } catch (_) {}
    currentConn = null;
  }

  console.log(`[${new Date().toISOString()}] Connecting SSH Tunnel to VPS (${config.host}:${config.port})...`);
  const conn = new Client();
  currentConn = conn;
  let isConnected = false;

  function bindPort(p, retryCount = 0) {
    if (!isConnected || currentConn !== conn) return;
    try {
      conn.forwardIn(p.bindAddr, p.remote, (err) => {
        if (err) {
          console.error(`[${new Date().toISOString()}] ForwardIn error for ${p.name} (port ${p.remote}):`, err.message);
          if (retryCount < 5) {
            setTimeout(() => bindPort(p, retryCount + 1), 3000);
          } else {
            console.error(`[${new Date().toISOString()}] Max retries reached for ${p.name}. Restarting SSH session...`);
            try { conn.end(); } catch (_) {}
          }
        } else {
          console.log(`[${new Date().toISOString()}] ${p.name} forwarding active: VPS ${p.bindAddr}:${p.remote} -> PC 127.0.0.1:${p.local}`);
        }
      });
    } catch (e) {
      console.error(`[${new Date().toISOString()}] forwardIn exception:`, e.message);
    }
  }

  conn.on('ready', () => {
    isConnected = true;
    console.log(`[${new Date().toISOString()}] SSH Tunnel Connected successfully.`);
    ports.forEach(p => bindPort(p, 0));
  });

  conn.on('tcp connection', (info, accept, reject) => {
    const channel = accept();
    const target = ports.find(p => p.remote === info.destPort) || { local: info.destPort };
    const local = net.connect({ host: '127.0.0.1', port: target.local });

    local.on('error', (err) => {
      channel.destroy();
    });

    channel.on('error', (err) => {
      local.destroy();
    });

    channel.pipe(local).pipe(channel);
  });

  conn.on('error', (err) => {
    console.error(`[${new Date().toISOString()}] SSH Connection Error:`, err.message);
  });

  conn.on('close', () => {
    isConnected = false;
    if (currentConn === conn) currentConn = null;
    console.log(`[${new Date().toISOString()}] SSH Tunnel Closed.`);
    scheduleReconnect(5000);
  });

  try {
    conn.connect(config);
  } catch (err) {
    isConnected = false;
    if (currentConn === conn) currentConn = null;
    console.error(`[${new Date().toISOString()}] Connect exception:`, err.message);
    scheduleReconnect(5000);
  }
}

process.on('uncaughtException', (err) => {
  console.error(`[${new Date().toISOString()}] Uncaught Exception:`, err.message);
});

startTunnel();
