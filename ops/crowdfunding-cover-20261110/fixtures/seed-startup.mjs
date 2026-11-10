import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {createPostgresSafetyReviewJournal} from '/app/server/storage/postgres/agent-safety-review-repository.ts';
import {serverReviewBinding} from '/candidate-start.mjs';
const db=createPostgresDatabase({connectionString:'postgresql://postgres:'+ '1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'});
try {
 await db.query(await readFile('/fixture/mobile-auth-install.sql','utf8'));
 const {scopeHash,acceptanceId}=serverReviewBinding('LTAIsynthetic000000'), sha=s=>createHash('sha256').update(s).digest('hex');
 await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values('review',$1,$1,$2)",[scopeHash,acceptanceId]);
 await db.query('update ai_operations.settings set enabled=true');
 await db.query('insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,18)',[scopeHash]);
 const journal=createPostgresSafetyReviewJournal(db,true), input={dataId:acceptanceId,scopeHash,inputSha256:sha('local synthetic probe request'),sha256:sha('local synthetic probe bytes'),purpose:'probe',policyVersion:'ali-green-baseline-none-v1'};
 const claim=await journal.claim(input,18);await journal.complete(input,claim.token,{decision:'allow',sha256:input.sha256,reviewId:randomUUID(),policyVersion:input.policyVersion});
 await journal.assertAcceptance(acceptanceId,scopeHash);
 console.log('SYNTHETIC_STARTUP_RECORDS_READY_NO_PROVIDER_CALLS');
} finally {await db.close();}
