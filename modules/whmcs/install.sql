-- AutoDS WHMCS module tables — from the module's ensureTable() definitions.
-- Run against the WHMCS database (whmcs_db), e.g. phpMyAdmin -> SQL tab.
-- Safe to re-run: every statement is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS `mod_autods_outbox` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `action` VARCHAR(40) NOT NULL,
  `serviceid` INT UNSIGNED NOT NULL,
  `idempotency_key` VARCHAR(64) NOT NULL,
  `payload_json` TEXT NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
  `attempts` INT UNSIGNED NOT NULL DEFAULT 0,
  `next_attempt_at` DATETIME NULL DEFAULT NULL,
  `sent_at` DATETIME NULL DEFAULT NULL,
  `last_error` VARCHAR(500) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_outbox_idempotency_key` (`idempotency_key`),
  KEY `idx_outbox_status_next` (`status`, `next_attempt_at`),
  KEY `idx_outbox_serviceid` (`serviceid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_webhook_deliveries` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `direction` VARCHAR(10) NOT NULL,
  `event` VARCHAR(60) NOT NULL,
  `target` VARCHAR(255) NOT NULL DEFAULT '',
  `status` VARCHAR(20) NOT NULL,
  `attempts` INT UNSIGNED NOT NULL DEFAULT 1,
  `detail` TEXT NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_wd_direction_created` (`direction`, `created_at`),
  KEY `idx_wd_event` (`event`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_webhook_nonces` (
  `nonce` VARCHAR(64) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`nonce`),
  KEY `idx_nonce_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_webhook_processed` (
  `idempotency_key` VARCHAR(128) NOT NULL,
  `body_hash` VARCHAR(64) NOT NULL,
  `response_json` TEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`idempotency_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_service_records` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `whmcs_service_id` INT UNSIGNED NOT NULL,
  `whmcs_client_id` INT UNSIGNED NOT NULL,
  `autods_service_id` VARCHAR(32) NOT NULL,
  `package` VARCHAR(120) NOT NULL DEFAULT '',
  `status` VARCHAR(20) NOT NULL DEFAULT 'activating',
  `seized_reason` VARCHAR(500) NULL DEFAULT NULL,
  `interface_name` VARCHAR(120) NOT NULL DEFAULT '',
  `router_device` VARCHAR(120) NOT NULL DEFAULT '',
  `shaped_bandwidth_mbps` DECIMAL(12,2) NULL DEFAULT NULL,
  `shape_type` VARCHAR(10) NULL DEFAULT NULL,
  `ip_range` VARCHAR(80) NOT NULL DEFAULT '',
  `interface_type` VARCHAR(20) NOT NULL DEFAULT '',
  `service_group_id` INT UNSIGNED NULL DEFAULT NULL,
  `service_group_name` VARCHAR(120) NULL DEFAULT NULL,
  `last_usage_gb` DECIMAL(12,2) NULL DEFAULT NULL,
  `last_usage_at` DATETIME NULL DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sr_whmcs_service` (`whmcs_service_id`),
  UNIQUE KEY `uq_sr_autods_service` (`autods_service_id`),
  KEY `idx_sr_client` (`whmcs_client_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_logs` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `category` VARCHAR(20) NOT NULL,
  `whmcs_service_id` INT UNSIGNED NULL DEFAULT NULL,
  `whmcs_client_id` INT UNSIGNED NULL DEFAULT NULL,
  `message` VARCHAR(500) NOT NULL,
  `detail_json` TEXT NULL DEFAULT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_logs_category` (`category`),
  KEY `idx_logs_service` (`whmcs_service_id`),
  KEY `idx_logs_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_settings` (
  `setting_key` VARCHAR(60) NOT NULL,
  `setting_value` TEXT NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_packages` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(120) NOT NULL,
  `traffic_gb` DECIMAL(12,2) NOT NULL,
  `price` DECIMAL(14,2) NOT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mod_autods_traffic_records` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `whmcs_service_id` INT UNSIGNED NOT NULL,
  `whmcs_client_id` INT UNSIGNED NULL DEFAULT NULL,
  `kind` VARCHAR(20) NOT NULL,
  `amount_gb` DECIMAL(12,2) NOT NULL DEFAULT 0,
  `package_name` VARCHAR(120) NOT NULL DEFAULT '',
  `amount_charged` DECIMAL(14,2) NULL DEFAULT NULL,
  `currency` VARCHAR(10) NULL DEFAULT NULL,
  `source` VARCHAR(20) NOT NULL DEFAULT 'api',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tr_service_kind` (`whmcs_service_id`, `kind`),
  KEY `idx_tr_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
