import { describe, expect, it } from 'vitest';
import { parseD1Rows } from '../../../scripts/cf-cli';

describe('CF D1 responses', () => {
  it('maps raw query columns while retaining null and numeric values', () => {
    expect(
      parseD1Rows([
        {
          success: true,
          results: {
            columns: ['email', 'role', 'verified'],
            rows: [['test@example.test', null, 1]],
          },
        },
      ])
    ).toEqual([{ email: 'test@example.test', role: null, verified: 1 }]);
  });
  it('rejects a failed statement even when an earlier statement succeeded', () => {
    expect(() =>
      parseD1Rows([
        { success: true, results: { columns: [], rows: [] } },
        { success: false, error: 'query failed' },
      ])
    ).toThrow('query failed');
  });
  it('rejects malformed results instead of silently returning incomplete rows', () => {
    expect(() =>
      parseD1Rows([{ success: true, results: { columns: ['id'], rows: [[]] } }])
    ).toThrow('invalid D1 row');
    expect(() => parseD1Rows({ success: true })).toThrow('invalid D1 output');
  });
});
