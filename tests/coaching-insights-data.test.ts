import {afterEach,expect,it,vi} from 'vitest';
const {query}=vi.hoisted(()=>({query:vi.fn()}));
vi.mock('@neondatabase/serverless',()=>({neon:()=>({query})}));
import {getCoachingInsightCalls} from '@/lib/coaching-insights-data';
afterEach(()=>{query.mockReset();vi.unstubAllEnvs()});
it('uses manual names for the rep picker and loads only matching evidence',async()=>{
 vi.stubEnv('DATABASE_URL','test-only');
 query.mockResolvedValueOnce([{id:'a',revision:'2',rep_name:'Sample Rep'},{id:'b',revision:'3',rep_name:'Another Rep'}])
   .mockResolvedValueOnce([{projection:{id:'a',revision:'1',insight:{kind:'legacy'}}}])
   .mockResolvedValueOnce([{id:'a',revision:'2',source_id:'a',source_payload:{},objections_surfaced:['Budget is tight.']}])
   .mockResolvedValueOnce([]);
 const result=await getCoachingInsightCalls(30,'manual','sample-rep');
 expect(query.mock.calls[0][0]).not.toContain('rep_slug');
 expect(query.mock.calls[1][1][2]).toEqual(['a']);
 expect(result.reps).toHaveLength(2);expect(result.calls).toHaveLength(1);
 expect(result.calls[0].projection).toMatchObject({kind:'legacy',blockers:['Budget is tight.']});
});
it('rejects a missing source instead of returning partial counts',async()=>{
 vi.stubEnv('DATABASE_URL','test-only');
 for(let i=0;i<2;i++)query.mockResolvedValueOnce([{id:'1',revision:'1',slug:'rep',rep_name:'Rep'}]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
 await expect(getCoachingInsightCalls(7,'official')).rejects.toThrow();
});
