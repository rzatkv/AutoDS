USE autods_dev;
SET time_zone='+00:00';
-- C01 bad country code -> EXPECT-FAIL
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name,country_code) VALUES (UNHEX(REPLACE(UUID(),'-','')),920001,'individual','X Y','IRN');
-- C02 bad email (no @) -> EXPECT-FAIL
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name,email) VALUES (UNHEX(REPLACE(UUID(),'-','')),920002,'individual','X Y','not-an-email');
-- C03 invalid customer_type -> EXPECT-FAIL
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920003,'company','X');
-- C04 duplicate national id hash across individuals -> EXPECT-FAIL
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920004,'individual','Dup Id');
INSERT INTO customer_individual_profiles (customer_id,first_name,last_name,national_id_hash) VALUES (LAST_INSERT_ID(),'A','B',REPEAT('a',64));
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920005,'individual','Dup Id 2');
INSERT INTO customer_individual_profiles (customer_id,first_name,last_name,national_id_hash) VALUES (LAST_INSERT_ID(),'C','D',REPEAT('a',64));
-- C05 duplicate economic code hash across legal entities -> EXPECT-FAIL
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920006,'legal_entity','Org X');
INSERT INTO customer_legal_profiles (customer_id,organisation_name,economic_code_hash) VALUES (LAST_INSERT_ID(),'Org X',REPEAT('e',64));
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920007,'legal_entity','Org Y');
INSERT INTO customer_legal_profiles (customer_id,organisation_name,economic_code_hash) VALUES (LAST_INSERT_ID(),'Org Y',REPEAT('e',64));
-- C06 unknown customer with a profile row attached by mistake is allowed structurally (app rule); test individual profile on legal entity id via wrong table is not blocked by DB -> documented as APP rule (see docs/03 §6)
-- C07 valid: national id NULL allowed (incomplete data) -> EXPECT-PASS
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920008,'individual','Incomplete Person');
INSERT INTO customer_individual_profiles (customer_id,first_name,last_name) VALUES (LAST_INSERT_ID(),'Incomplete','Person');
-- C08 valid: unknown type with no profile -> EXPECT-PASS
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920009,'unknown','Unknown Type');
-- C09 cascade: deleting a customer removes its profile (ON DELETE CASCADE) -> EXPECT-PASS
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name) VALUES (UNHEX(REPLACE(UUID(),'-','')),920010,'individual','Cascade Test');
INSERT INTO customer_individual_profiles (customer_id,first_name,last_name) VALUES (LAST_INSERT_ID(),'Cas','Cade');
DELETE FROM customers WHERE whmcs_client_id=920010;
