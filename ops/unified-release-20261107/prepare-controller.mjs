/** Generate review33 tools from reviewed review32 sources with exact anchored edits. */
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
const [repo,out]=process.argv.slice(2);if(!repo||!out)throw Error('CONTROLLER_ARGUMENTS');
const get=n=>readFileSync(join(repo,'ops/creation-review32-release-20261106',n),'utf8').replaceAll('\r\n','\n');
const change=(text,old,next,count=1)=>{if(text.split(old).length!==count+1)throw Error('CONTROLLER_ANCHOR:'+old.slice(0,75));return text.replaceAll(old,next);};
const save=(n,s)=>writeFileSync(join(out,n),s,{flag:'wx'});mkdirSync(out,{recursive:true});
let s=get('switch.py');
s=change(s,"FOLDER = 'creation-review32-switch-20261106-v1'","FOLDER = 'creation-review33-switch-20261107-v1'");
s=change(s,"PREVIOUS = 'creation-review31-switch-20261104-v1'","PREVIOUS = 'creation-review32-switch-20261106-v1'");
s=s.replace(/^PREVIOUS_COMPLETE = .+$/m,'PREVIOUS_COMPLETE = None  # Exact previous controller complete_record, supplied by the sealed exporter.');
s=change(s,'DATABASE = None','DATABASE = None\nSCHEMA = None');
s=change(s,'webChanged=False','webChanged=True',2);
s=change(s,'schemaChanges=0, retentionTakeover=True','schemaChanges=9, retentionTakeover=True');
s=change(s,'self.intent = None','self.intent = None\n                self.schema_committed = False');
s=change(s,'D.OLD_AGENT_IMAGE == D.AGENT_IMAGE','D.OLD_AGENT_IMAGE != D.AGENT_IMAGE');
s=change(s,"schemaHead=self.runtimes['before']['manifest']['schema']","schemaHead=self.runtimes[self.selected()]['manifest']['schema']");
s=change(s,'        def idle_counts(self):',`        def expected_review(self):
            return {**self.intent['review'], 'schemaHead': self.runtimes[self.selected()]['manifest']['schema']}

        def idle_counts(self):`);
s=change(s,"self.live_review() == self.intent['review']","self.live_review() == self.expected_review()",2);
s=change(s,'        def erasure_catalog(self):',`        def erasure_catalog(self):
            if self.selected() == 'after': return SCHEMA.live(self)`);
s=change(s,'        def account_deletion_health(self):',`        def unified_route_health(self):
            for path in ('/api/messages/summary', '/api/admin/ai-experience-policy',
                         '/api/ai/wearable/capability', '/api/ai/vehicle-product/capability'):
                status, raw = self.https('GET', path, limit=4096)
                require(status == 401, 'UNIFIED_AUTHENTICATED_ROUTE_NOT_READY')
            return True

        def account_deletion_health(self):`);
s=change(s,'                self.account_deletion_health()','                self.account_deletion_health()\n                self.unified_route_health()');
s=change(s,"creationReview32Live=(key == 'after'), displayErasureCompatibilityLive=(key == 'after')","creationReview32Live=True, creationReview33Live=(key == 'after'), displayErasureCompatibilityLive=True, unifiedSchemaLive=(key == 'after')");
s=change(s,"retentionOwner='creation-review32' if key == 'after' else 'creation-review31'","retentionOwner='creation-review33' if key == 'after' else 'creation-review32'");
s=change(s,'schemaChanges=0, automaticDatabaseRestore=False','schemaChanges=9 if key == \'after\' else 0, automaticDatabaseRestore=False');
s=change(s,'        def restore_old(self):\n            self.guard(\'start\')','        def restore_old(self):\n            require(not self.schema_committed, \'UNIFIED_LEGACY_RESTART_AFTER_MIGRATION_REFUSED\')\n            self.guard(\'start\')');
s=change(s,'DATABASE.backup(self)  # Encrypted backup and isolated restore rehearsal; no schema or data change.','SCHEMA.backup(self)  # Encrypted backup, isolated restore, then exact migration rehearsal.');
s=change(s,'                self.stopped()\n                self.select()',`                self.stopped()
                phase = 'migrate-closed-database'
                print(json.dumps(dict(status='mainline-switch-progress', phase=phase)), flush=True)
                SCHEMA.install(self)
                self.select()`);
