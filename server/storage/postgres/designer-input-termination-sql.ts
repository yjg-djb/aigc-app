/** Only undispatched designer input failures may release a reservation. The
 * existing no-dispatch proof and atomic cancellation settlement remain intact. */
export const designerInputTerminationSql = `
alter table ai_agent_app_terminations drop constraint ai_agent_app_terminations_reason_check;
alter table ai_agent_app_terminations add constraint ai_agent_app_terminations_reason_check
 check(reason in ('user_cancelled','dispatch_expired','input_unavailable'));
alter table ai_agent_app_terminations add column worker_id text;
alter table ai_agent_app_terminations add column failure_code text;
alter table ai_agent_app_terminations add constraint designer_input_failure_binding check(
 (reason='input_unavailable' and worker_id is not null and failure_code is not null and failure_code='AI_DESIGNER_REFERENCE_UNAVAILABLE')
 or (reason<>'input_unavailable' and worker_id is null and failure_code is null)
);
do $extension$ declare body text; anchor text; extra text;
begin
 select pg_get_functiondef('guard_agent_app_termination()'::regprocedure) into body;
 anchor:=' -- Receipt facts are chosen by the server, never by caller-supplied price or timestamps.';
 if position(anchor in body)=0 then raise exception 'DESIGNER_INPUT_TERMINATION_BASELINE_INVALID'; end if;
 extra:=$guard$
 if NEW.reason='input_unavailable' and (route.agent<>'creative' or NEW.idempotency_key<>job.id
  or job.status<>'processing' or job.attempt_count<>1 or job.lease_owner is distinct from NEW.worker_id
  or job.lease_until is null or job.lease_until<=clock_timestamp() or route.claim_worker is distinct from NEW.worker_id
  or not exists(select 1 from ai_designer_generations g where g.id=job.id and g.user_id=job.user_id and g.session_id=job.project_id))
 then raise exception 'AI_DESIGNER_INPUT_TERMINATION_AUTHORITY_INVALID'; end if;
$guard$;
 execute replace(body,anchor,extra||anchor);
end $extension$;
`;
