/**
 * WebSocket hub. Clients connect to /ws?ticket=<single-use ticket> and then
 * subscribe to channels. Every subscription is authorized against the same
 * project RBAC used by the REST API.
 *
 * Channels:
 *   env:<environmentId>:sensors   live sensor readings
 *   env:<environmentId>:alerts    alerts
 *   sim:<runId>                   simulation frames / status
 */
import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Request } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type { ClientMessage, ServerMessage } from '@dt/shared';
import { corsOrigins } from '../config';
import { prisma } from '../db';
import { consumeWsTicket } from '../lib/tokens';
import { logger } from '../logger';
import { authorizeEnvironment, authorizeRun } from '../modules/access';

interface Client {
  ws: WebSocket;
  userId: string;
  role: 'USER' | 'ADMIN';
  channels: Set<string>;
  alive: boolean;
}

const MAX_SUBSCRIPTIONS = 50;
const CHANNEL_RE = /^(env:[a-zA-Z0-9_-]{1,64}:(sensors|alerts)|sim:[a-zA-Z0-9_-]{1,64})$/;

class Hub {
  private wss: WebSocketServer | null = null;
  private channels = new Map<string, Set<Client>>();
  private heartbeat: NodeJS.Timeout | null = null;

  attach(server: HttpServer) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '', 'http://localhost');
      if (url.pathname !== '/ws') return socket.destroy();
      const origin = req.headers.origin;
      if (origin && !corsOrigins.includes(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        return socket.destroy();
      }
      void this.authenticate(req, url).then((user) => {
        if (!user) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          return socket.destroy();
        }
        this.wss!.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws, user));
      });
    });
    this.heartbeat = setInterval(() => {
      for (const set of this.channels.values()) for (const c of set) if (c.ws.readyState !== WebSocket.OPEN) this.drop(c);
      this.wss?.clients.forEach((ws) => {
        const c = (ws as WebSocket & { client?: Client }).client;
        if (c && !c.alive) return ws.terminate();
        if (c) c.alive = false;
        ws.ping();
      });
    }, 30_000);
    this.heartbeat.unref();
  }

  private async authenticate(_req: IncomingMessage, url: URL) {
    const ticket = url.searchParams.get('ticket');
    if (!ticket) return null;
    const userId = await consumeWsTicket(ticket);
    if (!userId) return null;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, disabled: true, email: true, name: true } });
    if (!user || user.disabled) return null;
    return user;
  }

  private onConnection(ws: WebSocket, user: { id: string; role: 'USER' | 'ADMIN'; email: string; name: string }) {
    const client: Client = { ws, userId: user.id, role: user.role, channels: new Set(), alive: true };
    (ws as WebSocket & { client?: Client }).client = client;
    ws.on('pong', () => (client.alive = true));
    ws.on('close', () => this.drop(client));
    ws.on('error', () => this.drop(client));
    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return this.send(client, { type: 'error', message: 'Malformed message' });
      }
      void this.handle(client, msg, user);
    });
    this.send(client, { type: 'hello', userId: user.id });
  }

  private async handle(client: Client, msg: ClientMessage, user: { id: string; role: 'USER' | 'ADMIN'; email: string; name: string }) {
    if (msg.type === 'ping') return this.send(client, { type: 'pong' });
    if (msg.type !== 'subscribe' && msg.type !== 'unsubscribe') return this.send(client, { type: 'error', message: 'Unknown message type' });
    const channel = String(msg.channel ?? '');
    if (!CHANNEL_RE.test(channel)) return this.send(client, { type: 'error', message: 'Invalid channel', channel });
    if (msg.type === 'unsubscribe') {
      client.channels.delete(channel);
      this.channels.get(channel)?.delete(client);
      return;
    }
    if (client.channels.size >= MAX_SUBSCRIPTIONS) return this.send(client, { type: 'error', message: 'Too many subscriptions', channel });
    // authorize using the REST authorization functions
    const fakeReq = { user: { ...user, sessionId: '' } } as unknown as Request;
    try {
      if (channel.startsWith('env:')) await authorizeEnvironment(fakeReq, channel.split(':')[1]!, 'project:read');
      else await authorizeRun(fakeReq, channel.slice(4), 'project:read');
    } catch {
      return this.send(client, { type: 'error', message: 'Not found or not permitted', channel });
    }
    client.channels.add(channel);
    let set = this.channels.get(channel);
    if (!set) this.channels.set(channel, (set = new Set()));
    set.add(client);
    this.send(client, { type: 'subscribed', channel });
  }

  private drop(client: Client) {
    for (const ch of client.channels) {
      const set = this.channels.get(ch);
      set?.delete(client);
      if (set && set.size === 0) this.channels.delete(ch);
    }
    client.channels.clear();
  }

  private send(client: Client, msg: ServerMessage) {
    if (client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(msg));
  }

  hasSubscribers(channel: string): boolean {
    return (this.channels.get(channel)?.size ?? 0) > 0;
  }

  publish(channel: string, msg: ServerMessage) {
    const set = this.channels.get(channel);
    if (!set?.size) return;
    const data = JSON.stringify(msg);
    for (const c of set) {
      // drop frames for slow consumers instead of buffering unboundedly
      if (c.ws.readyState === WebSocket.OPEN && c.ws.bufferedAmount < 4 * 1024 * 1024) c.ws.send(data);
    }
  }

  close() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.wss?.clients.forEach((ws) => ws.terminate());
    this.wss?.close();
    logger.info('realtime hub closed');
  }
}

export const hub = new Hub();
