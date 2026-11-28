/** The conversation as last measured: its size, and when the model last answered (0: unknown). */
export type Size = { tokens: number; lastAt: number }

declare module 'claude-code' {
  interface PluginState {
    'token-saver': { size: Size | null; now: number; isBusy: boolean; isOff: boolean }
  }
}
