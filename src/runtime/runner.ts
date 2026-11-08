// 主线程侧：超时即 terminate 并重建 worker，页面永不因用户代码卡死。
import type { Trace } from './schema'

export interface Runner {
  run(code: string, fixtureKey?: string, tone?: 'ok' | 'fail'): Promise<Trace>
  dispose(): void
}

export function createRunner(timeoutMs = 5000): Runner {
  let worker: Worker | null = null
  let seq = 0

  function boot(): Worker {
    return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  }

  function stub(runId: number, terminatedBy: 'timeout' | 'error'): Trace {
    return {
      runId,
      events: [
        { type: 'run.start', runId },
        { type: 'note', text: `terminated: ${terminatedBy}` },
        { type: 'run.end', terminatedBy },
      ],
      terminatedBy,
    }
  }

  return {
    run(code: string, fixtureKey?: string, tone?: 'ok' | 'fail'): Promise<Trace> {
      seq += 1
      const runId = seq
      const w = (worker ??= boot())
      return new Promise<Trace>((resolve) => {
        const timer = setTimeout(() => {
          w.terminate()
          worker = null
          resolve(stub(runId, 'timeout'))
        }, timeoutMs)
        w.onmessage = (e: MessageEvent) => {
          clearTimeout(timer)
          resolve(e.data as Trace)
        }
        w.onerror = () => {
          clearTimeout(timer)
          w.terminate()
          worker = null
          resolve(stub(runId, 'error'))
        }
        w.postMessage({ code, runId, fixtureKey, tone })
      })
    },
    dispose() {
      worker?.terminate()
      worker = null
    },
  }
}
