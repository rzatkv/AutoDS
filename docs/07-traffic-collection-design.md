# 07 - Traffic Collection Design (complete design)

Status: COMPLETE as design. NfSen and nfdump are NOT installed on this host (verified: `nfdump`, `nfcapd` not in PATH; no NfSen directories). Versions and collector placement are open (Q-03, Q-05). Nothing here runs on live systems.

## 1. Decisions (owner)
- NetFlow v9 and IPFIX are the primary supported formats.
- NetFlow v5 is an optional format, enabled per NfSen source, off by default.
- Database for traffic: MariaDB 10.5.29 (existing, owner decision).

## 2. Collector architecture
```
Cisco router/switch --NetFlow v9/IPFIX (UDP)--> nfcapd (collector host)
                                              -> /data/nfsen/profiles-data/live/<source>/YYYY/MM/DD/nfcapd.YYYYMMDDHHMM
AutoDS collector worker (Celery) --read-only--> nfdump -r <file> -a -o csv  (constrained wrapper)
                                              -> traffic_raw_usage (MariaDB)
```
- The collector host is a separate machine or a separate container. Decided by Q-05. The design works either way: AutoDS only needs read access to the nfcapd files (or an API from the collector host). AutoDS never listens on UDP 2055 itself.
- nfcapd rotation: every 5 minutes (`-t 300`). Files are the raw source for re-scan and recovery.
- NfSen: used only for profile/source management. AutoDS reads nfcapd files directly; it does not depend on NfSen web UI.

## 3. NfSen source record (AutoDS side)
Table `nfsen_sources` (see 03):
- `name`, `collector_host`, `collector_port` (2055 default), `flow_version` (`v9|ipfix|v5`), `is_v5_enabled` (bool, default false), `profile_path`, `data_root`, `rotation_seconds` (300), `timezone` (must be UTC on collector; checked at health check), `is_active`.

## 4. Reading flows (constrained wrapper)
- AutoDS calls only a wrapper script `autods-nfdump` installed on the collector host. The wrapper accepts a fixed set of arguments, validated by regex; it never receives a shell string.
- Allowed flags: `-r <file>`, `-t <yyyy/mm/dd.hh:mm:ss-yyyy/mm/dd.hh:mm:ss>`, `-a`, `-A srcip,dstip`, `-o csv`, `-n <limit>`, `-f <filter>`.
- The filter `-f` is built by AutoDS from validated variables only (see §5). Each variable is checked by type first.
- The wrapper rejects any argument that is not in the allow-list, and logs the call.

## 5. Filtering by Interface / VLAN / IP range
Customer traffic is identified by a combination of:
1. Interface: `input` or `output` ifindex (SNMP ifIndex of the router interface).
2. VLAN: `vlan` field if the exporter includes it (IPFIX field 245/`vlanId`; v9 field 58/59 depending on exporter, must be confirmed per device, OPEN-TRF-1).
3. IP range: customer CIDR(s) from `ip_ranges`.

Filter construction rules (AutoDS side, deterministic):
- Inbound from customer (traffic entering router from the customer port): `in if {{ifindex}}` and `src net {{cidr}}`.
- Outbound to customer: `out if {{ifindex}}` and `dst net {{cidr}}`.
- Multiple CIDRs: OR-joined in parentheses. Max 64 CIDRs per service (validation).
- Interface vs. VLAN: when both exist, interface wins; VLAN filter is added only if the exporter provides VLAN and the two are consistent.
- Example of a generated filter for service 10421 (ifindex 12, CIDR 185.10.20.0/29):
  `(in if 12 and src net 185.10.20.0/29) or (out if 12 and dst net 185.10.20.0/29)`

## 6. Inbound/Outbound calculation
- `bytes_in` = bytes received from the customer side (flows where customer is source, entering the router).
- `bytes_out` = bytes delivered to the customer side (flows where customer is destination, leaving the router).
- `bytes_total` = `bytes_in + bytes_out`. This is the default billing metric (Q-06 unanswered; owner chooses per product). Quota uses the product's configured direction: `in`, `out`, or `total`.
- Sampling: if the exporter uses sampling, bytes are multiplied by the sampling rate recorded on the nfsen_source (`sampling_rate`, default 1). Sampling must be confirmed (OPEN-TRF-2).

