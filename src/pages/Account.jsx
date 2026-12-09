import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/hooks/useAuth';
import { money } from '@/lib/data';
import { PageHead, Spinner } from '@/components/ui';
import { ProBadge } from '@/components/monetize';

const PLAN = { week: '7-Day Pass', month: '30-Day Pass', season: 'Season Pass', comp: 'Complimentary', admin: 'Admin' };
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '–');

export default function Account() {
  const { user, loading, login, access, passes, refreshAccess, setAccess } = useAuth();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('');
  const justPaid = params.get('paid') === '1';

  const check = async (tries = 1) => {
    setStatus('checking');
    for (let i = 0; i < tries; i++) {
      try {
        const res = await base44.functions.invoke('billing', { action: 'confirm' });
        if (res.data?.access) setAccess(res.data.access);
        if (res.data?.activated > 0 || res.data?.access?.pro) {
          await refreshAccess();
          setStatus('done');
          return;
        }
      } catch {
        /* try again */
      }
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 3000));
    }
    await refreshAccess();
    setStatus('pending');
  };

  useEffect(() => {
    if (user && justPaid) check(5); // payments can take a few seconds to confirm
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, justPaid]);

  if (loading) return <div className="py-16 flex justify-center"><Spinner size={26} /></div>;
  if (!user) {
    login();
    return null;
  }

  return (
    <div className="max-w-3xl space-y-4">
      <PageHead title="Your account" sub={user.email} />
      {justPaid && status === 'checking' && (
        <div className="card p-4 flex items-center gap-3"><Spinner /> Confirming your payment…</div>
      )}
      {justPaid && status === 'done' && (
        <div className="card p-4 flex items-center gap-3 border-good/50">
          <CheckCircle2 className="text-good" /> Payment confirmed. Welcome to HoopMetrics Pro!
          <button className="btn-ghost ml-auto" onClick={() => setParams({})}>Dismiss</button>
        </div>
      )}
      {justPaid && status === 'pending' && (
        <div className="card p-4 text-sm">
          We haven't received confirmation from the payment provider yet. This usually takes under a minute. <button className="text-brand" onClick={() => check(3)}>Check again</button>
        </div>
      )}

      <div className="card p-5">
        <div className="label">Plan</div>
        {access.pro ? (
          <div className="mt-1">
            <div className="flex items-center gap-2 text-lg font-semibold"><ProBadge /> {PLAN[access.plan] || 'Pro'}</div>
            {access.expiresAt && <p className="text-sm text-muted mt-1">Pro access until {fmt(access.expiresAt)}. Passes don't renew automatically.</p>}
          </div>
        ) : (
          <div className="mt-1">
            <div className="text-lg font-semibold">Free</div>
            <p className="text-sm text-muted mt-1">Upgrade for every team, projected scores, spreads and the matchup predictor.</p>
            <Link to="/pricing" className="btn-primary mt-3">See Pro passes</Link>
          </div>
        )}
        <button className="btn-ghost mt-3 -ml-3" onClick={() => check(1)} disabled={status === 'checking'}>
          <RefreshCw size={14} /> Paid but don't see Pro? Check again
        </button>
      </div>

      {passes?.length > 0 && (
        <div className="card overflow-x-auto">
          <div className="h2 px-4 pt-4">Your passes</div>
          <table className="tbl mt-2">
            <thead><tr><th>Pass</th><th>Status</th><th>From</th><th>Until</th><th className="text-right">Paid</th></tr></thead>
            <tbody>
              {passes.map((p) => {
                const expired = p.status === 'active' && Date.parse(p.expiresAt) < Date.now();
                return (
                  <tr key={p.id}>
                    <td>{PLAN[p.plan] || p.plan}</td>
                    <td className={p.status === 'active' && !expired ? 'text-good' : 'text-muted'}>{expired ? 'expired' : p.status}</td>
                    <td>{fmt(p.startsAt)}</td>
                    <td>{fmt(p.expiresAt)}</td>
                    <td className="text-right">{p.amount ? money(p.amount, p.currency || 'usd') : 'Free'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
