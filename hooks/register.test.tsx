import { expect, mock, test } from 'claude-code/testing'

import { LIMIT, trim } from './trim'

function engine(on: Parameters<Parameters<typeof test>[1]>[1]) {
  const world = {
    tokens: 235_000 as number | undefined,
    store: {} as Record<string, unknown>,
    files: {} as Record<string, string>,
    stdout: 'x',
    extra: {},
    failWrite: false,
    compacts: 0,
    failCompact: false,
    toasts: [] as string[],
    isError: false,
  }
  const clock = mock.clock(on, { now: 1_000_000_000 })
  mock.env(on, { USERPROFILE: 'C:\\Users\\someone' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { tokens: world.tokens, window: 1_000_000 } } }) as never)
  // As in the desktop app: a mod's own compaction is refused, the /compact command is not.
  on('command.run', { command: 'compact' }, () => {
    if (world.failCompact) throw new Error('refused')
    world.compacts += 1
    return {} as never
  })
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'summary', toolUses: [], uuid: 'm1' }] }) as never)
  on('command.register', () => ({ value: { command: 'saver' } }) as never)
  on('ui.toast', (_, e) => {
    world.toasts.push(JSON.stringify(e))
    return { value: undefined } as never
  })
  on('store.get', (_, e) => ({ value: world.store[(e as { key: string }).key] }) as never)
  on('store.set', (_, e) => {
    const { key, value } = e as { key: string; value: unknown }
    world.store[key] = value
    return { value: undefined } as never
  })
  on('fs.write', (_, e) => {
    if (world.failWrite) throw new Error('disk full')
    const { path, ...rest } = e as unknown as { path: string } & Record<string, unknown>
    world.files[path] = String(Object.values(rest).find(v => typeof v === 'string' && v.length > 100) ?? '')
    return { value: undefined } as never
  })
  on('tool.call', { tool: 'Bash' }, () =>
    (world.isError
      ? { isError: true, result: 'no', text: 'no' }
      : { result: { stdout: world.stdout, stderr: '', interrupted: false, ...world.extra } }) as never,
  )
  on('turn.complete', () => ({ text: '' }) as never)
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>EMPTY</Text>
  })
  return { world, clock }
}

const start = { cwd: '/', surface: 'desktop', isInteractive: true } as never
const LONG = Array.from({ length: 1000 }, (_, i) => `line ${i} of the output`).join('\n')
const call = { tool: 'Bash', command: 'ls' } as never
const mount = ($: Parameters<Parameters<typeof test>[1]>[0], isWorking = false) =>
  $.ui.mount({
    plugin: 'token-saver',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { isWorking, hasSurvey: false, isCollapsed: false, maxRows: 10, bodyColumns: 120 } as never,
  })
const out = (r: unknown) => (r as { result: { stdout: string } }).result.stdout

test('long output is shortened at both ends and kept whole on disk', async ($, on) => {
  const { world } = engine(on)
  world.stdout = LONG
  const got = out(await $.tool.call(call))
  expect(got.length < LIMIT).toBe(true)
  expect(got).toContain('line 0 of')
  expect(got).toContain('line 999 of')
  const saved = Object.values(world.files)
  expect(saved.length).toBe(1)
  expect(saved[0], 'the whole output').toBe(LONG)
  expect(got, 'says where').toMatch(/saver-\d+-\d+\.txt/)
  expect(Object.keys(world.files)[0], 'in the person\'s own folder').toMatch(/^C:[\\/]Users[\\/]someone[\\/]\.claude[\\/]mods-logs[\\/]saver-/)
})

test('short, failed, already saved, background and unsaved output is left alone', async ($, on) => {
  const { world } = engine(on)
  world.stdout = 'x'.repeat(LIMIT)
  expect(out(await $.tool.call(call))).toBe(world.stdout)
  world.stdout = LONG
  for (const extra of [{ persistedOutputPath: '/p' }, { isImage: true }, { backgroundTaskId: 'b' }]) {
    world.extra = extra
    expect(out(await $.tool.call(call))).toBe(LONG)
  }
  world.extra = {}
  world.failWrite = true
  expect(out(await $.tool.call(call)), 'not saved, not shortened').toBe(LONG)
  world.failWrite = false
  world.isError = true
  expect(((await $.tool.call(call)) as { isError?: boolean }).isError).toBe(true)
  world.isError = false
  world.store.isOff = true
  expect(out(await $.tool.call(call)), 'off').toBe(LONG)
})

test('the row appears for a long conversation, counts down, and its button compacts', async ($, on) => {
  const { world, clock } = engine(on)
  world.store['last:s1'] = 1_000_000_000
  await $.session.start(start)
  const ui = await mount($)
  expect(await ui.find({ text: /会話が長くなっています（23\.5万/ })).toBeDefined()
  await clock.advance(50 * 60_000)
  expect(await ui.find({ text: /あと約10分で/ }), 'before the cache ends').toBeDefined()
  await clock.advance(15 * 60_000)
  expect(await ui.find({ text: /1時間以上空きました/ }), 'after it ended').toBeDefined()
  await ui.press({ key: 'compact' })
  await clock.settle()
  expect(world.compacts, 'through /compact').toBe(1)
  expect(await ui.find({ text: /要約して短くする/ }), 'no longer busy').toBeDefined()
  world.failCompact = true
  await ui.press({ key: 'compact' })
  await clock.settle()
  expect(world.toasts.join(' '), 'a refusal says what to type').toContain('/compact と打って')
  expect(await ui.find({ text: /要約して短くする/ }), 'and the button is back').toBeDefined()
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [], uuid: 'm0' }] } as never)
  expect(await ui.find({ text: /EMPTY/ }), 'a compaction clears the row').toBeDefined()
  await ui.unmount()
})

test('no row for a short conversation', async ($, on) => {
  const { world } = engine(on)
  world.tokens = 99_000
  await $.session.start(start)
  const ui = await mount($)
  expect(await ui.find({ text: /EMPTY/ })).toBeDefined()
  await ui.unmount()
})

test('while Claude works the row has no button', async ($, on) => {
  engine(on)
  await $.session.start(start)
  const ui = await mount($, true)
  expect(await ui.find({ text: /会話が長く/ })).toBeDefined()
  expect(await ui.find({ text: /要約して短くする/ })).toBeUndefined()
  await ui.unmount()
})

test('trim handles one long line', () => {
  expect(trim('y'.repeat(20_000), 'F')!.length < LIMIT).toBe(true)
  expect(trim('short', 'F')).toBe(null)
})
