# End User Guide (English)

## Sign in

Enter your username or email and password. If two-factor authentication is
enabled, enter the six-digit TOTP code as well. Accounts are created by a
Super Admin; the registration page records a mock request only.

## Dashboard

Four widgets are available: usage, alerts, service status and reports.

- **Usage:** quota, used, remaining and used percent.
- **Alerts:** 50% (info), 80% (warning) and 90/95/100% (critical).
- **Service status:** public service id and active/suspended state.
- **Reports:** a short daily usage summary.

## Services and usage

The services page supports search by public id. The usage page shows daily,
weekly and monthly series. Internal network details — management IP, iLO,
interfaces and NfSen source ids — are never shown to end users.

## Reports

Usage and alert reports are available as JSON or CSV. Each report is scoped to
the single service you requested.

## Language, theme and layout

- The **FA/EN** button switches language and sets RTL or LTR accordingly.
- The **theme** button switches between light and dark and remembers your choice.
- The layout is responsive on mobile, tablet and desktop.

## Notifications

Alerts are delivered through your enabled channels (email, SMS, Telegram or
webhook). In the Docker lab nothing is delivered for real; only a mock log is
written.
