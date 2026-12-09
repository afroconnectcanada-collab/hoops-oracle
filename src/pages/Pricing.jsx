import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Sparkles, X } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/hooks/useAuth';
import { getPlans, money } from '@/lib/data';
import { PRO_FEATURES } from '@/components/monetize';
import { Async, PageHead, Spinner, useAsync } from '@/components/ui';

const BLURB = {
  week: 'Perfect for a big weekend or the first week of March Madness.',
  month: 'A full month of projections and ratings.',
  season: 'Everything through the end of the season, including the tournament. Best value.',
};

const FREE = ['Top 25 rankings', 'Predicted winner and win chance for every game', 'Full public accuracy record', 'Methodology'];

export default function Pricing() {
  const state = useAsync(getPlans, []);
  const { user, login, access, isAdmin } = useAuth();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  const buy = async (plan) => {
    if (!user) return login(`${window.location.origin}/pricing?plan=${plan}`);
    setBusy(plan);
    setError('');
    try {
      const res = await base44.functions.invoke('billing', { action: 'checkout', plan });
      if (!res.data?.url) throw new Error(res.data?.error || 'Checkout could not start');
      window.location.href = res.data.url;
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHead title="HoopMetrics Pro" sub="One-time passes. No subscription, nothing renews automatically." />
      {access?.pro && !isAdmin && (
        <div className="card p-4 mb-4 text-sm">
          You have Pro until <b>{new Date(access.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</b>. Buying another pass adds its time after that date. <Link to="/account" className="text-brand">Your account</Link>
        </div>
      )}
      <Async state={state}>
        {(d) => (
          <>
            {!d.salesOpen && <div className="card p-4 mb-4 text-sm">Passes aren't on sale right now. Check back soon.</div>}
            <div className="grid md:grid-cols-3 gap-4">
              {d.plans.map((p) => {
                const best = p.id === 'season';
                return (
                  <div key={p.id} className={`card p-6 flex flex-col ${best ? 'border-brand ring-1 ring-brand' : ''}`}>
                    <div className="flex items-center gap-2">
                      <div className="h2">{p.label}</div>
                      {best && <span className="chip !bg-brand !text-white">Best value</span>}
                    </div>
                    <div className="font-display font-extrabold text-5xl mt-3">{money(p.amount, p.currency)}</div>
                    <div className="text-xs text-muted">{p.days ? `${p.days} days of Pro` : 'until the end of the season'} · one-time</div>
                    <p className="text-sm text-muted mt-3 flex-1">{BLURB[p.id]}</p>
                    <button className={`${best ? 'btn-primary' : 'btn-outline'} mt-5 w-full`} disabled={!d.salesOpen || !!busy} onClick={() => buy(p.id)}>
                      {busy === p.id ? <Spinner size={16} /> : <Sparkles size={16} />} {user ? 'Buy' : 'Sign in to buy'}
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Async>
      {error && <p className="text-bad text-sm mt-3">{error}</p>}

      <div className="grid md:grid-cols-2 gap-4 mt-8">
        <div className="card p-6">
          <div className="h2 mb-3">Free</div>
          <ul className="space-y-2 text-sm">
            {FREE.map((f) => <li key={f} className="flex gap-2"><Check size={16} className="text-good shrink-0 mt-0.5" /> {f}</li>)}
            {['All 365 teams and advanced metrics', 'Projected scores, spreads and totals', 'Matchup predictor'].map((f) => (
              <li key={f} className="flex gap-2 text-muted"><X size={16} className="shrink-0 mt-0.5" /> {f}</li>
            ))}
          </ul>
        </div>
        <div className="card p-6 border-brand/40">
          <div className="h2 mb-3">Pro</div>
          <ul className="space-y-2 text-sm">
            {PRO_FEATURES.map((f) => <li key={f} className="flex gap-2"><Check size={16} className="text-good shrink-0 mt-0.5" /> {f}</li>)}
          </ul>
        </div>
      </div>
      <p className="text-xs text-muted mt-6 max-w-3xl">
        Payments are processed securely by our payment provider; HoopMetrics never sees your card details. Passes are for personal use. HoopMetrics is for analysis and entertainment and is not betting advice. Questions or refunds: contact the site owner.
      </p>
    </div>
  );
}
