import { Button } from '@/components/ui/button';
import { getListErrorKind } from '@/lib/list-query-error';
import { m } from '@/locale/paraglide/messages';

export function QueryError({
  error,
  hasData,
  retry,
  retrying,
}: {
  error: unknown;
  hasData: boolean;
  retry: () => void;
  retrying: boolean;
}) {
  const kind = getListErrorKind(error);
  const message =
    kind === 'unauthorized'
      ? m.ui_query_unauthorized()
      : kind === 'forbidden'
        ? m.ui_query_forbidden()
        : hasData
          ? m.ui_query_refresh_error()
          : m.ui_query_load_error();

  return (
    <div
      role="alert"
      data-testid="query-error"
      data-error-kind={kind}
      className="space-y-3 rounded-lg border p-6"
    >
      <p>{message}</p>
      <Button
        data-testid="query-retry"
        variant="outline"
        disabled={retrying}
        onClick={retry}
      >
        {m.ui_query_retry()}
      </Button>
    </div>
  );
}
