import { createContext, useContext, type ReactNode } from 'react';

const PrivateUIHiddenContext = createContext(false);

/** React context reaches portals even when their DOM is outside the layout. */
export function PrivateUIBoundary({
  hidden,
  children,
}: {
  hidden: boolean;
  children: ReactNode;
}) {
  return (
    <PrivateUIHiddenContext.Provider value={hidden}>
      <div hidden={hidden}>{children}</div>
    </PrivateUIHiddenContext.Provider>
  );
}

export function usePrivateUIHidden() {
  return useContext(PrivateUIHiddenContext);
}
