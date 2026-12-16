// tests/host/readline.spec.mjs - node:readline host implementation.
//
// Runs unchanged on Node and on QuickJS: the expectations are literal, so neither engine
// needs a reference implementation at runtime.
//   node tests/host/readline.spec.mjs
import { createInterface } from '../../dist-host/core-readline.js'

const out = (typeof print === 'function') ? print : (s) => console.log(s)
let checks = 0
let failures = 0

function check(label, actual, expected) {
  checks++
  const same = JSON.stringify(actual) === JSON.stringify(expected)
  if (!same) {
    failures++
    out('FAIL ' + label + ' expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual))
  }
}

/** Feed fixed chunks through a reader and collect the lines it reports. */
async function linesOf(chunks) {
  const reader = createInterface({
    input: (async function* () {
      for (const chunk of chunks) yield new TextEncoder().encode(chunk)
    })(),
  })
  const lines = []
  for await (const line of reader) lines.push(line)
  return lines
}

check('two complete lines', await linesOf(['alpha\nbeta\n']), ['alpha', 'beta'])
check('line split across chunks', await linesOf(['al', 'pha\nbe', 'ta\n']), ['alpha', 'beta'])
check('CRLF is stripped', await linesOf(['alpha\r\nbeta\r\n']), ['alpha', 'beta'])
check('unterminated final line', await linesOf(['alpha\nbeta']), ['alpha', 'beta'])
check('empty input yields nothing', await linesOf([]), [])
check('blank line is preserved', await linesOf(['\n\n']), ['', ''])

// The line event is the other supported face; callers that subscribe never iterate.
const eventReader = createInterface({
  input: (async function* () { yield new TextEncoder().encode('one\ntwo\n') })(),
})
const seen = []
eventReader.on('line', (line) => seen.push(String(line)))
await new Promise((resolve) => eventReader.once('close', () => resolve()))
check('line events', seen, ['one', 'two'])

out('readline: ' + checks + ' checks, ' + failures + ' failure(s)')
if (failures > 0) throw new Error('readline spec failed')
