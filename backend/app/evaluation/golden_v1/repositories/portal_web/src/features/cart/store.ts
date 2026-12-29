import { getJson } from "@/lib/http";

export interface CartItem {
  sku: string;
  quantity: number;
}

export async function loadCart(cartId: string): Promise<CartItem[]> {
  const result = await getJson<CartItem[]>(`/api/cart/${cartId}`);
  return result.data;
}
