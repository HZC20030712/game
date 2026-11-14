import { parseArgs } from 'node:util';
import { WaffoPancake } from '@waffo/pancake-ts';
import { Creem } from 'creem';
import Stripe from 'stripe';
import { loadEnv } from 'vite';
import {
  cancelCreemSubscriptions,
  cancelStripeSubscriptions,
  cancelWaffoSubscriptions,
  E2E_BUYER_EMAIL,
} from '../tests/e2e/fixtures/payment-subscriptions';

/**
 * Cancels sandbox subscriptions left by payment E2E runs (buyers matching
 * e2e-*@example.test, test mode only). Providers without credentials are
 * skipped. Pass --dry-run to list what would be canceled.
 */
const args = process.argv.slice(2);
// pnpm forwards the `--` separator from `pnpm e2e:payment-cleanup -- ...`.
if (args[0] === '--') args.shift();
const { values: options } = parseArgs({
  args,
  options: { 'dry-run': { type: 'boolean', default: false } },
});
const dryRun = options['dry-run'];

// The payment E2E runners load the same files.
Object.assign(process.env, loadEnv('e2e', process.cwd(), ''), process.env);
const env = process.env;

const providers: [string, () => Promise<string[]> | null][] = [
  [
    'Stripe',
    () => {
      if (!env.STRIPE_SECRET_KEY) return null;
      if (!env.STRIPE_SECRET_KEY.startsWith('sk_test_')) {
        throw new Error('STRIPE_SECRET_KEY must be an sk_test_ key');
      }
      return cancelStripeSubscriptions(
        new Stripe(env.STRIPE_SECRET_KEY),
        E2E_BUYER_EMAIL,
        { dryRun }
      );
    },
  ],
  [
    'Creem',
    () => {
      if (!env.CREEM_API_KEY) return null;
      if (!env.CREEM_API_KEY.startsWith('creem_test_')) {
        throw new Error('CREEM_API_KEY must be a creem_test_ key');
      }
      const creem = new Creem({
        apiKey: env.CREEM_API_KEY,
        serverIdx: 1,
        // Never log authenticated HTTP traffic.
        debugLogger: { group() {}, groupEnd() {}, log() {} },
      });
      return cancelCreemSubscriptions(creem, E2E_BUYER_EMAIL, { dryRun });
    },
  ],
  [
    'Waffo',
    () => {
      if (!env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) return null;
      const client = new WaffoPancake({
        merchantId: env.WAFFO_MERCHANT_ID,
        privateKey: env.WAFFO_PRIVATE_KEY,
      });
      return cancelWaffoSubscriptions(client, E2E_BUYER_EMAIL, { dryRun });
    },
  ],
];

let failed = false;
for (const [name, run] of providers) {
  try {
    const pending = run();
    if (!pending) {
      console.log(`${name}: skipped (no credentials)`);
      continue;
    }
    const ids = await pending;
    console.log(
      `${name}: ${dryRun ? 'would cancel' : 'canceled'} ${ids.length} subscription(s)`
    );
  } catch (error) {
    failed = true;
    console.error(
      `${name}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
if (failed) process.exitCode = 1;
