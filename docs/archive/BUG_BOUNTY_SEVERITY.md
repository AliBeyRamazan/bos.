# Bug Bounty Severity Classification

This document defines severity levels for security findings in the Electronic Journal system.

## Severity Levels

### Critical
Criteria (one or more):
- Complete authentication bypass
- Admin-level authorization bypass
- Full read/write access to all sensitive data
- RCE or arbitrary code execution on server

Examples:
- Auth bypass
- Admin IDOR
- Full data access

### High
Criteria:
- Unauthorized access to sensitive data for many users
- Privilege escalation to elevated (non-admin) roles
- Stored XSS in authenticated or admin context
- Significant account takeover paths

Examples:
- IDOR that exposes data of other users (non-admin)
- Missing authorization on write endpoints
- Role escalation
- SQL injection
- File upload RCE

### Medium
Criteria:
- Limited data exposure (single user / low impact)
- Non-persistent XSS in authenticated areas
- Security controls partially bypassed

Examples:
- Reflected XSS with limited scope
- Weak rate limiting on sensitive endpoints
- XSS
- CSRF
- Rate limit bypass

### Low
Criteria:
- Minor security issues with no direct data impact
- Weak security headers or minor misconfigurations

Examples:
- Missing security headers with no exploit chain
- Verbose error messages
- Info leak
- Misconfiguration

### Informational
Criteria:
- Best practices or hardening suggestions
- No direct security impact

Examples:
- Missing CAPTCHA on login (if rate limiting is strong)
- Non-sensitive debug logs

## Notes
- Use CVSS as a secondary input if needed.
- If impact or exploitability is unclear, default to the higher severity and justify.
