"""Exercise only original Python HTTP/uninterrupted task storage in a synthetic PostgreSQL namespace."""
import asyncio, json, os, socket, sys
from pathlib import Path
from uuid import UUID
import ipaddress
import httpx
from sqlalchemy.ext.asyncio import create_async_engine,async_sessionmaker

def configure():
    from urllib.parse import urlsplit
    url=urlsplit(os.environ["DATABASE_URL"])
    assert (url.hostname,url.username,url.path)==("127.0.0.1","ido_python_agent","/agent_jobs_test")
    env=json.loads(Path("/startup.json").read_text())
    env.update(TASK_SERVICE_TOKEN="b"*64,DIRECT_ARK_API_KEY="c"*32,DIRECT_ARK_ALLOWANCE_ID="fixture-ark",
               AI_OPERATIONS_ENABLED="true",AI_OPERATIONS_SCHEMA_SHA256=os.environ["AI_OPERATIONS_SCHEMA_SHA256"],AI_ISOLATED_DATABASE_ROLE="ido_python_agent")
    os.environ.update(env)
    original=socket.socket.connect
    def loopback(self,address):
        if not isinstance(address,tuple) or not ipaddress.ip_address(address[0]).is_loopback:
            raise RuntimeError("External transport refused by the isolated fixture")
        return original(self,address)
    socket.socket.connect=loopback

async def dispatch(app,req):
    from app.schemas.tasks import TaskStatus,TaskTraceEvent
    from app.tasks.postgres_store import PostgresTaskStore
    from app.database.session import close_database
    try:
        if "complete" in req:
            from datetime import datetime, timezone
            engine=create_async_engine(os.environ["DATABASE_URL"])
            try:
                store=PostgresTaskStore(async_sessionmaker(engine,expire_on_commit=False))
                for raw,output in req["complete"].items():
                    record=await store.get(UUID(raw));assert record.status is TaskStatus.QUEUED
                    if record.workflow=="presentation" or record.context.category=="presentation_generation":
                        from app.schemas.presentation import PresentationAgentOutput
                        output["source"]=record.context.input["design_asset"]
                        output["plan"]={"product_family":"apparel","output_kinds":["scene"],"primary_kind":"scene","scene_direction":"Snow",
                          "model_display_direction":"Keep model","poster_direction":"Keep poster","fidelity_rules":["Maintain the design"]}
                        spec=record.context.input
                        proof=output["reviews"][0]
                        if spec.get("try_on"):
                            outfit=spec["try_on"]
                            output["try_on"]=outfit
                            output["source"]=outfit["garments"][0]["asset"]
                            garments=[dict(item_id=item["item_id"],slot=item["slot"],present=True,correct_slot=True,sufficiently_visible=True,design_preserved=True,fidelity_score=.96) for item in outfit["garments"]]
                            for garment in garments:
                                if garment["slot"]=="outerwear_bottom":
                                    garment["components"]=[dict(slot=slot,present=True,correct_slot=True,sufficiently_visible=True,design_preserved=True,fidelity_score=.96) for slot in ("outerwear","bottom")]
                            proof["try_on"]=dict(person_count=1,same_person=True,person_reference_sufficient=True,person_consistency_score=.96,head_fully_visible=True,feet_fully_visible=True,garments=garments)
                            output["plan"].update(output_kinds=["model_display"],primary_kind="model_display")
                        elif spec.get("wearable"):
                            wear=spec["wearable"]
                            output["wearable"]=wear
                            output["source"]={k:wear["items"][0]["image"][k] for k in ("url","mime_type")}
                            proof["wearable"]=dict(view=wear["view"],subject_evidence_sufficient=True,subject_consistent=True,anchor_evidence_sufficient=True,anchor_consistent=True,
                                items=[dict(item_id=i["item_id"],slot=i["slot"],present=True,correct_placement=True,evidence_sufficient=True,design_preserved=True,fidelity_score=.96) for i in wear["items"] if wear["view"]=="overall" or i["slot"]==wear["view"]])
                            output["plan"].update(output_kinds=["model_display"],primary_kind="model_display")
                        elif spec.get("vehicle_catalog_film"):
                            output["vehicle_catalog_film"]=spec["vehicle_catalog_film"]
                            output["source"]=spec["vehicle_catalog_film"]["image"]
                            output["vehicle_transfer"]=spec["vehicle_transfer"]
                            output["plan"].update(product_family="vehicle_wrap",subcategory="body_wrap")
                            proof["vehicle_transfer"]=dict(same_vehicle=True,vehicle_reference_sufficient=True,film_design_preserved=True,film_placement_valid=True)
                        output["layout"]={"headline":"Local scene","call_to_action":"View","aspect_ratio":"1:1","slots":[]}
                        output["decision"].update(rationale="Original synthetic scene",user_notice="Local test")
                        for asset in output["generated_assets"]:asset.update(provider="offline-test",model="offline-test")
                        output=PresentationAgentOutput.model_validate(output).model_dump(mode="json")
                    running=await store.save(record.model_copy(update={"status":TaskStatus.RUNNING}),TaskTraceEvent(event_type="work_started",status="running"))
                    await store.save(running.model_copy(update={"status":TaskStatus.COMPLETED,"updated_at":datetime.now(timezone.utc),"result":output}),
                                     TaskTraceEvent(event_type="work_completed",status="completed"))
            finally:await engine.dispose()
            return {"persisted":len(req["complete"])}
        if "interrupt" in req:
            engine=create_async_engine(os.environ["DATABASE_URL"])
            try:
                store=PostgresTaskStore(async_sessionmaker(engine,expire_on_commit=False))
                for raw in req["interrupt"]:
                    record=await store.get(UUID(raw));assert record.status is TaskStatus.QUEUED
                    await store.save(record.model_copy(update={"status":TaskStatus.RUNNING}),TaskTraceEvent(event_type="work_started",status="running"))
            finally:await engine.dispose()
            # Durable original queues reconcile interrupted external outcomes without reposting.
            async with app.router.lifespan_context(app):pass
            return {"recovered":True}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),base_url="http://local") as client:
            response=await client.request(req["method"],req["path"],headers={**req["headers"],"Authorization":"Bearer "+"b"*64},content=req.get("body") or None)
            return {"status":response.status_code,"body":response.text}
    finally:pass

async def main():
    configure()
    from app.runtime import create_runtime_app
    from app.database.session import close_database
    app=create_runtime_app()
    try:
        while (line:=await asyncio.to_thread(sys.stdin.readline)):
            message=json.loads(line)
            try:
                reply={"number":message["number"],"response":await dispatch(app,message["request"])}
            except Exception as err:
                reply={"number":message["number"],"failure":type(err).__name__+": "+str(err)}
            print(json.dumps(reply),flush=True)
    finally:await close_database()

if __name__=="__main__":asyncio.run(main())
