import {
  getAuthCallbackUrl,
  getSafeAuthReturnUrl,
} from '@/lib/auth-return-url';
import { getAuthErrorMessage } from '@/lib/locale';
import { m } from '@/locale/paraglide/messages';
import { Link, useLocation } from '@tanstack/react-router';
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
import { cn } from '@/lib/utils';
import { DEFAULT_LOGIN_REDIRECT, Routes } from '@/lib/routes';
import { getPathWithLocale } from '@/lib/urls';
import { zodResolver } from '@hookform/resolvers/zod';
import { IconEye, IconEyeOff, IconLoader2 } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import * as z from 'zod';
import { ResendVerificationButton } from './resend-verification-button';
import { SocialLoginButton } from './social-login-button';
interface LoginFormProps {
  className?: string;
  callbackUrl?: string;
  onSuccess?: () => void;
}
export function LoginForm({
  className,
  callbackUrl: propCallbackUrl,
  onSuccess,
}: LoginFormProps) {
  const location = useLocation();
  const search = location.search;
  const [inheritedHash, setInheritedHash] = useState('');
  // A server redirect cannot read the fragment, but browsers carry it onto
  // the login URL. Read it after hydration so the initial render stays stable.
  useEffect(() => {
    const hashIndex = location.href.indexOf('#');
    setInheritedHash(hashIndex < 0 ? '' : location.href.slice(hashIndex));
  }, [location.href]);
  const fallback = getPathWithLocale(DEFAULT_LOGIN_REDIRECT);
  const returnUrl = getSafeAuthReturnUrl(
    propCallbackUrl ?? search.callbackUrl,
    fallback
  );
  const callbackUrl = getSafeAuthReturnUrl(
    !propCallbackUrl &&
      search.callbackUrl &&
      inheritedHash &&
      !returnUrl.includes('#')
      ? `${returnUrl}${inheritedHash}`
      : returnUrl,
    fallback
  );
  const [error, setError] = useState<string | undefined>(undefined);
  const [success, setSuccess] = useState<string | undefined>(undefined);
  const [dismissedUrlFeedback, setDismissedUrlFeedback] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const credentialLoginEnabled =
    websiteConfig.auth?.enableCredentialLogin ?? false;
  const loginAction = getPathWithLocale(Routes.Login);
  const LoginSchema = z.object({
    email: z.email({ message: m.auth_login_email_required() }),
    password: z.string().min(1, { message: m.auth_login_password_required() }),
  });
  const form = useForm<z.infer<typeof LoginSchema>>({
    resolver: zodResolver(LoginSchema),
    defaultValues: { email: '', password: '' },
  });
  const urlError =
    !dismissedUrlFeedback && typeof search.error === 'string'
      ? getAuthErrorMessage({ code: search.error })
      : undefined;
  const onSubmit = async (values: z.infer<typeof LoginSchema>) => {
    await authClient.signIn.email(
      {
        email: values.email,
        password: values.password,
        callbackURL: getAuthCallbackUrl(callbackUrl, window.location.origin),
      },
      {
        onRequest: () => {
          setIsPending(true);
          setDismissedUrlFeedback(true);
          setError('');
          setSuccess('');
          setVerificationEmail('');
        },
        onResponse: () => setIsPending(false),
        onSuccess: () => {
          onSuccess?.();
        },
        onError: (ctx) => {
          setError(getAuthErrorMessage(ctx.error));
          if (ctx.error.code === 'EMAIL_NOT_VERIFIED') {
            setVerificationEmail(values.email);
          }
        },
      }
    );
  };
  const togglePasswordVisibility = () => {
    setShowPassword((prev) => !prev);
  };
  return (
    <AuthCard
      headerLabel={m.auth_login_welcome_back()}
      bottomButtonLabel={m.auth_login_sign_up_hint()}
      bottomButtonHref={Routes.Register}
      bottomButtonSearch={{ callbackUrl }}
      className={cn('', className)}
    >
      {credentialLoginEnabled && (
        <Form {...form}>
          <form
            data-testid="auth-login-form"
            method="post"
            action={loginAction}
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-6"
          >
            <input type="hidden" name="callbackUrl" value={callbackUrl} />
            <div className="space-y-4">
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{m.auth_login_email()}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        disabled={isPending}
                        placeholder={m.auth_login_placeholder_email()}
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
                    <div className="flex justify-between items-center">
                      <FormLabel>{m.auth_login_password()}</FormLabel>
                      <Link
                        to={Routes.ForgotPassword}
                        className="text-xs font-normal text-muted-foreground hover:underline hover:underline-offset-4 hover:text-primary"
                      >
                        {m.auth_login_forgot_password()}
                      </Link>
                    </div>
                    <div className="relative">
                      <FormControl>
                        <Input
                          {...field}
                          disabled={isPending}
                          placeholder={m.auth_login_placeholder_password()}
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          className="pr-10"
                        />
                      </FormControl>
                      <Button
                        data-testid="auth-login-password-toggle"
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
                            ? m.auth_login_hide_password()
                            : m.auth_login_show_password()}
                        </span>
                      </Button>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormError
              message={
                verificationEmail ? undefined : error || urlError || undefined
              }
            />
            <FormSuccess message={success} />
            {verificationEmail && (
              <ResendVerificationButton
                email={verificationEmail}
                initialMessage={m.auth_verification_required()}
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
              <span>{m.auth_login_sign_in()}</span>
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
