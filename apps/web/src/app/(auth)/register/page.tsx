'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, Field, Input } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/stores/auth';

export default function RegisterPage() {
  const router = useRouter();
  const register = useAuth((s) => s.register);
  const [form, setForm] = useState({ name: '', email: '', password: '', organizationName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const pwOk = form.password.length >= 10 && /[a-zA-Z]/.test(form.password) && /\d/.test(form.password);

  return (
    <form
      className="w-full max-w-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await register({ ...form, organizationName: form.organizationName || undefined });
          router.replace('/dashboard');
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1 className="text-2xl font-semibold tracking-tight">Create your workspace</h1>
      <p className="mt-1 text-sm text-fog-400">An organization is created for you; invite collaborators later.</p>
      <div className="mt-8 space-y-4">
        <Field label="Full name">
          <Input required autoComplete="name" value={form.name} onChange={set('name')} />
        </Field>
        <Field label="Email">
          <Input type="email" required autoComplete="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field label="Password" hint="At least 10 characters with letters and numbers" error={form.password && !pwOk ? 'Too weak' : undefined}>
          <Input type="password" required autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        <Field label="Organization (optional)">
          <Input value={form.organizationName} onChange={set('organizationName')} placeholder="e.g. Riverside Campus Ops" />
        </Field>
        {error && <div className="rounded-md border border-rose/30 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</div>}
        <Button variant="primary" className="w-full" loading={busy} disabled={!pwOk} type="submit">
          Create workspace
        </Button>
      </div>
      <p className="mt-6 text-sm text-fog-400">
        Already registered?{' '}
        <Link className="text-signal hover:underline" href="/login">
          Sign in
        </Link>
      </p>
    </form>
  );
}
