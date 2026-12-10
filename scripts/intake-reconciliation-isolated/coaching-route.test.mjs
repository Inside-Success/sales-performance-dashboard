import assert from 'node:assert/strict';
import {test} from 'node:test';
import {proposeCoachingRoute} from './coaching-route.mjs';

const isolated = '[00:00:02.000] Cast: Hello. Is anyone there?';
const dialogue = isolated + '\n[00:00:09.000] Rep: I can hear you.';
test('single-cue model rejection stays visible for review without asserting a rep no-show',()=>{
  assert.equal(proposeCoachingRoute({isSalesCall:false,decisionCategory:'not_sales'},isolated),'review');
  assert.equal(proposeCoachingRoute({isSalesCall:true,decisionCategory:'sales_rep_no_show',
    callNumber:'Call 2+',attendanceStatus:'rep_no_show'},isolated),'review');
});
test('the shadow retains exclusions and established coaching stage and does not infer missing stage',()=>{
  assert.equal(proposeCoachingRoute({isSalesCall:false,decisionCategory:'training_or_roleplay'},dialogue),'excluded');
  const normal={isSalesCall:true,decisionCategory:'valid_sales_call',attendanceStatus:'normal'};
  assert.equal(proposeCoachingRoute({...normal,callNumber:'Call 2+'},dialogue),'call_2_plus');
  assert.equal(proposeCoachingRoute(normal,dialogue),'review');
  assert.equal(proposeCoachingRoute({...normal,callNumber:'Call 1'},isolated),'review');
});
