import {readFileSync} from 'node:fs';
import {applyApiFrame,parseApiFrame} from '/test-launcher.mjs';
const template=JSON.parse(readFileSync('/runtime-template.json','utf8'));
const environment={...template.compose.services.api.environment};
const data={accessKeyId:'LTAI'+'A'.repeat(16),arkApiKey:'synthetic-only-key-32-characters-long',databasePassword:'1'.repeat(64),executionId:'34bcd68236c945dcaa6c181b1d505867',format:'ido-ai-designer-startup-v1',role:'api',secretAccessKey:'S'.repeat(32),serviceToken:'2'.repeat(64)};
const frame=Buffer.from(JSON.stringify(data)+'\n');const parsed=parseApiFrame(frame);applyApiFrame(parsed,environment);
if(environment.APP_SCHEMA_VERSION!=='0148_display_payload_erasure_candidate'||environment.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE!=='display-products-0148'||environment.CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE!=='staging-edge-0148')throw Error('WRONG_START_PROFILE');
if(environment.DESIGNER_ORDERS_DATABASE_URL!==environment.DATABASE_URL)throw Error('DATABASE_BINDING_CHANGED');
console.log(JSON.stringify({status:'unified-startup-frame-verified',realCredentials:false,databaseConnections:0,externalNetwork:false}));
