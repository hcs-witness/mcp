# Security Policy

## Supported Versions

| Version | Supported                   |
| ------- | --------------------------- |
| 1.x     | yes, from the first release |
| < 1.0   | no                          |

No 1.x release is published yet. Once the first release is out, the 1.x
line is supported and anything older is not.

## Reporting a Vulnerability

Please report any vulnerability by email to
**contact@ia-solution.fr**. Do not open a public issue before the problem is
fixed.

- Acknowledgement within **72 hours**.
- First assessment within **7 days**; a fix or action plan is communicated
  within **30 days** depending on severity.
- Coordinated disclosure: we publish an advisory once the fix is out and
  credit the reporter if desired.

### Scope

In scope are, in particular: any leak of the API key or of an approval
link, any exposure of a human decision tool or of a proof tool, any bypass
of the allowed subject list, any undocumented local persistence of approval
data, and any weakness in the publishing chain (provenance, trusted
publishing).
The very first version of a package is created by a single `npm stage publish`,
with a granular token limited to staging, revoked as soon as the package is
created; all subsequent versions go through OIDC trusted publishing, without
a token.
