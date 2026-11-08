import { execute } from './core'
import { createMockContext } from './mock'

self.onmessage = async (ev: MessageEvent) => {
  const { code, runId } = ev.data as { code: string; runId: number }
  const trace = await execute({ code, runId, createContext: createMockContext })
  ;(self as unknown as { postMessage: (m: unknown) => void }).postMessage(trace)
}
