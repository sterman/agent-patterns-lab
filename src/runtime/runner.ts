// 主线程侧：超时即 terminate 并重建 worker，页面永不因用户代码卡死。
// 两种宿主各持自己的 worker：手写页（47 KB）与框架页（含 langgraph）互不拖累。
import type { Trace } from './schema'

export interface Runner {
  run(code: string, fixtureKey?: string, tone?: 'ok' | 'fail', framework?: boolean): Promise<Trace>
  dispose(): void
}

type Kind = 'hand' | 'framework'

export function createRunner(timeoutMs = 5000): Runner {
  const workers: Record<Kind, Worker | null> = { hand: null, framework: null }
  let seq = 0

  function boot(kind: Kind): Worker {
    return kind === 'framework'
      ? new Worker(new URL('./worker-framework.ts', import.meta.url), { type: 'module' })
      : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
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
      // 终局桩没有 provider 参与，消息域为空数组（不是 undefined）：UI 侧不必区分「没有消息」与「字段缺失」。
      messages: [],
    }
  }

  return {
    run(code: string, fixtureKey?: string, tone?: 'ok' | 'fail', framework?: boolean): Promise<Trace> {
      seq += 1
      const runId = seq
      const kind: Kind = framework ? 'framework' : 'hand'
      const w = (workers[kind] ??= boot(kind))
      return new Promise<Trace>((resolve) => {
        const timer = setTimeout(() => {
          w.terminate()
          workers[kind] = null
          resolve(stub(runId, 'timeout'))
        }, timeoutMs)
        w.onmessage = (e: MessageEvent) => {
          clearTimeout(timer)
          resolve(e.data as Trace)
        }
        w.onerror = () => {
          clearTimeout(timer)
          w.terminate()
          workers[kind] = null
          resolve(stub(runId, 'error'))
        }
        w.postMessage({ code, runId, fixtureKey, tone })
      })
    },
    dispose() {
      workers.hand?.terminate()
      workers.framework?.terminate()
      workers.hand = null
      workers.framework = null
    },
  }
}
