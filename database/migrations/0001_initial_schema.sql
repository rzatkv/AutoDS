-- =============================================================================
-- AutoDS initial schema (FINAL STATE)
-- Target : MariaDB 10.5.29 (verified on host), InnoDB, utf8mb4, UTC storage
-- Scope  : design from docs/03-data-model.md (phase 0), revised for MariaDB
-- This file represents the FINAL Django model state, i.e. migrations
-- 0001_initial + 0002 (composite PKs for admin_roles / role_permissions and
-- single-column PKs for customer profiles / settings) + 0003 (TEXT error /
-- body columns) + 0004 (JSONField columns). It is NOT just the 0001 state:
-- the column types, PKs and JSON columns were verified 2026-11-29 by diffing
-- every Django model field (db_type) and every FK against this file — no
-- remaining drift. If a later migration changes a model, update this file
-- (or add a 0002_*.sql delta) and re-run
-- backend/core/tests/test_schema_integration.py.
-- Rule   : run only against the isolated database autods_dev (or a later
--          AutoDS-only database). Never run against whmcs_db or other DBs.
-- Rebuild: python3 database/rebuild_reference_db.py  (loads this file, then
--          runs `manage.py migrate django_celery_beat` so the reference DB
--          also holds the 4 django_celery_beat FKs the schema test counts:
--          56 core FKs + 4 beat FKs = 60).
-- Notes  :
--   * All timestamps are DATETIME(6) in UTC. The application must connect with
--     time_zone = '+00:00' (see database/README.md).
--   * traffic_raw_usage is RANGE-partitioned and therefore has NO foreign keys
--     (InnoDB does not allow FKs on partitioned tables). Its service/source
--     integrity is enforced by the application and by the outbox/recovery jobs.
--   * Soft delete: deleted_at (IS NULL = active). Archive: archived_at.
--     Money/traffic: integer bytes only, BIGINT UNSIGNED.
-- =============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 1;

-- -----------------------------------------------------------------------------
-- 1. Access control
-- -----------------------------------------------------------------------------