## 7. Raw storage and aggregation
- Raw: one row per (service, nfsen_source, 5-min bucket). Table `traffic_raw_usage`.
- Hourly, daily, monthly: aggregated from raw by Celery Beat jobs. Table names per 03.
- Monthly period: from `period_start` to `period_end` of the service (not calendar month unless the service's period is calendar month).
- MariaDB partitioning: `traffic_raw_usage` partitioned by RANGE on `TO_DAYS(bucket_start)` monthly. Retention of raw data: default 90 days (OPEN-TRF-3); aggregates kept longer.
- Engine InnoDB, charset utf8mb4, time zone UTC stored.

## 8. Period reset
- `traffic_period_usage` holds one row per (service, period). At reset: close the old row (`used_bytes` final), open a new row with zero usage. Reset runs at `period_start`, is idempotent (unique key on service and period_start).
- Reset does NOT delete history. `ResetMonthlyQuota` from WHMCS (see 05) triggers the same job with idempotency key `reset-{service}-{period_start}`.

## 9. Usage formulas
```
used_bytes      = SUM(bytes_metric) over traffic_raw_usage for the current period
remaining_bytes = max(0, quota_bytes - used_bytes)
used_percent    = round(used_bytes / quota_bytes * 100, 2)   (quota_bytes > 0)
```
Where `bytes_metric` is `bytes_in`, `bytes_out`, or `bytes_total` per product setting.

Thresholds (alerts, one alert per threshold per period): 50 (info), 80 (warning), 90 (critical), 95 (critical + optional action), 100 (execute configured non-renewal/over-quota policy).

## 10. Gap detection
- Collector health check (every 60 s) lists the newest nfcapd file time and compares with `now`.
- Expected: one file every 300 s. A gap of >= 2 rotation intervals (600 s) for a source = `degraded`; a gap of >= 15 min = `down`.
- Each affected bucket is written with `is_incomplete = 1` and the usage is NOT counted as zero. The service's usage shows `is_incomplete: true` (API U1).
- Alerts: source `down` raises a system alert; it does not raise customer quota alerts while incomplete (prevents false 100% triggers). When data returns, the affected buckets are recomputed.

## 11. Recovery
1. After any outage (collector, AutoDS, MariaDB, Redis), the recovery job scans for buckets with `is_incomplete = 1` or missing buckets in the period range.
2. For each missing bucket, if the nfcapd file exists on the collector host, re-run the wrapper for that 5-min window and upsert the raw row (`INSERT ... ON DUPLICATE KEY UPDATE` on the unique key).
3. Re-aggregate affected hour/day/month rows.
4. Recalculate the alert status for affected services; do not send duplicate alerts (unique key on `traffic_alerts`).
5. Record the recovery run in `system_logs` with the window covered.

Re-scan is idempotent: the unique key `(service_id, nfsen_source_id, bucket_start)` makes repeat runs safe.

## 12. Manual correction (usage)
- Endpoint U5 (04). Requires scope `usage:write`, a `reason` of at least 10 characters, and the old and new values.
- Stored as an adjustment row in `traffic_adjustments` (service_id, period_start, delta_bytes, reason, created_by, created_at). Adjustments are added to `used_bytes`; original raw data is never changed.
- Audit log entry is mandatory.

## 13. Health and monitoring metrics
- `collector_last_file_age_seconds` per source.
- `wrapper_call_duration_ms`, `wrapper_errors_total`.
- `raw_rows_inserted_per_min`.
- `buckets_incomplete_total`.
Exposed to the admin dashboard (10) and to the monitoring stack (12).

## 14. Open items (blocking Phase 3)
- OPEN-TRF-1: exporter VLAN field support per device (IPFIX vs. v9).
- OPEN-TRF-2: sampling rate on each device (1 = unsampled assumed in design, must be confirmed).
- OPEN-TRF-3: raw retention period (default 90 days proposed).
- OPEN-TRF-4: collector placement (Q-05) and nfdump/NfSen versions to install (Q-03).
- OPEN-TRF-5: billing direction per product (Q-06).
