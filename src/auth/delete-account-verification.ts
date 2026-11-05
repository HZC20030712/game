import { APIError } from 'better-auth/api';
import { deleteSessionCookie } from 'better-auth/cookies';
import { sendAuthEmail } from '@/auth/send-auth-email';
import { Routes } from '@/lib/routes';
import { getBaseUrl } from '@/lib/urls';
import type { SendEmailResult, SendTemplateParams } from '@/mail/types';

// Better Auth catches delivery errors internally. Track each HTTP request's
// delivery so the after hook can await it and propagate a failure to the UI.
const deliveries = new WeakMap<Request, Promise<void>>();

export async function finishDeleteAccountVerification(
  context: Parameters<typeof deleteSessionCookie>[0] & {
    context: { returned?: unknown };
  }
) {
  if (context.path !== '/delete-user') return;
  if (context.request) {
    const delivery = deliveries.get(context.request);
    if (delivery) {
      try {
        await delivery;
      } finally {
        deliveries.delete(context.request);
      }
    }
  }
  const result = context.context.returned as
    | { success?: boolean; message?: string }
    | undefined;
  if (result?.success === true && result.message === 'User deleted') {
    // The nested token callback does not propagate its expired cookies to the
    // outer POST response in Better Auth 1.6.33. Clear them on this response too.
    deleteSessionCookie(context);
  }
}

/** Keep GET requests (including email previews) free of deletion side effects. */
export async function requireDeleteAccountPost(context: { path: string }) {
  if (context.path === '/delete-user/callback') {
    throw new APIError('METHOD_NOT_ALLOWED', {
      code: 'DELETE_ACCOUNT_REQUIRES_POST',
      message: 'Open the confirmation page and submit the deletion request.',
    });
  }
}

export function createDeleteAccountVerification(
  send: (params: SendTemplateParams) => Promise<SendEmailResult>
) {
  return {
    deleteTokenExpiresIn: 15 * 60,
    sendDeleteAccountVerification: (
      {
        user,
        token,
      }: {
        user: { email: string; name: string };
        token: string;
      },
      request?: Request
    ) => {
      // Use the configured origin, never a caller-supplied callback or recipient.
      const url = new URL(Routes.DeleteAccount, getBaseUrl());
      url.searchParams.set('token', token);
      const delivery = sendAuthEmail(
        {
          to: user.email,
          template: 'deleteAccount',
          context: { url: url.toString(), name: user.name },
        },
        send
      );
      if (request) deliveries.set(request, delivery);
      return delivery;
    },
  };
}
