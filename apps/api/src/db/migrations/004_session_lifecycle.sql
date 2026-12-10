-- Distinguish end command receipts from future slide movement receipts.
ALTER TABLE command_receipts ADD COLUMN operation text NOT NULL DEFAULT 'slide'
  CHECK (operation IN ('slide','end'));
