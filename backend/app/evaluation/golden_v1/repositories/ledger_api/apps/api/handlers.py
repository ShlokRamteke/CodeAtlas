from __future__ import annotations

from services.orders.service import OrderService


def create_order(service: OrderService, order_id: str, amount_cents: int):
    return service.place_order(order_id, amount_cents)
