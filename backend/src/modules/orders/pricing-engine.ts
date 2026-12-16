import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/app-error.js';
import { calculatePercentageDiscountMinor, fromMinorUnits } from '../../shared/money.js';

export interface CartItemInput {
  productId: string;
  quantity: number;
}

export interface PricingProductInput {
  id: string;
  slug: string;
  nameKey: string;
  priceMinor: number;
  quantity: number;
  isUnlimited: boolean;
  isArchived: boolean;
}

export interface PricingBundleItemInput {
  productId: string;
  requiredQuantity: number;
}

export interface PricingBundleInput {
  id: string;
  slug: string;
  nameKey: string;
  discountPercent: number;
  isSuggestion: boolean;
  isActive: boolean;
  displayOrder: number;
  items: readonly PricingBundleItemInput[];
}

export interface PricedRegularItem {
  productId: string;
  slug: string;
  nameKey: string;
  quantity: number;
  unitPriceMinor: number;
  unitPrice: number;
  lineTotalMinor: number;
  lineTotal: number;
}

export interface PricedBundleDiscount {
  bundleId: string;
  slug: string;
  nameKey: string;
  discountPercent: number;
  qualifyingSets: number;
  singleSetDiscountMinor: number;
  totalDiscountMinor: number;
  totalDiscount: number;
}

export interface OrderPricingResult {
  regularItems: PricedRegularItem[];
  appliedBundles: PricedBundleDiscount[];
  subtotalMinor: number;
  subtotal: number;
  discountMinor: number;
  discount: number;
  totalAmountMinor: number;
  totalAmount: number;
}

