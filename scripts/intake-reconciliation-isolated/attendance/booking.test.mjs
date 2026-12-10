import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateBookedAttendance } from './booking.mjs';
import { exactTrackerDecision, projectTrackerHistory, simulateManagerAlert } from './downstream.mjs';

const at = (hour, minutes=0) => `2026-12-08T${String(hour).padStart(2,'0')}:${String(minutes).padStart(2,'0')}:00Z`;
const rep = (key,effectiveAt=at(17), bookingId='booking') => ({
  bookingId,effectiveAt,repKey:key,verified:true,rep:{zoomUserId:key},
});
const room = (id,accountId='main') => ({occurrenceUuid:id,accountId,bookingId:'booking',verified:true});
const book = {
  id:'booking', verifiedSalesAppointment:true, assignmentHistoryComplete:true, status:'active',
  assignmentHistory:[rep('original')], roomHistoryComplete:true, rooms:[room('primary')],
  startsAt:at(18),endsAt:at(18,30),prospect:{email:'cast@example.com'},
};
const attendee = who => ({
  ...(who==='cast'?{email:'cast@example.com'}:{zoomUserId:who}),
  joinedAt:at(18,1),leftAt:at(18,15),
});
const report = (r, attendees) => ({...r, complete:true,final:true,retrievedAt:at(19),attendees});

test('reassigned appointment uses effective assignment, regardless of CRM contact owner', () => {
  const booking = {...book, assignmentHistory:[rep('original'),rep('replacement',at(17,30)),rep('contact-owner',at(17,40),'contact')]};
  const decision=evaluateBookedAttendance(booking,[report(room('primary'),[attendee('cast'),attendee('replacement')])]);
  assert.equal(decision.assignedRepKey,'replacement');
  assert.equal(decision.managerAlert,false);
  const noShow=evaluateBookedAttendance(booking,[report(room('primary'),[attendee('cast')])]);
  assert.equal(noShow.assignedRepKey,'replacement');
  assert.equal(noShow.managerAlert,true);
});

test('open ownership conflict, active-window transfers and superseded appointments hold or suppress', () => {
  const reports=[report(room('primary'),[attendee('cast')])];
  assert.equal(evaluateBookedAttendance({...book,openAssignmentConflict:true},reports).managerAlert,false);
  assert.equal(evaluateBookedAttendance({...book,status:'superseded'},reports).status,'no_alert');
  assert.equal(evaluateBookedAttendance({...book,assignmentHistory:[rep('original'),rep('new',at(18,3))]},reports).reason,'mid_appointment_reassignment');
  assert.equal(evaluateBookedAttendance({...book,assignmentHistory:[rep('original'),rep('new')]},reports).reason,'ambiguous_assigned_rep');
});

test('confirmed related alternate room with assigned rep vetoes alert even across workspaces', () => {
  const rooms=[room('primary'),room('alternate','legacy')];
  const reports=[report(rooms[0],[attendee('cast')]),report(rooms[1],[attendee('cast'),attendee('original')])];
  const result=evaluateBookedAttendance({...book,rooms},reports);
  assert.equal(result.managerAlert,false);
  assert.equal(result.status,'rep_joined_late');
  assert.equal(evaluateBookedAttendance({...book,rooms},reports.slice(0,1)).managerAlert,false);
  assert.equal(evaluateBookedAttendance({...book,rooms,roomHistoryComplete:false},reports).managerAlert,false);
});

test('the same guest key in a different room does not identify a prospect', () => {
  const rooms=[{...room('primary'),verifiedProspectGuestKeys:['local-20']},room('other','legacy')];
  const reports=[report(rooms[0],[]),report(rooms[1],[{...attendee('unknown'),zoomUserId:undefined,verifiedGuestKey:'local-20'}])];
  assert.equal(evaluateBookedAttendance({...book,rooms,prospect:{}},reports).reason,'prospect_presence_unverified');
});

test('both alert paths require the same verified receipt and dedupe the same booked occurrence', () => {
  const reports=[report(room('primary'),[attendee('cast')])];
  const seen=new Set();
  const dry=(call, booking=book, roomReports=reports, sink=seen)=>
    simulateManagerAlert(call,booking,roomReports,sink,evaluateBookedAttendance);
  const first=dry('Call 1');
  assert.equal(first.branch,'upstream_call_1');
  assert.equal(first.action,'would_alert');
  assert.equal(dry('Call 2+').action,'duplicate');
  const later=dry('Call 2+',book,reports,new Set());
  assert.equal(later.branch,'post_coaching_call_2_plus');
  assert.equal(later.action,'would_alert');
  const present=[report(room('primary'),[attendee('cast'),attendee('original')])];
  assert.equal(dry('Call 1',book,present).action,'held');
  assert.equal(dry('Call 2+',book,present).action,'held');
  assert.equal(dry('Call 2+',{...book,roomHistoryComplete:false}).action,'held');
});

test('exact consumer independently validates second and projects first-appointment history safely', () => {
  const firstClose={route:'call_2_plus',oneCallClose:true,exactSequence:'first'};
  const unknown={route:'call_2_plus',oneCallClose:false,exactSequence:'unknown'};
  assert.equal(exactTrackerDecision(firstClose,true),'ineligible');
  assert.equal(exactTrackerDecision({...unknown,exactSequence:'later'},true),'ineligible');
  assert.equal(exactTrackerDecision(unknown,false),'verify_exact_second');
  assert.equal(exactTrackerDecision(unknown,true),'eligible_after_tracker_checks');
  const officialRow={'Call #':'Call 2+'};
  assert.equal(projectTrackerHistory(officialRow,firstClose)['Call #'],'Call 1');
  assert.equal(officialRow['Call #'],'Call 2+');
});
