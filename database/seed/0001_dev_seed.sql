-- =============================================================================
-- AutoDS dev seed (autods_dev ONLY). ALL DATA IS FICTIONAL.
-- No real customer, company, national id, economic code, phone or email.
-- Domains are example.test (RFC 2606 reserved). No mobile numbers are seeded.
-- Run on an empty schema. Kept for team review; never deleted.
-- DEV ADMINS (DEV ONLY — NEVER PRODUCTION): seed_superadmin / seed_admin,
-- password: SeedDev-Only-ChangeMe!2026. The hash below is a real Argon2id
-- hash of that password (argon2-cffi defaults), so the seeded admins can
-- actually log in to a dev database. Rotate/replace it before any shared use.
-- =============================================================================
USE autods_dev;
SET time_zone = '+00:00';

INSERT INTO customer_groups (name) VALUES ('Standard'), ('Premium'), ('Test');

INSERT INTO nfsen_sources (uuid,name,collector_host,flow_version,data_root)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),'lab-src-01','10.200.0.10','v9','/data/nfsen');

INSERT INTO service_profiles (name,default_quota_bytes,default_action)
 VALUES ('DS-PRO-100',10995116277760,'none'), ('DS-BASIC-50',5497558138880,'none');

INSERT INTO devices (uuid,name,mgmt_ip,mgmt_port,device_type)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),'mock-r1',INET6_ATON('10.200.0.5'),22,'cisco_ios');

-- Customers. customer_type drives which profile row must exist.
-- 1) individual, complete
INSERT INTO customers (uuid,whmcs_client_id,customer_type,customer_group_id,display_name,email,mobile_enc,country_code,province,city,address,postal_code,language,whmcs_status,synced_at)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),910001,'individual',1,'Seed Individual One','individual1@example.test',NULL,'IR','Tehran','Tehran','Seed Street 1, Unit 2','1000000001','fa','Active',NOW(6));
INSERT INTO customer_individual_profiles (customer_id,first_name,last_name,national_id_enc,national_id_hash,birth_date)
 VALUES (1,'Seed','Individual One',NULL,NULL,'1990-01-01');

-- 2) legal entity, complete
INSERT INTO customers (uuid,whmcs_client_id,customer_type,customer_group_id,display_name,email,country_code,province,city,address,postal_code,language,whmcs_status,synced_at)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),910002,'legal_entity',2,'Seed Org Company Ltd','info@seed-org.example.test','IR','Isfahan','Isfahan','Seed Avenue 10','8000000002','en','Active',NOW(6));
INSERT INTO customer_legal_profiles (customer_id,organisation_name,representative_name,org_email,national_id_enc,national_id_hash,economic_code_enc,economic_code_hash,company_register_no_enc,tax_id_enc,tax_id_hash,business_type,website_domain)
 VALUES (2,'Seed Org Company Ltd','Seed Representative','info@seed-org.example.test',NULL,NULL,NULL,NULL,NULL,NULL,NULL,'Hosting test','seed-org.example.test');

-- 3) institution / organisation (legal entity, no optional identifiers)
INSERT INTO customers (uuid,whmcs_client_id,customer_type,customer_group_id,display_name,email,country_code,province,city,language,whmcs_status,synced_at)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),910003,'legal_entity',3,'Seed Institute Organisation','ops@seed-institute.example.test','IR','Fars','Shiraz','fa','Active',NOW(6));
INSERT INTO customer_legal_profiles (customer_id,organisation_name,representative_name,org_email)
 VALUES (3,'Seed Institute Organisation','Seed Technical Contact','ops@seed-institute.example.test');

-- 4) incomplete: type not classified yet, no profile row, almost no data
INSERT INTO customers (uuid,whmcs_client_id,customer_type,display_name,whmcs_status)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),910004,'unknown','Seed Incomplete Customer','Active');

