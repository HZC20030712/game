import { AUTH_CHANGE_EVENT } from '@/auth/private-query-cache';
import { DashboardSidebar } from '@/components/layout/dashboard-sidebar';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Spinner } from '@/components/ui/spinner';
import { PrivateUIBoundary } from '@/components/shared/private-ui-boundary';
import { authClient } from '@/auth/client';
import { Routes } from '@/lib/routes';
import { getSafeAuthReturnUrl } from '@/lib/auth-return-url';
import { getPathWithLocale } from '@/lib/urls';
import { Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type ReactNode } from 'react';

/**
 * Shared layout for /dashboard /settings and /admin routes
 * sidebar + auth guard (redirect to login if no session)
 * use with Outlet as children
 */
export function SidebarLayout({ children }: { children: ReactNode }) {
  const {
    data: session,
    isPending,
    isRefetching,
    error,
  } = authClient.useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [identityEpoch, setIdentityEpoch] = useState(0);
  useEffect(() => {
    const reset = () => setIdentityEpoch((epoch) => epoch + 1);
    const onStorage = (event: StorageEvent) => {
      if (event.key === AUTH_CHANGE_EVENT) reset();
    };
    window.addEventListener(AUTH_CHANGE_EVENT, reset);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, reset);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (isPending) return;
    if (!session?.user || !session.user.emailVerified) {
      void navigate({
        to: Routes.Login,
        search: {
          callbackUrl: getSafeAuthReturnUrl(getPathWithLocale(location.href)),
          ...(!session?.user ? {} : { error: 'email_not_verified' }),
        },
        replace: true,
      });
    }
  }, [session, isPending, navigate, location.href]);

  if (isPending) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6" />
        <span className="sr-only">Loading...</span>
      </div>
    );
  }

  if (!session?.user.emailVerified || error) {
    return null;
  }

  return (
    <PrivateUIBoundary hidden={isRefetching}>
      <SidebarProvider
        key={`${session.user.id}:${identityEpoch}`}
        className="min-h-svh flex"
        style={
          {
            '--sidebar-width': 'calc(var(--spacing) * 72)',
            '--header-height': 'calc(var(--spacing) * 12)',
          } as React.CSSProperties
        }
      >
        <DashboardSidebar user={session.user} variant="inset" />
        <SidebarInset>{children}</SidebarInset>
      </SidebarProvider>
    </PrivateUIBoundary>
  );
}

/**
 * Pre-composed layout for route files: SidebarLayout + Outlet.
 * Use as `component: SidebarLayoutPage` in route definitions.
 */
export function SidebarLayoutPage() {
  return (
    <SidebarLayout>
      <Outlet />
    </SidebarLayout>
  );
}
