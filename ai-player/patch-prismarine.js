'use strict'

const fs = require('node:fs')
const path = require('node:path')

const chunkEntry = require.resolve('prismarine-chunk')
const chunkRoot = path.dirname(chunkEntry)
const columnFile = path.join(chunkRoot, 'src/pc/1.18/ChunkColumn.js')
const sectionFile = path.join(chunkRoot, 'src/pc/common/PaletteChunkSection.js')

function replaceOnce (file, before, after) {
  const source = fs.readFileSync(file, 'utf8')
  if (source.includes(after)) return
  if (!source.includes(before)) {
    throw new Error('Expected Prismarine source fragment not found: ' + file)
  }
  fs.writeFileSync(file, source.replace(before, after))
}

replaceOnce(
  columnFile,
  "const hasFluidCount = mcData.version['>=']('26.1')",
  "const hasFluidCount = true"
)

replaceOnce(
  sectionFile,
  'static read (smartBuffer, maxBitsPerBlock = constants.GLOBAL_BITS_PER_BLOCK, noSizePrefix, hasFluidCount) {\\n      const solidBlockCount',
  'static read (smartBuffer, maxBitsPerBlock = constants.GLOBAL_BITS_PER_BLOCK, noSizePrefix, hasFluidCount) {\\n      hasFluidCount = true\\n      const solidBlockCount'
)

replaceOnce(
  sectionFile,
  'if (bitsPerBlock > 16) throw new Error(`Bits per block is too big: ${bitsPerBlock}`)',
  'if (bitsPerBlock > Math.max(16, maxBitsPerBlock)) throw new Error(`Bits per block is too big: ${bitsPerBlock}`)'
)

console.log('[Chatly AI] Applied Minecraft 26.x chunk parser compatibility patch.')
