-- Disposable database only: a bloated pg_net response table and one stale, one fresh event.
CREATE SCHEMA IF NOT EXISTS net;
CREATE UNLOGGED TABLE IF NOT EXISTS net._http_response (id bigint, status_code integer, content text, created timestamptz NOT NULL DEFAULT now());
INSERT INTO net._http_response(id, status_code, content) SELECT g, 401, 'Unauthorized' FROM generate_series(1, 1000) g;

INSERT INTO restaurants(id,name,is_active,is_accepting_orders) VALUES ('10000000-0000-4000-8000-000000000091','Taille',true,true);
ALTER TABLE orders DISABLE TRIGGER orders_notify_change;
INSERT INTO orders(id,restaurant_id,customer_id,status,delivery_address,delivery_fee_xaf,subtotal_xaf,total_xaf,payment_method) VALUES
 ('90000000-0000-4000-8000-000000000091','10000000-0000-4000-8000-000000000091','30000000-0000-4000-8000-000000000091','PENDING','a',1500,3000,5000,'cash');
ALTER TABLE orders ENABLE TRIGGER orders_notify_change;
INSERT INTO order_notification_events(order_id,event_type,status,order_updated_at,created_at) VALUES
 ('90000000-0000-4000-8000-000000000091','UPDATE','CANCELLED',now()-interval '40 days',now()-interval '40 days'),
 ('90000000-0000-4000-8000-000000000091','UPDATE','ACCEPTED',now(),now());
