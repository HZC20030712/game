import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, test } from 'vitest';
import { isUniqueConstraintError } from '@/payment/errors';

describe('isUniqueConstraintError', () => {
  test('recognizes a D1 constraint through multiple wrapped causes', () => {
    const cause = new Error(
      'D1_ERROR: UNIQUE constraint failed: payment.invoice_id: SQLITE_CONSTRAINT'
    );
    const error = new DrizzleQueryError(
      'insert into payment ...',
      [],
      new Error('D1 insert failed', { cause })
    );

    expect(isUniqueConstraintError(error)).toBe(true);
  });

  test('recognizes plain error objects without requiring instanceof Error', () => {
    expect(
      isUniqueConstraintError({
        cause: { message: 'unique constraint failed: payment.id' },
      })
    ).toBe(true);
  });

  test.each([
    undefined,
    null,
    'UNIQUE constraint failed: payment.id',
    { message: 42, cause: false },
    new Error('D1_ERROR: FOREIGN KEY constraint failed'),
    new Error('D1_ERROR: NOT NULL constraint failed: payment.user_id'),
    new Error('D1_ERROR: CHECK constraint failed: payment'),
    new Error('D1_ERROR: database is locked during unique lookup'),
    new DrizzleQueryError(
      'insert into payment ...',
      [],
      new Error('D1_ERROR: database is locked')
    ),
  ])('does not classify unrelated errors as duplicates: %s', (error) => {
    expect(isUniqueConstraintError(error)).toBe(false);
  });

  test('terminates for a self-referencing cause', () => {
    const error = new Error('D1 insert failed');
    error.cause = error;

    expect(isUniqueConstraintError(error)).toBe(false);
  });

  test('terminates for a cycle spanning multiple causes', () => {
    const inner = new Error('D1 insert failed');
    const outer = new DrizzleQueryError('insert into payment ...', [], inner);
    inner.cause = outer;

    expect(isUniqueConstraintError(outer)).toBe(false);
  });

  test('recognizes a unique violation before a cause cycle repeats', () => {
    const inner = new Error('D1_ERROR: UNIQUE constraint failed: payment.id');
    const outer = new DrizzleQueryError('insert into payment ...', [], inner);
    inner.cause = outer;

    expect(isUniqueConstraintError(outer)).toBe(true);
  });
});
