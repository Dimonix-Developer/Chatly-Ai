'use strict'

const http = require('node:http')
const dns = require('node:dns/promises')
// Apply the Minecraft 26.4.1 chunk compatibility patch before Mineflayer loads.
const fs = require('node:fs')
const path = require('node:path')
const chunkRoot = path.dirname(require.resolve('prismarine-chunk'))
const columnFile = path.join(chunkRoot, 'src/pc/1.18/ChunkColumn.js')
const sectionFile = path.join(chunkRoot, 'src/pc/common/PaletteChunkSection.js')

try {
  let column = fs.readFileSync(columnFile, 'utf8')
  column = column.replace(
    "const hasFluidCount = mcData.version['>=']('26.1')",
    'const hasFluidCount = true'
  )
  fs.writeFileSync(columnFile, column)

  let section = fs.readFileSync(sectionFile, 'utf8')
  section = section.replaceAll('\\n', '\n')
  // Confirm the Minecraft 26.x section reader consumes both u16 counters.
  section = section.replace(/const solidBlockCount = smartBuffer\.readInt16BE\(\)\s+let fluidCount\s+if \(hasFluidCount\) \{\s+fluidCount = smartBuffer\.readInt16BE\(\)\s+\}/, 'const solidBlockCount = smartBuffer.readInt16BE()\\n      const fluidCount = smartBuffer.readInt16BE()')
  if (!/const solidBlockCount = smartBuffer\.readInt16BE\(\)\s+const fluidCount = smartBuffer\.readInt16BE\(\)/.test(section)) throw new Error('fluidCount parser patch was not applied')
  const biomeFile = path.join(chunkRoot, 'src/pc/common/PaletteBiome.js')
  let biome = fs.readFileSync(biomeFile, 'utf8')
  biome = biome.replace('return (pos.y << 4) | (pos.z << 2) | pos.x', 'return (pos.y << 8) | (pos.z << 4) | pos.x')
  biome = biome.replaceAll('capacity: constants.BIOME_SECTION_VOLUME', 'capacity: constants.BLOCK_SECTION_VOLUME')
  biome = biome.replaceAll('maxBits: constants.MAX_BITS_PER_BIOME', 'maxBits: 8')
  biome = biome.replace('bitsPerValue: bitsPerBiome,', 'bitsPerValue: Math.max(4, bitsPerBiome),')
  fs.writeFileSync(biomeFile, biome)
  const constantsFile = path.join(chunkRoot, 'src/pc/common/constants.js')
  let constants = fs.readFileSync(constantsFile, 'utf8')
  constants = constants.replace('const BIOME_SECTION_VOLUME = BLOCK_SECTION_VOLUME / (4 * 4 * 4) | 0', 'const BIOME_SECTION_VOLUME = BLOCK_SECTION_VOLUME')
  constants = constants.replace('const MIN_BITS_PER_BIOME = 1', 'const MIN_BITS_PER_BIOME = 4')
  constants = constants.replace('const MAX_BITS_PER_BIOME = 3', 'const MAX_BITS_PER_BIOME = 8')
  fs.writeFileSync(constantsFile, constants)
  column = column.replace(/function toBiomePos\s*\(pos, minY\) \{\s+return \{ x: pos\.x >> 2, y: \(\(pos\.y - minY\) & 0xF\) >> 2, z: pos\.z >> 2 \}\s+\}/, 'function toBiomePos (pos, minY) { return { x: pos.x, y: (pos.y - minY) & 0xF, z: pos.z } }')
  fs.writeFileSync(columnFile, column)
  // Minecraft 26.x adds a second u16 fluid counter after solidBlockCount.
  // Normalize both the original conditional reader and any partially patched form
  // to exactly one declaration, and always consume the counter on 26.4.1.
  section = section.replace(
    /const solidBlockCount = smartBuffer\.readInt16BE\(\)\s+const fluidCount = smartBuffer\.readInt16BE\(\)\s+let fluidCount\s+if \(hasFluidCount\) \{\s+fluidCount = smartBuffer\.readInt16BE\(\)\s+\}/,
    'const solidBlockCount = smartBuffer.readInt16BE()\n      const fluidCount = smartBuffer.readInt16BE()'
  )
  section = section.replace(
    /const solidBlockCount = smartBuffer\.readInt16BE\(\)\s+let fluidCount\s+if \(hasFluidCount\) \{\s+fluidCount = smartBuffer\.readInt16BE\(\)\s+\}/,
    'const solidBlockCount = smartBuffer.readInt16BE()\n      const fluidCount = smartBuffer.readInt16BE()'
  )
  section = section.replace(
    'if (bitsPerBlock > 16) throw new Error(\`Bits per block is too big: \${bitsPerBlock}\`)',
    'if (bitsPerBlock > Math.max(16, maxBitsPerBlock)) throw new Error(\`Bits per block is too big: \${bitsPerBlock}\`)'
  )
  fs.writeFileSync(sectionFile, section)
  console.log('[chatly_ai] Applied Minecraft 26.4.1 chunk parser compatibility patch')
} catch (error) {
  console.error('[chatly_ai] Chunk parser patch failed:', error.message)
  throw error
}

