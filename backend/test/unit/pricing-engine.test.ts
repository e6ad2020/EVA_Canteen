import { describe, expect, it } from 'vitest';

import {
  calculateOrderPricing,
  type PricingBundleInput,
  type PricingProductInput,
} from '../../src/modules/orders/pricing-engine.js';

const baseProducts: PricingProductInput[] = [
  {
    id: 'p-pizza',
    slug: 'pizza',
    nameKey: 'item_name_pizza',
    priceMinor: 7000,
    quantity: 0,
    isUnlimited: true,
    isArchived: false,
  },
  {
    id: 'p-salad',
    slug: 'salad',
    nameKey: 'item_name_salad',
    priceMinor: 4500,
    quantity: 10,
    isUnlimited: false,
    isArchived: false,
  },
  {
    id: 'p-soda',
    slug: 'soda',
    nameKey: 'item_name_soda',
    priceMinor: 2000,
    quantity: 10,
    isUnlimited: false,
    isArchived: false,
  },
  {
    id: 'p-burger',
    slug: 'burger',
    nameKey: 'item_name_burger',
    priceMinor: 6000,
    quantity: 5,
    isUnlimited: false,
    isArchived: false,
  },
  {
    id: 'p-archived',
    slug: 'archived-item',
    nameKey: 'item_name_old',
    priceMinor: 1000,
    quantity: 5,
    isUnlimited: false,
    isArchived: true,
  },
];

