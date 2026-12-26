const http = require('node:http')
const dns = require('node:dns/promises')
const fs = require('node:fs')
const path = require('node:path')
const mineflayer = require('mineflayer')

const config = {
  host: process.env.MC_HOST || 'Dimonixminecraft.aternos.me',
  port: Number(process.env.MC_PORT || 22774),
  username: process.env.MC_USERNAME || 'Chatly_Guardian',
  version: process.env.MC_VERSION || '1.21.11',
  aiUrl: (process.env.CHATLY_AI_URL || 'https://chatly-cloud-api-xvqu.onrender.com/v1/chat/completions').replace(/\/$/, ''),
  aiModel: process.env.CHATLY_AI_MODEL || 'cht-1',
  adminName: process.env.GUARDIAN_ADMIN || 'Dimonix'
}

let bot = null
let state = 'starting'
let lastError = null
let reconnectTimer = null
let reconnectAttempts = 0
const MAX_RECONNECT_ATTEMPTS = 3
let busy = false
const observedPlayers = new Map()
const afkPlayers = new Map()
const AFK_TIMEOUT_MS = 5 * 60 * 1000
const alertCooldowns = new Map()
let monitorTimer = null
let adminTrailTimer = null
let idleTimer = null
let noPlayersSince = null
let idleShutdown = false
let manualShutdown = false
let shutdownTimer = null
const ROOM_FILE = process.env.GUARDIAN_ROOM_FILE || '/data/player-review-room.json'
const TRUST_FILE = process.env.GUARDIAN_TRUST_FILE || '/data/guardian-trusted-players.json'
const RETURN_FILE = process.env.GUARDIAN_RETURN_FILE || '/data/guardian-return-positions.json'
let returnPositions = {}
try {
  if (fs.existsSync(RETURN_FILE)) returnPositions = JSON.parse(fs.readFileSync(RETURN_FILE, 'utf8')) || {}
} catch (error) { console.error('[Guardian] return positions restore failed:', error.message) }
function saveReturnPositions () {
  try {
    fs.mkdirSync(path.dirname(RETURN_FILE), { recursive: true })
    fs.writeFileSync(RETURN_FILE + '.tmp', JSON.stringify(returnPositions, null, 2), 'utf8')
    fs.renameSync(RETURN_FILE + '.tmp', RETURN_FILE)
  } catch (error) { console.error('[Guardian] return positions save failed:', error.message) }
}
let trustedPlayers = new Set([config.adminName.toLowerCase()])
try {
  if (fs.existsSync(TRUST_FILE)) {
    const saved = JSON.parse(fs.readFileSync(TRUST_FILE, 'utf8'))
    if (Array.isArray(saved)) for (const name of saved) if (typeof name === 'string') trustedPlayers.add(name.toLowerCase())
  }
} catch (error) { console.error('[Guardian] trusted players restore failed:', error.message) }
function saveTrustedPlayers () {
  try {
    fs.mkdirSync(path.dirname(TRUST_FILE), { recursive: true })
    const names = [...trustedPlayers].filter(name => name !== config.adminName.toLowerCase())
    fs.writeFileSync(TRUST_FILE + '.tmp', JSON.stringify(names, null, 2), 'utf8')
    fs.renameSync(TRUST_FILE + '.tmp', TRUST_FILE)
  } catch (error) { console.error('[Guardian] trusted players save failed:', error.message) }
}
const lastKnownGamemodes = new Map()
const creativeActionCooldowns = new Map()
const temporarilyIgnoredPlayers = new Map()
const pendingUnbanNotices = new Set()
function isTemporarilyIgnored (username) {
  const until = temporarilyIgnoredPlayers.get(String(username || '').toLowerCase()) || 0
  if (until <= Date.now()) {
    temporarilyIgnoredPlayers.delete(String(username || '').toLowerCase())
    return false
  }
  return true
}
function handlePlayerGamemodeChange (player) {
  if (!player?.username || player.username === bot?.username) return
  const name = player.username
  const key = name.toLowerCase()
  const currentMode = Number(player.gamemode)
  const previousMode = lastKnownGamemodes.get(key)
  lastKnownGamemodes.set(key, currentMode)
  if (previousMode !== undefined && previousMode !== currentMode) {
    const modeNames = { 0: 'Выживание', 1: 'Творческий', 2: 'Приключение', 3: 'Наблюдатель' }
    recordActivity('gamemode', name, 'Игровой режим: ' + (modeNames[currentMode] || 'неизвестен'))
  }
  if (previousMode === undefined || previousMode === currentMode || currentMode !== 1) return

  // A current ban always takes priority over trust and temporary monitoring pauses.
  const activeBan = temporaryBans[key]
  if (activeBan && activeBan.expiresAt > Date.now()) {
    temporarilyIgnoredPlayers.delete(key)
    bot.chat('/gamemode survival ' + name)
    notifyAdmin('Игрок ' + name + ' в бане попытался включить креатив. Вернул его в выживание.')
    console.log('[Guardian] forced banned player back to Survival: ' + name)
    return
  }

  if (isTemporarilyIgnored(name) || trustedPlayers.has(key)) return
  recordViolation(name, 'Попытка включить творческий режим без разрешения.')
  const now = Date.now()
  if (now - (creativeActionCooldowns.get(key) || 0) < 60000) return
  creativeActionCooldowns.set(key, now)
  const modeName = 'творческий режим'
  const room = savedPlayerRoom
  if (!room || !Number.isFinite(Number(room.x)) || !Number.isFinite(Number(room.y)) || !Number.isFinite(Number(room.z))) {
    createAlert('creative_mode', 'Игрок ' + name + ' включил творческий режим', 'Комната проверки не сохранена. Автоматическое перемещение не выполнено.', name)
    notifyAdmin('Внимание: ' + name + ' включил ' + modeName + ', но комната проверки не сохранена.')
    return
  }
  const dimension = ({ overworld: 'minecraft:overworld', the_nether: 'minecraft:the_nether', the_end: 'minecraft:the_end' })[room.dimension] || 'minecraft:overworld'
  const liveEntity = bot.players?.[name]?.entity
  if (liveEntity?.position) {
    const p = liveEntity.position
    returnPositions[key] = { username: name, x: Number(p.x), y: Number(p.y), z: Number(p.z), dimension: bot.game?.dimension || 'overworld', savedAt: new Date().toISOString() }
    saveReturnPositions()
  }
  const safeName = name.replace(/[^A-Za-z0-9_]/g, '')
  if (!safeName) return
  const command = '/execute in ' + dimension + ' run tp ' + safeName + ' ' + Number(room.x) + ' ' + Number(room.y) + ' ' + Number(room.z)
  createAlert('creative_mode', 'Игрок ' + name + ' включил творческий режим', 'Guardian отправил игрока в сохранённую комнату проверки.', name)
  notifyAdmin('Игрок ' + name + ' включил ' + modeName + '. Отправляю его в комнату проверки.')
  try {
    bot.chat(command)
    console.log('[Guardian] review-room teleport requested for ' + name + ' after creative mode change')
  } catch (error) {
    createAlert('creative_mode_error', 'Не удалось переместить ' + name, cleanChat(error.message))
    console.error('[Guardian] review-room teleport failed:', error)
  }
}

