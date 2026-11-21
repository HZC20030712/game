import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { m } from '@/locale/paraglide/messages';
import { getNavbarLinks } from '@/config/navbar-config';
import { authClient } from '@/auth/client';
import { isLinkActive } from '@/lib/urls';
import { cn } from '@/lib/utils';
import { Routes } from '@/lib/routes';
import { buttonVariants } from '@/components/ui/button';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Link, useLocation, useRouter } from '@tanstack/react-router';
import { IconChevronRight, IconMenu2, IconX } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { Logo } from '@/components/shared/logo';
import { ModeSwitcherHorizontal } from '@/components/theme/mode-switcher-horizontal';
import { LocaleSwitcher } from '@/components/layout/locale-switcher';
import { UserButtonMobile } from '@/components/shared/user-button-mobile';
import { LoginWrapper } from '@/components/auth/login-wrapper';
import { websiteConfig } from '@/config/website';
import {
  Dialog,
  DialogClose,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
const mobileLinkClass =
  'flex h-8 w-full items-center rounded-lg px-2.5 text-base text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50 dark:aria-expanded:bg-muted/50';
const mobileLinkActiveClass =
  'bg-muted font-semibold text-foreground dark:bg-muted/50';
const mobileSubLinkClass =
  'flex w-full items-center gap-4 rounded-md p-2 text-sm text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground dark:hover:bg-muted/50';
interface NavbarMobileProps extends React.HTMLAttributes<HTMLDivElement> {}
export function NavbarMobile({ className, ...props }: NavbarMobileProps) {
  const pathname = useLocation().pathname;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [mounted, setMounted] = useState(false);
  const { data: session, isPending } = authClient.useSession();
  const user = session?.user;
  const menuLinks = getNavbarLinks();
  // Sync mount (avoid hydration mismatch) and close drawer on route change
  useEffect(() => {
    setMounted(true);
    return router.subscribe('onResolved', () => setOpen(false));
  }, [router]);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (media.matches) setOpen(false);
    };
    media.addEventListener('change', closeOnDesktop);
    return () => media.removeEventListener('change', closeOnDesktop);
  }, []);
  const brandLink = (
    <Link to="/" className="flex items-center gap-2">
      <Logo />
      <span className="text-xl font-semibold">
        {websiteConfig.metadata?.name}
      </span>
    </Link>
  );
  if (!mounted) {
    return (
      <div
        data-testid="mobile-nav-fallback"
        className={cn('relative flex items-center justify-between', className)}
        {...props}
      >
        {brandLink}

        <details>
          <summary
            data-testid="mobile-nav-fallback-toggle"
            className={cn(
              buttonVariants({ variant: 'ghost', size: 'icon' }),
              'size-8 cursor-pointer list-none rounded-md border border-border [&::-webkit-details-marker]:hidden'
            )}
          >
            <IconMenu2 className="size-4" aria-hidden="true" />
            <span className="sr-only">{m.common_toggle_menu()}</span>
          </summary>

          <nav
            data-testid="mobile-nav-fallback-menu"
            aria-label={m.common_mobile_navigation()}
            className="absolute inset-x-0 top-full z-50 mt-4 max-h-[calc(100dvh-4.5rem)] overflow-y-auto rounded-lg border bg-background p-4 shadow-lg"
          >
            <div className="flex flex-col items-start gap-4">
              {websiteConfig.auth?.enable && (
                <div className="flex w-full flex-col gap-3">
                  <Link
                    to={Routes.Login}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'lg' }),
                      'w-full'
                    )}
                  >
                    {m.auth_common_login()}
                  </Link>
                  <Link
                    to={Routes.Register}
                    className={cn(buttonVariants({ size: 'lg' }), 'w-full')}
                  >
                    {m.auth_common_signup()}
                  </Link>
                </div>
              )}

              <ul className="w-full space-y-1">
                {menuLinks?.map((item) => {
                  const active = item.href
                    ? isLinkActive(item.href, pathname)
                    : item.items?.some((sub) =>
                        isLinkActive(sub.href, pathname)
                      );
                  return (
                    <li key={item.title} className="py-1">
                      {item.items ? (
                        <div className="space-y-1">
                          <p
                            className={cn(
                              'px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground',
                              active && 'text-foreground'
                            )}
                          >
                            {item.title}
                          </p>
                          <ul className="space-y-1 pl-2">
                            {item.items.map((sub) => {
                              const subActive = isLinkActive(
                                sub.href,
                                pathname
                              );
                              return (
                                <li key={sub.title}>
                                  <Link
                                    to={sub.href ?? '#'}
                                    target={sub.external ? '_blank' : undefined}
                                    rel={
                                      sub.external
                                        ? 'noopener noreferrer'
                                        : undefined
                                    }
                                    aria-current={
                                      subActive ? 'page' : undefined
                                    }
                                    className={cn(
                                      mobileSubLinkClass,
                                      subActive && mobileLinkActiveClass
                                    )}
                                  >
                                    {sub.icon ? (
                                      <sub.icon
                                        className="size-4 shrink-0"
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    {sub.title}
                                  </Link>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : (
                        <Link
                          to={item.href ?? '#'}
                          target={item.external ? '_blank' : undefined}
                          rel={
                            item.external ? 'noopener noreferrer' : undefined
                          }
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            mobileLinkClass,
                            active && mobileLinkActiveClass
                          )}
                        >
                          {item.title}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </nav>
        </details>
      </div>
    );
  }
  const userButton =
    websiteConfig.auth?.enable &&
    (isPending ? (
      <Skeleton className="size-8 rounded-full" />
    ) : user ? (
      <UserButtonMobile user={user} />
    ) : null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div
        className={cn('flex items-center justify-between', className)}
        {...props}
      >
        {brandLink}

        <div className="flex items-center gap-4">
          {userButton}
          <DialogTrigger
            render={
              <Button
                data-testid="mobile-nav-toggle"
                type="button"
                variant="ghost"
                size="icon"
                aria-label={m.common_toggle_menu()}
                className="size-8 rounded-md border"
              >
                <IconMenu2 className="size-4" />
              </Button>
            }
          />
        </div>
      </div>

      <DialogPortal>
        <DialogPrimitive.Popup
          data-testid="mobile-navigation"
          initialFocus={closeButtonRef}
          className="fixed inset-0 z-50 flex h-dvh flex-col bg-background outline-none"
        >
          <DialogTitle className="sr-only">
            {m.common_mobile_navigation()}
          </DialogTitle>
          <div className="flex h-14.25 shrink-0 items-start justify-between px-4 pt-4">
            {brandLink}
            <div className="flex items-center gap-4">
              {userButton}
              <DialogClose
                ref={closeButtonRef}
                render={
                  <Button
                    data-testid="mobile-nav-close"
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={m.admin_users_close()}
                    className="size-8 rounded-md border"
                  >
                    <IconX className="size-4" />
                  </Button>
                }
              />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="flex flex-1 flex-col items-start gap-4 p-4">
              {websiteConfig.auth?.enable && !user && (
                <div className="flex w-full flex-col gap-4">
                  <LoginWrapper mode="redirect" asChild>
                    <Button
                      data-testid="mobile-nav-login-trigger"
                      type="button"
                      variant="outline"
                      size="lg"
                      className="w-full"
                      onClick={() => setOpen(false)}
                    >
                      {m.auth_common_login()}
                    </Button>
                  </LoginWrapper>
                  <Link
                    data-testid="mobile-nav-signup-link"
                    to={Routes.Register}
                    onClick={() => setOpen(false)}
                    className={cn(buttonVariants({ size: 'lg' }), 'w-full')}
                  >
                    {m.auth_common_signup()}
                  </Link>
                </div>
              )}

              <ul className="w-full space-y-1">
                {menuLinks?.map((item) => {
                  const active = item.href
                    ? isLinkActive(item.href, pathname)
                    : item.items?.some((sub) =>
                        isLinkActive(sub.href, pathname)
                      );
                  return (
                    <li key={item.title} className="py-1">
                      {item.items ? (
                        <Collapsible>
                          <CollapsibleTrigger
                            render={
                              <Button
                                data-testid={
                                  item.items[0]?.href === Routes.About
                                    ? 'mobile-nav-group-pages'
                                    : undefined
                                }
                                type="button"
                                variant="ghost"
                                className={cn(
                                  mobileLinkClass,
                                  'justify-between bg-transparent text-left',
                                  active && mobileLinkActiveClass
                                )}
                              >
                                {item.title}
                                <IconChevronRight className="size-4" />
                              </Button>
                            }
                          />
                          <CollapsibleContent className="pl-2">
                            <ul className="mt-2 space-y-2">
                              {item.items.map((sub) => (
                                <li key={sub.title}>
                                  <Link
                                    to={sub.href ?? '#'}
                                    target={sub.external ? '_blank' : undefined}
                                    rel={
                                      sub.external
                                        ? 'noopener noreferrer'
                                        : undefined
                                    }
                                    onClick={() => setOpen(false)}
                                    className={cn(
                                      mobileSubLinkClass,
                                      isLinkActive(sub.href, pathname) &&
                                        mobileLinkActiveClass
                                    )}
                                  >
                                    {sub.icon ? (
                                      <sub.icon className="size-4 shrink-0" />
                                    ) : null}
                                    {sub.title}
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          </CollapsibleContent>
                        </Collapsible>
                      ) : (
                        <Link
                          to={item.href ?? '#'}
                          target={item.external ? '_blank' : undefined}
                          rel={
                            item.external ? 'noopener noreferrer' : undefined
                          }
                          onClick={() => setOpen(false)}
                          className={cn(
                            mobileLinkClass,
                            active && mobileLinkActiveClass
                          )}
                        >
                          {item.title}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>

              <div className="mt-auto w-full border-t border-border/50 p-4 flex items-center justify-end gap-2">
                <LocaleSwitcher onLocaleChange={() => setOpen(false)} />
                <ModeSwitcherHorizontal />
              </div>
            </div>
          </div>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </Dialog>
  );
}
