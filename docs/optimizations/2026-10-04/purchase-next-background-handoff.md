# One detached purchase update after successful unstarted recovery

## Delivery

Source commit `b3df393d9735b4cca916ba89f59cfbb481433d05` (implementation b313c6b9b; exact-line exporter correction b3df393d9).
Checkpoint `checkpoint/purchase-background-next-20261006` at `39cfb05614bb5ed10d6210af515c121f427abafe`.

Nominal-workspace delivery directory: `.tmp/purchase-next-background-20261006/v1/`.

- `purchase-next.py.gz`: 153290 bytes, SHA-256 `004b91c673943daaa7fbe6ee0ed5dbd3fe11c2344a3b1e6c40e2e3bca542d67f`.
- Expanded source: 613851 bytes, SHA-256 `a939e9a010038876dc8506fab079416614ce485fe3cd5118f91c41cf307b5bde`.
- `后台执行购买更新.txt`: verify upload, create root-only source/log, start one transient systemd job with Restart=no.
- `查看更新进度.txt`: repeatable systemctl show and tail only.

Upload the new gzip to `/home/ecs-user/`; retain `/home/ecs-user/purchase-retry.py.gz`, whose exact bytes authenticate the original 535df3f52cdf controller. The new artifact must not overwrite the old upload. It is Python server-update input, not an APP installation package or a new image build.

Unit: `ido-purchase-next-b3df393d9735.service`.
Log: `/var/tmp/ido-purchase-next-b3df393d9735/progress.log`.
An existing one-time launch directory refuses a repeated launch. Do not delete it to force a retry.

## Behavior

The original service restoration was observed in the user's terminal screenshot, with admission opened, no purchase installation, preserved backup/records/volumes and 92-second completion. The new entry re-verifies that live health and all completed recovery receipts under the original lock. It preserves 21 current attempt records byte for byte in `completed-purchase-attempts/returned-unstarted-20261006-v1`, independently of the earlier 15-record archive. Partial renames are resolved through the same pinned manifest and a read-only recovery view; unknown, missing, duplicate or changed records refuse. The original Progress remains unchanged.

Only after archive completion and lock release does the existing executor reacquire the original lock and start one new apply, with its own new stop intent after live preflight. No prior window is edited or renewed. This process runs detached from the browser terminal from the outset and retains stage logs. No automatic installation retries are configured.

If the executor returns failure, a separate lock acquisition and fresh facts can invoke the reviewed original-service return path for supported pre-install states (original backup intent without frozen/install records, or the fully bound never-started frozen worker). Any worker dispatch/journal, switch or later action blocks automatic return; incomplete unsupported states also refuse. A recovery result is never relabeled as purchase-installation success. The wrapper does not promise recovery after an OS kill/reboot or failures outside the supported states. Such cases require the retained terminal/log/state evidence. Do not run old apply/resume/return commands blindly.

## Validation and limits

64 local Linux tests passed across archive, new entry, actual fresh-lock recovery, original recovery, peer scan, executor and session suites. Cases include partial rename, byte preservation, fresh new executor preflight, no double installation, no rollback after dispatch, changed source and unhealthy service refusal. The final emitted gzip and launcher were then checked in a network-disabled Linux container; old/new controllers were staged/imported and the actual failure-recovery source loader was exercised with host actions intercepted. Truncated prior uploads refused. No real server mutation or purchasing test occurred during local validation.

No APP UI change, APP package build, new image build, merchant price edit or payment initiation occurred. Real purchasing and Alipay acceptance remain incomplete. The existing mobile build's native Alipay capability and device evidence still require separate resolution; server deployment alone cannot establish SDK availability.

## Next observation

User uploads/launches this one prepared job and returns the latest log. `background-launched` or an active unit is not completion. Confirm the executor's final service/admission/schema result, then check the current user's product pricing/eligibility and checkout flow. If the wrapper reports `purchase-next-failed-original-service-restored`, the update failed even though access recovered. If recovery is not confirmed, inspect the retained precise stage and current ownership before further mutations.
