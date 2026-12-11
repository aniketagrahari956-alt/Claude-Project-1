'use client';
/**
 * Realtime client: obtains a single-use ticket over REST, connects to the
 * API WebSocket, re-subscribes after reconnects (exponential backoff).
 */
import type { ServerMessage } from '@dt/shared';
import { post } from './api';

type Listener = (msg: ServerMessage) => void;

function wsUrl(): string {
  const env = process.env.NEXT_PUBLIC_WS_URL;
  if (env) return env;
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`;
}

class RealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private connecting: Promise<void> | null = null;
  private backoff = 1000;
  private closedByUser = false;
  status: 'idle' | 'connecting' | 'open' | 'closed' = 'idle';
  private statusListeners = new Set<(s: RealtimeClient['status']) => void>();

  onStatus(fn: (s: RealtimeClient['status']) => void) {
    this.statusListeners.add(fn);
    fn(this.status);
    return () => this.statusListeners.delete(fn);
  }

  private setStatus(s: RealtimeClient['status']) {
    this.status = s;
    this.statusListeners.forEach((f) => f(s));
  }

  private async connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    if (this.connecting) return this.connecting;
    this.closedByUser = false;
    this.setStatus('connecting');
    this.connecting = (async () => {
      try {
        const { ticket } = await post<{ ticket: string }>('/auth/ws-ticket');
        const ws = new WebSocket(`${wsUrl()}?ticket=${encodeURIComponent(ticket)}`);
        this.ws = ws;
        ws.onopen = () => {
          this.backoff = 1000;
          this.setStatus('open');
          for (const ch of this.listeners.keys()) ws.send(JSON.stringify({ type: 'subscribe', channel: ch }));
        };
        ws.onmessage = (ev) => {
          let msg: ServerMessage;
          try {
            msg = JSON.parse(ev.data as string);
          } catch {
            return;
          }
          const ch = 'channel' in msg ? msg.channel : undefined;
          if (ch) this.listeners.get(ch)?.forEach((l) => l(msg));
        };
        ws.onclose = () => {
          this.ws = null;
          this.setStatus('closed');
          if (!this.closedByUser && this.listeners.size) this.scheduleReconnect();
        };
      } catch {
        this.setStatus('closed');
        this.scheduleReconnect();
      } finally {
        this.connecting = null;
      }
    })();
    return this.connecting;
  }

  private scheduleReconnect() {
    const delay = this.backoff;
    this.backoff = Math.min(this.backoff * 2, 30_000);
    setTimeout(() => {
      if (this.listeners.size) void this.connect();
    }, delay);
  }

  subscribe(channel: string, fn: Listener): () => void {
    let set = this.listeners.get(channel);
    const isNew = !set;
    if (!set) this.listeners.set(channel, (set = new Set()));
    set.add(fn);
    if (this.ws?.readyState === WebSocket.OPEN && isNew) this.ws.send(JSON.stringify({ type: 'subscribe', channel }));
    else void this.connect();
    return () => {
      const s = this.listeners.get(channel);
      s?.delete(fn);
      if (s && s.size === 0) {
        this.listeners.delete(channel);
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'unsubscribe', channel }));
      }
      if (this.listeners.size === 0) {
        this.closedByUser = true;
        this.ws?.close();
      }
    };
  }
}

export const realtime = typeof window !== 'undefined' ? new RealtimeClient() : (null as unknown as RealtimeClient);
