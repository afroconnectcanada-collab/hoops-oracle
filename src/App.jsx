import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from '@/components/Layout';
import { Spinner } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import Rankings from '@/pages/Rankings';
import Team from '@/pages/Team';
import Games from '@/pages/Games';
import Matchup from '@/pages/Matchup';
import Accuracy from '@/pages/Accuracy';
import Methodology from '@/pages/Methodology';
import NotFound from '@/pages/NotFound';
import Pricing from '@/pages/Pricing';
import Account from '@/pages/Account';

const Admin = lazy(() => import('@/pages/Admin'));
const Loading = () => <div className="py-16 flex justify-center"><Spinner size={26} /></div>;

function AdminOnly({ children }) {
  const { user, loading, login, isAdmin } = useAuth();
  if (loading) return <Loading />;
  if (!user) {
    login();
    return <Loading />;
  }
  if (!isAdmin) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Rankings />} />
          <Route path="/team/:teamId" element={<Team />} />
          <Route path="/games" element={<Games />} />
          <Route path="/matchup" element={<Matchup />} />
          <Route path="/accuracy" element={<Accuracy />} />
          <Route path="/methodology" element={<Methodology />} />
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/account" element={<Account />} />
          <Route path="/admin" element={<AdminOnly><Admin /></AdminOnly>} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
