import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { reconcile }=vi.hoisted(()=>({reconcile:vi.fn()}));
vi.mock('../server/sellerBanks.js',()=>({checkSellerBanks:async()=>{}}));
vi.mock('../server/agencyCatalog.js',()=>({provisionAgency:async()=>{}}));
vi.mock('../server/agencyBilling.js',()=>({sweepAgency:async()=>{}}));
vi.mock('../server/config.js',()=>({readServerEnv:()=>({paymentsEnabled:true,appUrl:'https://example.test'})}));
const { holds,rpc }=vi.hoisted(()=>({holds:vi.fn(),rpc:vi.fn()}));
vi.mock('../server/service.js',()=>({serviceClient:()=>({rpc})}));
vi.mock('../server/buyerHolds.js',()=>({sweepBuyerHolds:holds}));
vi.mock('../server/ledger.js',()=>({supabaseLedger:()=>({})}));
vi.mock('../server/moneyOperations.js',()=>({operationStore:()=>({})}));
vi.mock('../server/stripe.js',()=>({realStripe:()=>({})}));
vi.mock('../server/connect.js',()=>({sellerGateway:()=>({})}));
vi.mock('../server/reconcile.js',()=>({reconcileMoney:reconcile}));
const { heartbeat }=vi.hoisted(()=>({heartbeat:vi.fn()}));
vi.mock('../server/reconciliationHeartbeat.js',()=>({reportReconciliationHeartbeat:heartbeat}));
import { GET } from '../api/reconcile-payments';

describe('payment reconciliation monitoring',()=>{
  beforeEach(()=>{vi.stubEnv('CRON_SECRET','test-only-secret');vi.spyOn(console,'info').mockImplementation(()=>{});vi.spyOn(console,'error').mockImplementation(()=>{});reconcile.mockReset();heartbeat.mockReset();holds.mockReset().mockResolvedValue({checked:0,failed:0});rpc.mockReset().mockResolvedValue({error:null});});
  afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
  const request=()=>new Request('https://example.test/api/reconcile-payments',{headers:{authorization:'Bearer test-only-secret'}});
  const healthy={replayed:0,transfers:0,checked:1,failed:0,needsReview:0,autoReleased:0,attention:0};
  it('rejects unauthorized callers before touching money',async()=>{
    expect((await GET(new Request('https://example.test/api/reconcile-payments'))).status).toBe(401);
    expect(reconcile).not.toHaveBeenCalled();
  });
  it('returns success for a healthy run',async()=>{
    reconcile.mockResolvedValue(healthy);
    const response=await GET(request());expect(response.status).toBe(200);expect(await response.json()).toEqual({ok:true,...healthy});
    expect(heartbeat).toHaveBeenCalledExactlyOnceWith(true,healthy);
  });
  it.each([{failed:1},{needsReview:1},{attention:1}])('makes unresolved work visible to HTTP monitors: %j',async patch=>{
    reconcile.mockResolvedValue({...healthy,...patch});
    const response=await GET(request());expect(response.status).toBe(503);expect(response.headers.get('cache-control')).toBe('no-store');
    expect(console.error).toHaveBeenCalled();expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('test-only-secret');
    expect(heartbeat).toHaveBeenCalledExactlyOnceWith(false,{...healthy,...patch});
  });
  it('reports an assistant payment that cannot be settled, and still answers when that sweep breaks',async()=>{
    reconcile.mockImplementation(async()=>({...healthy}));
    holds.mockResolvedValue({checked:1,failed:1});
    expect((await GET(request())).status).toBe(503);
    holds.mockRejectedValue(new Error('private-cardholder@example.test'));
    const response=await GET(request());expect(response.status).toBe(503);
    expect(heartbeat).toHaveBeenLastCalledWith(false,{...healthy,failed:1});
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('private-cardholder');
  });
  it('tidies up assistant connections, and a missing migration is not a fault',async()=>{
    reconcile.mockResolvedValue({...healthy});
    rpc.mockResolvedValue({error:{code:'PGRST202'}});
    expect((await GET(request())).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith('assistant_tidy');expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('assistant_tidy');
  });
  it('does not expose provider errors in logs or responses',async()=>{
    reconcile.mockRejectedValue(new Error('private-cardholder@example.test'));
    const response=await GET(request());expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('private-cardholder');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('private-cardholder');
    expect(heartbeat).toHaveBeenCalledExactlyOnceWith(false,{runnerFailed:1});
  });
  it('sends no heartbeat for an unauthorized caller',async()=>{
    vi.stubEnv('CRON_SECRET','');
    expect((await GET(request())).status).toBe(401);expect(heartbeat).not.toHaveBeenCalled();
  });
});
