"""Original PostgreSQL stores and task queues. Run only inside the isolated acceptance runner."""
import asyncio
import os
import json
from uuid import uuid4
from hashlib import sha256
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.exc import DBAPIError
from app.agents.context import AgentContext
from app.workflows.engine import WorkflowEngine
from app.schemas.tasks import TaskResponse, TaskStatus, TaskTraceEvent
from app.tasks.postgres_store import PostgresTaskStore
from app.tasks.submissions import TaskSubmission, TaskSubmissionKey
from app.tasks.store import TaskNotFoundError, fail_interrupted
from app.memory.creative_profiles import PostgresCreativeProfileStore, CreativeProfileRecord
from app.models.invocations import PostgresModelJournal, ModelClaim, ModelAllowanceError, InvocationIdentity
from app.models.types import ModelResponse, ModelCapability

async def check():
    db = create_async_engine(os.environ["DATABASE_URL"])
    sessions = async_sessionmaker(db, expire_on_commit=False)
    store = PostgresTaskStore(sessions)
    memory = PostgresCreativeProfileStore(sessions, migrated=True)
    result = {}
    try:
        projects = [uuid4(), uuid4()]; users = [uuid4(), uuid4()]
        schema = os.environ["AI_OPERATIONS_SCHEMA_SHA256"]
        async with db.connect() as c:
            assert (await c.scalar(text("select current_user=session_user and session_user='ido_python_agent' and ido_agent_python.ready('fixture-ark',:s)"), {"s":schema})) is True
            assert not await c.scalar(text("select has_any_column_privilege(current_user,'public.profiles','SELECT,UPDATE') or has_schema_privilege(current_user,'public','CREATE') or has_schema_privilege(current_user,'ai_operations','USAGE') or has_any_column_privilege(current_user,'public.agent_model_allowances','UPDATE')"))
        result["ordinary_login_and_accounting_denials"] = True
        ids = [uuid4(),uuid4()]
        for i in range(2):
            ctx=AgentContext(task_id=ids[i],project_id=projects[i],user_id=users[i],category="creative",input={"test":"isolated"})
            task=TaskResponse(task_id=ids[i],workflow=WorkflowEngine.workflow_name,status=TaskStatus.QUEUED,context=ctx)
            key=TaskSubmission(user_id=users[i],project_id=projects[i],operation="production.create",idempotency_key="synthetic-request-a",request_sha256="a"*64)
            retry_id=uuid4()
            second=task.model_copy(update={"task_id":retry_id,"context":ctx.model_copy(update={"task_id":retry_id})})
            left,right=await asyncio.gather(store.create(task,key),store.create(second,key))
            assert left.task_id==right.task_id
            ids[i]=left.task_id
            assert (await store.find_submission(TaskSubmissionKey.model_validate(key.model_dump(exclude={"request_sha256"})))).task.task_id==ids[i]
            try:
                await store.find_submission(TaskSubmissionKey(user_id=users[1-i],project_id=projects[i],operation=key.operation,idempotency_key=key.idempotency_key))
            except TaskNotFoundError: pass
            else: raise RuntimeError("Foreign task accepted")
            assert await memory.get(users[i]) is None
            await memory.save(CreativeProfileRecord(user_id=users[i],creation_count=i+1))
            assert (await memory.get(users[i])).creation_count==i+1
        assert set(await store.queued_ids(WorkflowEngine.workflow_name,8))==set(ids)
        result["two_real_tasks_concurrent_replay_foreign_lookup_and_profiles"]=True
        tasks=[await store.get(id) for id in ids]
        for task in tasks:
            await store.save(task.model_copy(update={"status":TaskStatus.RUNNING}),TaskTraceEvent(event_type="started",status="running"))
        journal=PostgresModelJournal(sessions,"fixture-ark",operations_checksum=schema,isolated=True)
        def identity(i):
            return InvocationIdentity(task_id=ids[i],user_id=users[i],project_id=projects[i],asset_kind="design",generation_variant="initial",asset_index="0",capability="image")
        async def denied(coro):
            try: await coro
            except (ModelAllowanceError,DBAPIError):return
            raise AssertionError("Invalid claim accepted")
        await denied(journal.claim(identity(0).model_copy(update={"user_id":users[1]}),"f"*64,"e"*64))
        claim=await journal.claim(identity(0),"f"*64,"e"*64)
        assert isinstance(claim,ModelClaim)
        await denied(journal.claim(identity(0),"f"*64,"e"*64))
        synthetic=ModelResponse(provider="synthetic-local-only",model="receipt-only",capability=ModelCapability.IMAGE,output="synthetic")
        await journal.complete(claim,synthetic)
        assert await journal.claim(identity(0),"f"*64,"e"*64)==synthetic
        await denied(journal.claim(identity(1),"f"*64,"e"*64))
        result["real_reservation_foreign_rejected_uncertain_no_retry_saved_receipt_replay_and_budget_exhaustion"]=True
        saved=await store.get(ids[0])
        await store.save(saved.model_copy(update={"status":TaskStatus.COMPLETED}),TaskTraceEvent(event_type="done",status="completed"))
        assert (await store.get(ids[1])).status is TaskStatus.RUNNING
        assert (await store.get(ids[0])).status is TaskStatus.COMPLETED
        assert await store.queued_ids(WorkflowEngine.workflow_name,8)==[]
        snapshot,events=await store.observe(ids[0]);assert snapshot.status is TaskStatus.COMPLETED and len(events)==3
        result["one_completed_and_one_interrupted_task_prepared_for_actual_process_restart"]=True
        print(json.dumps(result))
    finally: await db.dispose()

async def boot():
    import httpx
    from pathlib import Path
    contract=json.loads(Path("/startup.json").read_text())
    contract.update(TASK_SERVICE_TOKEN="b"*64,DIRECT_ARK_API_KEY="c"*32,DIRECT_ARK_ALLOWANCE_ID="fixture-ark",
                    AI_OPERATIONS_ENABLED="true",AI_OPERATIONS_SCHEMA_SHA256=os.environ["AI_OPERATIONS_SCHEMA_SHA256"],
                    AI_ISOLATED_DATABASE_ROLE="ido_python_agent")
    os.environ.update(contract)
    from app.runtime import create_runtime_app
    application=create_runtime_app()
    async with application.router.lifespan_context(application):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=application),base_url="http://local") as client:
            readiness=await client.get("/api/v1/health/ready")
            assert readiness.status_code==200 and readiness.json()["status"]=="ok"
            missing=await client.get("/api/v1/production/submissions/synthetic-request-a",
                    params={"user_id":uuid4(),"project_id":uuid4()},headers={"Authorization":"Bearer "+"b"*64})
            assert missing.status_code==404
    print(json.dumps({"original_factory_and_durable_workers_started":True,"actual_postgres_ready":True,"foreign_lookup_404":True}))

if __name__=="__main__":
    asyncio.run(boot() if os.environ.get("PYTHON_TEST_ACTION")=="boot" else check())
