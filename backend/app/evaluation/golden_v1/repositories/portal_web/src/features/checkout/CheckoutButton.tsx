import { createCheckout } from "./api";

export function CheckoutButton({ cartId }: { cartId: string }) {
  return <button onClick={() => createCheckout(cartId)}>Checkout</button>;
}