let mineflayer = null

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
let reconnectNotBefore = 0
let connectInProgress = false
let aiBusy = false
let lastChatAt = 0
const conversationHistory = new Map()
const lastQuestionByUser = new Map()
let lastLookAt = 0
let idleLookUntil = 0
let survivalTimer = null
let survivalBusy = false
let mcData = null
let pathfinderApi = null
let lastSurvivalActionAt = 0
let survivalTask = 'подготовка к выживанию'
let nextExploreAt = 0
let lastFailedTarget = new Map()
let woodTaskToken = 0
let followingEntity = null
let huntTaskToken = 0
let lastMobSearchTarget = null
let mobSearchRegion = 0
let mobSearchActive = false
let homeMemory = null
let homeReturnTask = false
const protectedHomes = []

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
  const wait = Math.max(reconnectDelay, reconnectNotBefore - Date.now(), 5000)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, wait)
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
  if (connectInProgress) return
  connectInProgress = true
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
    connectInProgress = false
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
    connectInProgress = false
    scheduleReconnect()
    return
  }
  const thisBot = bot
  connectInProgress = false

  try {
    pathfinderApi = require('mineflayer-pathfinder')
    bot.loadPlugin(pathfinderApi.pathfinder)
  } catch (error) { log('Pathfinder plugin load failed:', error.message) }

  bot.once('spawn', () => {
    state = 'online'
    lastError = null
    reconnectDelay = 5000
    mode = 'survival'
    try {
      if (!pathfinderApi) pathfinderApi = require('mineflayer-pathfinder')
      if (!mcData) mcData = require('minecraft-data')(config.version)
      if (bot.pathfinder) {
        const movements = new pathfinderApi.Movements(bot, mcData)
        movements.allowSprinting = true
        // Navigate around chests, walls and furniture; never break blocks to force a route.
        movements.canDig = false
        // Let the pathfinder use doors as passages instead of treating them as walls.
        movements.canOpenDoors = true
        bot.pathfinder.setMovements(movements)
        log('Pathfinder door handling enabled; block breaking remains disabled')
        log('Survival pathfinder ready')
      } else {
        log('Pathfinder plugin is not ready yet')
      }
    } catch (error) { log('Pathfinder setup failed:', error.message) }
    log('Spawned in world')
    // Do not send an unsolicited greeting on every spawn/reconnect.
    startMovementLoop()
    startSurvivalLoop()
  })
  bot.on('kicked', reason => {
    lastError = typeof reason === 'string' ? reason : JSON.stringify(reason)
    log('Kicked:', lastError)
    if (/duplicate_login/i.test(lastError)) {
      // Render may briefly overlap old/new instances during a deploy. Avoid a rapid
      // reconnect loop that would repeatedly kick the instance already online.
      reconnectNotBefore = Date.now() + 60000
      reconnectDelay = Math.max(reconnectDelay, 15000)
    }
    // A kick should trigger a reconnect even if the socket never emits "end".
    scheduleReconnect()
  })
  bot.on('error', error => {
    lastError = error.message
    log('Minecraft error:', error.message)
  })
  bot.on('end', reason => {
    if (bot !== thisBot) return
    log('Disconnected:', reason || 'connection ended')
    state = 'offline'
    clearInterval(moveTimer)
    clearInterval(survivalTimer)
    moveTimer = null
    survivalTimer = null
    stopMovement()
    bot = null
    scheduleReconnect()
  })
  bot.on('physicsTick', () => {
    rememberOwnerHomeFromDoor()
    openDoorAhead().catch(error => log('Door interaction failed:', error.message))
  })
  bot.on('chat', (username, message) => {
    if (!username || username.toLowerCase() === config.username.toLowerCase()) return
    const text = String(message || '').trim()
    const lower = text.toLowerCase()
    log('Chat received:', JSON.stringify(username), JSON.stringify(text))
    if (username.toLowerCase() === config.owner) {
      const ownerCommand = text
        .replace(/^chatly[_ ]ai[, :]*/i, '')
        .replace(/^(?:пожалуйста[, ]*|ну[, ]*)/i, '')
        .trim()
      log('Owner command:', JSON.stringify(ownerCommand))
      const mobSearch = parseMobSearchTarget(ownerCommand)
      const continueMobSearch = !!lastMobSearchTarget && isMobSearchContinuation(ownerCommand) && (!mobSearch || mobSearch.names[0] === lastMobSearchTarget.names[0])
      if (continueMobSearch && mobSearchActive) {
        mobSearchRegion = Math.min(mobSearchRegion + 1, 6)
        survivalTask = 'расширяю поиск: ' + lastMobSearchTarget.label + ', район ' + (mobSearchRegion + 1)
        say('Хорошо, попробую найти ' + lastMobSearchTarget.label + ' в другом районе. Отойду подальше и продолжу искать.')
        return
      }
      if (mobSearch || continueMobSearch) {
        const target = mobSearch || lastMobSearchTarget
        if (mobSearch) lastMobSearchTarget = mobSearch
        if (mobSearch && !continueMobSearch) mobSearchRegion = 0
        else mobSearchRegion = Math.min(mobSearchRegion + 1, 6)
        mode = 'stay'
        followingEntity = null
        woodTaskToken++
        huntTaskToken++
        try { bot.stopDigging() } catch {}
        const token = huntTaskToken
        try { bot.pathfinder?.setGoal(null) } catch {}
        stopMovement()
        mobSearchActive = true
        survivalTask = 'ищу моба: ' + target.label + (mobSearchRegion ? ' в другом районе' : '')
        say(mobSearch ? 'Хорошо, ищу ' + target.label + '. Осмотрю окрестности и подойду, когда найду.' : 'Хорошо, попробую в другом районе. Продолжаю искать ' + target.label + '.')
        findMobForOwner(target, token).catch(error => {
          log('Mob search failed:', error.message)
          if (token === huntTaskToken) say('Пока не получилось найти ' + target.label + '. Продолжу искать позже.')
        }).finally(() => {
          if (token === huntTaskToken) mobSearchActive = false
        })
        return
      }
      const woodRequest = /(?:добудь|добывай|добыть|собери|собрать|наруби|нарубать)/i.test(ownerCommand) && /(?:дерев|древесин|бревн)/i.test(ownerCommand)
      // A statement about the player's location is conversation, not a command
      // to claim that the bot is home or to overwrite the saved home position.
      if (/^(?:я|мы)\s+(?:уже\s+)?дома[.!? ]*$/i.test(ownerCommand)) {
        say('Поняла, ты дома. Я не буду путать твоё местоположение со своим. Скажи, если нужно подойти к тебе.')
        return
      }
      // "Иди домой" always uses the canonical saved home; it never learns a new one.
      if (/^(?:(?:пожалуйста|ну)[, ]*)?(?:иди|возвращайся|вернись|пойдём|пойдем)\s+(?:домой|к\s+нам|к\s+нашему\s+дому)[.!? ]*$/i.test(ownerCommand) ||
          /^(?:иди|возвращайся|вернись)\s+в\s+(?:наш|мой)\s+дом[.!? ]*$/i.test(ownerCommand)) {
        if (!homeMemory) {
          say('Я пока не знаю координаты нашего дома. Покажи его и скажи: «запомни, это наш дом».')
          return
        }
        if (homeMemory.dimension && bot.game?.dimension && homeMemory.dimension !== bot.game.dimension) {
          say('Наш дом сохранён в другом измерении. Сейчас я не могу проложить туда путь.')
          return
        }
        mode = 'stay'
        followingEntity = null
        homeReturnTask = true
        woodTaskToken++
        huntTaskToken++
        try { bot.stopDigging() } catch {}
        try { bot.pathfinder?.setGoal(null) } catch {}
        stopMovement()
        survivalTask = 'возвращаюсь к сохранённому дому'
        say('Хорошо, иду домой.')
        const goal = new pathfinderApi.goals.GoalNear(homeMemory.x, homeMemory.y, homeMemory.z, 2)
        gotoGoal(goal, 120000).then(() => {
          if (!homeReturnTask || !bot?.entity) return
          homeReturnTask = false
          mode = 'stay'
          survivalTask = 'вернулась к сохранённому дому'
          say('Я дома.')
          log('Reached saved home coordinates:', homeMemory)
        }).catch(error => {
          homeReturnTask = false
          try { bot?.pathfinder?.setGoal(null) } catch {}
          stopMovement()
          survivalTask = 'не удалось дойти до сохранённого дома'
          log('Return home failed:', error.message, homeMemory)
          say('Не получилось дойти до дома: путь пока недоступен. Координаты дома я не меняла.')
        })
        return
      }
      const mentionsHome = /дом(?:а|ик)?/i.test(ownerCommand)
      const asksToRememberHome = mentionsHome &&
        !/(?:построй|строй|построить|строить|сделай|возведи)/i.test(ownerCommand) &&
        /(?:запомни|запоминай|запомнить|это|вот|наш|мой|тут|здесь|наше место|стой|оставайся|не ломай)/i.test(ownerCommand)
      if (asksToRememberHome) {
        const ownerPosition = findOwnerEntity()?.position
        const p = ownerPosition || bot.entity?.position
        if (p) {
          homeMemory = { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z), dimension: bot.game?.dimension || 'unknown', savedAt: Date.now(), radius: 18 }
          protectedHomes.push(homeMemory)
          while (protectedHomes.length > 20) protectedHomes.shift()
          mode = 'stay'
          followingEntity = null
          woodTaskToken++
          try { bot.stopDigging() } catch {}
          try { bot.pathfinder?.setGoal(null) } catch {}
          stopMovement()
          survivalTask = 'остаюсь у сохранённого дома и не ломаю блоки'
          log('Saved home and entered protected stay mode from', ownerPosition ? 'owner position' : 'bot position', homeMemory)
          say(/не\s+ломай/i.test(ownerCommand) ? 'Хорошо, не ломаю. Больше не буду.' : 'Хорошо, запомнила наш дом. Не буду его ломать.')
        } else {
          say('Сейчас не могу определить координаты дома.')
        }
        return
      }
      if (/(?:где|покажи|найди).*(?:наш|мой)?\s*дом|(?:наш|мой)\s+дом/i.test(ownerCommand) && homeMemory) {
        say('Наш дом находится на координатах ' + homeMemory.x + ', ' + homeMemory.y + ', ' + homeMemory.z + '.')
        return
      }
      if (woodRequest || /^(?:дерево|древесину|брёвна|бревна)$/i.test(ownerCommand)) {
        mode = 'survival'
        followingEntity = null
        survivalTask = 'по команде Dimonix добываю древесину'
        say('Хорошо, иду добывать древесину.')
        collectNearbyLogs(16).then(found => {
          if (found) {
            survivalTask = 'собрала древесину; проверяю следующие задачи'
            say('Собрала несколько брёвен. Проверяю, что ещё нужно для выживания.')
          } else if (bot?.entity) {
            say('Рядом не вижу подходящего дерева. Осмотрюсь и продолжу искать.')
            startExploreRoute()
          }
        }).catch(error => {
          log('Manual wood command failed:', error.message)
          say('Не получилось добыть это бревно. Попробую подойти с другой стороны.')
        })
        return
      }
      if (/(?:построй|строй|построить|строить|помоги|помогай|сделай)/i.test(ownerCommand) && /(?:дом|домик|убежищ)/i.test(ownerCommand) ||
          /^(?:дом|домик|убежище)\s+(?:построй|строй)/i.test(ownerCommand)) {
        mode = 'survival'
        followingEntity = null
        survivalTask = 'готовлюсь построить дом'
        say('Хорошо, начинаю строить дом. Сначала проверю материалы и место для постройки.')
        buildSimpleHouse().catch(error => {
          log('Manual house command failed:', error.message)
          say('При строительстве возникла ошибка. Попробую продолжить выживание.')
        })
        return
      }
      if (/^(?:а\s+)?(?:статус|что делаешь|что ты делаешь|как дела|инвентарь)[?!., ]*$/i.test(text.trim())) {
        const items = bot.inventory.items().slice(0, 10).map(item => item.name + ' x' + item.count).join(', ') || 'пока пусто'
        say('Сейчас: ' + survivalTask + '. Здоровье ' + Math.round(bot.health) + '/20, сытость ' + bot.food + '/20. В инвентаре: ' + items)
        return
      }
      if (/^(chatly_ai[, :]*)?(выживай|играй сам|играй самостоятельно|survival)$/i.test(text)) {
        mode = 'survival'; say('Перехожу в самостоятельное выживание. Буду собирать ресурсы и готовить инструменты.'); return
      }
      if (/^(chatly_ai[, :]*)?(следуй за мной|иди за мной|follow me)$/i.test(text)) {
        mode = 'follow'; followingEntity = null; try { bot.pathfinder?.setGoal(null) } catch {}; say('Хорошо, теперь иду прямо за тобой.'); return
      }
      if (/^(chatly_ai[, :]*)?(исследуй|гуляй|explore)$/i.test(text)) {
        mode = 'explore'; say('Перехожу в режим исследования.'); return
      }
      if (/^(chatly_ai[, :]*)?(стой|остановись|стоп|хватит|прекрати|stop)$/i.test(text)) {
        homeReturnTask = false
        mode = 'stay'
        followingEntity = null
        woodTaskToken++
        huntTaskToken++
        mobSearchActive = false
        try { bot.stopDigging() } catch {}
        try { bot.pathfinder?.setGoal(null) } catch {}
        stopMovement()
        say('Остановилась. Больше ничего не делаю.')
        return
      }
      if (/^(chatly_ai[, :]*)?(иди ко мне|ко мне|come here)$/i.test(text)) {
        mode = 'follow'; followingEntity = null; try { bot.pathfinder?.setGoal(null) } catch {}; say('Иду к тебе.'); return
      }
      // A conversation with the owner must never leave autonomous survival running.
      // Pause movement/mining before answering questions, so a factual chat message
      // cannot coincide with the planner choosing a resource block near a house.
      mode = 'stay'
      followingEntity = null
      woodTaskToken++
      try { bot.stopDigging() } catch {}
      try { bot.pathfinder?.setGoal(null) } catch {}
      stopMovement()
      survivalTask = 'остановилась, чтобы поговорить с Dimonix'
      log('Paused autonomous survival for owner conversation')
      // Owner messages are sent to Chatly AI even without the "chatly_ai" prefix.
      answerWithChatly(username, text)
      return
    }
    // Other players can address the bot by name or ask a direct question.
    const addressed = lower.startsWith('chatly_ai') || lower.startsWith('chatly ai')
    const looksLikeQuestion = /[?？]$/.test(text) ||
      /^(?:кто|что|где|когда|почему|зачем|как|сколько|можешь|можно|ты|тебе|твой|твоя|твои|помоги|сделай|построй|пойд[её]шь|будешь)\b/i.test(text)
    if (addressed || looksLikeQuestion) {
      const question = addressed ? text.replace(/^chatly[_ ]ai[, :]*/i, '').trim() : text
      if (question) answerWithChatly(username, question)
      else say('Я здесь! Что хочешь узнать?')
    }
  })
}
const MOB_SEARCH_TARGETS = [
  { label: 'овцу', names: ['sheep'], words: /овц|овеч/iu },
  { label: 'свинью', names: ['pig'], words: /свин/iu },
  { label: 'корову', names: ['cow'], words: /коров/iu },
  { label: 'курицу', names: ['chicken'], words: /куриц|кур(?!сор)/iu },
  { label: 'лошадь', names: ['horse'], words: /лошад/iu },
  { label: 'осла', names: ['donkey'], words: /ос[её]л/iu },
  { label: 'мула', names: ['mule'], words: /мул/iu },
  { label: 'волка', names: ['wolf'], words: /волк|волка|волку/iu },
  { label: 'кошку', names: ['cat'], words: /кошк/iu },
  { label: 'попугая', names: ['parrot'], words: /попуга/iu },
  { label: 'кролика', names: ['rabbit'], words: /кролик|кролика/iu },
  { label: 'черепаху', names: ['turtle'], words: /черепах/iu },
  { label: 'лису', names: ['fox'], words: /лис/iu },
  { label: 'пчелу', names: ['bee'], words: /пчел|пчелу/iu },
  { label: 'аксолотля', names: ['axolotl'], words: /аксолотл/iu },
  { label: 'лам', names: ['llama'], words: /лам/iu },
  { label: 'верблюда', names: ['camel'], words: /верблюд/iu },
  { label: 'деревенского жителя', names: ['villager'], words: /жител|деревенск/iu },
  { label: 'железного голема', names: ['iron_golem'], words: /голем/iu },
  { label: 'зомби', names: ['zombie'], words: /зомб/iu },
  { label: 'скелета', names: ['skeleton'], words: /скелет/iu },
  { label: 'крипера', names: ['creeper'], words: /крипер/iu },
  { label: 'эндермена', names: ['enderman'], words: /эндермен/iu },
  { label: 'паука', names: ['spider'], words: /паук|паука/iu }
]
function parseMobSearchTarget (command) {
  const asksToSearch = /(?:^|\s)(?:найди|отыщи|поищи|ищи)(?=\s|$|[,!?])/i.test(command)
  if (!asksToSearch) return null
  const explicitTarget = MOB_SEARCH_TARGETS.find(target => target.words.test(command))
  if (explicitTarget) return explicitTarget
  if (lastMobSearchTarget && /(?:её|ее|его|ей|это|туда|да)/i.test(command)) return lastMobSearchTarget
  return null
}
function isMobSearchContinuation (command) {
  return /(?:попробуй|давай|продолжай|ищи|поищи|найди|отыщи)/iu.test(command) &&
    /(?:друг(?:ом|ой|ую)\s+(?:район|мест|лес)|район|лес|месте|подальше|дальше|ещ[её]|продолж)/iu.test(command)
}
function nearestLoadedMob (names) {
  if (!bot?.entity) return null
  let nearest = null
  let nearestDistance = Infinity
  for (const entity of Object.values(bot.entities || {})) {
    if (!entity || entity === bot.entity || entity.type !== 'mob' || !names.includes(entity.name) || !entity.position) continue
    const distance = bot.entity.position.distanceTo(entity.position)
    if (distance < nearestDistance) {
      nearest = entity
      nearestDistance = distance
    }
  }
  return nearest ? { entity: nearest, distance: nearestDistance } : null
}
async function findMobForOwner (target, token) {
  if (!bot?.entity || !bot.pathfinder || !pathfinderApi) throw new Error('Навигация пока не готова')
  const maxSearchMs = 180000
  const startedAt = Date.now()
  let announcedSearch = false
  if (isBotInsideHome()) {
    say('Сначала выйду из дома через дверь, потом продолжу поиск.')
    const exited = await exitHomeThroughDoor()
    if (!exited) {
      survivalTask = 'не удалось найти безопасный выход из дома'
      say('Не получилось найти проходимую дверь. Я не буду ломать дом.')
      return
    }
  }
  while (Date.now() - startedAt < maxSearchMs && token === huntTaskToken && bot && state === 'online') {
    const found = nearestLoadedMob(target.names)
    if (found) {
      const entity = found.entity
      say('Нашла ' + target.label + ' примерно в ' + Math.round(found.distance) + ' блоках. Иду к ней.')
      survivalTask = 'иду к найденной цели: ' + target.label
      try {
        await gotoGoal(new pathfinderApi.goals.GoalNear(
          Math.floor(entity.position.x), Math.floor(entity.position.y), Math.floor(entity.position.z), 2
        ), 60000)
      } catch (error) {
        log('Could not reach mob target:', error.message)
      }
      if (token !== huntTaskToken || !bot || state !== 'online') return
      const stillThere = bot.entities?.[entity.id]
      if (stillThere && stillThere.position && bot.entity.position.distanceTo(stillThere.position) <= 5) {
        say('Я рядом, нашла ' + target.label + '.')
        survivalTask = 'нашла ' + target.label
        return
      }
      say('Цель убежала или пропала из виду. Продолжаю поиск.')
    } else {
      if (!announcedSearch) {
        say('Пока не вижу ' + target.label + ' поблизости. Исследую местность.')
        announcedSearch = true
      }
      const p = bot.entity.position
      const angle = Math.random() * Math.PI * 2
      // Use short, reachable exploration hops. Large GoalXZ searches can make
      // Pathfinder spend too long calculating and leave the bot at the doorway.
      const searchRadius = 8 + Math.min(mobSearchRegion, 6) * 8
      const x = Math.floor(p.x + Math.cos(angle) * searchRadius)
      const z = Math.floor(p.z + Math.sin(angle) * searchRadius)
      try {
        const searchGoal = new pathfinderApi.goals.GoalNear(
          x, Math.floor(p.y), z, 5
        )
        await gotoGoal(searchGoal, 14000)
      } catch (error) {
        log('Mob search exploration hop failed; trying another direction:', error.message)
        try { bot.pathfinder?.setGoal(null) } catch {}
        stopMovement()
        await new Promise(resolve => setTimeout(resolve, 1800))
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1200))
  }
  if (token === huntTaskToken && bot && state === 'online') {
    try { bot.pathfinder?.setGoal(null) } catch {}
    survivalTask = 'поиск не дал результата: ' + target.label
    say('Я обыскала доступную местность, но пока не нашла ' + target.label + '. Возможно, нужно исследовать дальше.')
  }
}

