import { broadcastAuthChange } from '@/auth/private-query-cache';
import { adminClient, inferAdditionalFields } from 'better-auth/client/plugins';
import { apiKeyClient } from '@better-auth/api-key/client';
import { createAuthClient } from 'better-auth/react';
import { getBaseUrl } from '@/lib/urls';
import type { auth } from './auth';

/**
 * Better Auth Client Configuration
 * https://www.better-auth.com/docs/integrations/tanstack
 */
export const authClient = createAuthClient({
  baseURL: getBaseUrl(),
  fetchOptions: {
    onSuccess: ({ request, data }) => {
      const path = new URL(request.url).pathname;
      // Requesting a deletion email does not change the signed-in identity.
      if (
        path.endsWith('/api/auth/delete-user') &&
        (data as { message?: string } | null)?.message ===
          'Verification email sent'
      )
        return;
      if (
        /\/api\/auth\/(?:sign-in\/|sign-up\/|sign-out$|delete-user$|admin\/(?:impersonate-user|stop-impersonating)$)/.test(
          path
        )
      ) {
        broadcastAuthChange();
      }
    },
  },
  plugins: [
    // https://www.better-auth.com/docs/plugins/admin#add-the-client-plugin
    adminClient(),
    // https://www.better-auth.com/docs/plugins/api-key#add-the-client-plugin
    apiKeyClient(),
    // https://www.better-auth.com/docs/concepts/typescript#inferring-additional-fields-on-client
    inferAdditionalFields<typeof auth>(),
  ],
});
