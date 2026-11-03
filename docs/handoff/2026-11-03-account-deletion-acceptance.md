# Account deletion — live acceptance (2026-11-03)

Accepted on the live candidate (review25, API 8f963158, runtime creation-review25-20261103-v1) with a test account
registered in iOS build 28:

- Request from the App (account page, read-and-understood check, second confirmation) within 10 minutes of sign-in.
- Test due date advanced with review21 05; executor ran on its 5-minute pass.
- Result: request completed; profile status deleted, name 已注销用户, avatar/email/bio cleared, login link cleared;
  addresses, favorites, follows, notifications, viewing history 0; works withdrawn; private results revoked;
  events deletion.scheduled → deletion.executing → deletion.completed.
- Login account: log `account_deletion_completed` request 43f5a403-b98f-41de-ba3d-4de471c2927b identity=removed;
  verified-phone accounts in the consumer realm went from 2 to 1.

Releases on the way: review21 executor, review22 legacy phone binding, review23 internal identity admin URL,
review24 deletion_request_available, review25 auth_time as recent sign-in. Remaining: user agreement and APP privacy
policy text for deletion rules (user approval of wording first).
