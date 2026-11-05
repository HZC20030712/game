import { m } from '@/locale/paraglide/messages';
import { FormError } from '@/components/shared/form-error';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { authClient } from '@/auth/client';
import { useState } from 'react';
export function DeleteAccountCard() {
  const [isDeleting, setIsDeleting] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [error, setError] = useState<string | undefined>('');
  const [emailSent, setEmailSent] = useState(false);
  const { data: session } = authClient.useSession();
  const user = session?.user;
  if (!user) return null;
  const handleDeleteAccount = async () => {
    setIsDeleting(true);
    setError('');
    setEmailSent(false);
    try {
      const { data, error } = await authClient.deleteUser(
        {},
        { disableSignal: true }
      );
      if (error) throw new Error(error.message);
      if (data?.message !== 'Verification email sent') {
        throw new Error(m.settings_security_delete_account_fail());
      }
      setEmailSent(true);
      setShowConfirmation(false);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : m.settings_security_delete_account_fail()
      );
      setShowConfirmation(false);
    } finally {
      setIsDeleting(false);
    }
  };
  return (
    <Card className="w-full overflow-hidden pt-6 pb-0 flex flex-col">
      <CardHeader>
        <CardTitle className="text-lg font-semibold text-destructive">
          {m.settings_security_delete_account_title()}
        </CardTitle>
        <CardDescription>
          {m.settings_security_delete_account_description()}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1">
        <p className="text-sm text-muted-foreground">
          {m.settings_security_delete_account_warning()}
        </p>
        {emailSent && (
          <output
            data-testid="delete-account-email-sent"
            className="mt-4 block text-sm"
          >
            {m.settings_security_delete_account_email_sent()}
          </output>
        )}
        {error && (
          <div className="mt-4" data-testid="delete-account-request-error">
            <FormError message={error} />
          </div>
        )}
      </CardContent>
      <CardFooter className="mt-2 px-6 py-4 flex justify-end items-center bg-muted rounded-none">
        <Button
          data-testid="delete-account-trigger"
          variant="destructive"
          onClick={() => setShowConfirmation(true)}
        >
          {m.settings_security_delete_account_button()}
        </Button>
      </CardFooter>

      <AlertDialog open={showConfirmation} onOpenChange={setShowConfirmation}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">
              {m.settings_security_delete_account_confirm_title()}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {m.settings_security_delete_account_confirm_description()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => setShowConfirmation(false)}
              disabled={isDeleting}
            >
              {m.settings_security_delete_account_cancel()}
            </Button>
            <Button
              data-testid="delete-account-confirm"
              variant="destructive"
              onClick={handleDeleteAccount}
              disabled={isDeleting}
            >
              {isDeleting
                ? m.settings_security_delete_account_sending()
                : m.settings_security_delete_account_send_email()}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
