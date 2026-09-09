# Verification — 2026-09-09

Implemented and checked locally:

- Native login interaction suite: **7/7 passed**. Includes manual login,
  duplicate-request blocking, retained-session verification, diagnostics,
  rejected-session error, automatic browser opening once, cancellation retry,
  and waiting for session boot.
- The existing pinned **Keycloak 26.7.0 image** rendered the final theme via its
  actual FreeMarker engine. The test imported an empty realm and created no users.
- Real login HTML contains the username/password POST form, password visibility
  control, current-password autofill, branded heading and unambiguous unavailable
  SMS label. CSS and the exact supplied image both returned HTTP 200.
- A deliberately nonexistent account received the server's Chinese invalid-login
  message. The submitted test password did not appear in returned HTML.
- Browser DOM checks at **375, 390 and 430 px** found no horizontal overflow.
  At 375 px the card is 335 px wide, input/login controls are 52 px tall, and the
  login button is 295 px wide. The responsive viewport override was reset.
- All locally created login test containers were stopped and removed by verified
  container ID, ownership label and pinned image. The public server was unchanged.

The integration owner also checked the actual locally rendered form at 375/390/430
px with 100% and a controlled 200% CSS text enlargement: six checks passed, no
horizontal overflow, and the login button remained reachable by scrolling.
This is browser layout evidence, not a physical-device font or keyboard check.

**Not yet verified:** Android/iOS keyboard, OS font scaling and return
behavior on the physical device, and the theme installed on the public candidate
identity service. These require the runtime activation in CANDIDATE-UPDATE and
the new mobile package; this record is not Release-device acceptance.

The integration owner reran the complete mobile TypeScript check after merging
the content/share changes: passed. Mobile unit/contracts (1670 checks) and
component interactions (101 checks, including the seven login checks) passed.

Candidate update verification:

- 14 local tests passed for the pinned closure, exactly five public runtime changes,
  unchanged private provider/business files, identical realm/accounts/volumes/network
  definitions, six individually verified read-only mounts, forward/reverse public
  journal transformation, refusal of pending/foreign/missing-volume states,
  retention of the original strict template validator, unchanged private limits,
  large public PNG TAR verification and rejection, and fixed-target refusal.
- The final deployment form was exercised with the actual Keycloak 26.7.0 image:
  six read-only single-file mounts and **KC_SPI_THEME__DEFAULT=ido-consumer**.
  The realm had no loginTheme field. Actual branded login and invalid-password
  rejection passed. No real account or public candidate service was touched.
- A disposable Linux Python 3.12 container, with no network or Docker socket,
  exercised the actual public installer and all ten fd-held release files. The
  real service-user journal completed forward/reverse atomic pin transitions,
  retained UID 1000 and mode 0600, rejected a busy owner.lock, refused a starting
  state, and rejected a corrupted theme file before touching journal state.
  No transition temporary file remained. The test container was removed.
- The installer has not restarted Linux systemd or the public target. Encrypted
  credential restart, candidate health after the real restart and physical-device
  acceptance remain unverified.
