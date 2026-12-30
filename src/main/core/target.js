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
function resolveTarget(store, ids, {captureToken} = {}) {
  const reject = reason => ({ok:false,status:'BLOCKED',detail:reason,reason});
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length)
    return reject('请明确选择要写回的候选图，每张只选一次');
  const pinned = captureToken !== undefined;
  if (pinned && (typeof captureToken !== 'string' || !captureToken))
    return reject('任务缺少有效的取图标识');
  let source = pinned ? null : store.state.host;
  const items = [];
  for (const id of ids) {
    const g = store.getGallery(id);
    const t = g?.taskId && store.getTask(g.taskId);
    if (!g || g.deleted || !t || t.status !== 'done' || !t.resultIds?.includes(id) ||
        t.batchId !== g.batchId || t.seat !== g.seat)
      return reject('结果已删除或来源不可验证，请重新生成');
    if (pinned && !source && t.snapshot?.token === captureToken) source = t.snapshot;
    if (!sameCapture(t.snapshot, source))
      return reject('取图目标已更换或这张图没有原始选区，请手动置入');
    if (g.width !== t.snapshot.bounds[2] || g.height !== t.snapshot.bounds[3])
      return reject('结果尺寸与选区不一致，请手动置入');
    items.push(g);
  }
  items.sort((a,b) => a.seat-b.seat || a.subIndex-b.subIndex);
  return {ok:true,items,host:store.getTask(items[0].taskId).snapshot};
}

module.exports = { sameCapture, resolveTarget };
