/**
 * jsdom has no IntersectionObserver; the landing sections use it to animate in on scroll. A no-op stand-in lets them
 * render under Jest (they then never report an entry, which the specs don't depend on).
 */
class NoopIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

Object.defineProperty(globalThis, 'IntersectionObserver', { value: NoopIntersectionObserver, writable: true });
