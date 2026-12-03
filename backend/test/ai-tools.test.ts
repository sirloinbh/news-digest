import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tools } from '../src/ai-tools.js';

// The AI tools of the app (#1355, ADR-0017): read-only, named <verb>_<noun>, with inputs shared-ai can list as JSON Schema.

test('the app serves four read tools with unique snake_case names', () => {
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    'list_job_postings',
    'list_security_alerts',
    'list_top_stories',
    'today_summary',
  ]);
  assert.ok(tools.every((tool) => tool.access === 'read' && tool.action === 'read'));
  assert.ok(tools.every((tool) => /^[a-z]+(_[a-z]+)+$/.test(tool.name)));
});

test('every input has defaults, bounds and a JSON Schema', async () => {
  for (const tool of tools) {
    const schema = tool.input['~standard'].jsonSchema?.input({ target: 'draft-2020-12' });
    assert.ok(schema, `${tool.name} has no JSON Schema`);
    // An empty call is valid: every field has a default.
    const parsed = await tool.input['~standard'].validate({});
    assert.equal(parsed.issues, undefined, tool.name);
  }
  const stories = tools.find((tool) => tool.name === 'list_top_stories')!;
  assert.deepEqual((await stories.input['~standard'].validate({})).issues, undefined);
  assert.ok((await stories.input['~standard'].validate({ limit: 31 })).issues);
  assert.ok((await stories.input['~standard'].validate({ topic: 'jobs' })).issues);
  const postings = tools.find((tool) => tool.name === 'list_job_postings')!;
  assert.ok((await postings.input['~standard'].validate({ limit: 0 })).issues);
});
