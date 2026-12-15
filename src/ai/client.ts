// The page's side of the search worker: send a task, get a promise of its answer.
import type { Task } from './worker.ts'

type Reply = { id: number; ok?: unknown; err?: string }

export class SearchWorker {
  private worker: Worker | null = null
  private calls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private seq = 0

  call<T>(task: Task): Promise<T> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<Reply>) => {
        const c = this.calls.get(e.data.id)
        if (!c) return
        this.calls.delete(e.data.id)
        if (e.data.err) c.reject(new Error(e.data.err))
        else c.resolve(e.data.ok)
      }
    }
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.calls.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.worker!.postMessage({ id, task })
    })
  }

  dispose() {
    this.worker?.terminate()
    this.worker = null
    for (const c of this.calls.values()) c.reject(new Error('stopped'))
    this.calls.clear()
  }
}
