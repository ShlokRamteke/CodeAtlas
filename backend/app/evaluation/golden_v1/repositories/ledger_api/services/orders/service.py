from __future__ import annotations

from services.billing.gateway import BillingGateway
from services.orders.repository import OrderRecord, OrderRepository


class OrderService:
    def __init__(self, repository: OrderRepository, billing: BillingGateway) -> None:
        self.repository = repository
        self.billing = billing

    def place_order(self, order_id: str, amount_cents: int) -> OrderRecord:
        record = OrderRecord(order_id=order_id, status="pending")
        self.repository.save(record)
        self.billing.charge(order_id, amount_cents)
        record.status = "placed"
        return record
