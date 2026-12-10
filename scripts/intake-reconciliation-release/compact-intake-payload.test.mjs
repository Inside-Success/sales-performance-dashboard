import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {compactIntakePayload} from './compact-intake-payload.mjs';

const snapshot = process.env.MAGIC_MIKE_COMPACTION_BASELINE;

test('compact intake preserves the active graph, transcript preference and actual fallback paths', {skip: !snapshot}, () => {
  const before = JSON.parse(readFileSync(snapshot, 'utf8')).activeVersion;
  const after = compactIntakePayload(before);
  const node = (graph, name) => graph.nodes.find(item => item.name === name);
  assert.deepEqual(after.connections, before.connections);
  const changed = after.nodes.filter(item => item.parameters.jsCode !== node(before, item.name).parameters.jsCode);
  assert.deepEqual(changed.map(item => item.name).sort(), [
    'Fetch Zoom Context', 'Normalize Zoom Webhook', 'Normalize Zoom Webhook - Legacy Makers TV LLC',
    'Parse VTT Transcript',
  ]);
  const source = {automationKey: 'fixture', repEmail: 'rep@example.com',
    salesGroupMembers: [{email: 'teammate@example.com'}]};
  const code = graph => new Function('$input', '$', node(graph, 'Parse VTT Transcript').parameters.jsCode);
  const run = (graph, input) => code(graph)({all: () => [{json: {data: input}}]},
    () => ({itemMatching: () => ({json: source})}))[0].json;
  const vtt = 'WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nRep: First line teammate@example.com\n\n' +
    '00:00:05.000 --> 00:00:07.000\nRep: Second line\n\n00:00:07.000 --> 00:00:13.000\nGuest: guest@example.net';
  for (const input of [vtt, 'WEBVTT\n\nNOTE no usable cues']) {
    const previous = run(before, input);
    const current = run(after, input);
    assert.equal(current.mergedTranscript || current.plainTranscript, previous.mergedTranscript || previous.plainTranscript || undefined);
    assert.equal(current.mergedTranscript || current.plainTranscript || current.rawTranscript,
      previous.mergedTranscript || previous.plainTranscript || previous.rawTranscript);
    for (const field of ['speakerList','totalTranscriptLines','clientEmail','clientEmailSource','transcriptEmails']) {
      assert.deepEqual(current[field], previous[field]);
    }
    assert.equal(Object.hasOwn(current,'entries'),false);
    assert.ok(Buffer.byteLength(JSON.stringify(current)) < Buffer.byteLength(JSON.stringify(previous)));
  }
});