CREATE TABLE admins (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid              BINARY(16)      NOT NULL,
  username          VARCHAR(64)     NOT NULL,
  email             VARCHAR(190)    NOT NULL,
  full_name         VARCHAR(120)    NOT NULL,
  password_hash     VARCHAR(255)    NOT NULL COMMENT 'Argon2id encoded hash',
  totp_secret_enc   VARBINARY(512)  NULL     COMMENT 'AES-256-GCM envelope; never plain',
  totp_enabled      TINYINT(1)      NOT NULL DEFAULT 0,
  is_active         TINYINT(1)      NOT NULL DEFAULT 1,
  last_login_at     DATETIME(6)     NULL,
  created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at        DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admins_uuid (uuid),
  UNIQUE KEY uq_admins_username (username),
  UNIQUE KEY uq_admins_email (email),
  KEY ix_admins_active (is_active, deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE roles (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code        VARCHAR(40)  NOT NULL COMMENT 'super_admin, admin, noc_operator, billing_viewer, auditor',
  name_en     VARCHAR(80)  NOT NULL,
  name_fa     VARCHAR(80)  NOT NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE permissions (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code        VARCHAR(60)  NOT NULL COMMENT 'e.g. services.read, templates.execute',
  description VARCHAR(200) NOT NULL,
  created_at  DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_permissions_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE role_permissions (
  role_id       INT UNSIGNED NOT NULL,
  permission_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  KEY ix_role_permissions_perm (permission_id),
  CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE,
  CONSTRAINT fk_role_permissions_perm FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE admin_roles (
  admin_id   BIGINT UNSIGNED NOT NULL,
  role_id    INT UNSIGNED    NOT NULL,
  granted_by BIGINT UNSIGNED NULL,
  granted_at DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (admin_id, role_id),
  KEY ix_admin_roles_role (role_id),
  KEY ix_admin_roles_granted_by (granted_by),
  CONSTRAINT fk_admin_roles_admin FOREIGN KEY (admin_id) REFERENCES admins (id) ON DELETE CASCADE,
  CONSTRAINT fk_admin_roles_role FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE RESTRICT,
  CONSTRAINT fk_admin_roles_granted_by FOREIGN KEY (granted_by) REFERENCES admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE admin_sessions (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  admin_id     BIGINT UNSIGNED NOT NULL,
  token_hash   CHAR(64)        NOT NULL COMMENT 'SHA-256 hex of session token',
  ip           VARBINARY(16)   NULL     COMMENT 'IPv4/IPv6 packed',
  user_agent   VARCHAR(255)    NULL,
  created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  expires_at   DATETIME(6)     NOT NULL,
  revoked_at   DATETIME(6)     NULL,
  last_active_at DATETIME(6)   NULL     COMMENT 'Round 18: last activity, throttled ~1/min',
  PRIMARY KEY (id),
  UNIQUE KEY uq_admin_sessions_token (token_hash),
  KEY ix_admin_sessions_admin (admin_id, revoked_at),
  KEY ix_admin_sessions_expires (expires_at),
  CONSTRAINT fk_admin_sessions_admin FOREIGN KEY (admin_id) REFERENCES admins (id) ON DELETE CASCADE,
  CONSTRAINT ck_admin_sessions_expiry CHECK (expires_at > created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE login_attempts (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username    VARCHAR(64)     NOT NULL,
  ip          VARBINARY(16)   NOT NULL,
  success     TINYINT(1)      NOT NULL DEFAULT 0,
  reason      VARCHAR(40)     NULL COMMENT 'bad_password, bad_totp, locked, ok',
  created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_login_attempts_user_time (username, created_at),
  KEY ix_login_attempts_ip_time (ip, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE api_keys (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  key_id          VARCHAR(40)     NOT NULL COMMENT 'public key id, sent as X-API-Key',
  name            VARCHAR(100)    NOT NULL,
  secret_enc      VARBINARY(512)  NOT NULL COMMENT 'HMAC secret, AES-256-GCM envelope',
  scopes_json     JSON            NOT NULL,
  ip_allowlist    JSON            NOT NULL,
  is_active       TINYINT(1)      NOT NULL DEFAULT 1,
  last_used_at    DATETIME(6)     NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  revoked_at      DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_api_keys_key_id (key_id),
  KEY ix_api_keys_active (is_active),
  CONSTRAINT fk_api_keys_created_by FOREIGN KEY (created_by) REFERENCES admins (id) ON DELETE SET NULL,
  CONSTRAINT ck_api_keys_scopes CHECK (JSON_VALID(scopes_json)),
  CONSTRAINT ck_api_keys_ips CHECK (JSON_VALID(ip_allowlist))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE api_requests (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  api_key_id       BIGINT UNSIGNED NULL,
  request_id       CHAR(26)        NOT NULL,
  method           VARCHAR(10)     NOT NULL,
  path             VARCHAR(255)    NOT NULL,
  status_code      SMALLINT        NOT NULL,
  idempotency_key  VARCHAR(128)    NULL,
  request_hash     CHAR(64)        NULL,
  response_body   MEDIUMTEXT       NULL COMMENT 'stored for idempotent replay, secrets masked',
  ip               VARBINARY(16)   NULL,
  duration_ms      INT UNSIGNED    NULL,
  created_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_api_requests_request_id (request_id),
  KEY ix_api_requests_key_idem (api_key_id, idempotency_key),
  KEY ix_api_requests_created (created_at),
  CONSTRAINT fk_api_requests_key FOREIGN KEY (api_key_id) REFERENCES api_keys (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Append-only audit trail. The application DB user is granted INSERT/SELECT only
-- on this table (see database/README.md). No UPDATE/DELETE from app code.
CREATE TABLE audit_logs (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_type    ENUM('admin','api','system') NOT NULL,
  actor_id      BIGINT UNSIGNED NULL,
  action        VARCHAR(80)     NOT NULL,
  object_type   VARCHAR(60)     NOT NULL,
  object_id     VARCHAR(64)     NOT NULL,
  before_json   JSON            NULL,
  after_json    JSON            NULL,
  ip            VARBINARY(16)   NULL,
  request_id    CHAR(26)        NULL,
  created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_audit_created (created_at),
  KEY ix_audit_actor (actor_type, actor_id, created_at),
  KEY ix_audit_object (object_type, object_id),
  KEY ix_audit_action (action, created_at),
  CONSTRAINT ck_audit_before CHECK (before_json IS NULL OR JSON_VALID(before_json)),
  CONSTRAINT ck_audit_after CHECK (after_json IS NULL OR JSON_VALID(after_json))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. Customers, groups, profiles, services
-- -----------------------------------------------------------------------------

CREATE TABLE customer_groups (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name               VARCHAR(100)    NOT NULL,
  traffic_basis      ENUM('download','upload','both') NOT NULL DEFAULT 'both',
  default_policy_id  BIGINT UNSIGNED NULL COMMENT 'FK added after network_policies',
  created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at         DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customer_groups_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Common customer record. customer_type says which profile table applies.
-- 'unknown' = not yet classified at sync time (no profile row yet).
CREATE TABLE customers (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid              BINARY(16)      NOT NULL,
  whmcs_client_id   INT UNSIGNED    NOT NULL,
  customer_type     ENUM('individual','legal_entity','unknown') NOT NULL DEFAULT 'unknown',
  customer_group_id BIGINT UNSIGNED NULL,
  traffic_basis      ENUM('download','upload','both','inherit_group') NOT NULL DEFAULT 'both',
  display_name      VARCHAR(190)    NOT NULL COMMENT 'person full name or organisation name; masked in logs',
  email             VARCHAR(190)    NULL     COMMENT 'sensitive: masked in logs/URLs',
  phone_enc         VARBINARY(256)  NULL     COMMENT 'landline, optional; AES-256-GCM envelope',
  mobile_enc        VARBINARY(256)  NULL     COMMENT 'sensitive; AES-256-GCM envelope; masked',
  mobile_hash       CHAR(64)        NULL     COMMENT 'HMAC-SHA256 blind index of normalised mobile, for exact search without decrypting',
  country_code      CHAR(2)         NULL     COMMENT 'ISO 3166-1 alpha-2',
  province          VARCHAR(100)    NULL,
  city              VARCHAR(100)    NULL,
  address           VARCHAR(500)    NULL,
  postal_code       VARCHAR(20)     NULL,
  language          VARCHAR(10)     NULL     COMMENT 'fa, en or WHMCS language code',
  whmcs_status      VARCHAR(20)     NULL     COMMENT 'tblclients.status as last synced',
  synced_at         DATETIME(6)     NULL,
  created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at        DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customers_uuid (uuid),
  UNIQUE KEY uq_customers_whmcs (whmcs_client_id),
  KEY ix_customers_group (customer_group_id),
  KEY ix_customers_type (customer_type),
  KEY ix_customers_email (email),
  KEY ix_customers_display_name (display_name),
  KEY ix_customers_mobile_hash (mobile_hash),
  CONSTRAINT fk_customers_group FOREIGN KEY (customer_group_id) REFERENCES customer_groups (id) ON DELETE SET NULL,
  CONSTRAINT ck_customers_country CHECK (country_code IS NULL OR country_code REGEXP '^[A-Z]{2}$'),
  CONSTRAINT ck_customers_email CHECK (email IS NULL OR email LIKE '%_@_%.__%')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Individual (natural person) details. One row per customer of type individual.
CREATE TABLE customer_individual_profiles (
  customer_id        BIGINT UNSIGNED NOT NULL,
  first_name         VARCHAR(100)    NOT NULL,
  last_name          VARCHAR(100)    NOT NULL,
  national_id_enc    VARBINARY(256)  NULL COMMENT 'کد ملی, only when present in WHMCS; encrypted; never logged or returned by default',
  national_id_hash   CHAR(64)        NULL COMMENT 'HMAC-SHA256 of normalised national id, for lookup without decrypting',
  birth_date         DATE            NULL COMMENT 'optional; sensitive',
  created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (customer_id),
  UNIQUE KEY uq_individual_national_hash (national_id_hash),
  CONSTRAINT fk_individual_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Legal entity (company / organisation) details. One row per customer of type legal_entity.
CREATE TABLE customer_legal_profiles (
  customer_id            BIGINT UNSIGNED NOT NULL,
  organisation_name      VARCHAR(190)    NOT NULL,
  representative_name    VARCHAR(190)    NULL COMMENT 'legal representative or technical contact',
  representative_mobile_enc VARBINARY(256) NULL COMMENT 'sensitive; encrypted',
  representative_mobile_hash CHAR(64) NULL COMMENT 'HMAC-SHA256 blind index for exact search',
  org_email              VARCHAR(190)    NULL COMMENT 'organisation email (may differ from customers.email)',
  org_phone_enc          VARBINARY(256)  NULL COMMENT 'organisation phone; encrypted',
  national_id_enc        VARBINARY(256)  NULL COMMENT 'شناسه ملی; encrypted; only when present in WHMCS',
  national_id_hash       CHAR(64)        NULL COMMENT 'HMAC-SHA256 for lookup',
  economic_code_enc      VARBINARY(256)  NULL COMMENT 'کد اقتصادی; encrypted; only when present',
  economic_code_hash     CHAR(64)        NULL COMMENT 'HMAC-SHA256 for lookup',
  company_register_no_enc VARBINARY(256) NULL COMMENT 'شماره ثبت; encrypted; only when present',
  tax_id_enc             VARBINARY(256)  NULL COMMENT 'VAT / tax id; encrypted; only when present',
  tax_id_hash            CHAR(64)        NULL COMMENT 'HMAC-SHA256 for lookup',
  business_type          VARCHAR(100)    NULL COMMENT 'optional industry',
  website_domain         VARCHAR(190)    NULL COMMENT 'optional',
  created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (customer_id),
  UNIQUE KEY uq_legal_national_hash (national_id_hash),
  UNIQUE KEY uq_legal_economic_hash (economic_code_hash),
  UNIQUE KEY uq_legal_tax_hash (tax_id_hash),
  KEY ix_legal_rep_mobile_hash (representative_mobile_hash),
  CONSTRAINT fk_legal_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Mapping of WHMCS sources to AutoDS fields. Documents where each value came from.
-- Rows are informational + drive sync; WHMCS data itself is never written by AutoDS.
CREATE TABLE customer_whmcs_mapping (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id       BIGINT UNSIGNED NOT NULL,
  autods_field      VARCHAR(60)     NOT NULL COMMENT 'e.g. organisation_name, national_id',
  whmcs_source      VARCHAR(120)    NOT NULL COMMENT 'e.g. tblclients.companyname, customfield:Company National ID',
  whmcs_source_kind ENUM('core_column','custom_field','not_available') NOT NULL,
  is_mapped         TINYINT(1)      NOT NULL DEFAULT 1,
  updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mapping_field (customer_id, autods_field),
  CONSTRAINT fk_mapping_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE service_profiles (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name                  VARCHAR(100)    NOT NULL,
  default_quota_bytes   BIGINT UNSIGNED NOT NULL,
  default_action        ENUM('none','throttle','block_internet','shutdown_interface') NOT NULL DEFAULT 'none',
  created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at            DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_profiles_name (name),
  CONSTRAINT ck_service_profiles_quota CHECK (default_quota_bytes > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE nfsen_sources (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid                BINARY(16)      NOT NULL,
  name                VARCHAR(64)     NOT NULL,
  collector_host      VARCHAR(255)    NOT NULL,
  collector_port      SMALLINT UNSIGNED NOT NULL DEFAULT 2055,
  flow_version        ENUM('v9','ipfix','v5') NOT NULL,
  v5_enabled          TINYINT(1)      NOT NULL DEFAULT 0 COMMENT 'v5 is optional, off by default',
  data_root           VARCHAR(255)    NOT NULL COMMENT 'absolute path to nfcapd data (read-only)',
  rotation_seconds    SMALLINT UNSIGNED NOT NULL DEFAULT 300,
  sampling_rate       INT UNSIGNED    NOT NULL DEFAULT 1,
  is_active           TINYINT(1)      NOT NULL DEFAULT 1,
  last_pull_at        DATETIME(6)     NULL COMMENT 'round 3: written by the real NfSen puller; NULL until one exists',
  created_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at          DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_nfsen_sources_uuid (uuid),
  UNIQUE KEY uq_nfsen_sources_name (name),
  CONSTRAINT ck_nfsen_port CHECK (collector_port BETWEEN 1 AND 65535),
  CONSTRAINT ck_nfsen_rotation CHECK (rotation_seconds BETWEEN 60 AND 3600),
  CONSTRAINT ck_nfsen_sampling CHECK (sampling_rate >= 1),
  CONSTRAINT ck_nfsen_v5_flag CHECK (v5_enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE devices (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid            BINARY(16)      NOT NULL,
  name            VARCHAR(100)    NOT NULL,
  mgmt_ip         VARBINARY(16)   NOT NULL,
  mgmt_port       SMALLINT UNSIGNED NOT NULL DEFAULT 22,
  device_type     VARCHAR(40)     NOT NULL DEFAULT 'cisco_ios',
  role            VARCHAR(40)     NOT NULL DEFAULT 'router',
  nfsen_source_id BIGINT UNSIGNED NULL COMMENT 'round 3: the NfSen server this device reads from (NULL = unassigned)',
  ios_version     VARCHAR(40)     NULL COMMENT 'NULL until Q-02 answered',
  is_active       TINYINT(1)      NOT NULL DEFAULT 1,
  created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at      DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_devices_uuid (uuid),
  UNIQUE KEY uq_devices_name (name),
  KEY ix_devices_nfsen (nfsen_source_id),
  CONSTRAINT fk_devices_nfsen FOREIGN KEY (nfsen_source_id) REFERENCES nfsen_sources (id) ON DELETE SET NULL,
  CONSTRAINT ck_devices_port CHECK (mgmt_port BETWEEN 1 AND 65535),
  CONSTRAINT ck_devices_type CHECK (device_type IN ('cisco_ios')),
  CONSTRAINT ck_devices_role CHECK (role IN ('router', 'switch', 'firewall', 'ilo', 'monitor'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE device_credentials (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  device_id          BIGINT UNSIGNED NOT NULL,
  username           VARCHAR(64)     NOT NULL,
  password_enc       VARBINARY(512)  NULL,
  private_key_enc    VARBINARY(4096) NULL,
  enc_key_version    TINYINT UNSIGNED NOT NULL DEFAULT 1,
  created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  rotated_at         DATETIME(6)     NULL,
  revoked_at         DATETIME(6)     NULL,
  PRIMARY KEY (id),
  KEY ix_device_credentials_device (device_id, revoked_at),
  CONSTRAINT fk_device_credentials_device FOREIGN KEY (device_id) REFERENCES devices (id) ON DELETE RESTRICT,
  CONSTRAINT ck_device_credentials_secret CHECK (password_enc IS NOT NULL OR private_key_enc IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE services (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid                 BINARY(16)      NOT NULL,
  public_id            VARCHAR(24)     NOT NULL COMMENT 'ADS-SRV-YYYY-NNNNNN',
  whmcs_service_id     INT UNSIGNED    NOT NULL,
  customer_id          BIGINT UNSIGNED NOT NULL,
  customer_group_id    BIGINT UNSIGNED NULL,
  service_profile_id   BIGINT UNSIGNED NULL,
  nfsen_source_id      BIGINT UNSIGNED NOT NULL,
  package              VARCHAR(120)    NOT NULL,
  status               ENUM('pending','active','suspended','inactive','seized','expired','terminated','action_failed') NOT NULL DEFAULT 'pending',
  seized_reason        VARCHAR(500)    NULL COMMENT 'mandatory when status is seized; shown to the WHMCS admin only, never to the customer',
  restriction_state    ENUM('none','throttled','blocked','shutdown') NOT NULL DEFAULT 'none',
  quota_direction      ENUM('in','out','total','inherit_customer','inherit_group') NULL DEFAULT NULL,
  monthly_quota_bytes  BIGINT UNSIGNED NOT NULL,
  billing_cycle        VARCHAR(20)     NOT NULL,
  period_start         DATETIME(6)     NOT NULL,
  period_end           DATETIME(6)     NOT NULL,
  next_due_date        DATE            NULL,
  terminated_at        DATETIME(6)     NULL,
  provisioned_at       DATETIME(6)     NULL COMMENT 'core spec 2026-12-01: when the service was provisioned on its router (NULL = never)',
  created_at           DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at           DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  archived_at          DATETIME(6)     NULL COMMENT 'set on terminate; row is never hard-deleted',
  PRIMARY KEY (id),
  UNIQUE KEY uq_services_uuid (uuid),
  UNIQUE KEY uq_services_public_id (public_id),
  UNIQUE KEY uq_services_whmcs (whmcs_service_id),
  KEY ix_services_customer (customer_id),
  KEY ix_services_status (status, archived_at),
  KEY ix_services_nfsen (nfsen_source_id),
  KEY ix_services_due (next_due_date),
  KEY ix_services_group (customer_group_id),
  KEY ix_services_profile (service_profile_id),
  CONSTRAINT fk_services_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_services_group FOREIGN KEY (customer_group_id) REFERENCES customer_groups (id) ON DELETE SET NULL,
  CONSTRAINT fk_services_profile FOREIGN KEY (service_profile_id) REFERENCES service_profiles (id) ON DELETE SET NULL,
  CONSTRAINT fk_services_nfsen FOREIGN KEY (nfsen_source_id) REFERENCES nfsen_sources (id) ON DELETE RESTRICT,
  CONSTRAINT ck_services_quota CHECK (monthly_quota_bytes > 0),
  CONSTRAINT ck_services_period CHECK (period_end > period_start),
  CONSTRAINT ck_services_terminated CHECK (status <> 'terminated' OR terminated_at IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Public ID history. Exactly one active row per service (active_key = service_id when active).
CREATE TABLE service_identifiers (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id   BIGINT UNSIGNED NOT NULL,
  public_id    VARCHAR(24)     NOT NULL,
  is_active    TINYINT(1)      NOT NULL DEFAULT 1,
  active_key   BIGINT UNSIGNED AS (CASE WHEN is_active = 1 THEN service_id ELSE NULL END) STORED,
  issued_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  closed_at    DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_identifiers_public (public_id),
  UNIQUE KEY uq_service_identifiers_one_active (active_key),
  KEY ix_service_identifiers_service (service_id),
  CONSTRAINT fk_service_identifiers_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE service_status_history (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id    BIGINT UNSIGNED NOT NULL,
  from_status   VARCHAR(20)     NULL,
  to_status     VARCHAR(20)     NOT NULL,
  reason        VARCHAR(200)    NULL,
  actor_type    ENUM('admin','api','system') NOT NULL,
  actor_id      BIGINT UNSIGNED NULL,
  created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_status_history_service (service_id, created_at),
  CONSTRAINT fk_status_history_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE server_hardware (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id      BIGINT UNSIGNED NOT NULL,
  model           VARCHAR(60)     NULL,
  cpu             VARCHAR(120)    NULL,
  ram_gb          SMALLINT UNSIGNED NULL,
  disk_summary    VARCHAR(200)    NULL,
  ilo_ip          VARBINARY(16)   NULL COMMENT 'access-controlled (services.sensitive.read)',
  serial          VARCHAR(60)     NULL,
  created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_server_hardware_service (service_id),
  CONSTRAINT fk_server_hardware_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE network_interfaces (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id   BIGINT UNSIGNED NOT NULL,
  device_id    BIGINT UNSIGNED NULL,
  ifname       VARCHAR(64)     NOT NULL,
  ifindex      INT UNSIGNED    NULL,
  vlan_id      SMALLINT UNSIGNED NULL,
  created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_network_interfaces_device_if (device_id, ifname),
  KEY ix_network_interfaces_service (service_id),
  KEY ix_network_interfaces_ifindex (device_id, ifindex),
  CONSTRAINT fk_network_interfaces_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE,
  CONSTRAINT fk_network_interfaces_device FOREIGN KEY (device_id) REFERENCES devices (id) ON DELETE RESTRICT,
  CONSTRAINT ck_network_interfaces_vlan CHECK (vlan_id IS NULL OR vlan_id BETWEEN 1 AND 4094),
  CONSTRAINT ck_network_interfaces_ifindex CHECK (ifindex IS NULL OR ifindex >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ip_ranges (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id   BIGINT UNSIGNED NOT NULL,
  cidr         VARCHAR(43)     NOT NULL COMMENT 'validated IPv4/IPv6 CIDR in application',
  family       TINYINT UNSIGNED NOT NULL,
  created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ip_ranges_service_cidr (service_id, cidr),
  KEY ix_ip_ranges_cidr (cidr),
  CONSTRAINT fk_ip_ranges_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE,
  CONSTRAINT ck_ip_ranges_family CHECK (family IN (4,6))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 3. Network policy and command templates
-- -----------------------------------------------------------------------------

CREATE TABLE command_templates (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid            BINARY(16)      NOT NULL,
  name            VARCHAR(64)     NOT NULL,
  device_type     VARCHAR(40)     NOT NULL DEFAULT 'cisco_ios',
  device_model    VARCHAR(100)    NOT NULL DEFAULT '',
  action          VARCHAR(40)     NOT NULL DEFAULT '',
  release_template_id BIGINT UNSIGNED NULL COMMENT 'paired release: the template whose shell undoes this template (core spec 2026-12-01)',
  purpose         VARCHAR(200)    NOT NULL,
  is_active       TINYINT(1)      NOT NULL DEFAULT 1,
  created_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at      DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at      DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_command_templates_uuid (uuid),
  UNIQUE KEY uq_command_templates_name (name),
  CONSTRAINT fk_command_templates_release FOREIGN KEY (release_template_id) REFERENCES command_templates (id) ON DELETE SET NULL,
  CONSTRAINT ck_command_templates_type CHECK (device_type IN ('cisco_ios'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE command_template_versions (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  template_id           BIGINT UNSIGNED NOT NULL,
  version               INT UNSIGNED    NOT NULL,
  body                  TEXT            NOT NULL,
  body_sha256           CHAR(64)        NOT NULL,
  variables_json        JSON            NOT NULL,
  rollback_template_id  BIGINT UNSIGNED NULL,
  rollback_version      INT UNSIGNED    NULL,
  status                ENUM('draft','sandbox_passed','approved','retired') NOT NULL DEFAULT 'draft',
  created_by            BIGINT UNSIGNED NULL,
  approved_by           BIGINT UNSIGNED NULL,
  approved_at           DATETIME(6)     NULL,
  sandbox_execution_id  BIGINT UNSIGNED NULL COMMENT 'FK added after command_executions',
  created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_ctv_template_version (template_id, version),
  KEY ix_ctv_status (status),
  KEY ix_ctv_rollback (rollback_template_id, rollback_version),
  CONSTRAINT fk_ctv_template FOREIGN KEY (template_id) REFERENCES command_templates (id) ON DELETE RESTRICT,
  CONSTRAINT fk_ctv_rollback FOREIGN KEY (rollback_template_id) REFERENCES command_templates (id) ON DELETE SET NULL,
  CONSTRAINT fk_ctv_created_by FOREIGN KEY (created_by) REFERENCES admins (id) ON DELETE RESTRICT,
  CONSTRAINT fk_ctv_approved_by FOREIGN KEY (approved_by) REFERENCES admins (id) ON DELETE RESTRICT,
  CONSTRAINT ck_ctv_version CHECK (version >= 1),
  CONSTRAINT ck_ctv_vars CHECK (JSON_VALID(variables_json)),
  CONSTRAINT ck_ctv_approval CHECK (status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE command_executions (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid                  BINARY(16)      NOT NULL,
  template_version_id   BIGINT UNSIGNED NULL COMMENT 'NULL for core-spec shells, which are not template versions (provision/quota/release)',
  device_id             BIGINT UNSIGNED NOT NULL,
  service_id            BIGINT UNSIGNED NULL,
  mode                  ENUM('dry_run','sandbox','execute') NOT NULL,
  status                ENUM('pending','running','succeeded','failed','rolled_back','no_change','needs_review') NOT NULL DEFAULT 'pending',
  variables_json        JSON            NOT NULL,
  rendered_text         MEDIUMTEXT      NOT NULL,
  pre_snapshot          MEDIUMTEXT      NULL,
  post_snapshot         MEDIUMTEXT      NULL,
  device_output         MEDIUMTEXT      NULL COMMENT 'truncated to 64 KB, secrets masked',
  error                 TEXT            NULL,
  idempotency_key       VARCHAR(128)    NOT NULL,
  requested_by          BIGINT UNSIGNED NULL,
  approved_by           BIGINT UNSIGNED NULL,
  approval_id           BIGINT UNSIGNED NULL COMMENT 'FK added after approvals',
  sent_to_device        TINYINT(1)      NOT NULL DEFAULT 0,
  created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  started_at            DATETIME(6)     NULL,
  finished_at           DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_command_executions_uuid (uuid),
  UNIQUE KEY uq_command_executions_idem (idempotency_key),
  KEY ix_command_executions_status (status, created_at),
  KEY ix_command_executions_device (device_id, created_at),
  KEY ix_command_executions_service (service_id, created_at),
  CONSTRAINT fk_cex_version FOREIGN KEY (template_version_id) REFERENCES command_template_versions (id) ON DELETE RESTRICT,
  CONSTRAINT fk_cex_device FOREIGN KEY (device_id) REFERENCES devices (id) ON DELETE RESTRICT,
  CONSTRAINT fk_cex_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL,
  CONSTRAINT fk_cex_requested_by FOREIGN KEY (requested_by) REFERENCES admins (id) ON DELETE SET NULL,
  CONSTRAINT fk_cex_approved_by FOREIGN KEY (approved_by) REFERENCES admins (id) ON DELETE RESTRICT,
  CONSTRAINT ck_cex_vars CHECK (JSON_VALID(variables_json)),
  CONSTRAINT ck_cex_dry_run_no_send CHECK (mode <> 'dry_run' OR sent_to_device = 0),
  CONSTRAINT ck_cex_execute_needs_approval CHECK (mode <> 'execute' OR approved_by IS NOT NULL OR template_version_id IS NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE command_template_versions
  ADD CONSTRAINT fk_ctv_sandbox FOREIGN KEY (sandbox_execution_id) REFERENCES command_executions (id) ON DELETE SET NULL;

CREATE TABLE command_execution_logs (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  execution_id  BIGINT UNSIGNED NOT NULL,
  step          VARCHAR(40)     NOT NULL COMMENT 'connect, precheck, send, verify, rollback, disconnect',
  level         ENUM('info','warn','error') NOT NULL DEFAULT 'info',
  output        MEDIUMTEXT      NULL,
  error         TEXT            NULL,
  created_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_cel_execution (execution_id, id),
  CONSTRAINT fk_cel_execution FOREIGN KEY (execution_id) REFERENCES command_executions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE approvals (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid                  BINARY(16)      NOT NULL,
  template_version_id   BIGINT UNSIGNED NOT NULL,
  variables_sha256      CHAR(64)        NOT NULL COMMENT 'changing variables invalidates the approval',
  device_id             BIGINT UNSIGNED NULL,
  requested_by          BIGINT UNSIGNED NOT NULL,
  approved_by           BIGINT UNSIGNED NULL,
  state                 ENUM('requested','approved','rejected','expired','used') NOT NULL DEFAULT 'requested',
  expires_at            DATETIME(6)     NULL,
  created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  decided_at            DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_approvals_uuid (uuid),
  KEY ix_approvals_state (state, expires_at),
  KEY ix_approvals_version (template_version_id),
  CONSTRAINT fk_approvals_version FOREIGN KEY (template_version_id) REFERENCES command_template_versions (id) ON DELETE RESTRICT,
  CONSTRAINT fk_approvals_device FOREIGN KEY (device_id) REFERENCES devices (id) ON DELETE SET NULL,
  CONSTRAINT fk_approvals_requested_by FOREIGN KEY (requested_by) REFERENCES admins (id) ON DELETE RESTRICT,
  CONSTRAINT fk_approvals_approved_by FOREIGN KEY (approved_by) REFERENCES admins (id) ON DELETE RESTRICT,
  CONSTRAINT ck_approvals_not_self CHECK (approved_by IS NULL OR approved_by <> requested_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE command_executions
  ADD CONSTRAINT fk_cex_approval FOREIGN KEY (approval_id) REFERENCES approvals (id) ON DELETE SET NULL;

CREATE TABLE network_policies (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name                  VARCHAR(100)    NOT NULL,
  action                ENUM('throttle','block_internet','shutdown_interface','custom') NOT NULL,
  template_version_id   BIGINT UNSIGNED NULL COMMENT 'must be approved before use (app rule)',
  release_template_version_id BIGINT UNSIGNED NULL COMMENT 'paired release: the template version whose shell undoes this policy (core spec 2026-12-01)',
  quota_percent_trigger TINYINT UNSIGNED NOT NULL DEFAULT 100,
  is_active             TINYINT(1)      NOT NULL DEFAULT 1,
  created_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at            DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at            DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_network_policies_name (name),
  KEY ix_network_policies_version (template_version_id),
  CONSTRAINT fk_network_policies_version FOREIGN KEY (template_version_id) REFERENCES command_template_versions (id) ON DELETE RESTRICT,
  CONSTRAINT fk_network_policies_release FOREIGN KEY (release_template_version_id) REFERENCES command_template_versions (id) ON DELETE SET NULL,
  CONSTRAINT ck_network_policies_trigger CHECK (quota_percent_trigger BETWEEN 1 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE policy_assignments (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  policy_id    BIGINT UNSIGNED NOT NULL,
  scope        ENUM('user','customer_group','service_profile','global') NOT NULL,
  scope_id     BIGINT UNSIGNED NULL COMMENT 'NULL only when scope = global',
  priority     TINYINT UNSIGNED NOT NULL COMMENT 'lower number wins',
  created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_policy_assignments_scope (policy_id, scope, scope_id),
  KEY ix_policy_assignments_lookup (scope, scope_id, priority),
  CONSTRAINT fk_policy_assignments_policy FOREIGN KEY (policy_id) REFERENCES network_policies (id) ON DELETE CASCADE,
  CONSTRAINT ck_policy_assignments_global CHECK ((scope = 'global' AND scope_id IS NULL) OR (scope <> 'global' AND scope_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE customer_groups
  ADD CONSTRAINT fk_customer_groups_policy FOREIGN KEY (default_policy_id) REFERENCES network_policies (id) ON DELETE SET NULL;

-- -----------------------------------------------------------------------------
-- 4. Traffic: raw, aggregates, periods, alerts, actions, jobs, health
-- -----------------------------------------------------------------------------

-- Raw 5-minute buckets. Partitioned monthly; NO foreign keys (InnoDB limitation).
-- PK includes bucket_start because partitioning column must be part of every unique key.
CREATE TABLE traffic_raw_usage (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id         BIGINT UNSIGNED NOT NULL,
  nfsen_source_id    BIGINT UNSIGNED NOT NULL,
  bucket_start       DATETIME(0)     NOT NULL COMMENT 'UTC, 5-minute aligned',
  bytes_in           BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_out          BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_total        BIGINT UNSIGNED AS (bytes_in + bytes_out) STORED,
  is_incomplete      TINYINT(1)      NOT NULL DEFAULT 0,
  collected_at       DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id, bucket_start),
  UNIQUE KEY uq_traffic_raw_bucket (service_id, nfsen_source_id, bucket_start),
  KEY ix_traffic_raw_service_time (service_id, bucket_start),
  KEY ix_traffic_raw_incomplete (is_incomplete, bucket_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
PARTITION BY RANGE (TO_DAYS(bucket_start)) (
  PARTITION p2026_10 VALUES LESS THAN (TO_DAYS('2026-11-01')),
  PARTITION p2026_11 VALUES LESS THAN (TO_DAYS('2026-12-01')),
  PARTITION p2026_12 VALUES LESS THAN (TO_DAYS('2027-01-01')),
  PARTITION p_future VALUES LESS THAN MAXVALUE
);

CREATE TABLE traffic_hourly_usage (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id    BIGINT UNSIGNED NOT NULL,
  period_start  DATETIME(0)     NOT NULL,
  bytes_in      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_out     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_total   BIGINT UNSIGNED AS (bytes_in + bytes_out) STORED,
  is_incomplete TINYINT(1)      NOT NULL DEFAULT 0,
  updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_traffic_hourly (service_id, period_start),
  KEY ix_traffic_hourly_time (period_start),
  CONSTRAINT fk_traffic_hourly_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE traffic_daily_usage (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id    BIGINT UNSIGNED NOT NULL,
  period_start  DATE            NOT NULL,
  bytes_in      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_out     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_total   BIGINT UNSIGNED AS (bytes_in + bytes_out) STORED,
  is_incomplete TINYINT(1)      NOT NULL DEFAULT 0,
  updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_traffic_daily (service_id, period_start),
  KEY ix_traffic_daily_time (period_start),
  CONSTRAINT fk_traffic_daily_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE traffic_monthly_usage (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id    BIGINT UNSIGNED NOT NULL,
  period_start  DATETIME(0)     NOT NULL COMMENT 'billing period start (service period, not calendar month)',
  bytes_in      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_out     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  bytes_total   BIGINT UNSIGNED AS (bytes_in + bytes_out) STORED,
  is_incomplete TINYINT(1)      NOT NULL DEFAULT 0,
  updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_traffic_monthly (service_id, period_start),
  CONSTRAINT fk_traffic_monthly_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per service per billing period: quota and running totals used for alerts and reports.
CREATE TABLE traffic_period_usage (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id     BIGINT UNSIGNED NOT NULL,
  period_start   DATETIME(0)     NOT NULL,
  period_end     DATETIME(0)     NOT NULL,
  quota_bytes    BIGINT UNSIGNED NOT NULL,
  used_bytes     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  adjust_bytes   BIGINT          NOT NULL DEFAULT 0 COMMENT 'sum of traffic_adjustments (signed)',
  is_incomplete  TINYINT(1)      NOT NULL DEFAULT 0,
  closed_at      DATETIME(6)     NULL,
  reset_reason   VARCHAR(40)     NULL COMMENT 'billing_cycle, manual, renewal',
  created_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at     DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_traffic_period (service_id, period_start),
  KEY ix_traffic_period_open (closed_at, period_end),
  CONSTRAINT fk_traffic_period_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT,
  CONSTRAINT ck_traffic_period_order CHECK (period_end > period_start),
  CONSTRAINT ck_traffic_period_quota CHECK (quota_bytes > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Manual corrections. Raw data is never edited; corrections are separate rows.
CREATE TABLE traffic_adjustments (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id         BIGINT UNSIGNED NOT NULL,
  period_start       DATETIME(0)     NOT NULL,
  delta_bytes        BIGINT          NOT NULL,
  reason             VARCHAR(500)    NOT NULL,
  created_by         BIGINT UNSIGNED NOT NULL,
  created_at         DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_traffic_adjust_period (service_id, period_start),
  CONSTRAINT fk_traffic_adjust_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT,
  CONSTRAINT fk_traffic_adjust_admin FOREIGN KEY (created_by) REFERENCES admins (id) ON DELETE RESTRICT,
  CONSTRAINT ck_traffic_adjust_reason CHECK (CHAR_LENGTH(reason) >= 10),
  CONSTRAINT ck_traffic_adjust_delta CHECK (delta_bytes <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE traffic_alerts (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id            BIGINT UNSIGNED NOT NULL,
  period_start          DATETIME(0)     NOT NULL,
  threshold_percent     TINYINT UNSIGNED NOT NULL,
  triggered_at          DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  acknowledged_by       BIGINT UNSIGNED NULL,
  acknowledged_at       DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_traffic_alert_once (service_id, period_start, threshold_percent),
  KEY ix_traffic_alert_time (triggered_at),
  CONSTRAINT fk_traffic_alert_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT,
  CONSTRAINT fk_traffic_alert_ack FOREIGN KEY (acknowledged_by) REFERENCES admins (id) ON DELETE SET NULL,
  CONSTRAINT ck_traffic_alert_threshold CHECK (threshold_percent IN (50,80,90,95,100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE traffic_actions (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_id             BIGINT UNSIGNED NOT NULL,
  action                 ENUM('throttle','block_internet','shutdown_interface','custom') NOT NULL,
  status                 ENUM('pending','running','succeeded','failed','rolled_back','needs_review') NOT NULL DEFAULT 'pending',
  command_execution_id   BIGINT UNSIGNED NULL,
  release_template_version_id BIGINT UNSIGNED NULL COMMENT 'core spec 2026-12-01: the release shell resolved when this limiting action fired',
  requested_by           BIGINT UNSIGNED NULL,
  created_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at             DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_traffic_actions_service (service_id, status),
  CONSTRAINT fk_traffic_actions_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE RESTRICT,
  CONSTRAINT fk_traffic_actions_exec FOREIGN KEY (command_execution_id) REFERENCES command_executions (id) ON DELETE SET NULL,
  CONSTRAINT fk_traffic_actions_release FOREIGN KEY (release_template_version_id) REFERENCES command_template_versions (id) ON DELETE SET NULL,
  CONSTRAINT fk_traffic_actions_admin FOREIGN KEY (requested_by) REFERENCES admins (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE traffic_sync_jobs (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  job_type          VARCHAR(40)     NOT NULL,
  service_id        BIGINT UNSIGNED NULL,
  status            ENUM('queued','running','done','failed') NOT NULL DEFAULT 'queued',
  attempts          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_error        VARCHAR(500)    NULL,
  next_attempt_at   DATETIME(6)     NULL,
  created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_traffic_sync_status (status, next_attempt_at),
  KEY ix_traffic_sync_service (service_id),
  CONSTRAINT fk_traffic_sync_service FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE collector_health_checks (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  nfsen_source_id   BIGINT UNSIGNED NOT NULL,
  checked_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  status            ENUM('ok','degraded','down') NOT NULL,
  last_file_age_s   INT UNSIGNED    NULL,
  gap_start         DATETIME(0)     NULL,
  gap_end           DATETIME(0)     NULL,
  PRIMARY KEY (id),
  KEY ix_collector_health_source (nfsen_source_id, checked_at),
  CONSTRAINT fk_collector_health_source FOREIGN KEY (nfsen_source_id) REFERENCES nfsen_sources (id) ON DELETE RESTRICT,
  CONSTRAINT ck_collector_gap CHECK (gap_start IS NULL OR gap_end IS NULL OR gap_end >= gap_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 5. Reliability: outbox, system log, settings, notifications
-- -----------------------------------------------------------------------------

CREATE TABLE outbox_events (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  aggregate_type    VARCHAR(40)     NOT NULL,
  aggregate_id      VARCHAR(64)     NOT NULL,
  event_type        VARCHAR(60)     NOT NULL,
  payload           JSON            NOT NULL,
  idempotency_key   VARCHAR(128)    NOT NULL,
  status            ENUM('pending','running','sent','failed','dead') NOT NULL DEFAULT 'pending',
  attempts          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  lease_until       DATETIME(6)     NULL COMMENT 'recovery: running rows past lease return to pending',
  last_error        VARCHAR(500)    NULL,
  created_at        DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  sent_at           DATETIME(6)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_outbox_idem (idempotency_key),
  KEY ix_outbox_dispatch (status, next_attempt_at),
  KEY ix_outbox_aggregate (aggregate_type, aggregate_id),
  CONSTRAINT ck_outbox_payload CHECK (JSON_VALID(payload))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE system_logs (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  level       ENUM('info','warn','error') NOT NULL,
  component   VARCHAR(40)     NOT NULL COMMENT 'api, worker, beat, collector, executor, whmcs_sync',
  message     VARCHAR(500)    NOT NULL,
  context     JSON            NULL,
  created_at  DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_system_logs_time (created_at),
  KEY ix_system_logs_level (level, component, created_at),
  CONSTRAINT ck_system_logs_ctx CHECK (context IS NULL OR JSON_VALID(context))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE settings (
  setting_key   VARCHAR(100)    NOT NULL,
  value_json    JSON            NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (setting_key),
  CONSTRAINT fk_settings_admin FOREIGN KEY (updated_by) REFERENCES admins (id) ON DELETE SET NULL,
  CONSTRAINT ck_settings_json CHECK (JSON_VALID(value_json))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE notifications (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type         VARCHAR(40)     NOT NULL COMMENT 'quota, failure, collector_down, approval_request',
  severity     ENUM('info','warning','critical') NOT NULL,
  title_en     VARCHAR(200)    NOT NULL,
  title_fa     VARCHAR(200)    NULL,
  object_type  VARCHAR(60)     NULL,
  object_id    VARCHAR(64)     NULL,
  status       ENUM('new','acknowledged','resolved') NOT NULL DEFAULT 'new',
  created_at   DATETIME(6)     NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_notifications_status (status, created_at),
  KEY ix_notifications_object (object_type, object_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- Note: admins are deactivated (is_active / deleted_at), never hard-deleted.
-- Approver/creator FKs use RESTRICT because CHECK constraints reference them
-- (MariaDB rejects CHECK on columns with referential actions SET NULL).
-- End of schema
-- -----------------------------------------------------------------------------

-- 2026-11-29: brute-force protection + password reset (migration 0005).
CREATE TABLE `security_settings` (`id` smallint NOT NULL PRIMARY KEY, `max_failures` smallint NOT NULL, `lock_minutes` smallint NOT NULL, `updated_at` datetime(6) NOT NULL, `updated_by_id` bigint NULL);
CREATE TABLE `ip_bans` (`id` bigint AUTO_INCREMENT NOT NULL PRIMARY KEY, `ip` varchar(45) NOT NULL UNIQUE, `banned_until` datetime(6) NOT NULL, `reason` varchar(40) NOT NULL, `identifier` varchar(64) NULL, `created_at` datetime(6) NOT NULL, `created_by_id` bigint NULL);
CREATE TABLE `password_reset_tokens` (`id` bigint AUTO_INCREMENT NOT NULL PRIMARY KEY, `token_hash` varchar(64) NOT NULL UNIQUE, `expires_at` datetime(6) NOT NULL, `used_at` datetime(6) NULL, `created_at` datetime(6) NOT NULL, `admin_id` bigint unsigned NOT NULL);
CREATE INDEX `ix_ip_bans_until` ON `ip_bans` (`banned_until`);
ALTER TABLE `password_reset_tokens` ADD CONSTRAINT `password_reset_tokens_admin_id_99387cb6_fk_admins_id` FOREIGN KEY (`admin_id`) REFERENCES `admins` (`id`);
CREATE INDEX `ix_pwreset_hash` ON `password_reset_tokens` (`token_hash`);

-- 2026-11-29: NfSen/Cisco round — email + site settings, service groups,
-- policy steps, router profiles (migration 0006).
CREATE TABLE `email_settings` (`id` smallint NOT NULL PRIMARY KEY, `smtp_host` varchar(255) NOT NULL DEFAULT '', `smtp_port` smallint NOT NULL DEFAULT 587, `smtp_username` varchar(255) NOT NULL DEFAULT '', `smtp_password_enc` varbinary(512) NULL, `from_address` varchar(190) NOT NULL DEFAULT '', `from_name` varchar(120) NOT NULL DEFAULT '', `use_tls` tinyint(1) NOT NULL DEFAULT 1, `use_ssl` tinyint(1) NOT NULL DEFAULT 0, `timeout_seconds` smallint NOT NULL DEFAULT 30, `updated_at` datetime(6) NOT NULL, `updated_by_id` bigint NULL,
  CONSTRAINT ck_email_port CHECK (smtp_port BETWEEN 1 AND 65535),
  CONSTRAINT ck_email_timeout CHECK (timeout_seconds BETWEEN 1 AND 300));
CREATE TABLE `site_settings` (`id` smallint NOT NULL PRIMARY KEY, `panel_domain` varchar(255) NOT NULL DEFAULT '', `animation_scope` varchar(10) NOT NULL DEFAULT 'global', `animation_parts_global` longtext NULL, `updated_at` datetime(6) NOT NULL, `updated_by_id` bigint NULL);
CREATE TABLE `service_groups` (`id` bigint AUTO_INCREMENT NOT NULL PRIMARY KEY, `name` varchar(100) NOT NULL UNIQUE, `description` varchar(500) NOT NULL DEFAULT '', `traffic_basis` varchar(8) NOT NULL DEFAULT 'both', `default_policy_id` bigint unsigned NULL, `is_active` tinyint(1) NOT NULL DEFAULT 1, `created_at` datetime(6) NOT NULL, `updated_at` datetime(6) NOT NULL, `deleted_at` datetime(6) NULL,
  CONSTRAINT fk_service_groups_policy FOREIGN KEY (`default_policy_id`) REFERENCES `network_policies` (`id`) ON DELETE SET NULL);
CREATE TABLE `service_group_members` (`id` bigint AUTO_INCREMENT NOT NULL PRIMARY KEY, `group_id` bigint NOT NULL, `service_id` bigint unsigned NOT NULL, `created_at` datetime(6) NOT NULL,
  CONSTRAINT uq_svcgroup_member UNIQUE (`group_id`, `service_id`),
  CONSTRAINT fk_svcgroup_member_group FOREIGN KEY (`group_id`) REFERENCES `service_groups` (`id`) ON DELETE CASCADE,
  CONSTRAINT fk_svcgroup_member_service FOREIGN KEY (`service_id`) REFERENCES `services` (`id`) ON DELETE CASCADE);
CREATE TABLE `policy_steps` (`id` bigint AUTO_INCREMENT NOT NULL PRIMARY KEY, `policy_id` bigint unsigned NOT NULL, `step_order` smallint NOT NULL DEFAULT 1, `kind` enum('suspend','notify','shell','throttle') NOT NULL, `channel` varchar(20) NULL, `template_version_id` bigint unsigned NULL, `params` JSON NULL, `is_active` tinyint(1) NOT NULL DEFAULT 1, `created_at` datetime(6) NOT NULL, `updated_at` datetime(6) NOT NULL,
  CONSTRAINT ck_policystep_order CHECK (step_order >= 1),
  CONSTRAINT ck_policystep_channel CHECK (channel IS NULL OR channel IN ('email','sms','telegram','webhook')),
  CONSTRAINT fk_policy_steps_policy FOREIGN KEY (`policy_id`) REFERENCES `network_policies` (`id`) ON DELETE CASCADE,
  CONSTRAINT fk_policy_steps_version FOREIGN KEY (`template_version_id`) REFERENCES `command_template_versions` (`id`) ON DELETE SET NULL);
CREATE TABLE `router_profiles` (`id` bigint AUTO_INCREMENT NOT NULL PRIMARY KEY, `device_id` bigint unsigned NOT NULL UNIQUE, `model` varchar(100) NOT NULL DEFAULT '', `netflow_version` enum('v5','v9','ipfix') NOT NULL DEFAULT 'v9', `export_destination` varchar(255) NOT NULL DEFAULT '', `sampling_rate` int NOT NULL DEFAULT 1, `ssh_username_ref` varchar(120) NOT NULL DEFAULT '', `ssh_key_ref` varchar(120) NOT NULL DEFAULT '', `notes` varchar(500) NOT NULL DEFAULT '', `created_at` datetime(6) NOT NULL, `updated_at` datetime(6) NOT NULL,
  CONSTRAINT ck_router_sampling CHECK (sampling_rate >= 1),
  CONSTRAINT fk_router_profiles_device FOREIGN KEY (`device_id`) REFERENCES `devices` (`id`) ON DELETE CASCADE);
CREATE INDEX `ix_svcgroups_active` ON `service_groups` (`is_active`, `deleted_at`);
CREATE INDEX `ix_svcgroup_member_svc` ON `service_group_members` (`service_id`);
CREATE INDEX `ix_policystep_order` ON `policy_steps` (`policy_id`, `step_order`);
