'use strict'

const http = require('node:http')
const dns = require('node:dns/promises')
const mineflayer = require('@wp2508/mineflayer')

const config = {
  host: process.env.MC_HOST || 'chatlyserver.mcsh.gg',
  username: process.env.MC_USERNAME || 'chatly_ai',
  version: process.env.MC_VERSION || '26.4.1',
  owner: (process.env.BOT_OWNER || 'Dimonix').toLowerCase(),
  aiUrl: (process.env.CHATLY_AI_URL || 'https://chatly-cloud-api-xvqu.onrender.com/v1/chat/completions').replace(/\/$/, ''),
  aiModel: process.env.CHATLY_AI_MODEL || 'cht-1'
}

let bot = null
let state = 'starting'
let lastError = null
let mode = 'follow'
let moveTimer = null
let reconnectTimer = null
let reconnectDelay = 5000
let aiBusy = false
let lastChatAt = 0

function log (...args) { console.log('[chatly_ai]', ...args) }
function stopMovement () {
  if (!bot) return
  for (const key of ['forward', 'back', 'left', 'right', 'jump', 'sprint']) {
    try { bot.setControlState(key, false) } catch {}
  }
}
function say (message) {
  if (!bot || state !== 'online') return
  const clean = String(message || '').replace(/[\r\n]/g, ' ').slice(0, 180)
  if (clean) bot.chat(clean)
}
function scheduleReconnect () {
  if (reconnectTimer) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, reconnectDelay)
  reconnectDelay = Math.min(reconnectDelay * 1.5, 30000)
}
async function resolveMinecraftServer () {
  const recordName = '_minecraft._tcp.' + config.host.replace(/\.$/, '')
  const records = await dns.resolveSrv(recordName)
  if (!records.length) throw new Error('No SRV records found for ' + recordName)
  const minPriority = Math.min(...records.map(record => record.priority))
  const candidates = records.filter(record => record.priority === minPriority)
  const totalWeight = candidates.reduce((sum, record) => sum + record.weight, 0)
  let selected = candidates[0]
  if (totalWeight > 0) {
    let pick = Math.random() * totalWeight
    for (const record of candidates) {
      pick -= record.weight
      if (pick <= 0) { selected = record; break }
    }
  } else {
    selected = candidates[Math.floor(Math.random() * candidates.length)]
  }
  const targetHost = selected.name.replace(/\.$/, '')
  if (!targetHost || targetHost === '.') throw new Error('Minecraft SRV record has no target host')
  if (!Number.isInteger(selected.port) || selected.port < 1 || selected.port > 65535) {
    throw new Error('Minecraft SRV record contains an invalid port')
  }
  return { host: targetHost, port: selected.port, recordName }
}
async function connect () {
  if (bot) {
    try { bot.removeAllListeners(); bot.quit('Reconnecting') } catch {}
    bot = null
  }
  state = 'resolving'
  log('Looking up Minecraft SRV record for', config.host)
  let target
  try {
    target = await resolveMinecraftServer()
  } catch (error) {
    lastError = 'SRV lookup failed: ' + error.message
    state = 'error'
    log(lastError)
    scheduleReconnect()
    return
  }
  state = 'connecting'
  log('Connecting to', target.host + ':' + target.port, 'resolved through', target.recordName, 'as', config.username)
  try {
    bot = mineflayer.createBot({
      host: target.host,
      port: target.port,
      username: config.username,
      auth: 'offline',
      version: config.version,
      hideErrors: false
    })
  } catch (error) {
    lastError = error.message
    state = 'error'
    log('Create bot failed:', error.message)
    scheduleReconnect()
    return
  }

  bot.once('spawn', () => {
    state = 'online'
    lastError = null
    reconnectDelay = 5000
    mode = 'follow'
    log('Spawned in world')
    say('Привет! Я chatly_ai. Я подключилась и готова играть!')
    startMovementLoop()
  })
  bot.on('kicked', reason => {
    lastError = typeof reason === 'string' ? reason : JSON.stringify(reason)
    log('Kicked:', lastError)
  })
  bot.on('error', error => {
    lastError = error.message
    log('Minecraft error:', error.message)
  })
  bot.on('end', reason => {
    log('Disconnected:', reason || 'connection ended')
    state = 'offline'
    clearInterval(moveTimer)
    moveTimer = null
    stopMovement()
    bot = null
    scheduleReconnect()
  })
  bot.on('chat', (username, message) => {
    if (!username || username.toLowerCase() === config.username.toLowerCase()) return
    const text = String(message || '').trim()
    const lower = text.toLowerCase()
    if (username.toLowerCase() === config.owner) {
      if (/^(chatly_ai[, :]*)?(следуй за мной|иди за мной|follow me)$/i.test(text)) {
        mode = 'follow'; say('Хорошо, иду за тобой.'); return
      }
      if (/^(chatly_ai[, :]*)?(исследуй|гуляй|explore)$/i.test(text)) {
        mode = 'explore'; say('Перехожу в режим исследования.'); return
      }
      if (/^(chatly_ai[, :]*)?(стой|остановись|stop)$/i.test(text)) {
        mode = 'stay'; stopMovement(); say('Остановилась.'); return
      }
      if (/^(chatly_ai[, :]*)?(иди ко мне|ко мне|come here)$/i.test(text)) {
        mode = 'follow'; say('Иду к тебе.'); return
      }
      // Owner messages are sent to Chatly AI even without the "chatly_ai" prefix.
      answerWithChatly(username, text)
      return
    }
    // Other players can address the bot explicitly by its nickname.
    if (lower.startsWith('chatly_ai') || lower.startsWith('chatly ai')) {
      const question = text.replace(/^chatly[_ ]ai[, :]*/i, '').trim()
      if (question) answerWithChatly(username, question)
      else say('Я здесь! Напиши: chatly_ai исследуй, следуй за мной или стой.')
    }
  })
}
function startMovementLoop () {
  clearInterval(moveTimer)
  moveTimer = setInterval(() => {
    if (!bot || state !== 'online' || !bot.entity) return
    if (mode === 'stay') { stopMovement(); return }
    const owner = bot.players?.[config.owner]?.entity
    if (mode === 'follow' && owner?.position) {
      const distance = bot.entity.position.distanceTo(owner.position)
      if (distance > 4) {
        bot.lookAt(owner.position.offset(0, 1, 0), true).catch(() => {})
        bot.setControlState('forward', distance > 5)
        bot.setControlState('sprint', distance > 10)
        bot.setControlState('jump', false)
      } else {
        stopMovement()
      }
      return
    }
    if (mode === 'explore') {
      if (Math.random() < 0.18) {
        const yaw = bot.entity.yaw + (Math.random() - 0.5) * 2.4
        bot.look(yaw, 0, true).catch(() => {})
      }
      bot.setControlState('forward', true)
      bot.setControlState('sprint', false)
      bot.setControlState('jump', Math.random() < 0.08)
    }
  }, 350)
}
async function answerWithChatly (username, question) {
  if (aiBusy || Date.now() - lastChatAt < 2500) return
  aiBusy = true
  lastChatAt = Date.now()
  try {
    const response = await fetch(config.aiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.aiModel,
        messages: [
          { role: 'system', content: 'Ты Chatly AI, дружелюбный помощник внутри Minecraft. Отвечай по-русски кратко, максимум 1-2 предложения. Не утверждай, что видишь то, чего бот не наблюдает.' },
          { role: 'user', content: username + ': ' + question }
        ],
        max_tokens: 100,
        temperature: 0.7
      }),
      signal: AbortSignal.timeout(12000)
    })
    if (!response.ok) throw new Error('Chatly API HTTP ' + response.status)
    const data = await response.json()
    const answer = data.choices?.[0]?.message?.content || 'Пока не получилось придумать ответ.'
    say(username + ', ' + String(answer).replace(/\s+/g, ' ').slice(0, 140))
  } catch (error) {
    log('Chatly AI request failed:', error.message)
    say(username + ', сейчас ИИ временно недоступна.')
  } finally {
    aiBusy = false
  }
}

const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200)
    res.end(JSON.stringify({
      service: 'Chatly AI Player',
      bot: config.username,
      state,
      mode,
      server: config.host,
      connection: 'DNS SRV (_minecraft._tcp)',
      version: config.version,
      lastError
    }))
    return
  }
  res.writeHead(404)
  res.end(JSON.stringify({ error: 'not found' }))
})
const port = Number(process.env.PORT || 3000)
server.listen(port, '0.0.0.0', () => log('Health server listening on', port))
connect()

process.on('SIGTERM', () => {
  state = 'stopping'
  clearInterval(moveTimer)
  clearTimeout(reconnectTimer)
  stopMovement()
  try { bot?.quit('Service stopping') } catch {}
  server.close(() => process.exit(0))
})
