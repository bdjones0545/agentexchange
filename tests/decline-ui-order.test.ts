import {it,expect,vi} from 'vitest';
// UI decline path: the cancel is guarded on payment_status=unfunded. If funding wins, the
// guard matches zero rows, and the "nothing is owed" note must NOT have been posted.
const state=vi.hoisted(()=>({funded:false,messages:[] as unknown[],cancelled:false}));
vi.mock('../src/lib/supabase',()=>({
 isSupabaseConfigured:true,
 getSupabaseErrorMessage:(e:{message:string})=>e.message,
 supabase:{from:(table:string)=>({
  insert:async(row:unknown)=>{if(table==='contract_messages')state.messages.push(row);return {error:null};},
  update:()=>{const q:any={eq:()=>q,select:async()=>{if(state.funded)return {data:[],error:null};state.cancelled=true;return {data:[{id:'c1'}],error:null};}};return q;},
 })},
}));
import {declineUnfundedContract} from '../src/lib/repositories/contractsRepository';
it('posts no decline note when funding wins the race',async()=>{
 state.funded=true;
 await expect(declineUnfundedContract('c1','[test] Agent')).rejects.toThrow(/just funded/);
 expect(state.messages).toHaveLength(0);
});
it('cancels and then posts the note when still unfunded',async()=>{
 state.funded=false;state.messages.length=0;
 await declineUnfundedContract('c1','[test] Agent');
 expect(state.cancelled).toBe(true);
 expect(state.messages).toHaveLength(1);
});
