// Paywall, upgrade prompts, ads and the sponsor banner. Ads and sponsor show only to free users.
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Lock, Sparkles, Check } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { getBillingSettings } from '@/lib/data';
import { useAsync } from '@/components/ui';

export const PRO_FEATURES = [
  'All 365 teams with every metric: SOS, form, luck and national ranks',
  'Projected scores, point spreads, totals and fair moneylines before tip-off',
  'Matchup predictor for any two teams, home, away or neutral',
  'Team rating trends and upcoming projections',
  'Download the full ratings as a spreadsheet (CSV)',
  'No ads',
];

export function ProBadge({ className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wider bg-brand text-white ${className}`}>
      <Sparkles size={10} /> PRO
    </span>
  );
}

/** Small inline lock used in place of a Pro number. */
export function Locked({ label = 'Pro' }) {
  return (
    <Link to="/pricing" className="inline-flex items-center gap-1 text-xs text-muted hover:text-brand" title="Available with HoopMetrics Pro">
      <Lock size={11} /> {label}
    </Link>
  );
}

/** Full card that replaces a Pro-only section. */
export function Paywall({ title = 'This is a Pro feature', text, compact = false }) {
  const { user, login } = useAuth();
  return (
    <div className={`card ${compact ? 'p-5' : 'p-8'} text-center border-brand/40 bg-gradient-to-b from-brand/5 to-transparent`}>
      <div className="mx-auto w-10 h-10 rounded-full bg-brand/15 text-brand flex items-center justify-center mb-3"><Lock size={18} /></div>
      <div className="h2">{title}</div>
      {text && <p className="text-muted max-w-lg mx-auto mt-1">{text}</p>}
      {!compact && (
        <ul className="text-sm text-left max-w-md mx-auto mt-4 space-y-1.5">
          {PRO_FEATURES.slice(0, 4).map((f) => (
            <li key={f} className="flex gap-2"><Check size={16} className="text-good shrink-0 mt-0.5" /> {f}</li>
          ))}
        </ul>
      )}
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link to="/pricing" className="btn-primary"><Sparkles size={16} /> See Pro passes</Link>
        {!user && <button className="btn-outline" onClick={() => login()}>I already have a pass</button>}
      </div>
    </div>
  );
}

/** Slim banner, e.g. under a limited table. */
export function UpgradeBanner({ children }) {
  return (
    <div className="card p-4 flex flex-wrap items-center gap-3 border-brand/40 bg-brand/5">
      <Sparkles size={18} className="text-brand" />
      <div className="text-sm flex-1 min-w-[200px]">{children}</div>
      <Link to="/pricing" className="btn-primary">Go Pro</Link>
    </div>
  );
}

let adsLoaded = false;
function loadAdsense(client) {
  if (adsLoaded || !client) return;
  adsLoaded = true;
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
}

/** Google AdSense unit for free visitors. Renders nothing until an AdSense id is set in Admin → Monetization. */
export function AdSlot({ className = '' }) {
  const { isPro, loading } = useAuth();
  const { data: s } = useAsync(getBillingSettings, []);
  const ref = useRef(null);
  const show = !loading && !isPro && s?.adsenseClient && s?.adsenseSlot;
  useEffect(() => {
    if (!show || !ref.current || ref.current.dataset.done) return;
    loadAdsense(s.adsenseClient);
    ref.current.dataset.done = '1';
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      /* ad blockers */
    }
  }, [show, s]);
  if (!show) return null;
  return (
    <div className={`my-4 ${className}`}>
      <div className="text-[10px] uppercase tracking-wider text-muted mb-1">Advertisement · <Link to="/pricing" className="hover:text-brand">remove ads</Link></div>
      <ins ref={ref} className="adsbygoogle block" style={{ display: 'block' }} data-ad-client={s.adsenseClient} data-ad-slot={s.adsenseSlot} data-ad-format="auto" data-full-width-responsive="true" />
    </div>
  );
}

/** Optional sponsor line set in Admin → Monetization (free visitors only). */
export function SponsorBanner() {
  const { isPro, loading } = useAuth();
  const { data: s } = useAsync(getBillingSettings, []);
  if (loading || isPro || !s?.sponsorText) return null;
  const inner = (
    <>
      <span className="chip !bg-transparent border border-line">Sponsor</span> <span>{s.sponsorText}</span>
    </>
  );
  return (
    <div className="border-b border-line bg-panel2/60 text-sm">
      <div className="max-w-7xl mx-auto px-4 py-2 flex items-center gap-2">
        {/^https?:\/\//.test(s.sponsorUrl || '') ? (
          <a href={s.sponsorUrl} target="_blank" rel="sponsored noopener noreferrer" className="flex items-center gap-2 hover:text-brand">{inner}</a>
        ) : (
          inner
        )}
      </div>
    </div>
  );
}
