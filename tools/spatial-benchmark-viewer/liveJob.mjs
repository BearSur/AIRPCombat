// 服务端快照与网页增量共用这份逻辑。只保留正在运行的题和最后完成的一题。
export function createJob(config = null, totalTasks = 0) {
    return {
        status: config ? 'running' : 'idle',
        runId: null, runDir: null, config, totalTasks,
        startedAt: config ? new Date().toISOString() : null, finishedAt: null,
        completedTasks: 0, passedTasks: 0, activeTasks: [], lastTask: null,
        recentResults: [], summary: null, error: null,
    };
}

export function applyRunEvent(job, event) {
    if (event.type === 'run_start') {
        job.runId = event.runId;
        job.runDir = event.runDir;
        job.totalTasks = event.totalTasks;
        return;
    }
    if (job.runId !== event.runId) return;
    if (event.type === 'run_done' || event.type === 'run_error') {
        job.status = event.aborted ? 'aborted' : event.type === 'run_error' ? 'error' : 'done';
        job.finishedAt = new Date().toISOString();
        job.summary = event.summary ?? null;
        job.error = event.error ?? null;
        job.lastTask = job.activeTasks[0] ?? job.lastTask;
        job.activeTasks = [];
        return;
    }
    if (event.type === 'task_start') {
        job.activeTasks.push({
            ...event, startedMs: event.startedMs ?? Date.now(),
            thinkingText: '', replyText: '', toolEvents: [],
        });
        return;
    }

    const task = job.activeTasks.find(t => t.taskKey === event.taskKey);
    if (!task) return;
    if (event.type === 'thinking_delta') {
        task.thinkingText += event.delta;
    } else if (event.type === 'text_delta') {
        task.replyText += event.delta;
    } else if (event.type === 'tool_start') {
        task.toolEvents.push({ toolName: event.toolName, args: event.args, status: 'running' });
    } else if (event.type === 'tool_end') {
        const tool = task.toolEvents.findLast(t => t.toolName === event.toolName && t.status === 'running');
        if (tool) {
            tool.status = event.isError ? 'error' : 'done';
            tool.result = event.result;
            tool.durationMs = event.durationMs;
        }
    } else if (event.type === 'task_done') {
        job.activeTasks.splice(job.activeTasks.indexOf(task), 1);
        job.lastTask = task;
        job.completedTasks++;
        if (event.result.passed) job.passedTasks++;
        const { caseId, title, passed, hardValid, optimalHit, usage } = event.result;
        job.recentResults.unshift({
            taskKey: event.taskKey, caseId, title, passed, hardValid, optimalHit,
            durationMs: usage?.durationMs ?? 0, totalTokens: usage?.totalTokens ?? 0,
        });
        if (job.recentResults.length > 50) job.recentResults.length = 50;
    }
}

export function selectedTask(job, key) {
    return job?.activeTasks.find(t => t.taskKey === key) ?? job?.activeTasks[0] ?? job?.lastTask;
}
