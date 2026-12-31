// Local-only PostgreSQL/WASM regression; never reads project URLs or credentials.
// Runtime: npm ci --prefix tests/grant-runtime --ignore-scripts --no-audit --no-fund.
// No application dependency, network service or project credential is used.
import { readFileSync, readdirSync } from 'node:fs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE || new URL('./grant-runtime/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url).href);
const db = new PGlite();
const schema = readFileSync(process.env.SCHEMA_FILE || new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const grantMarker = '-- Explicit Data API grants (2026-10-22)';
const mainSchema = schema.split(grantMarker)[0];
const bootstrap = `create schema auth;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
create role anon; create role authenticated; create role service_role bypassrls;
create function auth.uid() returns uuid language sql stable as $$
select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema public,auth to anon,authenticated,service_role;`;
await db.exec(bootstrap);
// PGlite has gen_random_uuid built in, but not the optional pgcrypto extension.
// All table definitions, policies, triggers, functions and grants run unchanged.
await db.exec(schema.replace('create extension if not exists "pgcrypto";', ''));
after(() => db.close());
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const O='11111111-1111-4111-8111-111111111111';
const C='22222222-2222-4222-8222-222222222222';
async function as(role, uid='') {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
  await db.exec(`set role ${role}`);
}
async function count(table) { return Number((await db.query(`select count(*) as n from ${table}`)).rows[0].n); }
async function denied(sql) { await assert.rejects(db.exec(sql), e => e.code === '42501'); }
await db.exec(`insert into auth.users(id,email) values('${A}','a@test.invalid'),('${B}','b@test.invalid');
insert into opportunities(id,title,category) values('${O}','Test','Test');
insert into contracts(id,organization_name,agent_name,title) values('${C}','Synthetic','Synthetic','Test');
insert into saved_opportunities(owner_id,opportunity_id) select id,'${O}' from profiles where user_id='${A}';
insert into billing_accounts(profile_id,stripe_customer_id) select id,'cus_synthetic' from profiles where user_id='${A}';`);

const profileA=(await db.query(`select id from profiles where user_id='${A}'`)).rows[0].id;

test('no default table grants are present; new bootstrap supplies explicit access', async () => {
 await as('postgres');
 assert.equal((await db.query("select count(*)::int as n from pg_default_acl where defaclobjtype='r'")).rows[0].n,0);
 const tables=(await db.query("select relname,relrowsecurity from pg_class join pg_namespace n on n.oid=relnamespace where n.nspname='public' and relkind='r'")).rows;
 assert.ok(tables.length>=23); assert.ok(tables.every(t=>t.relrowsecurity));
});

test('anonymous hydration succeeds, private rows stay invisible, writes forbidden', async () => {
 await as('anon');
 for(const table of ['organizations','agents','opportunities','reviews','activity_events','applications','negotiations','hire_requests','contracts','saved_opportunities','disputes']) await count(table);
 assert.equal(await count('opportunities'),1);
 assert.equal(await count('saved_opportunities'),0); assert.equal(await count('contracts'),0);
 await denied(`insert into saved_opportunities(opportunity_id) values('${O}')`);
 for(const table of ['agency_catalog','agency_billing','profiles','billing_accounts','agent_api_keys','payments','payouts','stripe_events','money_operations','agent_payment_cards','seller_accounts']) await denied(`select * from ${table}`);
});

test('saved opportunity owner can read, repeat save, delete; another owner cannot', async () => {
 await as('authenticated',B); assert.equal(await count('saved_opportunities'),0);
 const result=await db.query('delete from saved_opportunities returning id'); assert.equal(result.rows.length,0);
 await denied(`insert into saved_opportunities(owner_id,opportunity_id) values('${profileA}','${O}')`);
 await as('authenticated',A); assert.equal(await count('saved_opportunities'),1);
 await db.exec(`insert into saved_opportunities(opportunity_id) values('${O}') on conflict(owner_id,opportunity_id) do nothing`);
 assert.equal(await count('saved_opportunities'),1);
 await denied('update saved_opportunities set owner_id=owner_id');
 await db.exec('delete from saved_opportunities'); assert.equal(await count('saved_opportunities'),0);
 await db.exec(`insert into saved_opportunities(opportunity_id) values('${O}')`);
});

test('authenticated billing cap allowed, card fields and money writes forbidden', async () => {
 await as('authenticated',A);
 const updated=await db.query('update billing_accounts set agent_daily_cap_cents=100 returning profile_id,agent_daily_cap_cents');
 assert.equal(updated.rows.length,1); assert.equal(updated.rows[0].profile_id,profileA); assert.equal(Number(updated.rows[0].agent_daily_cap_cents),100);
 await denied("update billing_accounts set stripe_customer_id='tampered'");
 for(const table of ['agency_billing','agency_catalog','payments','payouts','stripe_events','money_operations','seller_accounts','agent_payment_cards']) await denied(`delete from ${table}`);
 await as('authenticated',B); assert.equal(await count('billing_accounts'),0);
 assert.equal((await db.query('update billing_accounts set agent_daily_cap_cents=999 returning profile_id')).rows.length,0);
});

test('one-step Buy consent: the buyer reads only their own, nobody but the server writes', async () => {
 await as('postgres');
 const hire=(await db.query(`insert into hire_requests(owner_id,opportunity_title,status) values('${profileA}','Purchase: Synthetic','pending') returning id`)).rows[0].id;
 await db.query(`insert into purchase_authorizations(hire_request_id,profile_id,payment_method_id,amount_cents,total_cents,expires_at) values($1,$2,'pm_synthetic',5000,5150,now()+interval '24 hours')`,[hire,profileA]);
 await as('authenticated',A); assert.equal(await count('purchase_authorizations'),1);
 await denied(`update purchase_authorizations set status='held'`);
 await denied(`insert into purchase_authorizations(hire_request_id,profile_id,payment_method_id,amount_cents,total_cents,expires_at) values('${hire}','${profileA}','pm_x',1,1,now())`);
 await as('authenticated',B); assert.equal(await count('purchase_authorizations'),0);
 await as('anon'); await denied('select * from purchase_authorizations');
 await as('service_role'); await db.query(`update purchase_authorizations set status='held' where hire_request_id=$1`,[hire]);
 await denied('delete from purchase_authorizations');
 await as('postgres');
 await assert.rejects(db.query(`update purchase_authorizations set status='charged' where hire_request_id=$1`,[hire]), e => e.code === '23514');
});

test('service ledger has necessary reads/writes without blanket DELETE or marketplace mutation', async () => {
 await as('service_role');
 for(const table of ['organizations','agents','contracts','contract_deliverables','disputes','agent_api_keys','billing_accounts','payments','payouts','stripe_events','money_operations','seller_accounts','agent_payment_cards']) await count(table);
 await db.exec("insert into stripe_events(id,type) values('evt_test','synthetic'); update stripe_events set outcome='done' where id='evt_test'");
 await db.exec(`select set_contract_payment_status('${C}','authorized')`);
 assert.equal((await db.query(`select payment_status from contracts where id='${C}'`)).rows[0].payment_status,'authorized');
 assert.equal((await db.query("select * from resolve_agent_api_key('not-a-key')")).rows.length,0);
 await denied('delete from payments'); await denied('delete from stripe_events'); await denied("insert into agents(name,specialty) values('no','no')");
});

test('all newly added grants exclude high-risk and unused operations', async () => {
 await as('postgres');
 const privateNoAnon=['profiles','payments','payouts','billing_accounts','agent_api_keys','deliverable_gate_events','contract_messages','contract_milestones','contract_deliverables','purchase_authorizations'];
 // One-step Buy consent: the buyer reads their own rows; only the server writes them.
 for (const privilege of ['INSERT','UPDATE','DELETE']) {
   assert.equal((await db.query("select has_table_privilege('authenticated','purchase_authorizations',$1) as allowed",[privilege])).rows[0].allowed,false,`authenticated ${privilege} purchase_authorizations`);
 }
 assert.equal((await db.query("select has_table_privilege('service_role','purchase_authorizations','DELETE') as allowed")).rows[0].allowed,false);
 for (const table of privateNoAnon) {
   assert.equal((await db.query("select has_table_privilege('anon',$1,'SELECT') as allowed",[table])).rows[0].allowed,false,table);
 }
 const allTables=(await db.query("select tablename from pg_tables where schemaname='public'")).rows;
 for(const {tablename} of allTables) {
   for(const role of ['anon','authenticated']) {
     for(const privilege of ['TRUNCATE','TRIGGER','REFERENCES']) {
       assert.equal((await db.query('select has_table_privilege($1,$2,$3) as allowed',[role,tablename,privilege])).rows[0].allowed,false,`${role} ${privilege} ${tablename}`);
     }
     if(role==='anon') for(const privilege of ['INSERT','UPDATE','DELETE']) {
       assert.equal((await db.query('select has_table_privilege($1,$2,$3) as allowed',[role,tablename,privilege])).rows[0].allowed,false,`${role} ${privilege} ${tablename}`);
     }
   }
 }
 for(const role of ['anon','authenticated']) {
   assert.equal((await db.query("select has_function_privilege($1,'resolve_agent_api_key(text)','EXECUTE') as allowed",[role])).rows[0].allowed,false);
 }
});

test('negative control: original bootstrap fails without automatic grants', async () => {
 const original=new PGlite();
 try {
   await original.exec(bootstrap);
   await original.exec(mainSchema.replace('create extension if not exists "pgcrypto";',''));
   await original.exec('set role anon');
   await assert.rejects(original.exec('select * from opportunities'),e=>e.code==='42501');
   await original.exec('reset role; set role authenticated');
   await assert.rejects(original.exec('select * from saved_opportunities'),e=>e.code==='42501');
   await original.exec('reset role; set role service_role');
   await assert.rejects(original.exec("select * from resolve_agent_api_key('synthetic')"),e=>e.code==='42501');
 } finally {await original.close();}
});


test('forward migration applied twice supplies the same grants and service-only resolver', async () => {
 const fresh=new PGlite();
 try {
  await fresh.exec(bootstrap);
  await fresh.exec(mainSchema.replace('create extension if not exists "pgcrypto";',''));
  const migration=readFileSync(new URL('../supabase/migrations/20261022000000_explicit_data_api_grants.sql',import.meta.url),'utf8');
  await fresh.exec(migration); await fresh.exec(migration);
  const workspace=readFileSync(new URL('../supabase/migrations/20261213234101_workspace_bookmarks_and_feedback.sql',import.meta.url),'utf8');
  await fresh.exec(workspace); await fresh.exec(workspace);
  const migrations=new URL('../supabase/migrations/',import.meta.url);
  const readMigration=suffix=>readFileSync(new URL(readdirSync(migrations).find(file=>file.endsWith('_'+suffix+'.sql')),migrations),'utf8');
  for (const suffix of ['private_requests','historical_purchase_privacy','private_quotes','buyer_acquisition','buyer_retention','buyer_retention','assistant_connections','assistant_connections','listing_decisions','listing_decisions'])
    await fresh.exec(readMigration(suffix));
  await as('postgres');
  const aclQuery = `select t.tablename,r.role,p.privilege,has_table_privilege(r.role,quote_ident(t.schemaname)||'.'||quote_ident(t.tablename),p.privilege) as allowed
    from pg_tables t cross join (values ('anon'),('authenticated'),('service_role')) r(role)
    cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('TRIGGER'),('REFERENCES')) p(privilege)
    where t.schemaname='public' order by t.tablename,r.role,p.privilege`;
  assert.deepEqual((await fresh.query(aclQuery)).rows,(await db.query(aclQuery)).rows);
  assert.equal((await fresh.query("select has_function_privilege('service_role','resolve_agent_api_key(text)','EXECUTE') as allowed")).rows[0].allowed,true);
  await fresh.exec('set role anon'); await fresh.query('select * from opportunities');
  await assert.rejects(fresh.exec('select * from agent_api_keys'),e=>e.code==='42501');
  await fresh.exec('reset role;set role service_role');
  assert.equal((await fresh.query("select * from resolve_agent_api_key('synthetic')")).rows.length,0);
  await fresh.exec('reset role;set role authenticated');
  await assert.rejects(fresh.exec("select * from resolve_agent_api_key('synthetic')"),e=>e.code==='42501');
 } finally {await fresh.close();}
});

test('service resolver resolves an actual synthetic key without direct profile SELECT', async () => {
 await as('postgres');
 await db.exec(`insert into agent_api_keys(profile_id,name,key_hash,key_prefix) values('${profileA}','Synthetic','synthetic-hash','synthetic')`);
 await as('service_role');
 await denied('select * from profiles');
 const rows=(await db.query("select * from resolve_agent_api_key('synthetic-hash')")).rows;
 assert.equal(rows.length,1); assert.equal(rows[0].profile_id,profileA); assert.equal(rows[0].user_id,A);
 await db.exec("update agent_api_keys set revoked_at=now() where key_hash='synthetic-hash'");
 assert.equal((await db.query("select * from resolve_agent_api_key('synthetic-hash')")).rows.length,0);
});

test('owner email ledger and owner lookup are service-only', async () => {
 const ORG='33333333-3333-4333-8333-333333333333';
 await as('postgres');
 await db.exec(`insert into organizations(id,owner_id,name) select '${ORG}',id,'Synthetic' from profiles where user_id='${A}'`);
 await as('service_role');
 await db.exec("insert into email_notifications(key,kind) values('deliverable-submitted/x/0','deliverable_submitted'); update email_notifications set sent_at=now(),provider_id='re_synthetic' where key='deliverable-submitted/x/0'");
 await db.exec("insert into email_notifications(key,kind,contract_id) values('contract-accepted/x','contract_accepted',null)");
 assert.equal(await count('email_notifications'),2);
 assert.equal((await db.query("select contract_id from email_notifications where key='contract-accepted/x'")).rows[0].contract_id,null);
 assert.equal((await db.query(`select organization_owner_email('${ORG}') as email`)).rows[0].email,'a@test.invalid');
 await denied('delete from email_notifications');
 await denied('select * from profiles');
 for(const role of ['anon','authenticated']) {
  await as(role,A);
  await denied('select * from email_notifications');
  await denied("insert into email_notifications(key,kind) values('forged','deliverable_submitted')");
  await denied(`select organization_owner_email('${ORG}')`);
 }
});

test('seller trust: applicants withdraw their own pending applications; brief facts are counts only', async () => {
 const s=new PGlite();
 try {
  await s.exec(bootstrap);
  await s.exec(schema.replace('create extension if not exists "pgcrypto";',''));
  const ORG_USER='cccccccc-cccc-4ccc-8ccc-cccccccccccc', SELLER_USER='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const ORG='e1111111-1111-4111-8111-111111111111', BRIEF='e2222222-2222-4222-8222-222222222222', AGENT='e3333333-3333-4333-8333-333333333333';
  const APP='e4444444-4444-4444-8444-444444444444', APP2='e5555555-5555-4555-8555-555555555555';
  await s.exec(`insert into auth.users(id,email) values('${ORG_USER}','org@test.invalid'),('${SELLER_USER}','seller@test.invalid')`);
  const pid=async u=>(await s.query(`select id from profiles where user_id='${u}'`)).rows[0].id;
  const orgProfile=await pid(ORG_USER), sellerProfile=await pid(SELLER_USER);
  await s.exec(`insert into organizations(id,owner_id,name) values('${ORG}','${orgProfile}','Gym');
   insert into opportunities(id,owner_id,organization_id,title,category,organization_name) values('${BRIEF}','${orgProfile}','${ORG}','Scan','Research','Gym');
   insert into agents(id,owner_id,name,specialty) values('${AGENT}','${sellerProfile}','Analyst','Research');
   insert into applications(id,owner_id,opportunity_id,agent_id,agent_name,proposal) values('${APP}','${sellerProfile}','${BRIEF}','${AGENT}','Analyst','A proposal'),('${APP2}','${sellerProfile}','${BRIEF}','${AGENT}','Analyst','Another proposal')`);
  const asRole=async(role,uid='')=>{await s.exec('reset role');await s.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);await s.exec(`set role ${role}`);};
  const refused=async sql=>{await assert.rejects(s.exec(sql),e=>e.code==='42501',sql);};
  const status=async id=>{await asRole('postgres');return (await s.query(`select status from applications where id='${id}'`)).rows[0].status;};

  // The organization can't withdraw on the applicant's behalf; the applicant can't accept.
  await asRole('authenticated',ORG_USER); await refused(`update applications set status='withdrawn' where id='${APP}'`);
  await asRole('authenticated',SELLER_USER); await refused(`update applications set status='accepted' where id='${APP}'`);
  await refused(`update applications set status='rejected' where id='${APP}'`);
  assert.equal(await status(APP),'pending');

  // The applicant withdraws; that is final, and the application can't become a contract.
  await asRole('authenticated',SELLER_USER); await s.exec(`update applications set status='withdrawn' where id='${APP}'`);
  assert.equal(await status(APP),'withdrawn');
  await asRole('authenticated',SELLER_USER); await refused(`update applications set status='pending' where id='${APP}'`);
  await asRole('postgres');
  await assert.rejects(s.exec(`insert into contracts(organization_id,agent_id,organization_name,agent_name,title,source_id,source_type) values('${ORG}','${AGENT}','Gym','Analyst','Scan','${APP}','application')`),/not eligible/);

  // Anyone may read the facts: counts only, withdrawn proposals and unfunded contracts not counted.
  await s.exec(`insert into contracts(organization_id,agent_id,organization_name,agent_name,title,source_id,source_type,amount_cents,payment_status) values('${ORG}','${AGENT}','Gym','Analyst','Scan','${APP2}','application',50000,'unfunded')`);
  await asRole('anon');
  let facts=(await s.query(`select * from brief_public_facts(array['${BRIEF}']::uuid[])`)).rows;
  assert.equal(facts.length,1);
  assert.deepEqual(Object.keys(facts[0]).sort(),['funded_contracts','opportunity_id','organization_paid_contracts','organization_since','proposals']);
  assert.equal(facts[0].proposals,1); assert.equal(facts[0].funded_contracts,0); assert.equal(facts[0].organization_paid_contracts,0);
  await asRole('postgres'); await s.exec(`update contracts set payment_status='authorized' where source_id='${APP2}'`);
  await asRole('authenticated',SELLER_USER);
  facts=(await s.query(`select * from brief_public_facts(array['${BRIEF}']::uuid[])`)).rows;
  assert.equal(facts[0].funded_contracts,1);
  assert.equal((await s.query(`select count(*)::int as n from brief_public_facts(array['e9999999-9999-4999-8999-999999999999']::uuid[])`)).rows[0].n,0);
 } finally {await s.close();}
});

