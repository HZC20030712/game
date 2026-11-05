import { describe, expect, it, vi } from 'vitest';
import { createRuntimeConfigReporter } from '@/env/runtime-config';

describe('runtime configuration reporting', () => {
  it('reports missing enabled-service credentials once without throwing', () => {
    const report = vi.fn();
    const check = createRuntimeConfigReporter(report);
    const config = {
      notification: { enable: true, provider: 'discord' },
    };

    expect(() => check(config, {}, { DB: {} })).not.toThrow();
    check(config, {}, { DB: {} });

    expect(report).toHaveBeenCalledExactlyOnceWith([
      {
        module: 'notification',
        field: 'DISCORD_WEBHOOK_URL',
        code: 'missing',
      },
    ]);
  });

  it('does not log valid configuration', () => {
    const report = vi.fn();
    const check = createRuntimeConfigReporter(report);
    check({}, {}, { DB: {} });
    check({}, {}, { DB: {} });
    expect(report).not.toHaveBeenCalled();
  });

  it('checks a fresh Worker instance independently', () => {
    const report = vi.fn();
    createRuntimeConfigReporter(report)({}, {}, {});
    createRuntimeConfigReporter(report)({}, {}, {});
    expect(report).toHaveBeenCalledTimes(2);
  });
});