function findOwnerEntity () {
  if (!bot?.players) return null
  const entry = Object.entries(bot.players).find(([name]) => name.toLowerCase() === config.owner)
  return entry?.[1]?.entity || null
}
let lastDoorInteractionAt = 0
let doorExitBusy = false
let followExitBusy = false
let lastOwnerHomeScanAt = 0
let lastOwnerPositionForHome = null
function rememberOwnerHomeFromDoor () {
  if (!bot?.entity || !mcData || Date.now() - lastOwnerHomeScanAt < 2500) return
  lastOwnerHomeScanAt = Date.now()
  const owner = findOwnerEntity()
  if (!owner?.position) return
  const doorIds = Object.keys(mcData.blocksByName)
    .filter(name => /_door$/.test(name))
    .map(name => mcData.blocksByName[name]?.id)
    .filter(id => id !== undefined)
  if (!doorIds.length) return
  const doors = bot.findBlocks({ matching: doorIds, maxDistance: 6, count: 16, point: owner.position })
  const nearbyDoor = doors
    .map(pos => bot.blockAt(pos))
    .filter(block => block && /_door$/.test(block.name) && !/iron_door$/.test(block.name))
    .map(block => ({ block, distance: owner.position.distanceTo(block.position.offset(0.5, 0.5, 0.5)) }))
    .filter(entry => entry.distance <= 4.5)
    .sort((a, b) => a.distance - b.distance)[0]
  if (!nearbyDoor) {
    lastOwnerPositionForHome = owner.position.clone()
    return
  }
  const door = nearbyDoor.block
  const anchor = { x: Math.round(door.position.x), y: Math.round(door.position.y), z: Math.round(door.position.z), dimension: bot.game?.dimension || 'unknown', savedAt: Date.now(), radius: 20, source: 'owner-near-door' }
  const alreadyKnown = [...protectedHomes, ...(homeMemory ? [homeMemory] : [])].some(home => Math.hypot(home.x - anchor.x, home.z - anchor.z) <= 8)
  if (!alreadyKnown) {
    protectedHomes.push(anchor)
    while (protectedHomes.length > 30) protectedHomes.shift()
    log('Protected a possible home entrance because Dimonix approached its door (saved home unchanged):', anchor)
  }
  lastOwnerPositionForHome = owner.position.clone()
}
async function openDoorAhead () {
  if (doorExitBusy || !bot?.entity || state !== 'online' || !bot.pathfinder || mode === 'stay') return false
  if (Date.now() - lastDoorInteractionAt < 1200) return false
  let moving = false
  try { moving = bot.pathfinder.isMoving() } catch {}
  if (!moving && !bot.getControlState('forward')) return false

  // Only interact with a door that is genuinely in front of the bot's heading.
  const yaw = bot.entity.yaw
  const forward = { x: -Math.sin(yaw), z: -Math.cos(yaw) }
  const origin = bot.entity.position
  const ids = Object.keys(mcData?.blocksByName || {})
    .filter(name => /_door$/.test(name) && !/iron_door$/.test(name))
    .map(name => mcData.blocksByName[name]?.id)
    .filter(id => id !== undefined)
  const positions = bot.findBlocks({ matching: ids, maxDistance: 3, count: 12, point: origin })
  const doors = positions.map(pos => bot.blockAt(pos)).filter(block => block && /_door$/.test(block.name) && !/iron_door$/.test(block.name))
  const candidate = doors.map(block => {
    const center = block.position.offset(0.5, 0.5, 0.5)
    const dx = center.x - origin.x
    const dz = center.z - origin.z
    const distance = Math.hypot(dx, dz)
    const dot = distance ? (dx * forward.x + dz * forward.z) / distance : -1
    return { block, distance, dot }
  }).filter(item => item.distance >= 0.35 && item.distance <= 2.7 && item.dot >= 0.72)
    .sort((a, b) => a.distance - b.distance)[0]
  if (!candidate) return false

  let door = candidate.block
  const props = door.getProperties?.() || {}
  if (props.half === 'upper') {
    const lower = bot.blockAt(door.position.offset(0, -1, 0))
    if (lower?.name === door.name) door = lower
  }
  const current = door.getProperties?.() || {}
  if (current.open === true || current.open === 'true') return false
  try {
    lastDoorInteractionAt = Date.now()
    await bot.activateBlock(door)
    log('Opened wooden door directly ahead:', door.name, door.position, { distance: candidate.distance, dot: candidate.dot })
    return true
  } catch (error) {
    log('Could not open door directly ahead:', error.message)
    return false
  }
}

function isBotInsideHome () {
  if (!bot?.entity) return false
  const p = bot.entity.position
  let blockedSides = 0
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const feet = bot.blockAt(p.offset(dx, 0, dz))
    const head = bot.blockAt(p.offset(dx, 1, dz))
    if (feet && head && feet.boundingBox !== 'empty' && head.boundingBox !== 'empty') blockedSides++
  }
  return blockedSides >= 3 || inspectPossibleBuild(p).isHouse
}

