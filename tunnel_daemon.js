const { Client } = require('ssh2');
const net = require('net');
const fs = require('fs');
const path = require('path');

// Load .env.local
function loadEnv() {
  const envPath = path.join(__dirname, '.env.local');
  const cfg = {};
  if (fs.existsSync(envPath)) {
    fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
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
    readyTimeout: 15000
  };
}

const config = loadEnv();

// Port mappings: { remotePort: localPort }
const ports = [
  { remote: 3000, local: 3000, name: 'Web Next.js' },
  { remote: 3389, local: 3389, name: 'Windows RDP' }
];

function startTunnel() {
  console.log(`[${new Date().toISOString()}] Connecting SSH Tunnel to VPS (${config.host})...`);
  const conn = new Client();

  conn.on('ready', () => {
    console.log(`[${new Date().toISOString()}] SSH Tunnel Connected successfully.`);

    ports.forEach(({ remote, local, name }) => {
      conn.forwardIn('0.0.0.0', remote, (err, boundPort) => {
        if (err) {
          console.error(`[${new Date().toISOString()}] ForwardIn error for ${name} (port ${remote}):`, err.message);
        } else {
          console.log(`[${new Date().toISOString()}] ${name} forwarding active: VPS port ${remote} -> PC 127.0.0.1:${local}`);
        }
      });
    });
  });

  conn.on('tcp connection', (info, accept, reject) => {
    const channel = accept();
    const target = ports.find(p => p.remote === info.destPort) || { local: info.destPort };
    const local = net.connect({ host: '127.0.0.1', port: target.local });

    local.on('error', () => {
      channel.destroy();
    });

    channel.on('error', () => {
      local.destroy();
    });

    channel.pipe(local).pipe(channel);
  });

  conn.on('error', (err) => {
    console.error(`[${new Date().toISOString()}] SSH Connection Error:`, err.message);
  });

  conn.on('close', () => {
    console.log(`[${new Date().toISOString()}] SSH Tunnel Closed. Reconnecting in 5 seconds...`);
    setTimeout(startTunnel, 5000);
  });

  try {
    conn.connect(config);
  } catch (err) {
    console.error(`[${new Date().toISOString()}] Connect exception:`, err.message);
    setTimeout(startTunnel, 5000);
  }
}

startTunnel();
