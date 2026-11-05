import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { authClient } from '@/auth/client';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Routes } from '@/lib/routes';
import { getPathWithLocale } from '@/lib/urls';
import { m } from '@/locale/paraglide/messages';

export function DeleteAccountConfirmation({ token }: { token?: string }) {
  const { data: session, isPending } = authClient.useSession();
  const navigate = useNavigate();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const sessionReady = mounted && !isPending;
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState('');
  const [attempted, setAttempted] = useState(false);
  const user = session?.user;
  const returnUrl = `${getPathWithLocale(Routes.DeleteAccount)}?token=${encodeURIComponent(token ?? '')}`;

  async function confirmDeletion() {
    if (!token || !user || isDeleting || attempted) return;
    setIsDeleting(true);
    setAttempted(true);
    try {
      const { data, error } = await authClient.deleteUser({ token });
      if (error) throw new Error(error.message);
      if (data?.message !== 'User deleted') {
        throw new Error(m.settings_security_delete_account_fail());
      }
      toast.success(m.settings_security_delete_account_success());
      await navigate({ to: Routes.Root, replace: true });
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : m.settings_security_delete_account_fail()
      );
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-lg px-4 py-16">
      <Card data-testid="delete-account-confirmation">
        <CardHeader>
          <CardTitle>{m.settings_security_delete_account_title()}</CardTitle>
          <CardDescription>
            {m.settings_security_delete_account_confirm_description()}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!token ? (
            <p role="alert">
              {m.settings_security_delete_account_invalid_link()}
            </p>
          ) : !sessionReady ? (
            <output>{m.settings_security_delete_account_loading()}</output>
          ) : !user ? (
            <p>{m.settings_security_delete_account_login_required()}</p>
          ) : (
            <p>
              {m.settings_security_delete_account_identity({
                email: user.email,
              })}
            </p>
          )}
          {error && (
            <div
              role="alert"
              data-testid="delete-account-error"
              className="space-y-2 text-destructive"
            >
              <p>{error}</p>
              <p>{m.settings_security_delete_account_retry_email()}</p>
            </div>
          )}
        </CardContent>
        <CardFooter className="flex flex-wrap gap-3">
          {token && sessionReady && !user ? (
            <Link
              to={Routes.Login}
              search={{ callbackUrl: returnUrl }}
              data-testid="delete-account-login"
              className={buttonVariants()}
            >
              {m.auth_common_login()}
            </Link>
          ) : token && sessionReady && user ? (
            <Button
              variant="destructive"
              data-testid="delete-account-final-confirm"
              disabled={isPending || isDeleting || attempted}
              onClick={confirmDeletion}
            >
              {isDeleting
                ? m.settings_security_delete_account_deleting()
                : m.settings_security_delete_account_confirm()}
            </Button>
          ) : null}
          <Link
            to={Routes.SettingsSecurity}
            className={buttonVariants({ variant: 'outline' })}
          >
            {m.settings_security_delete_account_back()}
          </Link>
        </CardFooter>
      </Card>
    </div>
  );
}