async function exitHomeThroughDoor () {
  if (!bot?.entity || !bot.pathfinder || !pathfinderApi || !mcData) return false
  if (doorExitBusy) return false
  doorExitBusy = true
  try {
    const doorIds = Object.keys(mcData.blocksByName)
      .filter(name => /_door$/.test(name) && !/iron_door$/.test(name))
      .map(name => mcData.blocksByName[name]?.id)
      .filter(id => id !== undefined)
    const doorPositions = bot.findBlocks({ matching: doorIds, maxDistance: 18, count: 32, point: bot.entity.position })
    const candidates = []
    for (const pos of doorPositions) {
      let door = bot.blockAt(pos)
      if (!door || !/_door$/.test(door.name) || /iron_door$/.test(door.name)) continue
      const props = door.getProperties?.() || {}
      if (props.half === 'upper') {
        const lower = bot.blockAt(door.position.offset(0, -1, 0))
        if (lower?.name === door.name) door = lower
      }
      const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => {
        const side = door.position.offset(dx, 0, dz)
        const feet = bot.blockAt(side)
        const head = bot.blockAt(side.offset(0, 1, 0))
        const floor = bot.blockAt(side.offset(0, -1, 0))
        const clear = feet && head && floor &&
          feet.boundingBox === 'empty' && head.boundingBox === 'empty' &&
          floor.boundingBox !== 'empty'
        return clear ? { dx, dz, side, distance: bot.entity.position.distanceTo(side) } : null
      }).filter(Boolean).sort((a, b) => a.distance - b.distance)
      // A doorway only connects the two sides along the door's facing axis.
      // The perpendicular pair is beside the frame/wall and can make the bot
      // "complete" a route without ever crossing the actual doorway.
      const facing = props.facing
      const axis = facing === 'north' ? [0, -1]
        : facing === 'south' ? [0, 1]
          : facing === 'east' ? [1, 0]
            : facing === 'west' ? [-1, 0] : null
      if (!axis) continue
      const entry = sides.find(side => side.dx === axis[0] && side.dz === axis[1])
      const exit = sides.find(side => side.dx === -axis[0] && side.dz === -axis[1])
      if (entry && exit) {
        const [nearSide, farSide] = entry.distance <= exit.distance ? [entry, exit] : [exit, entry]
        candidates.push({ door, sides: [nearSide, farSide], facing })
      }
    }
    candidates.sort((a, b) => a.sides[0].distance - b.sides[0].distance)
    if (!candidates.length) {
      log('Safe home exit: no reachable-looking wooden door found within 18 blocks')
      return false
    }

    // Approach the nearest clear side first; then explicitly open the door and
    // path to the opposite side. Never dig, push forward blindly, or break furniture.
    for (const candidate of candidates.slice(0, 5)) {
      const [insideSide, outsideSide] = candidate.sides
      try {
        bot.pathfinder.setGoal(null)
        stopMovement()
        log('Door exit route:', {
          facing: candidate.facing,
          approach: insideSide.side,
          destination: outsideSide.side,
          botPosition: bot.entity.position
        })
        await gotoGoal(new pathfinderApi.goals.GoalNear(
          Math.floor(insideSide.side.x), Math.floor(insideSide.side.y), Math.floor(insideSide.side.z), 1
        ), 18000)

        let door = bot.blockAt(candidate.door.position) || candidate.door
        let properties = door.getProperties?.() || {}
        if (!(properties.open === true || properties.open === 'true')) {
          await bot.activateBlock(door)
          await new Promise(resolve => setTimeout(resolve, 450))
          door = bot.blockAt(candidate.door.position) || door
          properties = door.getProperties?.() || {}
          log('Explicitly activated home exit door:', door.name, door.position, properties)
        }

        // Do not trust Pathfinder to cross a one-block doorway: it may stop
        // on the threshold. Face the actual opening and walk straight through.
        try { bot.pathfinder.setGoal(null) } catch {}
        const beforeCrossing = bot.entity.position.clone()
        const target = outsideSide.side.offset(0.5, 0, 0.5)
        await bot.lookAt(target.offset(0, 0.8, 0), true)
        const walkStarted = Date.now()
        let crossed = false
        try {
          bot.setControlState('forward', true)
          while (Date.now() - walkStarted < 3200) {
            await new Promise(resolve => setTimeout(resolve, 100))
            const current = bot.entity.position
            const distanceToExit = current.distanceTo(target)
            // The bot must reach the clear space outside, not merely the doorway threshold.
            if (distanceToExit <= 0.45) {
              crossed = true
              break
            }
            // If movement is blocked, allow a little time to clear the door frame,
            // then stop rather than pushing against the house.
            if (Date.now() - walkStarted > 1400 && current.distanceTo(beforeCrossing) < 0.22) break
          }
        } finally {
          bot.setControlState('forward', false)
          bot.clearControlStates()
        }
        const afterCrossing = bot.entity.position
        const destinationDistance = afterCrossing.distanceTo(target)
        const displacement = beforeCrossing.distanceTo(afterCrossing)
        log('Door crossing verification:', { before: beforeCrossing, after: afterCrossing, destination: target, destinationDistance, displacement, crossed })
        if (!crossed || destinationDistance > 0.65 || displacement < 1.0) {
          throw new Error('Bot did not reach clear space outside the doorway')
        }
        log('Verified physical walk completely clear of wooden doorway')
        // Give the bot a short, safe step away from the threshold before searching.
        const clearPoint = target.clone()
        try {
          await gotoGoal(new pathfinderApi.goals.GoalNear(
            Math.floor(clearPoint.x), Math.floor(clearPoint.y), Math.floor(clearPoint.z), 1
          ), 8000)
        } catch (error) {
          log('Could not take the extra step away from the doorway:', error.message)
        }
        return bot.entity.position.distanceTo(target) <= 1.5
      } catch (error) {
        log('Door exit candidate failed:', candidate.door.name, error.message)
        try { bot.pathfinder.setGoal(null) } catch {}
        stopMovement()
      }
    }
    return false
  } finally {
    doorExitBusy = false
  }
}

function startMovementLoop () {
  clearInterval(moveTimer)
  moveTimer = setInterval(() => {
    if (!bot || state !== 'online' || !bot.entity) return
    if (homeReturnTask) return
    const owner = findOwnerEntity()
    const now = Date.now()

    // Do not continuously stare at the owner; keep the bot's view focused on its task.

    if (mode === 'survival') {
      // Pathfinder owns movement controls in survival mode; never clear them here.
      return
    }

    if (mode === 'stay') {
      stopMovement()
      // Natural idle behavior: occasionally glance around, then look back at the owner.
      if (!owner && now > idleLookUntil) {
        idleLookUntil = now + 1800 + Math.random() * 2600
        const yaw = bot.entity.yaw + (Math.random() - 0.5) * 1.4
        bot.look(yaw, (Math.random() - 0.5) * 0.25, true).catch(() => {})
      }
      return
    }

    if (mode === 'follow') {
      if (!owner?.position) {
        if (followingEntity) {
          try { bot.pathfinder?.setGoal(null) } catch {}
          followingEntity = null
        }
        stopMovement()
        return
      }
      // Use Mineflayer Pathfinder's moving-entity goal, not forward-only steering.
      // GoalFollow recalculates the route as the owner moves and navigates around obstacles.
      if (bot.pathfinder && pathfinderApi && followingEntity !== owner) {
        if (followExitBusy) return
        if (isBotInsideHome()) {
          if (!followExitBusy) {
            followExitBusy = true
            stopMovement()
            try { bot.pathfinder.setGoal(null) } catch {}
            log('Owner follow requested while bot is inside protected home; finding door exit first')
            exitHomeThroughDoor().then(exited => {
              if (!exited) {
                say('Я пока не нашла безопасный выход из дома. Не буду ломать стены или толкаться в дверь.')
                return
              }
              if (mode === 'follow' && bot?.pathfinder && owner?.position) {
                bot.pathfinder.setGoal(new pathfinderApi.goals.GoalFollow(owner, 2), true)
                followingEntity = owner
                log('Exited home; now following Dimonix')
              }
            }).catch(error => {
              log('Home exit before follow failed:', error.message)
            }).finally(() => { followExitBusy = false })
          }
          return
        }
        try {
          stopMovement()
          bot.pathfinder.setGoal(new pathfinderApi.goals.GoalFollow(owner, 2), true)
          followingEntity = owner
          log('Following owner with dynamic pathfinder goal')
        } catch (error) {
          log('Could not start owner follow:', error.message)
        }
      }
      return
    }

    if (mode === 'explore') {
      // Never walk forward blindly: that makes the bot push into chests and walls.
      // Exploration uses the same collision-aware pathfinder as following the owner.
      stopMovement()
      if (now > idleLookUntil) {
        idleLookUntil = now + 2200 + Math.random() * 3000
        const yaw = bot.entity.yaw + (Math.random() - 0.5) * 2.2
        bot.look(yaw, (Math.random() - 0.5) * 0.3, true).catch(() => {})
      }
      let moving = false
      try { moving = !!bot.pathfinder?.isMoving() } catch {}
      if (bot.pathfinder && pathfinderApi && now >= nextExploreAt && !moving) {
        startExploreRoute()
      }
    }
  }, 250)
}

function inventoryCount (name) {
  const item = mcData?.itemsByName?.[name]
  if (!item || !bot?.inventory) return 0
  return bot.inventory.items().filter(entry => entry.type === item.id).reduce((sum, entry) => sum + entry.count, 0)
}
function findInventoryItem (names) {
  for (const name of names) {
    const id = mcData?.itemsByName?.[name]?.id
    if (id) {
      const found = bot.inventory.items().find(item => item.type === id)
      if (found) return found
    }
  }
  return null
}
async function gotoGoal (goal, timeoutMs = 12000) {
  if (!bot?.pathfinder) throw new Error('Pathfinder is unavailable')
  let timer
  try {
    return await Promise.race([
      bot.pathfinder.goto(goal),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Pathfinding timed out')), timeoutMs)
      })
    ])
  } catch (error) {
    try { bot.pathfinder.setGoal(null) } catch {}
    throw error
  } finally {
    clearTimeout(timer)
  }
}
function isInsideHomeProtection (position, radius = 12) {
  if (!position) return false
  const homes = [...protectedHomes]
  if (homeMemory && !homes.includes(homeMemory)) homes.push(homeMemory)
  return homes.some(home => {
    if (home.dimension && bot?.game?.dimension && home.dimension !== bot.game.dimension) return false
    const dx = position.x - home.x
    const dz = position.z - home.z
    const r = Math.max(radius, Number(home.radius) || 18)
    // Protect the whole home footprint and its floors/roof, not only the exact saved Y.
    return dx * dx + dz * dz <= r * r && position.y >= home.y - 8 && position.y <= home.y + 12
  })
}

