import "@testing-library/jest-dom/vitest";

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Test-only in-process stand-in for navigator.locks (jsdom has none). It serialises callbacks
// per lock name and runs a free lock's callback synchronously. It is NOT a cross-tab test;
// real cross-tab behaviour in a real browser is NOT yet verified: a Playwright E2E test is
// NOT IMPLEMENTED and is left for a separate phase.
if (!("locks" in navigator)) {
  const tails = new Map<string, Promise<unknown>>();
  const invoke = (cb: () => unknown) => {
    try {
      return Promise.resolve(cb());
    } catch (e) {
      return Promise.reject(e);
    }
  };
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request(name: string, _opts: unknown, cb: () => unknown) {
        const prev = tails.get(name);
        const p = prev ? prev.then(() => invoke(cb)) : invoke(cb); // a free lock runs synchronously
        const tail = p.then(
          () => undefined,
          () => undefined,
        );
        tails.set(name, tail);
        void tail.then(() => {
          if (tails.get(name) === tail) tails.delete(name);
        });
        return p;
      },
    },
  });
}
