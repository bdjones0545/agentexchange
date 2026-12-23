import {beforeEach,it,expect,vi} from 'vitest';
const m=vi.hoisted(()=>({caller:vi.fn(),getUser:vi.fn(),rpc:vi.fn(),deleteUser:vi.fn(),upsert:vi.fn(),from:vi.fn(),plan:vi.fn()}));
vi.mock('../server/agencyBilling.js',()=>({lookup:m.plan}));
vi.mock('../server/config.js',()=>({readServerEnv:()=>({})}));
vi.mock('../server/caller.js',()=>({bearerToken:(r:Request)=>r.headers.get('authorization')?.replace('Bearer ','')??null,callerProfile:m.caller}));
vi.mock('../server/service.js',()=>({serviceClient:()=>({rpc:m.rpc,from:m.from,auth:{admin:{deleteUser:m.deleteUser}}})}));
import {POST} from '../api/delete-account';
const request=(body:unknown={confirmation:'DELETE'},token='human')=>new Request('https://example.test/api/delete-account',{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)});
beforeEach(()=>{vi.resetAllMocks();m.caller.mockResolvedValue({profileId:'profile',client:{auth:{getUser:m.getUser}}});m.getUser.mockResolvedValue({data:{user:{id:'verified-user',last_sign_in_at:new Date().toISOString()}}});m.rpc.mockResolvedValue({data:true});m.deleteUser.mockResolvedValue({error:null});m.from.mockReturnValue({upsert:m.upsert});m.upsert.mockResolvedValue({error:null});m.plan.mockResolvedValue(null);});
it('deletes only the verified caller, ignoring a supplied target',async()=>{expect((await POST(request({confirmation:'DELETE',userId:'victim'}))).status).toBe(200);expect(m.deleteUser).toHaveBeenCalledWith('verified-user');});
it('rejects missing confirmation',async()=>{expect((await POST(request({}))).status).toBe(400);expect(m.deleteUser).not.toHaveBeenCalled();});
it('rejects agent credentials',async()=>{expect((await POST(request(undefined,'axk_test'))).status).toBe(401);expect(m.deleteUser).not.toHaveBeenCalled();});
it('requires recent sign-in',async()=>{m.getUser.mockResolvedValue({data:{user:{id:'u',last_sign_in_at:'2020-01-01'}}});expect((await POST(request())).status).toBe(403);expect(m.deleteUser).not.toHaveBeenCalled();});
it('blocks retained records',async()=>{m.rpc.mockResolvedValue({data:false});expect((await POST(request())).status).toBe(409);expect(m.deleteUser).not.toHaveBeenCalled();});
it('fails closed without deployed guard',async()=>{m.rpc.mockResolvedValue({error:{message:'missing function'}});expect((await POST(request())).status).toBe(503);expect(m.deleteUser).not.toHaveBeenCalled();});
it('never reports success after provider failure',async()=>{m.deleteUser.mockResolvedValue({error:{message:'constraint'}});expect((await POST(request())).status).toBe(409);});

it('queues retained-record deletion for the verified caller without deleting or overwriting status',async()=>{
 m.rpc.mockResolvedValue({data:false});
 const response=await POST(request({confirmation:'DELETE',requestVersion:2,userId:'victim'}));
 expect(response.status).toBe(202);expect(await response.json()).toMatchObject({ok:true,status:'requested'});
 expect(m.from).toHaveBeenCalledWith('account_deletion_requests');
 expect(m.upsert).toHaveBeenCalledWith({user_id:'verified-user'},{onConflict:'user_id',ignoreDuplicates:true});
 expect(m.deleteUser).not.toHaveBeenCalled();
});
it('does not acknowledge a failed deletion queue write',async()=>{
 m.rpc.mockResolvedValue({data:false});m.upsert.mockResolvedValue({error:{message:'offline'}});
 expect((await POST(request({confirmation:'DELETE',requestVersion:2}))).status).toBe(503);
 expect(m.deleteUser).not.toHaveBeenCalled();
});
it('identifies manual Apple authorization removal only after completed deletion',async()=>{
 m.getUser.mockResolvedValue({data:{user:{id:'verified-user',last_sign_in_at:new Date().toISOString(),identities:[{provider:'apple'}]}}});
 expect(await (await POST(request())).json()).toMatchObject({status:'deleted',appleDisconnectRequired:true});
});
it.each([{subscription_id:'sub_1',attempt:null},{subscription_id:null,attempt:'a1'}])('keeps an account with an Agency plan or pending checkout',async plan=>{
 m.plan.mockResolvedValue(plan);
 expect((await POST(request({confirmation:'DELETE',requestVersion:2}))).status).toBe(409);
 expect(m.plan).toHaveBeenCalledWith(expect.anything(),'profile_id','profile');
 expect(m.deleteUser).not.toHaveBeenCalled();expect(m.upsert).not.toHaveBeenCalled();
});
it('fails closed when the plan cannot be read',async()=>{
 m.plan.mockRejectedValue(new Error('offline'));
 expect((await POST(request())).status).toBe(503);expect(m.deleteUser).not.toHaveBeenCalled();
});
