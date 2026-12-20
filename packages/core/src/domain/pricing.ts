/** Transparent fee rules, all integer rupees. */
export const FEES = {
  baseDelivery: 20,
  perKmAfter3: 7,
  maxDelivery: 80,
  platform: 5,
  gstRate: 0.05,
};

export function deliveryFee(distanceKm: number): number {
  const extra = Math.max(0, Math.ceil(distanceKm - 3)) * FEES.perKmAfter3;
  return Math.min(FEES.maxDelivery, FEES.baseDelivery + extra);
}

export interface PriceBreakdown {
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  taxes: number;
  total: number;
}

export function priceOrder(subtotal: number, distanceKm: number): PriceBreakdown {
  const delivery = subtotal > 0 ? deliveryFee(distanceKm) : 0;
  const platform = subtotal > 0 ? FEES.platform : 0;
  const taxes = Math.round(subtotal * FEES.gstRate);
  return { subtotal, delivery_fee: delivery, platform_fee: platform, taxes, total: subtotal + delivery + platform + taxes };
}