let savedPlayerRoom = null
try {
  if (fs.existsSync(ROOM_FILE)) {
    savedPlayerRoom = JSON.parse(fs.readFileSync(ROOM_FILE, 'utf8'))
    console.log('[Guardian] restored saved player review room:', JSON.stringify(savedPlayerRoom))
  }
} catch (error) {
  console.error('[Guardian] could not restore player review room:', error.message)
}
const ALERTS_FILE = process.env.GUARDIAN_ALERTS_FILE || '/data/guardian-alerts.json'
let guardianAlerts = []
try {
  if (fs.existsSync(ALERTS_FILE)) guardianAlerts = JSON.parse(fs.readFileSync(ALERTS_FILE, 'utf8')).slice(-200)
} catch (error) { console.error('[Guardian] alert restore failed:', error.message) }
function saveAlerts () {
  try {
    fs.mkdirSync(path.dirname(ALERTS_FILE), { recursive: true })
    fs.writeFileSync(ALERTS_FILE + '.tmp', JSON.stringify(guardianAlerts, null, 2), 'utf8')
    fs.renameSync(ALERTS_FILE + '.tmp', ALERTS_FILE)
  } catch (error) { console.error('[Guardian] alert save failed:', error.message) }
}
function createAlert (type, title, details, playerUsername = null) {
  const item = { id: crypto.randomUUID(), type, title: cleanChat(title), details: cleanChat(details), playerUsername: playerUsername ? String(playerUsername) : null, createdAt: new Date().toISOString(), decision: 'pending' }
  guardianAlerts.push(item)
  if (guardianAlerts.length > 200) guardianAlerts = guardianAlerts.slice(-200)
  saveAlerts()
  console.log('[Guardian] app alert created:', item.id, item.title)
  return item
}

const VIOLATIONS_FILE = '/data/guardian-violations.json'
const TEMP_BANS_FILE = '/data/guardian-temp-bans.json'
let playerViolations = {}
let temporaryBans = {}
try {
  if (fs.existsSync(VIOLATIONS_FILE)) playerViolations = JSON.parse(fs.readFileSync(VIOLATIONS_FILE, 'utf8')) || {}
} catch (error) { console.error('[Guardian] violation restore failed:', error.message) }
try {
  if (fs.existsSync(TEMP_BANS_FILE)) temporaryBans = JSON.parse(fs.readFileSync(TEMP_BANS_FILE, 'utf8')) || {}
} catch (error) { console.error('[Guardian] temp-ban restore failed:', error.message) }
function saveJsonFile (file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2), 'utf8')
    fs.renameSync(file + '.tmp', file)
  } catch (error) { console.error('[Guardian] save failed for ' + file + ':', error.message) }
}
function scheduleUnban (username, expiresAt) {
  const delay = Math.max(0, expiresAt - Date.now())
  const timer = setTimeout(() => {
    const current = temporaryBans[username.toLowerCase()]
    if (!current || current.expiresAt !== expiresAt) return
    if (!bot || state !== 'online') {
      console.log('[Guardian] unban is due but bot is offline; will process it on next spawn: ' + username)
      return
    }
    bot.chat('/pardon ' + username)
    delete temporaryBans[username.toLowerCase()]
    saveJsonFile(TEMP_BANS_FILE, temporaryBans)
    notifyAdmin('Временный бан игрока ' + username + ' закончился. Игрок снова может зайти.')
  }, delay)
  if (timer.unref) timer.unref()
}
function applyTemporaryBan (username, reason) {
  const safeName = String(username || '').replace(/[^A-Za-z0-9_]/g, '')
  if (!safeName || safeName.toLowerCase() === config.adminName.toLowerCase() || safeName.toLowerCase() === bot?.username?.toLowerCase()) return false
  const expiresAt = Date.now() + 30 * 60 * 1000
  temporaryBans[safeName.toLowerCase()] = { username: safeName, expiresAt, reason }
  saveJsonFile(TEMP_BANS_FILE, temporaryBans)
  if (bot && state === 'online') bot.chat('/ban ' + safeName + ' ' + reason)
  createAlert('temporary_ban', 'Игрок ' + safeName + ' заблокирован на 30 минут', 'Причина: ' + reason + '. Можно зайти после окончания срока.', safeName)
  notifyAdmin('Игрок ' + safeName + ' получил бан на 30 минут. Причина: ' + reason + '. Он сможет зайти через 30 минут.')
  scheduleUnban(safeName, expiresAt)
  console.log('[Guardian] temporary ban applied to ' + safeName + ' until ' + new Date(expiresAt).toISOString())
  return true
}
function recordViolation (username, reason) {
  const safeName = String(username || '').replace(/[^A-Za-z0-9_]/g, '')
  const key = safeName.toLowerCase()
  if (!safeName || trustedPlayers.has(key) || key === config.adminName.toLowerCase() || key === bot?.username?.toLowerCase()) return
  const activeBan = temporaryBans[key]
  if (activeBan && activeBan.expiresAt > Date.now()) {
    if (bot && state === 'online') bot.chat('/ban ' + safeName + ' ' + activeBan.reason)
    return
  }
  const count = Number(playerViolations[key]?.count || 0) + 1
  playerViolations[key] = { username: safeName, count, lastReason: cleanChat(reason), updatedAt: new Date().toISOString() }
  saveJsonFile(VIOLATIONS_FILE, playerViolations)
  createAlert('violation', 'Нарушение ' + count + '/5: ' + safeName, cleanChat(reason), safeName)
  notifyAdmin(safeName + ': нарушение ' + count + ' из 5. Причина: ' + reason)
  if (count >= 5) {
    playerViolations[key].count = 0
    playerViolations[key].updatedAt = new Date().toISOString()
    saveJsonFile(VIOLATIONS_FILE, playerViolations)
    applyTemporaryBan(safeName, 'Последи за поведением. Ты можешь зайти через 30 минут.')
  }
}
function restoreTemporaryBans () {
  for (const ban of Object.values(temporaryBans)) {
    if (!ban || !ban.username || !Number.isFinite(Number(ban.expiresAt))) continue
    if (ban.expiresAt <= Date.now()) {
      if (bot && state === 'online') bot.chat('/pardon ' + ban.username)
      delete temporaryBans[ban.username.toLowerCase()]
    } else {
      scheduleUnban(ban.username, Number(ban.expiresAt))
      if (bot && state === 'online') bot.chat('/ban ' + ban.username + ' ' + (ban.reason || 'Последи за поведением.'))
    }
  }
  saveJsonFile(TEMP_BANS_FILE, temporaryBans)
}
const EMPTY_SERVER_EXIT_MS = 20 * 60 * 1000
const ADMIN_TRAIL_FILE = '/data/dimonix-location-history.json'
const HOME_FILE = '/data/dimonix-home.json'
let savedHome = null
let watchPlayersEnabled = false
try {
  if (fs.existsSync(HOME_FILE)) {
    savedHome = JSON.parse(fs.readFileSync(HOME_FILE, 'utf8'))
    console.log('[Guardian] restored saved home:', JSON.stringify(savedHome))
  }
} catch (error) { console.error('[Guardian] home restore failed:', error.message) }
let adminTrail = []
try { if (fs.existsSync(ADMIN_TRAIL_FILE)) adminTrail = JSON.parse(fs.readFileSync(ADMIN_TRAIL_FILE, 'utf8')).slice(-5000) } catch (error) { console.error('[Guardian] trail restore failed:', error.message) }
function saveAdminPosition () {
  const player = bot?.players?.[config.adminName]
  if (!player?.entity) return
  const p = player.entity.position
  const point = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z), dimension: bot.game?.dimension || 'unknown', at: Date.now() }
  const last = adminTrail[adminTrail.length - 1]
  if (last && last.dimension === point.dimension && Math.abs(last.x-point.x)+Math.abs(last.y-point.y)+Math.abs(last.z-point.z) < 8 && Date.now()-last.at < 60000) return
  adminTrail.push(point)
  if (adminTrail.length > 5000) adminTrail = adminTrail.slice(-5000)
  try { fs.mkdirSync('/data', { recursive: true }); fs.writeFileSync(ADMIN_TRAIL_FILE + '.tmp', JSON.stringify(adminTrail)); fs.renameSync(ADMIN_TRAIL_FILE + '.tmp', ADMIN_TRAIL_FILE) } catch (error) { console.error('[Guardian] trail save failed:', error.message) }
}
function searchNearbyHouseClues () {
  if (!bot?.entity) return []
  const pattern = /chest|barrel|furnace|smoker|blast_furnace|crafting_table|bed|door|trapdoor|ender_chest|lectern|anvil|brewing_stand|bell|composter/i
  try {
    return bot.findBlocks({ matching: block => pattern.test(block.name), maxDistance: 128, count: 60 }).slice(0, 20).map(pos => {
      const block = bot.blockAt(pos)
      return block ? { block: block.name, x: pos.x, y: pos.y, z: pos.z } : null
    }).filter(Boolean)
  } catch (error) { console.error('[Guardian] house scan failed:', error.message); return [] }
}

