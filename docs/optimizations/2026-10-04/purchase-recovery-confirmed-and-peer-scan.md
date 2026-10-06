# Recovery confirmed; bounded readonly peer-scan optimization

User screenshot `codex-clipboard-dfefc3cc-5a1b-4ffa-a42e-38815323b3f0.png` reports the recovery job exited successfully after 92 seconds with `purchase-update-aborted-original-service-restored`, admissionOpened=true, purchaseInstalled=false, backupPreserved=true, recordsPreserved=true, volumesRemoved=false and installationWindowRenewed=false. Source is 76fe8f35fe2ec8629b4fdf989dc6f3ae553ced53. This is evidence from the user's terminal, not a direct server observation by the agent. The one-shot task being inactive/dead is expected after success; it is not the application service status. No purchasing, device or payment acceptance is established.

Checkpoint before further work: checkpoint/purchase-return-live-confirmed-20261006 at fd1884e34. No further remote change is made by this local optimization.

## Local change

StoppedWriters.verify already encloses its readonly database scan in complete configuration/service checks and uses a per-pass guard that checks live lease, source, original stop records, clock and closed gates. Metadata checks for existing migration/readback peers and retirement now use that same per-pass guard. Previously they recursively invoked another full systemd/runtime scan. Calls outside verify retain the original full guard. No result is cached across passes or mutations, and none of the Docker configuration, storage, peer identity or ownership checks are removed.

In the identical synthetic two-maintenance-database plus Created-worker fixture, one verification pass changed:

| Measured calls | Before | After |
| --- | ---: | ---: |
| Common read | 851 | 657 |
| Common system command | 6 | 4 |
| Inspect | 21 | 21 |
| Docker | 8 | 8 |

These are instrumented fixture call counts, not production timings or proof that the entire deployment fits its window. The single-pass read reduction is about 23%. The prior failure also involved browser disconnection and a resume launched with only 176 seconds remaining; this optimization does not renew that expired window.

28 Linux tests pass across test_purchase_peer_read_boundary, test_purchase_stopped_writers, test_purchase_execution and test_purchase_session. New tests change service state, effective unit configuration, source validity, the actual session clock and the admission gate during a peer read; each must reject the observation. The initial clock test injected the wrong fixture clock, was corrected to the actual session clock, and the entire selected suite was rerun successfully.

Next deployment preparation must recognize the completed unstarted-return records, preserve the old plan/backup/ownership history, start the new attempt in a detached task from the outset, and include the reviewed pre-dispatch recovery route. Do not rerun the old apply, resume or archive-returned entry against these records. No new deployment command is delivered in this step. Purchasing and Alipay remain unverified; consumer UI and installation packages remain unchanged.
