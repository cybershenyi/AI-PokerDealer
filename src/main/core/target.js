'use strict';

// Identify the acquisition, not just the document. A second selection in
// the same document must invalidate results from the first selection.
function sameCapture(a, b) {
  return !!(a && b && a.token && a.token === b.token &&
    a.docId === b.docId && a.sourceLayerId === b.sourceLayerId &&
    a.sourceFile === b.sourceFile && a.maskFile === b.maskFile &&
    a.width === b.width && a.height === b.height &&
    Array.isArray(a.bounds) && a.bounds.length === 4 &&
    a.bounds.every((v,i) => v === b.bounds?.[i]));
}

// Manual actions are bound to the current capture. Completion handlers can
// instead pin the original token; every image must still share one snapshot.
const reject = reason => ({ok:false,status:'BLOCKED',detail:reason,reason});
function validateCandidates(store, ids, captureToken, firstTask) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    return reject('请明确选择要置入的候选图，每张只选一次');
  const pinned = captureToken !== undefined;
  if (pinned && (typeof captureToken !== 'string' || !captureToken))
    return reject('任务缺少有效的取图标识');
  let source = firstTask?.snapshot ?? (pinned ? null : store.state.host);
  const items = [];
  let guard;
  for (const id of ids) {
    const g = store.getGallery(id);
    const t = g?.taskId && store.getTask(g.taskId);
    if (!g || g.id !== id || g.deleted || !t || t.status !== 'done' || !t.resultIds?.includes(id) ||
        t.batchId !== g.batchId || t.seat !== g.seat || (firstTask && t.batchId !== firstTask.batchId))
      return reject('结果已删除或来源不可验证，请重新生成');
    if (pinned && !source && t.snapshot?.token === captureToken) source = t.snapshot;
    if (!sameCapture(t.snapshot, source))
      return reject('取图目标已更换或这张图没有原始选区，请手动置入');
    if (guard && (guard.historyId !== t.snapshot.historyId || guard.signature !== t.snapshot.signature ||
        guard.previousGroupId !== t.snapshot.previousGroupId ||
        JSON.stringify(guard.previousLayerIds) !== JSON.stringify(t.snapshot.previousLayerIds)))
      return reject('请分别置入不同编辑阶段的结果');
    guard = t.snapshot;
    if (!Number.isSafeInteger(g.width) || g.width <= 0 || !Number.isSafeInteger(g.height) || g.height <= 0)
      return reject('无法确认候选图尺寸');
    items.push(g);
  }
  return {ok:true,items,host:store.getTask(items[0].taskId).snapshot};
}

function fits(g, host) {
  return g.width === host.bounds[2] && g.height === host.bounds[3];
}

function resolveTarget(store, ids, {captureToken} = {}) {
  const result = validateCandidates(store, ids, captureToken);
  if (!result.ok) return result;
  if (!result.items.every(g => fits(g, result.host)))
    return reject('结果尺寸与选区不一致，请手动置入');
  result.items.sort((a,b) => a.seat-b.seat || a.subIndex-b.subIndex);
  return result;
}

// Only an automatic batch can skip a mismatched size. Check the provenance
// of every candidate first, including those that will stay in the gallery.
function selectAutoResults(store, ids, firstTask) {
  if (!firstTask?.batchId || !firstTask.snapshot?.token)
    return reject('任务缺少有效的取图标识');
  const result = validateCandidates(store, ids, firstTask.snapshot.token, firstTask);
  if (!result.ok) return result;
  const ready = result.items.filter(g => fits(g, result.host)).map(g => g.id);
  return {ok:true,ids:ready,skipped:ids.length-ready.length};
}

module.exports = { sameCapture, resolveTarget, selectAutoResults };
