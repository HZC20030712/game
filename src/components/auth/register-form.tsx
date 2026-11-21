import {
  getAuthCallbackUrl,
  getSafeAuthReturnUrl,
} from '@/lib/auth-return-url';
import { useLocation } from '@tanstack/react-router';
import { getAuthErrorMessage } from '@/lib/locale';
import { m } from '@/locale/paraglide/messages';
import { AuthCard } from '@/components/auth/auth-card';
import { FormError } from '@/components/shared/form-error';
import { FormSuccess } from '@/components/shared/form-success';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { websiteConfig } from '@/config/website';
import { authClient } from '@/auth/client';
import { DEFAULT_LOGIN_REDIRECT, Routes } from '@/lib/routes';
import { getPathWithLocale } from '@/lib/urls';
import { zodResolver } from '@hookform/resolvers/zod';
import { IconEye, IconEyeOff, IconLoader2 } from '@tabler/icons-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { ResendVerificationButton } from './resend-verification-button';
import { SocialLoginButton } from './social-login-button';
interface RegisterFormProps {
  callbackUrl?: string;
}
export function RegisterForm({
  callbackUrl: propCallbackUrl,
}: RegisterFormProps) {
  const search = useLocation().search;
  const callbackUrl = getSafeAuthReturnUrl(
    propCallbackUrl ?? search.callbackUrl,
    getPathWithLocale(DEFAULT_LOGIN_REDIRECT)
  );
  const [error, setError] = useState<string | undefined>(undefined);
  const [success, setSuccess] = useState<string | undefined>(undefined);
  const [dismissedUrlFeedback, setDismissedUrlFeedback] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const credentialLoginEnabled =
    websiteConfig.auth?.enableCredentialLogin ?? true;
  const registerAction = getPathWithLocale(Routes.Register);
  const urlError =
    !dismissedUrlFeedback && typeof search.error === 'string'
      ? getAuthErrorMessage({ code: search.error })
      : undefined;
  const urlSuccess =
    !dismissedUrlFeedback && search.status === 'check_email'
      ? m.auth_register_check_email()
      : undefined;
  const RegisterSchema = z.object({
    email: z.email({ message: m.auth_register_email_required() }),
    password: z
      .string()
      .min(8, { message: m.auth_register_password_min_length() }),
    name: z.string().min(1, { message: m.auth_register_name_required() }),
  });
  const form = useForm<z.infer<typeof RegisterSchema>>({
    resolver: zodResolver(RegisterSchema),
    defaultValues: { email: '', password: '', name: '' },
  });
  const onSubmit = async (values: z.infer<typeof RegisterSchema>) => {
    await authClient.signUp.email(
      {
        email: values.email,
        password: values.password,
        name: values.name,
        callbackURL: getAuthCallbackUrl(callbackUrl, window.location.origin),
      },
      {
        onRequest: () => {
          setIsPending(true);
          setDismissedUrlFeedback(true);
          setError('');
          setSuccess('');
        },
        onResponse: () => setIsPending(false),
        onSuccess: () => {
          setVerificationEmail(values.email);
          setSuccess(m.auth_register_check_email());
        },
        onError: (ctx) => {
          setError(getAuthErrorMessage(ctx.error));
        },
      }
    );
  };
  const togglePasswordVisibility = () => {
    setShowPassword((prev) => !prev);
  };
  return (
    <AuthCard
      headerLabel={m.auth_register_create_account()}
      bottomButtonLabel={m.auth_register_sign_in_hint()}
      bottomButtonHref={Routes.Login}
      bottomButtonSearch={{ callbackUrl }}
    >
      {credentialLoginEnabled && (
        <Form {...form}>
          <form
            data-testid="auth-register-form"
            method="post"
            action={registerAction}
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-6"
          >
            <input type="hidden" name="callbackUrl" value={callbackUrl} />
            <div className="space-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{m.auth_register_name()}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        disabled={isPending}
                        placeholder={m.auth_register_placeholder_name()}
                        autoComplete="name"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{m.auth_register_email()}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        disabled={isPending}
                        placeholder={m.auth_register_placeholder_email()}
                        type="email"
                        autoComplete="username"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{m.auth_register_password()}</FormLabel>
                    <div className="relative">
                      <FormControl>
                        <Input
                          {...field}
                          disabled={isPending}
                          placeholder={m.auth_register_placeholder_password()}
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          className="pr-10"
                        />
                      </FormControl>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="absolute right-0 top-0 h-full px-3 border-0 bg-transparent hover:bg-transparent hover:opacity-70 dark:hover:bg-transparent"
                        onClick={togglePasswordVisibility}
                        disabled={isPending}
                      >
                        {showPassword ? (
                          <IconEyeOff className="size-4 text-muted-foreground" />
                        ) : (
                          <IconEye className="size-4 text-muted-foreground" />
                        )}
                        <span className="sr-only">
                          {showPassword
                            ? m.auth_register_hide_password()
                            : m.auth_register_show_password()}
                        </span>
                      </Button>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormError message={error || urlError || undefined} />
            {!success && <FormSuccess message={urlSuccess} />}

            {success && (
              <ResendVerificationButton
                email={verificationEmail}
                initialMessage={m.auth_register_check_email()}
                callbackUrl={callbackUrl}
              />
            )}
            <Button
              disabled={isPending}
              size="lg"
              type="submit"
              className="w-full flex items-center justify-center gap-2"
            >
              {isPending && <IconLoader2 className="size-4 animate-spin" />}
              <span>{m.auth_register_sign_up()}</span>
            </Button>
          </form>
        </Form>
      )}
      <div className="mt-4">
        <SocialLoginButton
          callbackUrl={callbackUrl}
          showDivider={credentialLoginEnabled}
        />
      </div>
    </AuthCard>
  );
}
