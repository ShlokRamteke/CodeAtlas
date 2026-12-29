import { getJson } from "@/lib/http";
import { loadCart, CartItem } from "@/features/cart/store";

export interface CheckoutSummary {
  items: CartItem[];
  totalCents: number;
}

export async function createCheckout(cartId: string): Promise<CheckoutSummary> {
  const items = await loadCart(cartId);
  const result = await getJson<CheckoutSummary>(`/api/checkout/${cartId}`);
  return { items, totalCents: result.data.totalCents };
}
