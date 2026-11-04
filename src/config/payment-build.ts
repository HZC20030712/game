import { loadEnv, type Plugin } from 'vite';
import { createPaymentConfig, validatePaymentConfig } from './payment.ts';

export function paymentConfigValidation(): Plugin {
  return {
    name: 'validate-payment-config',
    apply: 'build',
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir, 'VITE_');
      validatePaymentConfig(createPaymentConfig(env));
    },
  };
}
