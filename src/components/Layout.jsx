import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { BarChart3, CalendarDays, Swords, Target, BookOpen, Shield, Sun, Moon, Menu, X, LogIn, LogOut, Sparkles, User } from 'lucide-react';
import { ProBadge, SponsorBanner } from '@/components/monetize';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 shrink-0">
      <img src="/favicon.svg" alt="" className="w-7 h-7" />
      <span className="font-display font-extrabold text-2xl tracking-wide leading-none">
        HOOP<span className="text-brand">METRICS</span>
      </span>
    </Link>
  );
}

export default function Layout() {
  const { user, isAdmin, login, logout, isPro } = useAuth();
  const [theme, toggle] = useTheme();
  const [open, setOpen] = useState(false);
  const nav = [
    { to: '/', label: 'Rankings', icon: BarChart3, end: true },
    { to: '/games', label: 'Games', icon: CalendarDays },
    { to: '/matchup', label: 'Matchup', icon: Swords },
    { to: '/accuracy', label: 'Accuracy', icon: Target },
    { to: '/methodology', label: 'Methodology', icon: BookOpen },
    ...(isAdmin ? [{ to: '/admin', label: 'Admin', icon: Shield }] : []),
  ];
  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 bg-panel/95 backdrop-blur border-b border-line">
        <div className="max-w-7xl mx-auto h-14 px-4 flex items-center gap-4">
          <Logo />
          <nav className="hidden md:flex items-center gap-1 ml-4">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `btn-ghost ${isActive ? '!text-ink bg-panel2' : ''}`}>
                <n.icon size={16} /> {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            {isPro ? (
              <Link to="/account" className="hidden sm:inline-flex mr-1"><ProBadge /></Link>
            ) : (
              <Link to="/pricing" className="btn-primary h-8 hidden sm:inline-flex mr-1"><Sparkles size={14} /> Go Pro</Link>
            )}
            <button className="btn-ghost w-9 px-0" onClick={toggle} aria-label="Switch light or dark">
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            {user ? (
              <>
                <Link to="/account" className="btn-ghost w-9 px-0 hidden sm:inline-flex" title={`Account (${user.email})`} aria-label="Account"><User size={16} /></Link>
                <button className="btn-ghost w-9 px-0 hidden sm:inline-flex" onClick={logout} title="Sign out" aria-label="Sign out"><LogOut size={16} /></button>
              </>
            ) : (
              <button className="btn-ghost hidden sm:inline-flex" onClick={() => login()}>
                <LogIn size={16} /> Sign in
              </button>
            )}
            <button className="btn-ghost w-9 px-0 md:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>
        {open && (
          <nav className="md:hidden border-t border-line px-2 py-2 flex flex-col">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className={({ isActive }) => `btn-ghost justify-start ${isActive ? '!text-ink bg-panel2' : ''}`}>
                <n.icon size={16} /> {n.label}
              </NavLink>
            ))}
            <NavLink to={isPro ? '/account' : '/pricing'} onClick={() => setOpen(false)} className="btn-ghost justify-start !text-brand">
              <Sparkles size={16} /> {isPro ? 'Pro account' : 'Go Pro'}
            </NavLink>
            {user && <NavLink to="/account" onClick={() => setOpen(false)} className="btn-ghost justify-start"><User size={16} /> Account</NavLink>}
            <button className="btn-ghost justify-start" onClick={user ? logout : () => login()}>
              {user ? <LogOut size={16} /> : <LogIn size={16} />} {user ? 'Sign out' : 'Sign in'}
            </button>
          </nav>
        )}
      </header>
      <SponsorBanner />
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t border-line text-xs text-muted">
        <div className="max-w-7xl mx-auto px-4 py-4 flex flex-wrap gap-x-4 gap-y-1">
          <span>HoopMetrics · Division I men's basketball · Data: ESPN</span>
          <span>For analysis and entertainment. Not betting advice.</span>
          <Link to="/pricing" className="hover:text-brand">Pro passes</Link>
        </div>
      </footer>
    </div>
  );
}
