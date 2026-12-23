#!/usr/bin/env python3
"""Real Postgres concurrency/RLS checks in a disposable cluster; never uses DATABASE_URL.
Requires local PostgreSQL binaries (pg_config, initdb, pg_ctl, psql)."""
import concurrent.futures
import getpass
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
BIN = Path(subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
PROFILE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
CONTRACTS = ['cccccccc-cccc-4ccc-8ccc-cccccccccccc','dddddddd-dddd-4ddd-8ddd-dddddddddddd']
with tempfile.TemporaryDirectory(prefix='ax-money-db-') as directory:
    folder=Path(directory)
    subprocess.run([str(BIN/'initdb'),'-D',str(folder/'data'),'-A','trust','--no-locale'],stdout=subprocess.DEVNULL,check=True)
    # Unix socket only: no external interface and no existing database touched.
    subprocess.run([str(BIN/'pg_ctl'),'-D',str(folder/'data'),'-l',str(folder/'log'),'-o',f'-k {directory} -p 55439 -h ""','start'],stdout=subprocess.DEVNULL,check=True)
    def sql(statement,ok=True):
        r=subprocess.run([str(BIN/'psql'),'-h',directory,'-p','55439','-d','postgres','-v','ON_ERROR_STOP=1','-qAt'],input=statement,text=True,capture_output=True)
        if ok and r.returncode: raise AssertionError(r.stderr)
        if not ok and not r.returncode: raise AssertionError('Expected SQL rejection')
        return r.stdout.strip()
    def begin(key,contract):
        return f"select public.begin_money_operation('{key}','fund_agent','{PROFILE}','{contract}','{{\"quote\":10300}}',10300);"
    try:
        sql('''create schema auth;
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb);
create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema public,auth to anon,authenticated,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;''')
        sql((ROOT/'supabase/schema.sql').read_text())
        records=next((ROOT/'supabase/migrations').glob('*_listing_records.sql')).read_text()
        sql(records)
        sql(records)
        sql(next((ROOT/'supabase/migrations').glob('*_buyer_retention.sql')).read_text())
        sql((ROOT/'tests/listing-records.sql').read_text())
        print('PASS public store grouping, verified orders and private earnings')
        sql(next((ROOT/'supabase/migrations').glob('*_client_report_links.sql')).read_text())
        for role in ('anon','authenticated'):
            for privilege in ('SELECT','INSERT','UPDATE','DELETE'):
                assert sql(f"select has_table_privilege('{role}', 'public.client_report_links', '{privilege}')") == 'f'
        sql('set role service_role; select report from public.client_report_links')
        # Reapplication is safe and tests the proposed delta against an existing schema.
        migration=next((ROOT/'supabase/migrations').glob('*_payment_infrastructure.sql'))
        sql(migration.read_text())
        for hardening in (ROOT/'supabase/migrations').glob('*_lock_platform_fee_search_path.sql'):
            sql(hardening.read_text())
            sql(hardening.read_text())
        bounded=next((ROOT/'supabase/migrations').glob('*_bounded_marketplace_authority.sql'))
        sql(bounded.read_text())
        sql(bounded.read_text())
        transactional=next((ROOT/'supabase/migrations').glob('*_transactional_marketplace_operations.sql'))
        sql(transactional.read_text())
        sql(transactional.read_text())
        # Redefines begin_money_operation() after the reapplied older versions above.
        seller_retry=next((ROOT/'supabase/migrations').glob('*_seller_setup_retry.sql'))
        sql(seller_retry.read_text())
        sql(seller_retry.read_text())
        # Redefines begin_money_operation() and lock_delivery_contract() again.
        holds=next((ROOT/'supabase/migrations').glob('*_delivered_work_holds.sql'))
        sql(holds.read_text())
        sql(holds.read_text())
        readonly=next((ROOT/'supabase/migrations').glob('*_agent_readonly_authority.sql'))
        sql(readonly.read_text())
        bank=next((ROOT/'supabase/migrations').glob('*_seller_bank_payout_observations.sql'))
        sql(bank.read_text())
        sql(bank.read_text())
        deletion=next((ROOT/'supabase/migrations').glob('*_account_self_deletion.sql'))
        sql(deletion.read_text())
        sql(deletion.read_text())
        deletion_profile='aaaaaaaa-1234-4567-8901-123456789012'
        sql(f"insert into profiles(id,email) values('{deletion_profile}','delete@test.invalid');")
        assert sql(f"set role service_role; select public.account_deletion_ready('{deletion_profile}')") == 't'
        sql(f"set role authenticated; select public.account_deletion_ready('{deletion_profile}')",ok=False)
        sql(f"insert into organizations(owner_id,name) values('{deletion_profile}','Retained workspace');")
        assert sql(f"select public.account_deletion_ready('{deletion_profile}')") == 'f'
        sql(f"delete from profiles where id='{deletion_profile}'",ok=False)
        sql(f"delete from organizations where owner_id='{deletion_profile}'; delete from profiles where id='{deletion_profile}';")
        assert sql('select public.platform_fee_bps()') == '1500'
        assert 'search_path=' in sql("select proconfig from pg_proc where oid='public.platform_fee_bps()'::regprocedure")
        sql(f"""insert into profiles(id,email) values('{PROFILE}','buyer@test.invalid');
insert into organizations(id,owner_id,name) values('{ORG}','{PROFILE}','Buyer');
insert into billing_accounts(profile_id,agent_daily_cap_cents,agent_per_contract_cap_cents) values('{PROFILE}',15000,12000);""")
        key='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
        sql(f"insert into agent_api_keys(id,profile_id,name,key_hash,key_prefix) values('{key}','{PROFILE}','Card test','hash','axk_test');")
        sql(f"insert into agent_payment_cards(key_id,profile_id,mode,payment_method_id) values('{key}','{PROFILE}','dedicated','pm_test');")
        assert sql("set role authenticated; select count(*) from agent_payment_cards;") == '0'
        sql(f"set role authenticated; update agent_payment_cards set payment_method_id='pm_other' where key_id='{key}';",ok=False)
        sql("set role anon; select * from agent_payment_cards;",ok=False)
        for c in CONTRACTS:
            sql(f"insert into contracts(id,organization_id,organization_name,agent_name,title,amount_cents,currency) values('{c}','{ORG}','Buyer','Seller','Test',10000,'USD');")
        def competing(i):
            return subprocess.run([str(BIN/'psql'),'-h',directory,'-p','55439','-d','postgres','-v','ON_ERROR_STOP=1','-qAt'],
                input='begin; set role service_role;'+begin('fund:'+CONTRACTS[i],CONTRACTS[i])+"select pg_sleep(0.3);commit;",text=True,capture_output=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(competing,[0,1]))
        assert sum(r.returncode==0 for r in results)==1,results
        assert 'spend cap' in next(r.stderr for r in results if r.returncode)
        assert sql('select sum(amount_cents) from money_operations')=='10300'
        print('PASS concurrent contracts cannot exceed shared daily cap')
        winner=sql('select key from money_operations')
        c=winner.removeprefix('fund:')
        assert json.loads(sql('set role service_role;'+begin(winner,c)))['state']=='busy'
        token=sql(f"select lease_token from money_operations where key='{winner}'")
        sql(f"set role service_role;select finish_money_operation('{winner}','00000000-0000-4000-8000-000000000000','{{}}');",False)
        sql(f"set role service_role;select fail_money_operation('{winner}','{token}','timeout');")
        assert json.loads(sql('set role service_role;'+begin(winner,c)))['state']=='acquired'
        sql(f"update money_operations set lease_until=null,created_at=now()-interval '25 hours' where key='{winner}'")
        assert json.loads(sql('set role service_role;'+begin(winner,c)))['state']=='review'
        print('PASS leases prevent duplicate execution; stale attempts require reconciliation')
        # Seller payout setup moves no money: a failed first try stays retryable.
        setup=f"select public.begin_money_operation('seller:{PROFILE}','seller','{PROFILE}',null,'{{\"profileId\":\"{PROFILE}\"}}',0);"
        lease=json.loads(sql('set role service_role;'+setup))['token']
        sql(f"set role service_role;select fail_money_operation('seller:{PROFILE}','{lease}','StripeInvalidRequestError:capability_not_available_in_country');")
        sql(f"update money_operations set created_at=now()-interval '20 days' where key='seller:{PROFILE}'")
        assert json.loads(sql('set role service_role;'+setup))['state']=='acquired'
        sql(f"update money_operations set lease_until=null where key='seller:{PROFILE}'")
        assert json.loads(sql('set role service_role;'+begin(winner,c)))['state']=='review'
        print('PASS a failed seller payout setup can be retried after 23 hours; a stale charge still cannot')
        for role in ['anon','authenticated']:
            sql(f'set role {role};'+begin('attack',c),False)
            sql(f"set role {role};insert into seller_accounts values('{PROFILE}','acct_attacker',now());",False)
            sql(f'set role {role};select * from money_operations',False)
        print('PASS public roles cannot reserve money, redirect payouts, or read operation payloads')
        # Pending ambiguity still reserves budget after 24h.
        other=next(x for x in CONTRACTS if x!=c)
        sql('set role service_role;'+begin('fund:'+other,other),False)
        sql(f"update money_operations set completed_at=now(),result='{{\"id\":\"pi_1\"}}',lease_until=null where key='{winner}'")
        assert json.loads(sql('set role service_role;'+begin(winner,c)))['state']=='done'
        sql(f"update billing_accounts set agent_per_contract_cap_cents=10000 where profile_id='{PROFILE}'")
        sql('set role service_role;'+begin('fund:'+other,other),False)
        print('PASS unresolved funds remain reserved; per-contract limit enforced')
        sql(f"update contracts set payment_status='captured' where id='{c}';set role service_role;select set_contract_payment_status('{c}','authorized');")
        assert sql(f"select payment_status from contracts where id='{c}'")=='captured'
        print('PASS old authorization cannot downgrade captured payment')
        # Concurrent caller-token retries must create one row and one receipt.
        user='23232323-2323-4323-8323-232323232323'
        sql(f"insert into auth.users(id,email) values('{user}','retry@test.invalid');")
        actor=f"set role authenticated;set request.jwt.claim.sub='{user}';"
        token='24242424-2424-4424-8424-242424242424'
        create=f"select create_marketplace_record('agents','{token}','{{\"name\":\"Replay worker\"}}','{{\"name\":\"Replay worker\",\"specialty\":\"Research\"}}');"
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            rows=list(pool.map(lambda _:json.loads(sql(actor+create)),[0,1]))
        assert rows[0]['id']==rows[1]['id']
        assert sql("select count(*) from agents where name='Replay worker'")=='1'
        assert sql(f"select count(*) from marketplace_requests where request_id='{token}'")=='1'
        sql(actor+create.replace('Replay worker','Changed intent'),False)
        sql(actor+"select create_marketplace_record('agents','25252525-2525-4525-8525-252525252525','{}','{\"specialty\":\"Missing name\"}');",False)
        assert sql("select count(*) from marketplace_requests where request_id='25252525-2525-4525-8525-252525252525'")=='0'
        sql(actor+f"select create_marketplace_record('payments','{token}','{{}}','{{}}');",False)
        print('PASS concurrent creation replays, intent conflicts, rollback and resource whitelist')
        sql(f"insert into contract_deliverables(contract_id,title,status) values('{c}','Approved evidence','approved');")
        claim=f"select begin_money_operation('capture-fence','capture','{PROFILE}','{c}','{{}}',0);"
        assert json.loads(sql('set role service_role;'+claim))['state']=='acquired'
        sql(f"insert into disputes(contract_id,reason) values('{c}','Late dispute');")
        assert sql("select count(*) from payment_review_cases where operation_key='capture-fence' and status='open'")=='1'
        sql(f"set role service_role;select begin_money_operation('transfer-blocked','transfer','{PROFILE}','{c}','{{}}',0);",False)
        sql(f"update disputes set status='Resolved' where contract_id='{c}';")
        # Keep an opening dispute uncommitted while a competing capture claims.
        proc=subprocess.Popen([str(BIN/'psql'),'-h',directory,'-p','55439','-d','postgres','-v','ON_ERROR_STOP=1','-qAt'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        proc.stdin.write(f"begin;set application_name='ax_dispute_race';insert into disputes(contract_id,reason) values('{c}','Concurrent dispute');select pg_sleep(1);commit;")
        proc.stdin.close()
        sleeping=False
        for _ in range(100):
            if sql("select count(*) from pg_stat_activity where application_name='ax_dispute_race' and wait_event='PgSleep'")=='1':
                sleeping=True;break
            time.sleep(.02)
        assert sleeping,'dispute transaction did not reach synchronization point'
        sql(f"set role service_role;select begin_money_operation('capture-race','capture','{PROFILE}','{c}','{{}}',0);",False)
        assert proc.wait(timeout=5)==0
        assert sql("select count(*) from money_operations where key='capture-race'")=='0'
        print('PASS late disputes create review evidence and concurrent disputes block payment claims')
        # A hand-in and a hold cancellation on one contract: whichever commits first decides.
        seller='31313131-3131-4131-8131-313131313131'; worker='32323232-3232-4232-8232-323232323232'
        sql(f"insert into profiles(id,email) values('{seller}','seller@test.invalid');insert into agents(id,owner_id,name,specialty) values('{worker}','{seller}','Hold worker','Research');")
        def race(contract,first,second,name):
            sql(f"insert into contracts(id,organization_id,agent_id,organization_name,agent_name,title,amount_cents,currency,payment_status) values('{contract}','{ORG}','{worker}','Buyer','Hold worker','Hold race',10000,'USD','authorized');")
            racer=subprocess.Popen([str(BIN/'psql'),'-h',directory,'-p','55439','-d','postgres','-v','ON_ERROR_STOP=1','-qAt'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
            racer.stdin.write(f"begin;set application_name='{name}';{first}select pg_sleep(1);commit;")
            racer.stdin.close()
            for _ in range(100):
                if sql(f"select count(*) from pg_stat_activity where application_name='{name}' and wait_event='PgSleep'")=='1': break
                time.sleep(.02)
            else: raise AssertionError(name+' did not reach synchronization point')
            sql(second,False)
            assert racer.wait(timeout=5)==0
        one,two='34343434-3434-4434-8434-343434343434','35353535-3535-4535-8535-353535353535'
        deliver=lambda contract: f"insert into contract_deliverables(contract_id,title,status) values('{contract}','Report','submitted');"
        cancel=lambda contract: f"select begin_money_operation('release:{contract}','cancel','{PROFILE}','{contract}','{{}}',0);"
        race(one,deliver(one),cancel(one),'ax_delivery_first')
        assert sql(f"select count(*) from money_operations where contract_id='{one}'")=='0'
        race(two,cancel(two),deliver(two),'ax_cancel_first')
        assert sql(f"select count(*) from contract_deliverables where contract_id='{two}'")=='0'
        print('PASS a hand-in and a hold cancellation cannot cross')
        sql(f"insert into seller_accounts(profile_id,stripe_account_id) values('{PROFILE}','acct_bank_test');")
        def observe(status,stamp):
            return f"select observe_bank_payout('acct_bank_test','po_test',8500,'usd','{status}',true,now(),null,'{stamp}');"
        sql('set role service_role;'+observe('paid','2026-09-27T01:00:00Z'))
        sql('set role service_role;'+observe('failed','2026-09-27T02:00:00Z'))
        sql('set role service_role;'+observe('paid','2026-09-27T01:30:00Z'))
        assert sql("select status from seller_bank_payouts where payout_id='po_test'")=='failed'
        assert sql("select count(*) from seller_bank_payouts")=='1'
        assert sql(actor+"select count(*) from seller_bank_payouts")=='0'
        sql('set role authenticated;'+observe('paid','2026-09-27T03:00:00Z'),False)
        sql('set role anon;select * from seller_bank_payouts',False)
        assert sql(f"select payment_status from contracts where id='{c}'")=='captured'
        print('PASS bank observations reject stale state and unauthorized writes; contract settlement is not inferred')
        print('Payment database verification passed')
        # Run the three-party authorization suite in a second disposable database
        # on this isolated cluster, so CI never needs a shared database URL.
        subprocess.run(['bash',str(ROOT/'scripts/rls-local-verify.sh')],check=True,
            env={**os.environ,'PGHOST':directory,'PGPORT':'55439','PGUSER':getpass.getuser()})
        # Managed-service terms, checklist and weekly renewals (the managed-services migration).
        subprocess.run(['bash',str(ROOT/'scripts/verify-managed-services-db.sh')],check=True,
            env={**os.environ,'PGHOST':directory,'PGPORT':'55439','PGUSER':getpass.getuser()})
    finally:
        subprocess.run([str(BIN/'pg_ctl'),'-D',str(folder/'data'),'-m','fast','stop'],stdout=subprocess.DEVNULL,check=True)
