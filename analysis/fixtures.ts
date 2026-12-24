import type { SourceFileInput } from '../shared/types.js';

/**
 * Original in-memory demo fixture with real parseable TS/TSX source files.
 *
 * Directed edges (7 unique):
 * - App.tsx -> Checkout.tsx
 * - App.tsx -> Cart.tsx
 * - Checkout.tsx -> pricing.ts
 * - Cart.tsx -> pricing.ts
 * - pricing.ts -> tax.ts
 * - tax.ts -> pricing.ts
 * - analytics.ts -> Checkout.tsx
 * Isolated file:
 * - help.ts
 */
export function createDemoFixture(): SourceFileInput[] {
  return [
    {
      path: 'App.tsx',
      content: [
        "import { Checkout } from './Checkout';",
        "import { Cart } from './Cart';",
        '',
        'export function App() {',
        '  const items = [10, 20];',
        '  return { checkout: Checkout(items), cart: Cart(items) };',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'Checkout.tsx',
      content: [
        "import { calculateTotal } from './pricing';",
        '',
        'export function Checkout(prices: number[]) {',
        '  return calculateTotal(prices);',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'Cart.tsx',
      content: [
        "import { calculateSubtotal } from './pricing';",
        '',
        'export function Cart(prices: number[]) {',
        '  return calculateSubtotal(prices);',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'pricing.ts',
      content: [
        "import { applyTax } from './tax';",
        '',
        'export const DEFAULT_TAX_RATE = 0.08;',
        '',
        'export function calculateSubtotal(prices: number[]): number {',
        '  return prices.reduce((sum, price) => sum + price, 0);',
        '}',
        '',
        'export function calculateTotal(prices: number[]): number {',
        '  return applyTax(calculateSubtotal(prices));',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'tax.ts',
      content: [
        "import { DEFAULT_TAX_RATE } from './pricing';",
        '',
        'export function applyTax(amount: number): number {',
        '  return amount * (1 + DEFAULT_TAX_RATE);',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'analytics.ts',
      content: [
        "import { Checkout } from './Checkout';",
        '',
        'export function recordSampleCheckout(prices: number[]) {',
        '  return { total: Checkout(prices) };',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'help.ts',
      content: [
        'export function getHelpSummary(): string {',
        "  return 'Select any module to inspect static importers and import locations.';",
        '}',
        '',
      ].join('\n'),
    },
  ];
}

export const DEMO_FIXTURE_EXPECTED = {
  fileCount: 7,
  edgeCount: 7,
  cycleNodes: ['pricing.ts', 'tax.ts', 'pricing.ts'],
  pricingImpact: {
    target: 'pricing.ts',
    direct: ['Cart.tsx', 'Checkout.tsx', 'tax.ts'],
    indirect: ['App.tsx', 'analytics.ts'],
  },
} as const;
