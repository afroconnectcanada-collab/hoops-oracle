import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { teamName } from '@/lib/data';

export function Spinner({ size = 20, className = '' }) {
  return <Loader2 size={size} className={`animate-spin text-muted ${className}`} />;
}

/** Runs an async loader; returns { data, error, loading, reload }. */
export function useAsync(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((error) => alive && setState({ data: null, error, loading: false }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

/** Standard loading / error / empty wrapper. */
export function Async({ state, empty, children }) {
  if (state.loading) return <div className="py-16 flex justify-center"><Spinner size={26} /></div>;
  if (state.error) return <Empty title="Couldn't load this" text={String(state.error.message || state.error)} />;
  if (empty) return empty;
  return children(state.data);
}

export function Empty({ title, text, action }) {
  return (
    <div className="card p-8 text-center">
      <div className="h2 mb-1">{title}</div>
      {text && <p className="text-muted max-w-md mx-auto">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TeamLogo({ team, size = 20 }) {
  if (!team?.logo) return <span style={{ width: size, height: size }} className="inline-block rounded-full bg-panel2 shrink-0" />;
  return (
    <img
      src={team.logo}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className="shrink-0 object-contain"
      style={{ width: size, height: size }}
      onError={(e) => {
        e.currentTarget.style.visibility = 'hidden';
      }}
    />
  );
}

export function TeamLink({ team, id, fallback, className = '' }) {
  const tid = team?.espnId || id;
  return (
    <Link to={`/team/${tid}`} className={`inline-flex items-center gap-2 hover:text-brand ${className}`}>
      <TeamLogo team={team} />
      <span className="truncate">{teamName(team, fallback)}</span>
    </Link>
  );
}

export function Stat({ label, value, sub, tone }) {
  const color = tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : '';
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className={`font-display font-bold text-3xl num mt-1 ${color}`}>{value}</div>
      {sub && <div className="text-xs text-muted mt-1">{sub}</div>}
    </div>
  );
}

export function PageHead({ title, sub, right }) {
  return (
    <div className="flex flex-wrap items-end gap-3 mb-5">
      <div className="min-w-0">
        <h1 className="h1">{title}</h1>
        {sub && <p className="text-muted mt-2">{sub}</p>}
      </div>
      {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/** Win-probability bar: left = team A share. */
export function ProbBar({ p, a = 'Home', b = 'Away' }) {
  const w = Math.round(p * 100);
  return (
    <div>
      <div className="flex h-2 rounded-full overflow-hidden bg-panel2">
        <div className="bg-brand" style={{ width: `${w}%` }} />
      </div>
      <div className="flex justify-between text-xs text-muted mt-1 num">
        <span>{a} {w}%</span>
        <span>{100 - w}% {b}</span>
      </div>
    </div>
  );
}

/** Small inline SVG line chart. points: [{ x: label, y: number }]. invert puts low values at the top (ranks). */
export function LineChart({ points, height = 160, invert = false, format = (v) => v }) {
  if (!points?.length) return null;
  const W = 600, H = height, P = 28;
  const ys = points.map((p) => p.y);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (lo === hi) { lo -= 1; hi += 1; }
  const x = (i) => P + (points.length === 1 ? (W - 2 * P) / 2 : (i * (W - 2 * P)) / (points.length - 1));
  const y = (v) => {
    const t = (v - lo) / (hi - lo);
    return invert ? P / 2 + t * (H - P) : H - P / 2 - t * (H - P);
  };
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-h-56" role="img">
      <line x1={P} x2={W - P} y1={y(invert ? hi : lo)} y2={y(invert ? hi : lo)} className="stroke-line" />
      <text x={4} y={y(hi) + 4} className="fill-muted text-[11px]">{format(hi)}</text>
      <text x={4} y={y(lo) + 4} className="fill-muted text-[11px]">{format(lo)}</text>
      <path d={d} fill="none" className="stroke-brand" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx={x(points.length - 1)} cy={y(last.y)} r="4" className="fill-brand" />
      <text x={P} y={H - 2} className="fill-muted text-[11px]">{points[0].x}</text>
      <text x={W - P} y={H - 2} textAnchor="end" className="fill-muted text-[11px]">{last.x}</text>
    </svg>
  );
}
