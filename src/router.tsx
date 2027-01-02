import { useEffect, useState } from 'react';

export interface HashRoute {
  path: string;
  params: URLSearchParams;
  raw: string;
}

/** Roteador por hash mínimo. Nunca usa history API com rotas. */
export function parseHash(): HashRoute {
  const raw = window.location.hash.replace(/^#/, '');
  const qIndex = raw.indexOf('?');
  const path = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const query = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
  return { path: path || '/', params: new URLSearchParams(query), raw };
}

export function navigate(to: string): void {
  window.location.hash = to;
}

export function useHashRoute(): HashRoute {
  const [route, setRoute] = useState<HashRoute>(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}