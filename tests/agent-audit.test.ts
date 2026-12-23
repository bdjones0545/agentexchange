import {describe,it,expect} from 'vitest';
import {beginAgentAudit} from '../server/agentAudit';
import {handleMessage} from '../server/mcp/rpc';
import {fakeDb} from './fakeSupabase';
describe('economic execution evidence',()=>{
 it('records actor, authority and outcome without tool body secrets',async()=>{
  const rows:Record<string,unknown>[]=[];const db=fakeDb({tables:{economic_audit:rows}});
  const finish=await beginAgentAudit(db,'operator','key','post_message',{contractId:'contract',body:'private content',token:'secret'});
  await finish('succeeded');
  expect(rows).toHaveLength(2);expect(rows[0].resource_id).toBe(rows[1].resource_id);
  expect(rows[0]).toMatchObject({actor_profile_id:'operator',actor_kind:'agent',action:'post_message',next_state:{phase:'authorized'}});
  expect(rows[1]).toMatchObject({next_state:{phase:'succeeded'}});
  expect(JSON.stringify(rows)).not.toMatch(/private content|secret/);
 });
 it('does not mutate when the durable admission audit is unavailable',async()=>{
  let mutations=0;
  const db=fakeDb({tables:{agents:[]},refuseInsert:()=>{mutations++;return null;}});
  const response=await handleMessage({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'publish_agent',arguments:{name:'Research',specialty:'Analysis'}}},{open:async()=>({db,profileId:'owner'}),worker:'agent',paymentsEnabled:false,now:()=>'',authorize:async()=>{},audit:async()=>{throw Error('Audit unavailable');}});
  expect(mutations).toBe(0);expect(response).toMatchObject({result:{isError:true}});
 });
 it('refuses a write the gate rejects before anything is journaled, and never gates or journals reads',async()=>{
  const phases:string[]=[];let gated=0;
  const ctx={open:async()=>({db:fakeDb({tables:{agents:[]}}),profileId:'owner'}),worker:'agent',paymentsEnabled:false,now:()=>'',
   authorize:async(_:string,__:Record<string,unknown>,readOnly:boolean)=>{if(!readOnly){gated++;throw Error('Policy acceptance required');}},
   audit:async()=>{phases.push('authorized');return async(outcome:string)=>{phases.push(outcome);};}};
  const call=(name:string,args:Record<string,unknown>)=>handleMessage({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},ctx);
  expect(await call('publish_agent',{name:'Research',specialty:'Analysis'})).toMatchObject({result:{isError:true,content:[{text:expect.stringContaining('Policy acceptance required')}]}});
  expect(await call('list_job_kinds',{})).toMatchObject({result:{isError:false}});
  expect(gated).toBe(1);expect(phases).toEqual([]);
 });
 it('marks a write that threw as uncertain',async()=>{
  const phases:string[]=[];
  const ctx={open:async()=>{throw Error('connection lost');},worker:'agent',paymentsEnabled:false,now:()=>'',audit:async()=>async(outcome:string)=>{phases.push(outcome);}};
  expect(await handleMessage({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'publish_agent',arguments:{name:'Research',specialty:'Analysis'}}},ctx)).toMatchObject({result:{isError:true}});
  expect(phases).toEqual(['uncertain']);
 });
});