function notifyAdmin (message) {
  if (!bot || !bot.player) return
  const safe = cleanChat(message)
  // /msg is a normal player command; no operator privileges are requested.
  bot.chat('/msg ' + config.adminName + ' [Guardian] ' + safe)
}

function startPlayerMonitor () {
  if (monitorTimer) clearInterval(monitorTimer)
  if (idleTimer) clearInterval(idleTimer)
  observedPlayers.clear()
  afkPlayers.clear()
  noPlayersSince = null
  monitorTimer = setInterval(() => {
    if (!bot || !bot.entity || !bot.players) return
    const now = Date.now()
    const otherPlayers = Object.keys(bot.players).filter(name => name && name.toLowerCase() !== bot.username.toLowerCase())
    if (otherPlayers.length > 0) {
      noPlayersSince = null
    } else {
      if (noPlayersSince === null) noPlayersSince = now
      if (now - noPlayersSince >= EMPTY_SERVER_EXIT_MS && !idleShutdown) {
        idleShutdown = true
        state = 'idle'
        console.log('[Guardian] no other players for 20 minutes; leaving Minecraft server')
        try { bot.quit('No players online for 20 minutes') } catch (error) { console.error('[Guardian] idle quit error:', error.message) }
        return
      }
    }

    // AFK enforcement is independent of the optional movement-watch mode.
    // It applies to every real player, including administrators, and only kicks:
    // it never creates or extends a ban.
    for (const [name, player] of Object.entries(bot.players)) {
      if (!name || name.toLowerCase() === bot.username.toLowerCase()) continue
      const entity = player && player.entity
      const pos = entity && entity.position
      if (!pos) continue
      const key = name.toLowerCase()
      const current = {
        x: Number(pos.x), y: Number(pos.y), z: Number(pos.z),
        yaw: Number(entity.yaw || 0), pitch: Number(entity.pitch || 0)
      }
      let afk = afkPlayers.get(key)
      if (!afk) {
        afk = { ...current, lastActiveAt: now, kickIssued: false, username: name }
        afkPlayers.set(key, afk)
        continue
      }
      const dx = current.x - afk.x
      const dy = current.y - afk.y
      const dz = current.z - afk.z
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
      const turned = Math.abs(current.yaw - afk.yaw) > 0.015 || Math.abs(current.pitch - afk.pitch) > 0.015
      if (distance >= 0.2 || turned) {
        afk.x = current.x
        afk.y = current.y
        afk.z = current.z
        afk.yaw = current.yaw
        afk.pitch = current.pitch
        afk.lastActiveAt = now
        afk.kickIssued = false
        continue
      }
      if (!afk.kickIssued && now - afk.lastActiveAt >= AFK_TIMEOUT_MS) {
        afk.kickIssued = true
        const safeName = name.replace(/[^A-Za-z0-9_]/g, '')
        if (!safeName) continue
        const reason = 'Ты был AFK 5 минут. Это не бан — можешь зайти снова.'
        try {
          bot.chat('/kick ' + safeName + ' ' + reason)
          createAlert('afk_kick', 'Игрок ' + safeName + ' отключён за AFK', 'Без бана: игрок может сразу подключиться снова.', safeName)
          notifyAdmin('Игрок ' + safeName + ' отключён за 5 минут AFK. Бана нет.')
          console.log('[Guardian] AFK kick requested for ' + safeName)
        } catch (error) {
          afk.kickIssued = false
          console.error('[Guardian] AFK kick failed for ' + safeName + ':', error.message)
        }
      }
    }
    for (const key of afkPlayers.keys()) {
      if (!Object.keys(bot.players).some(name => name.toLowerCase() === key)) afkPlayers.delete(key)
    }

    if (!watchPlayersEnabled) return
    for (const [name, player] of Object.entries(bot.players)) {
      if (!name || name === bot.username || name.toLowerCase() === config.adminName.toLowerCase()) continue
      if (isTemporarilyIgnored(name)) { observedPlayers.delete(name); continue }
      const pos = player.entity && player.entity.position
      if (!pos) continue
      const previous = observedPlayers.get(name)
      const current = { x: pos.x, y: pos.y, z: pos.z, at: now }
      observedPlayers.set(name, current)
      if (!previous) continue
      const seconds = Math.max((now - previous.at) / 1000, 0.1)
      const dx = current.x - previous.x
      const dy = current.y - previous.y
      const dz = current.z - previous.z
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
      // This is only an unusual-movement signal, not proof of cheating.
      // Teleports, vehicles, elytra, lag and server corrections can trigger it.
      if (distance >= 32 && seconds <= 3) {
        const lastAlert = alertCooldowns.get(name) || 0
        if (now - lastAlert >= 60000) {
          alertCooldowns.set(name, now)
          const details = 'Необычное перемещение: ' + distance.toFixed(1) + ' блока за ' + seconds.toFixed(1) + ' с. Возможны телепорт, транспорт или лаг; это не доказательство нарушения.'
          recordViolation(name, details)
          createAlert('movement', 'Игрок ' + name, details, name)
          notifyAdmin(name + ': ' + details)
          console.log('[Guardian] movement signal for ' + name + ': ' + distance.toFixed(1) + ' blocks')
        }
      }
    }
    for (const name of observedPlayers.keys()) {
      if (!bot.players[name] || !bot.players[name].entity) observedPlayers.delete(name)
    }
  }, 2000)
  if (monitorTimer.unref) monitorTimer.unref()
}