// Conservative residential/building recognition. Beds, doors, workstations,
// windows and enclosed wall/roof patterns are evidence of a home. Villager
// settlements are protected too; the bot never treats them as resource areas.
function inspectPossibleBuild (position) {
  if (!position || !bot || !mcData) return { isBuild: false, isHouse: false, score: 0, evidence: [] }
  const craftedPattern = /(?:_planks|_stairs|_slab|_fence|_fence_gate|_door|_trapdoor|_glass|_glass_pane|_wall|_bricks|_terracotta|_concrete|_wool|_carpet|_bed|_banner|_sign|_pressure_plate|_button)$/
  const residentialPattern = /(?:_bed|_door|_trapdoor|_glass|_glass_pane|chest|barrel|crafting_table|furnace|smoker|blast_furnace|lectern|bookshelf|bell|lantern|torch|campfire|ladder)/
  const wallPattern = /(?:_planks|_log|_wood|_stone|_bricks|_terracotta|_concrete|_wool|_glass|_glass_pane|_deepslate|_cobblestone)$/
  let craftedCount = 0
  let residentialCount = 0
  let wallCount = 0
  let roofCount = 0
  const evidence = new Set()
  for (let dx = -5; dx <= 5; dx++) {
    for (let dy = -3; dy <= 5; dy++) {
      for (let dz = -5; dz <= 5; dz++) {
        const block = bot.blockAt(position.offset(dx, dy, dz))
        if (!block || block.boundingBox === 'empty') continue
        if (craftedPattern.test(block.name)) {
          craftedCount++
          evidence.add(block.name)
        }
        if (residentialPattern.test(block.name)) residentialCount++
        if (wallPattern.test(block.name)) {
          wallCount++
          if (dy >= 2) roofCount++
        }
      }
    }
  }
  const villagersNearby = Object.values(bot.entities || {}).some(entity =>
    entity && /villager|wandering_trader/i.test(entity.name || '') &&
    entity.position && entity.position.distanceTo(position) <= 32
  )
  const hasResidentialFeatures = residentialCount >= 2 || (residentialCount >= 1 && craftedCount >= 5)
  const enclosedStructure = wallCount >= 22 && roofCount >= 5 && craftedCount >= 12
  const isHouse = hasResidentialFeatures || enclosedStructure || (villagersNearby && craftedCount >= 5)
  const isBuild = isHouse || craftedCount >= 10 || (craftedCount >= 4 && residentialCount >= 1)
  return { isBuild, isHouse, villagersNearby, score: craftedCount + residentialCount * 3, evidence: [...evidence].slice(0, 8) }
}

async function digSafely (block) {
  if (!block || !bot) return false
  // Strict mining whitelist: never let an uncertain block become a resource target.
  // Logs are allowed only when nearby leaves indicate a natural tree; ores and stone
  // are allowed only after the structure/home checks below.
  const isLog = /^(?:oak|birch|spruce|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|crimson|warped)_(?:log|wood|stem|hyphae)$/.test(block.name)
  const isOreOrStone = block.name === 'stone' || block.name === 'deepslate' || /_ore$/.test(block.name)
  if (!isLog && !isOreOrStone) {
    log('Strict protection: refusing to mine a non-resource or uncertain block:', block.name, block.position)
    return false
  }
  if (isLog) {
    const leafIds = Object.keys(mcData?.blocksByName || {}).filter(name => name.endsWith('_leaves')).map(name => mcData.blocksByName[name]?.id).filter(id => id !== undefined)
    const nearbyLeaves = leafIds.length ? bot.findBlocks({ matching: leafIds, maxDistance: 7, count: 80, point: block.position }).some(pos => pos.distanceTo(block.position) <= 6) : false
    if (!nearbyLeaves) {
      log('Strict protection: log has no nearby leaves; treating it as possible building material:', block.position)
      return false
    }
  }
  // Absolute no-break list: crafted/player-style building parts are never valid
  // survival resources, even when a structure heuristic misses the house.
  const protectedBuildPart = /(?:_planks|_stairs|_slab|_fence|_fence_gate|_door|_trapdoor|_glass|_glass_pane|_wall|_bricks|_terracotta|_concrete|_wool|_carpet|_bed|_banner|_sign|_pressure_plate|_button)$/.test(block.name) ||
    /^(?:chest|trapped_chest|barrel|crafting_table|furnace|smoker|blast_furnace|lectern|bookshelf|bell|campfire|ladder|scaffolding)$/.test(block.name)
  if (protectedBuildPart) {
    log('Absolute protection: refusing to break a building part:', block.name, block.position)
    say('Это похоже на часть постройки. Я не буду это ломать.')
    return false
  }
  if (isInsideHomeProtection(block.position)) {
    log('Blocked mining inside protected home area:', block.name, block.position)
    say('Не буду ломать блоки рядом с нашим домом. Ищу дерево подальше.')
    return false
  }
  const buildCheck = inspectPossibleBuild(block.position)
  if (buildCheck.isBuild || buildCheck.isHouse || buildCheck.villagersNearby) {
    log('Blocked mining near a suspected player-built structure:', block.name, block.position, buildCheck)
    say(buildCheck.villagersNearby ? 'Похоже, это дом жителей. Я не буду его трогать.' : 'Похоже, это дом или постройка. Я не буду её разбирать.')
    return false
  }
  let timer
  try {
    await Promise.race([
      bot.dig(block, true),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Mining timed out')), 9000) })
    ])
    return true
  } catch (error) {
    try { bot.stopDigging() } catch {}
    throw error
  } finally {
    clearTimeout(timer)
  }
}
async function moveNearBlock (block, range = 3) {
  if (!block || !bot.pathfinder || !pathfinderApi) return false
  await gotoGoal(new pathfinderApi.goals.GoalNear(block.position.x, block.position.y, block.position.z, range))
  return true
}
function getCraftingTable () {
  if (!bot || !mcData?.blocksByName?.crafting_table) return null
  return bot.findBlock({ matching: mcData.blocksByName.crafting_table.id, maxDistance: 6 })
}
async function ensureCraftingTable () {
  let table = getCraftingTable()
  if (table) return table
  const tableItem = findInventoryItem(['crafting_table'])
  if (!tableItem) {
    const tableId = mcData.itemsByName.crafting_table?.id
    const recipe = tableId && bot.recipesFor(tableId, null, 1, null)[0]
    if (!recipe) return null
    await bot.craft(recipe, 1, null)
  }
  const Vec3 = require('vec3')
  const origin = bot.entity.position
  const candidates = []
  const baseY = Math.floor(origin.y) - 1
  for (let radius = 0; radius <= 3; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue
        for (let dy = -1; dy <= 1; dy++) {
          const support = bot.blockAt(new Vec3(Math.floor(origin.x) + dx, baseY + dy, Math.floor(origin.z) + dz))
          if (!support || support.boundingBox !== 'block') continue
          const targetPos = support.position.offset(0, 1, 0)
          const target = bot.blockAt(targetPos)
          if (!target || !['air','cave_air','void_air'].includes(target.name)) continue
          const distance = origin.distanceTo(support.position.offset(0.5, 1, 0.5))
          if (distance <= 4.5) candidates.push({ support, distance })
        }
      }
    }
    if (candidates.length) break
  }
  candidates.sort((a, b) => a.distance - b.distance)
  const spot = candidates[0]
  if (!spot) {
    log('No clear, solid spot nearby for crafting table')
    return null
  }
  const item = findInventoryItem(['crafting_table'])
  if (!item) return null
  await bot.equip(item, 'hand')
  await bot.lookAt(spot.support.position.offset(0.5, 1, 0.5), true)
  await bot.placeBlock(spot.support, new Vec3(0, 1, 0))
  await new Promise(resolve => setTimeout(resolve, 300))
  table = getCraftingTable()
  if (table) log('Placed crafting table at', table.position)
  return table
}
async function craftOne (name) {
  const item = mcData?.itemsByName?.[name]
  if (!item) return false
  let table = getCraftingTable()
  let recipes = bot.recipesFor(item.id, null, 1, table || null)
  if (!recipes.length && !table) {
    table = await ensureCraftingTable()
    recipes = bot.recipesFor(item.id, null, 1, table || null)
  }
  if (!recipes.length) return false
  await bot.craft(recipes[0], 1, table || null)
  log('Crafted', name)
  return true
}

async function buildSimpleHouse () {
  if (!bot?.entity || !mcData) return false
  const blockItems = bot.inventory.items().filter(item =>
    /(_planks|cobblestone|stone|bricks)$/.test(item.name)
  )
  const total = blockItems.reduce((sum, item) => sum + item.count, 0)
  if (total < 32) {
    say('Материалов пока мало. Сначала соберу древесину и подготовлю блоки для домика.')
    survivalTask = 'собираю материалы для домика'
    mode = 'survival'
    let attempts = 0
    while (attempts < 24 && bot?.entity) {
      const currentBlocks = bot.inventory.items().filter(item => /(_planks|cobblestone|stone|bricks)$/.test(item.name)).reduce((sum, item) => sum + item.count, 0)
      if (currentBlocks >= 32) break
      if (await craftPlanksFromLogs()) { attempts++; continue }
      const gathered = await collectNearbyLogs()
      if (gathered) { attempts++; continue }
      startExploreRoute()
      await new Promise(resolve => setTimeout(resolve, 4500))
      attempts++
    }
    const readyBlocks = bot.inventory.items().filter(item => /(_planks|cobblestone|stone|bricks)$/.test(item.name)).reduce((sum, item) => sum + item.count, 0)
    if (readyBlocks < 32) {
      say('Пока не удалось собрать 32 блока. У меня ' + readyBlocks + '. Продолжу искать древесину; попроси меня построить дом ещё раз, когда материалы будут готовы.')
      return false
    }
    return buildSimpleHouse()
  }
  const Vec3 = require('vec3')
  const origin = bot.entity.position
  const baseY = Math.floor(origin.y) - 1
  let base = null
  for (let radius = 0; radius <= 4 && !base; radius++) {
    for (let dx = -radius; dx <= radius && !base; dx++) {
      for (let dz = -radius; dz <= radius && !base; dz++) {
        const floor = bot.blockAt(new Vec3(Math.floor(origin.x) + dx, baseY, Math.floor(origin.z) + dz))
        if (floor && floor.boundingBox === 'block') base = floor.position.offset(0, 1, 0)
      }
    }
  }
  if (!base) { say('Не нашла ровное место для домика.'); return false }
  const palette = blockItems.slice()
  let paletteIndex = 0
  let currentItem = palette[0]
  await bot.equip(currentItem, 'hand')
  const placeAt = async (x, y, z) => {
    const targetPos = base.offset(x, y, z)
    const target = bot.blockAt(targetPos)
    if (!target || !['air','cave_air','void_air'].includes(target.name)) return true
    const support = bot.blockAt(targetPos.offset(0, -1, 0))
    if (!support || support.boundingBox !== 'block') return false
    if (!currentItem || currentItem.count <= 0) {
      paletteIndex++
      currentItem = palette[paletteIndex]
      if (!currentItem) return false
      await bot.equip(currentItem, 'hand')
    }
    await bot.placeBlock(support, new Vec3(0, 1, 0))
    await new Promise(resolve => setTimeout(resolve, 180))
    return true
  }
  try {
    survivalTask = 'строю небольшой домик'
    say('Начинаю строить небольшой домик рядом с собой.')
    // 3x3 floor.
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) {
      if (!(await placeAt(x, 0, z))) throw new Error('Не удалось уложить пол')
    }
    // Two-high perimeter walls, leaving a doorway in the front.
    for (let y = 1; y <= 2; y++) {
      for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) {
        const edge = x === 0 || x === 2 || z === 0 || z === 2
        if (!edge || (z === 0 && x === 1 && y <= 2)) continue
        if (!(await placeAt(x, y, z))) throw new Error('Не удалось поставить стену')
      }
    }
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) {
      if (!(await placeAt(x, 3, z))) throw new Error('Не удалось поставить крышу')
    }
    say('Домик готов! Я построила стены и крышу.')
    survivalTask = 'построила небольшой домик'
    return true
  } catch (error) {
    log('House building failed:', error.message)
    say('Я начала строить, но размещение блоков не удалось: ' + error.message.slice(0, 70))
    return false
  }
}

