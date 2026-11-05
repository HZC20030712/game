import { createFileRoute, notFound } from '@tanstack/react-router';
import { DeleteAccountConfirmation } from '@/components/auth/delete-account-confirmation';
import { websiteConfig } from '@/config/website';
import { m } from '@/locale/paraglide/messages';

export const Route = createFileRoute('/(pages)/delete-account')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token:
      typeof search.token === 'string' && /^[a-z0-9]{32}$/.test(search.token)
        ? search.token
        : undefined,
  }),
  beforeLoad: () => {
    if (
      !websiteConfig.auth?.enable ||
      !websiteConfig.auth.enableDeleteAccount
    ) {
      throw notFound();
    }
  },
  head: () => ({
    meta: [
      { title: m.settings_security_delete_account_title() },
      { name: 'robots', content: 'noindex, nofollow' },
      { name: 'referrer', content: 'no-referrer' },
    ],
  }),
  component: DeleteAccountPage,
});

function DeleteAccountPage() {
  const { token } = Route.useSearch();
  return <DeleteAccountConfirmation key={token} token={token} />;
}
