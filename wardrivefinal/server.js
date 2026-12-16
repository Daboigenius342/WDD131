
// I used some help from AI to generate this server and get an IDEA of how making my own servers worked into the webbrowser. HOpefully it makes the code function enought to where you can see it!
const http = require('http')
const fs = require('fs')
const path = require('path')
const Database = require('better-sqlite3')
const { WebSocketServer } = require('ws')
const { SerialPort } = require('serialport')
const { ReadlineParser } = require('@serialport/parser-readline')

const PORT = Number(process.env.PORT || 3000)
const HOME = { lat: Number(process.env.HOME_LAT || 43.826), lon: Number(process.env.HOME_LON || -111.7897) }
const ENC = ['OPEN', 'WEP', 'WPA', 'WPA2', 'WPA3', 'OTHER']

const db = new Database(path.join(__dirname, 'wardrive.sqlite'))
db.pragma('journal_mode = WAL')
db.exec(`
CREATE TABLE IF NOT EXISTS networks (bssid TEXT PRIMARY KEY, ssid TEXT, enc TEXT, ch INTEGER, rssi INTEGER,
  lat REAL, lon REAL, first_seen INTEGER, last_seen INTEGER);
CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, count INTEGER, last_seen INTEGER, online INTEGER)`)

const isKnown = db.prepare('SELECT 1 FROM networks WHERE bssid = ?')
const saveNet = db.prepare(`INSERT INTO networks VALUES (@bssid, @ssid, @enc, @ch, @rssi, @lat, @lon, @ts, @ts)
ON CONFLICT(bssid) DO UPDATE SET ssid = excluded.ssid, enc = excluded.enc, ch = excluded.ch, last_seen = excluded.last_seen,
  lat = IIF(excluded.rssi > rssi, excluded.lat, lat), lon = IIF(excluded.rssi > rssi, excluded.lon, lon),
  rssi = MAX(excluded.rssi, rssi)`)
const saveDevice = db.prepare(`INSERT INTO devices (id, count, last_seen, online) VALUES (@id, @count, @ts, 1)
ON CONFLICT(id) DO UPDATE SET count = COALESCE(excluded.count, count), last_seen = excluded.last_seen, online = 1`)
const recent = () => Date.now() - 60000

let loc = null

function handleLine(line) {
  if (!line.startsWith('WD ') || line.length > 2048) return
  let m
  try { m = JSON.parse(line.slice(3)) } catch { return }
  if (typeof m?.dev !== 'string' || !/^[\w-]{1,32}$/.test(m.dev)) return
  const ts = Date.now()
  if (m.t === 'status') {
    saveDevice.run({ id: m.dev, count: Number.isInteger(m.count) ? m.count : null, ts })
    return broadcast({ type: 'device' })
  }
  const bssid = String(m.bssid).toUpperCase()
  if (m.t !== 'net' || !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(bssid)) return
  if (!Number.isInteger(m.rssi) || m.rssi < -127 || m.rssi > 0) return
  const here = loc && ts - loc.ts < 120000 ? loc : HOME
  const n = {
    bssid,
    ssid: String(m.ssid ?? '').slice(0, 64),
    enc: ENC.includes(m.enc) ? m.enc : 'OTHER',
    ch: Number.isInteger(m.ch) ? m.ch : null,
    rssi: m.rssi,
    lat: here.lat,
    lon: here.lon,
    ts,
  }
  const isNew = !isKnown.get(bssid)
  saveNet.run(n)
  saveDevice.run({ id: m.dev, count: null, ts })
  broadcast({ type: 'net', isNew, ...n })
}

let waiting = false
function reconnect() {
  if (waiting) return
  waiting = true
  db.prepare('UPDATE devices SET online = 0').run()
  broadcast({ type: 'device' })
  setTimeout(() => { waiting = false; openSerial() }, 3000)
}

async function openSerial() {
  try {
    const found = process.env.SERIAL_PORT || (await SerialPort.list())
      .find(p => p.vendorId?.toLowerCase() === '303a' || /usbmodem|usbserial|ttyACM|ttyUSB/.test(p.path))?.path
    if (!found) throw new Error('ESP32 not found, plug it in')
    const port = new SerialPort({ path: found, baudRate: 115200 })
    port.pipe(new ReadlineParser()).on('data', l => handleLine(l.trim()))
    port.on('open', () => console.log('serial:', found))
    port.on('close', reconnect)
    port.on('error', e => { console.error('serial:', e.message); reconnect() })
  } catch (e) {
    console.error('serial:', e.message)
    reconnect()
  }
}

