-- Half/decimal quantity orders (0.5, 0.21) failed with HTTP 500 on
-- POST /api/v1/orders because pos_order_items.qty was INTEGER.
-- Widen to NUMERIC so decimal quantities persist in SQL write-through.
ALTER TABLE pos_order_items ALTER COLUMN qty TYPE NUMERIC(12, 3);
