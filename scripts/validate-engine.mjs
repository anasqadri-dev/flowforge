import assert from 'node:assert/strict';
import { runWorkflow } from '../src/js/core/engine.js';

const events = [];
globalThis.document = {
  dispatchEvent(event) {
    events.push({ type: event.type, detail: event.detail });
    return true;
  }
};

function node(id, type, config = {}) {
  return { id, type, x: 0, y: 0, config };
}
function edge(from, to, branch = null, sourceHandle = null) {
  return { id: `${from}-${to}`, from, to, ...(branch ? { branch } : {}), ...(sourceHandle ? { sourceHandle } : {}) };
}

// Regression: the same in-memory workflow must be executable repeatedly
// without a page reload, with a fresh run ID and a fresh step event stream.
const repeatableNodes = [
  node('start', 'Manual Start'),
  node('log', 'Write to Log', { message: 'Run completed visibly' })
];
const repeatableEdges = [edge('start', 'log')];
const repeatedRuns = [];
for (let index = 0; index < 3; index++) {
  repeatedRuns.push(await runWorkflow(repeatableNodes, repeatableEdges, {}, {
    workflowId: 'repeatable-workflow',
    workflowName: 'Repeated Execution Regression'
  }));
}
assert.deepEqual(repeatedRuns.map(run => run.status), ['success', 'success', 'success']);
assert.equal(new Set(repeatedRuns.map(run => run.id)).size, 3, 'Every run must receive a unique ID');
assert.ok(repeatedRuns.every(run => run.steps.length === 2), 'Every run must execute the complete path');
assert.ok(repeatedRuns.every(run => run.steps[1].output.message === 'Run completed visibly'));
assert.equal(events.filter(event => event.type === 'flowforge:step-started').length, 6);
assert.equal(events.filter(event => event.type === 'flowforge:step-completed').length, 6);

// Regression: only the selected Condition branch is executed.
for (const [flag, expectedMessage] of [['yes', 'true path'], ['no', 'false path']]) {
  const conditionNodes = [
    node('start', 'Manual Start'),
    node('condition', 'Condition', { left: '{{flag}}', operator: '==', right: 'yes' }),
    node('true-log', 'Write to Log', { message: 'true path' }),
    node('false-log', 'Write to Log', { message: 'false path' })
  ];
  const conditionEdges = [
    edge('start', 'condition'),
    edge('condition', 'true-log', 'true', 'output_1'),
    edge('condition', 'false-log', 'false', 'output_2')
  ];
  const result = await runWorkflow(conditionNodes, conditionEdges, { flag });
  assert.equal(result.status, 'success');
  const executedMessages = result.steps
    .filter(step => step.type === 'Write to Log')
    .map(step => step.output.message);
  assert.deepEqual(executedMessages, [expectedMessage]);
}

// Regression: loop body steps execute in every iteration and continuation
// executes once after the loop.
const loopNodes = [
  node('start', 'Manual Start'),
  node('loop', 'Loop', { count: 3, bodyNodeIds: ['body'] }),
  node('body', 'Write to Log', { message: 'iteration output' }),
  node('after', 'Write to Log', { message: 'after loop' })
];
const loopResult = await runWorkflow(loopNodes, [
  edge('start', 'loop'),
  edge('loop', 'body'),
  edge('loop', 'after'),
  edge('body', 'after')
]);
assert.equal(loopResult.status, 'success', loopResult.error);
assert.equal(loopResult.steps.filter(step => step.nodeId === 'body').length, 3);
assert.deepEqual(
  loopResult.steps.filter(step => step.nodeId === 'body').map(step => step.iteration),
  [1, 2, 3]
);
assert.equal(loopResult.steps.filter(step => step.nodeId === 'after').length, 1);


 // Regression: connected node outputs flow automatically through the file
 // read -> filter -> create file -> log pipeline without UUID placeholders.
const filePipeline = [
  node('start', 'Manual Start'),
  node('read', 'Read File'),
  node('filter', 'Filter Array', { path: 'department', operator: '==', value: 'SE' }),
  node('create', 'Create File', { filename: 'filtered-students.json' }),
  node('log', 'Write to Log')
];
const filePipelineResult = await runWorkflow(filePipeline, [
  edge('start', 'read'),
  edge('read', 'filter'),
  edge('filter', 'create'),
  edge('create', 'log')
], {
  __selectedFileName: 'students.json',
  __selectedFileText: JSON.stringify([
    { name: 'Ali', department: 'SE' },
    { name: 'Sara', department: 'CS' },
    { name: 'Ahmed', department: 'SE' }
  ])
});
assert.equal(filePipelineResult.status, 'success', filePipelineResult.error);
assert.deepEqual(filePipelineResult.steps.find(step => step.nodeId === 'filter').output.items.map(item => item.name), ['Ali', 'Ahmed']);
const createdFile = filePipelineResult.steps.find(step => step.nodeId === 'create').output;
assert.equal(createdFile.filename, 'filtered-students.json');
assert.deepEqual(JSON.parse(createdFile.content).map(item => item.name), ['Ali', 'Ahmed']);
const pipelineLog = filePipelineResult.steps.find(step => step.nodeId === 'log').output.message;
assert.match(pipelineLog, /filtered-students\.json/);
assert.match(pipelineLog, /Ali/);

// Plain-text files are treated as one item per line by Filter Array.
const textPipeline = [
  node('start', 'Manual Start'),
  node('read', 'Read File'),
  node('filter', 'Filter Array', { operator: 'contains', value: 'keep' })
];
const textPipelineResult = await runWorkflow(textPipeline, [
  edge('start', 'read'), edge('read', 'filter')
], { __selectedFileText: 'keep this\ndiscard this\nkeep that' });
assert.equal(textPipelineResult.status, 'success', textPipelineResult.error);
assert.deepEqual(textPipelineResult.steps.at(-1).output.items, ['keep this', 'keep that']);

// Invalid graphs must fail cleanly instead of leaving a run in a stale state.
const invalid = await runWorkflow([node('action', 'Write to Log', { message: 'no trigger' })], []);
assert.equal(invalid.status, 'error');
assert.match(invalid.error, /exactly one start node/i);

console.log('Validated repeated runs, fresh execution events, Condition branching, Loop iterations, and invalid-graph handling.');
