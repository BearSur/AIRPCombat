import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRunEvent, createJob, selectedTask } from './liveJob.mjs';

test('并行增量、同名工具、重连快照、完成与中止按 taskKey 隔离', () => {
    let job = createJob({ concurrency: 2 }, 2);
    const emit = (type, taskKey, fields = {}) => applyRunEvent(job, { type, taskKey, runId: 'r', ...fields });
    emit('run_start', null, { totalTasks: 2 });
    for (const taskKey of ['a', 'b']) {
        emit('task_start', taskKey, { userPrompt: 'prompt-' + taskKey });
        emit('tool_start', taskKey, { toolName: 'query', args: taskKey });
    }
    emit('thinking_delta', 'a', { delta: 'a1' });
    emit('thinking_delta', 'b', { delta: 'b1' });
    emit('text_delta', 'b', { delta: 'B' });
    job = JSON.parse(JSON.stringify(job));
    emit('thinking_delta', 'a', { delta: 'a2' });
    emit('tool_end', 'b', { toolName: 'query', result: 'b-result' });
    assert.equal(selectedTask(job, 'a').thinkingText, 'a1a2');
    assert.equal(selectedTask(job, 'a').toolEvents[0].status, 'running');
    assert.equal(selectedTask(job, 'b').thinkingText, 'b1');
    assert.equal(selectedTask(job, 'b').toolEvents[0].result, 'b-result');
    assert.equal(selectedTask(job, 'b').userPrompt, 'prompt-b');
    emit('task_done', 'b', { result: { caseId: 'B', passed: true } });
    emit('task_done', 'b', { result: { caseId: 'B', passed: true } });
    emit('text_delta', 'b', { delta: 'late' });
    assert.equal(job.completedTasks, 1);
    assert.equal(job.passedTasks, 1);
    assert.equal(selectedTask(job, 'b').taskKey, 'a');
    assert.equal(selectedTask(job, 'a').replyText, '');
    emit('run_done', null, { aborted: true });
    assert.equal(job.activeTasks.length, 0);
    assert.equal(job.status, 'aborted');
});
