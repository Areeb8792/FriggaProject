import { JSDOM } from 'jsdom';

if (typeof window === 'undefined' || typeof document === 'undefined') {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:5173/',
  });

  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', {
    value: dom.window.HTMLElement,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'SVGElement', {
    value: dom.window.SVGElement,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'Node', { value: dom.window.Node, configurable: true });
  Object.defineProperty(globalThis, 'Event', { value: dom.window.Event, configurable: true });
  Object.defineProperty(globalThis, 'CustomEvent', {
    value: dom.window.CustomEvent,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'MouseEvent', {
    value: dom.window.MouseEvent,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'DOMException', {
    value: dom.window.DOMException,
    configurable: true,
  });

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const raf = (callback: FrameRequestCallback): number => {
    return setTimeout(() => callback(Date.now()), 0) as unknown as number;
  };
  const caf = (id: number): void => {
    clearTimeout(id);
  };

  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: ResizeObserverStub,
    configurable: true,
  });
  Object.defineProperty(dom.window, 'ResizeObserver', {
    value: ResizeObserverStub,
    configurable: true,
  });
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: raf, configurable: true });
  Object.defineProperty(dom.window, 'requestAnimationFrame', { value: raf, configurable: true });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: caf, configurable: true });
  Object.defineProperty(dom.window, 'cancelAnimationFrame', { value: caf, configurable: true });
  if (!dom.window.matchMedia) {
    Object.defineProperty(dom.window, 'matchMedia', {
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
      configurable: true,
    });
  }

  if (!dom.window.HTMLElement.prototype.getBoundingClientRect) {
    dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 600,
        right: 900,
        width: 900,
        height: 600,
        toJSON: () => ({}),
      }) as DOMRect;
  }
}
