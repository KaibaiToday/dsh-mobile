// A deterministic model drives the shipped npm AgentLoop and actual goal tools.
import { Context } from '@deepseek-ai/cordis'
import Sessions from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Goals from '@deepseek-ai/dsh-goal'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Llm, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as GoalTools from '@deepseek-ai/dsh-tool-goal'
let checks = 0
const equal = (actual, expected, label) => {
  checks++
  if (actual !== expected) throw new Error(label + ': ' + actual + ' !== ' + expected)
}
const ctx = new Context()
const errors = []
const counts = new Map()
let starts = 0
const overlap = Promise.withResolvers()
const idleDisposers = []
const creation = new AbortController()
const creationTimer = setTimeout(() => creation.abort(new Error('scripted agent creation timed out')), 10000)
async function withSignal(promise, signal) {
  if (signal?.aborted) throw signal.reason
  if (!signal) return promise
  let stop
  const aborted = new Promise((_, reject) => { stop = () => reject(signal.reason); signal.addEventListener('abort', stop, { once: true }) })
  try { return await Promise.race([promise, aborted]) }
  finally { signal.removeEventListener('abort', stop) }
}
function* call(id, name, args) {
  const argumentsJson = JSON.stringify(args)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: argumentsJson }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: argumentsJson } }
  yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}
class Model extends LlmAdapter {
  async resolveModel(provider, model) { return { provider, id: model, name: model } }
  async *stream(options) {
    const agent = ctx.agents.requireInitiator()
    const step = counts.get(agent.id) ?? 0
    counts.set(agent.id, step + 1)
    if (step === 0) { if (++starts === 2) overlap.resolve(); await withSignal(overlap.promise, options.signal) }
    await new Promise(resolve => setTimeout(resolve, 1))
    equal(ctx.agents.requireInitiator(), agent, 'model identity across suspension')
    equal(options.sessionId, agent.id, 'model request attribution')
    if (step === 0) yield* call(agent.id + '-create', 'create_goal', { objective: 'Develop ' + agent.id, max_goal_rounds: 3 })
    else if (step === 1) yield* call(agent.id + '-get', 'get_goal', {})
    else if (step === 2) {
      const goal = ctx.goals.get(agent)
      if (!goal) throw new Error('model did not observe a created goal')
      yield* call(agent.id + '-update', 'update_goal', { goal_id: goal.id, revision: goal.revision, action: 'edit', objective: 'Verified ' + agent.id })
    } else {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: 'Goal verified' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Goal verified' } }
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
}
try {
  for (const plugin of [Llm, Sessions, Projections, SystemPrompt, Tools, NativeExecutor, Agents, Goals]) await ctx.plugin(plugin).await()
  await ctx.plugin(GoalTools, {}).await()
  await ctx.plugin(AgentLoop, { agents: [] }).await()
  await ctx.fiber.await()
  ctx.llm.registerAdapter(['fixture'], new Model())
  ctx.on('agent/error', event => { errors.push(String(event.error?.stack ?? event.error)) })
  const agents = await withSignal(Promise.all(['loop-a', 'loop-b'].map(id => ctx.agentLoop.create(id, { provider: 'fixture', model: 'scripted' }))), creation.signal)
  clearTimeout(creationTimer)
  const deadline = new Promise((_, reject) => { const timeout = setTimeout(() => reject(new Error('scripted goal drivers timed out')), 10000); ctx.effect(() => () => clearTimeout(timeout)) })
  const idle = agents.map(agent => new Promise(resolve => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => { if (subject === agent && status === 'idle') { dispose(); resolve() } })
    idleDisposers.push(dispose)
  }))
  for (const agent of agents) agent.followup(createUserMessage({ content: 'Continue autonomous development', source: { kind: 'user' } }))
  await Promise.race([Promise.all(idle), deadline])
  equal(errors.length, 0, 'loop errors: ' + errors.join('\n'))
  for (const agent of agents) {
    equal(counts.get(agent.id), 4, 'model completed all tool steps')
    equal(ctx.goals.get(agent).objective, 'Verified ' + agent.id, 'goal belongs to calling session')
    equal(ctx.goals.get(agent).revision, 2, 'goal update committed')
    const events = agent.session.snapshotEvents()
    const outputs = events.filter(event => event.type === 'tool/result')
    equal(outputs.length, 3, 'all tool results logged')
    equal(outputs.every(event => !event.data.message.isError && !event.data.error), true, 'all goal calls succeeded')
    const calls = events.filter(event => event.type === 'tool/call')
    equal(calls.map(event => event.data.name).join(','), 'create_goal,get_goal,update_goal', 'exact goal tool sequence')
    equal(events.some(event => event.type === 'turn/end'), true, 'turn closed')
  }
  equal(ctx.agents.currentInitiator(), undefined, 'completed drivers release identity')
} finally {
  clearTimeout(creationTimer)
  overlap.resolve()
  for (const dispose of idleDisposers) dispose()
  await ctx.fiber.dispose()
}
console.log('agent goal loop checks: ' + checks + ', failures: 0')
console.log('RESULT PASS')
