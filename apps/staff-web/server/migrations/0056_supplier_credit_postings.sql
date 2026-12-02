ALTER TABLE billing.supplier_return_credit_evidence ADD UNIQUE(org,bill,id);

ALTER TABLE billing.supplier_events
  ADD COLUMN return_credit uuid,
  ADD COLUMN return_credit_amount int,
  ADD FOREIGN KEY(org,bill,return_credit) REFERENCES billing.supplier_return_credit_evidence(org,bill,id),
  ADD CHECK (
    (return_credit IS NULL AND return_credit_amount IS NULL)
    OR (return_credit IS NOT NULL AND return_credit_amount IS NOT NULL AND return_credit_amount>0
      AND kind IN ('refund','offset') AND (kind<>'refund' OR cash=return_credit_amount))
  );
CREATE INDEX supplier_events_return_credit ON billing.supplier_events(org,bill,return_credit)
  WHERE return_credit IS NOT NULL;
