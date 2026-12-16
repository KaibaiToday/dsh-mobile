/** Host implementation of node:repl.
 *
 * A REPL needs a terminal to read from and a terminal to draw on; a phone app has neither,
 * so there is nothing honest to provide. The module exists so imports resolve, and every
 * entry point reports the platform fact instead of returning a session that cannot work.
 */

function unavailable(operation: string): never {
  const err = new Error('node:repl.' + operation + ' is not available on this host: a REPL needs an interactive terminal, and a mobile app has no controlling TTY') as Error & { code: string }
  err.code = 'ENOTSUP'
  throw err
}

/** Starting a REPL is not possible without a terminal. */
export function start(): never { unavailable('start') }

/** A REPL server needs the same terminal. */
export class REPLServer {
  constructor() { unavailable('REPLServer') }
}

export class Recoverable extends Error {}

export const REPL_MODE_SLOPPY = Symbol.for('repl.sloppy')
export const REPL_MODE_STRICT = Symbol.for('repl.strict')

export default { start, REPLServer, Recoverable, REPL_MODE_SLOPPY, REPL_MODE_STRICT }