s=change(s,"status='creation-review32-service-live'","status='creation-review33-service-live'");
s=change(s,'agentChanged=False, recommendationVersion','agentChanged=True, recommendationVersion');
s=change(s,'accountErasureLegacySchemaVerified=True','accountErasureDisplaySchemaVerified=True, messageCenter=True, experiencePolicy=True, experienceRuntime=True, policyActivated=False');
s=change(s,"retentionTimer=RETENTION.NAME+'.timer', schemaChanges=0","retentionTimer=RETENTION.NAME+'.timer', schemaChanges=9");
s=change(s,"status='creation-review32-retention-complete'","status='creation-review33-retention-complete'");
s=change(s,"                    if stop_claimed: self.restore_old()",`                    if self.schema_committed:
                        self.safe_stop()
                        return dict(status='unified-recovery-required', admissionOpen=False, failure=failure,
                            schemaCommittedOrUncertain=True, automaticDatabaseRestore=False, mobileBuilds=0)
                    if stop_claimed: self.restore_old()`);
s=change(s,'No schema/config change is performed; expired-record cleanup is not undone by service rollback.','The exact original ledger was confirmed before allowing a legacy restart.');
s=change(s,'Only the six-file API overlay changes; live schema remains 0138.','Review33 adds the explicit 0148 ledger, message/policy schemas, management web and display engine.');
s=change(s,"FOLDER = 'creation-review33-switch-20261107-v1'","FOLDER = 'creation-review33-switch-20261107-v2'");
s=change(s,'SCHEMA = None','SCHEMA = None\nRETRY = None');
s=change(s,'forwardStarts=1, recoveryStarts=1, windowSeconds=3600, automaticDatabaseRestore=False)','forwardStarts=1, recoveryStarts=1, windowSeconds=3600, automaticDatabaseRestore=False)\n    RETENTION.RECOVERY_VERIFY = lambda host: RETRY.verify(host,plan)');
s=change(s,"                'MAINLINE_PARENT_SWITCH_CHANGED')","                'MAINLINE_PARENT_SWITCH_CHANGED')\n            require(RETRY.verify(self,plan) is True, 'UNIFIED_PREVIOUS_ATTEMPT_NOT_RECOVERED')");
save('switch.py',s);
let retention=get('retention.py');
retention=retention.replaceAll('creation-review32','creation-review33').replaceAll('creation-review-32','creation-review-33');
retention=retention.replaceAll('creation-review31','creation-review32').replaceAll('creation-review-31','creation-review-32');
retention=change(retention,'EARLIER = ()  # First review32 attempt: existing units must be investigated, never overwritten.',"EARLIER = ('creation-review33-switch-20261107-v1',)\nRECOVERY_VERIFY = None  # Bound read-only recovery audit from the sealed host factory.");
retention=change(retention,"                and not (folder/'complete.json').exists() and not (folder/'complete.json').is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')",`                and not (folder/'complete.json').exists() and not (folder/'complete.json').is_symlink(), 'MAINLINE_AI_RETENTION_ALREADY_INSTALLED')
        require(callable(RECOVERY_VERIFY) and RECOVERY_VERIFY(host) is True, 'UNIFIED_RETENTION_RECOVERY_UNCONFIRMED')
        require(host.systemctl('show',NAME+'.service','--property=ActiveState','--value').strip() in (b'inactive',b'failed'),
            'UNIFIED_RETENTION_JOB_STILL_RUNNING')`);
save('retention.py',retention);
save('database.py',change(get('database.py'),'crowdfundingInstallRehearsed=upgrade','unifiedSchemaInstallRehearsed=upgrade'));
save('core-derive.py',get('derive-runtime.py'));
// A local rehearsal baseline only; no server receipt or success evidence is synthesized here.
for(const n of ['native.py','identity.py','nginx-real-ip.py','viewing-history-install.sql','viewing-history-catalog.sql','viewing-history-catalog.json','crowdfunding-install.sql','crowdfunding-catalog.sql','crowdfunding-catalog.json','mobile-auth-catalog.sql','mobile-auth-catalog.json'])save(n,get(n));
save('entry-review32.py',get('run-template.py'));
save('previous-switch.py',get('switch.py'));
save('previous-derive.py',get('derive-runtime.py'));
console.log('unified controller source prepared');