const crypto = require('node:crypto')
const ACTIVITY_FILE = process.env.GUARDIAN_ACTIVITY_FILE || '/data/guardian-activity.json'
let activityEvents = []
try {
  if (fs.existsSync(ACTIVITY_FILE)) {
    const saved = JSON.parse(fs.readFileSync(ACTIVITY_FILE, 'utf8'))
    if (Array.isArray(saved)) activityEvents = saved.slice(-500)
  }
} catch (error) { console.error('[Guardian] activity history restore failed:', error.message) }
function recordActivity (type, username, details = '') {
  const name = String(username || '').trim().slice(0, 16)
  if (!name || name.toLowerCase() === String(config.username).toLowerCase()) return
  activityEvents.push({
    id: crypto.randomUUID(),
    type: String(type || 'event').slice(0, 32),
    username: name,
    details: cleanChat(details).slice(0, 180),
    createdAt: new Date().toISOString()
  })
  if (activityEvents.length > 500) activityEvents = activityEvents.slice(-500)
  saveJsonFile(ACTIVITY_FILE, activityEvents)
}
function sendControlJson (res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}
function controlAuthorized (req) {
  const expected = process.env.GUARDIAN_CONTROL_TOKEN || ''
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (expected.length < 32 || supplied.length !== expected.length) return false
  return crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
}
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/security' || req.url === '/security.html')) {
    return fs.readFile(path.join(__dirname, 'security.html'), (error, html) => {
      if (error) return sendControlJson(res, 404, { error: 'Security dashboard not found' })
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(html)
    })
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ service: 'Chatly_Guardian', state, minecraft: config.host, username: config.username, lastError }))
  }
  if (req.url.startsWith('/api/control/')) {
    if (!process.env.GUARDIAN_CONTROL_TOKEN) return sendControlJson(res, 503, { error: 'Control API is not configured' })
    if (!controlAuthorized(req)) return sendControlJson(res, 401, { error: 'Unauthorized' })
    if (req.method === 'GET' && req.url === '/api/control/status') {
      return sendControlJson(res, 200, { service: 'Chatly_Guardian', state, monitoring: watchPlayersEnabled, username: config.username, lastError, paused: manualShutdown })
    }
    if (req.method === 'GET' && req.url === '/api/control/alerts') {
      return sendControlJson(res, 200, { alerts: guardianAlerts.slice().reverse() })
    }
    if (req.method === 'GET' && req.url === '/api/control/activity') {
      const onlinePlayers = bot?.players
        ? Object.keys(bot.players).filter(name => name.toLowerCase() !== String(config.username).toLowerCase())
        : []
      return sendControlJson(res, 200, {
        events: activityEvents.slice().reverse().slice(0, 300),
        onlinePlayers,
        totalStored: activityEvents.length,
        note: 'Offline-mode usernames are not verified identities. The bot only records events it can observe while connected.'
      })
    }
    if (req.method === 'POST') {
      let raw = ''
      req.on('data', chunk => {
        raw += chunk
        if (raw.length > 1024) req.destroy()
      })
      req.on('end', () => {
        try {
          const body = JSON.parse(raw || '{}')
          if (req.url === '/api/control/alerts/decision') {
            const id = String(body.id || '')
            const decision = String(body.decision || '')
            if (!id || !['accept', 'reject'].includes(decision)) return sendControlJson(res, 400, { error: 'id and decision accept/reject required' })
            const alert = guardianAlerts.find(item => item.id === id)
            if (!alert) return sendControlJson(res, 404, { error: 'Alert not found' })
            if (alert.decision !== 'pending') return sendControlJson(res, 409, { error: 'Alert already reviewed' })
            alert.decision = decision
            alert.reviewedAt = new Date().toISOString()
            saveAlerts()
            let homeTeleport = 'not_requested'
            if (decision === 'reject') {
              const home = savedHome
              const targetName = String(alert.playerUsername || (alert.title.match(/(?:Игрок\s+|: )([A-Za-z0-9_]{3,16})/i) || [])[1] || '')
              const safeTarget = targetName.replace(/[^A-Za-z0-9_]/g, '')
              if (home && safeTarget && [home.x, home.y, home.z].every(value => Number.isFinite(Number(value)))) {
                const dimension = ({ overworld: 'minecraft:overworld', the_nether: 'minecraft:the_nether', the_end: 'minecraft:the_end' })[home.dimension] || 'minecraft:overworld'
                const onlineTarget = bot?.players ? Object.keys(bot.players).find(name => name.toLowerCase() === safeTarget.toLowerCase()) : null
                if (bot && state === 'online' && onlineTarget) {
                  bot.chat('/execute in ' + dimension + ' run tp ' + onlineTarget + ' ' + Number(home.x) + ' ' + Number(home.y) + ' ' + Number(home.z))
                  const ignoreKey = onlineTarget.toLowerCase()
                  const ignoreUntil = Date.now() + 60000
                  temporarilyIgnoredPlayers.set(ignoreKey, ignoreUntil)
                  observedPlayers.delete(onlineTarget)
                  alertCooldowns.delete(onlineTarget)
                  bot.chat('/msg ' + onlineTarget + ' [Guardian] Я временно не слежу за тобой в течение 1 минуты. Через минуту наблюдение возобновится.')
                  notifyAdmin('Игрок ' + onlineTarget + ' отправлен домой. Ему отправлено сообщение: наблюдение приостановлено на 1 минуту.')
                  const resumeTimer = setTimeout(() => {
                    if (temporarilyIgnoredPlayers.get(ignoreKey) === ignoreUntil) {
                      temporarilyIgnoredPlayers.delete(ignoreKey)
                      observedPlayers.delete(onlineTarget)
                      if (bot && state === 'online' && bot.players && Object.keys(bot.players).some(name => name.toLowerCase() === ignoreKey)) bot.chat('/msg ' + onlineTarget + ' [Guardian] Минута прошла. Наблюдение за тобой снова включено.')
                      notifyAdmin('Минута прошла. Наблюдение за игроком ' + onlineTarget + ' снова включено.')
                    }
                  }, 60000)
                  if (resumeTimer.unref) resumeTimer.unref()
                  homeTeleport = 'requested:' + onlineTarget + '; ignored_for_60_seconds'
                } else if (!bot || state !== 'online') {
                  homeTeleport = 'bot_offline'
                } else {
                  homeTeleport = 'player_not_online:' + safeTarget
                }
              } else {
                homeTeleport = !home ? 'home_not_saved' : 'player_name_missing'
              }
            }
            console.log('[Guardian] alert ' + id + ' marked ' + decision + '; home teleport: ' + homeTeleport)
            return sendControlJson(res, 200, { success: true, alert, homeTeleport })
          }
          if (req.url === '/api/control/monitoring') {
            if (typeof body.enabled !== 'boolean') return sendControlJson(res, 400, { error: 'enabled must be boolean' })
            watchPlayersEnabled = body.enabled
            if (!watchPlayersEnabled) observedPlayers.clear()
            console.log('[Guardian] monitoring changed through control app: ' + (watchPlayersEnabled ? 'enabled' : 'disabled'))
            return sendControlJson(res, 200, { monitoring: watchPlayersEnabled })
          }
          if (req.url === '/api/control/shutdown') {
            const minutes = Number(body.minutes)
            if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return sendControlJson(res, 400, { error: 'minutes must be 1..1440' })
            manualShutdown = true
            if (shutdownTimer) clearTimeout(shutdownTimer)
            state = 'paused'
            if (bot) {
              const currentBot = bot
              setTimeout(() => { try { currentBot.quit('Guardian timed pause') } catch (_) {} }, 100)
            }
            shutdownTimer = setTimeout(() => {
              shutdownTimer = null
              manualShutdown = false
              console.log('[Guardian] timed pause finished; reconnecting')
              if (!bot) connect()
            }, minutes * 60 * 1000)
            if (shutdownTimer.unref) shutdownTimer.unref()
            console.log('[Guardian] app requested pause for ' + minutes + ' minutes')
            return sendControlJson(res, 200, { state: 'paused', minutes })
          }
          if (req.url === '/api/control/shutdown-now') {
            manualShutdown = true
            if (shutdownTimer) { clearTimeout(shutdownTimer); shutdownTimer = null }
            state = 'paused'
            if (bot) {
              const currentBot = bot
              setTimeout(() => { try { currentBot.quit('Guardian stopped from control app') } catch (_) {} }, 100)
            }
            console.log('[Guardian] app requested immediate pause')
            return sendControlJson(res, 200, { state: 'paused' })
          }
          if (req.url === '/api/control/reconnect') {
            reconnectAttempts = 0
            manualShutdown = false
            idleShutdown = false
            if (shutdownTimer) { clearTimeout(shutdownTimer); shutdownTimer = null }
            if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
            const previousBot = bot
            bot = null
            state = 'connecting'
            if (previousBot) {
              try { previousBot.quit('Manual reconnect requested from control app') } catch (_) {}
            }
            setTimeout(() => { if (!bot) connect() }, previousBot ? 1000 : 0)
            return sendControlJson(res, 200, { state: 'connecting' })
          }
          return sendControlJson(res, 404, { error: 'Unknown control action' })
        } catch (_) {
          return sendControlJson(res, 400, { error: 'Invalid JSON body' })
        }
      })
      return
    }
    return sendControlJson(res, 405, { error: 'Method not allowed' })
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('Chatly Guardian is running.\n')
})
const httpPort = Number(process.env.PORT || 3000)
server.on('error', error => {
  lastError = 'HTTP server: ' + error.message
  console.error('[Guardian] HTTP server error:', error)
})
server.listen(httpPort, '0.0.0.0', () => {
  console.log('[Guardian] HTTP control server listening on 0.0.0.0:' + httpPort)
})

