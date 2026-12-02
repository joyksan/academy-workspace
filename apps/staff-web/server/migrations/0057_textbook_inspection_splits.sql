ALTER TABLE school.textbook_inspection_results ADD COLUMN quantity int;
UPDATE school.textbook_inspection_results r SET quantity=h.quantity
FROM school.textbook_inspection_holds h WHERE (h.org,h.order_id,h.id)=(r.org,r.order_id,r.hold);
ALTER TABLE school.textbook_inspection_results ALTER COLUMN quantity SET NOT NULL,
  ADD CHECK(quantity BETWEEN 1 AND 999999),
  DROP CONSTRAINT textbook_inspection_results_org_hold_key;
CREATE INDEX textbook_inspection_result_hold ON school.textbook_inspection_results(org,hold);
DROP INDEX school.textbook_order_delivery_once;
CREATE UNIQUE INDEX textbook_order_delivery_once ON school.textbook_commands(org,order_id,delivery_reference)
  WHERE order_id IS NOT NULL AND input->>'inspection' IS NULL;
