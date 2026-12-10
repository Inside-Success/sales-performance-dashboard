import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyRepAttendance } from './attendance.mjs';

const at = minute => `2026-12-08T18:${String(minute).padStart(2, '0')}:00Z`;
const planned = {verifiedSalesAppointment:true,accountId:'workspace',occurrenceUuid:'occurrence',
  startsAt:at(0),endsAt:at(30), assignedRep:{zoomUserId:'rep'},prospect:{email:'prospect@example.com'}};
const prospect = {email:'prospect@example.com',joinedAt:at(1),leftAt:at(15)};
const rep = {zoomUserId:'rep',joinedAt:at(0),leftAt:at(20)};
const bot = {verifiedBot:true,joinedAt:at(0),leftAt:at(15)};
const unknown = {joinedAt:at(2),leftAt:at(14),name:'iPhone'};
const report = attendees => ({accountId:'workspace',occurrenceUuid:'occurrence',final:true,complete:true,retrievedAt:at(35),attendees});
const verify = (attendees, overrides={}) => verifyRepAttendance({ ...planned, ...overrides }, report(attendees));

test('confirms a verified prospect attendance with no rep despite a verified bot', () => {
  const result=verify([prospect,bot]);
  assert.equal(result.status,'rep_no_show_confirmed');
  assert.equal(result.managerAlert,true);
});
test('different guest evidence paths preserve confirmed attendance', () => {
  const guest={...prospect,email:null,verifiedGuestKey:'meeting-local-guest'};
  assert.equal(verify([guest],{prospect:{verifiedGuestKeys:['meeting-local-guest']}}).managerAlert,true);
  assert.equal(verify([guest]).managerAlert,false);
});
test('registered rep join vetoes alert even if late or after prospect left', () => {
  assert.equal(verify([prospect,rep]).status,'rep_joined');
  assert.equal(verify([prospect,{...rep,joinedAt:at(5)}]).status,'rep_joined_late');
  assert.equal(verify([prospect,{...rep,joinedAt:at(17)}]).status,'rep_joined_after_prospect_left');
});
test('rejoins retain the earliest verified rep presence', () => {
  assert.equal(verify([prospect,{...rep,joinedAt:at(7)}, {...rep,leftAt:at(3)}]).status,'rep_joined');
});
test('prospect absent, waiting room only, unknown device, or substitute cannot create rep alert', () => {
  assert.equal(verify([bot]).reason,'prospect_presence_unverified');
  assert.equal(verify([{...prospect,waitingRoomOnly:true}]).managerAlert,false);
  assert.equal(verify([prospect,unknown]).reason,'unresolved_attendee_identity');
  assert.equal(verify([prospect,{...unknown,verifiedSubstitute:true}]).reason,'covered_by_substitute');
  assert.equal(verify([{...prospect,leftAt:at(1)}]).managerAlert,false);
});
test('calendar identity and exact, complete, final report are mandatory', () => {
  assert.equal(verify([prospect],{verifiedSalesAppointment:false}).managerAlert,false);
  assert.equal(verify([prospect],{startsAt:at(16)}).managerAlert,false);
  assert.equal(verifyRepAttendance(planned,{...report([prospect]),occurrenceUuid:'different'}).managerAlert,false);
  assert.equal(verifyRepAttendance(planned,{...report([prospect]),accountId:'different'}).managerAlert,false);
  assert.equal(verifyRepAttendance(planned,{...report([prospect]),complete:false}).managerAlert,false);
  assert.equal(verifyRepAttendance(planned,{...report([prospect]),final:false}).managerAlert,false);
});

test('no alert before the appointment window settles or after ambiguous rep connection telemetry', () => {
  assert.equal(verifyRepAttendance(planned,{...report([prospect]),retrievedAt:at(20)}).reason,'appointment_window_not_settled');
  assert.equal(verify([prospect,{...rep,leftAt:rep.joinedAt}]).reason,'rep_connection_unclear');
});

test('a room visit before the prospect arrived is recorded without claiming joint attendance', () => {
  const result=verify([prospect,{...rep,joinedAt:'2026-12-08T17:55:00Z',leftAt:at(1)}]);
  assert.equal(result.status,'rep_left_before_prospect');
  assert.equal(result.managerAlert,false);
});

test('verified rep attendance vetoes absence even when the prospect identity has not resolved', () => {
  assert.equal(verify([rep],{prospect:{}}).status,'rep_joined');
  assert.equal(verify([prospect],{prospect:{}}).managerAlert,false);
});
