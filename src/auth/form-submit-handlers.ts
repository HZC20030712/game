import { auth } from '@/auth/auth';
import { createAuthFormHandlers } from '@/auth/form-submit';
import { websiteConfig } from '@/config/website';
import { getPathWithLocale } from '@/lib/urls';

const handlers = createAuthFormHandlers({
  authHandler: (request) => auth.handler(request),
  getLocalizedPath: (path) => getPathWithLocale(path),
  isCredentialAuthEnabled: () =>
    Boolean(
      websiteConfig.auth?.enable && websiteConfig.auth?.enableCredentialLogin
    ),
});

export const handleLoginFormPost = handlers.handleLoginFormPost;
export const handleRegisterFormPost = handlers.handleRegisterFormPost;
