import { EventEmitter } from "node:events";

export type TwiggyEvent =
  | { type: "cart.updated"; user_id: string; cart_version: number; source: string }
  | { type: "order.updated"; user_id: string; order_id: string; status: string; at: string };

/** In-process pub/sub keyed by user. Feeds SSE streams (live cart + live tracking). */
export class EventBus {
  private emitter = new EventEmitter();
  constructor() {
    this.emitter.setMaxListeners(0);
  }
  emit(event: TwiggyEvent) {
    this.emitter.emit(`user:${event.user_id}`, event);
  }
  subscribe(userId: string, fn: (e: TwiggyEvent) => void): () => void {
    const key = `user:${userId}`;
    this.emitter.on(key, fn);
    return () => this.emitter.off(key, fn);
  }
}