function filter(q) {
  const where = []
  const params = {}
  const s = (q.get('q') || '').trim().slice(0, 64)
  if (s) {
    where.push(`(ssid LIKE @s ESCAPE '\\' OR bssid LIKE @s ESCAPE '\\')`)
    params.s = `%${s.replace(/[\\%_]/g, '\\$&')}%`
  }
  if (ENC.includes(q.get('enc'))) {
    where.push('enc = @enc')
    params.enc = q.get('enc')
  }
  const since = { '1h': 36e5, '24h': 864e5, '7d': 6048e5 }[q.get('since')]
  if (since) {
    where.push('last_seen >= @since')
    params.since = Date.now() - since
  }
  return [where.length ? 'WHERE ' + where.join(' AND ') : '', params]
}

function csv(q) {
  const [where, params] = filter(q)
  const cols = ['ssid', 'bssid', 'enc', 'ch', 'rssi', 'lat', 'lon', 'first_seen', 'last_seen']
  const cell = (v, c) => {
    let s = c.endsWith('_seen') ? new Date(v).toISOString() : String(v ?? '')
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const rows = db.prepare(`SELECT ${cols} FROM networks ${where} ORDER BY last_seen DESC`).all(params)
  return [cols, ...rows.map(r => cols.map(c => cell(r[c], c)))].join('\n')
}

const api = {
  '/api/stats': () => db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(enc = 'OPEN'), 0) open,
    COALESCE(SUM(enc IN ('WPA2', 'WPA3')), 0) wpa,
    (SELECT COUNT(*) FROM devices WHERE online AND last_seen > ?) devices FROM networks`).get(recent()),
  '/api/networks': q => {
    const [where, params] = filter(q)
    const total = db.prepare(`SELECT COUNT(*) n FROM networks ${where}`).get(params).n
    const pages = Math.max(1, Math.ceil(total / 50))
    const page = Math.min(Math.max(Number(q.get('page')) || 1, 1), pages)
    const rows = db.prepare(`SELECT * FROM networks ${where} ORDER BY last_seen DESC LIMIT 50 OFFSET ${(page - 1) * 50}`).all(params)
    return { rows, page, pages, total }
  },
  '/api/map': q => {
    const [where, params] = filter(q)
    return db.prepare(`SELECT * FROM networks ${where} ORDER BY last_seen DESC LIMIT 5000`).all(params)
  },
  '/api/devices': () => db.prepare(`SELECT id, count, last_seen, online AND last_seen > ? AS online
    FROM devices ORDER BY id`).all(recent()),
  '/api/location': () => ({ home: HOME, loc }),
}

const STATIC = {
  '/vendor/leaflet/': 'node_modules/leaflet/dist',
  '/vendor/markercluster/': 'node_modules/leaflet.markercluster/dist',
  '/': 'public',
}
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' }
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': `default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; ` +
    `connect-src 'self' ws://localhost:${PORT} ws://127.0.0.1:${PORT}; frame-ancestors 'none'; base-uri 'none'`,
}

function send(res, code, type, body, extra) {
  res.writeHead(code, { 'Content-Type': type, ...HEADERS, ...extra })
  res.end(body)
}

function serveStatic(res, pathname) {
  const prefix = Object.keys(STATIC).find(k => pathname.startsWith(k))
  const root = path.join(__dirname, STATIC[prefix])
  let file = ''
  try { file = path.resolve(root, decodeURIComponent(pathname.slice(prefix.length)) || 'index.html') } catch {}
  if (!file.startsWith(root + path.sep)) return send(res, 403, 'text/plain', 'Forbidden')
  fs.readFile(file, (err, data) => err
    ? send(res, 404, 'text/plain', 'Not found')
    : send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', data))
}

function postLocation(req, res) {
  if (!/^application\/json/i.test(req.headers['content-type'])) return send(res, 415, 'text/plain', 'JSON only')
  let body = ''
  req.on('data', c => {
    body += c
    if (body.length > 1024) req.destroy()
  })
  req.on('end', () => {
    let p
    try { p = JSON.parse(body) } catch {}
    if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) {
      return send(res, 400, 'text/plain', 'Bad coordinates')
    }
    loc = { lat: p.lat, lon: p.lon, ts: Date.now() }
    send(res, 200, 'application/json', '{"ok":true}')
  })
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (req.method === 'POST' && url.pathname === '/api/location') return postLocation(req, res)
  if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed')
  try {
    if (url.pathname === '/api/export.csv') {
      return send(res, 200, 'text/csv', csv(url.searchParams), { 'Content-Disposition': 'attachment; filename="wardrive.csv"' })
    }
    if (api[url.pathname]) return send(res, 200, 'application/json', JSON.stringify(api[url.pathname](url.searchParams)))
    if (url.pathname.startsWith('/api/')) return send(res, 404, 'text/plain', 'Not found')
    serveStatic(res, url.pathname)
  } catch (e) {
    console.error(e)
    send(res, 500, 'text/plain', 'Server error')
  }
})

const wss = new WebSocketServer({ server, path: '/live' })
const broadcast = msg => wss.clients.forEach(c => c.readyState === 1 && c.send(JSON.stringify(msg)))

server.listen(PORT, '127.0.0.1', () => console.log(`dashboard: http://localhost:${PORT}`))
openSerial()
