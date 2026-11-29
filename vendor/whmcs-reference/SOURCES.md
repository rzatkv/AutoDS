# WHMCS reference sources (read-only, used for docs/05)

Retrieved 2026-11-22 for design verification only. No code from these sources is copied into AutoDS.
No WHMCS installation was changed.

| # | Source | URL | Used for | Licence |
|---|---|---|---|---|
| S1 | WHMCS official sample provisioning module (`provisioningmodule.php`) | https://github.com/WHMCS/sample-provisioning-module/blob/master/modules/servers/provisioningmodule/provisioningmodule.php | function names, signatures, return contract ("success" or error text), TestConnection array, AdminCustomButtonArray, ClientArea array, AdminServicesTabFields, ServiceSingleSignOn | WHMCS EULA (sample, copyright WHMCS Limited 2017) |
| S2 | Core module functions page | https://developers.whmcs.com/provisioning-modules/core-module-functions | 7 core functions, response handling, status changes per action | WHMCS docs |
| S3 | Module parameters page | https://developers.whmcs.com/provisioning-modules/module-parameters | `$params` keys | WHMCS docs |
| S4 | Hook index | https://developers.whmcs.com/hooks/hook-index | list of hook names by category | WHMCS docs |
| S5 | Module hooks (Module category) | https://developers.whmcs.com/hooks-reference/module | AfterModule*/PreModule* names and parameters, PreModuleRenew, failure parameter | WHMCS docs |
| S6 | Service hooks | https://developers.whmcs.com/hooks-reference/service | ServiceEdit, PreServiceEdit, ServiceDelete, ServiceRecurringCompleted, CancellationRequest | WHMCS docs |
| S7 | Invoices and quotes hooks | https://developers.whmcs.com/hooks-reference/invoices-and-quotes | InvoicePaid, InvoicePaidPreEmail, InvoiceCreated | WHMCS docs |
| S8 | Cron hooks | https://developers.whmcs.com/hooks-reference/cron | AfterCronJob, DailyCronJob, PreCronJob | WHMCS docs |
| S9 | WHMCS 8.13 billing logic | https://docs.whmcs.com/8-13/billing-and-invoicing/billing-logic/ | billing cycles are calendar periods; Next Due Date moves by one cycle from its previous value; Next Invoice Date separate | WHMCS docs |
| S10 | WHMCS class reference, Service | https://classdocs.whmcs.com/9.0/WHMCS/Service/Service.html | tblhosting field names and billingCycle value names (9.0 reference; checked against 8.13 install columns) | WHMCS docs |

Local, read-only checks on the installed WHMCS 8.13.1 (crm.mirrorservice.ir):
- `information_schema.columns` for tblhosting, tblclients, tblproducts, tblclientgroups, tblcustomfields, tblhostingconfigoptions (see docs/05 §1).
- Installed core and bundled server modules are ionCube-encoded (`//ICB0` header), so their function signatures could not be read locally. Verification therefore relies on S1–S10.
- No file in the WHMCS install was modified. No WHMCS database write was performed.

Not verified from any source:
- Whether WHMCS 8.13.1 calls `Renew` from the invoice-paid flow (behaviour not documented on the pages read).
- The exact default of AutoDS-side `ResetMonthlyQuota` scheduling (design decision, not a WHMCS fact).
