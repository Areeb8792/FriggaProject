import { useEffect, useState } from 'react';

interface Account { enabled: boolean; login: string | null }

export function AccountControl() {
  const [account, setAccount] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const outcome = new URLSearchParams(window.location.search).get('auth');
    if (outcome === 'success') {
      try { window.localStorage.setItem('repolens-auth', String(Date.now())); } catch { /* storage disabled */ }
      window.history.replaceState(null, '', '/');
    } else if (outcome) setError(outcome === 'cancelled' ? 'Sign-in cancelled.' : 'Sign-in failed. Please retry.');
    void fetch('/api/auth/me', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error();
        return await response.json() as Account;
      })
      .then(value => { if (!controller.signal.aborted) setAccount(value); })
      .catch(() => { if (!controller.signal.aborted) setError('Account unavailable. Refresh to retry.'); });
    const changed = (event: StorageEvent) => {
      if (event.key === 'repolens-auth') window.location.reload();
    };
    window.addEventListener('storage', changed);
    return () => { controller.abort(); window.removeEventListener('storage', changed); };
  }, []);
  async function logout() {
    setBusy(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-RepoLens': 'logout' } });
      if (!response.ok) throw new Error();
      try { window.localStorage.setItem('repolens-auth', String(Date.now())); } catch { /* storage disabled */ }
      window.location.replace('/');
    } catch {
      setError('Sign-out failed. Retry.');
      setBusy(false);
    }
  }
  return <>
    {error && <small role="alert">{error}</small>}
    {account?.enabled && (account.login
      ? <button type="button" className="btn btn--header-outline btn--sm" disabled={busy}
          onClick={() => void logout()}>@{account.login} · Sign out</button>
      : <a className="btn btn--header-outline btn--sm" href="/api/auth/github"
          title="Guest history stays in this browser. Sign in to access GitHub account history.">Sign in with GitHub</a>)}
  </>;
}
