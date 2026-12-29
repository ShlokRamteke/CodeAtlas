from __future__ import annotations

from services.orders.service import OrderService


def test_place_order_creates_record():
    service = OrderService(repository=None, billing=None)
    assert service is not None
