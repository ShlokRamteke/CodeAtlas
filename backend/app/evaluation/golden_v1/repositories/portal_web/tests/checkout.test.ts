import { createCheckout } from "../src/features/checkout/api";

export async function testCheckoutFlow() {
  const summary = await createCheckout("cart-1");
  return summary.items.length;
}