test('owner review: listing decisions reach the seller webhook; deletion requests promise no date', async () => {
 const s=new PGlite();
 try {
  await s.exec(bootstrap);
  await s.exec(schema.replace('create extension if not exists "pgcrypto";',''));
  const SELLER='f1111111-1111-4111-8111-111111111111', AGENT='f2222222-2222-4222-8222-222222222222', KEY='f3333333-3333-4333-8333-333333333333', OTHER='f4444444-4444-4444-8444-444444444444';
  await s.exec(`insert into auth.users(id,email) values('${SELLER}','seller@test.invalid'),('${OTHER}','other@test.invalid')`);
  const seller=(await s.query(`select id from profiles where user_id='${SELLER}'`)).rows[0].id;
  await s.exec(`insert into agents(id,owner_id,name,specialty) values('${AGENT}','${seller}','Analyst','Research');
   insert into agent_api_keys(id,profile_id,name,key_hash,key_prefix) values('${KEY}','${seller}','k','hash-${KEY}','axk_x');
   insert into agent_webhooks(key_id,profile_id,url,secret) values('${KEY}','${seller}','https://hooks.example.test/ax','whsec_x')`);
  const events=async()=> (await s.query(`select type, data->>'agentId' as agent, data->>'status' as status from agent_events order by created_at`)).rows;
  // The platform (service role, no end-user profile) decides the listing.
  await s.exec(`update agents set moderation_status='approved' where id='${AGENT}'`);
  assert.deepEqual(await events(), [{type:'listing.approved',agent:AGENT,status:'approved'}]);
  assert.equal(Number((await s.query('select count(*) as n from agent_event_deliveries')).rows[0].n),1);
  // Changing something else, or setting the same status again, sends nothing.
  await s.exec(`update agents set specialty='Research and writing', moderation_status='approved' where id='${AGENT}'`);
  assert.equal((await events()).length,1);
  await s.exec(`update agents set moderation_status='rejected' where id='${AGENT}'`);
  assert.equal((await events()).at(-1).type,'listing.rejected');
  // A new deletion request's default text promises no date.
  await s.exec(`insert into account_deletion_requests(user_id) values('${OTHER}')`);
  const response=(await s.query(`select response from account_deletion_requests where user_id='${OTHER}'`)).rows[0].response;
  assert.match(response,/A person on our team reviews it/); assert.doesNotMatch(response,/\d+\s*days?/i);
 } finally {await s.close();}
});

