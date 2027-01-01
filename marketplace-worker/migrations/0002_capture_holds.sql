-- Signature-verified notices can arrive before a capture is linked to an order.
-- Keep only the capture, the reason to pause delivery and its verified receipt.
CREATE TABLE IF NOT EXISTS marketplace_capture_holds (
  paypal_capture_id TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('REFUNDED', 'REVERSED', 'DENIED', 'DISPUTED')),
  event_id TEXT NOT NULL REFERENCES marketplace_webhook_events(event_id)
);
