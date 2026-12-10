import type { APIRequestContext, Page } from '@playwright/test';

export const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Registers through the UI-facing API on the page's origin so auth cookies land in the browser context. */
export async function registerViaApi(page: Page, name = 'E2E User') {
  const email = `e2e-${uid()}@example.test`;
  const password = 'correct-horse-42';
  const res = await page.request.post('/api/auth/register', { data: { name, email, password }, headers: { Origin: baseOrigin(page) } });
  if (!res.ok()) throw new Error(`register failed: ${res.status()} ${await res.text()}`);
  return { email, password };
}

export function baseOrigin(page: Page) {
  return new URL(page.url() === 'about:blank' ? (process.env.E2E_BASE_URL ?? 'http://localhost:3000') : page.url()).origin;
}

export async function api<T>(req: APIRequestContext, page: Page, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, data?: unknown): Promise<T> {
  const res = await req.fetch(`/api${path}`, { method, data: data as object | undefined, headers: { Origin: baseOrigin(page) } });
  if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${await res.text()}`);
  return (res.status() === 204 ? null : await res.json()) as T;
}

export async function createProject(page: Page, name = 'E2E City') {
  const { organizations } = await api<{ organizations: { id: string; role: string | null }[] }>(page.request, page, 'GET', '/orgs');
  const org = organizations.find((o) => o.role === 'OWNER')!;
  const { project } = await api<{ project: { id: string; environments: { id: string }[] } }>(page.request, page, 'POST', '/projects', {
    organizationId: org.id,
    name,
    kind: 'CITY',
    latitude: 52.37,
    longitude: 4.89,
  });
  return { projectId: project.id, envId: project.environments[0]!.id };
}
