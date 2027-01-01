'use strict'

const fs = require('node:fs')
const path = require('node:path')

const chunkRoot = path.dirname(require.resolve('prismarine-chunk'))
const columnFile = path.join(chunkRoot, 'src/pc/1.18/ChunkColumn.js')
const sectionFile = path.join(chunkRoot, 'src/pc/common/PaletteChunkSection.js')

function replaceRequired (file, before, after) {
  const source = fs.readFileSync(file, 'utf8')
  if (source.includes(after)) return
  if (!source.includes(before)) throw new Error('Expected Prismarine source fragment not found: ' + file)
  fs.writeFileSync(file, source.replace(before, after))
}

replaceRequired(
  columnFile,
  "const hasFluidCount = mcData.version['>=']('26.1')",
  'const hasFluidCount = true'
)

let section = fs.readFileSync(sectionFile, 'utf8')
const conditionalFluidRead = /const solidBlockCount = smartBuffer\\.readInt16BE\\(\\)\\s+let fluidCount\\s+if \\(hasFluidCount\\) \\{\\s+fluidCount = smartBuffer\\.readInt16BE\\(\\)\\s+\\}/
if (conditionalFluidRead.test(section)) {
  section = section.replace(
    conditionalFluidRead,
    'const solidBlockCount = smartBuffer.readInt16BE()\\n      const fluidCount = smartBuffer.readInt16BE()'
  )
} else if (!section.includes('const fluidCount = smartBuffer.readInt16BE()')) {
  const blockCountRead = 'const solidBlockCount = smartBuffer.readInt16BE()'
  if (!section.includes(blockCountRead)) throw new Error('Could not locate chunk section block counter: ' + sectionFile)
  section = section.replace(blockCountRead, blockCountRead + '\\n      const fluidCount = smartBuffer.readInt16BE()')
}

section = section.replace(
  'if (bitsPerBlock > 16) throw new Error(`Bits per block is too big: ${bitsPerBlock}`)',
  'if (bitsPerBlock > Math.max(16, maxBitsPerBlock)) throw new Error(`Bits per block is too big: ${bitsPerBlock}`)'
)
fs.writeFileSync(sectionFile, section)

console.log('[Chatly AI] Applied Minecraft 26.4.1 chunk parser patch.')
