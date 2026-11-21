import { auth } from '@/auth/auth';
import { redirect } from '@tanstack/react-router';
import { createMiddleware } from '@tanstack/react-start';
import { getRequestHeaders, getRequestUrl } from '@tanstack/react-start/server';
import { DEFAULT_LOGIN_REDIRECT, Routes } from '@/lib/routes';
import { getSafeAuthReturnUrl } from '@/lib/auth-return-url';
import { getPathWithLocale } from '@/lib/urls';
import { websiteConfig } from '@/config/website';

/**
 * Guest Route middleware: redirects verified users to a safe return destination.
 * Unverified users can stay on login/register to recover verification.
 */
export const guestRouteMiddleware = createMiddleware().server(
  async ({ next, request }) => {
    const statusCode =
      request.method === 'GET' || request.method === 'HEAD' ? undefined : 303;
    if (!websiteConfig.auth?.enable) {
      throw redirect({ to: Routes.Root, statusCode });
    }

    const headers = getRequestHeaders();
    const session = await auth.api.getSession({ headers });

    if (session?.user.emailVerified) {
      throw redirect({
        href: getSafeAuthReturnUrl(
          getRequestUrl().searchParams.get('callbackUrl'),
          getPathWithLocale(DEFAULT_LOGIN_REDIRECT)
        ),
        statusCode,
      });
    }

    return await next();
  }
);
