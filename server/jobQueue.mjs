/**
 * OpenStudio — Global Async Batch Job Queue (`server/jobQueue.mjs`)
 *
 * Pure Node 22 ESM module with zero third-party dependencies.
 * Manages concurrent background production jobs (batch keyframe generation,
 * batch video generation, full-episode TTS dubbing) with:
 *   - Configurable concurrency limit (default 2)
 *   - Per-item status tracking (`queued` | `running` | `done` | `error` | `cancelled`)
 *   - Single-item retry & whole-job cancellation
 *   - Live change listener hook for SSE broadcast
 */

export function createBatchJobQueue({ concurrency = 2, onUpdate = null } = {}) {
  const maxConcurrency = Math.max(1, Math.min(8, Number(concurrency) || 2));
  const jobs = new Map();
  const runners = new Map();
  let activeCount = 0;

  const notify = (job) => {
    if (typeof onUpdate === 'function') {
      try {
        onUpdate(serializeJob(job));
      } catch {
        // ignore listener errors
      }
    }
  };

  function serializeJob(job) {
    const items = job.items.map((it) => ({
      id: it.id,
      label: it.label,
      shotId: it.shotId || null,
      status: it.status,
      error: it.error || '',
      previewUrl: it.previewUrl || '',
      attempts: it.attempts || 0,
    }));
    const doneCount = items.filter((i) => i.status === 'done').length;
    const errorCount = items.filter((i) => i.status === 'error').length;
    const runningCount = items.filter((i) => i.status === 'running').length;
    const queuedCount = items.filter((i) => i.status === 'queued').length;
    return {
      id: job.id,
      title: job.title,
      kind: job.kind,
      episodeId: job.episodeId || '',
      status: job.status,
      total: items.length,
      doneCount,
      errorCount,
      runningCount,
      queuedCount,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      items,
    };
  }

  function recomputeJobStatus(job) {
    job.updatedAt = new Date().toISOString();
    if (job.cancelled) {
      job.status = 'cancelled';
      return;
    }
    const hasActive = job.items.some((i) => i.status === 'queued' || i.status === 'running');
    if (hasActive) {
      job.status = 'running';
      return;
    }
    const hasError = job.items.some((i) => i.status === 'error');
    const hasDone = job.items.some((i) => i.status === 'done');
    job.status = hasError ? (hasDone ? 'partial' : 'failed') : 'done';
  }

  function pump() {
    while (activeCount < maxConcurrency) {
      let nextJob = null;
      let nextItem = null;
      for (const job of jobs.values()) {
        if (job.cancelled) continue;
        const found = job.items.find((i) => i.status === 'queued');
        if (found) {
          nextJob = job;
          nextItem = found;
          break;
        }
      }
      if (!nextJob || !nextItem) break;

      const runner = runners.get(nextJob.id);
      if (typeof runner !== 'function') {
        nextItem.status = 'error';
        nextItem.error = '缺少任务执行器';
        recomputeJobStatus(nextJob);
        notify(nextJob);
        continue;
      }

      activeCount += 1;
      nextItem.status = 'running';
      nextItem.attempts = (nextItem.attempts || 0) + 1;
      nextItem.error = '';
      recomputeJobStatus(nextJob);
      notify(nextJob);

      Promise.resolve()
        .then(() => runner(nextItem, nextJob))
        .then((res) => {
          if (nextJob.cancelled) {
            nextItem.status = 'cancelled';
          } else {
            nextItem.status = 'done';
            nextItem.previewUrl = res?.previewUrl || '';
          }
        })
        .catch((err) => {
          nextItem.status = nextJob.cancelled ? 'cancelled' : 'error';
          nextItem.error = err?.message || String(err || '执行失败');
        })
        .finally(() => {
          activeCount = Math.max(0, activeCount - 1);
          recomputeJobStatus(nextJob);
          notify(nextJob);
          pump();
        });
    }
  }

  function enqueue({ title, kind = 'batch', episodeId = '', items = [], runner }) {
    const id = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const job = {
      id,
      title: String(title || '批量任务'),
      kind,
      episodeId,
      status: 'queued',
      cancelled: false,
      createdAt: now,
      updatedAt: now,
      items: (Array.isArray(items) ? items : []).map((it, idx) => ({
        id: String(it.id || `${id}_i${idx + 1}`),
        label: String(it.label || `任务 #${idx + 1}`),
        shotId: it.shotId || null,
        payload: it.payload || it,
        status: 'queued',
        error: '',
        previewUrl: '',
        attempts: 0,
      })),
    };
    jobs.set(id, job);
    runners.set(id, runner);
    // Keep at most 20 recent jobs in memory
    if (jobs.size > 20) {
      const oldest = jobs.keys().next().value;
      if (oldest && oldest !== id) {
        jobs.delete(oldest);
        runners.delete(oldest);
      }
    }
    recomputeJobStatus(job);
    notify(job);
    pump();
    return serializeJob(job);
  }

  function retryFailed(jobId, itemId = null) {
    const job = jobs.get(jobId);
    if (!job) return null;
    job.cancelled = false;
    let retried = 0;
    for (const item of job.items) {
      if (itemId && item.id !== itemId) continue;
      if (item.status === 'error' || item.status === 'cancelled') {
        item.status = 'queued';
        item.error = '';
        retried += 1;
      }
    }
    if (retried > 0) {
      recomputeJobStatus(job);
      notify(job);
      pump();
    }
    return serializeJob(job);
  }

  function cancel(jobId) {
    const job = jobs.get(jobId);
    if (!job) return null;
    job.cancelled = true;
    for (const item of job.items) {
      if (item.status === 'queued') item.status = 'cancelled';
    }
    recomputeJobStatus(job);
    notify(job);
    return serializeJob(job);
  }

  function list() {
    return [...jobs.values()]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map(serializeJob);
  }

  function get(jobId) {
    const job = jobs.get(jobId);
    return job ? serializeJob(job) : null;
  }

  return { enqueue, retryFailed, cancel, list, get };
}
