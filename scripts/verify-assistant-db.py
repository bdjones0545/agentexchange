#!/usr/bin/env python3
"""Connected assistants: sign-in, limits and once-only requests in a disposable local PostgreSQL cluster."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import json
import subprocess
import tempfile
ROOT = Path(__file__).resolve().parents[1]
BIN = Path(subprocess.check_output(['pg_config', '--bindir'], text=True).strip())
ME, OTHER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
TABLES = ['assistant_clients', 'assistant_links', 'assistant_codes', 'assistant_tokens', 'assistant_requests', 'assistant_rate_limits']
R1, R2, R3, R4, R5, ORDER = (f'{n}0000000-0000-4000-8000-000000000000' for n in '123456')
with tempfile.TemporaryDirectory(prefix='ax-assist-') as directory:
    folder = Path(directory)
    subprocess.run([str(BIN/'initdb'), '-D', str(folder/'data'), '-A', 'trust', '--no-locale'], stdout=subprocess.DEVNULL, check=True)
    subprocess.run([str(BIN/'pg_ctl'), '-D', str(folder/'data'), '-l', str(folder/'log'), '-o', f'-k {directory} -p 55442 -h ""', 'start'], stdout=subprocess.DEVNULL, check=True)
    def sql(statement, reject=False):
        result = subprocess.run([str(BIN/'psql'), '-h', directory, '-p', '55442', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'], input=statement, text=True, capture_output=True)
        if reject:
            assert result.returncode, 'Expected denial: ' + statement[:120]
        else:
            assert result.returncode == 0, result.stderr
        return result.stdout.strip()
    server = lambda statement: sql('set role service_role; ' + statement)
    call = lambda name, *args: json.loads(server(f"select coalesce(to_json(public.{name}({', '.join('null' if a is None else str(a) if isinstance(a, (int, bool)) else chr(39) + a + chr(39) for a in args)})), 'null')"))
    def code(name, access='pay', limit=25000, user=ME, client='muse', minutes=5, redirect='https://muse.test/back'):
        server(f"insert into public.assistant_codes(code_hash,client_id,user_id,access,daily_limit_cents,redirect_uri,code_challenge,expires_at) values('{name}','{client}','{user}','{access}',{limit},'{redirect}','good',now()+interval '{minutes} minutes')")
    def app(name):
        server(f"insert into public.assistant_clients(id,name,redirect_uris,auth_method) values('{name}','{name}','[]','none')")
    trade = lambda name, access, refresh, client='muse', challenge='good', redirect='https://muse.test/back': call('assistant_trade_code', name, client, challenge, redirect, access, refresh)
    try:
        sql(f"""create schema auth; create table auth.users(id uuid primary key, banned_until timestamptz, deleted_at timestamptz);
