const $ = s => document.querySelector(s)
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const COLORS = { OPEN: '#fff', WEP: '#c9c9c9', WPA: '#8f8f8f', WPA2: '#4a4a4a', WPA3: '#111', OTHER: '#e0b000' }
const enc = e => COLORS[e] ? e : 'OTHER'
const name = s => s ? esc(s) : '<span class="muted">(hidden)</span>'
const badge = e => `<span class="badge ${enc(e)}">${esc(e)}</span>`
const get = url => fetch(url).then(r => r.json())
const query = () => new URLSearchParams([...new FormData($('#filters'))].filter(([, v]) => v))

function ago(ts) {
  const s = (Date.now() - ts) / 1000
  if (s < 60) return `${s | 0}s ago`
  if (s < 3600) return `${s / 60 | 0}m ago`
  if (s < 86400) return `${s / 3600 | 0}h ago`
  return new Date(ts).toLocaleDateString()
}

const map = L.map('map').setView([43.826, -111.7897], 15)
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map)
const cluster = L.markerClusterGroup({ showCoverageOnHover: false }).addTo(map)
new ResizeObserver(() => map.invalidateSize()).observe($('#map'))

const marker = n => L.circleMarker([n.lat, n.lon], {
  radius: 7, weight: 2, color: '#1a1a1a', fillColor: COLORS[enc(n.enc)], fillOpacity: 1,
}).bindPopup(`<b>${name(n.ssid)}</b><br><span class="mono">${esc(n.bssid)}</span><br>${esc(n.rssi)} dBm · Ch ${esc(n.ch ?? '?')} · ${esc(n.enc)}`)

async function loadMap(fit) {
  const markers = (await get('/api/map?' + query())).map(marker)
  cluster.clearLayers().addLayers(markers)
  if (fit && !me && markers.length) map.fitBounds(L.featureGroup(markers).getBounds().pad(0.2), { maxZoom: 17, animate: false })
}

async function loadStats() {
  const s = await get('/api/stats')
  for (const k in s) $('#stat' + k[0].toUpperCase() + k.slice(1)).textContent = s[k]
}

let page = 1
async function loadTable() {
  const d = await get(`/api/networks?${query()}&page=${page}`)
  page = d.page
  $('#pageNum').textContent = `${d.page} / ${d.pages}`
  $('#netCount').textContent = `(${d.total})`
  $('#prev').disabled = page <= 1
  $('#next').disabled = page >= d.pages
  $('#rows').innerHTML = d.rows.map(n => `<tr data-lat="${n.lat}" data-lon="${n.lon}">
    <td>${name(n.ssid)}</td><td class="mono">${esc(n.bssid)}</td><td class="mono">${esc(n.rssi)}</td>
    <td>${esc(n.ch ?? '')}</td><td>${badge(n.enc)}</td><td>${ago(n.last_seen)}</td>
    <td class="mono">${n.lat.toFixed(5)}, ${n.lon.toFixed(5)}</td></tr>`).join('')
    || '<tr><td colspan="7" class="muted">No networks match</td></tr>'
}

async function loadDevices() {
  $('#devices').innerHTML = (await get('/api/devices')).map(d => `<div class="device ${d.online ? '' : 'offline'}">
    <b>${esc(d.id)}</b><span class="st"><span class="dot"></span>${d.online ? 'Online' : 'Offline'}</span>
    <span>Last scan ${esc(d.count ?? 0)} APs</span><span class="muted">Seen ${ago(d.last_seen)}</span></div>`).join('')
    || '<p class="muted">No devices yet</p>'
}

function addFeed(n) {
  $('#feed .empty')?.remove()
  $('#feed').insertAdjacentHTML('afterbegin', `<li class="${n.isNew ? 'new' : ''}">
    <span class="t">${new Date(n.ts).toLocaleTimeString()}</span><span class="s">${name(n.ssid)}</span>
    <span class="r">${esc(n.rssi)}</span>${badge(n.enc)}</li>`)
  $('#feed li:nth-child(41)')?.remove()
}

let timer
function refresh() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    loadStats()
    loadDevices()
    if (page === 1) loadTable()
  }, 2000)
}

function setLive(text, on) {
  $('#liveText').textContent = text
  $('#live').classList.toggle('off', !on)
}

function connect() {
  const ws = new WebSocket(`ws://${location.host}/live`)
  ws.onopen = () => setLive('Live', true)
  ws.onclose = () => {
    setLive('Reconnecting', false)
    setTimeout(connect, 3000)
  }
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.type === 'net') {
      addFeed(m)
      if (m.isNew) cluster.addLayer(marker(m))
    }
    refresh()
  }
}

let me, ring, pos
function setGps(text, on) {
  $('#gps').textContent = text
  $('#gps').className = on ? 'gps on' : 'gps off'
}

const sendPos = () => pos && fetch('/api/location', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(pos),
})

function onPos({ coords }) {
  pos = { lat: coords.latitude, lon: coords.longitude, acc: coords.accuracy }
  const ll = [pos.lat, pos.lon]
  if (!me) {
    ring = L.circle(ll, { radius: pos.acc, color: '#1f5fbf', weight: 1, fillOpacity: 0.08 }).addTo(map)
    me = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#1f5fbf', fillOpacity: 1 }).addTo(map)
    map.setView(ll, 17, { animate: false })
    sendPos()
  }
  me.setLatLng(ll)
  ring.setLatLng(ll).setRadius(pos.acc)
  setGps(`Location on ±${Math.round(pos.acc)} m`, true)
}

const onPosError = err => setGps(['', 'Location denied', 'Location unavailable', 'Location timed out'][err.code] || 'Location error', false)

const MeButton = L.Control.extend({
  onAdd() {
    const b = L.DomUtil.create('button', 'meBtn')
    b.textContent = '◎'
    b.title = 'Center on me'
    b.onclick = () => me && map.setView(me.getLatLng(), Math.max(map.getZoom(), 17))
    L.DomEvent.disableClickPropagation(b)
    return b
  },
})
new MeButton({ position: 'topleft' }).addTo(map)

$('#rows').onclick = e => {
  const tr = e.target.closest('tr[data-lat]')
  if (!tr) return
  map.setView([tr.dataset.lat, tr.dataset.lon], 18)
  $('#viewMap').scrollIntoView({ behavior: 'smooth' })
}
$('#prev').onclick = () => { page--; loadTable() }
$('#next').onclick = () => { page++; loadTable() }

$('#filters').onchange = () => { $('#export').href = '/api/export.csv?' + query() }
$('#filters').onsubmit = e => {
  e.preventDefault()
  page = 1
  loadMap(true)
  loadTable()
}

document.querySelectorAll('.tabs button').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-pressed', x === b))
    $('#' + b.dataset.view).scrollIntoView({ behavior: 'smooth' })
  }
})

get('/api/location').then(({ home }) => {
  map.setView([home.lat, home.lon], 16, { animate: false })
  loadMap(true)
  loadStats()
  loadTable()
  loadDevices()
  connect()
  navigator.geolocation?.watchPosition(onPos, onPosError, { enableHighAccuracy: true })
  setInterval(sendPos, 10000)
  setInterval(loadDevices, 15000)
})
