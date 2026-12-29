# 0001: Order Creation Idempotency

## Status
Accepted

## Context
Retries can duplicate charges when the client resubmits a request.

## Decision
Order creation MUST be idempotent using a client-supplied idempotency key.