create role anon; create role authenticated; create role service_role bypassrls;
grant usage on schema public to anon,authenticated,service_role;
create table public.profiles(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade);
insert into auth.users(id) values ('{ME}'),('{OTHER}'); insert into public.profiles(user_id) values ('{ME}'),('{OTHER}');""")
        migration = next((ROOT/'supabase/migrations').glob('*_assistant_connections.sql')).read_text()
        sql(migration); sql(migration)
        assert migration.strip() in (ROOT/'supabase/schema.sql').read_text(), 'schema.sql and the migration differ'

        # Nobody but the server.
        for role in ['anon', 'authenticated']:
            for table in TABLES:
                sql(f'set role {role}; select * from public.{table}', reject=True)
                sql(f'set role {role}; delete from public.{table}', reject=True)
            for f in ["assistant_resolve_token('x')", f"assistant_spent('{ME}')", "assistant_rate_hit('x',1,60)", 'assistant_tidy()', f"assistant_begin_request('{ME}','{R1}','t','a',0,null)", f"assistant_finish_request('{ME}','{R1}',true,'{{}}')", "assistant_trade_code('a','b','c','d','e','f')", "assistant_trade_refresh('a','b','c','d')"]:
                server(f'begin; select public.{f}; rollback')  # It exists, so the refusal below is about the role.
                sql(f'set role {role}; select public.{f}', reject=True)

        # What a row may hold.
        server("insert into public.assistant_clients(id,name,redirect_uris,auth_method) values('muse','Muse','[]','none'),('other','Other','[]','none')")
        sql("set role service_role; insert into public.assistant_clients(id,name,redirect_uris,auth_method) values('x','X','[]','client_secret_basic')", reject=True)
        for access, limit in [('read', 100), ('write', 100), ('pay', 0), ('pay', 250001), ('all', 0)]:
            sql(f"set role service_role; insert into public.assistant_links(user_id,client_id,redirect_uri,access,daily_limit_cents) values('{ME}','muse','https://muse.test/back','{access}',{limit})", reject=True)

        # A code works once, for its own app, verifier and address.
        code('c1')
        assert trade('c1', 'a0', 'r0', client='other') == {'closed': 'code'}
        assert trade('c1', 'a1', 'r1') == {'access': 'pay'}
        who = call('assistant_resolve_token', 'a1')
        assert who['userId'] == ME and who['access'] == 'pay' and who['dailyLimitCents'] == 25000 and who['assistant'] == 'Muse'
        assert call('assistant_resolve_token', 'r1') is None, 'a refresh token is not an access token'
        assert trade('c1', 'a9', 'r9') == {'closed': 'code'}
        assert call('assistant_resolve_token', 'a1') is None, 'a code sent twice closes the connection it made'
        for name, options, why in [('c2', {'challenge': 'bad'}, 'verifier'), ('c3', {'redirect': 'https://evil.test'}, 'redirect')]:
            code(name)
            assert trade(name, 'x', 'y', **options) == {'closed': why}
            assert trade(name, 'x', 'y') == {'closed': 'code'}, 'a wrong try uses the code up'
        code('c4', minutes=-1)
        assert trade('c4', 'x', 'y') == {'closed': 'code'}
        for turn in range(12):
            code(f'race{turn}')
            with ThreadPoolExecutor(8) as pool:
                answers = list(pool.map(lambda n: trade(f'race{turn}', f'ra{turn}-{n}', f'rr{turn}-{n}'), range(8)))
            assert sum('access' in a for a in answers) == 1, answers
        # Different codes for one app at the same moment still leave one connection.
        for n in range(8):
            code(f'both{n}')
        with ThreadPoolExecutor(8) as pool:
            answers = list(pool.map(lambda n: trade(f'both{n}', f'ba{n}', f'br{n}'), range(8)))
        assert all('access' in a for a in answers), answers
        assert server(f"select count(*) from public.assistant_links where user_id = '{ME}'") == '1'
        assert sum(call('assistant_resolve_token', f'ba{n}') is not None for n in range(8)) == 1, 'only the newest answer works'

        # Connecting the same app again changes the connection the person has, and keeps what it spent.
        linked = lambda token: call('assistant_resolve_token', token)
        code('k1')
        trade('k1', 'ka1', 'kr1')
        first = linked('ka1')['linkId']
        assert call('assistant_begin_request', first, R1, 'buy_service', 'h', 20000, None) == {'state': 'started'}
        app('muse2')
        code('k2', limit=30000, client='muse2')
        assert trade('k2', 'ka2', 'kr2', client='muse2') == {'access': 'pay'}
        now = linked('ka2')
        assert now['linkId'] == first and now['dailyLimitCents'] == 30000, 'the same address is the same app, even registered again'
        assert linked('ka1') is None and call('assistant_trade_refresh', 'kr1', 'muse', 'x1', 'x2') == {'closed': 'ended'}, 'the earlier tokens stop'
        assert call('assistant_begin_request', first, R2, 'buy_service', 'h', 20000, None) == {'state': 'limit', 'limitCents': 30000, 'leftCents': 10000}, 'connecting again does not reset the limit'
        code('k3', access='read', limit=0, client='muse2')
        trade('k3', 'ka3', 'kr3', client='muse2')
        assert linked('ka3')['access'] == 'read' and linked('ka2') is None, 'choosing less replaces what was allowed before'
        # Another app, and another person, are separate. So are two apps on one computer that share an address.
        app('local1'); app('local2')
        code('k4', client='other', redirect='https://other.test/back')
        code('k5', user=OTHER, client='muse2')
        code('k6', client='local1', redirect='http://127.0.0.1:7777/back')
        code('k7', client='local2', redirect='http://127.0.0.1:7777/back')
        trade('k4', 'ka4', 'kr4', client='other', redirect='https://other.test/back')
        trade('k5', 'ka5', 'kr5', client='muse2')
        for n in '67':
            trade(f'k{n}', f'ka{n}', f'kr{n}', client=f'local{int(n) - 5}', redirect='http://127.0.0.1:7777/back')
        assert len({linked(f'ka{n}')['linkId'] for n in '34567'}) == 5
        assert linked('ka3')['access'] == 'read'
        server('delete from public.assistant_links')

        # Refreshing: the old token has 60 seconds, then using it closes the connection.
        code('c5')
        trade('c5', 'a5', 'r5')
        assert call('assistant_trade_refresh', 'r5', 'other', 'n1', 'n2') == {'closed': 'ended'}
        assert call('assistant_trade_refresh', 'a5', 'muse', 'n1', 'n2') == {'closed': 'ended'}
        assert call('assistant_trade_refresh', 'r5', 'muse', 'a6', 'r6') == {'access': 'pay'}
        assert call('assistant_trade_refresh', 'r5', 'muse', 'a7', 'r7') == {'access': 'pay'}, 'a lost answer may be asked for again'
        assert call('assistant_resolve_token', 'a6')['access'] == 'pay'
        # Someone who copied r5 inside the 60 seconds now has a line of their own, r7. The next ordinary
        # refresh ends every other line, so the next use of the other one is found out at once.
        assert call('assistant_trade_refresh', 'r6', 'muse', 'a6b', 'r6b') == {'access': 'pay'}
        assert server("select count(*) from public.assistant_tokens where kind = 'refresh' and replaced_at is null") == '1'
        assert call('assistant_trade_refresh', 'r7', 'muse', 'z1', 'z2') == {'closed': 'reused'}
        assert call('assistant_resolve_token', 'a6b') is None
        code('c5b')
        trade('c5b', 'a5', 'r5')
        call('assistant_trade_refresh', 'r5', 'muse', 'a6', 'r6')
        call('assistant_trade_refresh', 'r5', 'muse', 'a7', 'r7')
        server("update public.assistant_tokens set replaced_at = now() - interval '2 minutes' where token_hash = 'r5'")
        assert call('assistant_trade_refresh', 'r5', 'muse', 'a8', 'r8') == {'closed': 'reused'}
        assert call('assistant_resolve_token', 'a6') is None and call('assistant_resolve_token', 'a7') is None

        # A banned or deleted account stops at once.
        code('c6', user=OTHER, access='read', limit=0)
        trade('c6', 'b1', 'b2')
        assert call('assistant_resolve_token', 'b1')['access'] == 'read'
        sql(f"update auth.users set banned_until = now() + interval '1 day' where id = '{OTHER}'")
        assert call('assistant_resolve_token', 'b1') is None
        sql(f"update auth.users set banned_until = null, deleted_at = now() where id = '{OTHER}'")
        assert call('assistant_resolve_token', 'b1') is None
        sql(f"update auth.users set deleted_at = null where id = '{OTHER}'")
        reader = call('assistant_resolve_token', 'b1')['linkId']
        assert call('assistant_begin_request', reader, R1, 'post_job', 'h', 0, None) == {'state': 'read_only'}

        # Once-only requests and the daily limit.
        code('c7')
        trade('c7', 'd1', 'd2')
        link = call('assistant_resolve_token', 'd1')['linkId']
        begin = lambda request, amount=0, tool='buy_service', args='h': call('assistant_begin_request', link, request, tool, args, amount, ORDER if amount else None)
        assert begin(R1, 15000) == {'state': 'started'}
        assert begin(R1, 15000) == {'state': 'busy'}
        assert begin(R1, 15000, args='changed') == {'state': 'conflict'}
        assert begin(R1, 15000, tool='pay_for_order') == {'state': 'conflict'}
        assert begin(R2, 15000) == {'state': 'limit', 'limitCents': 25000, 'leftCents': 10000}
        server(f"update public.assistant_requests set started_at = now() - interval '2 minutes' where request_id = '{R1}'")
        assert begin(R1, 15000) == {'state': 'started'}, 'a request that never finished may be tried again without counting twice'
        call('assistant_finish_request', link, R1, True, '{"order_id": "o1"}')
        assert begin(R1, 15000) == {'state': 'done', 'result': {'order_id': 'o1'}}
        assert call('assistant_spent', link) == 15000
        assert begin(R2, 10000) == {'state': 'started'}
        call('assistant_finish_request', link, R2, False, '{}')
        assert call('assistant_spent', link) == 15000, 'a refused payment gives its amount back'
        assert begin(R2, 9000, args='corrected') == {'state': 'started'}, 'a refused request may be sent again with corrected details'
        assert begin(R2, 10000) == {'state': 'conflict'}
        call('assistant_finish_request', link, R2, False, '{}')
        # A try that never answered may have paid, so a refusal after it can't give the amount back.
        assert begin(R5, 4000) == {'state': 'started'}
        server(f"update public.assistant_requests set started_at = now() - interval '2 minutes' where request_id = '{R5}'")
        assert begin(R5, 0) == {'state': 'started'}
        assert call('assistant_spent', link) == 19000, 'trying again never lowers what was counted'
        call('assistant_finish_request', link, R5, False, '{}')
        assert call('assistant_spent', link) == 19000, 'a payment that may have happened stays counted'
        assert server(f"select order_id from public.assistant_requests where request_id = '{R5}'") == ORDER
        server(f"delete from public.assistant_requests where request_id = '{R5}'")
        with ThreadPoolExecutor(8) as pool:
            answers = list(pool.map(lambda n: begin(f'{n}1111111-0000-4000-8000-000000000000', 10000)['state'], range(8)))
        assert sorted(answers) == ['limit'] * 7 + ['started'], answers
        server("update public.assistant_requests set created_at = now() - interval '25 hours'")
        assert call('assistant_spent', link) == 0
        server(f"update public.assistant_links set access='write', daily_limit_cents=0 where id='{link}'")
        assert begin(R3, 100) == {'state': 'no_pay'} and begin(R3, 0) == {'state': 'started'}
        server(f"delete from public.assistant_links where id='{link}'")
        assert begin(R4) == {'state': 'ended'} and call('assistant_resolve_token', 'd1') is None

        # Rate limits, tidying up and deleted accounts.
        with ThreadPoolExecutor(8) as pool:
            assert sum(pool.map(lambda _: call('assistant_rate_hit', 'b', 5, 60), range(12))) == 5
        server("update public.assistant_rate_limits set window_start = now() - interval '61 seconds'")
        assert call('assistant_rate_hit', 'b', 5, 60) is True
        for n in range(22):
            app(f'app{n}')
            code(f'many{n}', access='read', limit=0, client=f'app{n}', redirect=f'https://app{n}.test/back')
            trade(f'many{n}', f'ma{n}', f'mr{n}', client=f'app{n}', redirect=f'https://app{n}.test/back')
        assert server(f"select count(*) from public.assistant_links where user_id='{ME}'") == '20'
        assert call('assistant_resolve_token', 'ma21') and call('assistant_resolve_token', 'ma0') is None
        app('new'); app('unused'); app('checked'); app('lapsed')
        server("update public.assistant_clients set created_at = now() - interval '91 days', last_used_at = null where id = 'unused'")
        server("update public.assistant_clients set created_at = now() - interval '2 years', verified = true where id = 'checked'")
        server("update public.assistant_clients set created_at = now() - interval '2 years', last_used_at = now() - interval '300 days' where id in ('muse', 'app21')")
        server("update public.assistant_clients set last_used_at = now() - interval '366 days' where id in ('lapsed', 'app20')")
        server(f"insert into public.assistant_requests(link_id,request_id,tool,args_hash,created_at) select id, '{R1}', 't', 'a', now() - interval '31 days' from public.assistant_links limit 1")
        server("select public.assistant_tidy()")
        left = set(server('select id from public.assistant_clients').split())
        assert not {'unused', 'lapsed'} & left, 'an app nobody connected goes after 90 days, and an old one a year after its last use'
        assert {'new', 'checked', 'muse', 'app20', 'app21'} <= left, 'a new, checked, lately used or connected app stays'
        assert server('select count(*) from public.assistant_requests') == '0', 'what was asked for is kept for 30 days'
        server("update public.assistant_tokens set expires_at = now() - interval '1 day' where link_id in (select id from public.assistant_links where user_id = '%s')" % ME)
        server("update public.assistant_links set created_at = now() - interval '3 days'")
        server('select public.assistant_tidy()')
        assert server(f"select count(*) from public.assistant_links where user_id='{ME}'") == '0'
        assert server(f"select count(*) from public.assistant_codes where user_id='{ME}' and link_id is not null") == '0', 'a removed connection takes its codes with it'
        sql(f"delete from auth.users where id = '{OTHER}'")
        assert server('select count(*) from public.assistant_links') == '0'
        print('PASS: server only; codes and refresh tokens work once, also at the same moment; an app connected again keeps one connection and its spending; a banned or deleted account stops at once; requests run once; two payments at once cannot pass the daily limit; limits, tidying and account deletion work')
    finally:
        subprocess.run([str(BIN/'pg_ctl'), '-D', str(folder/'data'), '-m', 'immediate', 'stop'], stdout=subprocess.DEVNULL)
