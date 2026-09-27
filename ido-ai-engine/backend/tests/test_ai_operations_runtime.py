"""Real isolated PostgreSQL + production Ark adapter; vendor HTTP is explicitly synthetic.

Uses unittest so the pinned runtime image can run it without installing dev packages.
"""
import asyncio
import os
import unittest
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models.invocations import ModelAllowanceError, PostgresModelJournal
from app.models.providers.ark import ArkModelProvider, ArkProviderError
from app.models.types import ModelCapability, ModelRequest
from tests.ark_fixture import ArkFixture

BASE = "postgresql+asyncpg://agent_app_test:synthetic_only@127.0.0.1:5432/ai_operations_test"
configured = os.environ.get("AI_OPERATIONS_MODEL_TEST_DATABASE_URL")
if configured is not None and configured != BASE:
    raise RuntimeError("only the task-owned container network database is allowed")


@unittest.skipUnless(configured, "isolated operations database is not configured")
class ContinuousModels(unittest.IsolatedAsyncioTestCase):
    POLICY_VERSION = 3

    async def asyncSetUp(self):
        self.name = "ai_operations_model_" + uuid4().hex
        self.admin = create_async_engine(BASE, poolclass=NullPool, isolation_level="AUTOCOMMIT")
        async with self.admin.connect() as connection:
            await connection.execute(text(f"CREATE DATABASE {self.name}"))
        self.database = create_async_engine(BASE.rsplit("/", 1)[0] + "/" + self.name, poolclass=NullPool)
        root = Path(__file__).resolve().parents[3]
        sql = (root / "server/storage/postgres/ai-operations.sql").read_text(encoding="utf-8")
        self.checksum = sha256(sql.encode()).hexdigest()
        async with self.database.begin() as connection:
            driver = (await connection.get_raw_connection()).driver_connection
            await driver.execute((Path(__file__).parents[1] / "migrations/0005_model_invocation_allowances.sql").read_text())
            await driver.execute(sql)
            await connection.execute(text("INSERT INTO ai_operations.schema_version VALUES(1,:sha)"), {"sha": self.checksum})
        self.fixture = ArkFixture()
        self.api = self.provider()
        async with self.database.begin() as connection:
            await connection.execute(text("""INSERT INTO agent_model_allowances
                (id,policy_sha256,image_limit,vision_limit,image_used,vision_used,expires_at)
                VALUES('expired-trial',:policy,1,1,1,1,'2020-01-01T00:00:00Z')"""), {"policy": self.api.policy_sha256})
            for capability in ("image", "vision"):
                await connection.execute(text("INSERT INTO ai_operations.bindings(capability,scope,policy_sha256) VALUES(:cap,'expired-trial',:policy)"), {"cap": capability, "policy": self.api.policy_sha256})
            await connection.execute(text("UPDATE ai_operations.settings SET enabled=true,image_limit=2,vision_limit=2"))

    async def asyncTearDown(self):
        await self.database.dispose()
        async with self.admin.connect() as connection:
            await connection.execute(text(f"DROP DATABASE {self.name}"))
        await self.admin.dispose()

    def provider(self, fixture=None):
        return ArkModelProvider(api_key="synthetic-ark-key", image_model="synthetic-image-model", vision_model="synthetic-vision-model",
            policy_version=self.POLICY_VERSION,
            journal=PostgresModelJournal(async_sessionmaker(self.database), "expired-trial", operations_checksum=self.checksum),
            image_origins=["https://assets.example"], reference_origins=["https://assets.example"],
            transport=httpx.MockTransport((fixture or self.fixture).handle))

    def request(self, capability=ModelCapability.IMAGE):
        return ModelRequest(capability=capability, prompt="blue jacket",
            parameters={"count":1,"width":1024,"height":1024} if capability==ModelCapability.IMAGE else {"image_url":"https://assets.example/candidate.png","requirements":{}},
            metadata={"task_id":str(uuid4()),"user_id":str(uuid4()),"project_id":str(uuid4()),"asset_kind":"design","asset_index":"0","generation_variant":"initial"})

    async def test_image_and_vision_share_operations_and_replay_receipts_after_restart(self):
        image=self.request(); original=await self.api.generate(image)
        self.assertEqual(await self.provider().generate(image), original)
        await self.api.generate(self.request(ModelCapability.VISION))
        self.assertEqual(len(self.fixture.images),1); self.assertEqual(len(self.fixture.visions),1)
        async with self.database.connect() as connection:
            old=(await connection.execute(text("SELECT image_used,vision_used,expires_at<'2021-01-01' FROM agent_model_allowances"))).one()
            self.assertEqual(tuple(old),(1,1,True))
            counts=dict((await connection.execute(text("SELECT capability,count(*) FROM ai_operations.calls GROUP BY capability"))).all())
            self.assertEqual(counts,{"image":1,"vision":1})

    async def test_concurrent_calls_stop_at_admin_limit_before_vendor_post(self):
        results=await asyncio.gather(*(self.provider().generate(self.request()) for _ in range(6)),return_exceptions=True)
        self.assertEqual(sum(not isinstance(r,BaseException) for r in results),2)
        self.assertEqual(len(self.fixture.images),2)
        self.assertTrue(all(isinstance(r,ModelAllowanceError) for r in results if isinstance(r,BaseException)))

    async def test_paused_or_mismatched_binding_makes_no_vendor_call(self):
        async with self.database.begin() as connection:
            await connection.execute(text("UPDATE ai_operations.settings SET enabled=false"))
        with self.assertRaises(ModelAllowanceError): await self.api.generate(self.request())
        async with self.database.begin() as connection:
            await connection.execute(text("UPDATE ai_operations.settings SET enabled=true"))
            await connection.execute(text("UPDATE ai_operations.bindings SET policy_sha256=repeat('a',64) WHERE capability='image'"))
        with self.assertRaises(ModelAllowanceError): await self.api.generate(self.request())
        self.assertEqual(len(self.fixture.posts),0)

    async def test_lost_reply_remains_reserved_and_cannot_trigger_another_post(self):
        class Lost(ArkFixture):
            async def handle(self, request):
                if request.method=="POST":
                    self.posts.append(request)
                    raise httpx.ReadTimeout("synthetic lost vendor reply")
                return await super().handle(request)
        lost=Lost(); request=self.request()
        with self.assertRaises(ArkProviderError): await self.provider(lost).generate(request)
        with self.assertRaises(ModelAllowanceError): await self.provider(lost).generate(request)
        self.assertEqual(len(lost.posts),1)
        async with self.database.connect() as connection:
            self.assertEqual((await connection.execute(text("SELECT count(*) FROM ai_operations.calls"))).scalar_one(),1)
            self.assertEqual((await connection.execute(text("SELECT count(*) FROM agent_model_invocations WHERE receipt IS NULL"))).scalar_one(),1)


class StructuredContinuousModels(ContinuousModels):
    POLICY_VERSION = 4


if __name__ == "__main__":
    unittest.main()
