# Ordinary Futures clearing admin view

The standard-build candidate is disabled by default. It is visible at **Admin → Fee Control** only when the frontend is built with `VITE_FUTURES_V2_ORDINARY_CLEARING_ADMIN_READ_ENABLED=true`, has an explicitly configured HTTPS `VITE_AUTH_API_URL`, and has a regular signed Super Admin session. The frontend uses only GET on `/admin/futures-v2/ordinary-clearing` relative to that API base, with bearer authorization and no cookies. The gateway independently verifies the existing signed admin session and current server-side role.

The backend has its own default-off `FUTURES_V2_ORDINARY_CLEARING_ADMIN_READ_ENABLED=true` gate and must have an approved and verified clearing-ledger projection. Do not turn on either flag for an unapproved environment. A disabled route or unavailable projection is not displayed as a balance. Contract amounts, currency and last activity come from the ledger; a configured zero is distinct from an unconfigured contract.

No Treasury funding operation or lab logic is included in the standard view, even when the read flag is enabled. The existing development-only isolated panel and its separate allocation flag are unchanged.
