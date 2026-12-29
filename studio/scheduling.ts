// One FIFO per project. Select the least recently served project at each
// dispatch so a long batch cannot monopolise a lane. Do not preempt live work.
export class FairLane {
  private order = new Map<string, number>()
  private tick = 0
  private pick<T extends { project: string }>(queue: T[], order: Map<string, number>) {
    let chosen = -1
    for (let i = 0; i < queue.length; i++) {
      if (chosen === -1 || (order.get(queue[i].project) ?? 0) < (order.get(queue[chosen].project) ?? 0))
        chosen = i
    }
    return chosen
  }
  take<T extends { project: string }>(queue: T[]): T | undefined {
    const next = queue[this.pick(queue, this.order)]
    if (next) this.order.set(next.project, ++this.tick)
    return next
  }
  preview<T extends { project: string }>(queue: T[]) {
    const left = [...queue],
      order = new Map(this.order),
      out: T[] = []
    let tick = this.tick
    while (left.length) {
      const [next] = left.splice(this.pick(left, order), 1)
      order.set(next.project, ++tick)
      out.push(next)
    }
    return out
  }
}
