from __future__ import annotations

from dataclasses import dataclass


@dataclass
class OrderRecord:
    order_id: str
    status: str


class OrderRepository:
    def __init__(self) -> None:
        self._orders: dict[str, OrderRecord] = {}

    def save(self, order: OrderRecord) -> None:
        self._orders[order.order_id] = order

    def find_by_id(self, order_id: str) -> OrderRecord | None:
        return self._orders.get(order_id)
