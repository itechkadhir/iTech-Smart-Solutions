# Staff access decision and recovery procedure

## R13 • Shared login retained

The owner chose to keep the existing shared staff login. The Cloudflare Worker checks the private link and staff cookie against the deployed verifier. Local access relies on the existing loopback host boundary. Neither identifies the individual staff member. Shared access cannot support individual revocation or reliable personal attribution. This remains a risk. No link or credential was rotated in this release.

## Rotation and revocation

1. The owner should keep an access roster outside the codebase. Review it quarterly, on staff departure and when duties change. Treat disclosure of the private link or staff cookie as a reason for immediate replacement. Review previously shared credentials separately with their providers.
2. For a suspected disclosure, the Cloudflare administrator should restrict staff traffic during replacement if immediate containment is needed. Preserve the customer signing route separately. Coordinate with staff regarding unsaved work.
3. Generate a new 32-byte random private value in a trusted environment. Keep the lowercase hexadecimal link key in an approved secret store. Only its SHA-256 verifier over the hexadecimal string belongs in the staff Worker access configuration. Never put the link, cookie or key into source control, screenshots or deployment logs.
4. Update the protected verifier in the active release and future build inputs together. Publish the staff Worker with existing bindings. Verify with isolated sessions that the old link and an old cookie cannot access staff data, the new link works and signing still works. Confirm the correct verifier is retained on any rollback. Do not restore a compromised key.
5. Distribute the new private link individually to the approved roster using a secure channel. Record the operator, time, Worker version and check outcome without secret values. Shared access cannot revoke a single user independently.
6. Before introducing separate responsibilities or per-person auditing, obtain approval for named accounts, server-side role checks, expiring sessions, individual revocation and a migration plan. Keep customer signing independent. Test both allowed and denied actions before retiring the shared entry path.