function scheduleReconnect () {
  // A small, bounded retry handles temporary Aternos DNS/network failures.
  // This is not a keep-alive loop: after three failed attempts, stop and wait
  // for an administrator to request another connection.
  if (manualShutdown || idleShutdown || reconnectTimer) return
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    console.log('[Guardian] connection retries exhausted; use the control app or Ai-Pong reconnect')
    state = 'offline'
    return
  }
  reconnectAttempts += 1
  const delay = reconnectAttempts * 15000
  console.log('[Guardian] retry ' + reconnectAttempts + '/' + MAX_RECONNECT_ATTEMPTS + ' in ' + Math.round(delay / 1000) + 's')
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (manualShutdown || idleShutdown || bot) return
    connect()
  }, delay)
  if (reconnectTimer.unref) reconnectTimer.unref()
}

function cleanChat (value) {
  return String(value || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 240)
}

const chatHistories = new Map()
async function askChatly (question, player) {
  const playerKey = String(player || 'unknown').toLowerCase()
  if (busy) return 'Я ещё обрабатываю предыдущий вопрос. Попробуй немного позже.'
  busy = true
  const history = chatHistories.get(playerKey) || []
  history.push({ role: 'user', content: String(question).slice(0, 500) })
  try {
    const response = await fetch(config.aiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://dimonix-developer.github.io' },
      body: JSON.stringify({
        model: config.aiModel,
        messages: [
          { role: 'system', content: 'Ты Chatly Guardian — дружелюбный собеседник и помощник на Minecraft-сервере. Общайся естественно, помни предыдущие сообщения этого игрока в текущем разговоре, отвечай по-русски кратко и доброжелательно. Можно обсуждать Minecraft и обычные темы. Не утверждай, что можешь банить, телепортировать или видеть скрытые действия игроков. Если данных недостаточно, скажи об этом.' },
          ...history.slice(-12).map(item => ({ role: item.role, content: item.content }))
        ],
        temperature: 0.7,
        max_tokens: 160
      }),
      signal: AbortSignal.timeout(20000)
    })
    if (!response.ok) throw new Error('Chatly AI HTTP ' + response.status)
    const data = await response.json()
    const answer = data.choices?.[0]?.message?.content
    if (!answer) throw new Error('Пустой ответ Chatly AI')
    const cleaned = cleanChat(answer)
    history.push({ role: 'assistant', content: cleaned })
    chatHistories.set(playerKey, history.slice(-12))
    return cleaned
  } catch (error) {
    history.pop()
    lastError = error.message
    return 'Сейчас Chatly AI недоступен. Попробуй позже.'
  } finally {
    busy = false
  }
}

