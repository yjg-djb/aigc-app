# Expired Alipay main-app candidate (quarantined 2026-09-22)

The original eight native source files and historical admission tests are retained here unchanged. The single iPhone exception expired on 2026-09-19; its date, registry approval and runtime checks have not been renewed. This directory is excluded from mobile build input and EAS upload. `modules/alipay` no longer exists, and the package also explicitly excludes its module name from autolinking.

The historical test file is reference material for that expired candidate, not a current acceptance gate. Current tests verify dual-platform non-candidate configuration and rejection at/after expiry. Re-enabling native Alipay requires a separately reviewed admission and explicitly authorized new binary; moving these files back alone does not authorize it.
