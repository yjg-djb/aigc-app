BEGIN;
insert into profiles(id,display_name) values('10000000-0000-4000-8000-000000000001','Synthetic Local Merchant');
insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Synthetic Local Store','isolated-cover','merchant','active','2099-01-01');
insert into product_categories(id,name,slug) values('10000000-0000-4000-8000-000000000003','Synthetic Local Category','isolated-cover');
insert into products(id,store_id,category_id,sku,name,category,base_price,price_version,status) values('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003','SYNTHETIC-COVER','Synthetic Local Product','Synthetic Local Category',10,'10000000-0000-4000-8000-000000000005','active');
insert into product_variants(id,product_id,name,sku,price,price_version,stock) values('10000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000004','Synthetic Local Variant','SYNTHETIC-COVER-V',10,'10000000-0000-4000-8000-000000000005',10);
COMMIT;