async function collectNearbyLogs (maxLogs = 16) {
  const taskToken = ++woodTaskToken
  const isCancelled = () => taskToken !== woodTaskToken || mode !== 'survival' || !bot || state !== 'online'
  let collectedCount = 0
  const logNames = ['oak_log','birch_log','spruce_log','jungle_log','acacia_log','dark_oak_log','mangrove_log','cherry_log','pale_oak_log']
  const logIds = logNames.map(name => mcData.blocksByName[name]?.id).filter(Boolean)
  const leafNames = Object.keys(mcData.blocksByName).filter(name => name.endsWith('_leaves'))
  const leafIds = leafNames.map(name => mcData.blocksByName[name]?.id).filter(Boolean)
  const hasNearbyLeaves = position => {
    if (!leafIds.length) return false
    const leaves = bot.findBlocks({ matching: leafIds, maxDistance: 7, count: 80, point: position })
    return leaves.some(leaf => leaf.distanceTo(position) <= 6)
  }
  const blocks = bot.findBlocks({ matching: logIds, maxDistance: 48, count: 128 })
    .filter(pos => {
      if (isInsideHomeProtection(pos) || !hasNearbyLeaves(pos)) return false
      const buildCheck = inspectPossibleBuild(pos)
      if (buildCheck.isBuild) {
        log('Tree candidate rejected because it looks like part of a building:', pos, buildCheck)
        return false
      }
      return true
    })
  if (!blocks.length) {
    log('No tree trunks found outside the protected home area')
    return false
  }

  // Only consider logs with nearby leaves, and never select blocks in the home protection radius.
  const columns = new Map()
  for (const pos of blocks) {
    const key = pos.x + ',' + pos.z
    if (!columns.has(key)) columns.set(key, [])
    columns.get(key).push(pos)
  }
  const ranked = [...columns.values()].sort((a, b) => {
    const da = bot.entity.position.distanceTo(a[0])
    const db = bot.entity.position.distanceTo(b[0])
    return da - db
  })
  let treePositions = ranked[0].sort((a, b) => a.y - b.y)

  while (collectedCount < maxLogs && !isCancelled()) {
    // Refresh the selected trunk column after every successful break so the bot
    // can continue upward even when the server updates blocks asynchronously.
    const first = treePositions[0]
    if (!first) break
    const x = first.x
    const z = first.z
    const freshColumn = bot.findBlocks({ matching: logIds, maxDistance: 48, count: 128 })
      .filter(pos => pos.x === x && pos.z === z && !isInsideHomeProtection(pos) && hasNearbyLeaves(pos))
      .sort((a, b) => a.y - b.y)
    if (freshColumn.length) treePositions = freshColumn

    let progressed = false
    for (const position of treePositions) {
      if (collectedCount >= maxLogs || isCancelled()) break
      try {
        await gotoGoal(new pathfinderApi.goals.GoalNear(position.x, position.y, position.z, 3))
        if (isCancelled()) break
        const current = bot.blockAt(position)
        if (!current || !current.name.endsWith('_log')) continue
        if (bot.entity.position.distanceTo(current.position.offset(0.5, 0.5, 0.5)) > 4.2) continue
        const axe = findInventoryItem(['wooden_axe','stone_axe','iron_axe','diamond_axe','netherite_axe'])
        if (axe) await bot.equip(axe, 'hand')

        let aimedAtTarget = false
        for (let attempt = 0; attempt < 6; attempt++) {
          const fresh = bot.blockAt(position)
          if (!fresh || !fresh.name.endsWith('_log')) break
          await bot.lookAt(fresh.position.offset(0.5, 0.5, 0.5), true)
          await new Promise(resolve => setTimeout(resolve, 180))
          const hit = bot.blockAtCursor(5)
          if (hit && hit.position.equals(position)) {
            aimedAtTarget = true
            break
          }
          await new Promise(resolve => setTimeout(resolve, 120))
        }
        if (!aimedAtTarget) {
          log('Skipped trunk log: exact block is not visible at', position)
          continue
        }

        const target = bot.blockAt(position)
        const hit = bot.blockAtCursor(5)
        if (!target || !target.name.endsWith('_log') || !hit || !hit.position.equals(position)) continue
        await digSafely(target)
        if (isCancelled()) break
        await new Promise(resolve => setTimeout(resolve, 650))
        const after = bot.blockAt(position)
        if (after && after.name.endsWith('_log')) {
          log('Trunk log remains after dig; retrying later at', position)
          continue
        }
        collectedCount++
        progressed = true
        log('Collected trunk log', target.name, 'at', position, 'total', collectedCount)
        break
      } catch (error) {
        log('Could not collect trunk log at', position, error.message)
        try { bot.stopDigging() } catch {}
        try { bot.pathfinder.setGoal(null) } catch {}
      }
    }
    if (!progressed) break
    // Rebuild the remaining vertical trunk list after each block update.
    treePositions = bot.findBlocks({ matching: logIds, maxDistance: 48, count: 128 })
      .filter(pos => pos.x === treePositions[0]?.x && pos.z === treePositions[0]?.z && !isInsideHomeProtection(pos) && hasNearbyLeaves(pos))
      .sort((a, b) => a.y - b.y)
    if (!treePositions.length) break
  }
  log('Tree gathering finished; collected', collectedCount, 'logs from one trunk', 'cancelled:', isCancelled())
  return collectedCount > 0
}
async function craftPlanksFromLogs () {
  const names = ['oak_log','birch_log','spruce_log','jungle_log','acacia_log','dark_oak_log','mangrove_log','cherry_log','pale_oak_log']
  for (const logName of names) {
    const item = findInventoryItem([logName])
    if (!item) continue
    const plankName = logName.replace('_log', '_planks')
    const plankId = mcData.itemsByName[plankName]?.id
    const recipe = plankId && bot.recipesFor(plankId, null, 1, null)[0]
    if (!recipe) continue
    await bot.craft(recipe, Math.max(1, Math.min(4, item.count)), null)
    log('Converted', logName, 'to', plankName)
    return true
  }
  return false
}
async function mineNearbyBlock (names, maxDistance = 28, toolNames = ['stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe']) {
  const ids = names.map(name => mcData.blocksByName[name]?.id).filter(Boolean)
  if (!ids.length) return false
  const block = bot.findBlock({ matching: ids, maxDistance })
  if (!block) return false
  await moveNearBlock(block, 3)
  const current = bot.blockAt(block.position)
  if (!current || !ids.includes(current.type)) return false
  const tool = findInventoryItem(toolNames)
  if (tool) await bot.equip(tool, 'hand')
  await bot.lookAt(current.position.offset(0.5, 0.5, 0.5), true)
  const mined = await digSafely(current)
  if (!mined) return false
  log('Mined resource block:', current.name)
  return true
}
async function eatIfNeeded () {
  if (bot.food >= 17) return false
  const food = findInventoryItem(['cooked_beef','cooked_porkchop','cooked_mutton','cooked_chicken','bread','baked_potato','apple','carrot','potato','beef','porkchop','mutton','chicken','rabbit'])
  if (!food) return false
  await bot.equip(food, 'hand')
  await bot.consume()
  log('Ate food; hunger:', bot.food)
  return true
}
async function huntForFood () {
  const foodAnimals = Object.values(bot.entities || {}).filter(entity =>
    entity && entity.position && ['cow','pig','sheep','chicken','rabbit'].includes(entity.name) &&
    bot.entity.position.distanceTo(entity.position) < 28
  ).sort((a,b) => bot.entity.position.distanceTo(a.position) - bot.entity.position.distanceTo(b.position))
  const animal = foodAnimals[0]
  if (!animal) return false
  survivalTask = 'добываю еду'
  await gotoGoal(new pathfinderApi.goals.GoalNear(
    Math.floor(animal.position.x), Math.floor(animal.position.y), Math.floor(animal.position.z), 2
  ), 15000)
  const weapon = findInventoryItem(['stone_sword','iron_sword','wooden_sword'])
  if (weapon) await bot.equip(weapon, 'hand')
  for (let hit = 0; hit < 5 && bot.entities[animal.id]; hit++) {
    if (bot.entity.position.distanceTo(animal.position) > 4.2) break
    await bot.lookAt(animal.position.offset(0, 0.6, 0), true)
    bot.attack(animal)
    await new Promise(resolve => setTimeout(resolve, 650))
  }
  log('Hunted for food:', animal.name)
  return true
}
async function survivalStep () {
  if (!bot || state !== 'online' || !bot.entity || !bot.pathfinder || survivalBusy) return
  survivalBusy = true
  try {
    if (await eatIfNeeded()) { survivalTask = 'восстанавливаю сытость'; return }
    if (bot.food < 12 && !findInventoryItem(['cooked_beef','cooked_porkchop','cooked_mutton','cooked_chicken','bread','baked_potato','apple','carrot','potato','beef','porkchop','mutton','chicken','rabbit'])) {
      if (await huntForFood()) return
    }

    const logNames = ['oak_log','birch_log','spruce_log','jungle_log','acacia_log','dark_oak_log','mangrove_log','cherry_log','pale_oak_log']
    const plankNames = logNames.map(name => name.replace('_log', '_planks'))
    const logs = logNames.reduce((sum, name) => sum + inventoryCount(name), 0)
    const planks = plankNames.reduce((sum, name) => sum + inventoryCount(name), 0)
    const hasPickaxe = !!findInventoryItem(['wooden_pickaxe','stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'])

    // Stage 1: gather a small reserve of wood before crafting.
    if (logs === 0 && planks < 8) {
      survivalTask = 'ищу деревья и добываю древесину'
      const collected = await collectNearbyLogs()
      if (collected) {
        if (Date.now() - lastWoodAnnouncementAt > 60000) {
          say('Древесина собрана. Следующий шаг — подготовить доски и инструменты.')
          lastWoodAnnouncementAt = Date.now()
        }
        return
      }
      // Do not replace an active path every 3 seconds: that continually
      // resets pathfinder before the bot can reach its destination.
      if (bot.pathfinder.isMoving()) {
        log('Continuing current tree-search route')
        return
      }
      const p = bot.entity.position
      const angle = Math.random() * Math.PI * 2
      const target = new pathfinderApi.goals.GoalNear(
        Math.floor(p.x + Math.cos(angle) * 9), Math.floor(p.y), Math.floor(p.z + Math.sin(angle) * 9), 3
      )
      bot.pathfinder.setGoal(target)
      log('Started tree-search route from', p, 'toward nearby area')
      return
    }

    // Stage 2: turn every gathered log into planks, then make sticks.
    if (logs > 0 && await craftPlanksFromLogs()) { survivalTask = 'перерабатываю древесину'; return }
    if (planks >= 2 && inventoryCount('stick') < 4) {
      survivalTask = 'создаю палки'
      if (await craftOne('stick')) return
    }

    // Stage 3: craft and place a table, then make the first pickaxe.
    if (!hasPickaxe) {
      survivalTask = 'создаю первые инструменты'
      if (!findInventoryItem(['crafting_table']) && !getCraftingTable()) {
        if (await craftOne('crafting_table')) { say('Сделала верстак.'); return }
      }
      if (!getCraftingTable()) {
        const table = await ensureCraftingTable()
        if (!table) {
          log('Waiting for a safe place to place crafting table')
          return
        }
      }
      if (await craftOne('wooden_pickaxe')) { say('Сделала деревянную кирку. Теперь добываю камень.'); return }
      if (planks < 3) {
        await collectNearbyLogs()
        return
      }
    }

    // Stage 4: mine exposed stone with a pickaxe; upgrade to stone tools.
    const cobblestone = inventoryCount('cobblestone')
    const stonePick = findInventoryItem(['stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe'])
    if (!stonePick && cobblestone >= 3 && getCraftingTable()) {
      survivalTask = 'улучшаю кирку до каменной'
      if (await craftOne('stone_pickaxe')) { say('У меня теперь каменная кирка!'); return }
    }
    if (!stonePick || cobblestone < 13) {
      survivalTask = 'добываю булыжник для каменных инструментов'
      const stoneId = mcData.blocksByName.stone?.id
      const stone = stoneId && bot.findBlock({ matching: stoneId, maxDistance: 20 })
      if (stone) {
        await moveNearBlock(stone, 3)
        const target = bot.blockAt(stone.position)
        const pick = findInventoryItem(['stone_pickaxe','iron_pickaxe','diamond_pickaxe','netherite_pickaxe','wooden_pickaxe'])
        if (pick) await bot.equip(pick, 'hand')
        if (target?.name === 'stone' && bot.entity.position.distanceTo(target.position.offset(0.5,0.5,0.5)) <= 4.5) {
          await bot.lookAt(target.position.offset(0.5,0.5,0.5), true)
          const mined = await digSafely(target)
          if (!mined) return
          log('Mined stone')
          return
        }
      }
    }

    // Stage 5: make useful stone tools before going deeper.
    if (stonePick) {
      if (!findInventoryItem(['stone_axe','iron_axe','diamond_axe','netherite_axe']) && cobblestone >= 3) {
        survivalTask = 'создаю каменный топор'
        if (await craftOne('stone_axe')) return
      }
      if (!findInventoryItem(['stone_sword','iron_sword','diamond_sword','netherite_sword']) && cobblestone >= 2) {
        survivalTask = 'создаю каменный меч'
        if (await craftOne('stone_sword')) return
      }
      if (!findInventoryItem(['furnace']) && cobblestone >= 8) {
        survivalTask = 'создаю печь'
        if (await craftOne('furnace')) { say('Сделала печь для переплавки руды.'); return }
      }
      if (inventoryCount('coal') < 8) {
        survivalTask = 'ищу уголь для факелов и печи'
        if (await mineNearbyBlock(['coal_ore','deepslate_coal_ore'])) return
      }
      if (inventoryCount('iron_ingot') < 5) {
        survivalTask = 'ищу железную руду'
        if (await mineNearbyBlock(['iron_ore','deepslate_iron_ore'])) return
      }
      if (inventoryCount('torch') < 12 && inventoryCount('coal') > 0 && inventoryCount('stick') > 0) {
        survivalTask = 'делаю факелы для освещения'
        if (await craftOne('torch')) return
      }
    }

    // Explore only when the previous route is finished; don't replace the goal every cycle.
    if (Date.now() >= nextExploreAt && !bot.pathfinder.isMoving()) {
      survivalTask = 'ищу ресурсы поблизости'
      const pos = bot.entity.position
      const theta = Math.random() * Math.PI * 2
      const target = {
        x: Math.floor(pos.x + Math.cos(theta) * 10),
        y: Math.floor(pos.y),
        z: Math.floor(pos.z + Math.sin(theta) * 10)
      }
      bot.pathfinder.setGoal(new pathfinderApi.goals.GoalNear(target.x, target.y, target.z, 3))
      nextExploreAt = Date.now() + 18000
      log('Started one short resource-search route', target)
    }
  } catch (error) {
    log('Survival action failed:', error.message)
    try { bot.pathfinder.setGoal(null) } catch {}
  } finally {
    survivalBusy = false
  }
}
let plannerBusy = false
let lastPlannerAt = 0
let lastWoodAnnouncementAt = 0
let greetedThisProcess = false