export function calculateOrderPricing(input: {
  cartItems: readonly CartItemInput[];
  products: readonly PricingProductInput[];
  bundles: readonly PricingBundleInput[];
  enforceStock: boolean;
}): OrderPricingResult {
  if (input.cartItems.length === 0) {
    throw new ValidationError('Order must contain at least one item.');
  }

  const productById = new Map<string, PricingProductInput>();
  for (const product of input.products) {
    productById.set(product.id, product);
  }

  const orderedProductIds: string[] = [];
  const requestedQtyByProductId = new Map<string, number>();

  for (const item of input.cartItems) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new ValidationError('Item quantity must be a positive integer.');
    }
    const existingQty = requestedQtyByProductId.get(item.productId);
    if (existingQty === undefined) {
      orderedProductIds.push(item.productId);
      requestedQtyByProductId.set(item.productId, item.quantity);
    } else {
      requestedQtyByProductId.set(item.productId, existingQty + item.quantity);
    }
  }

  const regularItems: PricedRegularItem[] = [];
  let subtotalMinor = 0;

  for (const productId of orderedProductIds) {
    const quantity = requestedQtyByProductId.get(productId) ?? 0;
    const product = productById.get(productId);
    if (!product) {
      throw new NotFoundError(`Product "${productId}" was not found.`, 'PRODUCT_NOT_FOUND');
    }
    if (product.isArchived) {
      throw new ConflictError(
        `Product "${product.slug}" is currently unavailable.`,
        'PRODUCT_UNAVAILABLE',
        { productId: product.id, slug: product.slug },
      );
    }
    if (input.enforceStock && !product.isUnlimited && quantity > product.quantity) {
      throw new ConflictError(`Insufficient stock for "${product.slug}".`, 'INSUFFICIENT_STOCK', {
        productId: product.id,
        slug: product.slug,
        available: product.quantity,
        requested: quantity,
      });
    }

    const lineTotalMinor = product.priceMinor * quantity;
    subtotalMinor += lineTotalMinor;
    regularItems.push({
      productId: product.id,
      slug: product.slug,
      nameKey: product.nameKey,
      quantity,
      unitPriceMinor: product.priceMinor,
      unitPrice: fromMinorUnits(product.priceMinor),
      lineTotalMinor,
      lineTotal: fromMinorUnits(lineTotalMinor),
    });
  }

  interface BundleCandidate {
    bundle: PricingBundleInput;
    requiredQtyByProductId: Map<string, number>;
    singleSetDiscountMinor: number;
  }

  const candidates: BundleCandidate[] = [];
  for (const bundle of input.bundles) {
    if (!bundle.isActive || bundle.isSuggestion || bundle.discountPercent <= 0) {
      continue;
    }
    if (bundle.items.length === 0) {
      continue;
    }

    const requiredQtyByProductId = new Map<string, number>();
    let validBundle = true;

    for (const component of bundle.items) {
      if (!Number.isInteger(component.requiredQuantity) || component.requiredQuantity <= 0) {
        validBundle = false;
        break;
      }
      const prev = requiredQtyByProductId.get(component.productId) ?? 0;
      requiredQtyByProductId.set(component.productId, prev + component.requiredQuantity);
    }

    if (!validBundle || requiredQtyByProductId.size === 0) {
      continue;
    }

    let singleSetBaseMinor = 0;
    for (const [productId, reqQty] of requiredQtyByProductId.entries()) {
      const compProduct = productById.get(productId);
      if (!compProduct || compProduct.isArchived) {
        validBundle = false;
        break;
      }
      singleSetBaseMinor += compProduct.priceMinor * reqQty;
    }

    if (!validBundle || singleSetBaseMinor <= 0) {
      continue;
    }

    const singleSetDiscountMinor = calculatePercentageDiscountMinor(
      singleSetBaseMinor,
      bundle.discountPercent,
    );
    if (singleSetDiscountMinor <= 0) {
      continue;
    }

    candidates.push({
      bundle,
      requiredQtyByProductId,
      singleSetDiscountMinor,
    });
  }

  candidates.sort((a, b) => {
    if (b.singleSetDiscountMinor !== a.singleSetDiscountMinor) {
      return b.singleSetDiscountMinor - a.singleSetDiscountMinor;
    }
    if (b.bundle.discountPercent !== a.bundle.discountPercent) {
      return b.bundle.discountPercent - a.bundle.discountPercent;
    }
    if (a.bundle.displayOrder !== b.bundle.displayOrder) {
      return a.bundle.displayOrder - b.bundle.displayOrder;
    }
    const slugDiff = a.bundle.slug.localeCompare(b.bundle.slug);
    if (slugDiff !== 0) {
      return slugDiff;
    }
    return a.bundle.id.localeCompare(b.bundle.id);
  });

  const remainingQtyByProductId = new Map<string, number>(requestedQtyByProductId);
  const appliedBundles: PricedBundleDiscount[] = [];
  let rawDiscountMinor = 0;

  for (const candidate of candidates) {
    let qualifyingSets = Number.POSITIVE_INFINITY;
    for (const [productId, reqQty] of candidate.requiredQtyByProductId.entries()) {
      const remaining = remainingQtyByProductId.get(productId) ?? 0;
      qualifyingSets = Math.min(qualifyingSets, Math.floor(remaining / reqQty));
      if (qualifyingSets === 0) {
        break;
      }
    }

    if (!Number.isFinite(qualifyingSets) || qualifyingSets <= 0) {
      continue;
    }

    for (const [productId, reqQty] of candidate.requiredQtyByProductId.entries()) {
      const currentRemaining = remainingQtyByProductId.get(productId) ?? 0;
      remainingQtyByProductId.set(productId, currentRemaining - qualifyingSets * reqQty);
    }

    const totalDiscountMinor = candidate.singleSetDiscountMinor * qualifyingSets;
    rawDiscountMinor += totalDiscountMinor;

    appliedBundles.push({
      bundleId: candidate.bundle.id,
      slug: candidate.bundle.slug,
      nameKey: candidate.bundle.nameKey,
      discountPercent: candidate.bundle.discountPercent,
      qualifyingSets,
      singleSetDiscountMinor: candidate.singleSetDiscountMinor,
      totalDiscountMinor,
      totalDiscount: fromMinorUnits(totalDiscountMinor),
    });
  }

  const discountMinor = Math.min(subtotalMinor, rawDiscountMinor);
  const totalAmountMinor = subtotalMinor - discountMinor;

  return {
    regularItems,
    appliedBundles,
    subtotalMinor,
    subtotal: fromMinorUnits(subtotalMinor),
    discountMinor,
    discount: fromMinorUnits(discountMinor),
    totalAmountMinor,
    totalAmount: fromMinorUnits(totalAmountMinor),
  };
}
