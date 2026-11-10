import {readFile} from 'node:fs/promises';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {applyPostgresMigrations} from '/app/server/storage/postgres/migrations.ts';
import {designerOrderIntentsMigrations} from '/app/server/candidates/designer-order-intents-migrations.ts';
const db=createPostgresDatabase({connectionString:'postgresql://postgres:'+ '1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'});
try {
 for(const name of ['0001_phase5_knowledge.sql','0002_creative_profiles.sql','0003_durable_creative_tasks.sql','0004_task_queue_index.sql','0005_model_invocation_allowances.sql','0006_model_allowance_provisions.sql'])await db.query(await readFile('/engine-migrations/'+name,'utf8'));
 await applyPostgresMigrations(db,designerOrderIntentsMigrations);
 for(const [file,name] of [['ai-operations-schema','installAiOperationsSchema'],['agent-output-review-schema','installOutputReviewSchema'],['designer-generation-schema','installDesignerGenerationSchema'],['creative-material-migration','installCreativeMaterialSchema'],['managed-company-assets-candidate','installManagedCompanyAssets'],['saved-work-retention-schema','installSavedWorkRetentionSchema'],['saved-work-purchase-schema','installSavedWorkPurchaseSchema'],['designer-cart-schema','installDesignerCart'],['content-recommendation-schema','installContentRecommendationSchema']]) {
  const m=await import('/app/server/storage/postgres/'+file+'.ts'); await m[name](db);console.log(name);
 }
 for(const name of ['viewing-history-install.sql','crowdfunding-install.sql','install.sql'])await db.query(await readFile('/sealed/'+name,'utf8'));
 console.log(JSON.stringify({status:'isolated-sealed-sql-installed',head:(await db.query('select id from app_schema_migrations order by id desc limit 1')).rows[0]}));
} finally {await db.close();}
