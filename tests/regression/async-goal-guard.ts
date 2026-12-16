// Run the installed npm guard unchanged; registry/session inputs are minimal fixtures.
import { goalToolExecution, requireDirectHuman } from '../../node_modules/@deepseek-ai/dsh-tool-goal/src/authority.ts'
import { AsyncLocalStorage } from '../../packages/host/core-async-hooks/src/index.ts'
const storage = new AsyncLocalStorage<unknown>()
const agents = ['a', 'b'].map(id => ({ id, status: 'running', session: {
  header: { origin: 'root' }, snapshotEvents: () => [{ type: 'turn/start' }, { type: 'user/message', data: { source: { kind: 'user' } } }],
} }))
const live = new Map(agents.map(agent => [agent.id, agent]))
const ctx = { agents: { get: (id: string) => live.get(id), currentInitiator: () => storage.getStore(), turnBoundaryOf: () => ({ openTurnStartSeq: 0 }) } }
let checks = 0
function guard(agent: unknown): void {
  const execution = goalToolExecution(ctx as never, { agent } as never)
  requireDirectHuman(ctx as never, execution)
  checks++
}
function rejected(agent: unknown, expected: string): void {
  try { guard(agent) } catch (error) {
    if ((error as { code?: string }).code === expected) { checks++; return }
    throw error
  }
  throw new Error('authorization accepted an invalid identity')
}
await Promise.all(agents.map(agent => storage.run(agent, async () => {
  await 0
  await new Promise(resolve => setTimeout(resolve, agent.id === 'a' ? 5 : 1))
  guard(agent)
  rejected(agents.find(other => other !== agent), 'GOAL_TOOL_DRIVER_REQUIRED')
  await storage.run(undefined, async () => { await 0; rejected(agent, 'GOAL_TOOL_DRIVER_REQUIRED') })
  guard(agent)
  live.delete(agent.id)
  rejected(agent, 'GOAL_TOOL_DRIVER_REQUIRED')
})))
rejected(undefined, 'GOAL_TOOL_AGENT_REQUIRED')
console.log('real npm goal authority checks: ' + checks + ', failures: 0')