async function connect () {
  state = 'connecting'
  lastError = null
  try {
    // Aternos Java servers publish the live backend host and port through SRV.
    // The .aternos.me A record plus a fixed port can point at a stale backend.
    let endpoint = { host: config.host, port: config.port }
    const srvName = '_minecraft._tcp.' + config.host
    let records = []
    try {
      // Prefer DNS-over-HTTPS because Railway's container DNS can return
      // intermittent SERVFAIL/TIMEOUT for external SRV records.
      const response = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(srvName) + '&type=SRV', {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5000)
      })
      if (!response.ok) throw new Error('Cloudflare DNS HTTP ' + response.status)
      const data = await response.json()
      records = (data.Answer || []).filter(answer => answer.type === 33).map(answer => {
        const parts = String(answer.data || '').trim().split(/\\s+/)
        return { priority: Number(parts[0]), weight: Number(parts[1]), port: Number(parts[2]), name: String(parts[3] || '').replace(/\\.$/, '') }
      }).filter(record => record.name && Number.isInteger(record.port) && record.port > 0)
      if (!records.length) throw new Error('No SRV answer from Cloudflare DNS')
    } catch (httpsDnsError) {
      console.warn('[Guardian] Cloudflare DoH SRV lookup failed: ' + httpsDnsError.message)
      try {
        records = await dns.resolveSrv(srvName)
      } catch (nativeDnsError) {
        console.warn('[Guardian] native SRV lookup failed: ' + nativeDnsError.message)
      }
    }
    if (records.length) {
      records.sort((a, b) => a.priority - b.priority || b.weight - a.weight)
      endpoint = { host: records[0].name.replace(/\\.$/, ''), port: records[0].port }
      console.log('[Guardian] resolved Minecraft SRV endpoint: ' + endpoint.host + ':' + endpoint.port)
    } else {
      console.warn('[Guardian] no SRV answer; using configured host and port')
    }
    // Resolve the selected Aternos SRV target through Cloudflare DNS too.
    // Rotate through returned IPv4 addresses on bounded reconnect attempts so
    // a stale/unreachable cached address does not block every attempt.
    let connectHost = endpoint.host
    async function resolveDohA (hostname, depth = 0) {
      if (depth > 4) throw new Error('DNS CNAME chain is too long')
      const response = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(hostname) + '&type=A', {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(5000)
      })
      if (!response.ok) throw new Error('Cloudflare A lookup HTTP ' + response.status)
      const data = await response.json()
      const answers = data.Answer || []
      const addresses = answers.filter(answer => answer.type === 1).map(answer => String(answer.data || '').trim()).filter(Boolean)
      if (addresses.length) return addresses
      const alias = answers.find(answer => answer.type === 5)?.data
      if (alias) return resolveDohA(String(alias).replace(/\.$/, ''), depth + 1)
      throw new Error('No IPv4 answer (DNS status ' + data.Status + ')')
    }
    try {
      const addresses = await resolveDohA(endpoint.host)
      connectHost = addresses[reconnectAttempts % addresses.length]
      console.log('[Guardian] Aternos IPv4 candidates: ' + addresses.join(', ') + '; trying ' + connectHost)
    } catch (addressError) {
      console.warn('[Guardian] direct IPv4 lookup unavailable; using hostname: ' + addressError.message)
    }
    bot = mineflayer.createBot({
      host: connectHost,
      port: endpoint.port,
      username: config.username,
      auth: 'offline',
      version: config.version,
      hideErrors: false
    })

    bot.once('login', () => {
      state = 'online'
      console.log('[Guardian] logged in as ' + bot.username)
    })

    bot.once('spawn', () => {
      reconnectAttempts = 0
      state = 'online'
      idleShutdown = false
      console.log('[Guardian] spawned in world')
      startPlayerMonitor()
      restoreTemporaryBans()
      saveAdminPosition()
      if (adminTrailTimer) clearInterval(adminTrailTimer)
      adminTrailTimer = setInterval(saveAdminPosition, 15000)
      if (adminTrailTimer.unref) adminTrailTimer.unref()
      // The server owner has explicitly granted this bot administrator permissions.
      // Use that permission only for the bot's own spectator mode; never moderate players automatically.
      setTimeout(() => {
        if (!bot || !bot.player) return
        bot.chat('/gamemode spectator')
        console.log('[Guardian] requested its own Spectator mode')
      }, 1500)
    })

    bot.on('playerJoined', player => {
      if (player.username) {
        lastKnownGamemodes.set(player.username.toLowerCase(), Number(player.gamemode))
        recordActivity('join', player.username, 'Игрок подключился к серверу')
      }
      const existingBan = player.username ? temporaryBans[player.username.toLowerCase()] : null
      if (existingBan && existingBan.expiresAt > Date.now()) {
        bot.chat('/ban ' + player.username + ' ' + (existingBan.reason || 'Последи за поведением.'))
        bot.chat('/kick ' + player.username + ' Ты временно заблокирован. Попробуй зайти через 30 минут.')
        return
      }
      if (player.username && pendingUnbanNotices.has(player.username.toLowerCase())) {
        const pendingKey = player.username.toLowerCase()
        pendingUnbanNotices.delete(pendingKey)
        temporarilyIgnoredPlayers.set(pendingKey, Date.now() + 60000)
        bot.chat('/msg ' + player.username + ' [Guardian] Ты разблокирован. Я пока не слежу за тобой в течение 1 минуты. Затем наблюдение возобновится.')
        const ignoreUntil = temporarilyIgnoredPlayers.get(pendingKey)
        const resumeTimer = setTimeout(() => {
          if (temporarilyIgnoredPlayers.get(pendingKey) === ignoreUntil) {
            temporarilyIgnoredPlayers.delete(pendingKey)
            if (bot && state === 'online' && Object.keys(bot.players || {}).some(name => name.toLowerCase() === pendingKey)) {
              const currentName = Object.keys(bot.players).find(name => name.toLowerCase() === pendingKey)
              bot.chat('/msg ' + currentName + ' [Guardian] Минута прошла. Наблюдение за тобой снова включено.')
            }
          }
        }, 60000)
        if (resumeTimer.unref) resumeTimer.unref()
      }
      if (player.username && player.username !== bot.username) {
        console.log('[Guardian] player joined: ' + player.username)
        if (!isTemporarilyIgnored(player.username) && player.username.toLowerCase() !== config.adminName.toLowerCase()) {
          createAlert('join', 'Игрок подключился: ' + player.username, 'Игрок вошёл на сервер Minecraft.', player.username)
          notifyAdmin('Игрок подключился: ' + player.username)
        }
      }
    })

    bot.on('playerUpdated', player => {
      handlePlayerGamemodeChange(player)
    })

    bot.on('playerLeft', player => {
      if (player.username) {
        lastKnownGamemodes.delete(player.username.toLowerCase())
        recordActivity('leave', player.username, 'Игрок отключился от сервера')
      }
      if (player.username && player.username !== bot.username) {
        console.log('[Guardian] player left: ' + player.username)
        observedPlayers.delete(player.username)
        afkPlayers.delete(player.username.toLowerCase())
        if (!isTemporarilyIgnored(player.username) && player.username.toLowerCase() !== config.adminName.toLowerCase()) {
          createAlert('leave', 'Игрок вышел: ' + player.username, 'Игрок покинул сервер Minecraft.', player.username)
          notifyAdmin('Игрок вышел: ' + player.username)
        }
      }
    })

    bot.on('chat', async (username, message) => {
      if (username === bot.username) return
      const afkState = afkPlayers.get(String(username || '').toLowerCase())
      if (afkState) afkState.lastActiveAt = Date.now()
      const text = String(message || '').trim()
      if (text) {
        const command = text.match(/^\/([A-Za-z0-9_]+)/)
        recordActivity(command ? 'command' : 'chat', username, command ? 'Команда /' + command[1] : 'Сообщение в публичном чате')
      }
      if (/^Ai-Pong\s+shutdown\s+now$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) {
          bot.chat('Эта команда доступна только администратору.')
          return
        }
        manualShutdown = true
        if (shutdownTimer) { clearTimeout(shutdownTimer); shutdownTimer = null }
        bot.chat('Chatly Guardian отключается сейчас. Чтобы запустить его снова, перезапусти сервис Guardian в Railway.')
        console.log('[Guardian] manual shutdown requested')
        setTimeout(() => {
          if (bot) {
            try { bot.quit('Manual shutdown') } catch (error) { console.error('[Guardian] shutdown error:', error.message) }
          }
        }, 500)
        return
      }
      const shutdownFor = text.match(/^Ai-Pong\s+shutdown\s+for\s+(\d+)\s+minutes?$/i)
      if (shutdownFor) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) {
          bot.chat('Эта команда доступна только администратору.')
          return
        }
        const minutes = Number(shutdownFor[1])
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
          bot.chat('Укажи от 1 до 1440 минут. Например: Ai-Pong shutdown for 5 minutes')
          return
        }
        manualShutdown = true
        if (shutdownTimer) clearTimeout(shutdownTimer)
        bot.chat('Отключаюсь на ' + minutes + ' мин. Затем автоматически подключусь снова.')
        console.log('[Guardian] timed shutdown for ' + minutes + ' minutes')
        setTimeout(() => {
          if (bot) {
            try { bot.quit('Timed shutdown') } catch (error) { console.error('[Guardian] timed shutdown error:', error.message) }
          }
        }, 500)
        shutdownTimer = setTimeout(() => {
          shutdownTimer = null
          manualShutdown = false
          console.log('[Guardian] timed shutdown finished; reconnecting')
          connect()
        }, minutes * 60 * 1000)
        if (shutdownTimer.unref) shutdownTimer.unref()
        return
      }
      if (/^Ai-Pong\s+reconnect$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) {
          bot.chat('Эта команда доступна только администратору.')
          return
        }
        reconnectAttempts = 0
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
        manualShutdown = false
        idleShutdown = false
        if (shutdownTimer) { clearTimeout(shutdownTimer); shutdownTimer = null }
        bot.chat('Переподключаюсь по команде администратора...')
        console.log('[Guardian] manual reconnect requested')
        const previousBot = bot
        bot = null
        state = 'connecting'
        setTimeout(() => {
          if (previousBot) { try { previousBot.quit('Reconnect requested') } catch (_) {} }
          if (!bot) connect()
        }, previousBot ? 1000 : 0)
        return
      }
      if (/^Ai-Pong\s+remember\s+my\s+house$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) {
          bot.chat('Эта команда доступна только администратору.')
          return
        }
        const player = bot.players[username]
        const position = player?.entity?.position
        if (!position) {
          bot.chat('Не вижу тебя. Встань внутри дома и повтори команду.')
          return
        }
        savedHome = {
          x: Math.floor(position.x),
          y: Math.floor(position.y),
          z: Math.floor(position.z),
          dimension: bot.game?.dimension || 'unknown',
          setBy: username,
          savedAt: new Date().toISOString()
        }
        try {
          fs.mkdirSync(path.dirname(HOME_FILE), { recursive: true })
          fs.writeFileSync(HOME_FILE + '.tmp', JSON.stringify(savedHome, null, 2), 'utf8')
          fs.renameSync(HOME_FILE + '.tmp', HOME_FILE)
        } catch (error) {
          console.error('[Guardian] home save failed:', error.message)
          bot.chat('Не удалось сохранить дом: ' + cleanChat(error.message))
          return
        }
        bot.chat('Дом запомнен навсегда: ' + savedHome.x + ' ' + savedHome.y + ' ' + savedHome.z + '. Координаты переживут перезапуск Guardian.')
        console.log('[Guardian] saved home:', JSON.stringify(savedHome))
        return
      }
      if (/^Ai-Pong\s+where\s+is\s+my\s+house\??$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Эта команда доступна только администратору.'); return }
        if (!savedHome) { bot.chat('Дом ещё не сохранён. Встань внутри него и напиши: Ai-Pong remember my house'); return }
        bot.chat('Твой сохранённый дом: ' + savedHome.x + ' ' + savedHome.y + ' ' + savedHome.z + ' (' + savedHome.dimension + ').')
        return
      }
      if (/^Ai-Pong\s+watch\s+players$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Включить наблюдение может только администратор.'); return }
        watchPlayersEnabled = true
        bot.chat('Наблюдение за игроками включено. Буду сообщать о необычных перемещениях; это сигналы для проверки, не доказательство читов.')
        console.log('[Guardian] player movement monitoring enabled')
        return
      }
      if (/^Ai-Pong\s+stop\s+watching$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Отключить наблюдение может только администратор.'); return }
        watchPlayersEnabled = false
        observedPlayers.clear()
        bot.chat('Наблюдение за перемещениями выключено.')
        console.log('[Guardian] player movement monitoring disabled')
        return
      }
      const unbanMatch = text.match(/^Ai-Pong\s+unban\s+player\s+([A-Za-z0-9_]{3,16})$/i)
      if (unbanMatch) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Эта команда доступна только администратору.'); return }
        const targetName = unbanMatch[1]
        const targetKey = targetName.toLowerCase()
        const activeBan = temporaryBans[targetKey]
        if (!activeBan) {
          bot.chat('Игрок ' + targetName + ' не найден в списке временных банов. Если он заблокирован вручную, Guardian всё равно отправит команду разбана.')
        }
        bot.chat('/pardon ' + targetName)
        if (temporaryBans[targetKey]) {
          delete temporaryBans[targetKey]
          saveJsonFile(TEMP_BANS_FILE, temporaryBans)
        }
        if (playerViolations[targetKey]) {
          delete playerViolations[targetKey]
          saveJsonFile(VIOLATIONS_FILE, playerViolations)
        }
        const onlineTarget = bot.players && Object.keys(bot.players).find(name => name.toLowerCase() === targetKey)
        if (onlineTarget) {
          temporarilyIgnoredPlayers.set(targetKey, Date.now() + 60000)
          observedPlayers.delete(onlineTarget)
          bot.chat('/msg ' + onlineTarget + ' [Guardian] Ты разблокирован. Я пока не слежу за тобой в течение 1 минуты. Затем наблюдение возобновится.')
          const ignoreUntil = temporarilyIgnoredPlayers.get(targetKey)
          const resumeTimer = setTimeout(() => {
            if (temporarilyIgnoredPlayers.get(targetKey) === ignoreUntil) {
              temporarilyIgnoredPlayers.delete(targetKey)
              if (bot && state === 'online' && Object.keys(bot.players || {}).some(name => name.toLowerCase() === targetKey)) {
                const currentName = Object.keys(bot.players).find(name => name.toLowerCase() === targetKey)
                bot.chat('/msg ' + currentName + ' [Guardian] Минута прошла. Наблюдение за тобой снова включено.')
              }
            }
          }, 60000)
          if (resumeTimer.unref) resumeTimer.unref()
        } else {
          pendingUnbanNotices.add(targetKey)
        }
        bot.chat('Игрок ' + targetName + ' разблокирован. Счётчик нарушений сброшен.')
        notifyAdmin('Выполнен ручной разбан игрока ' + targetName + '. Сообщение будет отправлено ему при входе.')
        return
      }
      const releaseMatch = text.match(/^Ai-Pong\s+(?:unblock|release)\s+([A-Za-z0-9_]{3,16})$/i)
      if (releaseMatch) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Эта команда доступна только администратору.'); return }
        const targetName = releaseMatch[1]
        const targetKey = targetName.toLowerCase()
        const saved = returnPositions[targetKey]
        if (!saved) { bot.chat('Для ' + targetName + ' нет сохранённой точки возврата.'); return }
        const safeName = targetName.replace(/[^A-Za-z0-9_]/g, '')
        const dimension = ({ overworld: 'minecraft:overworld', the_nether: 'minecraft:the_nether', the_end: 'minecraft:the_end' })[saved.dimension] || 'minecraft:overworld'
        bot.chat('/execute in ' + dimension + ' run tp ' + safeName + ' ' + Number(saved.x) + ' ' + Number(saved.y) + ' ' + Number(saved.z))
        delete returnPositions[targetKey]
        saveReturnPositions()
        bot.chat('Команда на отмену блокировки отправлена для ' + targetName + '.')
        return
      }
      const trustMatch = text.match(/^Ai-Pong\s+(trust|untrust)\s+([A-Za-z0-9_]{3,16})$/i)
      if (trustMatch) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Эта команда доступна только администратору.'); return }
        const target = trustMatch[2].toLowerCase()
        if (target === config.adminName.toLowerCase() || target === bot.username.toLowerCase()) { bot.chat('Этот аккаунт уже защищён.'); return }
        if (trustMatch[1].toLowerCase() === 'trust') {
          trustedPlayers.add(target)
          saveTrustedPlayers()
          bot.chat(target + ' добавлен в список доверенных.')
        } else {
          trustedPlayers.delete(target)
          saveTrustedPlayers()
          bot.chat(target + ' удалён из списка доверенных.')
        }
        return
      }
      if (/^Ai-Pong\s+trusted\s+list$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Эта команда доступна только администратору.'); return }
        bot.chat('Доверенные: ' + [...trustedPlayers].join(', '))
        return
      }
      if (/^Ai-Pong\s+setblockroom-players$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) {
          bot.chat('Эта команда доступна только администратору.')
          return
        }
        const adminPlayer = bot.players[username]
        const position = adminPlayer && adminPlayer.entity && adminPlayer.entity.position
        if (!position) {
          bot.chat('Не вижу твоего персонажа. Подойди поближе к Guardian и повтори команду.')
          return
        }
        savedPlayerRoom = {
          x: Math.floor(position.x),
          y: Math.floor(position.y),
          z: Math.floor(position.z),
          dimension: bot.game && bot.game.dimension ? bot.game.dimension : 'unknown',
          setBy: username,
          savedAt: new Date().toISOString()
        }
        try {
          fs.mkdirSync(path.dirname(ROOM_FILE), { recursive: true })
          const tempFile = ROOM_FILE + '.tmp'
          fs.writeFileSync(tempFile, JSON.stringify(savedPlayerRoom, null, 2), 'utf8')
          fs.renameSync(tempFile, ROOM_FILE)
        } catch (error) {
          console.error('[Guardian] failed to persist player review room:', error.message)
          bot.chat('Не удалось сохранить комнату на диск: ' + cleanChat(error.message))
          return
        }
        console.log('[Guardian] player review room saved permanently:', JSON.stringify(savedPlayerRoom))
        bot.chat('Комната проверки сохранена постоянно: ' + savedPlayerRoom.x + ' ' + savedPlayerRoom.y + ' ' + savedPlayerRoom.z + '. Guardian запомнит её после перезапуска.')
        return
      }
      if (/^Ai-Pong\s+find\s+my\s+house$/i.test(text)) {
        if (username.toLowerCase() !== config.adminName.toLowerCase()) { bot.chat('Поиск доступен только администратору.'); return }
        const clues = searchNearbyHouseClues()
        const recent = adminTrail.slice(-10)
        const clueText = clues.slice(0, 10).map(v => v.block + ' ' + v.x + ' ' + v.y + ' ' + v.z).join('; ')
        const trailText = recent.map(v => v.x + ' ' + v.y + ' ' + v.z).join('; ')
        if (!clues.length && !recent.length) { bot.chat('Пока нет данных. Guardian начнёт сохранять твои координаты, когда увидит тебя.'); return }
        const answer = await askChatly('Помоги найти дом в Minecraft. Не выдумывай координаты. Блоки рядом: ' + (clueText || 'не найдены') + '. История последних позиций: ' + (trailText || 'пока пусто') + '. Дай осторожную подсказку, какие координаты проверить.', username)
        bot.chat(cleanChat(answer))
        return
      }
      if (/^Ai-Pong$/i.test(text)) {
        bot.chat('На связи! Напиши: Ai-Pong <вопрос>')
        return
      }
      const match = text.match(/^Ai-Pong[,: ]+(.+)$/i)
      if (!match) return
      const question = match[1].trim().slice(0, 500)
      if (!question) return
      const answer = await askChatly(question, username)
      if (bot && bot.player) bot.chat(cleanChat(answer))
    })

    bot.on('kicked', reason => {
      lastError = 'kicked: ' + cleanChat(typeof reason === 'string' ? reason : JSON.stringify(reason))
      console.error('[Guardian]', lastError)
      state = 'offline'
      scheduleReconnect()
    })
    bot.on('error', error => {
      lastError = error.message
      console.error('[Guardian] ' + error.message)
      // Retry even if the socket error does not produce an end event.
      state = 'offline'
      scheduleReconnect()
    })
    bot.on('end', () => {
      if (adminTrailTimer) { clearInterval(adminTrailTimer); adminTrailTimer = null }
      if (monitorTimer) {
        clearInterval(monitorTimer)
        monitorTimer = null
      }
      if (idleTimer) {
        clearInterval(idleTimer)
        idleTimer = null
      }
      observedPlayers.clear()
      bot = null
      if (manualShutdown) {
        state = 'paused'
        console.log('[Guardian] manually paused; automatic reconnect disabled')
        return
      }
      if (idleShutdown) {
        state = 'idle'
        console.log('[Guardian] idle shutdown complete; not reconnecting automatically')
        return
      }
      state = 'offline'
      console.log('[Guardian] disconnected; reconnecting')
      scheduleReconnect()
    })
  } catch (error) {
    state = 'offline'
    lastError = error.message
    console.error('[Guardian] connection error:', error)
    scheduleReconnect()
  }
}

connect()