-- 5) individual with missing country and postal code (partial data)
INSERT INTO customers (uuid,whmcs_client_id,customer_type,customer_group_id,display_name,email,language,whmcs_status,synced_at)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),910005,'individual',1,'Seed Individual Partial','partial@example.test','en','Active',NOW(6));
INSERT INTO customer_individual_profiles (customer_id,first_name,last_name)
 VALUES (5,'Seed','Partial');

-- Admins (real Argon2id hash of the dev-only password above).
INSERT INTO admins (uuid,username,email,full_name,password_hash)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),'seed_superadmin','sa@example.test','Seed SA','$argon2id$v=19$m=65536,t=3,p=4$5sZvMqy6vco9hXvUWOmPjA$0WZVmbX7hC3x3D7wYSP4bb/+amswPUHnpoOR7G//Xao');
INSERT INTO admins (uuid,username,email,full_name,password_hash)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),'seed_admin','admin@example.test','Seed Admin','$argon2id$v=19$m=65536,t=3,p=4$5sZvMqy6vco9hXvUWOmPjA$0WZVmbX7hC3x3D7wYSP4bb/+amswPUHnpoOR7G//Xao');

-- Services (one per customer type where applicable).
INSERT INTO services (uuid,public_id,whmcs_service_id,customer_id,customer_group_id,service_profile_id,nfsen_source_id,package,status,monthly_quota_bytes,billing_cycle,period_start,period_end,next_due_date)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),'ADS-SRV-2026-000001',910101,1,1,1,1,'DS-PRO-100','active',10995116277760,'monthly','2026-11-01 00:00:00','2026-12-01 00:00:00','2026-12-01');
INSERT INTO services (uuid,public_id,whmcs_service_id,customer_id,customer_group_id,service_profile_id,nfsen_source_id,package,status,monthly_quota_bytes,billing_cycle,period_start,period_end,next_due_date)
 VALUES (UNHEX(REPLACE(UUID(),'-','')),'ADS-SRV-2026-000002',910102,2,2,1,1,'DS-PRO-100','active',10995116277760,'annually','2026-01-01 00:00:00','2027-01-01 00:00:00','2027-01-01');
INSERT INTO service_identifiers (service_id,public_id,is_active) VALUES (1,'ADS-SRV-2026-000001',1);
INSERT INTO service_identifiers (service_id,public_id,is_active) VALUES (2,'ADS-SRV-2026-000002',1);
INSERT INTO ip_ranges (service_id,cidr,family) VALUES (1,'10.200.0.0/29',4), (2,'10.200.1.0/29',4);
INSERT INTO network_interfaces (service_id,device_id,ifname,ifindex,vlan_id) VALUES (1,1,'GigabitEthernet0/1',12,1204), (2,1,'GigabitEthernet0/2',13,1205);
INSERT INTO traffic_period_usage (service_id,period_start,period_end,quota_bytes)
 VALUES (1,'2026-11-01 00:00:00','2026-12-01 00:00:00',10995116277760), (2,'2026-01-01 00:00:00','2027-01-01 00:00:00',10995116277760);

-- One draft command template version (not approved; for dry-run tests).
INSERT INTO command_templates (uuid,name,purpose) VALUES (UNHEX(REPLACE(UUID(),'-','')),'T-01_APPLY_THROTTLE','Generic IOS police throttle');
INSERT INTO command_template_versions (template_id,version,body,body_sha256,variables_json,status,created_by)
 VALUES (1,1,'configure terminal\npolicy-map {{policy_name}}\n class class-default\n  police {{rate_bps}} {{burst_bytes}} conform-action transmit exceed-action drop\n exit\n exit\ninterface {{interface}}\nservice-policy output {{policy_name}}\nexit\nend\nwrite memory',REPEAT('c',64),JSON_OBJECT('interface','interface','policy_name','policy_name','rate_bps','rate_bps','burst_bytes','burst_bytes'),'draft',1);
