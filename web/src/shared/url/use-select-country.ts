import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { selectionState } from './selection';

// Selecting a country opens `/paises/:code`; selecting the one already open replaces the entry
// (it only carries the new key that reopens the popup), so Back never lands on the same page.
export function useSelectCountry(): (code: string) => void {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return useCallback(
    (code: string) => {
      const target = `/paises/${code}`;
      void navigate(
        { pathname: target, search },
        { state: selectionState(), replace: pathname === target },
      );
    },
    [navigate, pathname, search],
  );
}
