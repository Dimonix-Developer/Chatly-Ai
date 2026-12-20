const http = require('node:http')
const mineflayer = require('mineflayer')

const config = {
  host: process.env.MC_HOST || 'Dimonixminecraft.aternos.me',
  port: Number(process.env.MC_PORT || 22774),
  username: process.env.MC_USERNAME || 'Chatly_Guardian',
  version: process.env.MC_VERSION || '1.21.11',
  aiUrl: (process.env.CHATLY_AI_URL || 'https://chatly-ai-cloud.dimasitokhov.workers.dev/v1/chat/completions').replace(/\/$/, ''),
  aiModel: process.env.CHATLY_AI_MODEL || 'glm-4.7-flash',
  adminName: process.env.GUARDIAN_ADMIN || 'Dimonix'
}

let bot = null
let state = 'starting'
let lastError = null
let reconnectTimer = null
let busy = false

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ service: 'Chatly_Guardian', state, minecraft: config.host, username: config.username, lastError }))
  }
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('Chatly Guardian is running.\n')
})
server.listen(process.env.PORT || 3000, '0.0.0.0')

function scheduleReconnect () {
  if (reconnectTimer) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, 15000)
}

function cleanChat (value) {
  return String(value || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 240)
}

async function askChatly (question, player) {
  if (busy) return 'Я ещё обрабатываю предыдущий вопрос. Попробуй немного позже.'
  busy = true
  try {
    const response = await fetch(config.aiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.aiModel,
        messages: [
          { role: 'system', content: 'Ты Chatly Guardian — дружелюбный помощник на Minecraft-сервере. Отвечай по-русски кратко, безопасно и по теме Minecraft. Не утверждай, что можешь банить, телепортировать или видеть скрытые действия игроков. Если данных недостаточно, скажи об этом.' },
          { role: 'user', content: 'Игрок ' + player + ' спрашивает в Minecraft: ' + question }
        ],
        temperature: 0.6,
        max_tokens: 120
      }),
      signal: AbortSignal.timeout(20000)
    })
    if (!response.ok) throw new Error('Chatly AI HTTP ' + response.status)
    const data = await response.json()
    const answer = data.choices?.[0]?.message?.content
    if (!answer) throw new Error('Пустой ответ Chatly AI')
    return cleanChat(answer)
  } catch (error) {
    lastError = error.message
    return 'Сейчас Chatly AI недоступен. Попробуй позже.'
  } finally {
    busy = false
  }
}

function connect () {
  state = 'connecting'
  lastError = null
  try {
    bot = mineflayer.createBot({
      host: config.host,
      port: config.port,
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
      state = 'online'
      console.log('[Guardian] spawned in world')
      // Spectator mode must be granted by a server administrator.
      // Offline-mode usernames are spoofable; this bot never grants privileges.
    })

    bot.on('chat', async (username, message) => {
      if (username === bot.username) return
      const text = String(message || '').trim()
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
      state = 'offline'
      bot = null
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
