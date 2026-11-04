import type { ComponentType } from 'react';
import type { PricePlan } from '@/payment/types';

/** Website config */
export interface WebsiteConfig {
  ui?: UiConfig;
  metadata?: MetadataConfig;
  social?: SocialConfig;
  auth?: AuthConfig;
  blog?: BlogConfig;
  mail?: MailConfig;
  newsletter?: NewsletterConfig;
  notification?: NotificationConfig;
  cache?: CacheConfig;
  storage?: StorageConfig;
  payment?: PaymentConfig;
}

/** UI configuration */
export interface UiConfig {
  mode?: {
    defaultMode?: 'light' | 'dark' | 'system';  // The default mode of the website
    enableSwitch?: boolean;                     // Whether to enable the mode switch
  };
}

/** Website metadata */
export interface MetadataConfig {
  name?: string;         // The name of the website, e.g. 'TanStarter'
  title?: string;        // The title of the website, e.g. 'TanStarter - The Ultimate SaaS Template'
  description?: string;  // The description of the website, e.g. 'TanStarter is the ultimate SaaS template for building your next SaaS application.'
  images?: ImagesConfig; // The images of the website
}

/** Website metadata */
export interface ImagesConfig {
  ogImage?: string;     // The Open Graph image
  logoLight?: string;   // The logo image in light mode
  logoDark?: string;    // The logo image in dark mode
}

/** Social media configuration */
export interface SocialConfig {
  github?: string;
  twitter?: string;
  blueSky?: string;
  discord?: string;
  mastodon?: string;
  linkedin?: string;
  youtube?: string;
  facebook?: string;
  instagram?: string;
  tiktok?: string;
  telegram?: string;
}

/** Auth configuration */
export interface AuthConfig {
  enable: boolean;                 // Whether to enable the auth (hide auth pages and features)
  enableGoogleLogin?: boolean;     // Whether to enable google login
  enableCredentialLogin?: boolean; // Whether to enable email/password login
  enableDeleteAccount?: boolean;   // Whether to enable account deletion
}

/** Blog configuration */
export interface BlogConfig {
  enable: boolean;           // Whether to enable the blog
  paginationSize?: number;   // Number of posts per page
}

/** Mail configuration */
export interface MailConfig {
  enable: boolean;                      // Whether to enable the mail
  provider?: 'resend' | 'cloudflare';   // The email provider, supports resend and cloudflare
  fromEmail?: string;                   // The email address to send notification emails from
  supportEmail?: string;                // The email address to send support or contact emails to
}

/** Newsletter configuration */
export interface NewsletterConfig {
  enable: boolean;                        // Whether to enable the newsletter
  provider?: 'resend' | 'beehiiv' | 'mailcheap'; // The newsletter provider
  autoSubscribeAfterSignUp?: boolean;     // Auto-subscribe after the user's email is verified
}

/** Notification configuration */
export interface NotificationConfig {
  enable: boolean;                    // Whether to enable the notification
  provider?: 'discord' | 'feishu';    // The notification provider
}

/** Cache configuration */
export interface CacheConfig {
  enable: boolean;      // Whether to enable server-side cache helpers
  provider?: 'kv';      // The cache provider (Cloudflare KV)
}

/** Storage configuration */
export interface StorageConfig {
  enable: boolean;                   // Whether to enable the storage
  provider?: 'r2';                   // The storage provider (e.g. R2)
  maxFileSize?: number;              // Max file size in bytes (default 10MB)
  maxFilesPerUser?: number;          // Public + private file count (default -1 unlimited; 0 blocks uploads)
  maxBytesPerUser?: number;          // Public + private total bytes (default -1 unlimited)
  allowedTypes?: string[];           // Allowed file extensions, e.g. ['.jpg', '.png', 'webp']. MIME types are not matched. Empty = all allowed.
  userFilesFolder?: string;          // The folder to store user files (default 'userfiles')
}

/** Payment configuration */
export interface PaymentConfig {
  enable?: boolean;                             // Whether to enable payment; when false, no checkout/billing
  provider?: 'stripe' | 'creem' | 'waffo' | ''; // The payment provider, empty means disabled
  price?: PriceConfig;                          // The price plans configuration
}

/** Price configuration */
export interface PriceConfig {
  plans: Record<string, PricePlan>;
}

/** Menu item for navbar links, sidebar links, footer links. */
export interface MenuItemConfig {
  title: string;                                    // The text to display
  description?: string;                             // The description of the item
  href?: string;                                    // The url to link to
  icon?: ComponentType<{ className?: string }>;     // The icon to display
  external?: boolean;                               // Whether the link is external
  authorizeOnly?: string[];                         // The roles that are authorized to see the item
  items?: MenuItemConfig[];                         // Nested items for dropdown/group
}
