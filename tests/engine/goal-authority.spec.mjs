// Exercise npm's live Agent registry, session projections and goal tools under
// a public custom-driver boundary. This checks authorization, not a model reply.
import { Context } from '@deepseek-ai/cordis'
import Sessions from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Agents from '@deepseek-ai/dsh-agent'
import Goals from '@deepseek-ai/dsh-goal'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as GoalTools from '@deepseek-ai/dsh-tool-goal'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

let checks = 0
function equal(actual, expected, label) {
  checks++
  if (actual !== expected) throw new Error(label + ': ' + String(actual) + ' !== ' + String(expected))
}
async function rejects(operation, code) {
  try { await operation() } catch (error) { equal(error.code, code, 'authority rejection'); return }
  throw new Error('expected ' + code)
}
const ctx = new Context()
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
try {
  for (const plugin of [Sessions, Projections, Agents, Goals, Tools, SystemPrompt]) await ctx.plugin(plugin).await()
  await ctx.plugin(GoalTools, {}).await()
  await ctx.fiber.await()
  const detach = []
  const agents = ['goal-agent-a', 'goal-agent-b'].map(id => {
    const session = ctx.sessions.create(id, { meta: { cwd: '/goal-fixture' } })
    session.append('turn/start', { turn: 1 })
    session.append('user/message', createUserMessage({ content: 'Continue development', source: { kind: 'user' } }), { surfaceOp: 'append' })
    const agent = { id, ctx, session, status: 'running' }
    detach.push(ctx.agents.enter(agent))
    return agent
  })
  const tool = name => ctx.tools.get(name)
  const exec = agent => ({ agent, signal: new AbortController().signal, deferContext() {} })
  let release
  const gate = new Promise(resolve => { release = resolve })
  const tasks = agents.map((agent, index) => ctx.agents.withInitiator(agent, async () => {
    await Promise.resolve()
    await gate
    await wait(index ? 1 : 5)
    equal(ctx.agents.currentInitiator(), agent, 'exact identity after suspension')
    const created = await tool('create_goal').execute({ objective: agent.id, max_goal_rounds: 3 }, exec(agent))
    equal(created.goal.objective, agent.id, 'owned goal created')
    await wait(1)
    const read = await tool('get_goal').execute({}, exec(agent))
    equal(read.goal.id, created.goal.id, 'read retains ownership')
    const edited = await tool('update_goal').execute({ action: 'edit', goal_id: read.goal.id, revision: read.goal.revision, objective: agent.id + '-edited' }, exec(agent))
    equal(edited.goal.revision, 2, 'compare-and-set revision')
    equal(edited.goal.objective, agent.id + '-edited', 'owned update')
    await rejects(() => tool('get_goal').execute({}, exec(agents[1 - index])), 'GOAL_TOOL_DRIVER_REQUIRED')
    await ctx.agents.withoutInitiator(async () => {
      await wait(1)
      await rejects(() => tool('get_goal').execute({}, exec(agent)), 'GOAL_TOOL_DRIVER_REQUIRED')
    })
    equal(ctx.agents.currentInitiator(), agent, 'clearing boundary restores identity')
    return edited.goal.id
  }))
  equal(ctx.agents.currentInitiator(), undefined, 'outside boundary has no identity')
  release()
  const ids = await Promise.all(tasks)
  equal(ids[0] === ids[1], false, 'independent goal ids')
  equal(ctx.agents.currentInitiator(), undefined, 'finished drivers leave no identity')
  await rejects(() => tool('get_goal').execute({}, exec(agents[0])), 'GOAL_TOOL_DRIVER_REQUIRED')
  await ctx.agents.withInitiator(agents[0], async () => {
    await wait(1)
    detach[0]()
    await rejects(() => tool('get_goal').execute({}, exec(agents[0])), 'GOAL_TOOL_DRIVER_REQUIRED')
  })
  detach[1]()
} finally { await ctx.fiber.dispose() }
console.log('goal authority checks: ' + checks + ', failures: 0')
console.log('RESULT PASS')