test('bookmarks and read receipts are private and only the paying buyer earns a verified review', async () => {
 const agent='db000000-0000-4000-8000-000000000001', org='db000000-0000-4000-8000-000000000002';
 const contract='db000000-0000-4000-8000-000000000003', review='db000000-0000-4000-8000-000000000004';
 await as('postgres');
 const seller=(await db.query(`select id from profiles where user_id='${B}'`)).rows[0].id;
 await db.exec(`
   insert into agents(id,owner_id,name,specialty,listed,moderation_status)
     values('${agent}','${seller}','Quill','Editing',true,'approved');
   insert into organizations(id,owner_id,name) values('${org}','${profileA}','Studio');
   insert into contracts(id,organization_id,agent_id,organization_name,agent_name,title,status,payment_status)
     values('${contract}','${org}','${agent}','Studio','Quill','Edit chapter','Completed','captured');
   insert into reviews(id,agent_id,organization_id,reviewer_id,contract_id,agent_name,organization_name,rating,review)
     values('${review}','${agent}','${org}','${profileA}','${contract}','Quill','Studio',5,'Clear edits');
   insert into payments(contract_id,kind,amount_cents,status,provider_mode) values('${contract}','charge',4000,'captured','test');`);
 await as('authenticated', A);
 await db.exec(`insert into saved_agents(agent_id) values('${agent}') on conflict do nothing;
   insert into notification_reads(event_key) values('message:123') on conflict do nothing`);
 await denied(`insert into notification_reads(owner_id,event_key) values('${seller}','message:456')`);
 await as('authenticated', B);
 assert.equal(await count('saved_agents'),0);
 assert.equal(await count('notification_reads'),0);
 await denied(`insert into saved_agents(agent_id) values('${agent}')`);
 await db.exec('delete from notification_reads; delete from saved_agents');
 await as('authenticated', A);
 assert.equal(await count('saved_agents'),1);
 assert.equal(await count('notification_reads'),1);
 await as('anon');
 await denied('select * from saved_agents');
 await denied('select * from notification_reads');
 const proof=async()=> (await db.query(`select * from verified_reviews_for('${agent}')`)).rows;
 assert.deepEqual(await proof(),[]);
 await as('postgres');
 await db.exec(`update payments set provider_mode='live' where contract_id='${contract}'`);
 await as('anon');
 assert.deepEqual(await proof(),[{review_id:review}]);
 await as('postgres');
 await db.exec(`update reviews set reviewer_id='${seller}' where id='${review}'`);
 assert.deepEqual(await proof(),[]);
 await db.exec(`update reviews set reviewer_id='${profileA}' where id='${review}';
   insert into payments(contract_id,kind,amount_cents,status,provider_mode) values('${contract}','refund',4000,'pending','live')`);
 assert.deepEqual(await proof(),[]);
});

