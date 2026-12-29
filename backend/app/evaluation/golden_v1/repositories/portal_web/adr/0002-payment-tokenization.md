# 0002: Payment Tokenization

## Status
Accepted

## Context
Card data must never reach application storage.

## Decision
Checkout MUST send card data directly to the payment processor token endpoint.