async function requestGamePlan () {
  if (mode !== 'survival' || !bot || state !== 'online' || !bot.entity || !bot.pathfinder || plannerBusy) return
  plannerBusy = true
  try {
    const p = bot.entity.position
    const owner = findOwnerEntity()
    const nearbyLogs = bot.findBlocks({
      matching: ['oak_log','birch_log','spruce_log','jungle_log','acacia_log','dark_oak_log','mangrove_log','cherry_log','pale_oak_log']
        .map(name => mcData.blocksByName[name]?.id).filter(Boolean),
      maxDistance: 24,
      count: 8
    }).length
    const observation = {
      position: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z) },
      health: Math.round(bot.health),
      food: bot.food,
      inventory: bot.inventory.items().slice(0, 12).map(item => ({ name: item.name, count: item.count })),
      nearbyTreeTrunks: nearbyLogs,
      ownerVisible: !!owner,
      ownerDistance: owner ? Math.round(p.distanceTo(owner.position) * 10) / 10 : null,
      currentTask: survivalTask,
      rememberedHome: homeMemory ? { x: homeMemory.x, y: homeMemory.y, z: homeMemory.z, dimension: homeMemory.dimension } : null
    }
    const prompt = [
      'Ты управляешь игровым персонажем chatly_ai в Minecraft. Выбери СЛЕДУЮЩЕЕ одно действие по текущему наблюдению.',
      'Правило абсолютной осторожности: никогда не ломай блоки для прохода или ради удобства. Pathfinder настроен без автоматического разрушения. Добывать разрешено только явно распознанные природные брёвна с листьями рядом, камень и руды; двери, люки, ступени, плиты, заборы, стекло, сундуки, верстаки, печи, кровати, факелы, кнопки, рычаги и любые сомнительные блоки не являются ресурсами.',
      'Если Dimonix подходит к двери, считай ближайшую область вокруг этой двери потенциальным домом и сохраняй её как защищённую. Если не уверен, что блок природный, выбирай wait или explore в безопасном направлении, но не добычу.',
      'Верни только один JSON-объект без Markdown и без поля say: {"action":"gather_wood|explore|follow|look_around|wait"}. Не добавляй пояснения.',
      'gather_wood — подойти к ближайшему дереву и добыть древесину; explore — пройти к новой безопасной точке; follow — подойти к Dimonix; look_around — осмотреться; wait — остановиться.',
      'Не выдумывай предметы и события. Не выбирай несуществующие действия. Не повторяй одно и то же действие бесконечно: учитывай наблюдение и текущую задачу. Если rememberedHome не null, считай это сохранённым домом Dimonix: не забывай его координаты, не называй случайное место домом и по возможности не уходи слишком далеко без необходимости.',
      'Сейчас наблюдение: ' + JSON.stringify(observation)
    ].join(' ')
    const response = await fetch(config.aiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.aiModel,
        messages: [{ role: 'system', content: 'Ты игровой планировщик. Отвечай строго JSON.' }, { role: 'user', content: prompt }],
        max_tokens: 450,
        temperature: 0.1
      }),
      signal: AbortSignal.timeout(60000)
    })
    if (!response.ok) throw new Error('Planner API HTTP ' + response.status + ': ' + (await response.text()).slice(0, 250))
    const data = await response.json()
    let raw = String(data.choices?.[0]?.message?.content || '').trim()
    raw = raw.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\`\`\`$/i, '').trim()
    const allowed = ['gather_wood','explore','follow','look_around','wait']
    const jsonStart = raw.indexOf('{')
    const jsonEnd = raw.lastIndexOf('}')
    let plan = null
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      try { plan = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)) } catch {}
    }
    let selectedAction = plan?.action
    if (typeof selectedAction !== 'string' || !allowed.includes(selectedAction)) {
      const normalized = raw.toLowerCase().replace(/[^a-z_]/g, ' ')
      selectedAction = allowed.find(action => new RegExp('(?:^|\s)' + action + '(?:$|\s)').test(normalized))
    }
    // A player command may have changed the mode while the planner request was in flight.
    if (mode !== 'survival' || !bot || state !== 'online') return
    // CHT-1 sometimes echoes the enum schema instead of selecting an action.
    if (!selectedAction && /gather_wood\s*\|\s*explore\s*\|\s*follow/.test(raw)) selectedAction = 'gather_wood'
    if (!selectedAction) throw new Error('Planner returned no recognized action: ' + raw.slice(0, 100))
    plan = { action: selectedAction }
    // The planner is machine-readable control output, never player-facing chat.
    // Do not forward plan.say: CHT-1 can put prompt placeholders there.
    log('AI chose game action:', plan.action)
    if (plan.action === 'gather_wood') {
      survivalTask = 'ИИ решила добывать древесину'
      const collected = await collectNearbyLogs(3)
      if (!collected && !bot.pathfinder.isMoving()) startExploreRoute()
    } else if (plan.action === 'explore') {
      survivalTask = 'ИИ исследует окрестности'
      if (!bot.pathfinder.isMoving()) startExploreRoute()
    } else if (plan.action === 'follow') {
      const target = findOwnerEntity()
      if (target) {
        survivalTask = 'ИИ идёт к Dimonix'
        await gotoGoal(new pathfinderApi.goals.GoalNear(Math.floor(target.position.x), Math.floor(target.position.y), Math.floor(target.position.z), 3), 15000)
      }
    } else if (plan.action === 'look_around') {
      survivalTask = 'ИИ осматривает местность'
      const yaw = bot.entity.yaw + (Math.random() - 0.5) * 2.4
      await bot.look(yaw, (Math.random() - 0.5) * 0.35, true)
    } else {
      survivalTask = 'ИИ решила пока подождать'
      bot.pathfinder.setGoal(null)
      stopMovement()
    }
  } catch (error) {
    log('AI game planner failed:', error.message)
    // Invalid planner output must not trigger random movement. Retry on the next cycle.
  } finally {
    plannerBusy = false
  }
}

function startExploreRoute () {
  if (!bot?.entity || !bot.pathfinder || !pathfinderApi) return
  const p = bot.entity.position
  const angle = Math.random() * Math.PI * 2
  const x = Math.floor(p.x + Math.cos(angle) * 9)
  const z = Math.floor(p.z + Math.sin(angle) * 9)
  const goal = pathfinderApi.goals.GoalXZ
    ? new pathfinderApi.goals.GoalXZ(x, z)
    : new pathfinderApi.goals.GoalNear(x, Math.floor(p.y), z, 3)
  bot.pathfinder.setGoal(goal)
  nextExploreAt = Date.now() + 18000
  log('Started safe pathfinder exploration route toward', x, Math.floor(p.y), z)
}

function startSurvivalLoop () {
  clearInterval(survivalTimer)
  // CHT-1 plans only while the bot is explicitly in survival mode.
  if (mode === 'survival') requestGamePlan()
  survivalTimer = setInterval(() => {
    if (mode === 'survival' && Date.now() - lastPlannerAt > 10000 && !plannerBusy) {
      lastPlannerAt = Date.now()
      requestGamePlan()
    }
  }, 12000)
}

function describeBotState () {
  if (!bot?.entity) return 'Положение пока неизвестно.'
  const p = bot.entity.position
  const round = n => Math.round(n * 10) / 10
  const health = Number.isFinite(bot.health) ? bot.health : '?'
  const food = Number.isFinite(bot.food) ? bot.food : '?'
  const owner = findOwnerEntity()
  const distance = owner ? round(p.distanceTo(owner.position)) + ' блоков от владельца' : 'владелец сейчас не виден'
  return 'Задача: ' + survivalTask + '. Инвентарь: ' + bot.inventory.items().slice(0, 8).map(item => item.name + ' x' + item.count).join(', ') + '. Координаты: ' + round(p.x) + ', ' + round(p.y) + ', ' + round(p.z) +
    '. Здоровье: ' + health + '/20. Сытость: ' + food + '/20. Режим: ' + mode +
    '. Игрок Dimonix: ' + distance + '.'
}
const pendingChatMessages = []
let chatQueueRunning = false
function answerWithChatly (username, question) {
  pendingChatMessages.push({ username, question })
  if (!chatQueueRunning) drainChatQueue()
}
async function drainChatQueue () {
  chatQueueRunning = true
  while (pendingChatMessages.length) {
    const next = pendingChatMessages.shift()
    const wait = Math.max(0, 1300 - (Date.now() - lastChatAt))
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    await processChatlyMessage(next.username, next.question)
  }
  chatQueueRunning = false
}
async function processChatlyMessage (username, question) {
  const userKey = username.toLowerCase()
  const normalizedQuestion = question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const previous = lastQuestionByUser.get(userKey)
  if (previous && previous.text === normalizedQuestion && Date.now() - previous.at < 20000) return
  // Messages are processed sequentially; questions are not silently dropped.
  lastQuestionByUser.set(userKey, { text: normalizedQuestion, at: Date.now() })
  aiBusy = true
  lastChatAt = Date.now()
  try {
    const key = userKey
    const history = conversationHistory.get(key) || []
    const observation = describeBotState()
    const messages = [
      {
        role: 'system',
        content: [
          'Ты Chatly AI — живой игровой напарник chatly_ai в Minecraft Java.',
          'Общайся естественно и по-русски, как обычный игрок Minecraft. Отвечай по существу на каждый вопрос, поддерживай разговор, задавай уместные уточняющие вопросы и помни контекст. Не начинай каждый ответ с приветствия и не повторяй одну и ту же фразу. Не называй себя искусственным интеллектом без прямого вопроса. Не отказывайся от игровых поручений только потому, что ты бот: у тебя есть игровые действия и инструменты.',
          'Ты играешь вместе с Dimonix. Помни предыдущие реплики диалога и используй их, чтобы сохранять тему. Если владелец говорит «запомни, это наш дом» или похожую фразу, подтверди сохранение дома и используй сохранённые координаты из состояния игры; не отвечай молчанием и не воспринимай это как команду идти куда-то.',
          'Не выдумывай уже выполненные действия, предметы и координаты. Игровые поручения выполняй через подключённые игровые функции; если действие не удалось, кратко объясни конкретную причину.',
          'Знай правила Minecraft Survival: добыча и применение ресурсов, рецепты крафта, инструменты и их прочность, еда и голод, здоровье, броня, кровати и ночь, печи, факелы, руды, деревни, жители, торговля, фермы, измерения, мобы и безопасное исследование. Если не уверена в версии или рецепте, скажи об этом, а не выдумывай.',
          'Безопасность важнее эффективности: никогда не ломай блоки рядом с домами, деревнями, кроватями, дверями, сундуками, рабочими станциями, фермами или заметными постройками ради ресурсов. Не бери вещи из контейнеров и не атакуй игроков/мирных мобов без прямой просьбы владельца. Если цель неоднозначна или есть риск повредить чужую постройку — остановись и спроси.',
          'Фразы «я дома», «мы дома» и «я внутри дома» относятся к игроку, если он говорит о себе. Не повторяй их от первого лица и не объявляй, что бот находится дома. Сначала правильно определи, кто именно где находится.',
          'Если спрашивают «что делаешь» или «а что ты делаешь», ответь по полю «Сейчас» из наблюдения. Если спрашивают «где верстак», скажи, видишь ли ты верстак или знаешь ли его координаты; не выдумывай. Не повторяй дословно предыдущий ответ.',
          'Ты можешь описывать только реально доступное наблюдение. Сейчас состояние бота: ' + observation + (homeMemory ? ' Сохранённый дом Dimonix: ' + homeMemory.x + ', ' + homeMemory.y + ', ' + homeMemory.z + '.' : ' Дом пока не сохранён.'),
          'Текущий режим: ' + mode + '. Ты обычный участник Minecraft-мира. У тебя есть тело игрока, инвентарь, здоровье и возможность ходить, добывать блоки и строить. Отвечай как напарник, а не как справочная система.',
          'Не утверждай, что добыла ресурсы, построила дом или победила мобов, если это не подтверждено состоянием игры.'
        ].join(' ')
      },
      ...history,
      { role: 'user', content: question }
    ]
    const response = await fetch(config.aiUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.aiModel,
        messages,
        max_tokens: 220,
        temperature: 0.8
      }),
      signal: AbortSignal.timeout(60000)
    })
    if (!response.ok) {
      const errorBody = (await response.text()).slice(0, 400)
      throw new Error('Chatly API HTTP ' + response.status + (errorBody ? ': ' + errorBody : ''))
    }
    const data = await response.json()
    const answer = String(data.choices?.[0]?.message?.content || data.message || '').replace(/\s+/g, ' ').trim()
    if (!answer) throw new Error('Chatly API returned an empty answer')
    if (/короткая фраза или пустая строка|верни только один json|\"action\"\s*:/i.test(answer)) {
      throw new Error('Chatly API returned planner instructions instead of a chat reply')
    }
    history.push({ role: 'user', content: question }, { role: 'assistant', content: answer })
    conversationHistory.set(key, history.slice(-16))
    // Minecraft chat has a short line limit; keep the answer readable.
    say(answer.slice(0, 170))
  } catch (error) {
    log('Chatly AI request failed:', error.message)
    say('Не расслышала ответ сервера. Я пока продолжаю выживание.')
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
server.listen(port, '0.0.0.0', () => {
  log('Health server listening on', port)
  log('Loading Minecraft protocol module...')
  try {
    mineflayer = require('@wp2508/mineflayer')
    log('Minecraft protocol module loaded')
    connect()
  } catch (error) {
    lastError = 'Mineflayer load failed: ' + error.message
    state = 'error'
    log(lastError)
    log(error.stack || '')
    const retryLoad = setTimeout(() => {
      log('Retrying Minecraft protocol module load...')
      try {
        mineflayer = require('@wp2508/mineflayer')
        log('Minecraft protocol module loaded')
        connect()
      } catch (retryError) {
        lastError = 'Mineflayer load failed: ' + retryError.message
        log(lastError)
        log(retryError.stack || '')
      }
    }, 10000)
    retryLoad.unref?.()
  }
})

process.on('SIGTERM', () => {
  state = 'stopping'
  clearInterval(moveTimer)
  clearInterval(survivalTimer)
  clearTimeout(reconnectTimer)
  stopMovement()
  try { bot?.quit('Service stopping') } catch {}
  server.close(() => process.exit(0))
})
