import { Outlet } from 'react-router-dom';
import { Icon } from '@/ui';
import { useAuth } from '@/state/AuthProvider';

/**
 * Finance (Clients included) and Users are admin-only. The server refuses
 * operators with a 403; this only keeps them from landing on a page that
 * cannot load.
 */
export function AdminOnlyRoute() {
  const { user } = useAuth();
  if (user.role === 'admin') return <Outlet />;
  return (
    <div className="p-3 sm:p-6">
      <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center sm:p-8">
        <Icon name="users" size={22} />
        <h1 className="mt-3 font-display text-[17px] font-bold text-foreground">Not available</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          This area is restricted to administrators.
        </p>
      </div>
    </div>
  );
}
