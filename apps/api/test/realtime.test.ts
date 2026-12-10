import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import WebSocket from 'ws';
import type { ServerMessage } from '@dt/shared';
import { hub } from '../src/realtime/hub';
import { app, createProject, resetDb, signup } from './helpers';

let server: Server;
let base: string;
let s: Awaited<ReturnType<typeof signup>>;
let envId: string;

beforeAll(async () => {
  await resetDb();
  server = createServer(app());
  hub.attach(server);
  await new Promise<void>((r) => server.listen(0, r));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  s = await signup('Rt');
  envId = (await createProject(s.c, s.orgId)).envId;
});

afterAll(async () => {
  hub.close();
  await new Promise((r) => server.close(r));
});

async function connect(c = s.c) {
  const { ticket } = (await c.post('/api/auth/ws-ticket')).body;
  const ws = new WebSocket(`${base}?ticket=${encodeURIComponent(ticket)}`, { headers: { Origin: 'http://localhost:3000' } });
  const messages: ServerMessage[] = [];
  ws.on('message', (d) => messages.push(JSON.parse(String(d))));
  await new Promise((res, rej) => {
    ws.once('open', res);
    ws.once('error', rej);
  });
  const waitFor = async (pred: (m: ServerMessage) => boolean, ms = 3000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const m = messages.find(pred);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`timeout waiting for message; got ${JSON.stringify(messages)}`);
  };
  return { ws, messages, waitFor };
}

describe('realtime websocket', () => {
  it('rejects connections without a valid ticket', async () => {
    const ws = new WebSocket(`${base}?ticket=bogus`);
    const code = await new Promise((r) => ws.once('unexpected-response', (_req, res) => r(res.statusCode)));
    expect(code).toBe(401);
  });

  it('rejects disallowed browser origins', async () => {
    const { ticket } = (await s.c.post('/api/auth/ws-ticket')).body;
    const ws = new WebSocket(`${base}?ticket=${ticket}`, { headers: { Origin: 'https://evil.example' } });
    const code = await new Promise((r) => ws.once('unexpected-response', (_req, res) => r(res.statusCode)));
    expect(code).toBe(403);
  });

  it('delivers live sensor readings to authorized subscribers only', async () => {
    const mine = await connect();
    mine.ws.send(JSON.stringify({ type: 'subscribe', channel: `env:${envId}:sensors` }));
    await mine.waitFor((m) => m.type === 'subscribed');

    const intruder = await signup('Intruder');
    const theirs = await connect(intruder.c);
    theirs.ws.send(JSON.stringify({ type: 'subscribe', channel: `env:${envId}:sensors` }));
    await theirs.waitFor((m) => m.type === 'error' && /not permitted/.test(m.message));

    const created = await s.c.post(`/api/environments/${envId}/sensors`, { name: 'Ext', type: 'NOISE', source: 'EXTERNAL' });
    await request(app()).post('/api/ingest/readings').set('X-Sensor-Key', created.body.apiKey).send({ readings: [{ value: 61.5 }] });
    const msg = await mine.waitFor((m) => m.type === 'sensor.reading');
    expect(msg.type === 'sensor.reading' && msg.readings[0]!.value).toBe(61.5);
    await new Promise((r) => setTimeout(r, 100));
    expect(theirs.messages.some((m) => m.type === 'sensor.reading')).toBe(false);
    mine.ws.close();
    theirs.ws.close();
  });

  it('validates channel names and answers pings', async () => {
    const c = await connect();
    c.ws.send(JSON.stringify({ type: 'subscribe', channel: '../../etc' }));
    await c.waitFor((m) => m.type === 'error' && m.message === 'Invalid channel');
    c.ws.send('not json');
    await c.waitFor((m) => m.type === 'error' && m.message === 'Malformed message');
    c.ws.send(JSON.stringify({ type: 'ping' }));
    await c.waitFor((m) => m.type === 'pong');
    c.ws.close();
  });
});