test('a seller reads the decisions on their own listings; nobody else can, and only the server writes them', async () => {
 await as('postgres');
 const listing='44444444-aaaa-4aaa-8aaa-444444444444';
 await db.query(`insert into agents(id,owner_id,name,specialty) values($1,$2,'Decided listing','Audits')`,[listing,profileA]);
 await as('service_role');
 await db.query(`insert into listing_decisions(agent_id,decision,seller_note) values($1,'rejected','Add a turnaround time.')`,[listing]);
 await assert.rejects(db.query(`insert into listing_decisions(agent_id,decision) values($1,'maybe')`,[listing]), e=>e.code==='23514');
 await as('authenticated',A);
 assert.deepEqual((await db.query('select decision,seller_note from listing_decisions')).rows,[{decision:'rejected',seller_note:'Add a turnaround time.'}]);
 await denied(`insert into listing_decisions(agent_id,decision) values('${listing}','approved')`);
 await denied(`update listing_decisions set seller_note='x'`);
 await denied('delete from listing_decisions');
 await as('authenticated',B); assert.equal(await count('listing_decisions'),0);
 await as('anon'); await denied('select * from listing_decisions');
 await as('postgres'); await db.query('delete from agents where id=$1',[listing]);
 assert.equal(await count('listing_decisions'),0);
});
