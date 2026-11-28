import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { LIMIT, trim } from './trim'

const size = atom({ plugin: 'token-saver', key: 'size' } as const, null)
const now = atom({ plugin: 'token-saver', key: 'now' } as const, 0)
const isBusy = atom({ plugin: 'token-saver', key: 'isBusy' } as const, false)
const isOff = atom({ plugin: 'token-saver', key: 'isOff' } as const, false)

const COMMAND = 'saver'
const OFF_KEY = 'isOff'
const STATS_KEY = 'stats'
const LONG = 100_000
const MINUTE = 60_000
// The prompt cache lives an hour after the last request; the row counts down over its last part.
const CACHE_MIN = 60
const WARN_MIN = 45

let isReady = false
let saves = 0

async function readOff($: EngineInterface): Promise<boolean> {
  return (await $.store.get(OFF_KEY)) === true
}

/** Measures the conversation; `lastAt` is when the model last answered. */
async function measure($: EngineInterface, lastAt: number): Promise<void> {
  const { context } = await $.session.usage()
  const tokens = context.tokens
  await update($, size, () => (tokens === undefined ? null : { tokens, lastAt }))
  const at = await $.clock.now()
  await update($, now, () => at)
}

async function setUp($: EngineInterface): Promise<void> {
  if (isReady) return
  isReady = true
  try {
    await $.command.register({ name: COMMAND, description: 'トークン節約: "/saver" で状態、"/saver off" で止める、"/saver on" で再開' })
  } catch (error) {
    void $.ui.toast(`token-saver: /${COMMAND} は使えません (${String(error)})`)
  }
  try {
    const off = await readOff($)
    await update($, isOff, () => off)
    await update($, isBusy, () => false)
    const last = await $.store.get(`last:${await $.session.id()}`)
    await measure($, typeof last === 'number' ? last : 0)
  } catch {
    // The row starts empty; the next answer fills it in.
  }
  $.clock.every(MINUTE, () => {
    void (async () => {
      const at = await $.clock.now()
      await update($, now, () => at)
    })().catch(() => undefined)
  })
}

async function compact($: EngineInterface): Promise<void> {
  if (await read($, isBusy)) return
  await update($, isBusy, () => true)
  try {
    // $.session.compact is refused in the desktop app's sessions; the person's own /compact is not.
    await $.command.run({
      command: 'compact',
      args: 'Keep the decisions made, the file paths, what is done and verified, what is still open, and what the user asked for and prefers.',
    })
  } catch (error) {
    void $.ui.toast(`要約できませんでした。入力欄に /compact と打ってください (${String(error)})`)
  } finally {
    await update($, isBusy, () => false)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await setUp($)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      try {
        await setUp($)
        const at = await $.clock.now()
        await $.store.set(`last:${await $.session.id()}`, at)
        await measure($, at)
      } catch {
        // The row keeps the last figures.
      }
    }
    return done
  })

  // However a compaction was started, the old size no longer holds; the next answer gives the new one.
  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && !('skip' in done && done.skip !== undefined)) {
      try {
        await update($, size, () => null)
      } catch {
        // The next answer corrects it.
      }
    }
    return done
  }).catch(($, e, next) => next(e))

  for (const tool of ['Bash', 'PowerShell'] as const) {
    on('tool.call', { tool }, async ($, e, next) => {
      const ran = await next(e)
      try {
        if (ran.deny !== undefined || ran.isError === true) return ran
        const out = ran.result
        if (out.stdout.length <= LIMIT || out.isImage === true || out.persistedOutputPath !== undefined || out.backgroundTaskId !== undefined) return ran
        if (await readOff($)) return ran
        saves += 1
        const home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.').replaceAll('\\', '/')
        const path = `${home}/.claude/mods-logs/saver-${await $.clock.now()}-${saves}.txt`
        const short = trim(out.stdout, path)
        if (short === null) return ran
        await $.fs.write(path, out.stdout)
        try {
          const was = (await $.store.get(STATS_KEY)) as { cuts: number; chars: number } | undefined
          await $.store.set(STATS_KEY, { cuts: (was?.cuts ?? 0) + 1, chars: (was?.chars ?? 0) + out.stdout.length - short.length })
        } catch {
          // Only the figures are lost.
        }
        return { result: { ...out, stdout: short }, ...(ran.context === undefined ? {} : { context: ran.context }) } as typeof ran
      } catch {
        // Not saved, so not shortened.
        return ran
      }
    }).catch(($, e, next) => next(e))
  }

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const have = await read($, size)
    if (e.props.hasSurvey || have === null || have.tokens < LONG || (await read($, isOff))) return next(e)
    const at = await read($, now)
    const busy = await read($, isBusy)
    const idle = have.lastAt === 0 ? 0 : Math.floor((at - have.lastAt) / MINUTE)
    const big = `${(have.tokens / 10_000).toFixed(1)}万トークン`
    const say =
      e.props.isWorking || idle < WARN_MIN
        ? `会話が長くなっています（${big}）`
        : idle < CACHE_MIN
          ? `あと約${CACHE_MIN - idle}分で覚え直しになります（${big}）。続けるなら今の要約がお得`
          : `1時間以上空きました。送ると${big}を覚え直します。別の話なら新しい会話がお得`
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Text dimColor>{busy ? '会話を要約しています…' : say}</Text>
        {busy || e.props.isWorking ? null : <Button key="compact" label="要約して短くする" onPress={() => void compact($)} />}
      </Box>
    )
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'off' || arg === 'on') {
      await $.store.set(OFF_KEY, arg === 'off')
      await update($, isOff, () => arg === 'off')
      return { text: arg === 'off' ? 'トークン節約を止めました。再開: /saver on' : 'トークン節約を再開しました。' }
    }
    const stats = (await $.store.get(STATS_KEY)) as { cuts: number; chars: number } | undefined
    return {
      text: [
        `長い出力の切り詰め: これまで${stats?.cuts ?? 0}回、${stats?.chars ?? 0}文字を省きました。`,
        `${LIMIT}文字を超えたコマンドの結果が対象です。全文は mods-logs フォルダに残ります。`,
        `今の状態: ${(await readOff($)) ? '停止中' : '動作中'}　／　止める: /saver off　再開: /saver on`,
      ].join('\n'),
    }
  })
}