describe('calculateOrderPricing', () => {
  it('merges duplicate cart rows, computes multi-set bundle discounts, and keeps exact minor units', () => {
    const bundles: PricingBundleInput[] = [
      {
        id: 'b-lunch',
        slug: 'bundle-lunch-deal',
        nameKey: 'bundle_lunch_deal_name',
        discountPercent: 15,
        isSuggestion: false,
        isActive: true,
        displayOrder: 0,
        items: [
          { productId: 'p-pizza', requiredQuantity: 1 },
          { productId: 'p-salad', requiredQuantity: 1 },
          { productId: 'p-soda', requiredQuantity: 1 },
        ],
      },
      {
        id: 'b-suggestion',
        slug: 'sugg-burger',
        nameKey: 'suggestion_burger_combo_name',
        discountPercent: 25,
        isSuggestion: true,
        isActive: true,
        displayOrder: 1,
        items: [
          { productId: 'p-burger', requiredQuantity: 1 },
          { productId: 'p-soda', requiredQuantity: 1 },
        ],
      },
    ];

    const result = calculateOrderPricing({
      cartItems: [
        { productId: 'p-pizza', quantity: 1 },
        { productId: 'p-pizza', quantity: 1 },
        { productId: 'p-salad', quantity: 2 },
        { productId: 'p-soda', quantity: 3 },
      ],
      products: baseProducts,
      bundles,
      enforceStock: true,
    });

    // 2 pizza (14000) + 2 salad (9000) + 3 soda (6000) = 29000
    // 2 qualifying lunch bundle sets: each base = 7000+4500+2000 = 13500 -> 15% = 2025 -> total 4050
    expect(result.subtotalMinor).toBe(29_000);
    expect(result.subtotal).toBe(290);
    expect(result.discountMinor).toBe(4_050);
    expect(result.discount).toBe(40.5);
    expect(result.totalAmountMinor).toBe(24_950);
    expect(result.totalAmount).toBe(249.5);
    expect(result.appliedBundles).toHaveLength(1);
    expect(result.appliedBundles[0]?.qualifyingSets).toBe(2);
    expect(result.appliedBundles[0]?.singleSetDiscountMinor).toBe(2025);
    expect(result.regularItems.find((i) => i.productId === 'p-pizza')?.quantity).toBe(2);
  });

  it('prevents overlapping bundle double-dipping by allocating quantities to the highest-savings bundle first', () => {
    const overlappingBundles: PricingBundleInput[] = [
      {
        id: 'b-small',
        slug: 'small-drink-combo',
        nameKey: 'bundle_small',
        discountPercent: 10,
        isSuggestion: false,
        isActive: true,
        displayOrder: 0,
        items: [
          { productId: 'p-burger', requiredQuantity: 1 },
          { productId: 'p-soda', requiredQuantity: 1 },
        ],
      },
      {
        id: 'b-large',
        slug: 'large-lunch-deal',
        nameKey: 'bundle_large',
        discountPercent: 20,
        isSuggestion: false,
        isActive: true,
        displayOrder: 1,
        items: [
          { productId: 'p-pizza', requiredQuantity: 1 },
          { productId: 'p-soda', requiredQuantity: 1 },
        ],
      },
    ];

    // Only ONE soda in cart, plus 1 pizza and 1 burger -> only b-large (20% of 9000 = 1800) can claim the soda!
    const singleSodaResult = calculateOrderPricing({
      cartItems: [
        { productId: 'p-pizza', quantity: 1 },
        { productId: 'p-burger', quantity: 1 },
        { productId: 'p-soda', quantity: 1 },
      ],
      products: baseProducts,
      bundles: overlappingBundles,
      enforceStock: true,
    });

    expect(singleSodaResult.appliedBundles).toHaveLength(1);
    expect(singleSodaResult.appliedBundles[0]?.bundleId).toBe('b-large');
    expect(singleSodaResult.discountMinor).toBe(1800);

    // With TWO sodas in cart, b-large claims 1 soda (1800) and b-small claims the 2nd soda (10% of 8000 = 800)
    const twoSodaResult = calculateOrderPricing({
      cartItems: [
        { productId: 'p-pizza', quantity: 1 },
        { productId: 'p-burger', quantity: 1 },
        { productId: 'p-soda', quantity: 2 },
      ],
      products: baseProducts,
      bundles: overlappingBundles,
      enforceStock: true,
    });

    expect(twoSodaResult.appliedBundles).toHaveLength(2);
    expect(twoSodaResult.discountMinor).toBe(2600);
  });

  it('handles duplicate productId entries or multi-quantity requirements inside a bundle', () => {
    const duplicateComponentBundle: PricingBundleInput[] = [
      {
        id: 'b-two-sodas',
        slug: 'double-soda-pizza',
        nameKey: 'bundle_double_soda',
        discountPercent: 10,
        isSuggestion: false,
        isActive: true,
        displayOrder: 0,
        items: [
          { productId: 'p-pizza', requiredQuantity: 1 },
          { productId: 'p-soda', requiredQuantity: 1 },
          { productId: 'p-soda', requiredQuantity: 1 },
        ],
      },
    ];

    const oneSoda = calculateOrderPricing({
      cartItems: [
        { productId: 'p-pizza', quantity: 1 },
        { productId: 'p-soda', quantity: 1 },
      ],
      products: baseProducts,
      bundles: duplicateComponentBundle,
      enforceStock: false,
    });
    expect(oneSoda.appliedBundles).toHaveLength(0);
    expect(oneSoda.discountMinor).toBe(0);

    const twoSodas = calculateOrderPricing({
      cartItems: [
        { productId: 'p-pizza', quantity: 1 },
        { productId: 'p-soda', quantity: 2 },
      ],
      products: baseProducts,
      bundles: duplicateComponentBundle,
      enforceStock: false,
    });
    // Base: 7000 + 2*2000 = 11000 -> 10% = 1100
    expect(twoSodas.appliedBundles).toHaveLength(1);
    expect(twoSodas.discountMinor).toBe(1100);
  });

  it('validates empty carts, missing/archived products, and stock limits according to enforceStock', () => {
    expect(() =>
      calculateOrderPricing({
        cartItems: [],
        products: baseProducts,
        bundles: [],
        enforceStock: false,
      }),
    ).toThrow(/at least one item/i);

    expect(() =>
      calculateOrderPricing({
        cartItems: [{ productId: 'p-missing', quantity: 1 }],
        products: baseProducts,
        bundles: [],
        enforceStock: false,
      }),
    ).toThrow(/not found/i);

    expect(() =>
      calculateOrderPricing({
        cartItems: [{ productId: 'p-archived', quantity: 1 }],
        products: baseProducts,
        bundles: [],
        enforceStock: false,
      }),
    ).toThrow(/unavailable/i);

    // Quote mode (enforceStock=false) succeeds even above finite stock
    const quoteOverStock = calculateOrderPricing({
      cartItems: [{ productId: 'p-burger', quantity: 8 }],
      products: baseProducts,
      bundles: [],
      enforceStock: false,
    });
    expect(quoteOverStock.subtotalMinor).toBe(48_000);

    // Checkout mode (enforceStock=true) rejects finite stock overage but allows unlimited stock
    expect(() =>
      calculateOrderPricing({
        cartItems: [{ productId: 'p-burger', quantity: 8 }],
        products: baseProducts,
        bundles: [],
        enforceStock: true,
      }),
    ).toThrow(/Insufficient stock/i);

    const unlimitedOrder = calculateOrderPricing({
      cartItems: [{ productId: 'p-pizza', quantity: 50 }],
      products: baseProducts,
      bundles: [],
      enforceStock: true,
    });
    expect(unlimitedOrder.totalAmountMinor).toBe(350_000);
  });
});
