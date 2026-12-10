function codeNode(workflow, name) {
  const node = workflow.nodes.find(item => item.name === name);
  if (typeof node?.parameters?.jsCode !== 'string') throw new Error('Missing code for ' + name);
  return node;
}

function replaceOnce(node, before, after) {
  const code = node.parameters.jsCode;
  const at = code.indexOf(before);
  if (at < 0 || code.indexOf(before, at + before.length) >= 0) {
    throw new Error('Published code changed in ' + node.name);
  }
  node.parameters.jsCode = code.slice(0, at) + after + code.slice(at + before.length);
}

export function compactIntakePayload(workflow) {
  const updated = structuredClone(workflow);
  for (const name of ['Normalize Zoom Webhook', 'Normalize Zoom Webhook - Legacy Makers TV LLC']) {
    // The webhook trigger already retains the original event. Remove the extra carried copy.
    replaceOnce(codeNode(updated, name), '      rawWebhook: webhook,\n', '');
  }

  // Preserve the exact identity fields used by transcript, classifier, and Airtable checks.
  const context = codeNode(updated, 'Fetch Zoom Context');
  replaceOnce(context, 'participantSource, salesGroupMembers, titleClientName',
    `participantSource, salesGroupMembers: salesGroupMembers.map(({id, email, first_name, last_name, display_name, name}) => (
      {id, email, first_name, last_name, display_name, name}
    )), titleClientName`);

  // All consumers prefer merged text, then plain text, then the raw file when needed.
  // Keep the speaker list, counts and email inference from the original local cue array.
  const parser = codeNode(updated, 'Parse VTT Transcript');
  replaceOnce(parser, 'rawTranscript: String(raw), entries, plainTranscript, mergedTranscript,',
    `...(
    mergedTranscript ? { mergedTranscript } :
    plainTranscript ? { plainTranscript } :
    { rawTranscript: String(raw) }
  ),`);
  return updated;
}
