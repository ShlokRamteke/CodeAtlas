from __future__ import annotations


class BillingGateway:
    def charge(self, order_id: str, amount_cents: int) -> str:
        return f"charge:{order_id}:{amount_cents}"
